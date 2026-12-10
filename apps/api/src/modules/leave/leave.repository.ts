import { LEAVE_COLLECTIVE_TYPE_CODE } from "@hris/shared";
import { type Actor, hiddenFilter } from "../../core/access/index.ts";
import { getPrisma } from "../../core/db.ts";
import type { LeaveLedgerKind, Prisma } from "../../generated/prisma/client.ts";

// Query skema leave (D-072). Tidak menyentuh tabel modul lain.
export type LeaveTx = Prisma.TransactionClient;
const db = (tx?: LeaveTx) => tx ?? getPrisma();

// ── Jenis & Master Cuti ────────────────────────────────────────────────────────
export const listTypes = () =>
  getPrisma().leaveType.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
export const findType = (id: string, tx?: LeaveTx) =>
  db(tx).leaveType.findUnique({ where: { id } });
/** TM-D42: jenis cuti tahunan bawaan (kode CUTI_TAHUNAN; bila tidak ada, jenis ANNUAL aktif pertama). */
/** TM-D94: jenis Cuti bersama (kode tetap, dibuat `ensureDefaultTypes`). */
export async function collectiveType() {
  return db().leaveType.findUnique({ where: { code: LEAVE_COLLECTIVE_TYPE_CODE } });
}

export async function defaultAnnualType(tx?: LeaveTx) {
  return (
    (await db(tx).leaveType.findUnique({ where: { code: "CUTI_TAHUNAN" } })) ??
    db(tx).leaveType.findFirst({
      where: { category: "ANNUAL", isActive: true },
      orderBy: { sortOrder: "asc" },
    })
  );
}
export const createTypes = (data: Prisma.LeaveTypeCreateManyInput[]) =>
  getPrisma().leaveType.createMany({ data, skipDuplicates: true });
export const createType = (data: Prisma.LeaveTypeCreateInput) =>
  getPrisma().leaveType.create({ data });
export const updateType = (id: string, data: Prisma.LeaveTypeUpdateInput) =>
  getPrisma().leaveType.update({ where: { id }, data });

export const listYears = () => getPrisma().leaveYear.findMany({ orderBy: { year: "desc" } });
export const findYear = (year: number, tx?: LeaveTx) =>
  db(tx).leaveYear.findUnique({ where: { year } });
export const upsertYear = (year: number, data: { quota: number; isActive: boolean }) =>
  getPrisma().leaveYear.upsert({ where: { year }, create: { year, ...data }, update: data });
export const markYear = (
  year: number,
  data: { grantedAt?: Date; settledAt?: Date; expiredAt?: Date },
) => getPrisma().leaveYear.update({ where: { year }, data });

// ── Buku besar ─────────────────────────────────────────────────────────────────
export const ledgerOf = (employeeId: string, years: number[]) =>
  getPrisma().leaveLedger.findMany({
    where: { employeeId, year: { in: years } },
    orderBy: { createdAt: "desc" },
  });

/** Saldo per (karyawan, tahun) = jumlah `days`. */
export async function balances(
  employeeIds: string[],
  years: number[],
  tx?: LeaveTx,
): Promise<Map<string, number>> {
  if (employeeIds.length === 0) return new Map();
  const rows = await db(tx).leaveLedger.groupBy({
    by: ["employeeId", "year"],
    where: { employeeId: { in: employeeIds }, year: { in: years } },
    _sum: { days: true },
  });
  return new Map(rows.map((r) => [`${r.employeeId}|${r.year}`, r._sum.days ?? 0]));
}

/** Jumlah per (karyawan, jenis) pada satu tahun — untuk tabel saldo per PT. */
export const sumsByKind = (employeeIds: string[], year: number) =>
  getPrisma().leaveLedger.groupBy({
    by: ["employeeId", "kind"],
    where: { employeeId: { in: employeeIds }, year },
    _sum: { days: true },
  });

/**
 * Karyawan yang punya baris buku besar pada tahun (untuk pelunasan/hangus). `excludeHolds` = saldo nyata
 * (TM-D9): HOLD/RELEASE diabaikan sehingga tahanan pengajuan yang masih menunggu tidak dihitung hutang.
 */
export const employeesWithLedger = (year: number, options: { excludeHolds?: boolean } = {}) =>
  getPrisma().leaveLedger.groupBy({
    by: ["employeeId", "companyId"],
    where: {
      year,
      ...(options.excludeHolds
        ? { kind: { notIn: ["HOLD", "RELEASE"] satisfies LeaveLedgerKind[] } }
        : {}),
    },
    _sum: { days: true },
  });

/** Saldo NYATA satu karyawan pada tahun (tanpa HOLD/RELEASE), dibaca di transaksi yang sudah mengunci. */
export const realBalance = (tx: LeaveTx, employeeId: string, year: number) =>
  tx.leaveLedger
    .aggregate({
      where: {
        employeeId,
        year,
        kind: { notIn: ["HOLD", "RELEASE"] satisfies LeaveLedgerKind[] },
      },
      _sum: { days: true },
    })
    .then((r) => r._sum.days ?? 0);

export const hasEntry = (where: Prisma.LeaveLedgerWhereInput, tx?: LeaveTx) =>
  db(tx)
    .leaveLedger.count({ where })
    .then((n) => n > 0);

const employeesWith = (year: number, where: Prisma.LeaveLedgerWhereInput, tx?: LeaveTx) =>
  db(tx)
    .leaveLedger.findMany({
      where: { year, ...where },
      select: { employeeId: true },
      distinct: ["employeeId"],
    })
    .then((rows) => new Set(rows.map((r) => r.employeeId)));

const importWhere = (importNotePrefix: string): Prisma.LeaveLedgerWhereInput => ({
  kind: "ADJUST",
  note: { startsWith: importNotePrefix },
});

/** TM-D88/D89/D105: karyawan yang sudah punya GRANT atau ADJUST hasil import saldo pada tahun itu. */
export const employeesWithGrantOrImport = (year: number, importNotePrefix: string, tx?: LeaveTx) =>
  employeesWith(year, { OR: [{ kind: "GRANT" }, importWhere(importNotePrefix)] }, tx);

/** TM-D105: karyawan yang saldo tahun itu hasil import HR (dianggap sudah net hutang tahun lalu). */
export const employeesWithImport = (year: number, importNotePrefix: string, tx?: LeaveTx) =>
  employeesWith(year, importWhere(importNotePrefix), tx);

export const addEntries = (tx: LeaveTx, data: Prisma.LeaveLedgerCreateManyInput[]) =>
  data.length ? tx.leaveLedger.createMany({ data }) : Promise.resolve({ count: 0 });

/**
 * Tahanan per tahun milik satu pengajuan (HOLD + RELEASE ≠ 0 = masih ditahan). `kinds` = ["USE"] → hari
 * terpakai per tahun (pembalik konsekuensi lapor cepat, TM-D104: bisa dua tahun).
 */
export async function heldByYear(
  tx: LeaveTx,
  requestId: string,
  kinds: LeaveLedgerKind[] = ["HOLD", "RELEASE"],
): Promise<Map<number, number>> {
  const rows = await tx.leaveLedger.groupBy({
    by: ["year"],
    where: { requestId, kind: { in: kinds } },
    _sum: { days: true },
  });
  return new Map(rows.map((r) => [r.year, -(r._sum.days ?? 0)]));
}

/** TM-D50: hari terpakai (−Σ USE) per pengajuan — konsekuensi "Potong cuti" lapor cepat yang ditolak. */
export async function usedDaysByRequest(
  requestIds: string[],
  tx?: LeaveTx,
): Promise<Map<string, number>> {
  if (requestIds.length === 0) return new Map();
  const rows = await db(tx).leaveLedger.groupBy({
    by: ["requestId"],
    where: { requestId: { in: requestIds }, kind: "USE" satisfies LeaveLedgerKind },
    _sum: { days: true },
  });
  return new Map(
    rows
      .filter((r): r is typeof r & { requestId: string } => r.requestId !== null)
      .map((r) => [r.requestId, -(r._sum.days ?? 0)]),
  );
}

/** Hari yang pernah ditahan dari saldo cuti tahunan per pengajuan (HOLD; tetap tercatat setelah selesai). */
export async function chargedDaysByRequest(requestIds: string[]): Promise<Map<string, number>> {
  if (requestIds.length === 0) return new Map();
  const rows = await getPrisma().leaveLedger.groupBy({
    by: ["requestId"],
    where: { requestId: { in: requestIds }, kind: "HOLD" satisfies LeaveLedgerKind },
    _sum: { days: true },
  });
  return new Map(
    rows
      .filter((r): r is typeof r & { requestId: string } => r.requestId !== null)
      .map((r) => [r.requestId, -(r._sum.days ?? 0)]),
  );
}

// ── Pengajuan ──────────────────────────────────────────────────────────────────
/** TM-D69: ringkasan foto lokasi untuk status (tanpa koordinat/path). */
const photoBrief = { select: { id: true, capturedAt: true } } as const;
const withType = {
  type: true,
  // TM-D38: laporan cepat asal pengajuan (null = pengajuan biasa).
  report: { select: { id: true, reportedAt: true } },
  locationPhoto: photoBrief,
} satisfies Prisma.LeaveRequestInclude;
export type RequestRow = Prisma.LeaveRequestGetPayload<{ include: typeof withType }>;

export const findRequest = (id: string, tx?: LeaveTx) =>
  db(tx).leaveRequest.findUnique({ where: { id }, include: withType });
/** MOB-D22: pengajuan dengan kunci idempotensi dari klien (retry setelah respons hilang). */
export const findRequestByIdempotencyKey = (key: string) =>
  getPrisma().leaveRequest.findUnique({ where: { idempotencyKey: key }, include: withType });
export const requestsByIds = (ids: string[]) =>
  getPrisma().leaveRequest.findMany({
    where: { id: { in: ids } },
    include: withType,
    orderBy: { startDate: "desc" },
  });
export const listRequests = (where: Prisma.LeaveRequestWhereInput, take = 300) =>
  getPrisma().leaveRequest.findMany({
    where,
    include: withType,
    orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    take,
  });
export const createRequest = (tx: LeaveTx, data: Prisma.LeaveRequestUncheckedCreateInput) =>
  tx.leaveRequest.create({ data, include: withType });
export const updateRequest = (tx: LeaveTx, id: string, data: Prisma.LeaveRequestUpdateInput) =>
  tx.leaveRequest.update({ where: { id }, data, include: withType });

/** Pengajuan aktif (menunggu/disetujui) yang beririsan dengan rentang. */
export const overlapping = (employeeId: string, from: Date, to: Date, tx?: LeaveTx) =>
  db(tx).leaveRequest.findMany({
    where: {
      employeeId,
      status: { in: ["PENDING", "APPROVED"] },
      startDate: { lte: to },
      endDate: { gte: from },
    },
    select: { id: true, startDate: true, endDate: true },
  });

/** TM-D9: pengajuan ulang yang masih berlaku (menunggu/disetujui) per pengajuan asal. */
export async function activeResubmissions(
  originalIds: string[],
  tx?: LeaveTx,
): Promise<Map<string, number>> {
  if (originalIds.length === 0) return new Map();
  const rows = await db(tx).leaveRequest.groupBy({
    by: ["resubmittedFromId"],
    where: { resubmittedFromId: { in: originalIds }, status: { in: ["PENDING", "APPROVED"] } },
    _count: { _all: true },
  });
  return new Map(
    rows
      .filter((r): r is typeof r & { resubmittedFromId: string } => r.resubmittedFromId !== null)
      .map((r) => [r.resubmittedFromId, r._count._all]),
  );
}

/**
 * TM-D9 hak keluar: hari yang sudah dibebankan ke saldo `years` tetapi jatuh SETELAH tanggal keluar
 * (cuti/izin disetujui — bagian yang memotong cuti — dan cuti bersama), untuk dikembalikan ke sisa.
 * TM-D104: `years` bisa mencakup tahun lalu (sisa yang masih berlaku s.d. 31 Maret).
 */
export async function chargesAfter(employeeId: string, years: number[], exitDate: Date) {
  const [approved, collective] = await Promise.all([
    getPrisma().leaveRequest.findMany({
      where: { employeeId, status: "APPROVED", endDate: { gt: exitDate } },
      select: { id: true, workDates: true },
    }),
    getPrisma().leaveLedger.aggregate({
      where: { employeeId, year: { in: years }, kind: "COLLECTIVE", workDate: { gt: exitDate } },
      _sum: { days: true },
    }),
  ]);
  const charged = await getPrisma().leaveLedger.groupBy({
    by: ["requestId"],
    where: { requestId: { in: approved.map((r) => r.id) }, year: { in: years }, kind: "USE" },
    _sum: { days: true },
  });
  const usedBy = new Map(charged.map((c) => [c.requestId, -(c._sum.days ?? 0)]));
  let refund = -(collective._sum.days ?? 0);
  for (const r of approved) {
    const after = r.workDates.filter((d) => d > exitDate).length;
    // Izin: hanya hari terakhir yang memotong cuti → kembalikan sebatas yang dibebankan.
    refund += Math.min(usedBy.get(r.id) ?? 0, after);
  }
  return refund;
}

/** Hari sisa yang dihanguskan (EXPIRE umum, bersih dari pengembalian) untuk satu tahun jatah. */
export async function expiredDays(tx: LeaveTx, employeeId: string, year: number) {
  const sum = await tx.leaveLedger.aggregate({
    where: { employeeId, year, kind: "EXPIRE", requestId: null },
    _sum: { days: true },
  });
  return -(sum._sum.days ?? 0);
}

/** Kunci per (karyawan, tahun jatah) di dalam transaksi — hangus vs pelepasan tahanan tidak bertabrakan. */
export const lockEmployeeYear = (tx: LeaveTx, employeeId: string, year: number) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave:${employeeId}:${year}`}))`;

/** TM-D100: grant per tahun berurutan (dua grant serentak tidak sama-sama mencatat GRANT). */
export const lockGrantYear = (tx: LeaveTx, year: number) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave-grant:${year}`}))`;

/**
 * TM-D98: jumlah bersih potongan cron cuti bersama (COLLECTIVE) & pasangan EXPIRE-nya (TM-D9) per
 * (tanggal, tahun, PT) pada rentang — entri tanpa pengajuan yang punya `workDate`.
 */
export const collectiveCharges = (tx: LeaveTx, employeeId: string, from: Date, to: Date) =>
  tx.leaveLedger.groupBy({
    by: ["workDate", "year", "companyId", "kind"],
    where: {
      employeeId,
      requestId: null,
      kind: { in: ["COLLECTIVE", "EXPIRE"] satisfies LeaveLedgerKind[] },
      workDate: { gte: from, lte: to },
    },
    _sum: { days: true },
  });

/** Kunci baris pengajuan asal (pengajuan ulang serentak dari penolakan yang sama diproses berurutan). */
export const lockRequest = (tx: LeaveTx, id: string) =>
  tx.$executeRaw`SELECT id FROM leave.leave_requests WHERE id = ${id}::uuid FOR UPDATE`;

// ── Lapor cepat "Saya tidak masuk" (TM-D38–D45) ───────────────────────────────
const withReportType = {
  type: true,
  locationPhoto: photoBrief,
} satisfies Prisma.LeaveReportInclude;
export type ReportRow = Prisma.LeaveReportGetPayload<{ include: typeof withReportType }>;

/** Laporan yang masih "terbuka": menunggu alasan, atau sudah dilengkapi dan pengajuannya menunggu. */
export const openReportWhere = {
  OR: [{ status: "AWAITING_REASON" }, { status: "COMPLETED", request: { status: "PENDING" } }],
} satisfies Prisma.LeaveReportWhereInput;

export const findReport = (id: string, tx?: LeaveTx) =>
  db(tx).leaveReport.findUnique({ where: { id }, include: withReportType });
export const findReportByIdempotencyKey = (key: string) =>
  getPrisma().leaveReport.findUnique({ where: { idempotencyKey: key }, include: withReportType });
export const listReports = (where: Prisma.LeaveReportWhereInput, take = 300, tx?: LeaveTx) =>
  db(tx).leaveReport.findMany({
    where,
    include: withReportType,
    orderBy: [{ reportedAt: "desc" }],
    take,
  });
export const createReport = (tx: LeaveTx, data: Prisma.LeaveReportUncheckedCreateInput) =>
  tx.leaveReport.create({ data, include: withReportType });
export const updateReport = (
  tx: LeaveTx,
  id: string,
  data: Prisma.LeaveReportUncheckedUpdateInput,
) => tx.leaveReport.update({ where: { id }, data, include: withReportType });
/** Klaim atomik: hanya berubah bila status masih `from` (dua proses bersamaan → satu yang menang). */
export const claimReport = (
  tx: LeaveTx,
  id: string,
  from: "AWAITING_REASON" | "COMPLETED",
  data: Prisma.LeaveReportUncheckedUpdateManyInput,
) => tx.leaveReport.updateMany({ where: { id, status: from }, data });
/** Pengingat hari ke-5 hanya sekali (idempoten). */
export const claimReminder = (id: string, now: Date) =>
  getPrisma().leaveReport.updateMany({
    where: { id, reminderSentAt: null },
    data: { reminderSentAt: now },
  });

/** TM-D40: laporan karyawan (status apa pun, termasuk dibatalkan) dengan tanggal mulai di rentang. */
export const countReportsStarting = (employeeId: string, from: Date, to: Date, tx?: LeaveTx) =>
  db(tx).leaveReport.count({ where: { employeeId, startDate: { gte: from, lte: to } } });

/** Laporan terbuka yang beririsan dengan rentang (selain `excludeId`). */
export const overlappingReports = (
  employeeId: string,
  from: Date,
  to: Date,
  excludeId?: string,
  tx?: LeaveTx,
) =>
  db(tx).leaveReport.findMany({
    where: {
      employeeId,
      startDate: { lte: to },
      endDate: { gte: from },
      ...openReportWhere,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });

/** Laporan terbuka (opsional per karyawan/PT) yang beririsan dengan rentang + hari pengajuannya. */
export const openReports = (filter: {
  employeeIds?: string[];
  companyId?: string;
  from?: Date;
  to?: Date;
}) =>
  getPrisma().leaveReport.findMany({
    where: {
      ...openReportWhere,
      ...(filter.employeeIds ? { employeeId: { in: filter.employeeIds } } : {}),
      ...(filter.companyId ? { companyId: filter.companyId } : {}),
      ...(filter.to ? { startDate: { lte: filter.to } } : {}),
      ...(filter.from ? { endDate: { gte: filter.from } } : {}),
    },
    include: {
      type: true,
      request: { select: { id: true, workDates: true, status: true, type: true } },
    },
    orderBy: { reportedAt: "asc" },
  });

/** Serialisasi pembuatan laporan per karyawan (kuota & tumpang tindih dibaca ulang di transaksi). */
export const lockEmployeeReports = (tx: LeaveTx, employeeId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave-report:${employeeId}`}))`;

// ── Foto lokasi (TM-D66–D73) ───────────────────────────────────────────────────
export const findLocationPhotoOf = (
  parent: { leaveRequestId?: string; leaveReportId?: string },
  tx?: LeaveTx,
) => {
  const or: Prisma.LeaveLocationPhotoWhereInput[] = [];
  if (parent.leaveRequestId) or.push({ leaveRequestId: parent.leaveRequestId });
  if (parent.leaveReportId) or.push({ leaveReportId: parent.leaveReportId });
  return or.length === 0
    ? Promise.resolve(null)
    : db(tx).leaveLocationPhoto.findFirst({ where: { OR: or } });
};
export const createLocationPhoto = (
  tx: LeaveTx,
  data: Prisma.LeaveLocationPhotoUncheckedCreateInput,
) => tx.leaveLocationPhoto.create({ data });
export const updateLocationPhoto = (
  tx: LeaveTx,
  id: string,
  data: Prisma.LeaveLocationPhotoUncheckedUpdateInput,
) => tx.leaveLocationPhoto.update({ where: { id }, data });
/** TM-D101: path foto lokasi yang sudah dipakai baris foto lain (pengajuan/laporan lain). */
export const photoPathTaken = (tx: LeaveTx, storagePath: string, exceptId?: string) =>
  tx.leaveLocationPhoto
    .count({ where: { storagePath, ...(exceptId ? { id: { not: exceptId } } : {}) } })
    .then((n) => n > 0);
/** TM-D68: foto dari lapor cepat ikut ke pengajuan hasil pelengkapan / keputusan otomatis. */
export const carryReportPhoto = (tx: LeaveTx, reportId: string, requestId: string) =>
  tx.leaveLocationPhoto.updateMany({
    where: { leaveReportId: reportId, leaveRequestId: null },
    data: { leaveRequestId: requestId },
  });
/** TM-D69: pengajuan wajib foto yang masih berjalan / baru lewat (cron pengingat & notifikasi HR). */
export const locationDueRequests = (from: Date, today: Date, employeeIds?: string[]) =>
  getPrisma().leaveRequest.findMany({
    where: {
      ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
      locationPhotoRequired: true,
      status: { in: ["PENDING", "APPROVED"] },
      startDate: { lte: today },
      endDate: { gte: from },
      locationPhoto: { is: null },
    },
    include: withType,
    orderBy: { startDate: "asc" },
  });
/** Klaim atomik satu penanda pengingat/notifikasi (idempoten: hanya bila masih kosong). */
export const claimLocationNotice = (
  id: string,
  field: "locationReminderFirstSentAt" | "locationReminderLastSentAt" | "locationMissingNotifiedAt",
  now: Date,
  extra: Prisma.LeaveRequestUpdateManyMutationInput = {},
) =>
  getPrisma().leaveRequest.updateMany({
    where: { id, [field]: null },
    data: { ...extra, [field]: now },
  });
/** TM-D72: foto lokasi melewati masa simpan (retensi selfie absen). */
export const expiredLocationPhotos = (before: Date, employeeIds?: string[]) =>
  getPrisma().leaveLocationPhoto.findMany({
    where: {
      photoPurgedAt: null,
      capturedAt: { lt: before },
      ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
    },
    select: { id: true, storagePath: true },
    take: 1000,
  });
export const markLocationPhotosPurged = (ids: string[], now: Date) =>
  getPrisma().leaveLocationPhoto.updateMany({
    where: { id: { in: ids } },
    data: { photoPurgedAt: now },
  });

// ── Lonceng (TM-D44) ───────────────────────────────────────────────────────────
export const nudgesSince = (tx: LeaveTx, requestId: string, since: Date) =>
  tx.leaveRequestNudge.findMany({
    where: { requestId, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
export const createNudge = (
  tx: LeaveTx,
  data: { requestId: string; accountId: string; createdAt: Date },
) => tx.leaveRequestNudge.create({ data });

// ── Fakta dashboard (DSB-D1, baca-saja) ───────────────────────────────────────
export const ledgerRowsOf = (employeeIds: string[], year: number) =>
  getPrisma().leaveLedger.findMany({
    where: { employeeId: { in: employeeIds }, year },
    select: { employeeId: true, kind: true, days: true },
  });
export const countOnLeave = (employeeIds: string[], day: Date) =>
  getPrisma().leaveRequest.count({
    where: { employeeId: { in: employeeIds }, status: "APPROVED", workDates: { has: day } },
  });
export const countPending = (employeeIds: string[]) =>
  getPrisma().leaveRequest.count({ where: { employeeId: { in: employeeIds }, status: "PENDING" } });

// ── Hak cuti karyawan keluar (TM-D9) ──────────────────────────────────────────
export const activeExitSettlements = (companyIds?: string[]) =>
  getPrisma().leaveExitSettlement.findMany({
    where: {
      status: { not: "CANCELLED" },
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
    },
    select: { id: true, employeeId: true, exitDate: true, status: true, year: true },
  });
export const createExitSettlement = (data: Prisma.LeaveExitSettlementUncheckedCreateInput) =>
  getPrisma().leaveExitSettlement.create({ data });
/** Batalkan settlement yang masih OPEN (yang sudah diproses tidak ikut). */
export const cancelOpenExitSettlements = (ids: string[], note: string) =>
  getPrisma().leaveExitSettlement.updateMany({
    where: { id: { in: ids }, status: "OPEN" },
    data: { status: "CANCELLED", note },
  });
export const listExitSettlementRows = (companyIds?: string[], actor?: Actor) =>
  getPrisma().leaveExitSettlement.findMany({
    where: {
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
      ...(actor ? hiddenFilter(actor, "employeeId") : {}),
    },
    orderBy: [{ exitDate: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
export const findExitSettlement = (id: string) =>
  getPrisma().leaveExitSettlement.findUnique({ where: { id } });
export const updateExitSettlement = (
  id: string,
  data: Prisma.LeaveExitSettlementUncheckedUpdateInput,
) => getPrisma().leaveExitSettlement.update({ where: { id }, data });

// Timeout eksplisit: pengajuan kini menyusun rantai approval (TM-D46) & keputusan otomatis lapor cepat
// (TM-D41) di transaksi yang sama; bawaan Prisma 5 dtk terlalu ketat.
export async function withTransaction<T>(run: (tx: LeaveTx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(run, { timeout: 30_000 });
}

// ── Draf pengajuan (TM-D79, TM-D81–D84) ─────────────────────────────
/** Kunci per karyawan: batas 10 draf tidak tertembus permintaan serentak. */
export const lockEmployeeDrafts = (tx: LeaveTx, employeeId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave-draft:${employeeId}`}))`;
export const listDrafts = (employeeId: string, now: Date) =>
  getPrisma().leaveRequestDraft.findMany({
    where: { employeeId, expiresAt: { gt: now } },
    orderBy: { updatedAt: "desc" },
  });
export const findDraft = (id: string, now: Date) =>
  getPrisma().leaveRequestDraft.findFirst({ where: { id, expiresAt: { gt: now } } });
export const countDrafts = (tx: LeaveTx, employeeId: string, now: Date) =>
  tx.leaveRequestDraft.count({ where: { employeeId, expiresAt: { gt: now } } });
export const createDraft = (tx: LeaveTx, data: Prisma.LeaveRequestDraftUncheckedCreateInput) =>
  tx.leaveRequestDraft.create({ data });
/** Hanya draf yang masih ada & berlaku (dikirim/dihapus/kedaluwarsa di antara baca & tulis → count 0). */
export const updateDraft = (
  id: string,
  employeeId: string,
  now: Date,
  data: Prisma.LeaveRequestDraftUncheckedUpdateManyInput,
) =>
  getPrisma().leaveRequestDraft.updateMany({
    where: { id, employeeId, expiresAt: { gt: now } },
    data,
  });
export const deleteDraft = (id: string, employeeId: string) =>
  getPrisma().leaveRequestDraft.deleteMany({ where: { id, employeeId } });
export const expiredDrafts = (now: Date, employeeIds?: string[]) =>
  getPrisma().leaveRequestDraft.findMany({
    where: { expiresAt: { lte: now }, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
    select: { id: true, attachmentPath: true },
    take: 1000,
  });
export const deleteDrafts = (ids: string[]) =>
  getPrisma().leaveRequestDraft.deleteMany({ where: { id: { in: ids } } });
/** Path lampiran yang masih dipakai pengajuan atau draf lain (selain `exceptDraftIds`) — file jangan dihapus. */
export async function attachmentPathsInUse(paths: string[], exceptDraftIds: string[]) {
  if (paths.length === 0) return new Set<string>();
  const [requests, drafts] = await Promise.all([
    getPrisma().leaveRequest.findMany({
      where: { attachmentPath: { in: paths } },
      select: { attachmentPath: true },
    }),
    getPrisma().leaveRequestDraft.findMany({
      where: { attachmentPath: { in: paths }, id: { notIn: exceptDraftIds } },
      select: { attachmentPath: true },
    }),
  ]);
  return new Set([...requests, ...drafts].map((r) => r.attachmentPath as string));
}
