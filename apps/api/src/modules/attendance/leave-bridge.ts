import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { pendingRequestsForSubjects } from "../approval/index.ts";
import { toDate, toIso } from "./calendar.service.ts";
import { isDateClosed } from "./period.service.ts";

// Jembatan baca/tulis untuk modul leave (D-072 §7.3–§7.4): roster kerja/OFF, bentrok absen, dan
// penandaan hari absen berstatus LEAVE saat cuti/izin/sakit disetujui. Diekspor lewat index.ts.

type Tx = Prisma.TransactionClient;

/** Tanda roster per tanggal: WORK (ada shift) / OFF; tanggal tanpa baris roster tidak ada di map. */
export async function rosterMarks(
  employeeId: string,
  from: string,
  to: string,
): Promise<Map<string, "WORK" | "OFF">> {
  const rows = await getPrisma().rosterDay.findMany({
    where: { employeeId, workDate: { gte: toDate(from), lte: toDate(to) } },
    select: { workDate: true, shiftId: true },
  });
  return new Map(rows.map((r) => [toIso(r.workDate), r.shiftId ? "WORK" : "OFF"]));
}

/** Tanggal yang sudah punya absen (masuk/pulang) — tidak boleh diajukan cuti. */
export async function datesWithPunches(employeeId: string, dates: string[]): Promise<string[]> {
  if (dates.length === 0) return [];
  const rows = await getPrisma().attendanceDay.findMany({
    where: {
      employeeId,
      workDate: { in: dates.map(toDate) },
      punches: { some: {} },
    },
    select: { workDate: true },
  });
  return rows.map((r) => toIso(r.workDate)).sort();
}

/**
 * Tandai hari absen LEAVE (dibuat bila belum ada; hari yang sudah berisi absen tidak diubah). TM-D9: hari
 * Alpha (tidak absen) yang cutinya disetujui belakangan menjadi LEAVE; bila periode absensinya sudah
 * ditutup, hari diberi label LEAVE_AFTER_CLOSE (rekap periode itu berubah).
 */
export async function markLeaveDays(
  tx: Tx,
  input: {
    employeeId: string;
    companyId: string;
    managerEmployeeId: string | null;
    dates: string[];
    /** TM-D55: label tambahan (mis. LEAVE_ANNUAL_CUT / LEAVE_UNPAID untuk lapor cepat ditolak). */
    labels?: string[];
  },
): Promise<number> {
  const extra = input.labels ?? [];
  let marked = 0;
  for (const date of input.dates) {
    const workDate = toDate(date);
    const existing = await tx.attendanceDay.findUnique({
      where: { employeeId_workDate: { employeeId: input.employeeId, workDate } },
      include: { punches: { select: { id: true } } },
    });
    // Hari yang sudah berisi absen atau sudah disetujui lewat koreksi (tanpa punch) tidak ditimpa.
    if (existing && (existing.punches.length > 0 || existing.status === "APPROVED")) continue;
    const afterClose = await isDateClosed(input.companyId, date);
    if (existing) {
      await tx.attendanceDay.update({
        where: { id: existing.id },
        data: {
          status: "LEAVE",
          ...(afterClose || extra.length > 0
            ? {
                labels: [
                  ...new Set([
                    ...existing.labels,
                    ...extra,
                    ...(afterClose ? ["LEAVE_AFTER_CLOSE"] : []),
                  ]),
                ],
              }
            : {}),
        },
      });
    } else {
      await tx.attendanceDay.create({
        data: {
          employeeId: input.employeeId,
          companyId: input.companyId,
          managerEmployeeId: input.managerEmployeeId,
          workDate,
          status: "LEAVE",
          labels: [...extra, ...(afterClose ? ["LEAVE_AFTER_CLOSE"] : [])],
        },
      });
    }
    marked++;
  }
  return marked;
}

/**
 * Karyawan dijadwalkan kerja di roster pada `date` tetapi tanpa absen sama sekali — termasuk hari yang
 * sudah ditandai Alpha karena tidak absen (TM-D3), supaya cuti bersama tetap memotong cuti (D-072).
 */
export async function rosteredWithoutAttendance(date: string): Promise<string[]> {
  const workDate = toDate(date);
  const [rostered, present] = await Promise.all([
    getPrisma().rosterDay.findMany({
      where: { workDate, shiftId: { not: null } },
      select: { employeeId: true },
    }),
    getPrisma().attendanceDay.findMany({
      where: {
        workDate,
        NOT: { status: "ALPHA", labels: { has: "NO_ATTENDANCE" }, punches: { none: {} } },
      },
      select: { employeeId: true },
    }),
  ]);
  const seen = new Set(present.map((p) => p.employeeId));
  return rostered.map((r) => r.employeeId).filter((id) => !seen.has(id));
}

/**
 * TM-D43/D55: ganti label konsekuensi pada hari LEAVE (tanpa absen) milik karyawan — mis. "Potong cuti" →
 * "Tanpa upah" saat HR mengubah konsekuensi. Mengembalikan jumlah hari yang diubah.
 */
export async function relabelLeaveDays(
  tx: Tx,
  input: { employeeId: string; dates: string[]; add: string[]; remove: string[] },
): Promise<number> {
  const rows = await tx.attendanceDay.findMany({
    where: {
      employeeId: input.employeeId,
      workDate: { in: input.dates.map(toDate) },
      status: "LEAVE",
      punches: { none: {} },
    },
    select: { id: true, labels: true },
  });
  for (const row of rows) {
    const labels = [
      ...new Set([...row.labels.filter((l) => !input.remove.includes(l)), ...input.add]),
    ];
    await tx.attendanceDay.update({ where: { id: row.id }, data: { labels } });
  }
  return rows.length;
}

/**
 * TM-D98: pengajuan menggantikan potongan cron cuti bersama → label LEAVE_NO_REQUEST dicabut dari hari LEAVE
 * tanpa absen. Hari yang tidak punya label berarti lain dihapus: approval yang menandai ulang, dan bila
 * pengajuan ditolak/dibatalkan cron dapat membebankan lagi (`rosteredWithoutAttendance`).
 */
export async function releaseNoRequestLeaveDays(
  tx: Tx,
  employeeId: string,
  dates: string[],
): Promise<number> {
  const rows = await tx.attendanceDay.findMany({
    where: {
      employeeId,
      workDate: { in: dates.map(toDate) },
      status: "LEAVE",
      punches: { none: {} },
      labels: { has: "LEAVE_NO_REQUEST" },
    },
    select: { id: true, labels: true },
  });
  const disposable = new Set(["LEAVE_NO_REQUEST", "NO_ATTENDANCE", "LEAVE_AFTER_CLOSE"]);
  for (const row of rows) {
    if (row.labels.every((l) => disposable.has(l))) {
      await tx.attendanceDay.deleteMany({ where: { id: row.id, punches: { none: {} } } });
    } else {
      const labels = row.labels.filter((l) => l !== "LEAVE_NO_REQUEST");
      await tx.attendanceDay.update({ where: { id: row.id }, data: { labels } });
    }
  }
  return rows.length;
}

/** Hari Alpha harian TM-D3 yang boleh ditarik saat lapor cepat (Q10 Paket A; pengecualian TM-D3). */
const isWithdrawableAlpha = (day: { status: string; labels: string[]; punches: unknown[] }) =>
  day.status === "ALPHA" && day.labels.includes("NO_ATTENDANCE") && day.punches.length === 0;

/**
 * TM-D38: tanggal yang TIDAK bisa dilaporkan "Saya tidak masuk": sudah ada absen, hari berstatus selain
 * Alpha harian tanpa absen (mis. disetujui, cuti, Alpha hasil Tutup Periode), atau Alpha yang sudah punya
 * surat pernyataan / koreksi aktif / approval hari yang menunggu.
 */
export async function unreportableDates(employeeId: string, dates: string[]): Promise<string[]> {
  if (dates.length === 0) return [];
  const workDates = dates.map(toDate);
  const [days, corrections] = await Promise.all([
    getPrisma().attendanceDay.findMany({
      where: { employeeId, workDate: { in: workDates } },
      include: { punches: { select: { id: true } } },
    }),
    getPrisma().attendanceCorrection.findMany({
      where: { employeeId, workDate: { in: workDates }, status: { in: ["PENDING", "APPROVED"] } },
      select: { workDate: true },
    }),
  ]);
  const ids = days.map((d) => d.id);
  const [statements, approvals] = await Promise.all([
    getPrisma().attendanceStatement.findMany({
      where: { dayId: { in: ids } },
      select: { dayId: true },
    }),
    pendingRequestsForSubjects("ATTENDANCE_DAY", ids),
  ]);
  const busy = new Set([...statements.map((s) => s.dayId), ...approvals.map((a) => a.subjectId)]);
  const blocked = new Set(corrections.map((c) => toIso(c.workDate)));
  for (const day of days) {
    if (!isWithdrawableAlpha(day) || busy.has(day.id)) blocked.add(toIso(day.workDate));
  }
  return [...blocked].sort();
}

export interface WithdrawnAlpha {
  id: string;
  workDate: string;
  status: string;
  labels: string[];
  alphaVerification: string | null;
  alphaVerifiedAt: string | null;
}

/**
 * TM-D38 (Q10 Paket A): Alpha harian tanpa absen pada tanggal laporan ditarik (dihapus) agar hari itu
 * "Menunggu alasan", bukan Alpha. Snapshot dikembalikan untuk audit pemanggil. Hari yang berubah sejak
 * diperiksa (ada absen/status lain) tidak disentuh dan dikembalikan sebagai `blocked`.
 */
export async function withdrawNoAttendanceAlpha(
  tx: Tx,
  employeeId: string,
  dates: string[],
): Promise<{ withdrawn: WithdrawnAlpha[]; blocked: string[] }> {
  const days = await tx.attendanceDay.findMany({
    where: { employeeId, workDate: { in: dates.map(toDate) } },
    include: { punches: { select: { id: true } } },
  });
  const withdrawn: WithdrawnAlpha[] = [];
  const blocked: string[] = [];
  for (const day of days) {
    if (!isWithdrawableAlpha(day)) {
      blocked.push(toIso(day.workDate));
      continue;
    }
    const { count } = await tx.attendanceDay.deleteMany({
      where: { id: day.id, status: "ALPHA", punches: { none: {} } },
    });
    if (count !== 1) {
      blocked.push(toIso(day.workDate));
      continue;
    }
    withdrawn.push({
      id: day.id,
      workDate: toIso(day.workDate),
      status: day.status,
      labels: day.labels,
      alphaVerification: day.alphaVerification,
      alphaVerifiedAt: day.alphaVerifiedAt?.toISOString() ?? null,
    });
  }
  return { withdrawn, blocked };
}
