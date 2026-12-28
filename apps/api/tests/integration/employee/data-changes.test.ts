import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { EMPLOYEE_DOCUMENT_BUCKET as BUCKET } from "../../../src/core/storage.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// D-054 / OD-6 (Arsip gelombang 1c): pengajuan perubahan data diri → antrean → setujui/tolak.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`pd${RUN.toLowerCase()}`);
const prisma = getPrisma();
const fake = createFakeStorage();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: fake.storage,
  storagePathPrefix: "",
});

type Headers = Record<string, string>;
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const code = async (res: Response) => ((await res.json()) as ErrorBody).error.code;
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const body = async (res: Response) => (await res.json()) as { data: any; meta?: any };

const ids = {
  acp: "",
  other: "",
  status: "",
  department: "",
  position: "",
  self: "",
  hrSelf: "",
  otherPt: "",
};
const startedAt = new Date();
let emp: Login;
let empOther: Login;
let sa: Login;
let hrPlain: Login;
let hrReview: Login;
let hrFull: Login;
let hrBank: Login;
let hrOtherPt: Login;
let hrSelf: Login;
let noEmployee: Login;

async function employee(n: string, extra: Record<string, unknown> = {}) {
  const row = await prisma.employee.create({
    data: {
      companyId: ids.acp,
      employeeNumber: `PD-${RUN}-${n}`,
      fullName: `Pengaju ${RUN} ${n}`,
      joinDate: new Date("2023-02-01T00:00:00.000Z"),
      employmentStatusId: ids.status,
      positionId: ids.position,
      ...extra,
    },
  });
  return row.id;
}
const submit = (who: Login, section: string, data: unknown) =>
  call("POST", "/data-changes", who.headers, { section, data });
const decide = (who: Login, id: string, decision: "APPROVE" | "REJECT", note?: string) =>
  call("POST", `/data-changes/${id}/decision`, who.headers, { decision, note });
async function uploadMine(who: Login, purpose: "BANK" | "DOCUMENT", documentTypeId?: string) {
  const res = await call("POST", "/self/documents/upload-url", who.headers, {
    purpose,
    documentTypeId,
    contentType: "application/pdf",
  });
  if (res.status !== 200) return { res, path: "" };
  const { path } = (await body(res)).data as { path: string };
  fake.putObject(BUCKET, path, { size: 2000, contentType: "application/pdf" });
  return { res, path };
}
const typeId = async (code: string) =>
  (await prisma.documentType.findUniqueOrThrow({ where: { code } })).id;
const REVIEW = { permission: "EMPLOYEE_CHANGES_REVIEW" as const };

beforeAll(async () => {
  ids.acp = await acpCompanyId();
  ids.other = await createTestCompany(`P${RUN}`, `PT Pengajuan ${RUN}`);
  ids.status = (await prisma.employmentStatus.create({ data: { name: `PD St ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `PD Dept ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `PD Jab ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.self = await employee("E", {
    emergencyContactName: "Kontak Lama",
    personal: { create: { domicileAddress: "Jl. Lama 1" } },
    bankAccount: {
      create: { bankName: "BRI", accountNumber: "1111222233", accountHolder: "Lama" },
    },
    familyMembers: { create: [{ name: `Pasangan ${RUN}`, relationship: "SPOUSE" }] },
  });
  ids.hrSelf = await employee("H");
  ids.otherPt = await employee("P", { companyId: ids.other });
  emp = await auth.loginAs("EMPLOYEE", { employeeId: ids.self });
  empOther = await auth.loginAs("EMPLOYEE", { employeeId: ids.otherPt });
  sa = await auth.loginAs("SUPER_ADMIN");
  hrPlain = await auth.loginAs("HR_ADMIN", { companies: [ids.acp] });
  hrReview = await auth.loginAs("HR_ADMIN", { companies: [ids.acp], grants: [REVIEW] });
  hrFull = await auth.loginAs("HR_ADMIN", {
    companies: [ids.acp],
    grants: [
      REVIEW,
      { permission: "EMPLOYEE_PERSONAL_READ" },
      { permission: "EMPLOYEE_PERSONAL_WRITE" },
    ],
  });
  hrBank = await auth.loginAs("HR_ADMIN", {
    companies: [ids.acp],
    grants: [REVIEW, { permission: "EMPLOYEE_BANK_READ" }, { permission: "EMPLOYEE_BANK_WRITE" }],
  });
  hrOtherPt = await auth.loginAs("HR_ADMIN", { companies: [ids.other], grants: [REVIEW] });
  hrSelf = await auth.loginAs("HR_ADMIN", {
    companies: [ids.acp],
    employeeId: ids.hrSelf,
    grants: [REVIEW],
  });
  noEmployee = await auth.loginAs("EMPLOYEE", { employeeId: null });
});

afterAll(async () => {
  const employees = [ids.self, ids.hrSelf, ids.otherPt];
  const accounts = [
    emp,
    empOther,
    sa,
    hrPlain,
    hrReview,
    hrFull,
    hrBank,
    hrOtherPt,
    hrSelf,
    noEmployee,
  ].map((a) => a.account.id);
  await prisma.notification.deleteMany({ where: { recipientAccountId: { in: accounts } } });
  await auth.cleanup();
  await prisma.auditLog.deleteMany({
    where: {
      occurredAt: { gte: startedAt },
      OR: [
        { entityType: "employee.data_change" },
        { entityType: "employee.archive" },
        { entityType: "employee.employee", entityId: { in: employees } },
      ],
    },
  });
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.other } });
  await disconnectPrisma();
});

describe("data diri (ESS)", () => {
  test("rekening tersamar; akun tanpa data karyawan 404; tanpa token 401", async () => {
    const mine = (await body(await call("GET", "/self/employee-data", emp.headers))).data;
    expect(mine.personal.domicileAddress).toBe("Jl. Lama 1");
    expect(mine.bank.accountNumber).toBe("••••2233");
    expect(mine.family).toHaveLength(1);
    expect((await call("GET", "/self/employee-data", noEmployee.headers)).status).toBe(404);
    expect((await call("GET", "/self/employee-data", {})).status).toBe(401);
  });
});

describe("pengajuan data pribadi", () => {
  let requestId = "";
  test("validasi; tanpa perubahan 422; satu menunggu per bagian (409)", async () => {
    expect((await submit(emp, "PERSONAL", { fullName: "Ganti" })).status).toBe(400);
    expect((await submit(emp, "PERSONAL", { ktpNumber: "123" })).status).toBe(400);
    expect(await code(await submit(emp, "PERSONAL", { domicileAddress: "Jl. Lama 1" }))).toBe(
      "BUSINESS_RULE_VIOLATION",
    );
    const res = await submit(emp, "PERSONAL", {
      domicileAddress: "Jl. Baru 2",
      religion: null,
      originCity: "Samarinda",
    });
    expect(res.status).toBe(201);
    requestId = (await body(res)).data.id;
    expect((await submit(emp, "PERSONAL", { domicileAddress: "Jl. Baru 3" })).status).toBe(409);
    const notice = await prisma.notification.findFirst({
      where: { recipientAccountId: hrFull.account.id, type: "employee.data_change_submitted" },
    });
    expect(notice?.body).toContain("data pribadi");
    expect(notice?.body).not.toContain("Jl. Baru");
    // HR ber-grant review saja (tanpa personal) tidak diberi tahu bagian pribadi.
    expect(
      await prisma.notification.count({
        where: { recipientAccountId: hrReview.account.id, type: "employee.data_change_submitted" },
      }),
    ).toBe(0);
  });

  test("antrean: HR tanpa grant 403; HR PT lain tidak melihat; detail butuh grant bagian", async () => {
    expect((await call("GET", "/data-changes", hrPlain.headers)).status).toBe(403);
    const rows = async (who: Login) =>
      (
        (await body(await call("GET", `/data-changes?q=${RUN}`, who.headers))).data as {
          id: string;
          canReview: boolean;
          fields: string[];
        }[]
      ).filter((r) => r.id === requestId);
    expect(await rows(hrOtherPt)).toHaveLength(0);
    const [reviewOnly] = await rows(hrReview);
    expect(reviewOnly?.canReview).toBe(false);
    expect(reviewOnly?.fields.sort()).toEqual(["domicileAddress", "originCity"]);
    expect((await call("GET", `/data-changes/${requestId}`, hrReview.headers)).status).toBe(404);
    const detail = (await body(await call("GET", `/data-changes/${requestId}`, hrFull.headers)))
      .data;
    expect(detail.current).toEqual({ domicileAddress: "Jl. Lama 1", originCity: null });
    expect(detail.proposed).toEqual({ domicileAddress: "Jl. Baru 2", originCity: "Samarinda" });
    expect(detail.access).toEqual({ review: true, cancel: false });
    expect(
      await prisma.auditLog.count({
        where: {
          action: "employee.sensitive.read",
          actorAccountId: hrFull.account.id,
          entityId: ids.self,
        },
      }),
    ).toBe(1);
  });

  test("pemilik tidak memutuskan; HR tanpa grant bagian 403; setujui → data berlaku + notifikasi", async () => {
    expect((await decide(emp, requestId, "APPROVE")).status).toBe(403);
    expect((await decide(hrReview, requestId, "APPROVE")).status).toBe(403);
    expect((await decide(hrOtherPt, requestId, "APPROVE")).status).toBe(404);
    expect((await decide(hrFull, requestId, "APPROVE")).status).toBe(200);
    const personal = await prisma.employeePersonal.findUniqueOrThrow({
      where: { employeeId: ids.self },
    });
    expect([personal.domicileAddress, personal.originCity]).toEqual(["Jl. Baru 2", "Samarinda"]);
    const row = await prisma.dataChangeRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(row.status).toBe("APPROVED");
    expect(row.previous).toEqual({ domicileAddress: "Jl. Lama 1", originCity: null });
    // EMP-D5: riwayat per field dari pengajuan (nilai lama → baru), satu kelompok, oleh reviewer.
    const changes = await prisma.employeeFieldChange.findMany({
      where: { employeeId: ids.self, refId: requestId },
      orderBy: { field: "asc" },
    });
    expect(
      changes.map((c) => [c.source, c.section, c.field, c.oldValue, c.newValue, c.changedBy]),
    ).toEqual([
      ["DATA_CHANGE", "PERSONAL", "domicileAddress", "Jl. Lama 1", "Jl. Baru 2", hrFull.account.id],
      ["DATA_CHANGE", "PERSONAL", "originCity", null, "Samarinda", hrFull.account.id],
    ]);
    expect(await code(await decide(hrFull, requestId, "REJECT", "x"))).toBe(
      "BUSINESS_RULE_VIOLATION",
    );
    const note = await prisma.notification.findFirstOrThrow({
      where: { recipientAccountId: emp.account.id, type: "employee.data_change_decided" },
    });
    expect(note.title).toContain("disetujui");
  });

  test("T10: NIK pengajuan bentrok dengan karyawan nonaktif PT sama → 409 tanpa nama/id pemilik", async () => {
    const nik = `64${RUN.replace(/\D/g, "7").padEnd(6, "7")}00000077`.slice(0, 16);
    const inactive = await employee("NA", {
      isActive: false,
      personal: { create: { ktpNumber: nik } },
    });
    try {
      const res = await submit(emp, "PERSONAL", { ktpNumber: nik });
      expect(res.status).toBe(201);
      const id = (await body(res)).data.id as string;
      const decided = await decide(hrFull, id, "APPROVE");
      const text = await decided.text();
      expect(decided.status).toBe(409);
      expect(text).toContain("milik karyawan nonaktif di PT ini");
      expect(text).not.toContain(inactive);
      expect(text).not.toContain(`Pengaju ${RUN} NA`);
      expect(text).not.toContain(nik);
      await prisma.dataChangeRequest.delete({ where: { id } });
    } finally {
      await prisma.employee.delete({ where: { id: inactive } });
    }
  });
});

describe("kontak darurat, keluarga, batal", () => {
  test("kontak darurat: HR ber-grant review saja boleh memutuskan; tolak wajib alasan", async () => {
    const id = (
      await body(await submit(emp, "EMERGENCY", { name: "Kontak Baru", phone: "081234567890" }))
    ).data.id;
    expect((await decide(hrReview, id, "REJECT")).status).toBe(400);
    expect((await decide(hrReview, id, "REJECT", "Nomor tidak aktif")).status).toBe(200);
    const mine = (await body(await call("GET", "/self/data-changes", emp.headers))).data as {
      id: string;
      status: string;
      reviewNote: string;
    }[];
    expect(mine.find((r) => r.id === id)).toMatchObject({
      status: "REJECTED",
      reviewNote: "Nomor tidak aktif",
    });
  });

  test("keluarga: pemilik membatalkan; orang lain tidak bisa", async () => {
    const id = (
      await body(
        await submit(emp, "FAMILY", {
          members: [
            { name: `Pasangan ${RUN}`, relationship: "SPOUSE" },
            { name: `Anak ${RUN}`, relationship: "CHILD", birthDate: "2020-01-01" },
          ],
        }),
      )
    ).data.id;
    expect((await call("POST", `/data-changes/${id}/cancel`, empOther.headers)).status).toBe(404);
    expect((await call("POST", `/data-changes/${id}/cancel`, emp.headers)).status).toBe(200);
    expect(await prisma.familyMember.count({ where: { employeeId: ids.self } })).toBe(1);
  });

  test("keluarga disetujui: anggota yang sama diperbarui, kolom lain (pendidikan, pekerjaan) tidak hilang", async () => {
    const [existing] = await prisma.familyMember.findMany({ where: { employeeId: ids.self } });
    if (!existing) throw new Error("data uji keluarga tidak ada");
    await prisma.familyMember.update({
      where: { id: existing.id },
      data: { education: "S1", occupation: "Guru", gender: "FEMALE" },
    });
    const id = (
      await body(
        await submit(emp, "FAMILY", {
          members: [
            {
              name: ` ${existing.name.toUpperCase()} `,
              relationship: existing.relationship,
              phoneNumber: "081200001111",
            },
            { name: `Anak Baru ${RUN}`, relationship: "CHILD", birthDate: "2021-02-03" },
          ],
        }),
      )
    ).data.id;
    expect((await decide(hrFull, id, "APPROVE")).status).toBe(200);
    const after = await prisma.familyMember.findMany({
      where: { employeeId: ids.self },
      orderBy: { createdAt: "asc" },
    });
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({
      id: existing.id,
      education: "S1",
      occupation: "Guru",
      gender: "FEMALE",
      phoneNumber: "081200001111",
    });
    expect(after[1]?.name).toBe(`Anak Baru ${RUN}`);
    // Kembalikan data uji untuk test berikutnya.
    await prisma.familyMember.delete({ where: { id: after[1]?.id as string } });
    await prisma.familyMember.update({ where: { id: existing.id }, data: { name: existing.name } });
  });

  test("HR memeriksa pengajuannya sendiri → 403", async () => {
    const id = (await body(await submit(hrSelf, "EMERGENCY", { name: "Kontak HR" }))).data.id;
    expect((await decide(hrSelf, id, "APPROVE")).status).toBe(403);
    expect((await decide(sa, id, "APPROVE")).status).toBe(200);
  });
});

describe("rekening & dokumen", () => {
  for (const valid of [false, true]) {
    test(`referensi yang muncul saat verifikasi tidak dibersihkan (valid=${valid})`, async () => {
      const path = `employees/${ids.self}/documents/${crypto.randomUUID()}.pdf`;
      const documentTypeId = await typeId("KTP");
      fake.putObject(BUCKET, path, { size: valid ? 1000 : 0, contentType: "application/pdf" });
      const raceApp = createApp({
        logger: createLogger("error", () => {}),
        tokenVerifier: testVerifier,
        storage: {
          ...fake.storage,
          async getObjectInfo(bucket, key) {
            await prisma.employeeDocument.create({
              data: {
                employeeId: ids.self,
                type: "KTP",
                documentTypeId,
                storagePath: key,
                mimeType: "application/pdf",
                sizeBytes: 1000,
                uploadedBy: hrPlain.account.id,
              },
            });
            return fake.storage.getObjectInfo(bucket, key);
          },
        },
        storagePathPrefix: "",
      });
      const res = await raceApp.request("/api/v1/data-changes", {
        method: "POST",
        headers: { ...emp.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ section: "DOCUMENT", data: { documentTypeId, path } }),
      });
      expect(res.status).toBe(valid ? 409 : 422);
      expect(fake.removed).not.toContain(`${BUCKET}/${path}`);
      expect(fake.has(BUCKET, path)).toBe(true);
    });
  }

  test("pengajuan ganda membersihkan unggahan baru, bukan dokumen pengajuan pertama", async () => {
    const first = await uploadMine(emp, "BANK");
    const bank = { bankName: "Bank Uji", accountNumber: "1234567890" };
    const submitted = await submit(emp, "BANK", { ...bank, bankBookPath: first.path });
    expect(submitted.status).toBe(201);
    const second = await uploadMine(emp, "BANK");
    expect((await submit(emp, "BANK", { ...bank, bankBookPath: second.path })).status).toBe(409);
    expect(fake.removed).toContain(`${BUCKET}/${second.path}`);
    expect(fake.removed).not.toContain(`${BUCKET}/${first.path}`);
    const id = (await body(submitted)).data.id;
    expect((await call("POST", `/data-changes/${id}/cancel`, emp.headers)).status).toBe(200);
  });

  for (const deleted of [false, true]) {
    for (const valid of [false, true]) {
      test(`path dokumen HR ditolak tanpa menghapus objek (deleted=${deleted}, valid=${valid})`, async () => {
        const path = `employees/${ids.self}/documents/${crypto.randomUUID()}.pdf`;
        const documentTypeId = await typeId("KTP");
        await prisma.employeeDocument.create({
          data: {
            employeeId: ids.self,
            type: "KTP",
            documentTypeId,
            storagePath: path,
            mimeType: "application/pdf",
            sizeBytes: 1000,
            uploadedBy: hrPlain.account.id,
            status: "VERIFIED",
            deletedAt: deleted ? new Date() : null,
          },
        });
        fake.putObject(BUCKET, path, {
          size: valid ? 1000 : 0,
          contentType: valid ? "application/pdf" : "text/html",
        });
        const res = await submit(emp, "DOCUMENT", { documentTypeId, path });
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        expect(fake.removed).not.toContain(`${BUCKET}/${path}`);
        expect(fake.has(BUCKET, path)).toBe(true);
        expect(
          await prisma.dataChangeRequest.count({ where: { document: { storagePath: path } } }),
        ).toBe(0);
      });
    }
  }

  for (const suffix of ["../other.pdf", "%2e%2e/other.pdf", "nested/file.pdf", "..\\other.pdf"]) {
    test(`path pengajuan menolak traversal: ${suffix}`, async () => {
      const path = `employees/${ids.self}/documents/${suffix}`;
      fake.putObject(BUCKET, path, { size: 0, contentType: "text/html" });
      expect(
        (await submit(emp, "DOCUMENT", { documentTypeId: await typeId("KTP"), path })).status,
      ).toBe(422);
      expect(fake.removed).not.toContain(`${BUCKET}/${path}`);
    });
  }

  test("rekening: buku tabungan wajib; menunggu = dokumen belum berlaku; setujui → rekening & dokumen aktif", async () => {
    expect(
      (
        await submit(emp, "BANK", {
          bankName: "BNI",
          accountNumber: "9999888877",
          accountHolder: "Baru",
        })
      ).status,
    ).toBe(400);
    const { path } = await uploadMine(emp, "BANK");
    const res = await submit(emp, "BANK", {
      bankName: "BNI",
      accountNumber: "9999888877",
      accountHolder: "Baru",
      bankBookPath: path,
    });
    expect(res.status).toBe(201);
    const id = (await body(res)).data.id;
    const pending = await prisma.employeeDocument.findFirstOrThrow({
      where: { storagePath: path },
    });
    expect([pending.status, pending.isCurrent]).toEqual(["PENDING_REVIEW", false]);
    const own = (await body(await call("GET", `/data-changes/${id}`, emp.headers))).data;
    expect(own.proposed.accountNumber).toBe("••••8877");
    expect(own.access).toEqual({ review: false, cancel: true });
    expect((await decide(hrFull, id, "APPROVE")).status).toBe(403);
    const full = (await body(await call("GET", `/data-changes/${id}`, hrBank.headers))).data;
    expect(full.proposed.accountNumber).toBe("9999888877");
    expect(full.document.url).toContain("storage.test/sign");
    expect((await decide(hrBank, id, "APPROVE")).status).toBe(200);
    const bank = await prisma.employeeBankAccount.findUniqueOrThrow({
      where: { employeeId: ids.self },
    });
    expect(bank.accountNumber).toBe("9999888877");
    const active = await prisma.employeeDocument.findFirstOrThrow({ where: { storagePath: path } });
    expect([active.status, active.isCurrent, active.version]).toEqual(["VERIFIED", true, 1]);
    const bankChanges = await prisma.employeeFieldChange.findMany({
      where: { employeeId: ids.self, source: "DATA_CHANGE", section: { in: ["BANK", "DOCUMENT"] } },
    });
    expect(bankChanges.find((c) => c.field === "accountNumber")?.newValue).toBe("9999888877");
    expect(bankChanges.find((c) => c.field === "document")?.newValue).toMatch(/· v1$/);
    expect(new Set(bankChanges.map((c) => c.groupId)).size).toBe(1);
    // Buku tabungan tampil di tab Rekening bagi pemegang grant rekening (tanpa grant dokumen).
    const bankDocs = (
      await body(await call("GET", `/employees/${ids.self}/documents`, hrBank.headers))
    ).data as {
      documents: { id: string; documentType: { code: string } }[];
      access: { writeBankBook: boolean };
    };
    const book = bankDocs.documents.find((d) => d.documentType.code === "BANK_BOOK");
    expect(book?.id).toBe(active.id);
    expect(bankDocs.access.writeBankBook).toBe(true);
    expect(
      (await call("GET", `/employees/${ids.self}/documents/${active.id}/url`, hrBank.headers))
        .status,
    ).toBe(200);
    const plain = (
      await body(await call("GET", `/employees/${ids.self}/documents`, hrPlain.headers))
    ).data as { documents: { documentType: { code: string } }[] };
    expect(plain.documents.some((d) => d.documentType.code === "BANK_BOOK")).toBe(false);
  });

  test("EMP-D16: pengajuan KTP sampai 7 MB; lebih 1 byte ditolak & file dibuang", async () => {
    const documentTypeId = await typeId("KTP");
    const MB = 1024 * 1024;
    const submitSize = async (size: number) => {
      const { path } = await uploadMine(emp, "DOCUMENT", documentTypeId);
      fake.putObject(BUCKET, path, { size, contentType: "application/pdf" });
      return { res: await submit(emp, "DOCUMENT", { documentTypeId, path }), path };
    };
    const over = await submitSize(7 * MB + 1);
    expect(over.res.status).toBe(422);
    expect(((await over.res.json()) as ErrorBody).error.message).toContain("maksimal 7 MB");
    expect(fake.has(BUCKET, over.path)).toBe(false);
    expect((await submitSize(7 * MB)).res.status).toBe(201);
  });

  test("dokumen: hanya jenis yang boleh diunggah karyawan; kedaluwarsa wajib; tolak → file dihapus", async () => {
    const simper = await uploadMine(emp, "DOCUMENT", await typeId("SIMPER"));
    expect(await code(simper.res)).toBe("BUSINESS_RULE_VIOLATION");
    // SIO: boleh diunggah karyawan, bermasa berlaku, tidak sensitif (SIM tanpa masa berlaku sejak D-061).
    const sio = await typeId("SIO");
    const { path } = await uploadMine(emp, "DOCUMENT", sio);
    expect((await submit(emp, "DOCUMENT", { documentTypeId: sio, path })).status).toBe(400);
    const res = await submit(emp, "DOCUMENT", {
      documentTypeId: sio,
      path,
      documentNumber: "SIO-QA",
      expiresAt: "2030-01-01",
    });
    expect(res.status).toBe(201);
    const id = (await body(res)).data.id;
    expect((await decide(hrReview, id, "REJECT", "Foto buram")).status).toBe(200);
    const doc = await prisma.employeeDocument.findFirstOrThrow({ where: { storagePath: path } });
    expect(doc.status).toBe("REJECTED");
    expect(doc.deletedAt).not.toBeNull();
    expect(fake.removed).toContain(`${BUCKET}/${path}`);
  });
});

describe("Arsip › Data Keluarga & Data Bank", () => {
  test("butuh grant baca; cakupan PT; dibaca diaudit", async () => {
    expect((await call("GET", "/archive/families", hrPlain.headers)).status).toBe(403);
    expect((await call("GET", "/archive/bank-accounts", hrFull.headers)).status).toBe(403);
    const families = (await body(await call("GET", `/archive/families?q=${RUN}`, hrFull.headers)))
      .data as {
      name: string;
    }[];
    expect(families.map((f) => f.name)).toEqual([`Pasangan ${RUN}`]);
    const banks = (await body(await call("GET", `/archive/bank-accounts?q=${RUN}`, hrBank.headers)))
      .data as {
      accountNumber: string;
    }[];
    expect(banks.map((b) => b.accountNumber)).toEqual(["9999888877"]);
    expect(
      await prisma.auditLog.count({
        where: {
          action: "employee.sensitive.read",
          actorAccountId: hrBank.account.id,
          entityId: "bank-accounts",
        },
      }),
    ).toBe(1);
    expect((await call("GET", "/archive/families", emp.headers)).status).toBe(403);
  });
});

// ONB-D7 (W2a): lampiran ESS diperiksa isinya; URL unggah dibatasi 30/jam per akun.
describe("keamanan unggah ESS (ONB-D7)", () => {
  test("klaim PDF berisi HTML → 422 & objek dibuang; tidak ada pengajuan", async () => {
    const res = await call("POST", "/self/documents/upload-url", empOther.headers, {
      purpose: "BANK",
      contentType: "application/pdf",
    });
    expect(res.status).toBe(200);
    const { path } = (await body(res)).data as { path: string };
    const html = new TextEncoder().encode("<html><script>x</script></html>");
    fake.putObject(BUCKET, path, { size: html.byteLength, contentType: "application/pdf" }, html);
    const submitted = await submit(empOther, "BANK", {
      bankName: "Bank Uji",
      accountNumber: "9988776655",
      bankBookPath: path,
    });
    expect(submitted.status).toBe(422);
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("URL unggah ke-31 dalam satu jam → 429 RATE_LIMITED; tercatat di audit", async () => {
    const action = "employee.data_change.upload_url";
    const accountId = empOther.account.id;
    const count = () => prisma.auditLog.count({ where: { actorAccountId: accountId, action } });
    const before = await count();
    expect(before).toBeGreaterThanOrEqual(1);
    await prisma.auditLog.createMany({
      data: Array.from({ length: 30 - before }, () => ({
        actorAccountId: accountId,
        action,
        entityType: "employee.employee",
        occurredAt: new Date(Date.now() - 5 * 60_000),
      })),
    });
    const res = await call("POST", "/self/documents/upload-url", empOther.headers, {
      purpose: "BANK",
      contentType: "application/pdf",
    });
    expect(res.status).toBe(429);
    expect(((await res.json()) as ErrorBody).error.code).toBe("RATE_LIMITED");
    await prisma.auditLog.deleteMany({ where: { actorAccountId: accountId, action } });
  });
});
