import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { PDFDocument } from "@cantoo/pdf-lib";
import { z } from "@hono/zod-openapi";
import { strFromU8, unzipSync } from "fflate";
import { createApp } from "../../../src/app.ts";
import { getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import {
  adminPeriodSchema,
  adminSlipSchema,
  importResultSchema,
  mySlipSchema,
  mySlipSummarySchema,
  periodSchema,
  slipSchema,
} from "../../../src/modules/payroll/payroll.contract.ts";
import * as payslipPdf from "../../../src/modules/payroll/payslip-pdf.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";
import { createFakeEmailSender } from "../../helpers/email.ts";

const RUN = crypto.randomUUID().slice(0, 8);
const prisma = getPrisma();
const auth = createAuthFixture(`pay-${RUN}`);
const email = createFakeEmailSender();
const logs: unknown[] = [];
const app = createApp({
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  emailSender: email.sender,
  logger: createLogger("error", (line) => logs.push(line)),
});
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Login,
  hr: Login,
  hrOther: Login,
  noGrant: Login,
  personnel: Login,
  manager: Login,
  self: Login,
  outsider: Login;
let company = "",
  otherCompany = "",
  department = "",
  position = "",
  status = "",
  periodId = "";
let employee = "",
  second = "",
  hrEmployee = "",
  missingDob = "",
  outsideEmployee = "";
let createdStatus = false;
const employees: string[] = [];
const date = (s: string) => new Date(`${s}T00:00:00Z`);
const base = "/payslip-periods";
const period = () => `${base}/${periodId}`;
const call = (method: string, path: string, login?: Login, input?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: {
      ...login?.headers,
      ...(input === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  });
async function data<T extends z.ZodType>(
  response: Response,
  schema: T,
  status = 200,
): Promise<z.infer<T>> {
  const body: unknown = await response.json();
  expect({ status: response.status, body }).toMatchObject({ status });
  return schema.parse((body as { data: unknown }).data);
}
const nip = (id: string) => `PAY-${RUN}-${employees.indexOf(id)}`;
const row = (
  id: string,
  values: Record<string, string | number | null> = { BASIC_SALARY: "9876543.21" },
  rowNumber = 2,
) => ({ employeeNumber: nip(id), rowNumber, values });
const input = () => ({
  slip: [row(employee), row(second, { BASIC_SALARY: "4567890.12" }, 3)],
  compensation: [row(employee, { OVERTIME: "345678.90", ATTENDANCE_DEDUCTION: "12345.67" })],
});
async function makeEmployee(
  companyId = company,
  personal = true,
  extra: { joinDate?: Date; endDate?: Date; isActive?: boolean } = {},
) {
  const id = crypto.randomUUID();
  employees.push(id);
  await prisma.employee.create({
    data: {
      id,
      companyId,
      employeeNumber: nip(id),
      fullName: `PAY ${RUN} ${employees.length}`,
      employmentStatusId: status,
      positionId: position,
      joinDate: date("2020-01-01"),
      ...extra,
      ...(personal
        ? {
            personal: {
              create: {
                birthDate: date("1990-08-17"),
                npwpNumber: "123456789012345",
                ptkpStatus: "TK0",
              },
            },
            bankAccount: { create: { bankName: "Bank Uji", accountNumber: "1234567890123" } },
          }
        : {}),
    },
  });
  return id;
}
beforeAll(async () => {
  company = await createTestCompany(`P${RUN.slice(0, 7)}`, `Payroll ${RUN}`);
  otherCompany = await createTestCompany(`Q${RUN.slice(0, 7)}`, `Payroll other ${RUN}`);
  department = (await prisma.department.create({ data: { name: `PAY ${RUN}` } })).id;
  position = (
    await prisma.position.create({ data: { departmentId: department, name: `PAY ${RUN}` } })
  ).id;
  const existing = await prisma.employmentStatus.findUnique({ where: { category: "PERMANENT" } });
  createdStatus = !existing;
  status =
    existing?.id ??
    (await prisma.employmentStatus.create({ data: { name: `PAY ${RUN}`, category: "PERMANENT" } }))
      .id;
  employee = await makeEmployee();
  second = await makeEmployee();
  hrEmployee = await makeEmployee();
  missingDob = await makeEmployee(company, false);
  outsideEmployee = await makeEmployee(otherCompany);
  sa = await auth.loginAs("SUPER_ADMIN");
  hr = await auth.loginAs("HR_ADMIN", {
    companies: [company],
    employeeId: hrEmployee,
    grants: [{ permission: "PAYROLL_PAYSLIP_MANAGE" }],
  });
  hrOther = await auth.loginAs("HR_ADMIN", {
    companies: [otherCompany],
    grants: [{ permission: "PAYROLL_PAYSLIP_MANAGE" }],
  });
  noGrant = await auth.loginAs("HR_ADMIN", { companies: [company] });
  personnel = await auth.loginAs("HR_PERSONNEL", { employeeId: second, companies: [company] });
  manager = await auth.loginAs("MANAGER", { employeeId: await makeEmployee() });
  self = await auth.loginAs("EMPLOYEE", { employeeId: employee });
  outsider = await auth.loginAs("EMPLOYEE", { employeeId: outsideEmployee });
});
afterAll(async () => {
  await prisma.payrollPeriod.deleteMany({ where: { companyId: { in: [company, otherCompany] } } });
  await prisma.overtimeRequest.deleteMany({ where: { employeeId: { in: employees } } });
  await prisma.attendanceDay.deleteMany({ where: { employeeId: { in: employees } } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.deleteMany({ where: { id: position } });
  await prisma.department.deleteMany({ where: { id: department } });
  if (createdStatus) await prisma.employmentStatus.deleteMany({ where: { id: status } });
  await prisma.company.deleteMany({ where: { id: { in: [company, otherCompany] } } });
});

test("401 on every payroll route", async () => {
  const id = crypto.randomUUID();
  for (const [method, path, body] of [
    ["GET", base],
    ["POST", base, {}],
    ["GET", `${base}/${id}`],
    ["DELETE", `${base}/${id}`],
    ["GET", `${base}/${id}/template`],
    ["GET", `${base}/${id}/payslips`],
    ["POST", `${base}/${id}/import/preview`, {}],
    ["POST", `${base}/${id}/import/commit`, {}],
    ["POST", `${base}/${id}/publish`],
    ["PUT", `/payslips/${id}`, {}],
    ["GET", `/payslips/${id}/versions`],
    ["GET", `/payslips/${id}/pdf`],
    ["GET", "/payslips/me"],
    ["GET", `/payslips/me/${id}`],
    ["GET", `/payslips/me/${id}/pdf`],
  ] as const)
    expect((await call(method, path, undefined, body)).status).toBe(401);
});

test("create regular calendar period, duplicate 409, access matrix and company list", async () => {
  const p = await data(
    await call("POST", base, hr, {
      companyId: company,
      month: "2026-11",
      cutoffDate: "2026-11-25",
    }),
    periodSchema,
    201,
  );
  periodId = p.id;
  expect(p).toMatchObject({
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    source: "IMPORT",
    kind: "REGULAR",
    status: "DRAFT",
  });
  expect(
    (
      await call("POST", base, sa, {
        companyId: company,
        month: "2026-11",
        cutoffDate: "2026-11-25",
      })
    ).status,
  ).toBe(409);
  for (const [login, expected] of [
    [sa, 200],
    [hr, 200],
    [hrOther, 404],
    [noGrant, 403],
    [personnel, 403],
    [manager, 403],
    [self, 403],
    [outsider, 404],
  ] as const) {
    expect((await call("GET", period(), login)).status).toBe(expected);
    expect((await call("GET", `${period()}/payslips`, login)).status).toBe(expected);
    expect((await call("GET", `${period()}/template`, login)).status).toBe(expected);
    expect(
      (await call("POST", `${period()}/import/preview`, login, { slip: [], compensation: [] }))
        .status,
    ).toBe(expected);
  }
  for (const login of [noGrant, personnel, manager, self])
    expect((await call("GET", base, login)).status).toBe(403);
  const list = await data(await call("GET", base, hrOther), z.array(periodSchema));
  expect(list.some((p) => p.id === periodId)).toBe(false);
  expect(
    (
      await call("POST", base, hrOther, {
        companyId: company,
        month: "2026-10",
        cutoffDate: "2026-10-25",
      })
    ).status,
  ).toBe(403);
  expect((await call("GET", `/payslips/me/${periodId}`, self)).status).toBe(404);
  expect((await call("POST", `${period()}/publish`, sa)).status).toBe(409);
});

test("calendar employee overlap and template sheets, self excluded for HR", async () => {
  const left = await makeEmployee(company, true, { endDate: date("2026-11-01"), isActive: false });
  const joined = await makeEmployee(company, true, { joinDate: date("2026-11-30") });
  const before = await makeEmployee(company, true, {
    endDate: date("2026-10-31"),
    isActive: false,
  });
  const after = await makeEmployee(company, true, { joinDate: date("2026-12-01") });
  const response = await call("GET", `${period()}/template`, hr);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const xml = Object.values(files)
    .map((bytes) => strFromU8(bytes))
    .join("\n");
  expect(xml).toContain('name="Slip"');
  expect(xml).toContain('name="Kompensasi"');
  for (const id of [employee, second, left, joined]) expect(xml).toContain(nip(id));
  for (const id of [hrEmployee, before, after, outsideEmployee]) expect(xml).not.toContain(nip(id));
});

test("all-or-nothing validation; diagnostics never echo money or identifiers", async () => {
  const cases = [
    { slip: [row(employee, { BASIC_SALARY: "-9876543.21" })], compensation: [] },
    { slip: [row(employee, { BASIC_SALARY: "9876543.211" })], compensation: [] },
    { slip: [{ ...row(employee), employeeNumber: "UNKNOWN-9876543.21" }], compensation: [] },
    { slip: [row(employee), row(employee, {}, 3)], compensation: [] },
    { slip: [row(employee)], compensation: [row(employee, {}), row(employee, {}, 3)] },
    { slip: [row(outsideEmployee)], compensation: [] },
    { slip: [row(employee, { UNKNOWN: "9876543.21" })], compensation: [] },
    { slip: [row(employee, { PPH21: "9876543.21" })], compensation: [] },
    {
      slip: [row(employee), row(second, { BASIC_SALARY: "invalid-9876543.21" })],
      compensation: [],
    },
    {
      slip: [
        row(employee, {
          BASIC_SALARY: "9999999999999.99",
          FIXED_ALLOWANCE_FUNCTIONAL: "9999999999999.99",
        }),
      ],
      compensation: [],
    },
  ];
  for (const invalid of cases) {
    const preview = await data(
      await call("POST", `${period()}/import/preview`, sa, invalid),
      importResultSchema,
    );
    expect(preview.issues.length).toBeGreaterThan(0);
    const rejected = await call("POST", `${period()}/import/commit`, sa, invalid);
    expect(rejected.status).toBe(400);
    const error = await rejected.text();
    for (const sensitive of ["9876543", "9999999999999", "123456789012345", "1234567890123"])
      expect(error).not.toContain(sensitive);
    expect(await prisma.payslip.count({ where: { periodId } })).toBe(0);
  }
  const own = { slip: [row(hrEmployee)], compensation: [] };
  const preview = await data(
    await call("POST", `${period()}/import/preview`, hr, own),
    importResultSchema,
  );
  expect(preview.issues[0]?.message).toBe("baris Anda sendiri diisi SA");
  expect((await call("POST", `${period()}/import/commit`, hr, own)).status).toBe(400);
});

test("supporting attendance facts include approved real hours and Alpha only within inclusive calendar dates", async () => {
  for (const [workDate, dayStatus, overtimeStatus, proposedMin] of [
    ["2026-10-31", "ALPHA", "APPROVED", 300],
    ["2026-11-01", "ALPHA", "APPROVED", 90],
    ["2026-11-02", "LEAVE", "PENDING", 120],
    ["2026-11-03", "REJECTED", "REJECTED", 120],
    ["2026-11-04", "PENDING", "CANCELLED", 120],
    ["2026-11-30", "ALPHA", "APPROVED", 120],
    ["2026-12-01", "ALPHA", "APPROVED", 300],
  ] as const) {
    const day = await prisma.attendanceDay.create({
      data: {
        companyId: company,
        employeeId: employee,
        workDate: date(workDate),
        status: dayStatus,
        labels: [],
      },
    });
    await prisma.overtimeRequest.create({
      data: {
        dayId: day.id,
        companyId: company,
        employeeId: employee,
        workDate: date(workDate),
        dayType: "WORKDAY",
        formula: "SIX_DAY",
        rawMin: proposedMin,
        debtMin: 0,
        regularMin: 0,
        proposedMin,
        equivalentHours: "99.99",
        status: overtimeStatus,
        flags: [],
      },
    });
  }
  const { overtimeHoursByEmployee, alphaDaysByEmployee } = await import(
    "../../../src/modules/attendance/index.ts"
  );
  expect(
    (await overtimeHoursByEmployee([employee], "2026-11-01", "2026-11-30")).get(employee),
  ).toBe(3.5);
  expect((await alphaDaysByEmployee([employee], "2026-11-01", "2026-11-30")).get(employee)).toBe(2);
});

describe("publish and version lifecycle", () => {
  test("import preview and commit, 18 items, draft replacement and masking", async () => {
    const preview = await data(
      await call("POST", `${period()}/import/preview`, hr, input()),
      importResultSchema,
    );
    expect(preview).toEqual({
      issues: [],
      warnings: [],
      revisionReasonRequired: false,
      summary: { new: 2, changed: 0, unchanged: 0, skipped: 0 },
      changes: [
        expect.objectContaining({ kind: "NEW", takeHomePayBefore: null }),
        expect.objectContaining({ kind: "NEW", takeHomePayBefore: null }),
      ],
    });
    await data(await call("POST", `${period()}/import/commit`, hr, input()), importResultSchema);
    const secondPreview = await data(
      await call("POST", `${period()}/import/preview`, hr, input()),
      importResultSchema,
    );
    expect(secondPreview.summary).toEqual({ new: 0, changed: 0, unchanged: 2, skipped: 0 });
    expect(secondPreview.changes).toEqual([]);
    const admin = await data(
      await call("GET", `${period()}/payslips`, hr),
      z.array(adminSlipSchema),
    );
    expect(admin).toHaveLength(2);
    const s = admin.find((s) => s.employeeId === employee);
    expect(s).toBeDefined();
    expect(s?.items).toHaveLength(18);
    expect(s?.takeHomePay).toBe("9876543.21");
    expect(s?.compensationNet).toBe("333333.23");
    expect(s?.header.npwp).toBe("••••2345");
    expect(s?.header.accountNumber).toBe("••••0123");
    expect(s?.header).not.toHaveProperty("birthDate");
    expect(s?.missingBirthDate).toBe(false);
    const saRows = await data(
      await call("GET", `${period()}/payslips`, sa),
      z.array(adminSlipSchema),
    );
    expect(saRows.find((s) => s.employeeId === employee)?.header.npwp).toBe("123456789012345");
    const personalGrant = await auth.loginAs("HR_ADMIN", {
      companies: [company],
      grants: [{ permission: "PAYROLL_PAYSLIP_MANAGE" }, { permission: "EMPLOYEE_PERSONAL_READ" }],
    });
    const personalRows = await data(
      await call("GET", `${period()}/payslips`, personalGrant),
      z.array(adminSlipSchema),
    );
    expect(personalRows.find((s) => s.employeeId === employee)?.header.npwp).toBe(
      "123456789012345",
    );
    expect(personalRows.find((s) => s.employeeId === employee)?.header.accountNumber).toBe(
      "••••0123",
    );
    if (!s) throw new Error("Missing slip");
    const edited = await data(
      await call("PUT", `/payslips/${s.id}`, hr, { values: { BASIC_SALARY: "9876544.21" } }),
      slipSchema,
    );
    expect(edited.id).toBe(s.id);
    expect(edited.version).toBe(1);
    expect(
      (await call("PUT", `/payslips/${s.id}`, hr, { values: { UNKNOWN: "9876543.21" } })).status,
    ).toBe(400);
    for (const value of ["-9876543.21", "9876543.211"]) {
      const invalid = await call("PUT", `/payslips/${s.id}`, hr, {
        values: { BASIC_SALARY: value },
      });
      expect(invalid.status).toBe(400);
      expect(await invalid.text()).not.toContain("9876543");
    }
    await data(await call("POST", `${period()}/import/commit`, sa, input()), importResultSchema);
    await data(
      await call("POST", `${period()}/import/commit`, sa, {
        slip: [row(hrEmployee), row(missingDob)],
        compensation: [],
      }),
      importResultSchema,
    );
    const refreshed = await data(
      await call("GET", `${period()}/payslips`, hr),
      z.array(adminSlipSchema),
    );
    expect(refreshed.some((r) => r.employeeId === hrEmployee)).toBe(false);
    expect(refreshed.find((r) => r.employeeId === missingDob)?.missingBirthDate).toBe(true);
    const ownHr = await prisma.payslip.findFirstOrThrow({
      where: { periodId, employeeId: hrEmployee },
    });
    expect((await call("PUT", `/payslips/${ownHr.id}`, hr, { values: {} })).status).toBe(403);
    const populated = unzipSync(
      new Uint8Array(await (await call("GET", `${period()}/template`, hr)).arrayBuffer()),
    );
    expect(
      Object.values(populated)
        .map((b) => strFromU8(b))
        .join("\n"),
    ).toContain("9876543.21");
    expect(await prisma.payrollRun.count({ where: { periodId, kind: "IMPORT" } })).toBe(3);
    expect(
      await data(await call("GET", "/payslips/me", self), z.array(mySlipSummarySchema)),
    ).toEqual([]);
  });
  test("publish once, portal detail, protected PDF, 422 without birth date and audit", async () => {
    const p = await data(await call("POST", `${period()}/publish`, hr), periodSchema);
    expect(p.status).toBe("PUBLISHED");
    expect((await call("POST", `${period()}/publish`, sa)).status).toBe(409);
    expect((await call("DELETE", period(), sa)).status).toBe(409);
    expect(await prisma.payslip.count({ where: { periodId, publishedAt: null } })).toBe(0);
    const me = await data(await call("GET", "/payslips/me", self), z.array(mySlipSummarySchema));
    expect(me[0]?.period.id).toBe(periodId);
    const detail = await data(await call("GET", `/payslips/me/${periodId}`, self), mySlipSchema);
    expect(detail.takeHomePay).toBe("9876543.21");
    expect(detail.overtimeHours).toBe(3.5);
    expect(detail.alphaDays).toBe(2);
    expect(detail.header).not.toHaveProperty("birthDate");
    expect(detail.pdfAvailable).toBe(true);
    expect((await call("GET", `/payslips/me/${periodId}`, outsider)).status).toBe(404);
    expect((await call("GET", `/payslips/me/${periodId}/pdf`, outsider)).status).toBe(404);
    const pdf = await call("GET", `/payslips/me/${periodId}/pdf`, self);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("cache-control")).toBe("no-store");
    expect(pdf.headers.get("content-disposition")).not.toContain("9876543");
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    const text = Buffer.from(bytes).toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).toContain("/Encrypt");
    expect(text).not.toContain("9876543");
    const encrypted = await PDFDocument.load(bytes, { ignoreEncryption: true });
    expect(encrypted.isEncrypted).toBe(true);
    await expect(PDFDocument.load(bytes, { password: "incorrect" })).rejects.toThrow();
    const unlocked = await PDFDocument.load(bytes, { password: "17081990" });
    expect(unlocked.getPageCount()).toBe(1);
    const noDobSlip = await prisma.payslip.findFirstOrThrow({
      where: { periodId, employeeId: missingDob },
    });
    const noDobSelf = await auth.loginAs("EMPLOYEE", { employeeId: missingDob });
    // PAY-D11: rincian tetap tampil, tetapi PDF ditandai tidak tersedia sejak awal.
    const noDobDetail = await data(
      await call("GET", `/payslips/me/${periodId}`, noDobSelf),
      mySlipSchema,
    );
    expect(noDobDetail.pdfAvailable).toBe(false);
    for (const [path, login] of [
      [`/payslips/${noDobSlip.id}/pdf`, sa],
      [`/payslips/me/${periodId}/pdf`, noDobSelf],
    ] as const) {
      const res = await call("GET", path, login);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(
        "Lengkapi tanggal lahir lewat Ubah data untuk mengunduh PDF",
      );
    }
    for (const [login, expected] of [
      [sa, 200],
      [hr, 200],
      [hrOther, 404],
      [noGrant, 403],
      [personnel, 403],
      [manager, 403],
      [self, 403],
      [outsider, 404],
    ] as const) {
      expect((await call("GET", `/payslips/${detail.id}/versions`, login)).status).toBe(expected);
      expect((await call("GET", `/payslips/${detail.id}/pdf`, login)).status).toBe(expected);
      expect(
        (
          await call("PUT", `/payslips/${detail.id}`, login, {
            values: {},
            revisionReason: "Cek akses",
          })
        ).status,
      ).toBe(expected);
    }
    expect(
      await prisma.auditLog.count({
        where: {
          actorAccountId: self.account.id,
          action: "payroll.payslip.view",
          entityId: detail.id,
        },
      }),
    ).toBeGreaterThan(0);
    expect(
      await prisma.auditLog.count({
        where: {
          actorAccountId: self.account.id,
          action: "payroll.payslip.download",
          entityId: detail.id,
        },
      }),
    ).toBe(1);
  });
  test("EMP-D11: slip milik sendiri dari akun belum verifikasi identitas → NPWP & rekening tersamar", async () => {
    const before = await prisma.employee.findUniqueOrThrow({
      where: { id: employee },
      select: { completionRequired: true, identityVerifiedAt: true },
    });
    const full = await data(await call("GET", `/payslips/me/${periodId}`, self), mySlipSchema);
    expect(full.header.npwp).toBe("123456789012345");
    await prisma.employee.update({
      where: { id: employee },
      data: { completionRequired: true, identityVerifiedAt: null },
    });
    const previous = process.env.ONBOARDING_IDENTITY_LOCK;
    process.env.ONBOARDING_IDENTITY_LOCK = "off";
    try {
      const masked = await data(await call("GET", `/payslips/me/${periodId}`, self), mySlipSchema);
      expect(masked.header.npwp).toBe("••••2345");
      expect(masked.header.accountNumber).toBe("••••0123");
    } finally {
      if (previous === undefined) delete process.env.ONBOARDING_IDENTITY_LOCK;
      else process.env.ONBOARDING_IDENTITY_LOCK = previous;
      await prisma.employee.update({ where: { id: employee }, data: before });
    }
  });

  test("reimport revises only changed employee, preserves frozen header, no-op and edit revision", async () => {
    for (const revisionReason of [undefined, "", "  "]) {
      const res = await call("POST", `${period()}/import/commit`, sa, {
        ...input(),
        revisionReason,
      });
      expect(res.status).toBe(400);
    }
    await prisma.employee.update({
      where: { id: employee },
      data: { fullName: `PAY ${RUN} corrected name` },
    });
    const old = await prisma.payslip.findFirstOrThrow({
      where: { periodId, employeeId: employee, supersededAt: null },
    });
    const changed = {
      ...input(),
      slip: [row(employee, { BASIC_SALARY: "9876545.21" }), input().slip[1]],
      revisionReason: "Koreksi sesuai dokumen",
    };
    const preview = await data(
      await call("POST", `${period()}/import/preview`, sa, changed),
      importResultSchema,
    );
    expect(preview.summary).toEqual({ new: 0, changed: 1, unchanged: 1, skipped: 0 });
    expect(preview.changes).toEqual([
      {
        employeeNumber: nip(employee),
        fullName: expect.any(String),
        kind: "CHANGED",
        takeHomePayBefore: expect.any(String),
        takeHomePayAfter: expect.any(String),
      },
    ]);
    await data(await call("POST", `${period()}/import/commit`, sa, changed), importResultSchema);
    expect(
      (await prisma.payslip.findUniqueOrThrow({ where: { id: old.id } })).supersededAt,
    ).not.toBeNull();
    expect((await prisma.payslip.findUniqueOrThrow({ where: { id: old.id } })).header).toEqual(
      old.header,
    );
    expect(
      await prisma.payslip.count({ where: { periodId, employeeId: employee, supersededAt: null } }),
    ).toBe(1);
    expect(await prisma.payslip.count({ where: { periodId, employeeId: second } })).toBe(1);
    await data(await call("POST", `${period()}/import/commit`, sa, changed), importResultSchema);
    expect(await prisma.payslip.count({ where: { periodId, employeeId: employee } })).toBe(2);
    let detail = await data(await call("GET", `/payslips/me/${periodId}`, self), mySlipSchema);
    expect(detail.version).toBe(2);
    expect(detail.versions).toHaveLength(2);
    expect(detail.header.fullName).toContain("corrected name");
    expect(
      (await call("PUT", `/payslips/${detail.id}`, sa, { values: { BASIC_SALARY: "9876546.21" } }))
        .status,
    ).toBe(400);
    const edited = await data(
      await call("PUT", `/payslips/${detail.id}`, sa, {
        values: { BASIC_SALARY: "9876546.21" },
        revisionReason: "Koreksi satu baris",
      }),
      slipSchema,
    );
    expect(edited.version).toBe(3);
    expect(
      (
        await call("PUT", `/payslips/${detail.id}`, sa, {
          values: {},
          revisionReason: "Versi sudah usang",
        })
      ).status,
    ).toBe(409);
    const versions = await data(
      await call("GET", `/payslips/${edited.id}/versions`, hr),
      z.array(slipSchema),
    );
    expect(versions.map((v) => v.version)).toEqual([3, 2, 1]);
    detail = await data(await call("GET", `/payslips/me/${periodId}`, self), mySlipSchema);
    expect(detail.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    // Nonactive employees remain available through the authorized admin PDF endpoint (PAY-D12).
    await prisma.employee.update({
      where: { id: employee },
      data: { isActive: false, endDate: date("2026-11-30"), exitReason: "RESIGNATION" },
    });
    // PAY-D25: the handover PDF carries the full NPWP/account even for HR without personal/bank read grants,
    // while the admin screen above stays masked.
    const spy = spyOn(payslipPdf, "buildPayslipPdf");
    try {
      expect((await call("GET", `/payslips/${edited.id}/pdf`, hr)).status).toBe(200);
      const header = spy.mock.calls.at(-1)?.[0].header;
      expect(header?.npwp).not.toContain("•");
      expect(header?.accountNumber).not.toContain("•");
      expect(header?.npwp?.endsWith("2345")).toBe(true);
      expect(header?.accountNumber?.endsWith("0123")).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

test("IAM-D3 hides Head Office employees in templates, previews, imports, history and PDF", async () => {
  const location = await prisma.workLocation.create({
    data: { name: `PAY HO ${RUN}`, isHeadOffice: true },
  });
  try {
    await prisma.employee.update({ where: { id: second }, data: { workLocationId: location.id } });
    const restricted = await auth.loginAs("HR_ADMIN", {
      companies: [company],
      grants: [{ permission: "PAYROLL_PAYSLIP_MANAGE" }],
    });
    await prisma.account.update({
      where: { id: restricted.account.id },
      data: { restrictHeadOffice: true },
    });
    const rows = await data(
      await call("GET", `${period()}/payslips`, restricted),
      z.array(adminSlipSchema),
    );
    expect(rows.some((r) => r.employeeId === second)).toBe(false);
    const files = unzipSync(
      new Uint8Array(await (await call("GET", `${period()}/template`, restricted)).arrayBuffer()),
    );
    expect(
      Object.values(files)
        .map((b) => strFromU8(b))
        .join("\n"),
    ).not.toContain(nip(second));
    const issue = await data(
      await call("POST", `${period()}/import/preview`, restricted, {
        slip: [row(second)],
        compensation: [],
      }),
      importResultSchema,
    );
    // Q-SEC (a): karyawan tersembunyi tidak bisa dibedakan dari NIP yang tidak ada.
    expect(issue.issues[0]).toMatchObject({
      message: "NIP tidak ditemukan di PT yang Anda kelola. Periksa NIP atau minta Super Admin.",
      code: "NIP_UNKNOWN",
      fullName: null,
      employeeId: null,
    });
    expect(
      (
        await call("POST", `${period()}/import/commit`, restricted, {
          slip: [row(second)],
          compensation: [],
          revisionReason: "Tidak boleh",
        })
      ).status,
    ).toBe(400);
    const hidden = await prisma.payslip.findFirstOrThrow({
      where: { periodId, employeeId: second },
    });
    for (const path of [`/payslips/${hidden.id}/versions`, `/payslips/${hidden.id}/pdf`])
      expect((await call("GET", path, restricted)).status).toBe(404);
    expect(
      (
        await call("PUT", `/payslips/${hidden.id}`, restricted, {
          values: {},
          revisionReason: "Tidak boleh",
        })
      ).status,
    ).toBe(404);
  } finally {
    await prisma.employee.update({ where: { id: second }, data: { workLocationId: null } });
    await prisma.workLocation.delete({ where: { id: location.id } });
  }
});

test("draft delete and concurrent duplicate creation stay atomic", async () => {
  const payload = { companyId: company, month: "2026-12", cutoffDate: "2026-12-25" };
  const responses = await Promise.all([
    call("POST", base, sa, payload),
    call("POST", base, sa, payload),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  const created = responses.find((r) => r.status === 201);
  if (!created) throw new Error("No created period");
  const p = await data(created, periodSchema, 201);
  expect((await call("DELETE", `${base}/${p.id}`, sa)).status).toBe(204);
  expect((await call("GET", `${base}/${p.id}`, sa)).status).toBe(404);
});

test("HR cannot delete a draft that holds rows only SA may touch (PAY-D10)", async () => {
  const p = await data(
    await call("POST", base, sa, {
      companyId: company,
      month: "2027-01",
      cutoffDate: "2027-01-25",
    }),
    periodSchema,
    201,
  );
  const commit = await call("POST", `${base}/${p.id}/import/commit`, sa, {
    slip: [row(hrEmployee)],
    compensation: [],
  });
  expect(commit.status).toBe(200);
  expect((await call("DELETE", `${base}/${p.id}`, hr)).status).toBe(403);
  expect((await call("GET", `${base}/${p.id}`, sa)).status).toBe(200);
  expect((await call("DELETE", `${base}/${p.id}`, sa)).status).toBe(204);
});

test("notification, email, audit and errors have no monetary or personal data", async () => {
  const accounts = [sa, hr, hrOther, noGrant, personnel, manager, self, outsider].map(
    (l) => l.account.id,
  );
  const notifications = await prisma.notification.findMany({
    where: { recipientAccountId: { in: accounts }, type: { startsWith: "payroll." } },
  });
  expect(notifications.some((n) => n.title.includes("sudah terbit"))).toBe(true);
  expect(
    notifications.filter(
      (n) => n.recipientAccountId === self.account.id && n.title.includes("direvisi"),
    ),
  ).toHaveLength(2);
  const audit = await prisma.auditLog.findMany({
    where: { actorAccountId: { in: accounts }, action: { startsWith: "payroll." } },
  });
  for (const action of [
    "payroll.period.create",
    "payroll.period.delete",
    "payroll.period.publish",
    "payroll.run.import",
    "payroll.payslip.revise",
    "payroll.payslip.view",
    "payroll.payslip.download",
  ])
    expect(audit.some((a) => a.action === action)).toBe(true);
  const sanitized = JSON.stringify({ notifications, audit, sent: email.sent, logs });
  for (const sensitive of [
    "9876543",
    "9876545",
    "9876546",
    "4567890",
    "345678.90",
    "12345.67",
    "123456789012345",
    "1234567890123",
  ])
    expect(sanitized).not.toContain(sensitive);
  expect(logs).toEqual([]);
});

describe("E1b: baris kosong dilewati (PAY-D27), daftar perubahan, info periode admin", () => {
  test("template kosong untuk karyawan tanpa slip; baris tanpa angka dilewati, angka 0 tetap dihitung", async () => {
    const created = await data(
      await call("POST", base, sa, {
        companyId: company,
        month: "2027-03",
        cutoffDate: "2027-03-25",
      }),
      adminPeriodSchema,
      201,
    );
    expect(created).toMatchObject({
      slipCount: 0,
      employeeCount: null,
      publishedByName: null,
      publisher: null,
    });
    // Karyawan baru sendiri: test sebelumnya menonaktifkan sebagian karyawan bersama.
    const filledOne = await makeEmployee();
    const blankOne = await makeEmployee();
    const p = `${base}/${created.id}`;
    const files = unzipSync(
      new Uint8Array(await (await call("GET", `${p}/template`, sa)).arrayBuffer()),
    );
    const sheets = Object.entries(files)
      .filter(([name]) => name.includes("worksheets/"))
      .map(([, bytes]) => strFromU8(bytes))
      .join("\n");
    expect(
      Object.values(files)
        .map((bytes) => strFromU8(bytes))
        .join("\n"),
    ).toContain(nip(filledOne));
    expect(sheets).not.toContain("0.00");
    expect(sheets).not.toContain("<v>0</v>");

    const blankRows = {
      slip: [row(filledOne), row(blankOne, { BASIC_SALARY: null, PPH21: "" }, 3)],
      compensation: [row(blankOne, {}, 2)],
    };
    const preview = await data(
      await call("POST", `${p}/import/preview`, sa, blankRows),
      importResultSchema,
    );
    expect(preview).toEqual({
      issues: [],
      warnings: [],
      revisionReasonRequired: false,
      summary: { new: 1, changed: 0, unchanged: 0, skipped: 1 },
      changes: [
        {
          employeeNumber: nip(filledOne),
          fullName: expect.any(String),
          kind: "NEW",
          takeHomePayBefore: null,
          takeHomePayAfter: "9876543.21",
        },
      ],
    });
    const committed = await data(
      await call("POST", `${p}/import/commit`, sa, blankRows),
      importResultSchema,
    );
    expect(committed.summary.skipped).toBe(1);
    expect(committed.changes).toHaveLength(1);
    const slips = await data(await call("GET", `${p}/payslips`, sa), z.array(adminSlipSchema));
    expect(slips.map((x) => x.employeeId)).toEqual([filledOne]);

    const zero = { slip: [row(blankOne, { BASIC_SALARY: "0" }, 3)], compensation: [] };
    const zeroPreview = await data(
      await call("POST", `${p}/import/preview`, sa, zero),
      importResultSchema,
    );
    expect(zeroPreview.summary).toEqual({ new: 1, changed: 0, unchanged: 0, skipped: 0 });

    const detail = await data(await call("GET", p, sa), adminPeriodSchema);
    expect(detail.slipCount).toBe(1);
    expect(detail.employeeCount).toBeGreaterThanOrEqual(2);
    const list = await data(
      await call("GET", `${base}?companyId=${company}`, sa),
      z.array(adminPeriodSchema),
    );
    expect(list.find((x) => x.id === created.id)).toMatchObject({
      slipCount: 1,
      employeeCount: null,
      publishedByName: null,
    });

    const published = await data(await call("POST", `${p}/publish`, sa), adminPeriodSchema);
    expect(published.status).toBe("PUBLISHED");
    expect(published.publishedByName).toEqual(expect.any(String));
    // PAY-D37: penerbit terstruktur; web menampilkan nama/peran, email hanya tooltip.
    const publisher = published.publisher;
    expect(publisher?.role).toBe("SUPER_ADMIN");
    expect(publisher?.email).toContain("@");
    expect(published.publishedByName).toBe(publisher?.employeeName ?? publisher?.email ?? null);
    expect(published.slipCount).toBe(1);

    // PDF admin (dipakai HR untuk diserahkan): sandi = tanggal lahir di DB dalam DDMMYYYY (PAY-D5).
    // Tanggal di pertengahan tahun + bulan/hari < 10 menjaga urutan DD-MM dan tanpa geser zona waktu.
    await prisma.employeePersonal.update({
      where: { employeeId: filledOne },
      data: { birthDate: new Date("1996-06-21T00:00:00Z") },
    });
    const stored = await prisma.employeePersonal.findUniqueOrThrow({
      where: { employeeId: filledOne },
    });
    const [yyyy, mm, dd] = (stored.birthDate as Date).toISOString().slice(0, 10).split("-");
    const password = `${dd}${mm}${yyyy}`;
    expect(password).toBe("21061996");
    const [mine] = await data(await call("GET", `${p}/payslips`, sa), z.array(adminSlipSchema));
    const adminPdf = await call("GET", `/payslips/${(mine as { id: string }).id}/pdf`, sa);
    expect(adminPdf.status).toBe(200);
    const pdfBytes = new Uint8Array(await adminPdf.arrayBuffer());
    expect((await PDFDocument.load(pdfBytes, { ignoreEncryption: true })).isEncrypted).toBe(true);
    for (const wrong of ["19960621", "20061996", "08121982"])
      await expect(PDFDocument.load(pdfBytes, { password: wrong })).rejects.toThrow();
    expect((await PDFDocument.load(pdfBytes, { password })).getPageCount()).toBe(1);

    // Portal karyawan tidak menerima info periode khusus admin.
    const owner = await auth.loginAs("EMPLOYEE", { employeeId: filledOne });
    const response = await call("GET", "/payslips/me", owner);
    const body = (await response.json()) as { data: { period: Record<string, unknown> }[] };
    expect({ status: response.status, length: body.data?.length }).toEqual({
      status: 200,
      length: 1,
    });
    for (const item of body.data) {
      expect(item.period).not.toHaveProperty("slipCount");
      expect(item.period).not.toHaveProperty("employeeCount");
      expect(item.period).not.toHaveProperty("publishedByName");
      expect(item.period).not.toHaveProperty("publisher");
    }
  });
});

describe("E1d: impor laporan payroll finance (PAY-D30–D35)", () => {
  const reportRow = (
    id: string,
    values: Record<string, string | number | null>,
    report: Record<string, unknown>,
    rowNumber = 5,
  ) => ({
    employeeNumber: nip(id),
    rowNumber,
    values,
    report: { scheme: "GROSS", accountNumber: null, changeNote: null, ...report },
  });
  const reportInput = (slip: unknown[], extra: Record<string, unknown> = {}) => ({
    format: "PAYROLL_REPORT",
    slip,
    compensation: [],
    ...extra,
  });

  test("hitung ulang total, pembulatan sen, skema per slip, rekening = peringatan, keterangan = alasan revisi", async () => {
    const created = await data(
      await call("POST", base, sa, {
        companyId: company,
        month: "2027-04",
        cutoffDate: "2027-04-25",
      }),
      adminPeriodSchema,
      201,
    );
    const p = `${base}/${created.id}`;
    const gross = await makeEmployee();
    const nett = await makeEmployee();
    // Gross: prorata berpecahan (dibulatkan ke sen) + Rapel + Pinjaman; rekening sama dengan sistem.
    const grossValues = {
      BASIC_SALARY: (1625000 / 21) * 12, // 928571.4285… → 928571.43
      FIXED_ALLOWANCE_MEAL_TRANSPORT: 500000,
      FIXED_ALLOWANCE_FUNCTIONAL: null,
      ARREARS: 100000,
      BPJS_HEALTH_EMPLOYEE: 15285.71,
      BPJS_JHT_EMPLOYEE: 30571.43,
      BPJS_PENSION_EMPLOYEE: 15285.71,
      PPH21: null,
      EMPLOYEE_LOAN: 50000,
    };
    const grossRow = reportRow(gross, grossValues, {
      gross: 1528571.428571, // file: rumus SUM, nilai cache berpecahan
      nett: 1467428.578571,
      thp: 1417428.578571,
      accountNumber: "1234-5678-90123",
    });
    // Nett: tanpa potongan; THP file selisih 1 sen (pembulatan) → peringatan; rekening beda → peringatan.
    const nettRow = reportRow(
      nett,
      { BASIC_SALARY: 3000000, FIXED_ALLOWANCE_MEAL_TRANSPORT: 49975 },
      {
        gross: 3049975,
        nett: 3049975,
        thp: 3049974.99,
        scheme: "NETT",
        accountNumber: "9999888877776666",
      },
      6,
    );

    const wrong = reportRow(nett, nettRow.values, { ...nettRow.report, gross: 3149975 }, 6);
    const bad = await data(
      await call("POST", `${p}/import/preview`, sa, reportInput([grossRow, wrong])),
      importResultSchema,
    );
    expect(bad.issues).toEqual([
      {
        sheet: "Laporan",
        row: 6,
        column: "Upah Gross",
        message: expect.any(String),
        code: "OTHER",
        fullName: expect.any(String),
        employeeId: nett,
      },
    ]);
    // Pesan tanpa angka rupiah/NIP/rekening utuh (PROMPT §3 #7); rekening hanya ••••+4 digit.
    for (const i of [...bad.issues, ...bad.warnings]) expect(i.message).not.toMatch(/\d{5}/);
    expect(
      (await call("POST", `${p}/import/commit`, sa, reportInput([grossRow, wrong]))).status,
    ).toBe(400);

    for (const [payload, column] of [
      [
        reportInput([reportRow(gross, grossValues, { ...grossRow.report, scheme: null })]),
        "Keterangan Gaji",
      ],
      [{ ...reportInput([grossRow]), compensation: [row(gross, { OVERTIME: "1" })] }, "Sheet"],
      [reportInput([{ ...grossRow, report: undefined }]), "Baris"],
      [reportInput([reportRow(gross, { BASIC_SALARY: "#REF!" }, grossRow.report)]), "Gaji Pokok"],
    ] as const) {
      const r = await data(
        await call("POST", `${p}/import/preview`, sa, payload),
        importResultSchema,
      );
      expect(r.issues.map((i) => i.column)).toContain(column);
    }

    const ok = await data(
      await call("POST", `${p}/import/preview`, sa, reportInput([grossRow, nettRow])),
      importResultSchema,
    );
    expect(ok.issues).toEqual([]);
    expect(ok.warnings.map((w) => [w.row, w.column])).toEqual([
      [6, "THP"],
      [6, "Nomor Rekening"],
    ]);
    const bank = ok.warnings.find((w) => w.column === "Nomor Rekening")?.message ?? "";
    expect(bank).toContain("••••0123");
    expect(bank).toContain("••••6666");
    expect(bank).not.toContain("9999888877776666");
    expect(ok.summary).toEqual({ new: 2, changed: 0, unchanged: 0, skipped: 0 });

    await data(
      await call("POST", `${p}/import/commit`, sa, reportInput([grossRow, nettRow])),
      importResultSchema,
    );
    const slips = await data(await call("GET", `${p}/payslips`, sa), z.array(adminSlipSchema));
    const g = slips.find((s) => s.employeeId === gross);
    const n = slips.find((s) => s.employeeId === nett);
    expect(g?.salaryScheme).toBe("GROSS");
    expect(n?.salaryScheme).toBe("NETT");
    const amountOf = (s: typeof g, code: string) =>
      s?.items.find((i) => i.componentCode === code)?.amount;
    expect(amountOf(g, "BASIC_SALARY")).toBe("928571.43");
    expect(amountOf(g, "ARREARS")).toBe("100000.00");
    expect(amountOf(g, "EMPLOYEE_LOAN")).toBe("50000.00");
    expect(g?.totalEarnings).toBe("1528571.43");
    expect(g?.takeHomePay).toBe("1417428.58");
    expect(n?.takeHomePay).toBe("3049975.00");
    // Slip memakai rekening sistem (snapshot), bukan rekening file (PAY-D34).
    expect(n?.header.accountNumber).toBe("1234567890123");
    expect(g?.compensationNet).toBe("0.00");
    expect(g?.totalBenefits).toBe("0.00");

    // Tabel massal tetap jalan, ikut 2 komponen baru; Kompensasi tanpa Cicilan Kasbon (PAY-D31).
    const files = unzipSync(
      new Uint8Array(await (await call("GET", `${p}/template`, sa)).arrayBuffer()),
    );
    const book = Object.values(files)
      .map((bytes) => strFromU8(bytes))
      .join("\n");
    expect(book).toContain("Rapel");
    expect(book).toContain("Pinjaman Karyawan");
    expect(book).not.toContain("Cicilan Kasbon");

    await data(await call("POST", `${p}/publish`, sa), adminPeriodSchema);
    // Terbit: baris berubah ber-"Keterangan Perubahan" tidak butuh alasan umum; slip lain tetap.
    const revised = reportRow(
      gross,
      { ...grossValues, ARREARS: 150000 },
      {
        ...grossRow.report,
        gross: 1578571.43,
        nett: 1517428.58,
        thp: 1467428.58,
        changeNote: "Rapel kurang bayar Oktober",
      },
    );
    const revPreview = await data(
      await call("POST", `${p}/import/preview`, sa, reportInput([revised, nettRow])),
      importResultSchema,
    );
    expect(revPreview.revisionReasonRequired).toBe(false);
    expect(revPreview.summary).toMatchObject({ changed: 1, unchanged: 1 });
    await data(
      await call("POST", `${p}/import/commit`, sa, reportInput([revised, nettRow])),
      importResultSchema,
    );
    const after = await prisma.payslip.findFirstOrThrow({
      where: { periodId: created.id, employeeId: gross, supersededAt: null },
    });
    expect(after.version).toBe(2);
    expect(after.revisionReason).toBe("Rapel kurang bayar Oktober");
    expect(after.salaryScheme).toBe("GROSS");
    // Tanpa keterangan dan tanpa alasan umum → tetap 400 (PAY-D4).
    const noNote = reportRow(
      gross,
      { ...grossValues, ARREARS: 0 },
      {
        ...grossRow.report,
        gross: 1428571.43,
        nett: 1367428.58,
        thp: 1317428.58,
      },
    );
    const need = await data(
      await call("POST", `${p}/import/preview`, sa, reportInput([noNote])),
      importResultSchema,
    );
    expect(need.revisionReasonRequired).toBe(true);
    expect((await call("POST", `${p}/import/commit`, sa, reportInput([noNote]))).status).toBe(400);

    // PDF slip Nett tanpa Benefits/Kompensasi tetap terbentuk (bagian kosong disembunyikan, PAY-D32).
    const pdf = await call("GET", `/payslips/${n?.id}/pdf`, sa);
    expect(pdf.status).toBe(200);
  });

  test("PAY-D38: penyebab NIP di luar periode, nama hanya dalam cakupan, tiga jenis peringatan rekening", async () => {
    const created = await data(
      await call("POST", base, sa, {
        companyId: company,
        month: "2027-05",
        cutoffDate: "2027-05-25",
      }),
      adminPeriodSchema,
      201,
    );
    const p = `${base}/${created.id}`;
    const ended = await makeEmployee(company, true, { endDate: date("2027-04-15") });
    const joined = await makeEmployee(company, true, { joinDate: date("2027-06-10") });
    const pending = await makeEmployee();
    await prisma.employee.update({
      where: { id: pending },
      data: { onboardingStatus: "SUBMITTED" },
    });
    const zero = await makeEmployee();
    const differ = await makeEmployee();
    const same = await makeEmployee();
    // Rekening sistem BRI 14 angka (BRI biasanya 15) → ACCOUNT_LENGTH bila tidak ada peringatan rekening lain.
    const briShort = await makeEmployee();
    await prisma.employeeBankAccount.update({
      where: { employeeId: briShort },
      data: { bankName: "BRI", accountNumber: "12345678901234" },
    });
    const values = { BASIC_SALARY: 1000 };
    const totals = { gross: 1000, nett: 1000, thp: 1000 };
    const at = (id: string, n: number, accountNumber: string | null = null) =>
      reportRow(id, values, { ...totals, accountNumber }, n);
    const slip = [
      { ...at(employee, 5), employeeNumber: `PAY-${RUN}-TIDAK-ADA` },
      at(outsideEmployee, 6),
      at(ended, 7),
      at(joined, 8),
      at(pending, 9),
    ];
    const bySa = await data(
      await call("POST", `${p}/import/preview`, sa, reportInput(slip)),
      importResultSchema,
    );
    const byRow = (r: typeof bySa) => new Map(r.issues.map((i) => [i.row, i]));
    const sa1 = byRow(bySa);
    expect(sa1.get(5)).toMatchObject({
      code: "NIP_UNKNOWN",
      message: "NIP tidak ditemukan di HRIS. Tambahkan karyawan atau periksa NIP.",
      fullName: null,
      employeeId: null,
    });
    expect(sa1.get(6)).toMatchObject({
      code: "OTHER_COMPANY",
      message: `Terdaftar di PT lain: Payroll other ${RUN}.`,
      employeeId: outsideEmployee,
    });
    expect(sa1.get(7)).toMatchObject({ code: "ENDED_BEFORE", employeeId: ended });
    expect(sa1.get(7)?.message).toMatch(/^Sudah keluar per 15 .+ 2027, sebelum periode ini\.$/);
    expect(sa1.get(8)?.code).toBe("JOINED_AFTER");
    expect(sa1.get(8)?.message).toMatch(/^Mulai bekerja 10 .+ 2027, setelah periode ini\.$/);
    expect(sa1.get(9)).toMatchObject({
      code: "NOT_APPROVED",
      message: "Data karyawan belum disetujui.",
    });
    // Q1 (a) + Q-SEC (a): HR bercakupan terbatas tidak bisa membedakan NIP di PT luar cakupan dari NIP yang
    // tidak ada (tanpa nama PT/karyawan); penyebab lain tetap untuk karyawan dalam cakupannya.
    const byHr = byRow(
      await data(
        await call("POST", `${p}/import/preview`, hr, reportInput(slip)),
        importResultSchema,
      ),
    );
    for (const r of [5, 6])
      expect(byHr.get(r)).toMatchObject({
        code: "NIP_UNKNOWN",
        message: "NIP tidak ditemukan di PT yang Anda kelola. Periksa NIP atau minta Super Admin.",
        fullName: null,
        employeeId: null,
      });
    expect(byHr.get(9)).toMatchObject({ code: "NOT_APPROVED", employeeId: pending });
    expect(byHr.get(7)).toMatchObject({ code: "ENDED_BEFORE", employeeId: ended });

    // Rekening sistem "1234567890123" (makeEmployee); missingDob tidak punya rekening.
    const banks = await data(
      await call(
        "POST",
        `${p}/import/preview`,
        sa,
        reportInput([
          at(zero, 5, "01234567890123"),
          at(differ, 6, "9999888877776666"),
          at(missingDob, 7, "5555666677778888"),
          at(same, 8, "1234567890123"),
          at(briShort, 9, "12345678901234"),
        ]),
      ),
      importResultSchema,
    );
    expect(banks.issues).toEqual([]);
    expect(banks.warnings.map((w) => [w.row, w.code, w.employeeId])).toEqual([
      [5, "ACCOUNT_LEADING_ZERO", zero],
      [6, "ACCOUNT_DIFFERENT", differ],
      [7, "ACCOUNT_MISSING", missingDob],
      [9, "ACCOUNT_LENGTH", briShort],
    ]);
    expect(banks.warnings.find((w) => w.code === "ACCOUNT_LENGTH")?.message).toBe(
      "No. rekening BRI biasanya 15 angka; tertulis 14 angka. Periksa lagi (angka 0 di depan mungkin hilang). Perbaiki di profil karyawan.",
    );
    for (const w of banks.warnings) expect(w.message).not.toMatch(/\d{5}/);
    // Data karyawan tidak ditulis dari file.
    expect(
      (await prisma.employeeBankAccount.findUnique({ where: { employeeId: zero } }))?.accountNumber,
    ).toBe("1234567890123");
  });
});
