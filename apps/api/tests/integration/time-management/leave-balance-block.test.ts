import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { settingsToday } from "../../../src/modules/attendance/index.ts";
import { runQuickReportDaily } from "../../../src/modules/leave/leave-report.service.ts";
import { deleteAttendanceData, patchAttendanceSettings } from "../../helpers/attendance.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";
import { leaveDocUploader } from "../../helpers/leave-doc.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// TM-D50 (ratifikasi pemilik projek via Oatse 2026-12-01) + TM-D64: hutang cuti baru tidak dibolehkan.
// Pengajuan biasa yang memotong cuti tahunan melebihi saldo tersedia (termasuk tahanan) → 422; lapor cepat
// tetap boleh, kelebihannya tanpa upah. Pengajuan biasa memakai tahun 2097 (roster MANUAL), lapor cepat
// memakai jendela "hari ini". PT uji sendiri.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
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
// TM-D65: semua jenis bawaan wajib lampiran.
const doc = leaveDocUploader(call, fake);
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
  new Date(D(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = 86_400_000;

const EMPLOYEES = ["a", "b", "c", "d", "e", "r1", "r2", "r3"] as const;
type Emp = (typeof EMPLOYEES)[number];
type Who = Emp | "boss" | "hr";
const ids = {
  company: "",
  status: "",
  department: "",
  position: "",
  shift: "",
  permitType: "",
  employees: [] as string[],
};
const emp = {} as Record<Emp | "boss", string>;
let h = {} as Record<Who, Record<string, string>>;
const types: Record<string, string> = {};
let today = "";
let restoreSettings: () => Promise<void> = async () => {};

type RequestDto = {
  id: string;
  status: string;
  annualDays: number;
  unpaidDays: number;
  rejectConsequence: string | null;
  approval: { id: string };
};
type ErrorBody = { error: { code: string; message: string; details?: { reason?: string }[] } };

const balance = async (employeeId: string, year: number) =>
  (await prisma.leaveLedger.aggregate({ where: { employeeId, year }, _sum: { days: true } }))._sum
    .days ?? 0;
const useDays = async (requestId: string) =>
  (await prisma.leaveLedger.aggregate({ where: { requestId, kind: "USE" }, _sum: { days: true } }))
    ._sum.days ?? 0;
const adjust = (employeeId: string, year: number, days: number) =>
  prisma.leaveLedger.create({
    data: { employeeId, companyId: ids.company, year, kind: "ADJUST", days, note: `uji ${RUN}` },
  });
const request = async (who: Emp, leaveTypeId: string, startDate: string, endDate = startDate) =>
  call("POST", "/leave-requests", h[who], {
    attachmentPath: await doc(h[who]),
    leaveTypeId,
    startDate,
    endDate,
    reason: "Uji saldo TM-D50",
  });
const preview = async (who: Emp, leaveTypeId: string, startDate: string, endDate = startDate) =>
  data<{ shortfallDays: number; annualDays: number }>(
    await call("POST", "/leave/preview", h[who], { leaveTypeId, startDate, endDate }),
  );
const detail = async (id: string) =>
  data<RequestDto>(await call("GET", `/leave-requests/${id}`, h.hr));
const decide = (who: "boss" | "hr", approvalId: string, decision: "APPROVED" | "REJECTED") =>
  call("POST", `/approvals/${approvalId}/decision`, h[who], {
    decision,
    ...(decision === "REJECTED" ? { note: "Uji penolakan" } : {}),
  });
const labelsOn = async (employeeId: string, dates: string[]) =>
  (
    await prisma.attendanceDay.findMany({
      where: { employeeId, workDate: { in: dates.map(D) } },
      orderBy: { workDate: "asc" },
    })
  ).map((d) => ({ status: d.status, labels: d.labels }));
const expectInsufficient = async (res: Response, text: string) => {
  expect(res.status).toBe(422);
  const body = (await res.json()) as ErrorBody;
  expect(body.error.code).toBe("BUSINESS_RULE_VIOLATION");
  expect(body.error.details?.[0]?.reason).toBe("ANNUAL_BALANCE_INSUFFICIENT");
  expect(body.error.message).toContain(text);
};

// Hari kerja roster 2097 (MANUAL) untuk pengajuan biasa.
const Y = 2097;
const W = ["2097-03-02", "2097-03-03", "2097-03-04", "2097-03-05", "2097-03-06"];

beforeAll(async () => {
  today = await settingsToday();
  ids.company = await createTestCompany(`B${RUN}`, `Saldo ${RUN}`);
  ids.status = (await prisma.employmentStatus.create({ data: { name: `BB ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `BB ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `BB ${RUN}`, departmentId: ids.department } })
  ).id;
  const mk = async (n: string, managerId: string | null) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `BB-${RUN}-${n}`,
          fullName: `Saldo ${RUN} ${n}`,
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
        code: `B${RUN.slice(0, 5)}`,
        name: `Saldo ${RUN}`,
        startMinute: 420,
        endMinute: 1140,
      },
    })
  ).id;
  const roster = [];
  for (const employeeId of ids.employees) {
    const dates = [...W];
    for (let i = -8; i <= 3; i++) dates.push(addDays(today, i));
    for (const date of dates) {
      roster.push({ employeeId, workDate: D(date), shiftId: ids.shift, source: "MANUAL" as const });
    }
  }
  await prisma.rosterDay.createMany({ data: roster });
  ids.permitType = (
    await prisma.leaveType.create({
      data: {
        code: `UJI_B_${RUN}`,
        name: `Izin uji ${RUN}`,
        category: "PERMIT",
        maxDaysPerRequest: 1,
      },
    })
  ).id;

  const login = async (role: "HR_ADMIN" | "EMPLOYEE", employeeId?: string) =>
    (
      await auth.loginAs(role, {
        ...(employeeId ? { employeeId } : {}),
        companies: [ids.company],
      })
    ).headers;
  h = { hr: await login("HR_ADMIN"), boss: await login("EMPLOYEE", emp.boss) } as typeof h;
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
  await prisma.approvalRequest.deleteMany({
    where: { subjectId: { in: requests.map((r) => r.id) } },
  });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveLedger.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveType.deleteMany({ where: { id: ids.permitType } });
  await deleteAttendanceData(ids.employees);
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.shift.delete({ where: { id: ids.shift } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.company } });
  await disconnectPrisma();
});

describe("pengajuan biasa: hutang baru diblokir (TM-D50)", () => {
  test("cuti tahunan melebihi saldo → 422 + pratinjau shortfallDays; tahanan ikut dihitung", async () => {
    await adjust(emp.a, Y, 2);
    const p = await preview("a", types.CUTI_TAHUNAN as string, W[0] as string, W[2]);
    expect(p).toMatchObject({ annualDays: 3, shortfallDays: 1 });
    await expectInsufficient(
      await request("a", types.CUTI_TAHUNAN as string, W[0] as string, W[2]),
      `Saldo cuti tahunan ${Y} tidak cukup: sisa 2 hari, dibutuhkan 3 hari`,
    );
    expect(await prisma.leaveRequest.count({ where: { employeeId: emp.a } })).toBe(0);
    expect(await balance(emp.a, Y)).toBe(2);
    // Tepat sama dengan saldo → boleh.
    expect(
      (await preview("a", types.CUTI_TAHUNAN as string, W[0] as string, W[1])).shortfallDays,
    ).toBe(0);
    expect((await request("a", types.CUTI_TAHUNAN as string, W[0] as string, W[1])).status).toBe(
      200,
    );
    expect(await balance(emp.a, Y)).toBe(0);
    // Tahanan pengajuan yang menunggu mengurangi saldo tersedia.
    expect((await preview("a", types.CUTI_TAHUNAN as string, W[3] as string)).shortfallDays).toBe(
      1,
    );
    await expectInsufficient(
      await request("a", types.CUTI_TAHUNAN as string, W[3] as string),
      "sisa 0 hari",
    );
  });

  test("saldo minus (hutang): cuti tahunan 422 '(hutang)'; sakit & izin dalam jatah tetap boleh", async () => {
    await adjust(emp.b, Y, -1);
    await expectInsufficient(
      await request("b", types.CUTI_TAHUNAN as string, W[0] as string),
      "sisa -1 hari (hutang)",
    );
    expect((await preview("b", types.SAKIT as string, W[1] as string)).shortfallDays).toBe(0);
    expect((await request("b", types.SAKIT as string, W[1] as string)).status).toBe(200);
    expect((await request("b", types.IZIN_LAIN as string, W[2] as string)).status).toBe(200);
    expect((await request("b", ids.permitType, W[3] as string)).status).toBe(200);
    expect(await balance(emp.b, Y)).toBe(-1);
  });

  test("izin melebihi jatah (TM-D4): kelebihan melebihi saldo → 422; muat saldo → 200", async () => {
    await expectInsufficient(
      await request("c", ids.permitType, W[0] as string, W[2]),
      "Izin melebihi jatah 1 hari; kelebihan 2 hari memotong cuti tahunan",
    );
    await adjust(emp.c, Y, 2);
    const res = await request("c", ids.permitType, W[0] as string, W[2]);
    expect(res.status).toBe(200);
    expect((await data<RequestDto>(res)).annualDays).toBe(2);
    expect(await balance(emp.c, Y)).toBe(0);
  });

  test("dua pengajuan serentak yang masing-masing muat: hanya satu diterima", async () => {
    await adjust(emp.d, Y, 1);
    const results = await Promise.all([
      request("d", types.CUTI_TAHUNAN as string, W[0] as string),
      request("d", types.CUTI_TAHUNAN as string, W[2] as string),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(await balance(emp.d, Y)).toBe(0);
  });

  test("pengajuan menunggu yang sudah ada tetap bisa disetujui walau saldo jadi minus (Q4)", async () => {
    await adjust(emp.e, Y, 2);
    const created = await data<RequestDto>(
      await request("e", types.CUTI_TAHUNAN as string, W[0] as string, W[1]),
    );
    // Koreksi HR setelah pengajuan dibuat (boleh minus) → saldo tersedia −2.
    await adjust(emp.e, Y, -2);
    expect((await decide("boss", created.approval.id, "APPROVED")).status).toBe(200);
    expect((await decide("hr", created.approval.id, "APPROVED")).status).toBe(200);
    expect((await detail(created.id)).status).toBe("APPROVED");
    expect(await useDays(created.id)).toBe(-2);
    expect(await balance(emp.e, Y)).toBe(-2);
  });
});

describe("lapor cepat: kelebihan di atas saldo tanpa upah (TM-OD1, TM-D64)", () => {
  const yesterday = () => addDays(today, -1);
  const year = () => Number(yesterday().slice(0, 4));
  const report = async (who: Emp) =>
    (
      await data<{ id: string }>(
        await call("POST", "/leave-reports", h[who], { startDate: yesterday(), endDate: today }),
      )
    ).id;

  test("keputusan otomatis hari ke-7: saldo 1 dari 2 hari → potong 1, 1 hari 'Tanpa upah'", async () => {
    await adjust(emp.r1, year(), 1);
    const reportId = await report("r1");
    await prisma.leaveReport.update({
      where: { id: reportId },
      data: { reportedAt: new Date(Date.now() - 7 * DAY) },
    });
    expect(await runQuickReportDaily(new Date(), [emp.r1])).toMatchObject({ autoDecided: 1 });
    const row = await prisma.leaveReport.findUniqueOrThrow({ where: { id: reportId } });
    const req = await detail(row.leaveRequestId as string);
    expect(req).toMatchObject({ status: "APPROVED", annualDays: 1, unpaidDays: 1 });
    expect(await useDays(req.id)).toBe(-1);
    expect(await balance(emp.r1, year())).toBe(0);
    const days = await labelsOn(emp.r1, [yesterday(), today]);
    expect(days.map((d) => d.status)).toEqual(["LEAVE", "LEAVE"]);
    expect(days[0]?.labels).not.toContain("LEAVE_UNPAID");
    expect(days[1]?.labels).toContain("LEAVE_UNPAID");
  });

  test("dilengkapi sebagai cuti tahunan dengan saldo 0 → boleh; disetujui semua 'Tanpa upah'", async () => {
    const reportId = await report("r2");
    const p = await preview("r2", types.CUTI_TAHUNAN as string, yesterday(), today);
    expect(p.shortfallDays).toBe(2);
    const res = await call("POST", `/leave-reports/${reportId}/complete`, h.r2, {
      attachmentPath: await doc(h.r2),
      leaveTypeId: types.CUTI_TAHUNAN,
      reason: "Ada keperluan mendadak",
    });
    expect(res.status).toBe(200);
    const req = await data<RequestDto>(res);
    expect(req).toMatchObject({ annualDays: 0, unpaidDays: 2 });
    expect((await decide("boss", req.approval.id, "APPROVED")).status).toBe(200);
    expect((await decide("hr", req.approval.id, "APPROVED")).status).toBe(200);
    expect(await useDays(req.id)).toBe(0);
    expect(await balance(emp.r2, year())).toBe(0);
    for (const d of await labelsOn(emp.r2, [yesterday(), today])) {
      expect(d.status).toBe("LEAVE");
      expect(d.labels).toContain("LEAVE_UNPAID");
    }
  });

  test("ditolak 'Potong cuti' dengan saldo 1 dari 2 → potong 1 + 1 tanpa upah; ubah konsekuensi membalik tepat", async () => {
    await adjust(emp.r3, year(), 1);
    const reportId = await report("r3");
    const req = await data<RequestDto>(
      await call("POST", `/leave-reports/${reportId}/complete`, h.r3, {
        attachmentPath: await doc(h.r3),
        leaveTypeId: types.IZIN_LAIN,
        reason: "Urusan keluarga",
      }),
    );
    expect((await decide("boss", req.approval.id, "REJECTED")).status).toBe(200);
    expect(await detail(req.id)).toMatchObject({ rejectConsequence: "ANNUAL", unpaidDays: 1 });
    expect(await useDays(req.id)).toBe(-1);
    expect(await balance(emp.r3, year())).toBe(0);
    let days = await labelsOn(emp.r3, [yesterday(), today]);
    expect(days[0]?.labels).toContain("LEAVE_ANNUAL_CUT");
    expect(days[1]?.labels).toContain("LEAVE_UNPAID");
    expect(days[1]?.labels).not.toContain("LEAVE_ANNUAL_CUT");

    const put = (consequence: string) =>
      call("PUT", `/leave-requests/${req.id}/reject-consequence`, h.hr, {
        consequence,
        note: "Uji perubahan",
      });
    expect((await put("UNPAID")).status).toBe(200);
    expect(await useDays(req.id)).toBe(0);
    expect(await balance(emp.r3, year())).toBe(1);
    expect((await detail(req.id)).unpaidDays).toBe(2);
    days = await labelsOn(emp.r3, [yesterday(), today]);
    for (const d of days) {
      expect(d.labels).toContain("LEAVE_UNPAID");
      expect(d.labels).not.toContain("LEAVE_ANNUAL_CUT");
    }
    expect((await put("ANNUAL")).status).toBe(200);
    expect(await useDays(req.id)).toBe(-1);
    expect(await balance(emp.r3, year())).toBe(0);
    expect((await detail(req.id)).unpaidDays).toBe(1);
  });
});
