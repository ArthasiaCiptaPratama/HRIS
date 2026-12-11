import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";

// Dashboard (D-035 lanjutan): agregat kepegawaian SA/HR — jumlah saja, tanpa data per orang.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(RUN.toLowerCase());
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
});
const get = (headers: Record<string, string>) => app.request("/api/v1/dashboard", { headers });

interface Dashboard {
  overview: {
    total: number;
    active: number;
    inactive: number;
    internship: number;
    avgTenureYears: number | null;
  };
  byDepartment: { id: string | null; name: string; count: number }[];
  byLocation: { id: string | null; name: string; city: string | null; count: number }[];
  byPosition: { id: string | null; count: number }[];
  byJoinYear: { year: number; count: number }[];
  byEducationPivot: { levels: { level: string; count: number }[]; total: number }[];
}
const read = async (res: Response) => ((await res.json()) as { data: Dashboard }).data;
const kuliah = (d: Dashboard) =>
  d.byEducationPivot.reduce(
    (sum, c) => sum + (c.levels.find((l) => l.level === "Kuliah")?.count ?? 0),
    0,
  );

const ids = {
  status: "",
  department: "",
  position: "",
  location: "",
  otherCompany: "",
  employees: [] as string[],
};
let headers: Record<Role, Record<string, string>>;
let hrOtherHeaders: Record<string, string>;
type Role = "SUPER_ADMIN" | "HR_ADMIN" | "MANAGER" | "EMPLOYEE";

beforeAll(async () => {
  headers = {} as Record<Role, Record<string, string>>;
  for (const role of ["SUPER_ADMIN", "HR_ADMIN", "MANAGER", "EMPLOYEE"] as const)
    headers[role] = (await auth.loginAs(role)).headers;
  // D-040: HR yang hanya ditugaskan ke PT lain tidak boleh ikut menghitung karyawan ACP.
  ids.otherCompany = await createTestCompany(`D${RUN}`, `PT Dash ${RUN}`);
  hrOtherHeaders = (await auth.loginAs("HR_ADMIN", { companies: [ids.otherCompany] })).headers;
});

afterAll(async () => {
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  if (ids.position) await prisma.position.delete({ where: { id: ids.position } });
  if (ids.department) await prisma.department.delete({ where: { id: ids.department } });
  if (ids.location) await prisma.workLocation.delete({ where: { id: ids.location } });
  if (ids.status) await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await auth.cleanup();
  if (ids.otherCompany) await prisma.company.delete({ where: { id: ids.otherCompany } });
  await disconnectPrisma();
});

describe("GET /dashboard", () => {
  test("akses: SA & HR 200; MANAGER & EMPLOYEE 403; tanpa token 401", async () => {
    expect((await get(headers.SUPER_ADMIN)).status).toBe(200);
    expect((await get(headers.HR_ADMIN)).status).toBe(200);
    expect((await get(headers.MANAGER)).status).toBe(403);
    expect((await get(headers.EMPLOYEE)).status).toBe(403);
    expect((await get({})).status).toBe(401);
  });

  test("agregat bertambah sesuai karyawan baru; nonaktif hanya di overview; tanpa nama orang", async () => {
    const before = await read(await get(headers.HR_ADMIN));
    const otherBefore = await read(await get(hrOtherHeaders));
    // Status sendiri (tanpa kategori): CI menjalankan test di DB kosong tanpa seed.
    ids.status = (await prisma.employmentStatus.create({ data: { name: `Dash ${RUN}` } })).id;
    ids.department = (await prisma.department.create({ data: { name: `Dash ${RUN}` } })).id;
    ids.position = (
      await prisma.position.create({
        data: { name: `Jab Dash ${RUN}`, departmentId: ids.department },
      })
    ).id;
    ids.location = (
      await prisma.workLocation.create({ data: { name: `Lok Dash ${RUN}`, city: "Palangka Raya" } })
    ).id;
    const base = {
      companyId: await acpCompanyId(),
      employmentStatusId: ids.status,
      positionId: ids.position,
      workLocationId: ids.location,
    };
    const mk = async (n: string, joinDate: string, isActive = true) =>
      (
        await prisma.employee.create({
          data: {
            ...base,
            employeeNumber: `DSH-${RUN}-${n}`,
            fullName: `Dash Rahasia ${RUN} ${n}`,
            joinDate: new Date(`${joinDate}T00:00:00.000Z`),
            isActive,
            ...(isActive
              ? {}
              : {
                  endDate: new Date("2026-01-01T00:00:00.000Z"),
                  exitReason: "RESIGNATION" as const,
                }),
          },
        })
      ).id;
    ids.employees.push(
      await mk("A", "2019-03-01"),
      await mk("B", "2019-07-01"),
      await mk("C", "2020-01-01", false),
    );
    await prisma.education.create({
      data: { employeeId: ids.employees[0] as string, schoolName: "Universitas Uji", level: "S1" },
    });
    await prisma.education.create({
      data: { employeeId: ids.employees[0] as string, schoolName: "SMA Uji", level: "SMA" },
    });

    const res = await get(headers.HR_ADMIN);
    const text = await res.clone().text();
    const after = await read(res);
    expect(after.overview.total - before.overview.total).toBe(3);
    expect(after.overview.active - before.overview.active).toBe(2);
    expect(after.overview.inactive - before.overview.inactive).toBe(1);
    expect(after.byDepartment.find((d) => d.id === ids.department)).toMatchObject({ count: 2 });
    expect(after.byLocation.find((l) => l.id === ids.location)).toMatchObject({
      city: "Palangka Raya",
      count: 2,
    });
    expect(after.byPosition.find((p) => p.id === ids.position)?.count).toBe(2);
    // Jenjang tertinggi yang dihitung (S1 → Kuliah), satu kali per orang.
    expect(kuliah(after) - kuliah(before)).toBe(1);
    const y2019 = (d: Dashboard) => d.byJoinYear.find((j) => j.year === 2019)?.count ?? 0;
    expect(y2019(after) - y2019(before)).toBe(2);
    expect(after.overview.avgTenureYears).not.toBeNull();
    expect(text).not.toContain("Rahasia");
    expect(text).not.toContain(`DSH-${RUN}`);
    // D-040: karyawan ACP tidak terhitung untuk HR yang hanya ditugaskan ke PT lain.
    const otherAfter = await read(await get(hrOtherHeaders));
    expect(otherAfter.overview.total).toBe(otherBefore.overview.total);
  });

  test("EMP-D12: magang aktif tidak dihitung di active, terpisah di internship; total = active + internship + inactive", async () => {
    const before = await read(await get(headers.HR_ADMIN));
    // Kategori unik: pakai status INTERNSHIP milik seed bila ada (DB developer), buat sendiri bila kosong (CI).
    const existing = await prisma.employmentStatus.findUnique({
      where: { category: "INTERNSHIP" },
    });
    const statusId =
      existing?.id ??
      (
        await prisma.employmentStatus.create({
          data: { name: `Magang Dash ${RUN}`, category: "INTERNSHIP" },
        })
      ).id;
    const intern = await prisma.employee.create({
      data: {
        companyId: await acpCompanyId(),
        employmentStatusId: statusId,
        // Jabatan dari test agregat di atas (dibuat sendiri, aman di DB kosong CI).
        positionId: ids.position || (await prisma.position.findFirstOrThrow()).id,
        employeeNumber: `DSH-${RUN}-I`,
        fullName: `Dash Magang ${RUN}`,
        joinDate: new Date("2026-01-05T00:00:00.000Z"),
      },
    });
    try {
      const after = await read(await get(headers.HR_ADMIN));
      expect(after.overview.total - before.overview.total).toBe(1);
      expect(after.overview.internship - before.overview.internship).toBe(1);
      expect(after.overview.active).toBe(before.overview.active);
      expect(after.overview.inactive).toBe(before.overview.inactive);
      const o = after.overview;
      expect(o.active + o.internship + o.inactive).toBe(o.total);
    } finally {
      await prisma.employee.delete({ where: { id: intern.id } });
      if (!existing) await prisma.employmentStatus.delete({ where: { id: statusId } });
    }
  });
});
