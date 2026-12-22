import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { EmploymentCategory, ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { bearer, createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";

// IAM-D6: karyawan Outsourcing/Vendor hanya data — tidak punya akses aplikasi lewat jalur mana pun.
const RUN = crypto.randomUUID().slice(0, 8);
const prisma = getPrisma();
const auth = createAuthFixture(RUN);
const fake = createFakeAuthAdmin();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: fake.admin,
});
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const message = async (res: Response) => ((await res.json()) as ErrorBody).error.message;

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
const status = {} as Record<"plain" | "INTERNSHIP" | "OUTSOURCING" | "VENDOR", string>;
const createdStatuses: string[] = [];
const employees: string[] = [];
let department = "";
let position = "";
let sa: Login;

/** Kategori unik: pakai yang ada, buat bila DB kosong (CI). */
async function statusFor(category: EmploymentCategory) {
  const existing = await prisma.employmentStatus.findUnique({ where: { category } });
  if (existing) return existing.id;
  const created = await prisma.employmentStatus.create({
    data: { name: `${category} NA ${RUN}`, category },
  });
  createdStatuses.push(created.id);
  return created.id;
}
async function employee(tag: string, employmentStatusId: string, managerId: string | null = null) {
  const row = await prisma.employee.create({
    data: {
      companyId: await acpCompanyId(),
      employeeNumber: `NA-${RUN}-${tag}`,
      fullName: `No Access ${RUN} ${tag}`,
      joinDate: new Date("2024-01-01"),
      employmentStatusId,
      positionId: position,
      managerId,
    },
  });
  employees.push(row.id);
  return row.id;
}
const setStatus = (id: string, employmentStatusId: string) =>
  prisma.employee.update({ where: { id }, data: { employmentStatusId } });

beforeAll(async () => {
  department = (await prisma.department.create({ data: { name: `NA dept ${RUN}` } })).id;
  position = (
    await prisma.position.create({ data: { name: `NA pos ${RUN}`, departmentId: department } })
  ).id;
  status.plain = (await prisma.employmentStatus.create({ data: { name: `NA ${RUN}` } })).id;
  createdStatuses.push(status.plain);
  for (const category of ["INTERNSHIP", "OUTSOURCING", "VENDOR"] as const)
    status[category] = await statusFor(category);
  sa = await auth.loginAs("SUPER_ADMIN");
});

afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: employees } } });
  await auth.cleanup();
  await prisma.employee.updateMany({
    where: { id: { in: employees } },
    data: { managerId: null },
  });
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.delete({ where: { id: position } });
  await prisma.department.delete({ where: { id: department } });
  await prisma.employmentStatus.deleteMany({ where: { id: { in: createdStatuses } } });
  await disconnectPrisma();
});

describe("gerbang per permintaan", () => {
  test.each(["EMPLOYEE", "MANAGER", "HR_ADMIN"] as const)(
    "%s yang statusnya menjadi eksternal langsung ditolak; kembali internal bisa lagi",
    async (role) => {
      const id = await employee(`gate-${role}`, status.plain);
      const login = await auth.loginAs(role, { employeeId: id });
      expect((await call("GET", "/me", login.headers)).status).toBe(200); // status tanpa kategori = internal
      for (const external of [status.OUTSOURCING, status.VENDOR]) {
        await setStatus(id, external);
        for (const path of ["/me", "/attendance/me/today", "/employees"]) {
          const res = await call("GET", path, login.headers);
          expect(res.status).toBe(401);
          expect(await message(res)).toContain("Outsourcing/Vendor");
        }
      }
      await setStatus(id, status.INTERNSHIP);
      expect((await call("GET", "/me", login.headers)).status).toBe(200);
    },
  );

  test("SUPER_ADMIN dikecualikan: salah impor status tidak mengunci jalur pemulihan", async () => {
    const id = await employee("gate-sa", status.VENDOR);
    const login = await auth.loginAs("SUPER_ADMIN", { employeeId: id });
    expect((await call("GET", "/me", login.headers)).status).toBe(200);
  });
});

describe("menu Akun", () => {
  test("undang, tautkan, aktifkan kembali, dan naikkan ke SUPER_ADMIN ditolak 422", async () => {
    const vendor = await employee("menu", status.VENDOR);
    const primary = (await prisma.account.findFirst({ where: { isPrimarySuperAdmin: true } }))
      ?.authUserId;
    for (const role of ["EMPLOYEE", "MANAGER", "HR_ADMIN"]) {
      const res = await call("POST", "/accounts/invite", sa.headers, {
        email: `na-${RUN}-${role.toLowerCase()}@example.test`,
        role,
        employeeId: vendor,
        ...(role === "HR_ADMIN" ? { companyIds: [await acpCompanyId()] } : {}),
      });
      expect(res.status).toBe(422);
      expect(await message(res)).toContain("Outsourcing/Vendor");
    }
    expect(fake.invited.filter((e) => e.includes(RUN))).toEqual([]);

    const loose = await auth.loginAs("HR_ADMIN");
    const link = await call("PUT", `/accounts/${loose.account.id}/employee`, sa.headers, {
      employeeId: vendor,
    });
    expect(link.status).toBe(422);

    const off = await auth.loginAs("EMPLOYEE", { employeeId: vendor, isActive: false });
    const on = await call("POST", `/accounts/${off.account.id}/reactivate`, sa.headers);
    expect(on.status).toBe(422);
    expect(await message(on)).toContain("Outsourcing/Vendor");

    // Hanya Utama yang boleh menaikkan ke SUPER_ADMIN: pakai Utama DB ini, atau jadikan SA uji (CI: DB kosong).
    if (!primary)
      await prisma.account.update({
        where: { id: sa.account.id },
        data: { isPrimarySuperAdmin: true },
      });
    const up = await call(
      "PATCH",
      `/accounts/${off.account.id}/role`,
      primary ? bearer(primary) : sa.headers,
      { role: "SUPER_ADMIN" },
    );
    expect(up.status).toBe(422);
    expect(await message(up)).toContain("Outsourcing/Vendor");
  });
});

describe("Ubah Status ke eksternal", () => {
  const change = (id: string, employmentStatusId: string, headers = sa.headers) =>
    call("POST", `/employees/${id}/status-change`, headers, {
      employmentStatusId,
      effectiveDate: "2026-01-05",
    });

  test("akun dinonaktifkan + diblokir + audit; reset password tidak mengirim apa pun", async () => {
    const id = await employee("change", status.plain);
    const login = await auth.loginAs("EMPLOYEE", { employeeId: id });
    expect((await change(id, status.OUTSOURCING)).status).toBe(200);
    const account = await prisma.account.findUniqueOrThrow({ where: { id: login.account.id } });
    expect(account.isActive).toBe(false);
    expect(fake.banned.get(account.authUserId)).toBe(true);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "iam.account.deactivate", entityId: account.id },
    });
    expect(audit.after).toMatchObject({ cause: "employee.change_status" });
    await call("POST", "/auth/password-reset", {}, { identifier: `NA-${RUN}-change` });
    expect(fake.recoveryLinks).toEqual([]);
  });

  test("blokir login gagal → status tidak berubah", async () => {
    const id = await employee("rollback", status.plain);
    const login = await auth.loginAs("EMPLOYEE", { employeeId: id });
    fake.setFailBan(true);
    const res = await change(id, status.VENDOR);
    fake.setFailBan(false);
    expect(res.status).toBe(500);
    const row = await prisma.employee.findUniqueOrThrow({ where: { id } });
    expect(row.employmentStatusId).toBe(status.plain);
    const account = await prisma.account.findUniqueOrThrow({ where: { id: login.account.id } });
    expect(account.isActive).toBe(true);
  });

  test("persetujuan yang menunggunya sebagai atasan dilepas supaya SA/HR bisa memutus", async () => {
    const boss = await employee("boss", status.plain);
    const staff = await employee("staff", status.plain, boss);
    const request = await prisma.approvalRequest.create({
      data: {
        subjectType: "LEAVE",
        subjectId: crypto.randomUUID(),
        requesterEmployeeId: staff,
        companyId: await acpCompanyId(),
        managerEmployeeId: boss,
        mode: "PARALLEL",
        steps: { create: [{ kind: "MANAGER" }, { kind: "HR" }] },
      },
    });
    try {
      expect((await change(boss, status.VENDOR)).status).toBe(200);
      const after = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: request.id } });
      expect(after.managerEmployeeId).toBeNull();
    } finally {
      await prisma.approvalRequest.delete({ where: { id: request.id } });
    }
  });

  test("antar status internal: akun tetap aktif", async () => {
    const id = await employee("internal", status.plain);
    const login = await auth.loginAs("EMPLOYEE", { employeeId: id });
    expect((await change(id, status.INTERNSHIP)).status).toBe(200);
    const account = await prisma.account.findUniqueOrThrow({ where: { id: login.account.id } });
    expect(account.isActive).toBe(true);
  });
});
