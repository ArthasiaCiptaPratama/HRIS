import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { settingsToday } from "../../../src/modules/attendance/index.ts";
import { findType, withTransaction } from "../../../src/modules/leave/leave.repository.ts";
import {
  chargeCollectiveLeave,
  insertLeaveRequest,
} from "../../../src/modules/leave/leave.service.ts";
import { runQuickReportDaily } from "../../../src/modules/leave/leave-report.service.ts";
import { deleteAttendanceData, patchAttendanceSettings } from "../../helpers/attendance.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";
import { leaveDocUploader } from "../../helpers/leave-doc.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// TM-D93..D97: jenis "Cuti bersama" (CUTI_BERSAMA) untuk hari kalender COLLECTIVE_LEAVE — tanpa lampiran &
// foto, alasan otomatis, saldo boleh minus, approval biasa; cron memberi label LEAVE_NO_REQUEST bagi yang
// tidak masuk & tidak mengajukan. Hari libur uji bertanda __test + RUN pada 2096 (global), dihapus di afterAll.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const TAG = `__test ${RUN}`;
const auth = createAuthFixture(RUN.toLowerCase());
const prisma = getPrisma();
const fake = createFakeStorage();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: fake.storage,
});
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;
const doc = leaveDocUploader(call, fake);
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
  new Date(D(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
type ErrorBody = {
  error: {
    code: string;
    details?: { reason?: string; path?: string; fields?: string[]; dates?: string[] }[];
  };
};
const errorOf = async (res: Response) => (await res.json()) as ErrorBody;

const EMPLOYEES = ["a", "b", "c", "d", "e", "f", "g"] as const;
type Emp = (typeof EMPLOYEES)[number];
const ids = {
  company: "",
  status: "",
  department: "",
  position: "",
  shift: "",
  employees: [] as string[],
  holidays: [] as string[],
};
const emp = {} as Record<Emp | "boss", string>;
let h = {} as Record<Emp | "boss" | "hr" | "anon", Record<string, string>>;
const types: Record<string, string> = {};
let restoreSettings: () => Promise<void> = async () => {};
let today = "";
let reportDay = "";
let plainDay = "";

const X = "2096-06-04"; // cuti bersama
const MAR31 = "2097-03-31"; // cuti bersama di jendela sisa tahun lalu (TM-D104/D106)
const WORK = "2096-06-03"; // hari kerja biasa
const Y = 2096;
const balance = async (employeeId: string) =>
  (await prisma.leaveLedger.aggregate({ where: { employeeId, year: Y }, _sum: { days: true } }))
    ._sum.days ?? 0;

beforeAll(async () => {
  today = await settingsToday();
  // Hari lapor cepat: dua hari dalam jendela 7 hari yang belum punya libur di kalender lokal.
  const free: string[] = [];
  for (let i = 1; i <= 6 && free.length < 2; i++) {
    const d = addDays(today, -i);
    if (!(await prisma.holiday.findUnique({ where: { date: D(d) } }))) free.push(d);
  }
  if (free.length < 2) throw new Error("tidak ada hari kosong untuk uji lapor cepat");
  [reportDay, plainDay] = free as [string, string];
  for (const date of [X, reportDay, MAR31]) {
    ids.holidays.push(
      (
        await prisma.holiday.create({
          data: { date: D(date), name: `Cuti bersama ${TAG}`, kind: "COLLECTIVE_LEAVE" },
        })
      ).id,
    );
  }
  ids.company = await createTestCompany(`CB${RUN}`, `Cuti bersama ${RUN}`);
  ids.status = (await prisma.employmentStatus.create({ data: { name: `CB ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `CB ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `CB ${RUN}`, departmentId: ids.department } })
  ).id;
  const mk = async (n: string, managerId: string | null) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `CB-${RUN}-${n}`,
          fullName: `Cuti bersama ${RUN} ${n}`,
          joinDate: new Date("2020-01-01T00:00:00Z"),
          companyId: ids.company,
          employmentStatusId: ids.status,
          positionId: ids.position,
          managerId,
        },
      })
    ).id;
    ids.employees.push(id);
    return id;
  };
  emp.boss = await mk("BOSS", null);
  for (const k of EMPLOYEES) emp[k] = await mk(k, emp.boss);
  ids.shift = (
    await prisma.shift.create({
      data: {
        companyId: ids.company,
        code: `C${RUN.slice(0, 5)}`,
        name: `Cuti bersama ${RUN}`,
        startMinute: 420,
        endMinute: 1140,
      },
    })
  ).id;
  await prisma.rosterDay.createMany({
    data: ids.employees.flatMap((employeeId) =>
      [WORK, X, reportDay, plainDay, MAR31].map((date) => ({
        employeeId,
        workDate: D(date),
        shiftId: ids.shift,
        source: "MANUAL" as const,
      })),
    ),
  });
  const login = async (role: "HR_ADMIN" | "EMPLOYEE", employeeId?: string) =>
    (
      await auth.loginAs(role, {
        ...(employeeId ? { employeeId } : {}),
        companies: [ids.company],
      })
    ).headers;
  h = {
    hr: await login("HR_ADMIN"),
    boss: await login("EMPLOYEE", emp.boss),
    anon: {},
  } as typeof h;
  for (const k of EMPLOYEES) h[k] = await login("EMPLOYEE", emp[k]);
  restoreSettings = await patchAttendanceSettings({ quickReportsPerMonth: 2 });
  for (const t of await data<{ id: string; code: string }[]>(
    await call("GET", "/leave-types", h.a),
  )) {
    types[t.code] = t.id;
  }
});

afterAll(async () => {
  await restoreSettings();
  const requests = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: ids.employees } },
    select: { id: true },
  });
  await prisma.leaveReport.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveRequestDraft.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.approvalRequest.deleteMany({
    where: { subjectId: { in: requests.map((r) => r.id) } },
  });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveLedger.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await deleteAttendanceData(ids.employees);
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.holiday.deleteMany({ where: { id: { in: ids.holidays } } });
  await prisma.shift.delete({ where: { id: ids.shift } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.company } });
  await disconnectPrisma();
});

describe("jenis Cuti bersama (TM-D94)", () => {
  test("dibuat otomatis: ANNUAL, tanpa lampiran & foto", async () => {
    const type = await prisma.leaveType.findUnique({ where: { code: "CUTI_BERSAMA" } });
    expect(type).toMatchObject({ category: "ANNUAL", documentRequiredAfterDays: null });
    expect(type?.requiresLocationPhoto).toBe(false);
    expect(types.CUTI_BERSAMA).toBe(type?.id as string);
  });

  test("tanpa alasan/lampiran/foto, saldo 0 → 200, alasan dari kalender, saldo minus, approval biasa", async () => {
    const res = await call("POST", "/leave-requests", h.a, {
      leaveTypeId: types.CUTI_BERSAMA,
      startDate: X,
      endDate: X,
    });
    expect(res.status).toBe(200);
    const req = await data<{
      id: string;
      status: string;
      reason: string;
      approval: { id: string };
    }>(res);
    expect(req.status).toBe("PENDING");
    expect(req.reason).toBe(`Cuti bersama: Cuti bersama ${TAG}`);
    expect(await balance(emp.a)).toBe(-1); // TM-D96: tahanan melebihi saldo 0
    // TM-D95: atasan + HR seperti cuti lain.
    for (const who of ["boss", "hr"] as const) {
      expect(
        (
          await call("POST", `/approvals/${req.approval.id}/decision`, h[who], {
            decision: "APPROVED",
          })
        ).status,
      ).toBe(200);
    }
    expect((await prisma.leaveRequest.findUnique({ where: { id: req.id } }))?.status).toBe(
      "APPROVED",
    );
    expect(await balance(emp.a)).toBe(-1);
  });

  test("pratinjau: shortfallDays 0 walau saldo 0", async () => {
    const p = await data<{ shortfallDays: number; annualDays: number }>(
      await call("POST", "/leave/preview", h.b, {
        leaveTypeId: types.CUTI_BERSAMA,
        startDate: X,
        endDate: X,
      }),
    );
    expect(p).toMatchObject({ annualDays: 1, shortfallDays: 0 });
  });

  test("hari bukan cuti bersama → 422 LEAVE_NOT_COLLECTIVE_DAY", async () => {
    for (const [start, end] of [
      [WORK, WORK],
      [WORK, X],
    ] as const) {
      const res = await call("POST", "/leave-requests", h.b, {
        leaveTypeId: types.CUTI_BERSAMA,
        startDate: start,
        endDate: end,
      });
      expect(res.status).toBe(422);
      const body = await errorOf(res);
      expect(body.error.details?.[0]).toMatchObject({
        reason: "LEAVE_NOT_COLLECTIVE_DAY",
        dates: [WORK],
      });
    }
    expect(await prisma.leaveRequest.count({ where: { employeeId: emp.b } })).toBe(0);
  });

  test("jenis lain tanpa alasan → 400 field reason; Cuti tahunan di hari cuti bersama tetap wajib lampiran", async () => {
    const res = await call("POST", "/leave-requests", h.b, {
      leaveTypeId: types.CUTI_TAHUNAN,
      startDate: X,
      endDate: X,
      attachmentPath: await doc(h.b),
    });
    expect(res.status).toBe(400);
    const body = await errorOf(res);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details?.[0]?.path).toBe("reason");
    const noDoc = await call("POST", "/leave-requests", h.b, {
      leaveTypeId: types.CUTI_TAHUNAN,
      startDate: X,
      endDate: X,
      reason: "Liburan keluarga",
    });
    expect(noDoc.status).toBe(422);
    expect(await prisma.leaveRequest.count({ where: { employeeId: emp.b } })).toBe(0);
  });

  test("tanpa token 401", async () => {
    expect(
      (
        await call("POST", "/leave-requests", h.anon, {
          leaveTypeId: types.CUTI_BERSAMA,
          startDate: X,
          endDate: X,
        })
      ).status,
    ).toBe(401);
  });
});

describe("draf (TM-D79 × TM-D94)", () => {
  const draft = async (body: Record<string, unknown>) =>
    data<{ id: string }>(await call("POST", "/leave-drafts", h.c, body));

  test("draf jenis lain tanpa alasan → 422 LEAVE_DRAFT_INCOMPLETE fields reason", async () => {
    const d = await draft({ leaveTypeId: types.CUTI_TAHUNAN, startDate: X, endDate: X });
    const res = await call("POST", `/leave-drafts/${d.id}/submit`, h.c, {});
    expect(res.status).toBe(422);
    expect((await errorOf(res)).error.details?.[0]).toMatchObject({
      reason: "LEAVE_DRAFT_INCOMPLETE",
      fields: ["reason"],
    });
    await call("DELETE", `/leave-drafts/${d.id}`, h.c);
  });

  test("draf Cuti bersama tanpa alasan → terkirim", async () => {
    const d = await draft({ leaveTypeId: types.CUTI_BERSAMA, startDate: X, endDate: X });
    const res = await call("POST", `/leave-drafts/${d.id}/submit`, h.c, {});
    expect(res.status).toBe(200);
    expect((await data<{ reason: string }>(res)).reason).toStartWith("Cuti bersama: ");
  });
});

describe("cron cuti bersama (TM-D97)", () => {
  test("tidak masuk & tidak mengajukan → −1 + label LEAVE_NO_REQUEST; yang mengajukan/masuk dilewati", async () => {
    // a & c sudah mengajukan Cuti bersama; d masuk kerja.
    await prisma.attendanceDay.create({
      data: {
        employeeId: emp.d,
        companyId: ids.company,
        workDate: D(X),
        status: "APPROVED",
      },
    });
    await chargeCollectiveLeave(X);
    const day = async (employeeId: string) =>
      prisma.attendanceDay.findUnique({
        where: { employeeId_workDate: { employeeId, workDate: D(X) } },
      });
    for (const k of ["b", "e"] as const) {
      expect(await balance(emp[k])).toBe(-1);
      const row = await day(emp[k]);
      expect(row?.status).toBe("LEAVE");
      expect(row?.labels).toContain("LEAVE_NO_REQUEST");
    }
    expect(await balance(emp.d)).toBe(0);
    expect(await balance(emp.a)).toBe(-1); // hanya dari pengajuannya, bukan dobel
    expect((await day(emp.a))?.labels ?? []).not.toContain("LEAVE_NO_REQUEST");
    expect(
      await prisma.leaveLedger.count({
        where: { employeeId: { in: [emp.a, emp.c, emp.d] }, kind: "COLLECTIVE" },
      }),
    ).toBe(0);
  });
});

describe("lapor cepat pada hari cuti bersama (TM-D94)", () => {
  test("tanpa jenis → draf Cuti bersama; dilengkapi tanpa lampiran", async () => {
    const res = await call("POST", "/leave-reports", h.e, {
      startDate: reportDay,
      endDate: reportDay,
    });
    expect(res.status).toBe(200);
    const report = await data<{ id: string }>(res);
    const row = await prisma.leaveReport.findUnique({ where: { id: report.id } });
    expect(row?.leaveTypeId).toBe(types.CUTI_BERSAMA as string);
    const done = await call("POST", `/leave-reports/${report.id}/complete`, h.e, {
      leaveTypeId: types.CUTI_BERSAMA,
      reason: "Cuti bersama",
    });
    expect(done.status).toBe(200);
  });

  test("jenis Cuti bersama di hari bukan cuti bersama → 422; tanpa jenis di hari biasa → draf kosong", async () => {
    const res = await call("POST", "/leave-reports", h.b, {
      startDate: plainDay,
      endDate: plainDay,
      leaveTypeId: types.CUTI_BERSAMA,
    });
    expect(res.status).toBe(422);
    expect((await errorOf(res)).error.details?.[0]?.reason).toBe("LEAVE_NOT_COLLECTIVE_DAY");
    const plain = await call("POST", "/leave-reports", h.b, {
      startDate: plainDay,
      endDate: plainDay,
    });
    expect(plain.status).toBe(200);
    const row = await prisma.leaveReport.findUnique({
      where: { id: (await data<{ id: string }>(plain)).id },
    });
    expect(row?.leaveTypeId).toBeNull();
  });
});

// TM-D98: cuti bersama tidak pernah terpotong dua kali (cron + pengajuan/laporan).
describe("cuti bersama tidak dipotong dua kali (TM-D98)", () => {
  const yearOf = (iso: string) => Number(iso.slice(0, 4));
  const balanceIn = async (employeeId: string, year: number) =>
    (await prisma.leaveLedger.aggregate({ where: { employeeId, year }, _sum: { days: true } }))._sum
      .days ?? 0;
  const net = async (employeeId: string, date: string, kind: "COLLECTIVE" | "EXPIRE") =>
    (
      await prisma.leaveLedger.aggregate({
        where: { employeeId, kind, workDate: D(date) },
        _sum: { days: true },
      })
    )._sum.days ?? 0;
  const labelsOn = async (employeeId: string, date: string) =>
    (
      await prisma.attendanceDay.findUnique({
        where: { employeeId_workDate: { employeeId, workDate: D(date) } },
      })
    )?.labels ?? [];
  const reports = {} as Record<"c" | "d", string>;
  const before = {} as Record<"c" | "d", number>;

  test("laporan cepat terbuka → cron melewati karyawan itu", async () => {
    for (const k of ["c", "d"] as const) {
      before[k] = await balanceIn(emp[k], yearOf(reportDay));
      const res = await call("POST", "/leave-reports", h[k], {
        startDate: reportDay,
        endDate: reportDay,
      });
      expect(res.status).toBe(200);
      reports[k] = (await data<{ id: string }>(res)).id;
    }
    await chargeCollectiveLeave(reportDay);
    for (const k of ["c", "d"] as const) {
      expect(await net(emp[k], reportDay, "COLLECTIVE")).toBe(0);
      expect(await balanceIn(emp[k], yearOf(reportDay))).toBe(before[k]);
    }
  });

  test("laporan dilengkapi → total −1, tanpa LEAVE_NO_REQUEST", async () => {
    const done = await call("POST", `/leave-reports/${reports.c}/complete`, h.c, {
      leaveTypeId: types.CUTI_BERSAMA,
      reason: "Cuti bersama",
    });
    expect(done.status).toBe(200);
    expect(await balanceIn(emp.c, yearOf(reportDay))).toBe(before.c - 1);
    expect(await labelsOn(emp.c, reportDay)).not.toContain("LEAVE_NO_REQUEST");
  });

  test("cron sempat memotong (balapan) lalu laporan diputus otomatis → potongan dibatalkan, total −1", async () => {
    const year = yearOf(reportDay);
    await prisma.leaveLedger.create({
      data: {
        employeeId: emp.d,
        companyId: ids.company,
        year,
        kind: "COLLECTIVE",
        days: -1,
        workDate: D(reportDay),
        note: `Cuti bersama ${TAG}`,
      },
    });
    await prisma.attendanceDay.create({
      data: {
        employeeId: emp.d,
        companyId: ids.company,
        workDate: D(reportDay),
        status: "LEAVE",
        labels: ["LEAVE_NO_REQUEST"],
      },
    });
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect(await runQuickReportDaily(later, [emp.d])).toMatchObject({ autoDecided: 1, failed: 0 });
    expect((await prisma.leaveReport.findUnique({ where: { id: reports.d } }))?.status).toBe(
      "AUTO_DECIDED",
    );
    expect(await net(emp.d, reportDay, "COLLECTIVE")).toBe(0);
    expect(await balanceIn(emp.d, year)).toBe(before.d - 1);
    expect(await labelsOn(emp.d, reportDay)).not.toContain("LEAVE_NO_REQUEST");
  });

  test("pengajuan Cuti bersama susulan setelah cron → −1 saja, label hilang; ditolak → cron membebankan lagi", async () => {
    // b dipotong cron di X (test TM-D97 di atas).
    expect(await balance(emp.b)).toBe(-1);
    const res = await call("POST", "/leave-requests", h.b, {
      leaveTypeId: types.CUTI_BERSAMA,
      startDate: X,
      endDate: X,
    });
    expect(res.status).toBe(200);
    const req = await data<{ id: string; approval: { id: string } }>(res);
    expect(await balance(emp.b)).toBe(-1);
    expect(await net(emp.b, X, "COLLECTIVE")).toBe(0);
    expect(await labelsOn(emp.b, X)).not.toContain("LEAVE_NO_REQUEST");
    // Pembalik tercatat (buku besar tidak dihapus).
    expect(
      await prisma.leaveLedger.count({
        where: { employeeId: emp.b, kind: "COLLECTIVE", workDate: D(X) },
      }),
    ).toBe(2);
    expect(
      (
        await call("POST", `/approvals/${req.approval.id}/decision`, h.boss, {
          decision: "REJECTED",
          note: "Tidak disetujui",
        })
      ).status,
    ).toBe(200);
    expect(await balance(emp.b)).toBe(0);
    await chargeCollectiveLeave(X);
    expect(await balance(emp.b)).toBe(-1);
    expect(await labelsOn(emp.b, X)).toContain("LEAVE_NO_REQUEST");
  });

  test("pasangan EXPIRE (TM-D9) ikut dibalik", async () => {
    // e dipotong cron di X; simulasikan potongan itu diambil dari sisa yang hangus.
    await prisma.leaveLedger.create({
      data: {
        employeeId: emp.e,
        companyId: ids.company,
        year: Y,
        kind: "EXPIRE",
        days: 1,
        workDate: D(X),
        note: `Cuti bersama ${TAG}`,
      },
    });
    const start = await balance(emp.e);
    const res = await call("POST", "/leave-requests", h.e, {
      leaveTypeId: types.CUTI_BERSAMA,
      startDate: X,
      endDate: X,
    });
    expect(res.status).toBe(200);
    expect(await net(emp.e, X, "COLLECTIVE")).toBe(0);
    expect(await net(emp.e, X, "EXPIRE")).toBe(0);
    expect(await balance(emp.e)).toBe(start - 1);
  });
});

// TM-D107: hanya pengajuan yang memotong saldo cuti tahunan menggantikan potongan cron.
test("TM-D107: sakit di hari cuti bersama setelah cron → potongan cron & label tetap", async () => {
  // f dipotong cron di X (test TM-D97 di atas).
  expect(await balance(emp.f)).toBe(-1);
  const type = await findType(types.SAKIT as string);
  if (!type) throw new Error("jenis SAKIT tidak ada");
  await withTransaction((tx) =>
    insertLeaveRequest(tx, {
      employeeId: emp.f,
      companyId: ids.company,
      managerEmployeeId: emp.boss,
      type,
      dates: [X],
      startDate: X,
      endDate: X,
      reason: `Sakit ${TAG}`,
      attachmentPath: null,
      accountId: null,
    }),
  );
  expect(await balance(emp.f)).toBe(-1);
  expect(
    await prisma.leaveLedger.count({
      where: { employeeId: emp.f, kind: "COLLECTIVE", workDate: D(X) },
    }),
  ).toBe(1);
  const day = await prisma.attendanceDay.findUnique({
    where: { employeeId_workDate: { employeeId: emp.f, workDate: D(X) } },
  });
  expect(day?.labels).toContain("LEAVE_NO_REQUEST");
});

// TM-D106: acuan pembebanan cuti bersama = tanggal liburnya, bukan hari cron jalan.
test("TM-D106: cuti bersama 31 Maret memakai sisa tahun lalu, juga bila sisa itu sudah dihanguskan", async () => {
  const ledgerOf = (year: number, kind: "COLLECTIVE" | "EXPIRE") =>
    prisma.leaveLedger.aggregate({
      where: { employeeId: emp.g, year, kind, workDate: D(MAR31) },
      _sum: { days: true },
    });
  // Sisa 2096 = 2 sudah hangus (cron hangus sempat jalan lebih dulu), saldo 2097 = 12.
  await prisma.leaveLedger.createMany({
    data: [
      { year: 2096, kind: "GRANT" as const, days: 2 },
      { year: 2096, kind: "EXPIRE" as const, days: -2 },
      { year: 2097, kind: "GRANT" as const, days: 12 },
    ].map((r) => ({ ...r, employeeId: emp.g, companyId: ids.company, note: TAG })),
  });
  await chargeCollectiveLeave(MAR31);
  expect((await ledgerOf(2096, "COLLECTIVE"))._sum.days).toBe(-1);
  expect((await ledgerOf(2096, "EXPIRE"))._sum.days).toBe(1);
  expect((await ledgerOf(2097, "COLLECTIVE"))._sum.days ?? 0).toBe(0);
  const total2097 = await prisma.leaveLedger.aggregate({
    where: { employeeId: emp.g, year: 2097 },
    _sum: { days: true },
  });
  expect(total2097._sum.days).toBe(12);
});
