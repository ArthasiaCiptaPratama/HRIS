import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import {
  grantAnnual,
  importNotePrefix,
  settleDebts,
} from "../../../src/modules/leave/leave.service.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";

// TM-D87..D89/D103/D105: jatah harian (saat tanggal masuk tiba), lewati GRANT/import, tanpa dobel, pelunasan.
// Tahun 2093 khusus test ini; grant juga menyentuh karyawan aktif lain, jadi seluruh buku besar 2093 dihapus.
const YEAR = 2093;
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const prisma = getPrisma();
const auth = createAuthFixture(RUN.toLowerCase());
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
});
const post = (path: string, headers: Record<string, string>, body: unknown) =>
  app.request(`/api/v1${path}`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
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
  prisma.leaveLedger.findMany({
    where: { employeeId, year: YEAR, kind: "GRANT" },
    orderBy: { createdAt: "asc" },
  });

beforeAll(async () => {
  companyId = await acpCompanyId();
  ids.status = (await prisma.employmentStatus.create({ data: { name: `LG ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `LG ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `LG ${RUN}`, departmentId: ids.department } })
  ).id;
});

afterAll(async () => {
  await auth.cleanup();
  await prisma.leaveLedger.deleteMany({ where: { year: YEAR } });
  await prisma.leaveLedger.deleteMany({
    where: { year: YEAR - 1, employeeId: { in: ids.employees } },
  });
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

  // TM-D103: tanggal masuk belum tiba → belum dapat jatah.
  await grantAnnual(YEAR, `${YEAR}-02-01`);
  const grantedAt = (await prisma.leaveYear.findUniqueOrThrow({ where: { year: YEAR } })).grantedAt;
  expect(grantedAt).not.toBeNull();
  expect((await grants(early)).map((g) => g.days)).toEqual([12]);
  expect(await grants(imported)).toEqual([]);
  expect(await grants(thisYear)).toEqual([]);

  // Tanggal masuk tiba → prorata langsung di tahun masuk (1 Mar → Mar–Des = 10).
  await grantAnnual(YEAR, `${YEAR}-03-01`);
  expect((await grants(thisYear)).map((g) => g.days)).toEqual([10]);

  // Karyawan dibuat setelah grantedAt terisi, masuk tahun lalu → kuota penuh pada jalan berikutnya.
  const late = await mk("LATE", `${YEAR - 1}-11-10`);
  const second = await grantAnnual(YEAR, `${YEAR}-03-02`);
  expect(second.granted).toBeGreaterThanOrEqual(1);
  expect((await grants(late)).map((g) => g.days)).toEqual([12]);

  await grantAnnual(YEAR, `${YEAR}-03-03`);
  expect((await grants(early)).length).toBe(1);
  expect((await grants(late)).length).toBe(1);
  expect((await grants(thisYear)).length).toBe(1);
  expect(await grants(imported)).toEqual([]);
  expect(
    (await prisma.leaveYear.findUniqueOrThrow({ where: { year: YEAR } })).grantedAt?.getTime(),
  ).toBe(grantedAt?.getTime());
});

test("TM-D103 (diperbarui): GRANT yang sudah tercatat tidak ditambah/dikurangi otomatis", async () => {
  const low = await mk("LOW", `${YEAR}-02-10`);
  await prisma.leaveLedger.create({
    data: { employeeId: low, companyId, year: YEAR, kind: "GRANT", days: 2, note: "aturan lama" },
  });
  await grantAnnual(YEAR, `${YEAR}-07-01`);
  // Koreksi ke target prorata (11) hanya lewat import saldo HR.
  expect((await grants(low)).map((g) => [g.days, g.note])).toEqual([[2, "aturan lama"]]);
});

// TM-D105: pelunasan hutang menunggu saldo tahun baru; import saldo dianggap sudah net hutang.
test("TM-D105: settle melewati karyawan tanpa saldo tahun baru (settledAt kosong), import = net", async () => {
  const debtor = await mk("DEBT", "2020-01-01");
  const importer = await mk("DEBTIMP", "2020-01-01");
  await prisma.leaveLedger.createMany({
    data: [debtor, importer].map((employeeId) => ({
      employeeId,
      companyId,
      year: YEAR - 1,
      kind: "ADJUST" as const,
      days: -3,
      note: "hutang uji",
    })),
  });
  await prisma.leaveLedger.create({
    data: {
      employeeId: importer,
      companyId,
      year: YEAR,
      kind: "ADJUST",
      days: 5,
      note: `${importNotePrefix(YEAR)} 0 → 5`,
    },
  });
  await prisma.leaveYear.updateMany({ where: { year: YEAR }, data: { settledAt: null } });
  const balance = async (employeeId: string, year: number) =>
    (await prisma.leaveLedger.aggregate({ where: { employeeId, year }, _sum: { days: true } }))._sum
      .days ?? 0;

  // Debtor belum punya GRANT/import 2093 → dilewati, hutang tetap, tahun belum ditandai lunas.
  const first = await settleDebts(YEAR);
  expect(first.waiting).toBe(1);
  expect(await balance(debtor, YEAR - 1)).toBe(-3);
  expect(
    (await prisma.leaveYear.findUniqueOrThrow({ where: { year: YEAR } })).settledAt,
  ).toBeNull();
  // Importer: angka import (5) tetap, hutang 2092 ditutup tanpa memotong lagi.
  expect(await balance(importer, YEAR)).toBe(5);
  expect(await balance(importer, YEAR - 1)).toBe(0);

  // Saldo debtor ada (GRANT) → dipotong; tidak ada lagi yang menunggu → settledAt terisi.
  await prisma.leaveLedger.create({
    data: { employeeId: debtor, companyId, year: YEAR, kind: "GRANT", days: 12, note: "uji" },
  });
  const second = await settleDebts(YEAR);
  expect(await balance(debtor, YEAR)).toBe(9);
  expect(await balance(debtor, YEAR - 1)).toBe(0);
  expect(await balance(importer, YEAR)).toBe(5);
  expect(second.waiting).toBe(0);
  expect(
    (await prisma.leaveYear.findUniqueOrThrow({ where: { year: YEAR } })).settledAt,
  ).not.toBeNull();
});

// Review Oatse: cron leave-daily & job SA "settle" serentak tidak boleh melunasi hutang dua kali
// (mis. −3 jadi +3 = cuti gratis s.d. 31 Maret). settleDebts mengunci per (karyawan, tahun).
test("settle serentak (cron + job SA) → hutang dilunasi sekali, tidak jadi saldo plus", async () => {
  const debtor = await mk("SETL", "2020-01-01");
  const importer = await mk("SETLIMP", "2020-01-01");
  await prisma.leaveLedger.createMany({
    data: [
      ...[debtor, importer].map((employeeId) => ({
        employeeId,
        companyId,
        year: YEAR - 1,
        kind: "ADJUST" as const,
        days: -3,
        note: "hutang uji serentak",
      })),
      { employeeId: debtor, companyId, year: YEAR, kind: "GRANT" as const, days: 12, note: "uji" },
      {
        employeeId: importer,
        companyId,
        year: YEAR,
        kind: "ADJUST" as const,
        days: 5,
        note: `${importNotePrefix(YEAR)} 0 → 5`,
      },
    ],
  });
  const balance = async (employeeId: string, year: number) =>
    (await prisma.leaveLedger.aggregate({ where: { employeeId, year }, _sum: { days: true } }))._sum
      .days ?? 0;

  await Promise.all([settleDebts(YEAR), settleDebts(YEAR), settleDebts(YEAR)]);

  expect(await balance(debtor, YEAR - 1)).toBe(0);
  expect(await balance(debtor, YEAR)).toBe(9);
  expect(await balance(importer, YEAR - 1)).toBe(0);
  expect(await balance(importer, YEAR)).toBe(5);
  const settles = await prisma.leaveLedger.count({
    where: { employeeId: { in: [debtor, importer] }, kind: "SETTLE" },
  });
  expect(settles).toBe(3); // debtor: pasangan year/year−1; importer: satu penutup di year−1
});

test("TM-D99: import saldo dengan selisih 0 tetap mencatat penanda → grant melewatinya", async () => {
  const zero = await mk("ZERO", "2020-01-01");
  const sa = (await auth.loginAs("SUPER_ADMIN")).headers;
  const number = `LG-${RUN}-ZERO`;
  const res = await post("/leave-balances/import/commit", sa, {
    companyId,
    year: YEAR,
    rows: [{ employeeNumber: number, balance: 0 }],
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { changed: number; saved: number } };
  expect(body.data).toMatchObject({ changed: 0, saved: 0 });
  const marks = await prisma.leaveLedger.findMany({
    where: { employeeId: zero, year: YEAR, kind: "ADJUST" },
  });
  expect(marks.map((m) => [m.days, m.note])).toEqual([[0, `${importNotePrefix(YEAR)} 0 → 0`]]);
  await grantAnnual(YEAR);
  expect(await grants(zero)).toEqual([]);
  const sum = await prisma.leaveLedger.aggregate({
    where: { employeeId: zero, year: YEAR },
    _sum: { days: true },
  });
  expect(sum._sum.days ?? 0).toBe(0);
});

test("TM-D100: dua grant serentak → satu GRANT per karyawan", async () => {
  const fresh = await mk("CONC", "2020-01-01");
  await Promise.all([grantAnnual(YEAR), grantAnnual(YEAR), grantAnnual(YEAR)]);
  expect((await grants(fresh)).map((g) => g.days)).toEqual([12]);
});

test("TM-D100: import saldo serentak dengan grant → saldo akhir = angka import (tidak dobel)", async () => {
  const both = await mk("RACE", "2020-01-01");
  const sa = (await auth.loginAs("SUPER_ADMIN")).headers;
  const [res] = await Promise.all([
    post("/leave-balances/import/commit", sa, {
      companyId,
      year: YEAR,
      rows: [{ employeeNumber: `LG-${RUN}-RACE`, balance: 5 }],
    }),
    grantAnnual(YEAR),
  ]);
  expect(res.status).toBe(200);
  const sum = await prisma.leaveLedger.aggregate({
    where: { employeeId: both, year: YEAR },
    _sum: { days: true },
  });
  expect(sum._sum.days ?? 0).toBe(5);
});

test("TM-D102: saklar LEAVE_DAILY_GRANT_ENABLED mati (bawaan) → job grant SA 422; HR 403", async () => {
  const sa = (await auth.loginAs("SUPER_ADMIN")).headers;
  const hr = (await auth.loginAs("HR_ADMIN", { companies: [companyId] })).headers;
  const res = await post("/leave-jobs", sa, { job: "grant", value: String(YEAR) });
  expect(res.status).toBe(422);
  expect(JSON.stringify(await res.json())).toContain("LEAVE_DAILY_GRANT_ENABLED");
  expect((await post("/leave-jobs", hr, { job: "grant", value: String(YEAR) })).status).toBe(403);
  expect((await post("/leave-jobs", {}, { job: "grant", value: String(YEAR) })).status).toBe(401);
});
