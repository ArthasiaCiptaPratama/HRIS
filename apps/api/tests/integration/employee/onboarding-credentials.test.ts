// ONB-D7 (W2b): wizard — SIM per jenis & sertifikasi (bagian `credentials`) beserta berkasnya (jenis katalog
// SIM / CERT_*), mode lengkapi (data import terkunci, tambah boleh), dan catatan revisi bagian Dokumen.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { EMPLOYEE_DOCUMENT_BUCKET as BUCKET } from "../../../src/core/storage.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`cr${RUN.toLowerCase()}`);
const storage = createFakeStorage();
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: storage.storage,
  storagePathPrefix: `test/cr${RUN.toLowerCase()}/`,
});

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const errorOf = async (res: Response) => ((await res.json()) as ErrorBody).error;
const firstPath = async (res: Response) =>
  ((await errorOf(res)).details?.[0] as { path?: string } | undefined)?.path;
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const data = async (res: Response) => ((await res.json()) as { data: any }).data;

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let candidate: Login;
let completion: Login;
let revision: Login;
let sa: Login;
let legacy: Login;
let legacyCompletion: Login;
const ids = {
  department: "",
  position: "",
  status: "",
  candidate: "",
  completion: "",
  revision: "",
  legacy: "",
  legacyCompletion: "",
};
const POP = "Sertifikasi Pengawas Operasional Pertama (POP)";
const importedTraining = { id: "" };

beforeAll(async () => {
  ids.department = (await prisma.department.create({ data: { name: `Dept CR ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab CR ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status CR ${RUN}` } })).id;
  const base = {
    companyId: await acpCompanyId(),
    joinDate: new Date("2026-12-01T00:00:00.000Z"),
    employmentStatusId: ids.status,
    positionId: ids.position,
  };
  ids.candidate = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `CR-${RUN}-1`,
        fullName: `Calon SIM ${RUN}`,
        onboardingStatus: "FILLING",
      },
    })
  ).id;
  ids.completion = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `CR-${RUN}-2`,
        fullName: `Lengkapi SIM ${RUN}`,
        completionRequired: true,
        identityVerifiedAt: new Date(),
        personal: {
          create: {
            drivingLicenseTypes: ["A"],
            drivingLicenseNumbers: { A: "IMPOR-A" },
            drivingLicenseNumber: "IMPOR-A",
          },
        },
      },
    })
  ).id;
  importedTraining.id = (
    await prisma.training.create({
      data: { employeeId: ids.completion, trainingField: "ISO 9001", certificateNumber: "ISO-1" },
    })
  ).id;
  ids.revision = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `CR-${RUN}-3`,
        fullName: `Revisi SIM ${RUN}`,
        onboardingStatus: "REVISION_REQUESTED",
      },
    })
  ).id;
  // Data import lama: nomor SIM tanpa jenis tercentang (kolom tunggal / JSON per jenis + kunci asing).
  ids.legacy = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `CR-${RUN}-4`,
        fullName: `Lama SIM ${RUN}`,
        onboardingStatus: "FILLING",
        personal: { create: { drivingLicenseTypes: [], drivingLicenseNumber: "LAMA-123" } },
      },
    })
  ).id;
  ids.legacyCompletion = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `CR-${RUN}-5`,
        fullName: `Lama Lengkapi SIM ${RUN}`,
        completionRequired: true,
        identityVerifiedAt: new Date(),
        personal: {
          create: {
            drivingLicenseTypes: [],
            drivingLicenseNumbers: { B1: "IMPOR-B1", INTL: "X-9" },
            drivingLicenseNumber: "IMPOR-B1",
          },
        },
      },
    })
  ).id;
  legacy = await auth.loginAs("EMPLOYEE", { employeeId: ids.legacy });
  legacyCompletion = await auth.loginAs("EMPLOYEE", { employeeId: ids.legacyCompletion });
  candidate = await auth.loginAs("EMPLOYEE", { employeeId: ids.candidate });
  completion = await auth.loginAs("EMPLOYEE", { employeeId: ids.completion });
  revision = await auth.loginAs("EMPLOYEE", { employeeId: ids.revision });
  sa = await auth.loginAs("SUPER_ADMIN");
  await prisma.onboardingReview.create({
    data: {
      employeeId: ids.revision,
      decision: "REVISION_REQUESTED",
      reviewerAccountId: sa.account.id,
      sectionNotes: { bank: "Periksa rekening." },
    },
  });
});

afterAll(async () => {
  const accounts = [candidate, completion, revision, legacy, legacyCompletion].map(
    (l) => l.account.id,
  );
  const employees = [ids.candidate, ids.completion, ids.revision, ids.legacy, ids.legacyCompletion];
  await prisma.auditLog.deleteMany({ where: { actorAccountId: { in: accounts } } });
  await prisma.employeeDocument.deleteMany({ where: { employeeId: { in: employees } } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await disconnectPrisma();
});

const save = (login: Login, body: unknown) =>
  call("PUT", "/onboarding/me/credentials", login.headers, body);

/** Unggah PDF lalu konfirmasi dengan isian tambahan (SIM/sertifikat). */
async function upload(login: Login, extra: Record<string, unknown>, type = "OTHER") {
  const res = await call("POST", "/onboarding/me/documents/upload-url", login.headers, {
    type,
    contentType: "application/pdf",
  });
  expect(res.status).toBe(200);
  const path = (await data(res)).path as string;
  storage.putObject(BUCKET, path, { size: 2048, contentType: "application/pdf" });
  return call("POST", "/onboarding/me/documents", login.headers, { type, path, ...extra });
}

describe("calon: SIM & sertifikasi", () => {
  test("simpan SIM per jenis + sertifikasi → kolom pribadi & baris Pelatihan", async () => {
    const res = await save(candidate, {
      drivingLicenses: [
        { type: "A", number: "SIM-A-1" },
        { type: "C", number: "" },
      ],
      certifications: [
        { trainingField: POP, certificateNumber: "POP-9", trainingYear: 2024 },
        { trainingField: "Sertifikat Las", certificateNumber: null, trainingYear: null },
      ],
    });
    expect(res.status).toBe(200);
    const body = await data(res);
    expect(body.drivingLicenses).toEqual([
      { type: "A", number: "SIM-A-1" },
      { type: "C", number: null },
    ]);
    expect(body.trainings).toHaveLength(2);
    expect(body.trainings[0]).toMatchObject({
      trainingField: POP,
      certificateNumber: "POP-9",
      trainingYear: 2024,
    });
    const personal = await prisma.employeePersonal.findUniqueOrThrow({
      where: { employeeId: ids.candidate },
    });
    expect(personal.drivingLicenseTypes).toEqual(["A", "C"]);
    expect(personal.drivingLicenseNumbers).toEqual({ A: "SIM-A-1" });
    expect(personal.drivingLicenseNumber).toBe("SIM-A-1");
  });

  test("jenis SIM dobel & tahun di luar rentang → 400 per field", async () => {
    const dup = await save(candidate, {
      drivingLicenses: [
        { type: "A", number: null },
        { type: "A", number: null },
      ],
      certifications: [],
    });
    expect(dup.status).toBe(400);
    const year = await save(candidate, {
      drivingLicenses: [],
      certifications: [{ trainingField: "Sertifikat X", trainingYear: 1800 }],
    });
    expect(year.status).toBe(400);
    expect(await firstPath(year)).toBe("certifications.0.trainingYear");
  });

  test("berkas SIM: jenis katalog SIM + catatan; jenis belum disimpan → 422; unggah ulang menggantikan", async () => {
    const notSaved = await upload(candidate, { licenseType: "B1" });
    expect(notSaved.status).toBe(422);
    const first = await upload(candidate, { licenseType: "A" });
    expect(first.status).toBe(201);
    const firstId = (await data(first)).id as string;
    const doc = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: firstId },
      include: { documentType: true },
    });
    expect(doc.documentType.code).toBe("SIM");
    expect(doc.note).toBe("SIM A");
    const second = await upload(candidate, { licenseType: "A" });
    expect(second.status).toBe(201);
    const archived = await prisma.employeeDocument.findUniqueOrThrow({ where: { id: firstId } });
    expect(archived.deletedAt).not.toBeNull();
    expect(storage.has(BUCKET, archived.storagePath)).toBe(false);
    const mine = await data(await call("GET", "/onboarding/me", candidate.headers));
    const sims = mine.documents.filter((d: { code: string }) => d.code === "SIM");
    expect(sims).toHaveLength(1);
    expect(sims[0]).toMatchObject({ licenseType: "A", trainingId: null, removable: true });
  });

  test("berkas sertifikat: POP → CERT_POP, nama bebas → CERT_OTHER (enum lama CERTIFICATE), tertaut", async () => {
    const mine = await data(await call("GET", "/onboarding/me", candidate.headers));
    const [pop, other] = mine.trainings as { id: string }[];
    const popRes = await upload(candidate, { trainingId: pop?.id }, "CERTIFICATE");
    expect(popRes.status).toBe(201);
    const otherRes = await upload(candidate, { trainingId: other?.id }, "CERTIFICATE");
    expect(otherRes.status).toBe(201);
    const docs = await prisma.employeeDocument.findMany({
      where: { employeeId: ids.candidate, trainingId: { not: null }, deletedAt: null },
      include: { documentType: true },
      orderBy: { createdAt: "asc" },
    });
    expect(docs.map((d) => [d.documentType.code, d.type, d.trainingId, d.note])).toEqual([
      ["CERT_POP", "OTHER", pop?.id ?? null, POP],
      ["CERT_OTHER", "CERTIFICATE", other?.id ?? null, "Sertifikat Las"],
    ]);
    const missing = await upload(candidate, { trainingId: crypto.randomUUID() }, "CERTIFICATE");
    expect(missing.status).toBe(404);
    const both = await upload(candidate, { trainingId: pop?.id, licenseType: "A" });
    expect(both.status).toBe(400);
  });

  test("hapus jenis SIM & baris sertifikasi → berkas unggahan sendiri ikut diarsipkan & dibuang", async () => {
    const before = await prisma.employeeDocument.findMany({
      where: { employeeId: ids.candidate, deletedAt: null },
    });
    const mine = await data(await call("GET", "/onboarding/me", candidate.headers));
    const pop = mine.trainings[0];
    const res = await save(candidate, {
      drivingLicenses: [{ type: "C", number: null }],
      certifications: [
        {
          id: pop.id,
          trainingField: pop.trainingField,
          certificateNumber: pop.certificateNumber,
          trainingYear: pop.trainingYear,
        },
      ],
    });
    expect(res.status).toBe(200);
    const after = await prisma.employeeDocument.findMany({
      where: { employeeId: ids.candidate, deletedAt: null },
    });
    expect(after.map((d) => d.note)).toEqual([POP]);
    for (const gone of before.filter((d) => !after.some((a) => a.id === d.id)))
      expect(storage.has(BUCKET, gone.storagePath)).toBe(false);
    expect(await prisma.training.count({ where: { employeeId: ids.candidate } })).toBe(1);
  });

  test("baris sertifikasi dengan berkas dari HR tidak bisa dihapus sendiri → 422", async () => {
    const training = await prisma.training.findFirstOrThrow({
      where: { employeeId: ids.candidate },
    });
    await prisma.employeeDocument.updateMany({
      where: { trainingId: training.id },
      data: { uploadedBy: sa.account.id },
    });
    const res = await save(candidate, { drivingLicenses: [], certifications: [] });
    expect(res.status).toBe(422);
    expect(await prisma.training.count({ where: { employeeId: ids.candidate } })).toBe(1);
    // Berkas dari HR juga tidak bisa diganti lewat wizard.
    const replace = await upload(candidate, { trainingId: training.id }, "CERTIFICATE");
    expect(replace.status).toBe(422);
  });
});

describe("mode lengkapi: data import terkunci, tambah boleh", () => {
  test("nomor SIM terisi diubah → 422 per field; jenis lama tetap walau tidak dikirim", async () => {
    const changed = await save(completion, {
      drivingLicenses: [{ type: "A", number: "LAIN" }],
      certifications: [],
    });
    expect(changed.status).toBe(422);
    expect(await firstPath(changed)).toBe("drivingLicenses.0.number");
    const added = await save(completion, {
      drivingLicenses: [{ type: "C", number: "BARU-C" }],
      certifications: [
        { trainingField: "SMK3 Kemnaker", certificateNumber: "S-1", trainingYear: 2023 },
      ],
    });
    expect(added.status).toBe(200);
    const body = await data(added);
    expect(body.drivingLicenses).toEqual([
      { type: "A", number: "IMPOR-A" },
      { type: "C", number: "BARU-C" },
    ]);
    // Baris import tidak dikirim → tetap ada (keepUnsent).
    expect(body.trainings.map((t: { trainingField: string }) => t.trainingField)).toEqual([
      "ISO 9001",
      "SMK3 Kemnaker",
    ]);
  });

  test("sertifikasi import: kolom kosong boleh diisi, kolom terisi tidak", async () => {
    const fill = await save(completion, {
      drivingLicenses: [],
      certifications: [
        {
          id: importedTraining.id,
          trainingField: "ISO 9001",
          certificateNumber: "ISO-1",
          trainingYear: 2022,
        },
      ],
    });
    expect(fill.status).toBe(200);
    const change = await save(completion, {
      drivingLicenses: [],
      certifications: [
        {
          id: importedTraining.id,
          trainingField: "ISO 9001",
          certificateNumber: "UBAH",
          trainingYear: 2022,
        },
      ],
    });
    expect(change.status).toBe(422);
    expect(await firstPath(change)).toBe("certifications.0.certificateNumber");
  });

  test("berkas SIM hasil import (catatan 'SIM A — …') tidak bisa diganti sendiri", async () => {
    const type = await prisma.documentType.findUniqueOrThrow({ where: { code: "SIM" } });
    await prisma.employeeDocument.create({
      data: {
        employeeId: ids.completion,
        type: "OTHER",
        documentTypeId: type.id,
        note: "SIM A — Diimpor dari Google Drive",
        storagePath: `test/cr${RUN.toLowerCase()}/impor-sim-a.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 100,
        uploadedBy: sa.account.id,
      },
    });
    const res = await upload(completion, { licenseType: "A" });
    expect(res.status).toBe(422);
    const mine = await data(await call("GET", "/onboarding/me", completion.headers));
    expect(mine.documents.find((d: { code: string }) => d.code === "SIM")).toMatchObject({
      licenseType: "A",
      removable: false,
    });
  });
});

describe("revisi: langkah SIM & sertifikasi dibuka catatan bagian Dokumen", () => {
  test("catatan hanya untuk Rekening → credentials 422; dengan catatan Dokumen → 200", async () => {
    const blocked = await save(revision, { drivingLicenses: [], certifications: [] });
    expect(blocked.status).toBe(422);
    await prisma.onboardingReview.create({
      data: {
        employeeId: ids.revision,
        decision: "REVISION_REQUESTED",
        reviewerAccountId: sa.account.id,
        sectionNotes: { documents: "Lampirkan SIM." },
        decidedAt: new Date(Date.now() + 1000),
      },
    });
    const allowed = await save(revision, {
      drivingLicenses: [{ type: "B1", number: null }],
      certifications: [],
    });
    expect(allowed.status).toBe(200);
  });
});

describe("perbaikan review W2b", () => {
  test("ganti nama sertifikasi ber-berkas sendiri → jenis katalog & catatan berkas ikut", async () => {
    const created = await save(revision, {
      drivingLicenses: [{ type: "B1", number: null }],
      certifications: [{ trainingField: POP, certificateNumber: null, trainingYear: null }],
    });
    expect(created.status).toBe(200);
    const training = (await data(created)).trainings[0];
    expect((await upload(revision, { trainingId: training.id }, "CERTIFICATE")).status).toBe(201);
    const renamed = await save(revision, {
      drivingLicenses: [{ type: "B1", number: null }],
      certifications: [
        {
          id: training.id,
          trainingField: "ISO 14001",
          certificateNumber: null,
          trainingYear: null,
        },
      ],
    });
    expect(renamed.status).toBe(200);
    const doc = await prisma.employeeDocument.findFirstOrThrow({
      where: { trainingId: training.id, deletedAt: null },
      include: { documentType: true },
    });
    expect([doc.documentType.code, doc.type, doc.note]).toEqual([
      "CERT_OTHER",
      "CERTIFICATE",
      "ISO 14001",
    ]);
  });

  test("jenis SIM dengan berkas dari HR tidak bisa dihapus sendiri → 422, data tetap", async () => {
    expect((await upload(revision, { licenseType: "B1" })).status).toBe(201);
    await prisma.employeeDocument.updateMany({
      where: { employeeId: ids.revision, note: "SIM B1", deletedAt: null },
      data: { uploadedBy: sa.account.id },
    });
    const res = await save(revision, { drivingLicenses: [], certifications: [] });
    expect(res.status).toBe(422);
    const personal = await prisma.employeePersonal.findUniqueOrThrow({
      where: { employeeId: ids.revision },
    });
    expect(personal.drivingLicenseTypes).toEqual(["B1"]);
  });

  test("nomor SIM lama tanpa jenis tidak terhapus saat hanya menyimpan sertifikasi", async () => {
    const res = await save(legacy, {
      drivingLicenses: [],
      certifications: [{ trainingField: "K3 Umum", certificateNumber: null, trainingYear: 2022 }],
    });
    expect(res.status).toBe(200);
    expect(
      await prisma.employeePersonal.findUniqueOrThrow({ where: { employeeId: ids.legacy } }),
    ).toMatchObject({
      drivingLicenseTypes: [],
      drivingLicenseNumber: "LAMA-123",
      drivingLicenseNumbers: null,
    });
    // Menambah jenis baru: nomor tunggal lama tetap dijaga.
    expect(
      (await save(legacy, { drivingLicenses: [{ type: "C", number: null }], certifications: [] }))
        .status,
    ).toBe(200);
    expect(
      await prisma.employeePersonal.findUniqueOrThrow({ where: { employeeId: ids.legacy } }),
    ).toMatchObject({ drivingLicenseTypes: ["C"], drivingLicenseNumber: "LAMA-123" });
  });

  test("lengkapi: nomor per jenis tanpa centang tampil sebagai SIM dan tidak terhapus", async () => {
    const before = await data(await call("GET", "/onboarding/me", legacyCompletion.headers));
    expect(before.drivingLicenses).toEqual([{ type: "B1", number: "IMPOR-B1" }]);
    const certOnly = await save(legacyCompletion, {
      drivingLicenses: [],
      certifications: [{ trainingField: "K3 Umum", certificateNumber: null, trainingYear: 2022 }],
    });
    expect(certOnly.status).toBe(200);
    expect(
      await prisma.employeePersonal.findUniqueOrThrow({
        where: { employeeId: ids.legacyCompletion },
      }),
    ).toMatchObject({
      drivingLicenseTypes: [],
      drivingLicenseNumbers: { B1: "IMPOR-B1", INTL: "X-9" },
      drivingLicenseNumber: "IMPOR-B1",
    });
    const added = await save(legacyCompletion, {
      drivingLicenses: [{ type: "C", number: "BARU-C" }],
      certifications: [],
    });
    expect(added.status).toBe(200);
    expect(
      await prisma.employeePersonal.findUniqueOrThrow({
        where: { employeeId: ids.legacyCompletion },
      }),
    ).toMatchObject({
      drivingLicenseTypes: ["B1", "C"],
      drivingLicenseNumbers: { B1: "IMPOR-B1", C: "BARU-C", INTL: "X-9" },
      drivingLicenseNumber: "IMPOR-B1",
    });
  });
});
