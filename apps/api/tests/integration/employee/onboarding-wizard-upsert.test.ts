import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

const omitEntryYear = ({ entryYear: _entryYear, ...rest }: Record<string, unknown>) => rest;
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`wu${RUN.toLowerCase()}`);
const prisma = getPrisma();
const storage = createFakeStorage();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: storage.storage,
});
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
type OnboardingData = {
  educations: { id: string }[];
  trainings: { id: string }[];
  workExperiences: { id: string }[];
  [key: string]: unknown;
};
const data = async (res: Response) => ((await res.json()) as { data: OnboardingData }).data;
const error = async (res: Response) => (await res.json()) as ErrorBody;
const professional = (patch: Record<string, unknown> = {}) => ({
  educations: [
    { level: "S1", schoolName: "Universitas Contoh", major: "Informatika", graduationYear: 2020 },
  ],
  workExperiences: [{ companyName: "PT Contoh", position: "Staf", startYear: 2022, endYear: 2024 }],
  ...patch,
});

let candidate: Awaited<ReturnType<typeof auth.loginAs>>;
let completion: Awaited<ReturnType<typeof auth.loginAs>>;
let other: Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Awaited<ReturnType<typeof auth.loginAs>>;
const ids = {
  candidate: "",
  completion: "",
  other: "",
  department: "",
  status: "",
  position: "",
  documentType: "",
};

beforeAll(async () => {
  ids.department = (await prisma.department.create({ data: { name: `Dept WU ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab WU ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status WU ${RUN}` } })).id;
  ids.documentType = (
    await prisma.documentType.create({
      data: {
        code: `WU_${RUN}`,
        name: "Sertifikat uji wizard",
        category: "OTHER",
      },
    })
  ).id;
  const companyId = await acpCompanyId();
  const base = {
    companyId,
    joinDate: new Date("2026-11-25T00:00:00.000Z"),
    employmentStatusId: ids.status,
    positionId: ids.position,
  };
  ids.candidate = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `WU-${RUN}-1`,
        fullName: `Calon ${RUN}`,
        onboardingStatus: "FILLING",
      },
    })
  ).id;
  ids.completion = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `WU-${RUN}-2`,
        fullName: `Lengkapi ${RUN}`,
        completionRequired: true,
        identityVerifiedAt: new Date(),
        educations: { create: [{ level: "S1", schoolName: "Sekolah Lama" }] },
        familyMembers: {
          create: [
            {
              name: "Ibu Lama",
              relationship: "MOTHER",
              occupation: "Guru",
              isDeceased: true,
              gender: "FEMALE",
            },
          ],
        },
      },
    })
  ).id;
  ids.other = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `WU-${RUN}-3`,
        fullName: `Lain ${RUN}`,
        onboardingStatus: "FILLING",
      },
    })
  ).id;
  candidate = await auth.loginAs("EMPLOYEE", { employeeId: ids.candidate });
  completion = await auth.loginAs("EMPLOYEE", { employeeId: ids.completion });
  other = await auth.loginAs("EMPLOYEE", { employeeId: ids.other });
  sa = await auth.loginAs("SUPER_ADMIN");
});

afterAll(async () => {
  await auth.cleanup();
  await prisma.employee.deleteMany({
    where: { id: { in: [ids.candidate, ids.completion, ids.other] } },
  });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.documentType.delete({ where: { id: ids.documentType } });
  await disconnectPrisma();
});

describe("simpan wizard tanpa menghilangkan data non-wizard", () => {
  test("upsert pendidikan, pengalaman; pelatihan tidak disentuh; ganti nama keluarga berdasarkan id", async () => {
    expect(
      (await call("PUT", "/onboarding/me/professional", candidate.headers, professional())).status,
    ).toBe(200);
    const first = await data(await call("GET", "/onboarding/me", candidate.headers));
    const education = first.educations[0];
    // Pelatihan/sertifikasi tidak lewat bagian profesional (W2b): baris yang ada tetap utuh.
    const training = await prisma.training.create({
      data: {
        employeeId: ids.candidate,
        trainingField: "Keselamatan",
        organizer: "Lembaga A",
        trainingYear: 2021,
      },
    });
    const work = first.workExperiences[0];
    if (!education || !training || !work) throw new Error("Baris wizard tidak terbentuk.");
    await prisma.education.update({ where: { id: education.id }, data: { entryYear: 2017 } });
    await prisma.training.update({
      where: { id: training.id },
      data: { type: "INTERNAL", certificateNumber: "CERT-77" },
    });
    await prisma.workExperience.update({
      where: { id: work.id },
      data: { description: "Deskripsi HR" },
    });
    expect(
      (
        await call(
          "PUT",
          "/onboarding/me/professional",
          candidate.headers,
          professional({
            // entryYear tidak dikirim (klien lama) → kolom import tidak disentuh.
            educations: [{ ...omitEntryYear(education), schoolName: "Universitas Baru" }],
            workExperiences: [work],
          }),
        )
      ).status,
    ).toBe(200);
    expect(await prisma.education.findUniqueOrThrow({ where: { id: education.id } })).toMatchObject(
      { entryYear: 2017, schoolName: "Universitas Baru" },
    );
    expect(await prisma.training.findUniqueOrThrow({ where: { id: training.id } })).toMatchObject({
      type: "INTERNAL",
      certificateNumber: "CERT-77",
    });
    expect(await prisma.workExperience.findUniqueOrThrow({ where: { id: work.id } })).toMatchObject(
      { description: "Deskripsi HR" },
    );

    const imported = await prisma.familyMember.create({
      data: {
        employeeId: ids.candidate,
        name: "Ibu Asli",
        relationship: "MOTHER",
        occupation: "Pedagang",
        isDeceased: true,
        gender: "FEMALE",
      },
    });
    const familyRes = await call("PUT", "/onboarding/me/family", candidate.headers, {
      members: [{ id: imported.id, name: "Ibu Baru", relationship: "MOTHER" }],
    });
    expect(familyRes.status).toBe(200);
    expect(
      await prisma.familyMember.findUniqueOrThrow({ where: { id: imported.id } }),
    ).toMatchObject({
      id: imported.id,
      name: "Ibu Baru",
      occupation: "Pedagang",
      isDeceased: true,
      gender: "FEMALE",
    });
  });

  test("id asing ditolak tanpa mengubah data; sertifikat aktif mencegah penghapusan pelatihan", async () => {
    const before = await prisma.education.findMany({ where: { employeeId: ids.candidate } });
    const invalid = await call(
      "PUT",
      "/onboarding/me/professional",
      candidate.headers,
      professional({
        educations: [
          {
            id: (await prisma.education.findFirstOrThrow({ where: { employeeId: ids.completion } }))
              .id,
            level: "S1",
            schoolName: "X",
          },
        ],
      }),
    );
    expect(invalid.status).toBe(400);
    expect((await error(invalid)).error.details).toContainEqual(
      expect.objectContaining({ path: "educations.0.id" }),
    );
    expect(await prisma.education.findMany({ where: { employeeId: ids.candidate } })).toEqual(
      before,
    );

    const training = await prisma.training.findFirstOrThrow({
      where: { employeeId: ids.candidate },
    });
    const doc = await prisma.employeeDocument.create({
      data: {
        employeeId: ids.candidate,
        trainingId: training.id,
        type: "CERTIFICATE",
        documentTypeId: ids.documentType,
        storagePath: `test/onboarding-upsert/${RUN}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 100,
        uploadedBy: sa.account.id,
      },
    });
    // Klien lama yang masih mengirim `trainings` ditolak; baris + berkasnya tidak tersentuh.
    const removal = await call(
      "PUT",
      "/onboarding/me/professional",
      candidate.headers,
      professional({ trainings: [] }),
    );
    expect(removal.status).toBe(400);
    expect((await error(removal)).error.details).toContainEqual(
      expect.objectContaining({ path: "trainings" }),
    );
    expect(await prisma.training.findUniqueOrThrow({ where: { id: training.id } })).toBeTruthy();
    expect(
      await prisma.employeeDocument.findUniqueOrThrow({ where: { id: doc.id } }),
    ).toMatchObject({ trainingId: training.id, deletedAt: null });
  });

  test("mode lengkapi mempertahankan baris, menambah baru, dan hanya mengisi kolom kosong", async () => {
    const oldEducation = await prisma.education.findFirstOrThrow({
      where: { employeeId: ids.completion },
    });
    const noOldRows = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [{ level: "SMA", schoolName: "Tambahan", graduationYear: 2022 }],
      workExperiences: [],
    });
    expect(noOldRows.status).toBe(200);
    expect(await prisma.education.findUnique({ where: { id: oldEducation.id } })).not.toBeNull();
    expect(await prisma.education.count({ where: { employeeId: ids.completion } })).toBe(2);

    const changed = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [
        { id: oldEducation.id, level: "S1", schoolName: "Nama Diubah", major: "Teknik" },
      ],
      workExperiences: [],
    });
    expect(changed.status).toBe(422);
    expect((await error(changed)).error.details).toContainEqual(
      expect.objectContaining({ path: "educations.0.schoolName" }),
    );

    const completed = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [
        { id: oldEducation.id, level: "S1", schoolName: oldEducation.schoolName, major: "Teknik" },
      ],
      workExperiences: [],
    });
    expect(completed.status).toBe(200);
    expect(
      await prisma.education.findUniqueOrThrow({ where: { id: oldEducation.id } }),
    ).toMatchObject({ major: "Teknik" });

    const oldFamily = await prisma.familyMember.findFirstOrThrow({
      where: { employeeId: ids.completion },
    });
    const family = await call("PUT", "/onboarding/me/family", completion.headers, {
      members: [
        {
          id: oldFamily.id,
          name: oldFamily.name,
          relationship: "MOTHER",
          phoneNumber: "081234567890",
        },
        { name: "Ayah Baru", relationship: "FATHER" },
      ],
    });
    expect(family.status).toBe(200);
    expect(
      await prisma.familyMember.findUniqueOrThrow({ where: { id: oldFamily.id } }),
    ).toMatchObject({
      occupation: "Guru",
      isDeceased: true,
      gender: "FEMALE",
      phoneNumber: "081234567890",
    });
    expect(await prisma.familyMember.count({ where: { employeeId: ids.completion } })).toBe(2);
  });

  test("pesan validasi tahun berbahasa Indonesia dan memiliki path per field", async () => {
    const badGraduation = await call(
      "PUT",
      "/onboarding/me/professional",
      other.headers,
      professional({
        educations: [{ level: "S1", schoolName: "Kampus", graduationYear: 20 }],
      }),
    );
    expect(badGraduation.status).toBe(400);
    expect((await error(badGraduation)).error.details).toContainEqual(
      expect.objectContaining({
        path: "educations.0.graduationYear",
        message: "Tahun harus 4 digit antara 1950–2100.",
      }),
    );
    const badRange = await call(
      "PUT",
      "/onboarding/me/professional",
      other.headers,
      professional({
        workExperiences: [{ companyName: "PT", position: "Staf", startYear: 2023, endYear: 2020 }],
      }),
    );
    expect(badRange.status).toBe(400);
    expect((await error(badRange)).error.details).toContainEqual(
      expect.objectContaining({
        path: "workExperiences.0.endYear",
        message: "Tahun selesai tidak boleh sebelum tahun mulai.",
      }),
    );
  });

  test("kirim ulang tanpa id tidak menggandakan baris; trainings tidak dikirim = tidak disentuh", async () => {
    const body = professional();
    expect((await call("PUT", "/onboarding/me/professional", other.headers, body)).status).toBe(
      200,
    );
    const trainingsBefore = await prisma.training.findMany({ where: { employeeId: ids.other } });
    // Respons pertama "hilang": wizard mengirim ulang isi yang sama tanpa id (huruf/spasi beda).
    const retry = await call("PUT", "/onboarding/me/professional", other.headers, {
      educations: [
        {
          level: "S1",
          schoolName: " universitas  contoh",
          major: "INFORMATIKA",
          graduationYear: 2020,
        },
      ],
      workExperiences: [
        { companyName: "pt contoh", position: "Staf", startYear: 2022, endYear: 2024 },
      ],
    });
    expect(retry.status).toBe(200);
    expect(await prisma.education.count({ where: { employeeId: ids.other } })).toBe(1);
    expect(await prisma.workExperience.count({ where: { employeeId: ids.other } })).toBe(1);
    expect(await prisma.training.findMany({ where: { employeeId: ids.other } })).toEqual(
      trainingsBefore,
    );

    // Keluarga: baris tanpa id yang namanya sama dengan baris ber-id tidak merebut baris lama itu.
    const first = await call("PUT", "/onboarding/me/family", other.headers, {
      members: [{ name: "Adik Satu", relationship: "SIBLING" }],
    });
    expect(first.status).toBe(200);
    const sibling = await prisma.familyMember.findFirstOrThrow({
      where: { employeeId: ids.other },
    });
    const swapped = await call("PUT", "/onboarding/me/family", other.headers, {
      members: [
        { name: "Adik Satu", relationship: "SIBLING" },
        { id: sibling.id, name: "Adik Dua", relationship: "SIBLING" },
      ],
    });
    expect(swapped.status).toBe(200);
    const siblings = await prisma.familyMember.findMany({
      where: { employeeId: ids.other },
      orderBy: { createdAt: "asc" },
    });
    expect(siblings.map((m) => [m.id === sibling.id, m.name])).toEqual([
      [true, "Adik Dua"],
      [false, "Adik Satu"],
    ]);
    // Kirim ulang yang sama tidak menambah baris.
    const ids2 = siblings.map((m) => m.id);
    expect(
      (
        await call("PUT", "/onboarding/me/family", other.headers, {
          members: [
            { name: "adik satu", relationship: "SIBLING" },
            { id: sibling.id, name: "Adik Dua", relationship: "SIBLING" },
          ],
        })
      ).status,
    ).toBe(200);
    expect(
      (await prisma.familyMember.findMany({ where: { employeeId: ids.other } }))
        .map((m) => m.id)
        .sort(),
    ).toEqual(ids2.sort());
  });

  test("tahun terbalik dari import tidak mengunci simpan; baris baru/diubah tetap ditolak", async () => {
    const legacy = await prisma.workExperience.create({
      data: {
        employeeId: ids.completion,
        companyName: "PT Import",
        position: "Lama",
        startYear: 2019,
        endYear: 2015,
      },
    });
    const keep = {
      id: legacy.id,
      companyName: "PT Import",
      position: "Lama",
      startYear: 2019,
      endYear: 2015,
    };
    const ok = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [],
      workExperiences: [keep],
    });
    expect(ok.status).toBe(200);
    const added = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [],
      workExperiences: [
        keep,
        { companyName: "PT Baru", position: "Staf", startYear: 2024, endYear: 2023 },
      ],
    });
    expect(added.status).toBe(400);
    expect((await error(added)).error.details).toEqual([
      {
        path: "workExperiences.1.endYear",
        message: "Tahun selesai tidak boleh sebelum tahun mulai.",
      },
    ]);
    const sameYears = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [],
      workExperiences: [
        keep,
        { companyName: "PT Lain", position: "Staf", startYear: 2019, endYear: 2015 },
      ],
    });
    expect(sameYears.status).toBe(400);
    expect((await error(sameYears)).error.details).toEqual([
      {
        path: "workExperiences.1.endYear",
        message: "Tahun selesai tidak boleh sebelum tahun mulai.",
      },
    ]);

    // Tahun lulus hasil import di luar 1950–2100 tidak mengunci simpan selama tidak diubah.
    const oddYear = await prisma.education.create({
      data: {
        employeeId: ids.completion,
        level: "SMA",
        schoolName: "SMA Import",
        graduationYear: 20,
      },
    });
    const keepOdd = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [{ id: oddYear.id, level: "SMA", schoolName: "SMA Import", graduationYear: 20 }],
      workExperiences: [keep],
    });
    expect(keepOdd.status).toBe(200);
    const newOdd = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [{ level: "SMA", schoolName: "SMA Baru", graduationYear: 20 }],
      workExperiences: [],
    });
    expect(newOdd.status).toBe(400);
    expect((await error(newOdd)).error.details).toContainEqual({
      path: "educations.0.graduationYear",
      message: "Tahun harus 4 digit antara 1950–2100.",
    });
  });

  test("mode lengkapi: nama keluarga beda huruf/spasi pada baris ber-id tidak dianggap diubah", async () => {
    const mother = await prisma.familyMember.findFirstOrThrow({
      where: { employeeId: ids.completion, relationship: "MOTHER" },
    });
    const res = await call("PUT", "/onboarding/me/family", completion.headers, {
      members: [
        {
          id: mother.id,
          name: ` ${mother.name.toUpperCase()} `,
          relationship: "MOTHER",
          phoneNumber: mother.phoneNumber,
        },
      ],
    });
    expect(res.status).toBe(200);
    // Mode lengkapi: kolom yang sudah terisi tidak ditulis ulang, beda huruf pun tidak.
    expect((await prisma.familyMember.findUniqueOrThrow({ where: { id: mother.id } })).name).toBe(
      mother.name,
    );

    // Hal yang sama untuk baris profesional tanpa id yang isinya sama (kembar) dengan baris lama.
    const school = await prisma.education.findFirstOrThrow({
      where: { employeeId: ids.completion, schoolName: "Sekolah Lama" },
    });
    const educationCount = await prisma.education.count({ where: { employeeId: ids.completion } });
    const twin = await call("PUT", "/onboarding/me/professional", completion.headers, {
      educations: [
        {
          level: school.level,
          schoolName: " SEKOLAH  LAMA ",
          major: school.major?.toUpperCase() ?? null,
          graduationYear: school.graduationYear,
        },
      ],
      workExperiences: [],
    });
    expect(twin.status).toBe(200);
    expect(await prisma.education.findUniqueOrThrow({ where: { id: school.id } })).toMatchObject({
      schoolName: "Sekolah Lama",
      major: school.major,
    });
    expect(await prisma.education.count({ where: { employeeId: ids.completion } })).toBe(
      educationCount,
    );
  });
});
