import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  type EmploymentCategory,
  type ErrorBody,
  EXTERNAL_NOT_EMPLOYEE_MESSAGE,
} from "@hris/shared";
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

// EXT-D7: Outsourcing/Vendor dicatat di Tenaga Kerja Eksternal. Setiap jalan memberi status itu ke karyawan
// ditolak di server; gerbang di atas tetap menjaga data lama.
describe("pintu lama ditutup", () => {
  const effectiveDate = "2026-01-05";
  const change = (id: string, employmentStatusId: string) =>
    call("POST", `/employees/${id}/status-change`, sa.headers, {
      employmentStatusId,
      effectiveDate,
    });
  const reactivate = (id: string, employmentStatusId?: string) =>
    call("POST", `/employees/${id}/reactivate`, sa.headers, {
      effectiveDate,
      ...(employmentStatusId ? { employmentStatusId } : {}),
    });
  const refused = async (res: Response) => {
    expect(res.status).toBe(422);
    expect(await message(res)).toBe(EXTERNAL_NOT_EMPLOYEE_MESSAGE);
  };
  const row = (id: string) => prisma.employee.findUniqueOrThrow({ where: { id } });

  test("tambah karyawan", async () => {
    for (const employmentStatusId of [status.OUTSOURCING, status.VENDOR]) {
      const fullName = `No Access ${RUN} baru`;
      await refused(
        await call("POST", "/employees", sa.headers, {
          companyId: await acpCompanyId(),
          fullName,
          joinDate: "2026-01-05",
          employmentStatusId,
          positionId: position,
        }),
      );
      expect(await prisma.employee.count({ where: { fullName } })).toBe(0);
    }
  });

  test("ubah status: status dan akunnya tidak berubah", async () => {
    const id = await employee("change", status.plain);
    const login = await auth.loginAs("EMPLOYEE", { employeeId: id });
    for (const external of [status.OUTSOURCING, status.VENDOR])
      await refused(await change(id, external));
    expect((await row(id)).employmentStatusId).toBe(status.plain);
    expect((await call("GET", "/me", login.headers)).status).toBe(200);
  });

  test("aktifkan kembali: ditolak dengan status baru maupun status lama yang tidak dikirim", async () => {
    const internal = await employee("off-internal", status.plain);
    const old = await employee("off-vendor", status.VENDOR);
    await prisma.employee.updateMany({
      where: { id: { in: [internal, old] } },
      data: { isActive: false },
    });
    await refused(await reactivate(internal, status.VENDOR));
    await refused(await reactivate(old));
    expect([(await row(internal)).isActive, (await row(old)).isActive]).toEqual([false, false]);
    // Data lama masih bisa diselamatkan ke status internal.
    expect((await reactivate(old, status.INTERNSHIP)).status).toBe(200);
  });

  test("karyawan eksternal lama tetap terbaca dan bisa dipindah ke status internal", async () => {
    const id = await employee("legacy", status.OUTSOURCING);
    const detail = await call("GET", `/employees/${id}`, sa.headers);
    expect(detail.status).toBe(200);
    const { data } = (await detail.json()) as { data: { employmentStatus: { category: string } } };
    expect(data.employmentStatus.category).toBe("OUTSOURCING");
    expect((await change(id, status.INTERNSHIP)).status).toBe(200);
  });

  test("pilihan status tidak memuat Outsourcing/Vendor", async () => {
    const { data } = (await (await call("GET", "/master-data", sa.headers)).json()) as {
      data: { employmentStatuses: { id: string }[] };
    };
    const offered = data.employmentStatuses.map((s) => s.id);
    expect(offered).toContain(status.INTERNSHIP);
    expect(offered).not.toContain(status.OUTSOURCING);
    expect(offered).not.toContain(status.VENDOR);
  });
});
