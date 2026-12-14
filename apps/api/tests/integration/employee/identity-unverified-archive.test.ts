import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// EMP-D11 (sisa temuan G5 butir 4–5): HR/SA yang belum lolos verifikasi identitas tidak melihat baris
// sensitif MILIKNYA SENDIRI lewat Arsip (Keluarga, Data Bank, Data File sensitif) maupun ekspornya, dan
// pengajuan ubah data miliknya 403 (bukan 404). Baris karyawan lain dalam cakupannya tetap tampil.
// Plus regresi IDOR: dokumen karyawan lain tidak bisa dibuka lewat path karyawan sendiri.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`iua${RUN.toLowerCase()}`);
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: createFakeStorage().storage,
  storagePathPrefix: `test/iua${RUN.toLowerCase()}/`,
});

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const json = async (res: Response) => (await res.json()) as any;

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let hr: Login; // HR ber-grant, tertaut ke `self` yang belum verifikasi
let other: Login; // karyawan biasa (pemilik dokumen `other`)
let hrVerified: Login; // HR PT yang sama tanpa karyawan tertaut (pembanding laporan)
const SELF_ACC = `11${RUN.replace(/\D/g, "7").padEnd(8, "1")}`;
const OTHER_ACC = `22${RUN.replace(/\D/g, "8").padEnd(8, "2")}`;
const SELF_KTP = `KTPS${RUN}`;
const OTHER_KTP = `KTPO${RUN}`;
const ids = {
  department: "",
  position: "",
  status: "",
  self: "",
  other: "",
  selfKtp: "",
  selfPlain: "",
  otherKtp: "",
  request: "",
  period: "",
};

const withLockOff = async (run: () => Promise<void>) => {
  const before = process.env.ONBOARDING_IDENTITY_LOCK;
  process.env.ONBOARDING_IDENTITY_LOCK = "off";
  try {
    await run();
  } finally {
    if (before === undefined) delete process.env.ONBOARDING_IDENTITY_LOCK;
    else process.env.ONBOARDING_IDENTITY_LOCK = before;
  }
};

beforeAll(async () => {
  const acp = await acpCompanyId();
  ids.department = (await prisma.department.create({ data: { name: `Dept IUA ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab IUA ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status IUA ${RUN}` } })).id;
  const base = {
    companyId: acp,
    joinDate: new Date("2024-01-02T00:00:00.000Z"),
    employmentStatusId: ids.status,
    positionId: ids.position,
  };
  ids.self = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `IUA-${RUN}-1`,
        fullName: `HR Belum Verifikasi IUA ${RUN}`,
        completionRequired: true,
        personal: { create: { birthDate: new Date("1991-02-03T00:00:00.000Z") } },
        bankAccount: {
          create: { bankName: "BCA", accountNumber: SELF_ACC, accountHolder: "Pemilik Self" },
        },
        familyMembers: { create: [{ name: `Keluarga Self IUA ${RUN}`, relationship: "MOTHER" }] },
      },
    })
  ).id;
  ids.other = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `IUA-${RUN}-2`,
        fullName: `Karyawan Lain IUA ${RUN}`,
        personal: { create: { birthDate: new Date("1988-02-10T00:00:00.000Z") } },
        bankAccount: {
          create: { bankName: "BRI", accountNumber: OTHER_ACC, accountHolder: "Pemilik Lain" },
        },
        familyMembers: { create: [{ name: `Keluarga Lain IUA ${RUN}`, relationship: "FATHER" }] },
      },
    })
  ).id;
  const ktp = await prisma.documentType.findUniqueOrThrow({ where: { code: "KTP" } });
  const plain = await prisma.documentType.findFirstOrThrow({
    where: { sensitive: false, deletedAt: null },
  });
  const doc = (employeeId: string, documentTypeId: string, documentNumber: string) =>
    prisma.employeeDocument.create({
      data: {
        employeeId,
        type: "OTHER",
        documentTypeId,
        documentNumber,
        storagePath: `test/iua${RUN.toLowerCase()}/${crypto.randomUUID()}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 1000,
        uploadedBy: crypto.randomUUID(),
      },
    });
  ids.selfKtp = (await doc(ids.self, ktp.id, SELF_KTP)).id;
  ids.selfPlain = (await doc(ids.self, plain.id, `PLN${RUN}`)).id;
  ids.otherKtp = (await doc(ids.other, ktp.id, OTHER_KTP)).id;
  hr = await auth.loginAs("HR_ADMIN", {
    employeeId: ids.self,
    grants: [
      { permission: "EMPLOYEE_PERSONAL_READ" },
      { permission: "EMPLOYEE_BANK_READ" },
      { permission: "EMPLOYEE_DOCUMENTS_READ" },
    ],
  });
  other = await auth.loginAs("EMPLOYEE", { employeeId: ids.other });
  hrVerified = await auth.loginAs("HR_ADMIN");
  // Slip terbit milik `self` (periode di tahun jauh agar tidak bentrok dengan data lain).
  const year = 2060 + Math.floor(Math.random() * 30);
  ids.period = (
    await prisma.payrollPeriod.create({
      data: {
        companyId: acp,
        periodStart: new Date(`${year}-01-01T00:00:00.000Z`),
        periodEnd: new Date(`${year}-01-31T00:00:00.000Z`),
        cutoffDate: new Date(`${year}-01-25T00:00:00.000Z`),
        source: "IMPORT",
        status: "PUBLISHED",
        publishedAt: new Date(),
        createdBy: hrVerified.account.id,
      },
    })
  ).id;
  await prisma.payslip.create({
    data: {
      periodId: ids.period,
      employeeId: ids.self,
      header: {
        employeeNumber: `IUA-${RUN}-1`,
        fullName: `HR Belum Verifikasi IUA ${RUN}`,
        jobPosition: "-",
        organization: "-",
        companyName: "ACP",
        gradeLevel: "-",
        ptkp: null,
        npwp: null,
        bankName: "BCA",
        accountNumber: SELF_ACC,
      },
      totalEarnings: 0,
      totalDeductions: 0,
      takeHomePay: 0,
      totalBenefits: 0,
      compensationNet: 0,
      publishedAt: new Date(),
      createdBy: hrVerified.account.id,
    },
  });
  ids.request = (
    await prisma.dataChangeRequest.create({
      data: {
        employeeId: ids.self,
        section: "EMERGENCY",
        payload: { emergencyContactName: "Kontak Baru" },
        submittedBy: hr.account.id,
      },
    })
  ).id;
});

afterAll(async () => {
  const employeeIds = [ids.self, ids.other];
  await prisma.payrollPeriod.deleteMany({ where: { id: ids.period } });
  await auth.cleanup();
  await prisma.auditLog.deleteMany({ where: { entityId: { in: employeeIds } } });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await disconnectPrisma();
});

const list = async (who: Login, category: string) => {
  const res = await call("GET", `/archive/${category}?q=IUA%20${RUN}`, who.headers);
  expect(res.status).toBe(200);
  return (await json(res)).data as { employee: { id: string }; documentNumber?: string }[];
};
const docList = async (who: Login) => {
  const res = await call("GET", `/archive/documents?q=${RUN}&pageSize=100`, who.headers);
  expect(res.status).toBe(200);
  return (await json(res)).data as { employee: { id: string }; documentNumber: string | null }[];
};
const exportRows = async (who: Login, category: string, q: string) => {
  const res = await call(
    "GET",
    `/archive/${category}/export?q=${encodeURIComponent(q)}`,
    who.headers,
  );
  expect(res.status).toBe(200);
  return (await json(res)).data.rows as number;
};

describe("HR belum verifikasi identitas (saklar kunci mati, staging)", () => {
  test("Arsip Keluarga & Data Bank: baris sendiri tidak tampil, baris karyawan lain tetap tampil", () =>
    withLockOff(async () => {
      for (const category of ["families", "bank-accounts"]) {
        const rows = await list(hr, category);
        const owners = rows.map((r) => r.employee.id);
        expect(owners).toContain(ids.other);
        expect(owners).not.toContain(ids.self);
      }
      const bank = await call("GET", `/archive/bank-accounts?q=IUA%20${RUN}`, hr.headers);
      const text = await bank.text();
      expect(text).toContain(OTHER_ACC);
      expect(text).not.toContain(SELF_ACC);
    }));

  test("Data File: dokumen sensitif sendiri tidak tampil; non-sensitif sendiri & sensitif orang lain tampil", () =>
    withLockOff(async () => {
      const numbers = (await docList(hr)).map((d) => d.documentNumber);
      expect(numbers).toContain(OTHER_KTP);
      expect(numbers).toContain(`PLN${RUN}`);
      expect(numbers).not.toContain(SELF_KTP);
    }));

  test("ekspor Arsip mengikuti: baris sendiri dilewati, baris karyawan lain ikut", () =>
    withLockOff(async () => {
      expect(await exportRows(hr, "families", `IUA ${RUN}`)).toBe(1);
      expect(await exportRows(hr, "bank-accounts", `IUA ${RUN}`)).toBe(1);
      // Dokumen: KTP orang lain + dokumen non-sensitif sendiri (KTP sendiri dilewati).
      expect(await exportRows(hr, "documents", RUN)).toBe(2);
    }));

  test("jalur lain ke dokumen sensitif sendiri tetap tertutup: detail tab & URL baca", () =>
    withLockOff(async () => {
      const own = await json(await call("GET", `/employees/${ids.self}/documents`, hr.headers));
      const codes = own.data.documents.map((d: { id: string }) => d.id);
      expect(codes).not.toContain(ids.selfKtp);
      const ownUrl = await call(
        "GET",
        `/employees/${ids.self}/documents/${ids.selfKtp}/url`,
        hr.headers,
      );
      expect(ownUrl.status).toBe(404);
      expect((await json(ownUrl)).error.message).toBe("Dokumen tidak ditemukan.");
      // Dokumen sensitif karyawan lain lolos pemeriksaan akses (storage uji tidak punya objeknya, jadi
      // jawabannya "File dokumen tidak tersedia", bukan "Dokumen tidak ditemukan").
      const otherUrl = await call(
        "GET",
        `/employees/${ids.other}/documents/${ids.otherKtp}/url`,
        hr.headers,
      );
      expect((await json(otherUrl)).error.message).toBe("File dokumen tidak tersedia.");
    }));

  test("pengajuan ubah data milik sendiri: lihat & batal 403 dengan pesan verifikasi (bukan 404)", () =>
    withLockOff(async () => {
      for (const [method, path] of [
        ["GET", `/data-changes/${ids.request}`],
        ["POST", `/data-changes/${ids.request}/cancel`],
      ] as const) {
        const res = await call(method, path, hr.headers);
        expect(res.status).toBe(403);
        expect((await json(res)).error.message).toContain("Verifikasi identitas");
      }
      const row = await prisma.dataChangeRequest.findUniqueOrThrow({ where: { id: ids.request } });
      expect(row.status).toBe("PENDING");
    }));
});

describe("HR belum verifikasi: jalur penebak tanggal lahir (kunci verifikasi) tertutup", () => {
  test("reset batas percobaan verifikasi milik sendiri 403", () =>
    withLockOff(async () => {
      const res = await call("POST", `/onboarding/${ids.self}/identity-reset`, hr.headers);
      expect(res.status).toBe(403);
    }));

  test("PDF slip gaji sendiri (sandi = tanggal lahir) 403 dan pdfAvailable false; detail tetap terbuka", () =>
    withLockOff(async () => {
      const detail = await call("GET", `/payslips/me/${ids.period}`, hr.headers);
      expect(detail.status).toBe(200);
      const body = await json(detail);
      expect(body.data.pdfAvailable).toBe(false);
      expect(JSON.stringify(body)).not.toContain(SELF_ACC);
      const pdf = await call("GET", `/payslips/me/${ids.period}/pdf`, hr.headers);
      expect(pdf.status).toBe(403);
      expect((await json(pdf)).error.message).toContain("Verifikasi identitas");
    }));

  test("laporan Ulang Tahun & Demografi melewati diri sendiri; karyawan lain tetap tampil", () =>
    withLockOff(async () => {
      const birthdays = async (who: Login) => {
        const res = await call("GET", "/reports/birthdays?year=2026&month=2", who.headers);
        expect(res.status).toBe(200);
        return ((await json(res)).data.rows as { id?: string; employeeId?: string }[]).map(
          (r) => r.employeeId ?? r.id,
        );
      };
      const mine = await birthdays(hr);
      expect(mine).toContain(ids.other);
      expect(mine).not.toContain(ids.self);
      expect(await birthdays(hrVerified)).toContain(ids.self);
      const total = async (who: Login) =>
        (await json(await call("GET", "/reports/demographics", who.headers))).data.total as number;
      expect(await total(hr)).toBe((await total(hrVerified)) - 1);
    }));
});

describe("regresi IDOR dokumen", () => {
  test("karyawan tidak bisa membuka dokumen orang lain lewat path dirinya sendiri", async () => {
    const res = await call(
      "GET",
      `/employees/${ids.other}/documents/${ids.selfKtp}/url`,
      other.headers,
    );
    expect(res.status).toBe(404);
    expect((await call("GET", `/employees/${ids.self}/documents`, other.headers)).status).toBe(404);
    expect((await call("GET", "/archive/documents", other.headers)).status).toBe(403);
  });
});
