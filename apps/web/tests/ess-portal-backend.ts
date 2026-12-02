import { vi } from "vitest";
import { me } from "./helpers";

// Backend palsu untuk test Portal Karyawan (ESS E0): cukup untuk shell /absen, Beranda, Pengajuan, Profil.

type Role = Parameters<typeof me>[0];
const employee = { id: "emp-1", fullName: "Rina", employeeNumber: "ACP-1" };
export const today = {
  serverTime: "2026-10-21T03:00:00.000Z",
  timezone: "Asia/Makassar",
  gpsAccuracyMaxM: 100,
  employee,
  location: { id: "loc", name: "Pelabuhan", latitude: -3.8, longitude: 115.2, radiusM: 500 },
  anywhere: false,
  locationSource: "EMPLOYEE",
  roster: [{ date: "2026-10-21", code: "OFF", shift: null }],
  openDay: null,
  recent: [],
  next: "IN",
  breakState: "NOT_REQUIRED",
  offDay: true,
  checkOutOpensAt: null,
  breakOpensAt: null,
  breakClosesAt: null,
};

const person = { id: "emp-1", fullName: "Rina", employeeNumber: "ACP-1" };
const leaveRequest = {
  id: "lr1",
  employee: person,
  type: { id: "t1", code: "CT", name: "Cuti Tahunan", category: "ANNUAL" },
  startDate: "2026-10-27",
  endDate: "2026-10-28",
  workDates: ["2026-10-27", "2026-10-28"],
  days: 2,
  annualDays: 2,
  reason: "Acara keluarga",
  attachmentUrl: null,
  status: "PENDING",
  createdAt: "2026-10-20T01:00:00.000Z",
  decidedAt: null,
  approval: null,
  canCancel: true,
  rejectionNote: null,
};
const correction = {
  id: "c1",
  employee: person,
  workDate: "2026-10-14",
  checkInAt: null,
  checkOutAt: null,
  reason: "Lupa absen",
  status: "APPROVED",
  createdAt: "2026-10-15T01:00:00.000Z",
  approval: null,
  canCancel: false,
};
const claim = {
  id: "o1",
  employee: person,
  companyId: "co1",
  workDate: "2026-10-18",
  startTime: "17:00",
  endTime: "19:00",
  reason: "Bongkar muat",
  status: "REJECTED",
  approvedStartTime: null,
  approvedEndTime: null,
  decisionNote: null,
  decidedAt: null,
  createdAt: "2026-10-19T01:00:00.000Z",
  checkInAt: null,
  checkOutAt: null,
  canDecide: false,
  canCancel: false,
};
const dataChange = {
  id: "d1",
  section: "PERSONAL",
  status: "PENDING",
  documentType: null,
  fields: ["phoneNumber"],
  reviewNote: null,
  reviewedAt: null,
  createdAt: "2026-10-21T01:00:00.000Z",
};

const summary = (year: number, balance: number) => ({
  year,
  granted: 12,
  adjusted: 0,
  used: 12 - balance,
  held: 0,
  collective: 0,
  expired: 0,
  settled: 0,
  balance,
});

const payslipPeriod = (id: string, month: string) => ({
  id,
  companyId: "10000000-0000-4000-8000-000000000001",
  periodStart: `${month}-01`,
  periodEnd: `${month}-28`,
  cutoffDate: `${month}-25`,
  kind: "REGULAR",
  source: "IMPORT",
  status: "PUBLISHED",
  publishedAt: "2026-12-01T02:00:00.000Z",
});
function mySlip(
  p: { periodId: string; month: string; version: number; thp: string; reason?: string },
  pdfAvailable: boolean,
) {
  return {
    id: `10000000-0000-4000-8000-0000000000${String(p.version).padStart(2, "0")}`,
    periodId: p.periodId,
    employeeId: "10000000-0000-4000-8000-000000000009",
    version: p.version,
    header: {
      employeeNumber: "ACP-2021-0009",
      fullName: "Rina",
      jobPosition: "Staff",
      organization: "Operasional",
      companyName: "PT Uji",
      gradeLevel: "L1",
      ptkp: "TK/0",
      npwp: "09.000.000.0-000.000",
      bankName: "BCA",
      accountNumber: "1234567890",
    },
    items: [
      { componentCode: "BASIC_SALARY", group: "EARNING", amount: p.thp },
      // Kompensasi terisi supaya bagian + info pendukung tampil (bagian kosong disembunyikan, PAY-D32).
      { componentCode: "OVERTIME", group: "COMPENSATION", amount: "250000.00" },
    ],
    totalEarnings: p.thp,
    totalDeductions: "0.00",
    takeHomePay: p.thp,
    totalBenefits: "0.00",
    compensationNet: "250000.00",
    salaryScheme: null,
    revisionReason: p.reason ?? null,
    publishedAt: "2026-12-01T02:00:00.000Z",
    supersededAt: null,
    period: payslipPeriod(p.periodId, p.month),
    overtimeHours: 12.5,
    alphaDays: 0,
    versions: [
      {
        version: p.version,
        publishedAt: "2026-12-01T02:00:00.000Z",
        revisionReason: p.reason ?? null,
      },
    ],
    pdfAvailable,
  };
}

export function mockPortalBackend({
  role = "EMPLOYEE",
  employeeId = "emp-1",
  queueTotal = 0,
  withRequests = false,
  payslips = [],
  pdfAvailable = true,
}: {
  role?: Role;
  employeeId?: string | null;
  queueTotal?: number;
  /** Isi "Pengajuan saya": satu cuti, koreksi, lembur, dan ubah data dengan tanggal dibuat berbeda. */
  withRequests?: boolean;
  /** Slip terbit milik sendiri (E1c), terbaru dulu. */
  payslips?: { periodId: string; month: string; version: number; thp: string; reason?: string }[];
  pdfAvailable?: boolean;
} = {}) {
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname.replace("/api/v1", "");
      paths.push(path);
      const json = (status: number, data: unknown) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (path === "/me")
        return json(200, { data: { ...me(role, false, employeeId), onboarding: null } });
      if (path === "/attendance/me/today") return json(200, { data: today });
      if (path === "/attendance/me/history") return json(200, { data: [] });
      if (path === "/attendance/statements/me") return json(200, { data: [] });
      if (path === "/roster-changes") return json(200, { data: [] });
      if (path === "/leave/me")
        return json(200, {
          data: {
            year: 2026,
            balances: [summary(2025, 2), summary(2026, 9)],
            carryUntil: null,
            expiresOn: null,
            ledger: [],
            requests: withRequests ? [leaveRequest] : [],
          },
        });
      if (path === "/time/queue")
        return json(200, {
          data: {
            attendance: queueTotal,
            leave: 0,
            corrections: 0,
            rosterChanges: 0,
            overtime: 0,
            overtimeClaims: 0,
            total: queueTotal,
          },
        });
      if (path === "/attendance/corrections")
        return json(200, { data: withRequests ? [correction] : [] });
      if (path === "/overtime-claims") return json(200, { data: withRequests ? [claim] : [] });
      if (path === "/self/data-changes")
        return json(200, { data: withRequests ? [dataChange] : [] });
      if (path === "/payslips/me")
        return json(200, {
          data: payslips.map((p) => ({
            id: p.periodId.replace(/.$/, "f"),
            period: payslipPeriod(p.periodId, p.month),
            version: p.version,
            publishedAt: "2026-12-01T02:00:00.000Z",
            takeHomePay: p.thp,
          })),
        });
      const mine = payslips.find((p) => path === `/payslips/me/${p.periodId}`);
      if (mine) return json(200, { data: mySlip(mine, pdfAvailable) });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return paths;
}
