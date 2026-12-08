import { leaveExpireFrom } from "@hris/shared";
import { BusinessRuleError, ForbiddenError } from "../../core/errors.ts";
import { getEnv } from "../../env.ts";
import { holidaysBetween, type RequestContext, settingsToday } from "../attendance/index.ts";
import * as policy from "./leave.policy.ts";
import {
  audit,
  chargeCollectiveLeave,
  ensureYear,
  expireCarry,
  grantAnnual,
  settleDebts,
  toDate,
  toIso,
} from "./leave.service.ts";
import { purgeExpiredLeaveDrafts } from "./leave-draft.service.ts";
import { syncExitSettlements } from "./leave-exit.service.ts";
import { type QuickReportDailyResult, runQuickReportDaily } from "./leave-report.service.ts";

// Cron harian `leave-daily` & pekerjaan cuti manual (SA). File terpisah agar layanan lapor cepat
// (leave-report.service) dapat memakai leave.service tanpa siklus import.

/**
 * Cron harian `leave-daily` (Vercel Hobby: satu kali sehari). Setiap langkah idempoten dan mengejar
 * ketertinggalan bila cron sempat tidak jalan: cuti bersama 62 hari terakhir (lebih dulu, supaya cuti
 * bersama dibebankan sebelum sisa hangus), jatah (setiap hari, TM-D89/D103), hangus sisa tahun lalu
 * (D-072/TM-D104: ≥ 1 Apr), pelunasan hutang (≥ 31 Jan; TM-D105 menunggu saldo tahun baru), hak cuti karyawan keluar,
 * lapor cepat (TM-D41: pengingat hari ke-5, keputusan otomatis hari ke-7).
 */
export interface LeaveDailyResult {
  collective: { charged: number };
  /** TM-D41: lapor cepat — pengingat hari ke-5 & keputusan otomatis hari ke-7. */
  reports: QuickReportDailyResult;
  grant?: { granted: number };
  expire?: { expired: number };
  settle?: { settled: number; remainingDebt: number; waiting: number };
  exits: { created: number; cancelled: number };
  /** TM-D82: draf pengajuan kedaluwarsa yang dihapus (+ file lampirannya). */
  drafts: { purged: number };
}

export async function runLeaveDaily(
  now = new Date(),
  grantEnabled = getEnv().LEAVE_DAILY_GRANT_ENABLED,
): Promise<LeaveDailyResult> {
  const today = await settingsToday(now);
  const year = Number(today.slice(0, 4));
  const monthDay = today.slice(5);
  const master = await ensureYear(year);
  const result: Partial<LeaveDailyResult> = {};
  let charged = 0;
  // Cuti bersama 62 hari terakhir (idempoten): menangkap juga hari yang tadinya tertutup pengajuan cuti
  // yang lama menunggu lalu ditolak/dibatalkan.
  const from = toDate(today);
  from.setUTCDate(from.getUTCDate() - 62);
  const yesterday = toDate(today);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  for (const holiday of (await holidaysBetween(toIso(from), toIso(yesterday))).values()) {
    if (holiday.kind === "COLLECTIVE_LEAVE") {
      charged += (await chargeCollectiveLeave(holiday.date)).charged;
    }
  }
  result.collective = { charged };
  // TM-D89: setiap hari (idempoten), karyawan baru setelah 1 Januari tetap mendapat jatah.
  // TM-D102: hanya bila LEAVE_DAILY_GRANT_ENABLED=true (bawaan mati sampai saldo awal diimpor).
  // TM-D103: jatah baru diberikan saat tanggal masuk ≤ hari ini (zona pengaturan TM).
  if (grantEnabled) result.grant = await grantAnnual(year, today);
  // D-072/TM-D104: sisa tahun lalu berlaku s.d. 31 Maret → hangus mulai 1 April (TM-D108: saklar mati → 1 Jan).
  if (monthDay >= leaveExpireFrom() && !master.expiredAt) result.expire = await expireCarry(year);
  if (monthDay >= "01-31" && !master.settledAt) result.settle = await settleDebts(year);
  result.exits = await syncExitSettlements();
  result.reports = await runQuickReportDaily(now);
  result.drafts = await purgeExpiredLeaveDrafts({ now });
  return result as LeaveDailyResult;
}

export async function runLeaveJob(
  ctx: RequestContext,
  job: "grant" | "settle" | "expire" | "collective" | "daily",
  value: string,
) {
  if (!policy.canRunLeaveJobs(ctx.actor)) throw new ForbiddenError();
  if (job === "grant" && !getEnv().LEAVE_DAILY_GRANT_ENABLED) {
    throw new BusinessRuleError(
      "Jatah cuti otomatis dimatikan di server (LEAVE_DAILY_GRANT_ENABLED). Nyalakan dulu sebelum menjalankan grant.",
    );
  }
  const result =
    job === "grant"
      ? await grantAnnual(Number(value))
      : job === "settle"
        ? await settleDebts(Number(value))
        : job === "expire"
          ? await expireCarry(Number(value))
          : job === "collective"
            ? await chargeCollectiveLeave(value)
            : await runLeaveDaily();
  await audit(ctx, `leave.job.${job}`, null, null, { value, result });
  return result;
}
