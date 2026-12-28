import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";

// Modul employee & organization (D-035): daftar/ringkasan/detail/tulis + matriks akses PLAN §4.3.
const RUN = crypto.randomUUID().slice(0, 8);
const NUM = (n: string) => `T-${RUN}-${n}`;
const auth = createAuthFixture(RUN);
const fake = createFakeAuthAdmin();
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: fake.admin,
  appUrl: "http://localhost:5173",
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
  department: "",
  position: "",
  position2: "",
  status: "",
  status2: "",
  createdStatuses: [] as string[],
  managerEmp: "",
  teamEmp: "",
  otherEmp: "",
  hrEmp: "",
  location: "",
  // D-039/D-040: ACP (dari migrasi) + PT uji kedua.
  acp: "",
  otherCompany: "",
  otherCompanyEmp: "",
};
let sa: Login;
let hr: Login;
let hrGranted: Login;
let mgr: Login;
let emp: Login;
let teamAccount: Login;
let hrOther: Login;
let hrNone: Login;

async function makeEmployee(
  n: string,
  extra: {
    managerId?: string;
    statusId?: string;
    workLocationId?: string;
    companyId?: string;
  } = {},
) {
  const row = await prisma.employee.create({
    data: {
      companyId: extra.companyId ?? ids.acp,
      employeeNumber: NUM(n),
      fullName: `Uji ${RUN} ${n}`,
      joinDate: new Date("2024-01-02T00:00:00.000Z"),
      employmentStatusId: extra.statusId ?? ids.status,
      positionId: ids.position,
      managerId: extra.managerId ?? null,
      workLocationId: extra.workLocationId ?? null,
    },
  });
  await prisma.employeePersonal.create({
    data: {
      employeeId: row.id,
      ktpNumber: `9${RUN.replace(/\D/g, "0").padEnd(8, "0")}${n.padStart(7, "0")}`.slice(0, 16),
    },
  });
  await prisma.employeeBankAccount.create({
    data: { employeeId: row.id, bankName: "Bank Uji", accountNumber: `999${n}` },
  });
  return row.id;
}

// Kategori unik: pakai milik seed bila ada (DB developer), buat sendiri bila DB kosong (CI).
async function categoryStatus(category: "OUTSOURCING" | "VENDOR" | "INTERNSHIP") {
  const existing = await prisma.employmentStatus.findUnique({ where: { category } });
  if (existing) return existing.id;
  const created = await prisma.employmentStatus.create({
    data: { name: `${category} ${RUN}`, category },
  });
  ids.createdStatuses.push(created.id);
  return created.id;
}

beforeAll(async () => {
  const department = await prisma.department.create({ data: { name: `Dept ${RUN}` } });
  ids.department = department.id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab ${RUN}`, departmentId: department.id } })
  ).id;
  ids.position2 = (
    await prisma.position.create({ data: { name: `Jab2 ${RUN}`, departmentId: department.id } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `St ${RUN}` } })).id;
  ids.status2 = (await prisma.employmentStatus.create({ data: { name: `St2 ${RUN}` } })).id;

  ids.location = (await prisma.workLocation.create({ data: { name: `Lok ${RUN}` } })).id;

  ids.acp = await acpCompanyId();
  ids.otherCompany = await createTestCompany(`T${RUN.slice(0, 6)}`, `PT Uji ${RUN}`);
  ids.managerEmp = await makeEmployee("M1");
  ids.teamEmp = await makeEmployee("T1", { managerId: ids.managerEmp });
  ids.otherEmp = await makeEmployee("O1");
  ids.hrEmp = await makeEmployee("H1", { workLocationId: ids.location });
  ids.otherCompanyEmp = await makeEmployee("C1", { companyId: ids.otherCompany });

  sa = await auth.loginAs("SUPER_ADMIN");
  hr = await auth.loginAs("HR_ADMIN", { employeeId: ids.hrEmp });
  hrGranted = await auth.loginAs("HR_ADMIN", {
    grants: [{ permission: "EMPLOYEE_PERSONAL_READ" }, { permission: "EMPLOYEE_BANK_READ" }],
  });
  mgr = await auth.loginAs("MANAGER", { employeeId: ids.managerEmp });
  emp = await auth.loginAs("EMPLOYEE", { employeeId: ids.otherEmp });
  teamAccount = await auth.loginAs("EMPLOYEE", { employeeId: ids.teamEmp });
  hrOther = await auth.loginAs("HR_ADMIN", { companies: [ids.otherCompany] });
  hrNone = await auth.loginAs("HR_ADMIN", { companies: [] });
});

afterAll(async () => {
  // D-063: karyawan tanpa NIP dikenali lewat nama berpenanda RUN.
  const employees = await prisma.employee.findMany({
    where: {
      OR: [
        { employeeNumber: { startsWith: `T-${RUN}-` } },
        { fullName: { startsWith: `Uji ${RUN} TanpaNIP` } },
      ],
    },
    select: { id: true },
  });
  const employeeIds = employees.map((e) => e.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: employeeIds } } });
  await auth.cleanup();
  // Bawahan dulu (FK manager_id RESTRICT), lalu atasan.
  await prisma.employee.updateMany({
    where: { id: { in: employeeIds } },
    data: { managerId: null },
  });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.company.delete({ where: { id: ids.otherCompany } });
  await prisma.workLocation.delete({ where: { id: ids.location } });
  await prisma.workLocation.deleteMany({ where: { name: `HO ${RUN}` } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.deleteMany({
    where: {
      id: {
        in: [ids.status, ids.status2, ...ids.createdStatuses],
      },
    },
  });
  await disconnectPrisma();
});

describe("GET /employees (daftar)", () => {
  test("SA 200 berpaginasi + nama jabatan/departemen dirakit; tanpa field sensitif", async () => {
    const res = await call("GET", `/employees?q=${RUN}&pageSize=10`, sa.headers);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const { data, meta } = await body(res);
    // SA melihat semua PT: 4 karyawan ACP + 1 karyawan PT uji (D-040).
    expect(meta.total).toBe(5);
    const row = data.find((r: { id: string }) => r.id === ids.teamEmp);
    expect(row.position.name).toBe(`Jab ${RUN}`);
    expect(row.department.name).toBe(`Dept ${RUN}`);
    expect(row.manager.id).toBe(ids.managerEmp);
    expect(row).not.toHaveProperty("personal");
    expect(row).not.toHaveProperty("ktpNumber");
  });

  test("filter kategori & departemen; urutan & paginasi", async () => {
    const outsourced = await makeEmployee("OS", { statusId: await categoryStatus("OUTSOURCING") });
    const byCategory = await body(
      await call("GET", `/employees?q=${RUN}&category=OUTSOURCING`, hr.headers),
    );
    expect(byCategory.data.map((r: { id: string }) => r.id)).toEqual([outsourced]);
    await prisma.employee.delete({ where: { id: outsourced } });
    const byDept = await body(
      await call("GET", `/employees?departmentId=${ids.department}&pageSize=2&page=2`, hr.headers),
    );
    expect(byDept.meta).toEqual({ page: 2, pageSize: 2, total: 4 });
    expect(byDept.data).toHaveLength(2);
  });

  test("EMP-D12: excludeInternship=true menyembunyikan magang; group=INTERNSHIP & default tetap memuatnya", async () => {
    const internEmp = await makeEmployee("I1", { statusId: await categoryStatus("INTERNSHIP") });
    const idsOf = async (query: string) =>
      (
        await body(await call("GET", `/employees?q=${RUN}&pageSize=50${query}`, hr.headers))
      ).data.map((r: { id: string }) => r.id);
    // Default (tanpa opt-in) tidak berubah: magang tetap ikut.
    expect(await idsOf("")).toContain(internEmp);
    expect(await idsOf("&excludeInternship=false")).toContain(internEmp);
    // Opt-in "Semua Karyawan Aktif": magang tidak ikut daftar maupun total, karyawan lain tetap.
    const excluded = await body(
      await call("GET", `/employees?q=${RUN}&pageSize=50&excludeInternship=true`, hr.headers),
    );
    expect(excluded.data.map((r: { id: string }) => r.id)).not.toContain(internEmp);
    expect(excluded.data.map((r: { id: string }) => r.id)).toContain(ids.otherEmp);
    const all = await body(await call("GET", `/employees?q=${RUN}&pageSize=50`, hr.headers));
    expect(excluded.meta.total).toBe(all.meta.total - 1);
    // Tampilan Data Magang tetap menampilkan magang aktif.
    expect(await idsOf("&group=INTERNSHIP")).toEqual([internEmp]);
    expect(await code(await call("GET", "/employees?excludeInternship=ya", sa.headers))).toBe(
      "VALIDATION_ERROR",
    );
    await prisma.employee.delete({ where: { id: internEmp } });
  });

  test("D-038 filter grup: EXTERNAL = Outsourcing + Vendor; INTERNAL tanpa keduanya; MANAGER tetap tim", async () => {
    const outsourced = await makeEmployee("OS", { statusId: await categoryStatus("OUTSOURCING") });
    const vendorEmp = await makeEmployee("V1", { statusId: await categoryStatus("VENDOR") });
    const external = await body(
      await call("GET", `/employees?q=${RUN}&group=EXTERNAL`, hr.headers),
    );
    expect(external.data.map((r: { id: string }) => r.id)).toEqual([outsourced, vendorEmp]);
    expect(external.meta.total).toBe(2);
    const internal = await body(
      await call("GET", `/employees?q=${RUN}&group=INTERNAL`, hr.headers),
    );
    expect(internal.data).toEqual([]);
    const vendorOnly = await body(
      await call("GET", `/employees?q=${RUN}&category=VENDOR`, sa.headers),
    );
    expect(vendorOnly.data.map((r: { id: string }) => r.id)).toEqual([vendorEmp]);
    const team = await body(await call("GET", `/employees?q=${RUN}&group=EXTERNAL`, mgr.headers));
    expect(team.data).toEqual([]);
    expect(await code(await call("GET", "/employees?group=PUSAT", sa.headers))).toBe(
      "VALIDATION_ERROR",
    );
    await prisma.employee.deleteMany({ where: { id: { in: [outsourced, vendorEmp] } } });
  });

  test("MANAGER hanya tim; EMPLOYEE 403; tanpa token 401; query tidak valid 400", async () => {
    const team = await body(await call("GET", `/employees?q=${RUN}`, mgr.headers));
    expect(team.data.map((r: { id: string }) => r.id)).toEqual([ids.teamEmp]);
    expect(await code(await call("GET", "/employees", emp.headers))).toBe("FORBIDDEN");
    expect((await call("GET", "/employees", {})).status).toBe(401);
    expect(await code(await call("GET", "/employees?category=RAJA", sa.headers))).toBe(
      "VALIDATION_ERROR",
    );
    expect(await code(await call("GET", "/employees?pageSize=101", sa.headers))).toBe(
      "VALIDATION_ERROR",
    );
  });

  test("GET /employees/summary: MANAGER hanya menghitung tim", async () => {
    const res = await call("GET", "/employees/summary", mgr.headers);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.active.total).toBe(1);
    expect(data.inactive).toBe(0);
    expect((await call("GET", "/employees/summary", emp.headers)).status).toBe(403);
  });
});

describe("GET /employees/:id (detail & data sensitif)", () => {
  test("HR tanpa grant: key personal/bankAccount/familyMembers TIDAK ada; tanpa audit baca", async () => {
    const { data } = await body(await call("GET", `/employees/${ids.teamEmp}`, hr.headers));
    expect(data.access).toMatchObject({
      manage: true,
      personal: false,
      bank: false,
      print: true,
    });
    expect(data).not.toHaveProperty("personal");
    expect(data).not.toHaveProperty("bankAccount");
    expect(data).not.toHaveProperty("familyMembers");
    expect(data.histories).toEqual([]);
  });

  test("HR dengan grant: data sensitif ada + audit employee.sensitive.read tertulis", async () => {
    const { data } = await body(await call("GET", `/employees/${ids.teamEmp}`, hrGranted.headers));
    expect(data.personal.ktpNumber).toHaveLength(16);
    expect(data.bankAccount.bankName).toBe("Bank Uji");
    const audit = await prisma.auditLog.findFirst({
      where: {
        action: "employee.sensitive.read",
        entityId: ids.teamEmp,
        actorAccountId: hrGranted.account.id,
      },
    });
    expect(audit?.after).toEqual({ sections: ["personal", "bank"] });
  });

  test("view=work: tanpa key sensitif & tanpa audit baca walau berhak (need-to-know)", async () => {
    const before = await prisma.auditLog.count({
      where: { action: "employee.sensitive.read", actorAccountId: sa.account.id },
    });
    const { data } = await body(
      await call("GET", `/employees/${ids.otherEmp}?view=work`, sa.headers),
    );
    expect(data.access.personal).toBe(true);
    expect(data).not.toHaveProperty("personal");
    expect(data).not.toHaveProperty("bankAccount");
    expect(
      await prisma.auditLog.count({
        where: { action: "employee.sensitive.read", actorAccountId: sa.account.id },
      }),
    ).toBe(before);
    expect(await code(await call("GET", `/employees/${ids.otherEmp}?view=semua`, sa.headers))).toBe(
      "VALIDATION_ERROR",
    );
  });

  test("MANAGER: tim 200 (tanpa grant → tanpa sensitif), di luar tim 404", async () => {
    const res = await call("GET", `/employees/${ids.teamEmp}`, mgr.headers);
    expect(res.status).toBe(200);
    expect((await body(res)).data).not.toHaveProperty("personal");
    expect(await code(await call("GET", `/employees/${ids.otherEmp}`, mgr.headers))).toBe(
      "NOT_FOUND",
    );
  });

  test("EMPLOYEE melihat data sendiri (termasuk sensitif, tanpa audit); orang lain 404", async () => {
    const { data } = await body(await call("GET", `/employees/${ids.otherEmp}`, emp.headers));
    expect(data.personal).not.toBeNull();
    expect(data.access.manage).toBe(false);
    expect(
      await prisma.auditLog.count({
        where: { action: "employee.sensitive.read", actorAccountId: emp.account.id },
      }),
    ).toBe(0);
    expect((await call("GET", `/employees/${ids.teamEmp}`, emp.headers)).status).toBe(404);
    expect((await call("GET", `/employees/${crypto.randomUUID()}`, sa.headers)).status).toBe(404);
    expect(await code(await call("GET", "/employees/bukan-uuid", sa.headers))).toBe(
      "VALIDATION_ERROR",
    );
  });
});

describe("GET /employees/:id/account-ref", () => {
  const path = (id: string) => `/employees/${id}/account-ref`;

  test("diri sendiri, SA, HR dalam cakupan, dan bawahan yang membaca atasan sendiri menerima respons minimal", async () => {
    for (const caller of [mgr, sa, hr, teamAccount]) {
      const response = await call("GET", path(ids.managerEmp), caller.headers);
      expect(response.status).toBe(200);
      expect((await body(response)).data).toEqual({
        employeeId: ids.managerEmp,
        authUserId: mgr.account.authUserId,
        accountActive: true,
        fullName: `Uji ${RUN} M1`,
      });
    }
  });

  test("karyawan tanpa akun mengembalikan referensi kosong", async () => {
    const response = await call("GET", path(ids.otherCompanyEmp), sa.headers);
    expect(response.status).toBe(200);
    expect((await body(response)).data).toEqual({
      employeeId: ids.otherCompanyEmp,
      authUserId: null,
      accountActive: false,
      fullName: `Uji ${RUN} C1`,
    });
  });

  test("akun nonaktif mengembalikan accountActive=false dengan authUserId akun tersebut", async () => {
    const employeeId = await makeEmployee("A1");
    const inactive = await auth.loginAs("EMPLOYEE", { employeeId, isActive: false });
    const response = await call("GET", path(employeeId), sa.headers);
    expect(response.status).toBe(200);
    expect((await body(response)).data).toEqual({
      employeeId,
      authUserId: inactive.account.authUserId,
      accountActive: false,
      fullName: `Uji ${RUN} A1`,
    });
  });

  test("HR/SA yang dibatasi dari Head Office mendapat 404 untuk karyawan HO (hiddenEmployeeIds)", async () => {
    const location = await prisma.workLocation.create({
      data: { name: `HO ${RUN}`, isHeadOffice: true },
    });
    const hoEmp = await makeEmployee("HO1", { workLocationId: location.id });
    const restricted = await auth.loginAs("HR_ADMIN", {});
    await prisma.account.update({
      where: { id: restricted.account.id },
      data: { restrictHeadOffice: true },
    });
    expect((await call("GET", path(hoEmp), restricted.headers)).status).toBe(404);
    // tanpa pembatasan, HR yang sama cakupannya tetap dapat membaca
    expect((await call("GET", path(hoEmp), hr.headers)).status).toBe(200);
  });

  test("audit account_ref.read hanya untuk pembacaan SA/HR, bukan diri sendiri atau N+1", async () => {
    const audits = () =>
      prisma.auditLog.findMany({
        where: { action: "employee.account_ref.read", entityId: ids.managerEmp },
        select: { actorAccountId: true },
      });
    const before = (await audits()).length;
    // diri sendiri dan bawahan (atasannya = target) tidak dicatat
    await call("GET", path(ids.managerEmp), mgr.headers);
    await call("GET", path(ids.managerEmp), teamAccount.headers);
    expect((await audits()).length).toBe(before);
    // SA dan HR dalam cakupan dicatat
    await call("GET", path(ids.managerEmp), sa.headers);
    await call("GET", path(ids.managerEmp), hr.headers);
    const actors = (await audits()).map((row) => row.actorAccountId);
    expect(actors.length).toBe(before + 2);
    expect(actors).toEqual(expect.arrayContaining([sa.account.id, hr.account.id]));
    expect(actors).not.toContain(mgr.account.id);
    expect(actors).not.toContain(teamAccount.account.id);
  });

  test("menyamarkan akses di luar cakupan dan memvalidasi sesi serta ID", async () => {
    expect((await call("GET", path(ids.managerEmp), {})).status).toBe(401);
    expect((await call("GET", path("bukan-uuid"), sa.headers)).status).toBe(400);
    expect((await call("GET", path(ids.managerEmp), hrOther.headers)).status).toBe(404);
    expect((await call("GET", path(ids.managerEmp), emp.headers)).status).toBe(404);
    expect((await call("GET", path(ids.teamEmp), mgr.headers)).status).toBe(404);
  });
});

describe("POST /employees & PATCH /employees/:id", () => {
  const payload = () => ({
    employeeNumber: NUM("N1"),
    fullName: `Uji ${RUN} Baru`,
    workEmail: `Baru-${RUN}@Example.Test`,
    joinDate: "2026-09-01",
    companyId: ids.acp,
    employmentStatusId: ids.status,
    positionId: ids.position,
  });

  test("HR membuat karyawan → 201, riwayat HIRED & audit; email disimpan huruf kecil", async () => {
    const res = await call("POST", "/employees", hr.headers, payload());
    expect(res.status).toBe(201);
    const { data } = await body(res);
    expect(data.workEmail).toBe(`baru-${RUN}@example.test`);
    const history = await prisma.employmentHistory.findMany({ where: { employeeId: data.id } });
    expect(history.map((h) => h.changeType)).toEqual(["HIRED"]);
    expect(
      await prisma.auditLog.count({
        where: { action: "employee.employee.create", entityId: data.id },
      }),
    ).toBe(1);
    // Audit log menampilkan label karyawan yang terbaca (audit UI 2026-09-30).
    const logs = await body(
      await call(
        "GET",
        `/audit-logs?entityId=${data.id}&action=employee.employee.create`,
        sa.headers,
      ),
    );
    expect(logs.data[0].entityLabel).toBe(`Uji ${RUN} Baru (${NUM("N1")})`);
  });

  test("nomor induk duplikat 409; atasan bukan karyawan aktif 422; MANAGER 403; body salah 400", async () => {
    expect(await code(await call("POST", "/employees", sa.headers, payload()))).toBe("CONFLICT");
    const notManager = { ...payload(), employeeNumber: NUM("N2"), workEmail: null };
    expect(
      await code(
        // ORG-D9: atasan boleh role akun apa pun, tetapi wajib karyawan aktif yang ada.
        await call("POST", "/employees", sa.headers, {
          ...notManager,
          managerId: crypto.randomUUID(),
        }),
      ),
    ).toBe("BUSINESS_RULE_VIOLATION");
    expect(await code(await call("POST", "/employees", mgr.headers, notManager))).toBe("FORBIDDEN");
    expect(
      await code(
        await call("POST", "/employees", sa.headers, { ...notManager, joinDate: "01-09-2026" }),
      ),
    ).toBe("VALIDATION_ERROR");
  });

  test("atasan ber-akun MANAGER diterima; ganti jabatan → riwayat POSITION_CHANGED", async () => {
    const created = await body(
      await call("POST", "/employees", sa.headers, {
        ...payload(),
        employeeNumber: NUM("N3"),
        workEmail: null,
        managerId: ids.managerEmp,
      }),
    );
    expect(created.data.manager.id).toBe(ids.managerEmp);
    const res = await call("PATCH", `/employees/${created.data.id}`, hr.headers, {
      positionId: ids.position2,
      phoneNumber: "0812 0000 1111",
    });
    expect(res.status).toBe(200);
    expect((await body(res)).data.position.id).toBe(ids.position2);
    const changes = await prisma.employmentHistory.findMany({
      where: { employeeId: created.data.id },
      orderBy: { createdAt: "asc" },
    });
    expect(changes.map((h) => h.changeType)).toEqual(["HIRED", "POSITION_CHANGED"]);
    expect(await code(await call("PATCH", `/employees/${created.data.id}`, hr.headers, {}))).toBe(
      "VALIDATION_ERROR",
    );
  });

  test("atasan melingkar ditolak 422", async () => {
    // managerEmp dibuat bawahan teamEmp → teamEmp (bawahan managerEmp) jadi atasannya: melingkar.
    // teamEmp tidak ber-akun MANAGER, jadi ditolak lebih dulu oleh aturan akun; cukup pastikan 422.
    expect(
      await code(
        await call("PATCH", `/employees/${ids.managerEmp}`, sa.headers, {
          managerId: ids.teamEmp,
        }),
      ),
    ).toBe("BUSINESS_RULE_VIOLATION");
    expect(
      await code(
        await call("PATCH", `/employees/${ids.managerEmp}`, sa.headers, {
          managerId: ids.managerEmp,
        }),
      ),
    ).toBe("BUSINESS_RULE_VIOLATION");
  });
});

describe("EMP-D2 tambah manual dengan profil lengkap", () => {
  const nik = () =>
    `32${String(Date.now()).slice(-10)}${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  const base = (n: string) => ({
    employeeNumber: NUM(n),
    fullName: `Uji ${RUN} Profil ${n}`,
    joinDate: "2026-09-01",
    companyId: ids.acp,
    employmentStatusId: ids.status,
    positionId: ids.position,
  });
  const profile = (ktpNumber: string) => ({
    personal: {
      birthPlace: "Bandung",
      birthDate: "1992-04-12",
      religion: "ISLAM",
      maritalStatus: "MARRIED",
      nationality: "Indonesia",
      bloodType: "o+",
      personalEmail: `Profil-${RUN}@Contoh.Test`,
      ktpNumber,
      npwpNumber: "00.000.000.0-000.000",
      domicileAddress: "Jl. Contoh 1",
      domicileCity: "Kota Contoh",
      ktpProvince: "Jawa Barat",
      drivingLicenses: [
        { type: "A", number: "SIM-A-1" },
        { type: "C", number: "" },
      ],
      emergencyContact2Name: "Andi",
      emergencyContact2Phone: "081300002222",
    },
    family: [
      { relationship: "SPOUSE", name: "Siti", birthDate: "1994-08-01", occupation: "Guru" },
      { relationship: "SIBLING", name: "Kakak", ageAtEntry: 38, relationDetail: "Kakak" },
    ],
    educations: [{ level: "S1", schoolName: "Univ Contoh", entryYear: 2010, graduationYear: 2014 }],
    certifications: [{ name: "K3 Umum", number: "K3-001", year: 2022 }],
    bank: { bankName: "Bank Contoh", accountNumber: "0000-1111-22", accountHolder: "Profil" },
  });
  let writer: Login;
  beforeAll(async () => {
    writer = await auth.loginAs("HR_ADMIN", {
      grants: [{ permission: "EMPLOYEE_PERSONAL_WRITE" }, { permission: "EMPLOYEE_BANK_WRITE" }],
    });
  });

  test("HR tanpa grant tulis: profil pribadi 403, rekening 403; tanpa profil tetap 201", async () => {
    const personal = await call("POST", "/employees", hr.headers, {
      ...base("P0"),
      profile: { personal: { birthPlace: "Bandung" } },
    });
    expect(personal.status).toBe(403);
    const bank = await call("POST", "/employees", hr.headers, {
      ...base("P0"),
      profile: { bank: { bankName: "BRI", accountNumber: "123456" } },
    });
    expect(bank.status).toBe(403);
    // Pendidikan & sertifikasi tidak sensitif.
    const plain = await call("POST", "/employees", hr.headers, {
      ...base("P0"),
      profile: { educations: [{ schoolName: "SMA Contoh" }] },
    });
    expect(plain.status).toBe(201);
    expect(await prisma.employee.count({ where: { employeeNumber: NUM("P0") } })).toBe(1);
  });

  test("NIK salah 400 tanpa membuat karyawan; profil lengkap 201 + tersimpan; NIK kembar 409 (rollback)", async () => {
    const bad = await call("POST", "/employees", writer.headers, {
      ...base("P1"),
      profile: { personal: { ktpNumber: "123" } },
    });
    expect(bad.status).toBe(400);
    expect(await prisma.employee.count({ where: { employeeNumber: NUM("P1") } })).toBe(0);
    const ktp = nik();
    const res = await call("POST", "/employees", writer.headers, {
      ...base("P1"),
      profile: profile(ktp),
    });
    expect(res.status).toBe(201);
    const id = (await body(res)).data.id as string;
    const row = await prisma.employee.findUniqueOrThrow({
      where: { id },
      include: {
        personal: true,
        familyMembers: true,
        educations: true,
        trainings: true,
        bankAccount: true,
      },
    });
    expect(row.personalEmail).toBe(`profil-${RUN}@contoh.test`);
    expect(row.personal).toMatchObject({
      ktpNumber: ktp,
      npwpNumber: "000000000000000",
      bloodType: "O+",
      drivingLicenseTypes: ["A", "C"],
      drivingLicenseNumber: "SIM-A-1",
      drivingLicenseNumbers: { A: "SIM-A-1" },
      emergencyContact2Name: "Andi",
    });
    expect(row.familyMembers.map((m) => m.relationship).sort()).toEqual(["SIBLING", "SPOUSE"]);
    expect(row.educations[0]).toMatchObject({ level: "S1", entryYear: 2010 });
    expect(row.trainings[0]).toMatchObject({
      trainingField: "K3 Umum",
      certificateNumber: "K3-001",
    });
    expect(row.bankAccount?.accountNumber).toBe("0000111122");
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: "employee.employee.create" },
    });
    expect(JSON.stringify(audit.after)).not.toContain(ktp);
    // Kunci sensitif (personal, bank) disamarkan audit; jumlah baris berulang tetap tercatat.
    expect(audit.after).toMatchObject({ profile: { family: 2, educations: 1, certifications: 1 } });

    const twin = await call("POST", "/employees", writer.headers, {
      ...base("P2"),
      profile: { personal: { ktpNumber: ktp } },
    });
    expect(twin.status).toBe(409);
    expect(await prisma.employee.count({ where: { employeeNumber: NUM("P2") } })).toBe(0);
  });
});

describe("EMP-D4 PATCH /employees/:id/profile (HR ubah data sensitif langsung)", () => {
  let writer: Login;
  let bankOnly: Login;
  const nik = () =>
    `33${String(Date.now()).slice(-10)}${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  beforeAll(async () => {
    writer = await auth.loginAs("HR_ADMIN", {
      grants: [
        { permission: "EMPLOYEE_PERSONAL_READ" },
        { permission: "EMPLOYEE_PERSONAL_WRITE" },
        { permission: "EMPLOYEE_BANK_WRITE" },
      ],
    });
    bankOnly = await auth.loginAs("HR_ADMIN", { grants: [{ permission: "EMPLOYEE_BANK_WRITE" }] });
  });
  const path = () => `/employees/${ids.teamEmp}/profile`;
  const personal = (ktpNumber: string) => ({
    birthPlace: "Bandung",
    birthDate: "1990-01-02",
    religion: "ISLAM",
    ptkpStatus: "K1",
    originCity: "Garut",
    ktpNumber,
    domicileCity: "Kota Contoh",
    personalEmail: `Profil-Ubah-${RUN}@Contoh.Test`,
    drivingLicenses: [{ type: "C", number: "SIM-C-9" }],
  });

  test("401; 403 tanpa grant tulis / bagian lain / PT lain; 400 kosong & NIK salah", async () => {
    expect(
      (await call("PATCH", path(), {}, { bank: { bankName: "BRI", accountNumber: "123456" } }))
        .status,
    ).toBe(401);
    expect(
      (await call("PATCH", path(), hrGranted.headers, { personal: personal(nik()) })).status,
    ).toBe(403);
    expect((await call("PATCH", path(), bankOnly.headers, { family: [] })).status).toBe(403);
    expect((await call("PATCH", path(), hrOther.headers, { family: [] })).status).toBe(404);
    expect((await call("PATCH", path(), mgr.headers, { family: [] })).status).toBe(403);
    expect((await call("PATCH", path(), writer.headers, {})).status).toBe(400);
    expect(
      (await call("PATCH", path(), writer.headers, { personal: { ktpNumber: "12" } })).status,
    ).toBe(400);
  });

  test("HR ber-grant: pribadi + keluarga (semua kolom) + rekening tersimpan; audit tanpa nilai; karyawan diberi tahu", async () => {
    const ktp = nik();
    const res = await call("PATCH", path(), writer.headers, {
      personal: personal(ktp),
      family: [
        { relationship: "SPOUSE", name: "Siti", occupation: "Guru", phoneNumber: "081200002222" },
        { relationship: "CHILD", name: "Anak", gender: "MALE", education: "SD" },
      ],
      bank: { bankName: "Bank Contoh", accountNumber: "1234-5678-90", accountHolder: "Uji" },
    });
    expect(res.status).toBe(200);
    const detail = (await body(res)).data;
    expect(detail.personal).toMatchObject({
      ktpNumber: ktp,
      ptkpStatus: "K1",
      originCity: "Garut",
    });
    expect(detail.personal.personalEmail).toBe(`profil-ubah-${RUN}@contoh.test`);
    const row = await prisma.employee.findUniqueOrThrow({
      where: { id: ids.teamEmp },
      include: { personal: true, familyMembers: true, bankAccount: true },
    });
    expect(row.personal?.drivingLicenseTypes).toEqual(["C"]);
    expect(row.familyMembers.find((m) => m.relationship === "SPOUSE")).toMatchObject({
      occupation: "Guru",
      phoneNumber: "081200002222",
    });
    expect(row.bankAccount?.accountNumber).toBe("1234567890");
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: ids.teamEmp, action: "employee.sensitive.write" },
      orderBy: { occurredAt: "desc" },
    });
    expect(JSON.stringify(audit.after)).not.toContain(ktp);
    const note = await prisma.notification.findFirst({
      where: { recipientAccountId: teamAccount.account.id, type: "employee.bank_changed" },
    });
    expect(note?.title).toContain("Rekening");

    // Ganti keluarga utuh + SIM dikosongkan; rekening sama → tanpa notifikasi baru.
    const before = await prisma.notification.count({
      where: { recipientAccountId: teamAccount.account.id, type: "employee.bank_changed" },
    });
    const again = await call("PATCH", path(), writer.headers, {
      personal: { ...personal(ktp), drivingLicenses: [], personalEmail: "" },
      family: [{ relationship: "FATHER", name: "Ayah", isDeceased: true }],
      bank: { bankName: "Bank Contoh", accountNumber: "1234567890", accountHolder: "Uji" },
    });
    expect(again.status).toBe(200);
    const after = await prisma.employee.findUniqueOrThrow({
      where: { id: ids.teamEmp },
      include: { personal: true, familyMembers: true },
    });
    expect(after.personalEmail).toBeNull();
    expect(after.personal?.drivingLicenseTypes).toEqual([]);
    expect(after.personal?.drivingLicenseNumbers).toBeNull();
    expect(after.familyMembers.map((m) => [m.relationship, m.isDeceased])).toEqual([
      ["FATHER", true],
    ]);
    expect(
      await prisma.notification.count({
        where: { recipientAccountId: teamAccount.account.id, type: "employee.bank_changed" },
      }),
    ).toBe(before);
  });

  test("HR ber-grant tidak mengubah atau menghapus email pribadi SA; email tetap boleh untuk EMPLOYEE", async () => {
    const target = await makeEmployee("CONTACT-SA");
    await auth.loginAs("SUPER_ADMIN", { employeeId: target });
    const original = `sa-contact-${RUN}@example.test`;
    await prisma.employee.update({ where: { id: target }, data: { personalEmail: original } });
    for (const personalEmail of [`hijack-${RUN}@example.test`, ""]) {
      const res = await call("PATCH", `/employees/${target}/profile`, writer.headers, {
        personal: { personalEmail, birthPlace: "Tidak Disimpan" },
      });
      expect(res.status).toBe(403);
      expect(await code(res)).toBe("FORBIDDEN");
      expect(
        (await prisma.employee.findUniqueOrThrow({ where: { id: target } })).personalEmail,
      ).toBe(original);
      expect(
        (await prisma.employeePersonal.findUniqueOrThrow({ where: { employeeId: target } }))
          .birthPlace,
      ).not.toBe("Tidak Disimpan");
    }
    expect(
      (
        await call("PATCH", `/employees/${target}/profile`, writer.headers, {
          personal: { personalEmail: original, birthPlace: "Bandung" },
        })
      ).status,
    ).toBe(200);
    const address = `emp-contact-${RUN}@example.test`;
    expect(
      (await call("PATCH", path(), writer.headers, { personal: { personalEmail: address } }))
        .status,
    ).toBe(200);
    expect(
      (await prisma.employee.findUniqueOrThrow({ where: { id: ids.teamEmp } })).personalEmail,
    ).toBe(address);
  });

  test("tanpa baris employee_personal: detail tetap memuat email pribadi; simpan tanggal lahir tidak menghapus email & tidak mencatat flag 'belum punya'", async () => {
    const target = await makeEmployee("NO-PERSONAL");
    await prisma.employeePersonal.delete({ where: { employeeId: target } });
    const email = `tanpa-pribadi-${RUN}@example.test`;
    await prisma.employee.update({ where: { id: target }, data: { personalEmail: email } });

    const detail = (await body(await call("GET", `/employees/${target}`, writer.headers))).data;
    expect(detail.personal).toMatchObject({ personalEmail: email, ktpNumber: null });
    expect(detail.personal.drivingLicenseTypes).toEqual([]);

    // Body seperti form Ubah data: bagian pribadi utuh dari detail, hanya tanggal lahir yang diisi.
    const res = await call("PATCH", `/employees/${target}/profile`, writer.headers, {
      personal: { personalEmail: detail.personal.personalEmail, birthDate: "1991-03-04" },
    });
    expect(res.status).toBe(200);
    const row = await prisma.employee.findUniqueOrThrow({
      where: { id: target },
      include: { personal: true },
    });
    expect(row.personalEmail).toBe(email);
    expect(row.personal?.birthDate?.toISOString().slice(0, 10)).toBe("1991-03-04");
    const changes = await prisma.employeeFieldChange.findMany({ where: { employeeId: target } });
    expect(changes.map((c) => c.field)).toEqual(["birthDate"]);

    // Kontrak: personalEmail & birthDate yang tidak dikirim = tidak diubah.
    expect(
      (
        await call("PATCH", `/employees/${target}/profile`, writer.headers, {
          personal: { birthPlace: "Bandung" },
        })
      ).status,
    ).toBe(200);
    const after = await prisma.employee.findUniqueOrThrow({
      where: { id: target },
      include: { personal: true },
    });
    expect(after.personalEmail).toBe(email);
    expect(after.personal?.birthDate?.toISOString().slice(0, 10)).toBe("1991-03-04");
    expect(after.personal?.birthPlace).toBe("Bandung");
  });

  test("NIK dipakai karyawan lain → 409; PATCH /employees mengabaikan profile", async () => {
    const used = nik();
    await prisma.employeePersonal.upsert({
      where: { employeeId: ids.otherEmp },
      create: { employeeId: ids.otherEmp, ktpNumber: used },
      update: { ktpNumber: used },
    });
    expect(
      (await call("PATCH", path(), writer.headers, { personal: { ktpNumber: used } })).status,
    ).toBe(409);
    const res = await call("PATCH", `/employees/${ids.teamEmp}`, sa.headers, {
      fullName: `Uji ${RUN} T1`,
      profile: { personal: { birthPlace: "Tidak Disimpan" } },
    });
    expect(res.status).toBe(200);
    const p = await prisma.employeePersonal.findUnique({ where: { employeeId: ids.teamEmp } });
    expect(p?.birthPlace).not.toBe("Tidak Disimpan");
  });
});

describe("D-063 NIP boleh kosong", () => {
  test("buat tanpa NIP → 201 (NIP null); filter 'NIP belum ada'; isi NIP lalu tidak bisa dikosongkan", async () => {
    const res = await call("POST", "/employees", hr.headers, {
      employeeNumber: "",
      fullName: `Uji ${RUN} TanpaNIP`,
      joinDate: "2026-09-01",
      companyId: ids.acp,
      employmentStatusId: ids.status,
      positionId: ids.position,
    });
    expect(res.status).toBe(201);
    const created = (await body(res)).data;
    expect(created.employeeNumber).toBeNull();

    const missing = await body(
      await call(
        "GET",
        `/employees?missingNumber=true&q=${encodeURIComponent(`Uji ${RUN}`)}`,
        hr.headers,
      ),
    );
    expect(missing.data.map((e: { id: string }) => e.id)).toEqual([created.id]);

    const filled = await call("PATCH", `/employees/${created.id}`, hr.headers, {
      employeeNumber: NUM("NIP1"),
    });
    expect(filled.status).toBe(200);
    expect((await body(filled)).data.employeeNumber).toBe(NUM("NIP1"));
    expect(
      await code(
        await call("PATCH", `/employees/${created.id}`, hr.headers, { employeeNumber: "" }),
      ),
    ).toBe("BUSINESS_RULE_VIOLATION");
  });
});

describe("Ubah status, nonaktifkan, aktifkan kembali", () => {
  test("ubah status → riwayat STATUS_CHANGED; status sama 409; sebelum tanggal masuk 422", async () => {
    const res = await call("POST", `/employees/${ids.teamEmp}/status-change`, hr.headers, {
      employmentStatusId: ids.status2,
      effectiveDate: "2026-09-29",
      note: "Diangkat",
    });
    expect(res.status).toBe(200);
    expect((await body(res)).data.employmentStatus.id).toBe(ids.status2);
    expect(
      await code(
        await call("POST", `/employees/${ids.teamEmp}/status-change`, hr.headers, {
          employmentStatusId: ids.status2,
          effectiveDate: "2026-09-29",
        }),
      ),
    ).toBe("CONFLICT");
    expect(
      await code(
        await call("POST", `/employees/${ids.teamEmp}/status-change`, hr.headers, {
          employmentStatusId: ids.status,
          effectiveDate: "2020-01-01",
        }),
      ),
    ).toBe("BUSINESS_RULE_VIOLATION");
    expect(
      (
        await call("POST", `/employees/${ids.teamEmp}/status-change`, mgr.headers, {
          employmentStatusId: ids.status,
          effectiveDate: "2026-09-29",
        })
      ).status,
    ).toBe(403);
  });

  test("HR tidak bisa menonaktifkan data karyawannya sendiri (403)", async () => {
    const res = await call("POST", `/employees/${ids.hrEmp}/deactivate`, hr.headers, {
      effectiveDate: "2026-09-29",
      exitReason: "RESIGNATION",
    });
    expect(res.status).toBe(403);
  });

  test("nonaktifkan bertanggal masa depan ditolak; karyawan & akun tetap aktif (audit PM T5)", async () => {
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const res = await call("POST", `/employees/${ids.teamEmp}/deactivate`, hr.headers, {
      effectiveDate: future,
      exitReason: "RESIGNATION",
    });
    expect(res.status).toBe(422);
    expect(await code(res)).toBe("BUSINESS_RULE_VIOLATION");
    const row = await prisma.employee.findUnique({ where: { id: ids.teamEmp } });
    expect(row?.isActive).toBe(true);
    const account = await prisma.account.findUnique({ where: { id: teamAccount.account.id } });
    expect(account?.isActive).toBe(true);
  });

  test("nonaktifkan → akun tertaut ikut nonaktif + di-ban; masuk daftar tidak aktif", async () => {
    await prisma.pushDevice.create({
      data: { token: `push-${RUN}-emp-t8`, accountId: teamAccount.account.id, platform: "ANDROID" },
    });
    const res = await call("POST", `/employees/${ids.teamEmp}/deactivate`, hr.headers, {
      effectiveDate: "2026-09-30",
      exitReason: "RESIGNATION",
      note: "Pindah kota",
    });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data).toMatchObject({
      isActive: false,
      exitReason: "RESIGNATION",
      endDate: "2026-09-30",
    });
    const account = await prisma.account.findUnique({ where: { id: teamAccount.account.id } });
    expect(account?.isActive).toBe(false);
    expect(fake.banned.get(teamAccount.account.authUserId)).toBe(true);
    // Audit PM T8: perangkat push akun dilepas.
    expect(await prisma.pushDevice.count({ where: { accountId: teamAccount.account.id } })).toBe(0);
    // Akun nonaktif tidak bisa memakai API lagi (PLAN §4.5).
    expect((await call("GET", `/employees/${ids.teamEmp}`, teamAccount.headers)).status).toBe(401);

    const inactive = await body(await call("GET", `/employees?active=false&q=${RUN}`, sa.headers));
    expect(inactive.data.map((r: { id: string }) => r.id)).toEqual([ids.teamEmp]);
    expect(
      await code(
        await call("POST", `/employees/${ids.teamEmp}/deactivate`, hr.headers, {
          effectiveDate: "2026-09-30",
          exitReason: "RESIGNATION",
        }),
      ),
    ).toBe("CONFLICT");
    expect(
      await code(await call("PATCH", `/employees/${ids.teamEmp}`, hr.headers, { fullName: "X Y" })),
    ).toBe("BUSINESS_RULE_VIOLATION");
  });

  test("aktifkan kembali → aktif, alasan keluar kosong; akun login tetap nonaktif", async () => {
    const res = await call("POST", `/employees/${ids.teamEmp}/reactivate`, hr.headers, {
      effectiveDate: "2026-10-01",
      employmentStatusId: ids.status,
    });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toMatchObject({
      isActive: true,
      exitReason: null,
      endDate: null,
    });
    const account = await prisma.account.findUnique({ where: { id: teamAccount.account.id } });
    expect(account?.isActive).toBe(false);
    const changes = await prisma.employmentHistory.findMany({
      where: { employeeId: ids.teamEmp },
      orderBy: { createdAt: "asc" },
    });
    expect(changes.map((h) => h.changeType)).toEqual([
      "STATUS_CHANGED",
      "DEACTIVATED",
      "REACTIVATED",
    ]);
  });
});

describe("Struktur organisasi, master data, pilihan atasan", () => {
  test("GET /org-structure: semua role 200, karyawan tersusun per jabatan", async () => {
    const res = await call("GET", "/org-structure", emp.headers);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    const dept = data.departments.find((d: { id: string }) => d.id === ids.department);
    const position = dept.positions.find((p: { id: string }) => p.id === ids.position);
    expect(position.employees.map((e: { id: string }) => e.id)).toContain(ids.managerEmp);
    expect((await call("GET", "/org-structure", {})).status).toBe(401);
  });

  test("GET /master-data: semua role 200", async () => {
    const { data } = await body(await call("GET", "/master-data", mgr.headers));
    expect(data.departments.some((d: { id: string }) => d.id === ids.department)).toBe(true);
    expect(data.employmentStatuses.some((s: { id: string }) => s.id === ids.status)).toBe(true);
  });

  test("GET /employees/manager-options: karyawan aktif mana pun, apa pun akunnya (ORG-D9); MANAGER 403", async () => {
    const { data } = await body(await call("GET", "/employees/manager-options", hr.headers));
    const optionIds = data.map((o: { id: string }) => o.id);
    expect(optionIds).toContain(ids.managerEmp);
    expect(optionIds).toContain(ids.hrEmp);
    // D-040: HR tidak melihat karyawan PT di luar cakupannya; SA melihat semua PT.
    expect(optionIds).not.toContain(ids.otherCompanyEmp);
    const all = await body(await call("GET", "/employees/manager-options", sa.headers));
    expect(all.data.map((o: { id: string }) => o.id)).toContain(ids.otherCompanyEmp);
    expect((await call("GET", "/employees/manager-options", mgr.headers)).status).toBe(403);
  });
});

describe("Riwayat: pelaku perubahan (diubah oleh)", () => {
  test("nama pegawai + role + lokasi kerja pengubah; SA tanpa data pegawai → email; data awal → null", async () => {
    const created = await call("POST", "/employees", hr.headers, {
      employeeNumber: NUM("R1"),
      fullName: `Uji ${RUN} Riwayat`,
      joinDate: "2026-09-01",
      companyId: ids.acp,
      employmentStatusId: ids.status,
      positionId: ids.position,
    });
    expect(created.status).toBe(201);
    const id = (await body(created)).data.id as string;
    const changed = await call("POST", `/employees/${id}/status-change`, sa.headers, {
      employmentStatusId: ids.status2,
      effectiveDate: "2026-09-15",
    });
    expect(changed.status).toBe(200);
    // Riwayat hasil seed/impor tidak punya pelaku.
    await prisma.employmentHistory.create({
      data: {
        employeeId: id,
        changeType: "POSITION_CHANGED",
        effectiveDate: new Date("2026-09-02T00:00:00.000Z"),
        toPositionId: ids.position,
      },
    });

    const { data } = await body(await call("GET", `/employees/${id}?view=work`, sa.headers));
    const byType = Object.fromEntries(
      data.histories.map((h: { changeType: string; changedBy: unknown }) => [
        h.changeType,
        h.changedBy,
      ]),
    );
    expect(byType.HIRED).toEqual({
      name: `Uji ${RUN} H1`,
      role: "HR_ADMIN",
      workLocation: `Lok ${RUN}`,
    });
    expect(byType.STATUS_CHANGED).toEqual({
      name: sa.account.email,
      role: "SUPER_ADMIN",
      workLocation: null,
    });
    expect(byType.POSITION_CHANGED).toBeNull();
  });
});

describe("GET /employees/:id?view=print (formulir data pegawai .xlsx)", () => {
  const printed = (actorAccountId: string, entityId: string) =>
    prisma.auditLog.findMany({ where: { action: "employee.printed", actorAccountId, entityId } });

  test("HR tanpa grant: 200 tanpa data sensitif; audit employee.printed tanpa bagian sensitif", async () => {
    const res = await call("GET", `/employees/${ids.otherEmp}?view=print`, hr.headers);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.access.print).toBe(true);
    expect(data).not.toHaveProperty("personal");
    expect(data).not.toHaveProperty("familyMembers");
    expect(data).not.toHaveProperty("bankAccount");
    const audits = await printed(hr.account.id, ids.otherEmp);
    expect(audits.map((a) => a.after)).toEqual([{ format: "xlsx", sections: [] }]);
  });

  test("HR dengan grant: data pribadi & keluarga ikut, rekening TIDAK dibaca; satu audit printed", async () => {
    await prisma.familyMember.create({
      data: {
        employeeId: ids.otherEmp,
        name: `Keluarga ${RUN}`,
        relationship: "MOTHER",
        address: "Jl. Uji No. 1",
        phoneNumber: "081234",
      },
    });
    const { data } = await body(
      await call("GET", `/employees/${ids.otherEmp}?view=print`, hrGranted.headers),
    );
    expect(data.personal.ktpNumber).toHaveLength(16);
    expect(data.familyMembers).toEqual([
      expect.objectContaining({ name: `Keluarga ${RUN}`, address: "Jl. Uji No. 1" }),
    ]);
    expect(data).not.toHaveProperty("bankAccount");
    const audits = await printed(hrGranted.account.id, ids.otherEmp);
    expect(audits.map((a) => a.after)).toEqual([{ format: "xlsx", sections: ["personal"] }]);
    // Tidak dicatat dua kali sebagai baca sensitif biasa.
    expect(
      await prisma.auditLog.count({
        where: {
          action: "employee.sensitive.read",
          actorAccountId: hrGranted.account.id,
          entityId: ids.otherEmp,
        },
      }),
    ).toBe(0);
  });

  test("MANAGER (tim) & EMPLOYEE (sendiri) 403; tanpa token 401; di luar jangkauan 404", async () => {
    const mgrRes = await call("GET", `/employees/${ids.teamEmp}?view=print`, mgr.headers);
    expect(await code(mgrRes)).toBe("FORBIDDEN");
    const empRes = await call("GET", `/employees/${ids.otherEmp}?view=print`, emp.headers);
    expect(await code(empRes)).toBe("FORBIDDEN");
    const own = await body(await call("GET", `/employees/${ids.otherEmp}?view=work`, emp.headers));
    expect(own.data.access.print).toBe(false);
    expect((await call("GET", `/employees/${ids.otherEmp}?view=print`, {})).status).toBe(401);
    expect(
      await code(await call("GET", `/employees/${ids.otherEmp}?view=print`, mgr.headers)),
    ).toBe("NOT_FOUND");
    expect(
      await prisma.auditLog.count({
        where: {
          action: "employee.printed",
          actorAccountId: { in: [mgr.account.id, emp.account.id] },
        },
      }),
    ).toBe(0);
  });
});

// Print data (2026-10-19): Formulir Data Karyawan = template PDF HR + isian (menggantikan .xlsx & Formulir Aplikasi).
describe("POST /employees/:id/print (Print data PDF)", () => {
  const printed = (actorAccountId: string, entityId: string) =>
    prisma.auditLog.findMany({ where: { action: "employee.printed", actorAccountId, entityId } });

  test("HR dengan grant: PDF 3 halaman; audit employee.printed format pdf + bagian pribadi", async () => {
    const res = await call("POST", `/employees/${ids.otherEmp}/print`, hrGranted.headers);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.fileName).toMatch(/data-karyawan\.pdf$/);
    expect(data.contentType).toBe("application/pdf");
    expect(data.photo).toBe("none");
    const bytes = Buffer.from(data.contentBase64, "base64");
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    const audits = await printed(hrGranted.account.id, ids.otherEmp);
    expect(audits.map((a) => a.after)).toContainEqual({ format: "pdf", sections: ["personal"] });
  });

  test("foto dari browser hanya dipakai bila karyawan punya foto profil", async () => {
    const res = await call("POST", `/employees/${ids.otherEmp}/print`, hr.headers, {
      photoBase64: Buffer.from("bukan foto").toString("base64"),
    });
    expect(res.status).toBe(200);
    expect((await body(res)).data.photo).toBe("none");
  });

  test("HR tanpa grant: tetap 200, audit tanpa bagian sensitif", async () => {
    const res = await call("POST", `/employees/${ids.otherEmp}/print`, hr.headers);
    expect(res.status).toBe(200);
    const audits = await printed(hr.account.id, ids.otherEmp);
    expect(audits.map((a) => a.after)).toContainEqual({ format: "pdf", sections: [] });
  });

  test("MANAGER & EMPLOYEE 403; tanpa token 401; id bukan uuid 400; rute lama 404", async () => {
    expect(await code(await call("POST", `/employees/${ids.otherEmp}/print`, emp.headers))).toBe(
      "FORBIDDEN",
    );
    expect(await code(await call("POST", `/employees/${ids.teamEmp}/print`, mgr.headers))).toBe(
      "FORBIDDEN",
    );
    expect((await call("POST", `/employees/${ids.otherEmp}/print`, {})).status).toBe(401);
    expect((await call("POST", "/employees/bukan-uuid/print", hr.headers)).status).toBe(400);
    expect(
      (await call("GET", `/employees/${ids.otherEmp}/application-form`, hr.headers)).status,
    ).toBe(404);
  });
});

// D-039/D-040: cakupan perusahaan. HR hanya PT yang ditugaskan; di luar cakupan = 404 (PROMPT §5).
describe("D-040 cakupan perusahaan", () => {
  const listIds = async (headers: Record<string, string>, query = "") =>
    (await body(await call("GET", `/employees?q=${RUN}&pageSize=50${query}`, headers))).data.map(
      (r: { id: string }) => r.id,
    );

  test("daftar: HR ACP tanpa karyawan PT lain; HR PT lain hanya PT-nya; HR tanpa penugasan kosong; SA semua", async () => {
    expect(await listIds(hr.headers)).not.toContain(ids.otherCompanyEmp);
    expect(await listIds(hrOther.headers)).toEqual([ids.otherCompanyEmp]);
    expect(await listIds(hrNone.headers)).toEqual([]);
    expect(await listIds(sa.headers)).toContain(ids.otherCompanyEmp);
    expect(await listIds(sa.headers, `&companyId=${ids.otherCompany}`)).toEqual([
      ids.otherCompanyEmp,
    ]);
    // Filter PT lain oleh HR tetap dibatasi cakupannya.
    expect(await listIds(hr.headers, `&companyId=${ids.otherCompany}`)).toEqual([]);
    const row = (await body(await call("GET", `/employees?q=${RUN}-C1`, sa.headers))).data[0];
    expect(row.company).toEqual({
      id: ids.otherCompany,
      code: `T${RUN.slice(0, 6)}`,
      name: `PT Uji ${RUN}`,
    });
  });

  test("detail & aksi tulis untuk karyawan PT lain → 404 bagi HR ACP", async () => {
    const id = ids.otherCompanyEmp;
    expect((await call("GET", `/employees/${id}`, hr.headers)).status).toBe(404);
    expect((await call("PATCH", `/employees/${id}`, hr.headers, { fullName: "X Y" })).status).toBe(
      404,
    );
    expect(
      (
        await call("POST", `/employees/${id}/status-change`, hr.headers, {
          employmentStatusId: ids.status2,
          effectiveDate: "2026-09-01",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("POST", `/employees/${id}/deactivate`, hr.headers, {
          effectiveDate: "2026-09-01",
          exitReason: "RESIGNATION",
        })
      ).status,
    ).toBe(404);
    expect((await call("GET", `/employees/${id}?view=print`, hr.headers)).status).toBe(404);
    // HR yang ditugaskan ke PT itu boleh.
    expect((await call("GET", `/employees/${id}`, hrOther.headers)).status).toBe(200);
  });

  test("ringkasan per cakupan; SA bisa memfilter ?companyId=", async () => {
    const summary = async (headers: Record<string, string>, query = "") =>
      (await body(await call("GET", `/employees/summary${query}`, headers))).data;
    expect((await summary(hrOther.headers)).active.total).toBe(1);
    expect((await summary(hrNone.headers)).active.total).toBe(0);
    expect((await summary(sa.headers, `?companyId=${ids.otherCompany}`)).active.total).toBe(1);
  });

  test("tambah karyawan hanya di PT dalam cakupan (HR ACP → PT lain 403; HR PT lain 201)", async () => {
    const base = {
      fullName: `Uji ${RUN} Lintas`,
      joinDate: "2026-09-01",
      employmentStatusId: ids.status,
      positionId: ids.position,
    };
    expect(
      await code(
        await call("POST", "/employees", hr.headers, {
          ...base,
          employeeNumber: NUM("X1"),
          companyId: ids.otherCompany,
        }),
      ),
    ).toBe("FORBIDDEN");
    const res = await call("POST", "/employees", hrOther.headers, {
      ...base,
      employeeNumber: NUM("X2"),
      companyId: ids.otherCompany,
    });
    expect(res.status).toBe(201);
    const history = await prisma.employmentHistory.findFirst({
      where: { employeeId: (await body(res)).data.id, changeType: "HIRED" },
    });
    expect(history?.toCompanyId).toBe(ids.otherCompany);
    // companyId wajib.
    expect(
      await code(
        await call("POST", "/employees", sa.headers, { ...base, employeeNumber: NUM("X3") }),
      ),
    ).toBe("VALIDATION_ERROR");
  });

  test("pindah PT: SA → riwayat COMPANY_CHANGED + audit; HR ACP tidak bisa memindahkan ke PT lain", async () => {
    const created = await body(
      await call("POST", "/employees", sa.headers, {
        employeeNumber: NUM("X4"),
        fullName: `Uji ${RUN} Pindah`,
        joinDate: "2026-09-01",
        companyId: ids.acp,
        employmentStatusId: ids.status,
        positionId: ids.position,
      }),
    );
    const id = created.data.id;
    expect(
      await code(
        await call("PATCH", `/employees/${id}`, hr.headers, { companyId: ids.otherCompany }),
      ),
    ).toBe("FORBIDDEN");
    const moved = await call("PATCH", `/employees/${id}`, sa.headers, {
      companyId: ids.otherCompany,
    });
    expect(moved.status).toBe(200);
    expect((await body(moved)).data.company.id).toBe(ids.otherCompany);
    const history = await prisma.employmentHistory.findFirst({
      where: { employeeId: id, changeType: "COMPANY_CHANGED" },
    });
    expect(history).toMatchObject({ fromCompanyId: ids.acp, toCompanyId: ids.otherCompany });
    const audit = await prisma.auditLog.findFirst({
      where: { action: "employee.employee.update", entityId: id },
      orderBy: { occurredAt: "desc" },
    });
    expect(audit?.before).toMatchObject({ companyId: ids.acp });
    // Setelah pindah, HR ACP tidak lagi melihatnya.
    expect((await call("GET", `/employees/${id}`, hr.headers)).status).toBe(404);
  });

  test("master data: HR hanya PT penugasan; SA semua", async () => {
    const companies = async (headers: Record<string, string>) =>
      (await body(await call("GET", "/master-data", headers))).data.companies.map(
        (c: { id: string }) => c.id,
      );
    expect(await companies(hr.headers)).toEqual([ids.acp]);
    expect(await companies(hrOther.headers)).toEqual([ids.otherCompany]);
    expect(await companies(sa.headers)).toEqual(
      expect.arrayContaining([ids.acp, ids.otherCompany]),
    );
  });

  test("direktori (struktur): EMPLOYEE & HR hanya PT sendiri", async () => {
    const structureIds = async (headers: Record<string, string>) =>
      (await body(await call("GET", "/org-structure", headers))).data.departments
        .flatMap((d: { positions: { employees: { id: string }[] }[] }) => d.positions)
        .flatMap((p: { employees: { id: string }[] }) => p.employees)
        .map((e: { id: string }) => e.id);
    expect(await structureIds(emp.headers)).not.toContain(ids.otherCompanyEmp);
    expect(await structureIds(emp.headers)).toContain(ids.teamEmp);
    const other = await structureIds(hrOther.headers);
    expect(other).toContain(ids.otherCompanyEmp);
    expect(other).not.toContain(ids.teamEmp);
    expect(await structureIds(sa.headers)).toContain(ids.otherCompanyEmp);
  });
});
