import {
  annualShortfall,
  isLeaveYearExpired,
  LEAVE_CARRY_UNTIL,
  LEAVE_CARRY_UNTIL_MARCH,
  type LeaveLedgerKind,
} from "@hris/shared";

// Aturan murni cuti tahunan (docs/features/time-management/design.md §7, D-072). Tanpa I/O supaya mudah diuji.

/**
 * Jatah tahun `grantYear` (TM-D103): masuk sebelum tahun itu → kuota penuh; masuk DI tahun itu → prorata
 * langsung di tahun masuk, 1 hari per bulan dari bulan masuk (tanggal 1–15 → bulan itu dihitung, ≥ 16 →
 * mulai bulan berikutnya) s.d. Desember; masuk setelah tahun itu → 0. Tahun berikutnya kuota penuh.
 */
export function prorataDays(joinDate: string, grantYear: number, quota: number): number {
  const [y, m, d] = joinDate.split("-").map(Number) as [number, number, number];
  if (y < grantYear) return quota;
  if (y > grantYear) return 0;
  const firstMonth = d <= 15 ? m : m + 1;
  return Math.min(quota, Math.max(0, 13 - firstMonth));
}

export type RosterMark = "WORK" | "OFF";
export type HolidayKind = "NATIONAL" | "COLLECTIVE_LEAVE";

const isWeekday = (iso: string) => {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
};

/**
 * Hari terhitung dalam rentang (§7.3): hanya hari kerja roster; OFF & tanggal merah nasional tidak
 * dihitung; cuti bersama pada hari kerja roster DIHITUNG (karyawan tidak masuk).
 * Tanpa roster pada tanggal itu (mis. staf kantor tanpa crew) → Senin–Jumat yang bukan hari libur.
 */
export function countLeaveDates(
  dates: string[],
  roster: Map<string, RosterMark>,
  holidays: Map<string, HolidayKind>,
): string[] {
  return dates.filter((date) => {
    const mark = roster.get(date);
    const holiday = holidays.get(date);
    if (mark === "OFF") return false;
    if (mark === "WORK") return holiday !== "NATIONAL";
    return isWeekday(date) && holiday === undefined;
  });
}

/**
 * Tahun hari terhitung PERTAMA pengajuan — patokan cek "saldo sudah hangus" (TM-D9): bila tahun ini sudah
 * hangus, semua tahun yang bisa menanggung pengajuan juga sudah hangus.
 */
export const chargeYearOf = (countedDates: string[]): number | null => {
  const first = [...countedDates].sort()[0];
  return first ? Number(first.slice(0, 4)) : null;
};

/** Tanggal yang boleh memakai sisa tahun lalu (TM-D104); saklar mati (TM-D108) → tidak ada. */
export const carryWindow = (date: string, carry = LEAVE_CARRY_UNTIL_MARCH) =>
  carry && date.slice(5) <= LEAVE_CARRY_UNTIL;

/**
 * Tahun saldo yang mungkin menanggung `dates`: tahun tanggal itu + tahun lalu untuk tanggal s.d. 31 Maret.
 * TM-D108 saklar mati → hanya tahun hari pertama (TM-D9).
 */
export function chargeYears(dates: string[], carry = LEAVE_CARRY_UNTIL_MARCH): number[] {
  if (!carry) {
    const first = chargeYearOf(dates);
    return first === null ? [] : [first];
  }
  const years = new Set<number>();
  for (const date of dates) {
    const year = Number(date.slice(0, 4));
    years.add(year);
    if (carryWindow(date, carry)) years.add(year - 1);
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * D-072/TM-D104: tahun jatah yang menanggung tiap tanggal — tanggal s.d. 31 Maret memakai sisa tahun lalu
 * lebih dulu selama masih positif & belum hangus pada `today`, lalu saldo tahun tanggal itu. TM-D108 saklar
 * mati → semua hari ke tahun hari pertama (TM-D9). TM-D50: hutang baru tidak dibolehkan (cek
 * `chargeShortfall` di leave.service); cuti bersama & koreksi HR boleh minus.
 */
export function allocateCharges(
  dates: string[],
  balances: Map<number, number>,
  today: string,
  carry = LEAVE_CARRY_UNTIL_MARCH,
): { byYear: Map<number, number>; perDate: { date: string; year: number }[] } {
  const remaining = new Map(balances);
  const byYear = new Map<number, number>();
  const perDate: { date: string; year: number }[] = [];
  const firstYear = chargeYearOf(dates);
  for (const date of [...dates].sort()) {
    const year = Number(date.slice(0, 4));
    const carryOpen =
      carryWindow(date, carry) &&
      (remaining.get(year - 1) ?? 0) > 0 &&
      !isLeaveYearExpired(year - 1, today, carry);
    const charged = !carry ? (firstYear as number) : carryOpen ? year - 1 : year;
    remaining.set(charged, (remaining.get(charged) ?? 0) - 1);
    byYear.set(charged, (byYear.get(charged) ?? 0) + 1);
    perDate.push({ date, year: charged });
  }
  return { byYear, perDate };
}

/** TM-D50: hari yang tidak tertutup saldo, dijumlah per tahun beban. */
export const chargeShortfall = (byYear: Map<number, number>, balances: Map<number, number>) =>
  [...byYear].reduce((t, [year, days]) => t + annualShortfall(days, balances.get(year) ?? 0), 0);

/**
 * Saldo "nyata" untuk pelunasan hutang & hak keluar: tahanan pengajuan yang masih menunggu (HOLD tanpa
 * RELEASE) tidak dihitung sebagai pemakaian — HOLD/RELEASE pengajuan yang sudah final saling meniadakan.
 */
export const realBalance = (rows: { kind: LeaveLedgerKind; days: number }[]) =>
  rows.filter((r) => r.kind !== "HOLD" && r.kind !== "RELEASE").reduce((t, r) => t + r.days, 0);

/** Pelunasan hutang akhir Januari (§7.2): ambil dari jatah baru sebanyak yang tersedia. */
export function settlementDays(previousBalance: number, newYearBalance: number): number {
  if (previousBalance >= 0) return 0;
  return Math.min(-previousBalance, Math.max(0, newYearBalance));
}

export interface BalanceSummary {
  year: number;
  granted: number;
  adjusted: number;
  used: number;
  held: number;
  collective: number;
  expired: number;
  settled: number;
  balance: number;
}

/** Ringkasan saldo satu tahun jatah dari baris buku besar. */
export function summarize(
  year: number,
  rows: { kind: LeaveLedgerKind; days: number }[],
): BalanceSummary {
  const sum = (...kinds: LeaveLedgerKind[]) =>
    rows.filter((r) => kinds.includes(r.kind)).reduce((total, r) => total + r.days, 0);
  return {
    year,
    granted: sum("GRANT"),
    adjusted: sum("ADJUST"),
    used: -sum("USE"),
    held: -sum("HOLD", "RELEASE"),
    collective: -sum("COLLECTIVE"),
    expired: -sum("EXPIRE"),
    settled: sum("SETTLE"),
    balance: rows.reduce((total, r) => total + r.days, 0),
  };
}

/** Tanggal ISO dalam rentang inklusif. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
