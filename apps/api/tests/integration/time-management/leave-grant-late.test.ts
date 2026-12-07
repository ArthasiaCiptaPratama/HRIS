import { afterAll, beforeAll, expect, test } from "bun:test";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { grantAnnual, importNotePrefix } from "../../../src/modules/leave/leave.service.ts";
import { acpCompanyId } from "../../helpers/company.ts";

// TM-D87..D89: jatah harian untuk karyawan yang dibuat setelah grant, lewati import saldo, tanpa dobel.
// Tahun 2093 khusus test ini; grant juga menyentuh karyawan aktif lain, jadi seluruh buku besar 2093 dihapus.
const YEAR = 2093;
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const prisma = getPrisma();
let companyId = "";
const ids = { status: "", department: "", position: "", employees: [] as string[] };

const mk = async (n: string, joinDate: string) => {
  const id = (
    await prisma.employee.create({
      data: {
        employeeNumber: `LG-${RUN}-${n}`,
        fullName: `Grant __test ${RUN} ${n}`,
        joinDate: new Date(`${joinDate}T00:00:00Z`),
        companyId,
        employmentStatusId: ids.status,
        positionId: ids.position,
      },
    })
  ).id;
  ids.employees.push(id);
  return id;
};
const grants = (employeeId: string) =>
  prisma.leaveLedger.findMany({ where: { employeeId, year: YEAR, kind: "GRANT" } });

beforeAll(async () => {
  companyId = await acpCompanyId();
  ids.status = (await prisma.employmentStatus.create({ data: { name: `LG ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `LG ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `LG ${RUN}`, departmentId: ids.department } })
  ).id;
});

afterAll(async () => {
  await prisma.leaveLedger.deleteMany({ where: { year: YEAR } });
  await prisma.leaveYear.deleteMany({ where: { year: YEAR } });
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.position.deleteMany({ where: { id: ids.position } });
  await prisma.department.deleteMany({ where: { id: ids.department } });
  await prisma.employmentStatus.deleteMany({ where: { id: ids.status } });
  await disconnectPrisma();
});

test("grant harian: karyawan susulan dapat jatah, import dilewati, tanpa dobel, grantedAt tetap", async () => {
  const early = await mk("EARLY", "2020-01-01");
  const imported = await mk("IMPORT", "2020-01-01");
  const thisYear = await mk("NEW", `${YEAR}-03-01`);
  await prisma.leaveLedger.create({
    data: {
      employeeId: imported,
      companyId,
      year: YEAR,
      kind: "ADJUST",
      days: 11,
      note: `${importNotePrefix(YEAR)} 0 → 11`,
    },
  });

  await grantAnnual(YEAR);
  const grantedAt = (await prisma.leaveYear.findUniqueOrThrow({ where: { year: YEAR } })).grantedAt;
  expect(grantedAt).not.toBeNull();
  expect((await grants(early)).map((g) => g.days)).toEqual([12]);
  expect(await grants(imported)).toEqual([]);
  expect(await grants(thisYear)).toEqual([]);

  // Karyawan dibuat setelah grantedAt terisi → dapat GRANT pada jalan berikutnya (prorata 2 bulan).
  const late = await mk("LATE", `${YEAR - 1}-11-10`);
  const second = await grantAnnual(YEAR);
  expect(second.granted).toBeGreaterThanOrEqual(1);
  expect((await grants(late)).map((g) => g.days)).toEqual([2]);

  await grantAnnual(YEAR);
  expect((await grants(early)).length).toBe(1);
  expect((await grants(late)).length).toBe(1);
  expect(await grants(imported)).toEqual([]);
  expect(
    (await prisma.leaveYear.findUniqueOrThrow({ where: { year: YEAR } })).grantedAt?.getTime(),
  ).toBe(grantedAt?.getTime());
});
