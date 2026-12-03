import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { NotFoundError } from "../../../src/core/errors.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { resolveApprovalChain } from "../../../src/modules/employee/index.ts";
import { getEffectiveApprovalLevels } from "../../../src/modules/organization/index.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";

// TM-D47/D48/D51/D52 (B2): tingkat atasan approval per unit (PUT /departments/:id/approval-levels,
// pewarisan dari induk, bawaan 1) dan resolver rantai atasan dari managerId.

const RUN = crypto.randomUUID().slice(0, 8);
const name = (value: string) => `OAL-${RUN} ${value}`;
const prisma = getPrisma();
const auth = createAuthFixture(`oal-${RUN}`);
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
});
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Login;
let hr: Login;
let hrNoGrant: Login;
let hrOther: Login;
let companyId = "";
let otherCompanyId = "";
let statusId = "";
const unit = { root: "", leaf: "", other: "", corporate: "", archived: "" };
const position = { root: "", leaf: "" };
const units: string[] = [];
const employees: string[] = [];
const MANAGER_KEYS = [
  "L1",
  "L2",
  "L3",
  "L4",
  "NOACC",
  "OFF",
  "C1",
  "C2",
  "C4",
  "X1",
  "X2",
] as const;
const REQUESTER_KEYS = [
  "REQ",
  "REQ_GAP",
  "REQ_OFF",
  "REQ_CYC",
  "REQ_SELF",
  "REQ_NONE",
  "REQ_OVR",
] as const;
type Key = (typeof MANAGER_KEYS)[number] | (typeof REQUESTER_KEYS)[number];
const emp = {} as Record<Key, string>;

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const putLevels = (id: string, headers: Record<string, string>, body: unknown) =>
  call("PUT", `/departments/${id}/approval-levels`, headers, body);
const levelsOf = async (id: string) =>
  (await prisma.department.findUniqueOrThrow({ where: { id } })).approvalLevels;
const setLevels = (id: string, approvalLevels: number | null) =>
  prisma.department.update({ where: { id }, data: { approvalLevels } });
const chainOf = async (employeeId: string): Promise<[number, string][]> =>
  (await resolveApprovalChain(employeeId)).map((e) => [e.level, e.approverEmployeeId]);

beforeAll(async () => {
  companyId = await createTestCompany(`AL${RUN.slice(0, 6)}`, name("PT Tingkat"));
  otherCompanyId = await createTestCompany(`AM${RUN.slice(0, 6)}`, name("PT Lain"));
  statusId = (await prisma.employmentStatus.create({ data: { name: name("Status") } })).id;
  const create = async (label: string, owner: string | null, parentId: string | null = null) => {
    const row = await prisma.department.create({
      data: { name: name(label), companyId: owner, parentId },
    });
    units.push(row.id);
    return row.id;
  };
  unit.root = await create("Root", companyId);
  unit.leaf = await create("Leaf", companyId, unit.root);
  unit.other = await create("Lain", otherCompanyId);
  unit.corporate = await create("Korporat", null);
  unit.archived = await create("Arsip", companyId);
  await prisma.department.update({ where: { id: unit.archived }, data: { deletedAt: new Date() } });
  position.root = (
    await prisma.position.create({ data: { name: name("Kepala"), departmentId: unit.root } })
  ).id;
  position.leaf = (
    await prisma.position.create({ data: { name: name("Staf"), departmentId: unit.leaf } })
  ).id;

  // Karyawan fiktif; managerId diisi setelah semua dibuat (urutan bebas, siklus diperbolehkan).
  const mk = async (key: Key, positionId = position.root) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `OAL-${RUN}-${key}`,
          fullName: name(key),
          joinDate: new Date("2020-01-01T00:00:00Z"),
          companyId,
          employmentStatusId: statusId,
          positionId,
        },
      })
    ).id;
    employees.push(id);
    emp[key] = id;
    return id;
  };
  for (const key of MANAGER_KEYS) {
    await mk(key);
  }
  for (const key of REQUESTER_KEYS) {
    await mk(key, position.leaf);
  }
  const link = (key: Key, manager: Key | null) =>
    prisma.employee.update({
      where: { id: emp[key] },
      data: { managerId: manager ? emp[manager] : null },
    });
  await link("REQ", "L1");
  await link("L1", "L2");
  await link("L2", "L3");
  await link("L3", "L4");
  await link("REQ_GAP", "NOACC");
  await link("NOACC", "L2");
  await link("REQ_OFF", "L1");
  await link("REQ_CYC", "C1");
  await link("C1", "C2");
  await link("C2", "C1");
  await link("REQ_SELF", "C4");
  await link("C4", "REQ_SELF");
  await link("X1", "X2");
  // Override manual (ORG-D9): atasan diatur tangan, bukan dari pos.
  await prisma.employee.update({
    where: { id: emp.REQ_OVR },
    data: { managerId: emp.X1, managerOverride: true },
  });

  for (const key of ["L1", "L2", "L3", "L4", "C1", "C2", "C4", "X1", "X2"] as const) {
    await auth.loginAs("EMPLOYEE", { employeeId: emp[key], companies: [companyId] });
  }
  await auth.loginAs("EMPLOYEE", {
    employeeId: emp.OFF,
    companies: [companyId],
    isActive: false,
  });

  sa = await auth.loginAs("SUPER_ADMIN");
  hr = await auth.loginAs("HR_ADMIN", {
    companies: [companyId],
    grants: [{ permission: "ORG_STRUCTURE_MANAGE" }],
  });
  hrNoGrant = await auth.loginAs("HR_ADMIN", { companies: [companyId] });
  hrOther = await auth.loginAs("HR_ADMIN", {
    companies: [otherCompanyId],
    grants: [{ permission: "ORG_STRUCTURE_MANAGE" }],
  });
});

afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: units } } });
  await auth.cleanup();
  await prisma.employee.updateMany({ where: { id: { in: employees } }, data: { managerId: null } });
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.deleteMany({ where: { departmentId: { in: units } } });
  await prisma.department.updateMany({ where: { id: { in: units } }, data: { parentId: null } });
  await prisma.department.deleteMany({ where: { id: { in: units } } });
  if (statusId) await prisma.employmentStatus.deleteMany({ where: { id: statusId } });
  await prisma.company.deleteMany({ where: { id: { in: [companyId, otherCompanyId] } } });
  await disconnectPrisma();
});

describe("TM-D47 PUT /departments/:id/approval-levels", () => {
  test("401 tanpa token, 400 nilai salah, 404 unit tak ada", async () => {
    expect((await putLevels(unit.root, {}, { approvalLevels: 2 })).status).toBe(401);
    for (const bad of [0, 4, 2.5, "2"]) {
      expect((await putLevels(unit.root, sa.headers, { approvalLevels: bad })).status).toBe(400);
    }
    expect((await putLevels(unit.root, sa.headers, {})).status).toBe(400);
    expect((await putLevels(crypto.randomUUID(), sa.headers, { approvalLevels: 2 })).status).toBe(
      404,
    );
    expect(await levelsOf(unit.root)).toBeNull();
  });

  test("403 HR tanpa izin, HR PT lain, HR pada unit tanpa PT", async () => {
    expect((await putLevels(unit.root, hrNoGrant.headers, { approvalLevels: 2 })).status).toBe(403);
    expect((await putLevels(unit.root, hrOther.headers, { approvalLevels: 2 })).status).toBe(403);
    expect((await putLevels(unit.corporate, hr.headers, { approvalLevels: 2 })).status).toBe(403);
    expect(await levelsOf(unit.root)).toBeNull();
    expect(await levelsOf(unit.corporate)).toBeNull();
  });

  test("422 unit diarsipkan", async () => {
    expect((await putLevels(unit.archived, sa.headers, { approvalLevels: 2 })).status).toBe(422);
    expect(await levelsOf(unit.archived)).toBeNull();
  });

  test("HR ber-izin mengubah unit PT-nya + audit", async () => {
    expect((await putLevels(unit.root, hr.headers, { approvalLevels: 2 })).status).toBe(200);
    expect(await levelsOf(unit.root)).toBe(2);
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: unit.root, action: "organization.department.approval_levels_update" },
    });
    expect(audit?.before).toEqual({ approvalLevels: null });
    expect(audit?.after).toEqual({ approvalLevels: 2 });
  });

  test("SA mengubah unit tanpa PT dan mengosongkan kembali (null = ikut induk), diaudit", async () => {
    expect((await putLevels(unit.corporate, sa.headers, { approvalLevels: 3 })).status).toBe(200);
    expect(await levelsOf(unit.corporate)).toBe(3);
    expect((await putLevels(unit.corporate, sa.headers, { approvalLevels: null })).status).toBe(
      200,
    );
    expect(await levelsOf(unit.corporate)).toBeNull();
    const audits = await prisma.auditLog.count({
      where: { entityId: unit.corporate, action: "organization.department.approval_levels_update" },
    });
    expect(audits).toBe(2);
  });

  test("daftar admin unit: tersimpan, efektif (warisan), canEditApprovalLevels per aktor", async () => {
    await setLevels(unit.root, 3);
    await setLevels(unit.leaf, null);
    const list = async (headers: Record<string, string>) => {
      const response = await call(
        "GET",
        `/departments?q=${encodeURIComponent(`OAL-${RUN}`)}`,
        headers,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        data: {
          id: string;
          approvalLevels: number | null;
          effectiveApprovalLevels: number;
          canEditApprovalLevels: boolean;
        }[];
      };
      return new Map(body.data.map((d) => [d.id, d]));
    };
    const bySa = await list(sa.headers);
    expect(bySa.get(unit.root)).toMatchObject({ approvalLevels: 3, effectiveApprovalLevels: 3 });
    expect(bySa.get(unit.leaf)).toMatchObject({ approvalLevels: null, effectiveApprovalLevels: 3 });
    expect(bySa.get(unit.corporate)).toMatchObject({
      approvalLevels: null,
      effectiveApprovalLevels: 1,
      canEditApprovalLevels: true,
    });
    const byHr = await list(hr.headers);
    expect(byHr.get(unit.root)?.canEditApprovalLevels).toBe(true);
    expect(byHr.get(unit.corporate)?.canEditApprovalLevels).toBe(false);
    const byNoGrant = await list(hrNoGrant.headers);
    expect(byNoGrant.get(unit.root)?.canEditApprovalLevels).toBe(false);
  });
});

describe("TM-D52 getEffectiveApprovalLevels", () => {
  test("nilai sendiri, warisan induk, bawaan 1, jabatan tak dikenal = 1", async () => {
    await setLevels(unit.root, null);
    await setLevels(unit.leaf, null);
    expect(await getEffectiveApprovalLevels(position.leaf)).toBe(1);
    await setLevels(unit.root, 3);
    expect(await getEffectiveApprovalLevels(position.leaf)).toBe(3);
    await setLevels(unit.leaf, 2);
    expect(await getEffectiveApprovalLevels(position.leaf)).toBe(2);
    expect(await getEffectiveApprovalLevels(position.root)).toBe(3);
    expect(await getEffectiveApprovalLevels(crypto.randomUUID())).toBe(1);
  });
});

describe("TM-D48/D51 resolveApprovalChain", () => {
  test("bawaan puncak 1, warisan 3, unit sendiri 2", async () => {
    await setLevels(unit.root, null);
    await setLevels(unit.leaf, null);
    expect(await chainOf(emp.REQ)).toEqual([[1, emp.L1]]);
    await setLevels(unit.root, 3);
    expect(await chainOf(emp.REQ)).toEqual([
      [1, emp.L1],
      [2, emp.L2],
      [3, emp.L3],
    ]);
    await setLevels(unit.leaf, 2);
    expect(await chainOf(emp.REQ)).toEqual([
      [1, emp.L1],
      [2, emp.L2],
    ]);
  });

  test("tingkat tanpa akun dilewati, celah tetap, rantai lanjut lewat orang itu", async () => {
    await setLevels(unit.leaf, 3);
    expect(await chainOf(emp.REQ_GAP)).toEqual([
      [2, emp.L2],
      [3, emp.L3],
    ]);
  });

  test("akun nonaktif dilewati", async () => {
    await setLevels(unit.leaf, 2);
    await prisma.employee.update({
      where: { id: emp.REQ_OFF },
      data: { managerId: emp.OFF },
    });
    await prisma.employee.update({ where: { id: emp.OFF }, data: { managerId: emp.L2 } });
    expect(await chainOf(emp.REQ_OFF)).toEqual([[2, emp.L2]]);
  });

  test("siklus: orang yang sudah di rantai & pengaju sendiri dilewati", async () => {
    await setLevels(unit.leaf, 3);
    expect(await chainOf(emp.REQ_CYC)).toEqual([
      [1, emp.C1],
      [2, emp.C2],
    ]);
    expect(await chainOf(emp.REQ_SELF)).toEqual([[1, emp.C4]]);
  });

  test("tanpa atasan = [] (HR saja); rantai lebih pendek dari pengaturan", async () => {
    await setLevels(unit.leaf, 3);
    expect(await resolveApprovalChain(emp.REQ_NONE)).toEqual([]);
    expect(await chainOf(emp.REQ_OVR)).toEqual([
      [1, emp.X1],
      [2, emp.X2],
    ]);
  });

  test("override atasan manual diikuti", async () => {
    await setLevels(unit.leaf, 1);
    const row = await prisma.employee.findUniqueOrThrow({ where: { id: emp.REQ_OVR } });
    expect(row.managerOverride).toBe(true);
    expect(await chainOf(emp.REQ_OVR)).toEqual([[1, emp.X1]]);
  });

  test("berjalan di dalam transaksi pemanggil; pengaju tak dikenal = NotFoundError", async () => {
    await setLevels(unit.leaf, 2);
    const chain = await prisma.$transaction((tx) => resolveApprovalChain(emp.REQ, tx));
    expect(chain).toEqual([
      { level: 1, approverEmployeeId: emp.L1 },
      { level: 2, approverEmployeeId: emp.L2 },
    ]);
    await expect(resolveApprovalChain(crypto.randomUUID())).rejects.toBeInstanceOf(NotFoundError);
  });
});
