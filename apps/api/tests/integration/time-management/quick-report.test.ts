import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { chainSubjectsOf, rejecterOf } from "../../../src/modules/approval/index.ts";
import { markNoAttendanceAlpha, settingsToday } from "../../../src/modules/attendance/index.ts";
import { runQuickReportDaily } from "../../../src/modules/leave/leave-report.service.ts";
import { deleteAttendanceData, patchAttendanceSettings } from "../../helpers/attendance.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";
import { leaveDocUploader, withoutPhotoDemand } from "../../helpers/leave-doc.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// Tahap G Paket A — lapor cepat "Saya tidak masuk" (TM-D38–D45, TM-D55–D56) + peralihan cuti/izin ke
// approval berjenjang (TM-D46). PT uji sendiri (periode tutup / kuota tidak menyentuh data lain).
// Jendela lapor bergantung "hari ini" (zona pengaturan); hari ke-5/ke-7 diuji dengan memundurkan
// `reportedAt`, Tutup Periode lebih awal dengan memindahkan tanggal laporan ke 2025-03.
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

type ReportDto = {
  id: string;
  status: string;
  workDates: string[];
  days: number;
  dueOn: string;
  leaveType: { code: string } | null;
  leaveRequestId: string | null;
  canComplete: boolean;
};
type StepDto = { kind: string; level: number; decision: string; myRight: string | null };
type RequestDto = {
  id: string;
  status: string;
  canCancel: boolean;
  canNudge: boolean;
  canSetConsequence: boolean;
  rejectConsequence: string | null;
  report: { id: string; dueOn: string } | null;
  type: { code: string };
  approval: { id: string; mode: string; status: string; canDecide: boolean; steps: StepDto[] };
};

const ids = {
  company: "",
  status: "",
  department: "",
  position: "",
  hoLocation: "",
  shift: "",
  employees: [] as string[],
};
const emp = {
  boss2: "",
  boss1: "",
  a: "",
  b: "",
  c: "",
  d: "",
  e: "",
  f: "",
  g: "",
  ho: "",
};
type Who =
  | "sa"
  | "hr"
  | "hrRestricted"
  | "hrOther"
  | "boss1"
  | "boss2"
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "ho";
let h: Record<Who, Record<string, string>>;
const accounts: Partial<Record<Who, string>> = {};
const types: Record<string, string> = {};
let today = "";
let restoreSettings: () => Promise<void> = async () => {};

const report = (who: Who, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  call("POST", "/leave-reports", { ...h[who], ...headers }, body);
const detail = async (id: string, who: Who = "sa") =>
  data<RequestDto>(await call("GET", `/leave-requests/${id}`, h[who]));
const notifications = (type: string, who: Who) =>
  prisma.notification.findMany({
    where: { type, recipientAccountId: accounts[who] as string },
    select: { title: true, body: true, targetType: true, targetId: true },
  });
const useDays = async (requestId: string) =>
  (
    await prisma.leaveLedger.aggregate({
      where: { requestId, kind: "USE" },
      _sum: { days: true },
    })
  )._sum.days ?? 0;

beforeAll(async () => {
  today = await settingsToday();
  ids.company = await createTestCompany(`Q${RUN}`, `Lapor ${RUN}`);
  ids.status = (await prisma.employmentStatus.create({ data: { name: `QR ${RUN}` } })).id;
  // TM-D47: unit pengaju 2 tingkat → rantai atasan langsung → atasan dari atasan, HR paralel.
  ids.department = (
    await prisma.department.create({ data: { name: `QR ${RUN}`, approvalLevels: 2 } })
  ).id;
  ids.position = (
    await prisma.position.create({ data: { name: `QR ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.hoLocation = (
    await prisma.workLocation.create({ data: { name: `HO QR ${RUN}`, isHeadOffice: true } })
  ).id;
  const mk = async (n: string, managerId: string | null, workLocationId: string | null = null) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `QR-${RUN}-${n}`,
          fullName: `Lapor ${RUN} ${n}`,
          joinDate: new Date("2020-01-01T00:00:00Z"),
          companyId: ids.company,
          employmentStatusId: ids.status,
          positionId: ids.position,
          managerId,
          workLocationId,
        },
      })
    ).id;
    ids.employees.push(id);
    return id;
  };
  emp.boss2 = await mk("B2", null);
  emp.boss1 = await mk("B1", emp.boss2);
  for (const k of ["a", "b", "c", "d", "e", "f", "g"] as const) emp[k] = await mk(k, emp.boss1);
  emp.ho = await mk("HO", emp.boss1, ids.hoLocation);

  ids.shift = (
    await prisma.shift.create({
      data: {
        companyId: ids.company,
        code: `Q${RUN.slice(0, 5)}`,
        name: `Lapor ${RUN}`,
        startMinute: 420,
        endMinute: 1140,
      },
    })
  ).id;
  const roster = [];
  for (const employeeId of ids.employees) {
    for (let i = -8; i <= 12; i++) {
      roster.push({
        employeeId,
        workDate: D(addDays(today, i)),
        shiftId: ids.shift,
        source: "MANUAL" as const,
      });
    }
    for (const date of ["2025-03-03", "2025-03-04"]) {
      roster.push({ employeeId, workDate: D(date), shiftId: ids.shift, source: "MANUAL" as const });
    }
  }
  await prisma.rosterDay.createMany({ data: roster });
  // TM-D50: potong cuti hanya sebatas saldo — beri jatah supaya alur bawaan memotong penuh.
  const years = new Set([addDays(today, -8), addDays(today, 12)].map((d) => Number(d.slice(0, 4))));
  await prisma.leaveLedger.createMany({
    data: ids.employees.flatMap((employeeId) =>
      [...years].map((year) => ({
        employeeId,
        companyId: ids.company,
        year,
        kind: "GRANT" as const,
        days: 12,
      })),
    ),
  });

  const login = async (who: Who, role: Parameters<typeof auth.loginAs>[0], employeeId?: string) => {
    const r = await auth.loginAs(role, {
      ...(employeeId ? { employeeId } : {}),
      companies: [ids.company],
    });
    accounts[who] = r.account.id;
    return r.headers;
  };
  const hrOther = await auth.loginAs("HR_ADMIN", { companies: [await acpCompanyId()] });
  accounts.hrOther = hrOther.account.id;
  h = {
    sa: await login("sa", "SUPER_ADMIN"),
    hr: await login("hr", "HR_ADMIN"),
    hrRestricted: await login("hrRestricted", "HR_ADMIN"),
    hrOther: hrOther.headers,
    boss1: await login("boss1", "EMPLOYEE", emp.boss1),
    boss2: await login("boss2", "EMPLOYEE", emp.boss2),
    a: await login("a", "EMPLOYEE", emp.a),
    b: await login("b", "EMPLOYEE", emp.b),
    c: await login("c", "EMPLOYEE", emp.c),
    d: await login("d", "EMPLOYEE", emp.d),
    e: await login("e", "EMPLOYEE", emp.e),
    f: await login("f", "EMPLOYEE", emp.f),
    g: await login("g", "EMPLOYEE", emp.g),
    ho: await login("ho", "EMPLOYEE", emp.ho),
  };
  // IAM-D3: HR PT ini yang dibatasi dari karyawan Head Office.
  await prisma.account.update({
    where: { id: accounts.hrRestricted as string },
    data: { restrictHeadOffice: true },
  });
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
  await deleteAttendanceData(ids.employees);
  await prisma.attendancePeriod.deleteMany({ where: { companyId: ids.company } });
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.shift.delete({ where: { id: ids.shift } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.workLocation.delete({ where: { id: ids.hoLocation } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.company } });
  await disconnectPrisma();
});

describe("lapor: aturan TM-D39/D40", () => {
  test("jendela 7 hari, maks 7 hari, mulai ≤ hari ini, validasi body, tanpa token", async () => {
    expect((await report("a", { startDate: addDays(today, -8), endDate: today })).status).toBe(422);
    expect(
      (await report("a", { startDate: addDays(today, -2), endDate: addDays(today, 5) })).status,
    ).toBe(422);
    expect(
      (await report("a", { startDate: addDays(today, 1), endDate: addDays(today, 1) })).status,
    ).toBe(422);
    expect((await report("a", { startDate: today, endDate: addDays(today, -1) })).status).toBe(400);
    expect((await app.request("/api/v1/leave-reports", { method: "POST" })).status).toBe(401);
    // SA/HR tanpa data karyawan tidak bisa melapor.
    expect((await report("hr", { startDate: today, endDate: today })).status).toBe(403);
  });

  test("hari Alpha hasil Tutup Periode / periode tertutup tidak bisa dilaporkan", async () => {
    const day = addDays(today, -2);
    await prisma.attendanceDay.create({
      data: {
        employeeId: emp.a,
        companyId: ids.company,
        workDate: D(day),
        status: "ALPHA",
        labels: [],
      },
    });
    const res = await report("a", { startDate: day, endDate: day });
    expect(res.status).toBe(422);
    await prisma.attendanceDay.deleteMany({ where: { employeeId: emp.a, workDate: D(day) } });
    await prisma.attendancePeriod.create({
      data: { companyId: ids.company, month: today.slice(0, 7), status: "CLOSED" },
    });
    expect((await report("a", { startDate: today, endDate: today })).status).toBe(422);
    await prisma.attendancePeriod.deleteMany({
      where: { companyId: ids.company, month: today.slice(0, 7) },
    });
  });

  test("kuota 2/bulan: laporan dibatalkan tetap dihitung (Q1); batal hanya saat menunggu alasan", async () => {
    const first = await data<ReportDto>(await report("a", { startDate: today, endDate: today }));
    expect(first.status).toBe("AWAITING_REASON");
    expect((await report("a", { startDate: today, endDate: today })).status).toBe(409);
    expect((await call("POST", `/leave-reports/${first.id}/cancel`, h.b)).status).toBe(404);
    const cancelled = await data<ReportDto>(
      await call("POST", `/leave-reports/${first.id}/cancel`, h.a),
    );
    expect(cancelled.status).toBe("CANCELLED");
    expect((await call("POST", `/leave-reports/${first.id}/cancel`, h.a)).status).toBe(422);
    const second = await data<ReportDto>(await report("a", { startDate: today, endDate: today }));
    await call("POST", `/leave-reports/${second.id}/cancel`, h.a);
    const third = await report("a", { startDate: today, endDate: today });
    expect(third.status).toBe(422);
    const mine = await data<{
      quota: { month: string; limit: number; used: number };
      reports: ReportDto[];
    }>(await call("GET", "/leave-reports/me", h.a));
    expect(mine.quota.limit).toBe(2);
    if (today.slice(0, 7) === mine.quota.month) expect(mine.quota.used).toBe(2);
    expect(mine.reports.map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
  });

  test("idempoten: kunci sama → laporan yang sama; kunci milik orang lain → 409", async () => {
    const key = { "Idempotency-Key": `qr-${RUN}-key` };
    const body = { startDate: today, endDate: today };
    const one = await data<ReportDto>(await report("g", body, key));
    const two = await data<ReportDto>(await report("g", body, key));
    expect(two.id).toBe(one.id);
    expect((await report("f", body, key)).status).toBe(409);
    await call("POST", `/leave-reports/${one.id}/cancel`, h.g);
  });
});

describe("alur lapor → lengkapi → berjenjang → tolak + konsekuensi", () => {
  const dates = () => [addDays(today, -1), today];
  let reportId = "";
  let requestId = "";

  test("lapor menarik Alpha harian (audit snapshot) & memberi tahu rantai + HR (tanggal saja)", async () => {
    const [yesterday] = dates() as [string, string];
    await prisma.attendanceDay.create({
      data: {
        employeeId: emp.b,
        companyId: ids.company,
        workDate: D(yesterday),
        status: "ALPHA",
        labels: ["NO_ATTENDANCE"],
        alphaVerification: "PENDING",
      },
    });
    const created = await data<ReportDto>(
      await report("b", { startDate: yesterday, endDate: today }),
    );
    reportId = created.id;
    expect(created.workDates).toEqual(dates());
    expect(created.canComplete).toBe(true);
    expect(
      await prisma.attendanceDay.count({ where: { employeeId: emp.b, workDate: D(yesterday) } }),
    ).toBe(0);
    const log = await prisma.auditLog.findFirst({
      where: { action: "leave.report.create", entityId: reportId },
    });
    const before = log?.before as { withdrawnAlpha?: unknown[] } | null | undefined;
    expect(before?.withdrawnAlpha).toHaveLength(1);
    for (const who of ["boss1", "boss2", "hr"] as const) {
      const notes = await notifications("leave.report_new", who);
      expect(notes.some((n) => n.title.includes(`Lapor ${RUN} b`))).toBe(true);
      // TM-D57: target app mobile = detail laporan (aditif), link web tetap.
      expect(notes.filter((n) => n.targetId === reportId).map((n) => n.targetType)).toEqual([
        "LEAVE_REPORT",
      ]);
    }
    expect(await notifications("leave.report_new", "c")).toEqual([]);
    expect(await notifications("leave.report_new", "hrOther")).toEqual([]);
  });

  test("hari laporan bukan Alpha: Alpha harian melewati hari 'Menunggu alasan'", async () => {
    await markNoAttendanceAlpha(new Date(), [emp.b]);
    const [yesterday] = dates() as [string, string];
    expect(
      await prisma.attendanceDay.count({ where: { employeeId: emp.b, workDate: D(yesterday) } }),
    ).toBe(0);
    // Hari kerja lain tanpa absen tetap Alpha (aturan TM-D3 tidak berubah).
    expect(
      await prisma.attendanceDay.count({
        where: { employeeId: emp.b, workDate: D(addDays(today, -3)), status: "ALPHA" },
      }),
    ).toBe(1);
  });

  test("daftar 'Menunggu alasan': atasan rantai (L1/L2), HR PT, SA; bukan rekan/HR PT lain", async () => {
    for (const who of ["boss1", "boss2", "hr", "sa"] as const) {
      const list = await data<ReportDto[]>(await call("GET", "/leave-reports", h[who]));
      expect(list.map((r) => r.id)).toContain(reportId);
    }
    for (const who of ["c", "hrOther"] as const) {
      const res = await call("GET", "/leave-reports", h[who]);
      expect(res.status).toBe(200);
      expect((await data<ReportDto[]>(res)).map((r) => r.id)).not.toContain(reportId);
      expect((await call("GET", `/leave-reports/${reportId}`, h[who])).status).toBe(404);
    }
    expect((await call("GET", `/leave-reports/${reportId}`, h.boss2)).status).toBe(200);
    expect((await call("GET", "/leave-reports?status=BAD", h.hr)).status).toBe(400);
    expect(
      (await call("GET", `/leave-reports?companyId=${await acpCompanyId()}`, h.hr)).status,
    ).toBe(403);
  });

  test("lonceng belum bisa (belum ada pengajuan); lengkapi → pengajuan berjenjang L1 → L2 + HR", async () => {
    expect(
      (
        await call("POST", `/leave-reports/${reportId}/complete`, h.c, {
          leaveTypeId: types.IZIN_LAIN,
          reason: "Keperluan keluarga",
        })
      ).status,
    ).toBe(404);
    const request = await data<RequestDto>(
      await call("POST", `/leave-reports/${reportId}/complete`, h.b, {
        leaveTypeId: types.IZIN_LAIN,
        attachmentPath: await doc(h.b),
        reason: "Keperluan keluarga",
      }),
    );
    requestId = request.id;
    expect(request.report?.id).toBe(reportId);
    expect(request.canCancel).toBe(false);
    expect(request.canNudge).toBe(true);
    expect(request.approval.mode).toBe("TIERED");
    expect(
      request.approval.steps
        .filter((s) => s.kind === "MANAGER")
        .map((s) => s.level)
        .sort(),
    ).toEqual([1, 2]);
    // Retry → pengajuan yang sama (idempoten).
    const again = await data<RequestDto>(
      await call("POST", `/leave-reports/${reportId}/complete`, h.b, {
        leaveTypeId: types.IZIN_LAIN,
        attachmentPath: await doc(h.b),
        reason: "Keperluan keluarga",
      }),
    );
    expect(again.id).toBe(requestId);
    const rep = await data<ReportDto>(await call("GET", `/leave-reports/${reportId}`, h.b));
    expect(rep.status).toBe("COMPLETED");
    expect(rep.leaveRequestId).toBe(requestId);
    // L2 melihat sebelum gilirannya; belum bisa memutus.
    const asL2 = await detail(requestId, "boss2");
    expect(asL2.approval.canDecide).toBe(false);
    expect((await notifications("leave.request_new", "boss1")).length).toBeGreaterThan(0);
    expect(
      (await notifications("leave.request_new", "boss2")).filter((n) => n.targetId === requestId),
    ).toEqual([]);
    // Q2: pengajuan dari laporan tidak bisa dibatalkan.
    expect((await call("POST", `/leave-requests/${requestId}/cancel`, h.b)).status).toBe(422);
  });

  test("lonceng TM-D44: ke approver yang menunggu (L1 + HR), maks 2/hari, jarak ≥ 1 jam", async () => {
    expect((await call("POST", `/leave-requests/${requestId}/nudge`, h.c)).status).toBe(404);
    const first = await call("POST", `/leave-requests/${requestId}/nudge`, h.b);
    expect(first.status).toBe(200);
    expect((await data<{ remainingToday: number }>(first)).remainingToday).toBe(1);
    expect((await notifications("leave.nudge", "boss1")).length).toBe(1);
    expect((await notifications("leave.nudge", "hr")).length).toBe(1);
    expect((await notifications("leave.nudge", "boss2")).length).toBe(0);
    expect((await call("POST", `/leave-requests/${requestId}/nudge`, h.b)).status).toBe(422);
    const shift = () =>
      prisma.$executeRaw`UPDATE leave.leave_request_nudges SET created_at = created_at - interval '61 minutes' WHERE request_id = ${requestId}::uuid`;
    await shift();
    const second = await call("POST", `/leave-requests/${requestId}/nudge`, h.b);
    expect(second.status).toBe(200);
    expect(
      (await data<{ remainingToday: number; nextAllowedAt: string | null }>(second)).nextAllowedAt,
    ).toBeNull();
    await shift();
    const third = await call("POST", `/leave-requests/${requestId}/nudge`, h.b);
    // Batas harian (kecuali dua lonceng tadi tergeser ke kemarin karena dekat tengah malam).
    if (third.status === 200) return;
    expect(third.status).toBe(422);
    expect(
      await prisma.auditLog.count({
        where: { action: "leave.request.nudge", entityId: requestId },
      }),
    ).toBe(2);
  });

  test("L1 menolak → bawaan 'Potong cuti' (USE −2, hari LEAVE berlabel), bukan Alpha", async () => {
    const before = await detail(requestId, "boss1");
    expect(
      (
        await call("POST", `/approvals/${before.approval.id}/decision`, h.boss1, {
          decision: "REJECTED",
          note: "Tidak ada konfirmasi sebelumnya",
        })
      ).status,
    ).toBe(200);
    const after = await detail(requestId, "b");
    expect(after.status).toBe("REJECTED");
    expect(after.rejectConsequence).toBe("ANNUAL");
    expect(after.canSetConsequence).toBe(false);
    expect((await detail(requestId, "boss1")).canSetConsequence).toBe(true);
    expect(await useDays(requestId)).toBe(-2);
    const days = await prisma.attendanceDay.findMany({
      where: { employeeId: emp.b, workDate: { in: dates().map(D) } },
    });
    expect(days.map((d) => d.status)).toEqual(["LEAVE", "LEAVE"]);
    for (const d of days) expect(d.labels).toContain("LEAVE_ANNUAL_CUT");
  });

  test("ubah konsekuensi: penolak ≤ 24 jam & HR PT, alasan wajib, diaudit; lainnya ditolak", async () => {
    const put = (who: Who, body: unknown) =>
      call("PUT", `/leave-requests/${requestId}/reject-consequence`, h[who], body);
    expect((await put("c", { consequence: "UNPAID", note: "Uji" })).status).toBe(404);
    expect((await put("b", { consequence: "UNPAID", note: "Uji alasan" })).status).toBe(403);
    expect((await put("boss2", { consequence: "UNPAID", note: "Uji alasan" })).status).toBe(403);
    expect((await put("hrOther", { consequence: "UNPAID", note: "Uji alasan" })).status).toBe(404);
    expect((await put("boss1", { consequence: "UNPAID" })).status).toBe(400);
    expect((await put("boss1", { consequence: "UNPAID", note: "Sakit tanpa surat" })).status).toBe(
      200,
    );
    expect(await useDays(requestId)).toBe(0);
    const days = await prisma.attendanceDay.findMany({
      where: { employeeId: emp.b, workDate: { in: dates().map(D) } },
    });
    for (const d of days) {
      expect(d.labels).toContain("LEAVE_UNPAID");
      expect(d.labels).not.toContain("LEAVE_ANNUAL_CUT");
    }
    expect((await put("boss1", { consequence: "UNPAID", note: "Sakit tanpa surat" })).status).toBe(
      422,
    );
    // TM-D75: relabel konsekuensi ANNUAL hanya label & saldo — tidak meminta foto lokasi.
    await withoutPhotoDemand([emp.b], new Date(), async () => {
      expect((await put("hr", { consequence: "ANNUAL", note: "Sesuai PKB" })).status).toBe(200);
    });
    expect(await useDays(requestId)).toBe(-2);
    // Penolak lewat 24 jam → tidak boleh lagi; HR tetap boleh.
    await prisma.approvalStep.updateMany({
      where: { request: { subjectId: requestId }, decision: "REJECTED" },
      data: { decidedAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    expect((await put("boss1", { consequence: "UNPAID", note: "Lagi" })).status).toBe(403);
    const audits = await prisma.auditLog.findMany({
      where: { action: "leave.request.consequence", entityId: requestId },
      orderBy: { occurredAt: "asc" },
    });
    expect(audits.map((a) => (a.after as { rejectConsequence: string }).rejectConsequence)).toEqual(
      ["ANNUAL", "UNPAID", "ANNUAL"],
    );
    expect(audits[1]?.reason).toBe("Sakit tanpa surat");
  });
});

describe("hari ke-5 & ke-7 (leave-daily)", () => {
  const reports: Record<"c" | "d" | "e", string> = { c: "", d: "", e: "" };

  test("siapkan: c (sakit 1 hari), d (sakit 2 hari tanpa dokumen), e (dilengkapi, belum diputus)", async () => {
    const yesterday = addDays(today, -1);
    reports.c = (
      await data<ReportDto>(
        await report("c", {
          startDate: yesterday,
          endDate: yesterday,
          leaveTypeId: types.SAKIT,
        }),
      )
    ).id;
    reports.d = (
      await data<ReportDto>(
        await report("d", { startDate: yesterday, endDate: today, leaveTypeId: types.SAKIT }),
      )
    ).id;
    reports.e = (await data<ReportDto>(await report("e", { startDate: today, endDate: today }))).id;
    expect(
      (
        await call("POST", `/leave-reports/${reports.e}/complete`, h.e, {
          leaveTypeId: types.IZIN_LAIN,
          attachmentPath: await doc(h.e),
          reason: "Urusan keluarga",
        })
      ).status,
    ).toBe(200);
  });

  const backdate = (days: number) =>
    prisma.leaveReport.updateMany({
      where: { id: { in: Object.values(reports) } },
      data: { reportedAt: new Date(Date.now() - days * DAY) },
    });

  test("hari ke-5: pengingat sekali — karyawan (belum ada alasan), approver (sudah dilengkapi)", async () => {
    await backdate(5);
    const run = await runQuickReportDaily(new Date(), [emp.c, emp.d, emp.e]);
    expect(run).toEqual({ reminded: 3, autoDecided: 0, failed: 0 });
    const toC = await notifications("leave.report_reminder", "c");
    expect(toC.map((n) => [n.targetType, n.targetId])).toEqual([["LEAVE_REPORT", reports.c]]);
    expect((await notifications("leave.report_reminder", "d")).length).toBe(1);
    expect((await notifications("leave.report_reminder", "e")).length).toBe(0);
    // Sudah dilengkapi → pengingat ke approver tentang pengajuan, target tetap LEAVE_REQUEST.
    const toBoss = (await notifications("leave.report_reminder", "boss1")).filter((n) =>
      n.title.includes(`Lapor ${RUN} e`),
    );
    expect(toBoss.length).toBeGreaterThan(0);
    expect(toBoss.every((n) => n.targetType === "LEAVE_REQUEST")).toBe(true);
    expect(await runQuickReportDaily(new Date(), [emp.c, emp.d, emp.e])).toEqual({
      reminded: 0,
      autoDecided: 0,
      failed: 0,
    });
  });

  test("hari ke-7: diputus otomatis seluruh rantai; jenis pilihan / cuti tahunan; idempoten", async () => {
    await backdate(7);
    // TM-D80: Cuti tahunan wajib foto (TM-D75) & saklar menyala → hasil otomatis tetap tanpa wajib foto,
    // tidak ditandai "Tidak ada foto", HR tidak diberi tahu (cron foto tidak mengirim apa pun).
    await withoutPhotoDemand([emp.c, emp.d, emp.e], new Date(Date.now() + DAY), async () => {
      const run = await runQuickReportDaily(new Date(), [emp.c, emp.d, emp.e]);
      expect(run).toEqual({ reminded: 0, autoDecided: 3, failed: 0 });
    });
    expect(await runQuickReportDaily(new Date(), [emp.c, emp.d, emp.e])).toEqual({
      reminded: 0,
      autoDecided: 0,
      failed: 0,
    });
    const rows = await prisma.leaveReport.findMany({
      where: { id: { in: Object.values(reports) } },
      include: { request: { include: { type: true } } },
    });
    const by = (id: string) => rows.find((r) => r.id === id) as (typeof rows)[number];
    // c: TM-D74 — draf Sakit 1 hari tanpa dilengkapi. TM-D65 membuat Sakit wajib lampiran sejak hari
    // pertama, jadi aturan TM-D42 (jenis draf hanya bila tidak wajib dokumen) → selalu Cuti tahunan.
    expect(by(reports.c).status).toBe("AUTO_DECIDED");
    expect(by(reports.c).request?.type.code).toBe("CUTI_TAHUNAN");
    expect(by(reports.c).request?.status).toBe("APPROVED");
    expect(await useDays(by(reports.c).leaveRequestId as string)).toBe(-1);
    // d: sakit 2 hari wajib dokumen → cuti tahunan (Q7), dipotong 2 hari.
    expect(by(reports.d).request?.type.code).toBe("CUTI_TAHUNAN");
    expect(await useDays(by(reports.d).leaveRequestId as string)).toBe(-2);
    // e: sudah dilengkapi → approval yang ada disetujui otomatis.
    expect(by(reports.e).status).toBe("COMPLETED");
    expect(by(reports.e).autoDecidedAt).not.toBeNull();
    const eRequest = await detail(by(reports.e).leaveRequestId as string);
    expect(eRequest.status).toBe("APPROVED");
    expect(eRequest.approval.steps.every((s) => s.decision === "APPROVED")).toBe(true);
    expect(
      await prisma.auditLog.count({
        where: { action: "approval.auto_approve", entityId: eRequest.approval.id },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "leave.report.auto_decide", entityId: { in: Object.values(reports) } },
      }),
    ).toBe(3);
    const leaveDays = await prisma.attendanceDay.count({
      where: { employeeId: { in: [emp.c, emp.d] }, status: "LEAVE" },
    });
    expect(leaveDays).toBe(3);
  });
});

describe("Tutup Periode menerapkan hasil otomatis lebih awal", () => {
  test("pratinjau menampilkan laporan; tutup → cuti disetujui, bukan Alpha", async () => {
    const f = await data<ReportDto>(await report("f", { startDate: today, endDate: today }));
    const g = await data<ReportDto>(await report("g", { startDate: today, endDate: today }));
    const gRequest = await data<RequestDto>(
      await call("POST", `/leave-reports/${g.id}/complete`, h.g, {
        leaveTypeId: types.IZIN_LAIN,
        attachmentPath: await doc(h.g),
        reason: "Urusan keluarga",
      }),
    );
    // Pindahkan ke bulan lampau (2025-03) agar periode bisa ditutup tanpa menyentuh bulan berjalan.
    const old = [D("2025-03-03"), D("2025-03-04")];
    for (const id of [f.id, g.id]) {
      await prisma.leaveReport.update({
        where: { id },
        data: { startDate: old[0], endDate: old[1], workDates: old, days: 2 },
      });
    }
    await prisma.leaveRequest.update({
      where: { id: gRequest.id },
      data: { startDate: old[0], endDate: old[1], workDates: old, days: 2 },
    });
    const input = { companyId: ids.company, month: "2025-03" };
    const preview = await data<{
      alpha: number;
      quickReports: { reports: number; days: number; sample: { source: string }[] };
    }>(await call("POST", "/attendance/periods/preview", h.sa, input));
    expect(preview.quickReports.reports).toBe(2);
    expect(preview.quickReports.days).toBe(4);
    expect(preview.quickReports.sample.map((s) => s.source).sort()).toEqual([
      "PENDING_DECISION",
      "UNCOMPLETED",
    ]);
    // Hari laporan bukan kandidat Alpha; karyawan lain di PT ini punya hari kerja 2025-03 tanpa absen.
    expect(preview.alpha).toBe(2 * (ids.employees.length - 2));
    expect((await call("POST", "/attendance/periods/close", h.sa, input)).status).toBe(200);
    const fRow = await prisma.leaveReport.findUniqueOrThrow({ where: { id: f.id } });
    expect(fRow.status).toBe("AUTO_DECIDED");
    expect((await detail(fRow.leaveRequestId as string)).status).toBe("APPROVED");
    expect((await detail(gRequest.id)).status).toBe("APPROVED");
    const days = await prisma.attendanceDay.findMany({
      where: { employeeId: { in: [emp.f, emp.g] }, workDate: { in: old } },
    });
    expect(days.map((d) => d.status)).toEqual(["LEAVE", "LEAVE", "LEAVE", "LEAVE"]);
    for (const d of days) expect(d.labels).not.toContain("LEAVE_AFTER_CLOSE");
  });
});

describe("akses & IAM-D3", () => {
  test("laporan karyawan Head Office tersembunyi dari HR yang dibatasi", async () => {
    const ho = await data<ReportDto>(await report("ho", { startDate: today, endDate: today }));
    const restricted = await data<ReportDto[]>(await call("GET", "/leave-reports", h.hrRestricted));
    expect(restricted.map((r) => r.id)).not.toContain(ho.id);
    expect((await call("GET", `/leave-reports/${ho.id}`, h.hrRestricted)).status).toBe(404);
    expect((await call("GET", `/leave-reports/${ho.id}`, h.hr)).status).toBe(200);
    await call("POST", `/leave-reports/${ho.id}/cancel`, h.ho);
  });
});

describe("TM-D46: pengajuan cuti/izin biasa memakai rantai berjenjang", () => {
  test("L2 melihat di daftar & detail, memutus setelah L1; notifikasi ke L1 + HR", async () => {
    const date = addDays(today, 10);
    expect(await rejecterOf("PERMIT", crypto.randomUUID())).toBeNull();
    const created = await data<RequestDto>(
      await call("POST", "/leave-requests", h.a, {
        leaveTypeId: types.IZIN_LAIN,
        attachmentPath: await doc(h.a),
        startDate: date,
        endDate: date,
        reason: "Urusan keluarga",
      }),
    );
    expect(created.approval.mode).toBe("TIERED");
    expect(created.report).toBeNull();
    expect(created.rejectConsequence).toBeNull();
    const all = await data<RequestDto[]>(await call("GET", "/leave-requests?scope=all", h.boss2));
    expect(all.map((r) => r.id)).toContain(created.id);
    // Karyawan tanpa rantai: daftar kosong (bukan 403).
    expect(await data<RequestDto[]>(await call("GET", "/leave-requests?scope=all", h.c))).toEqual(
      [],
    );
    const asL2 = await detail(created.id, "boss2");
    expect(asL2.approval.canDecide).toBe(false);
    expect(
      (await notifications("leave.request_new", "boss1")).some((n) => n.targetId === created.id),
    ).toBe(true);
    expect(
      (await notifications("leave.request_new", "hr")).some((n) => n.targetId === created.id),
    ).toBe(true);
    expect(
      (
        await call("POST", `/approvals/${created.approval.id}/decision`, h.boss1, {
          decision: "APPROVED",
        })
      ).status,
    ).toBe(200);
    expect((await detail(created.id, "boss2")).approval.canDecide).toBe(true);
    // Pengajuan biasa yang ditolak tidak mendapat konsekuensi (Q5).
    expect(
      (
        await call("POST", `/approvals/${created.approval.id}/decision`, h.boss2, {
          decision: "REJECTED",
          note: "Jadwal padat",
        })
      ).status,
    ).toBe(200);
    // Ekspor baca-saja approval (Paket A): subjek rantai & penolak.
    expect((await chainSubjectsOf("PERMIT", emp.boss2)).has(created.id)).toBe(true);
    expect((await chainSubjectsOf("PERMIT", emp.c)).has(created.id)).toBe(false);
    expect((await rejecterOf("PERMIT", created.id))?.accountId).toBe(accounts.boss2);
    const rejected = await detail(created.id, "a");
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.rejectConsequence).toBeNull();
    expect(
      (
        await call("PUT", `/leave-requests/${created.id}/reject-consequence`, h.hr, {
          consequence: "UNPAID",
          note: "Uji alasan",
        })
      ).status,
    ).toBe(422);
  });
});
