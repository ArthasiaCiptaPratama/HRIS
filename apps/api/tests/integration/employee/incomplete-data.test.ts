import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";

const RUN = crypto.randomUUID().slice(0, 8);
const prisma = getPrisma();
const auth = createAuthFixture(`incomplete-${RUN}`);
const app = createApp({ logger: createLogger("error", () => {}), tokenVerifier: testVerifier });
const employees: string[] = [];
const rosteredEmployees: string[] = [];
const NIK = `998877${RUN.slice(0, 10)}`;
let status = "";
let position = "";
let department = "";
let companyB = "";
let hr: Awaited<ReturnType<typeof auth.loginAs>>;
let hrNoGrant: Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Awaited<ReturnType<typeof auth.loginAs>>;
const get = (path: string, headers: Record<string, string>) =>
  app.request(`/api/v1${path}`, { headers });

beforeAll(async () => {
  const companyId = await acpCompanyId();
  companyB = await createTestCompany(`ID${RUN}`, `Incomplete ${RUN}`);
  department = (await prisma.department.create({ data: { name: `ID department ${RUN}` } })).id;
  position = (
    await prisma.position.create({ data: { name: `ID position ${RUN}`, departmentId: department } })
  ).id;
  status = (await prisma.employmentStatus.create({ data: { name: `ID status ${RUN}` } })).id;
  const employee = await prisma.employee.create({
    data: {
      companyId,
      employmentStatusId: status,
      positionId: position,
      employeeNumber: `ID-${RUN}`,
      fullName: `Incomplete ${RUN}`,
      joinDate: new Date("2024-01-01"),
    },
  });
  employees.push(employee.id);
  await prisma.employeePersonal.create({ data: { employeeId: employee.id, ktpNumber: NIK } });
  await prisma.rosterDay.create({
    data: {
      employeeId: employee.id,
      workDate: new Date(
        `${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date())}T00:00:00.000Z`,
      ),
      source: "MANUAL",
      shiftId: null,
    },
  });
  rosteredEmployees.push(employee.id);
  const inactive = await prisma.employee.create({
    data: {
      companyId,
      employmentStatusId: status,
      positionId: position,
      employeeNumber: `ID-X-${RUN}`,
      fullName: `Inactive ${RUN}`,
      joinDate: new Date("2024-01-01"),
      isActive: false,
      endDate: new Date("2025-01-01"),
      exitReason: "RESIGNATION",
    },
  });
  employees.push(inactive.id);
  const foreign = await prisma.employee.create({
    data: {
      companyId: companyB,
      employmentStatusId: status,
      positionId: position,
      employeeNumber: `ID-B-${RUN}`,
      fullName: `Foreign incomplete ${RUN}`,
      joinDate: new Date("2024-01-01"),
    },
  });
  employees.push(foreign.id);
  hr = await auth.loginAs("HR_ADMIN", {
    companies: [companyId],
    grants: [{ permission: "EMPLOYEE_PERSONAL_READ" }],
  });
  hrNoGrant = await auth.loginAs("HR_ADMIN", { companies: [companyId] });
  sa = await auth.loginAs("SUPER_ADMIN");
});

afterAll(async () => {
  await auth.cleanup();
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: rosteredEmployees } } });
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  if (position) await prisma.position.deleteMany({ where: { id: position } });
  if (department) await prisma.department.deleteMany({ where: { id: department } });
  if (status) await prisma.employmentStatus.deleteMany({ where: { id: status } });
  if (companyB) await prisma.company.deleteMany({ where: { id: companyB } });
  await disconnectPrisma();
});

describe("employee incomplete data dashboard", () => {
  test("dashboard counts follow active list filters and enforce dashboard access", async () => {
    const dashboard = await get("/dashboard", hr.headers);
    expect(dashboard.status).toBe(200);
    const body = (await dashboard.json()) as { data: { incomplete: Record<string, number> } };
    for (const [key, param] of Object.entries({
      noRosterToday: "noRosterToday",
      withoutManager: "withoutManager",
      managerWithoutAccount: "managerWithoutAccount",
      missingKtp: "missingKtp",
    })) {
      const list = await get(`/employees?${param}=true`, hr.headers);
      const data = (await list.json()) as { data: { id: string }[]; meta: { total: number } };
      expect(body.data.incomplete[key]).toBe(data.meta.total);
      if (key === "noRosterToday")
        expect(data.data.some(({ id }) => rosteredEmployees.includes(id))).toBe(false);
    }
    expect((await get("/dashboard", sa.headers)).status).toBe(200);
    const saDashboard = (await (await get("/dashboard", sa.headers)).json()) as {
      data: { incomplete: Record<string, number> };
    };
    expect(saDashboard.data.incomplete.noRosterToday).toBeGreaterThan(
      body.data.incomplete.noRosterToday ?? 0,
    );
    // KTP kosong = data bagian pribadi: HR tanpa grant tidak melihat hitungan & tidak bisa menyaring.
    const noGrant = (await (await get("/dashboard", hrNoGrant.headers)).json()) as {
      data: { incomplete: Record<string, number | null> };
    };
    expect(noGrant.data.incomplete.missingKtp).toBeNull();
    expect(noGrant.data.incomplete.withoutManager).toBe(body.data.incomplete.withoutManager);
    expect((await get("/employees?missingKtp=true", hrNoGrant.headers)).status).toBe(403);
    expect((await get("/dashboard", (await auth.loginAs("MANAGER")).headers)).status).toBe(403);
    expect((await get("/dashboard", (await auth.loginAs("EMPLOYEE")).headers)).status).toBe(403);
    expect(JSON.stringify(body)).not.toContain(`ID-${RUN}`);
    expect(JSON.stringify(body)).not.toContain(NIK);
  });
});
