import {
  isLeaveYearExpired,
  LEAVE_NUDGE_GAP_MINUTES,
  LEAVE_NUDGES_PER_DAY,
  LEAVE_REJECT_CONSEQUENCE_LABELS,
  type LeaveRejectConsequenceInput,
  type LeaveReportCompleteInput,
  type LeaveReportInput,
  type LeaveReportStatus,
  QUICK_REPORT_AUTO_DAYS,
  QUICK_REPORT_MAX_DAYS,
  QUICK_REPORT_REMINDER_DAYS,
  QUICK_REPORT_WINDOW_DAYS,
  ROLE,
} from "@hris/shared";
import { hiddenFilter, isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors.ts";
import {
  type AfterCommit,
  afterCommitQueue,
  autoApproveRequest,
  pendingApprovers,
} from "../approval/index.ts";
import {
  dateLabel,
  datesWithPunches,
  employeeDirectory,
  type QuickReportCloseItem,
  type RequestContext,
  readTimeSettings,
  registerLeaveReportHooks,
  settingsToday,
  unreportableDates,
  withdrawNoAttendanceAlpha,
} from "../attendance/index.ts";
import { resolveApprovalChain } from "../employee/index.ts";
import * as policy from "./leave.policy.ts";
import * as repository from "./leave.repository.ts";
import {
  addDays,
  annualChargedDates,
  applyConsequence,
  assertAttachment,
  assertCollectiveDates,
  audit,
  canSeeRequest,
  consequenceAllowed,
  countedDates,
  ensureDefaultTypes,
  insertLeaveRequest,
  type LeaveRequestDto,
  notifyNewRequest,
  periodsOpen,
  relabelConsequence,
  selfEmployee,
  subjectOf,
  toDate,
  toDtos,
  toIso,
} from "./leave.service.ts";
import { chargeYearOf, datesBetween } from "./leave-engine.ts";
import {
  type LocationPhotoState,
  locationSwitchOn,
  notifyLocationMissing,
  phaseOf,
  photoRequiredError,
  preparePhoto,
  removeReplaced,
  writePhoto,
} from "./leave-location.ts";
import { notifyCompanyHr, notifyPendingApprovers, notifyPeople } from "./leave-notify.service.ts";

// Tahap G Paket A — lapor cepat "Saya tidak masuk" (TM-D38–D45, TM-D55–D56), lonceng (TM-D44),
// konsekuensi penolakan (TM-D43). Approval dibuat hanya saat laporan dilengkapi / diputus otomatis.

const AUTO_REASON = "Diputus otomatis hari ke-7 tanpa alasan (lapor cepat).";
const AUTO_NOTE = "Keputusan otomatis hari ke-7 lapor cepat (TM-D41)";

// ── Tampilan ───────────────────────────────────────────────────────────────────

export interface LeaveReportDto {
  id: string;
  employee: { id: string; fullName: string; employeeNumber: string | null };
  startDate: string;
  endDate: string;
  workDates: string[];
  days: number;
  /** TM-D42: jenis pilihan karyawan (draf / saat dilengkapi / yang berlaku saat diputus otomatis). */
  leaveType: {
    id: string;
    code: string;
    name: string;
    category: "ANNUAL" | "PERMIT" | "SICK";
  } | null;
  status: LeaveReportStatus;
  reportedAt: string;
  /** TM-D41: tanggal pengingat (hari ke-5) & keputusan otomatis (hari ke-7), zona pengaturan. */
  reminderOn: string;
  dueOn: string;
  completedAt: string | null;
  autoDecidedAt: string | null;
  cancelledAt: string | null;
  leaveRequestId: string | null;
  canComplete: boolean;
  canCancel: boolean;
  /**
   * TM-D68: foto lokasi yang diambil saat lapor cepat (dibawa ke pengajuan saat dilengkapi). Laporan tidak
   * pernah "Tidak ada": kewajiban dinilai saat dilengkapi. `applicable` = tanpa jenis draf / jenis wajib foto.
   */
  locationPhoto: LocationPhotoState;
}

/** TM-D68: laporan boleh membawa foto lokasi bila jenis drafnya belum dipilih atau memakai foto. */
export const reportTakesPhoto = (row: { type: { requiresLocationPhoto: boolean } | null }) =>
  !row.type || row.type.requiresLocationPhoto;

async function toReportDtos(
  ctx: RequestContext,
  rows: repository.ReportRow[],
): Promise<LeaveReportDto[]> {
  const people = await employeeDirectory.employeesByIds(rows.map((r) => r.employeeId));
  const out: LeaveReportDto[] = [];
  for (const row of rows) {
    const person = people.get(row.employeeId);
    const reportedOn = await settingsToday(row.reportedAt);
    const own = row.employeeId === ctx.actor.employeeId;
    const awaiting = row.status === "AWAITING_REASON";
    out.push({
      id: row.id,
      employee: {
        id: row.employeeId,
        fullName: person?.fullName ?? "—",
        employeeNumber: person?.employeeNumber ?? null,
      },
      startDate: toIso(row.startDate),
      endDate: toIso(row.endDate),
      workDates: row.workDates.map(toIso),
      days: row.days,
      leaveType: row.type
        ? {
            id: row.type.id,
            code: row.type.code,
            name: row.type.name,
            category: row.type.category,
          }
        : null,
      status: row.status,
      reportedAt: row.reportedAt.toISOString(),
      reminderOn: addDays(reportedOn, QUICK_REPORT_REMINDER_DAYS),
      dueOn: addDays(reportedOn, QUICK_REPORT_AUTO_DAYS),
      completedAt: row.completedAt?.toISOString() ?? null,
      autoDecidedAt: row.autoDecidedAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      leaveRequestId: row.leaveRequestId,
      canComplete: own && awaiting,
      canCancel: own && awaiting,
      locationPhoto: {
        applicable: reportTakesPhoto(row),
        required: false,
        status: row.locationPhoto
          ? "PRESENT"
          : awaiting && reportTakesPhoto(row)
            ? "PENDING"
            : "NOT_APPLICABLE",
        capturedAt: row.locationPhoto?.capturedAt.toISOString() ?? null,
      },
    });
  }
  return out;
}

/** TM-D45/D48: aktor (karyawan) termasuk atasan rantai pengaju saat ini. */
export async function inChainOf(requesterEmployeeId: string, actorEmployeeId: string | null) {
  if (!actorEmployeeId) return false;
  try {
    const chain = await resolveApprovalChain(requesterEmployeeId);
    return chain.some((entry) => entry.approverEmployeeId === actorEmployeeId);
  } catch {
    return false;
  }
}

async function canSeeReport(ctx: RequestContext, row: repository.ReportRow) {
  const target = { employeeId: row.employeeId, companyId: row.companyId };
  if (policy.canViewLeaveReport(ctx.actor, target, false)) return true;
  if (isHiddenEmployee(ctx.actor, row.employeeId)) return false;
  return policy.canViewLeaveReport(
    ctx.actor,
    target,
    await inChainOf(row.employeeId, ctx.actor.employeeId),
  );
}

const monthRange = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};

// ── Lapor ──────────────────────────────────────────────────────────────────────

/** MOB-D22: retry dengan kunci sama → laporan yang sudah tercatat; kunci milik orang lain → 409. */
async function replayReport(ctx: RequestContext, employeeId: string, key: string) {
  const existing = await repository.findReportByIdempotencyKey(key);
  if (!existing) return null;
  if (existing.employeeId !== employeeId) {
    throw new ConflictError("Kunci permintaan sudah dipakai. Laporkan ulang.");
  }
  return (await toReportDtos(ctx, [existing]))[0] as LeaveReportDto;
}

export async function createLeaveReport(
  ctx: RequestContext,
  input: LeaveReportInput,
  idempotencyKey?: string,
  now = new Date(),
): Promise<LeaveReportDto> {
  const employeeId = selfEmployee(ctx);
  if (idempotencyKey) {
    const replay = await replayReport(ctx, employeeId, idempotencyKey);
    if (replay) return replay;
  }
  try {
    return await submitReport(ctx, employeeId, input, idempotencyKey, now);
  } catch (error) {
    if (idempotencyKey) {
      const replay = await replayReport(ctx, employeeId, idempotencyKey);
      if (replay) return replay;
    }
    throw error;
  }
}

async function submitReport(
  ctx: RequestContext,
  employeeId: string,
  input: LeaveReportInput,
  idempotencyKey: string | undefined,
  now: Date,
): Promise<LeaveReportDto> {
  if (!policy.canReportAbsence(ctx.actor, employeeId)) throw new ForbiddenError();
  const employee = await employeeDirectory.employeeById(employeeId);
  if (!employee?.isActive) throw new ForbiddenError("Karyawan tidak aktif.");
  const { quickReportsPerMonth: quota } = await readTimeSettings();
  if (quota <= 0) throw new BusinessRuleError('Lapor cepat "Saya tidak masuk" tidak aktif.');
  const today = await settingsToday(now);
  // TM-D39 (Q5b): paling lambat 7 hari setelah hari absen pertama; rentang maks 7 hari kalender.
  if (input.startDate < addDays(today, -QUICK_REPORT_WINDOW_DAYS)) {
    throw new BusinessRuleError(
      `Lapor paling lambat ${QUICK_REPORT_WINDOW_DAYS} hari setelah hari tidak masuk pertama.`,
    );
  }
  if (input.startDate > today) {
    throw new BusinessRuleError("Hari tidak masuk pertama paling lambat hari ini.");
  }
  if (datesBetween(input.startDate, input.endDate).length > QUICK_REPORT_MAX_DAYS) {
    throw new BusinessRuleError(`Satu laporan paling banyak ${QUICK_REPORT_MAX_DAYS} hari.`);
  }
  await ensureDefaultTypes();
  let draft = input.leaveTypeId ? await repository.findType(input.leaveTypeId) : null;
  if (input.leaveTypeId && !draft?.isActive) {
    throw new BusinessRuleError("Jenis cuti/izin tidak tersedia.");
  }
  const dates = await countedDates(employeeId, input.startDate, input.endDate);
  if (dates.length === 0) {
    throw new BusinessRuleError("Tidak ada hari kerja jadwal pada rentang ini (semua OFF/libur).");
  }
  if (draft) {
    await assertCollectiveDates(draft, dates);
  } else {
    // TM-D94: laporan tanpa jenis yang seluruh harinya cuti bersama → draf jenis Cuti bersama.
    const collective = await repository.collectiveType();
    if (collective?.isActive) {
      draft = await assertCollectiveDates(collective, dates).then(
        () => collective,
        (error) => {
          if (error instanceof BusinessRuleError) return null; // ada hari bukan cuti bersama
          throw error;
        },
      );
    }
  }
  if (!(await periodsOpen(employee.companyId, dates))) {
    throw new BusinessRuleError("Periode absensi pada rentang ini sudah ditutup.");
  }
  const range = [toDate(input.startDate), toDate(input.endDate)] as const;
  if (
    (await repository.overlapping(employeeId, ...range)).length > 0 ||
    (await repository.overlappingReports(employeeId, ...range)).length > 0
  ) {
    throw new ConflictError("Sudah ada pengajuan atau laporan pada rentang ini.");
  }
  const punched = await datesWithPunches(employeeId, dates);
  if (punched.length > 0) {
    throw new BusinessRuleError(
      `Sudah ada absen pada ${punched.join(", ")}; tidak bisa dilaporkan.`,
    );
  }
  // Q10 Paket A: hanya Alpha harian tanpa absen yang ditarik; hari dengan data lain ditolak.
  const blocked = await unreportableDates(employeeId, dates);
  if (blocked.length > 0) {
    throw new BusinessRuleError(
      `Hari ${blocked.join(", ")} sudah berisi data absen/koreksi/pernyataan; tidak bisa dilaporkan.`,
    );
  }
  const month = monthRange(input.startDate.slice(0, 7));

  const { report, withdrawn } = await repository.withTransaction(async (tx) => {
    await repository.lockEmployeeReports(tx, employeeId);
    // TM-D40 (Q1): semua laporan bulan tanggal mulai dihitung, termasuk yang dibatalkan.
    const used = await repository.countReportsStarting(
      employeeId,
      toDate(month.from),
      toDate(month.to),
      tx,
    );
    if (used >= quota) {
      throw new BusinessRuleError(`Kuota lapor cepat ${quota} kali per bulan sudah habis.`);
    }
    if (
      (await repository.overlapping(employeeId, ...range, tx)).length > 0 ||
      (await repository.overlappingReports(employeeId, ...range, undefined, tx)).length > 0
    ) {
      throw new ConflictError("Sudah ada pengajuan atau laporan pada rentang ini.");
    }
    const result = await withdrawNoAttendanceAlpha(tx, employeeId, dates);
    if (result.blocked.length > 0) {
      throw new ConflictError(
        `Hari ${result.blocked.join(", ")} baru saja berubah; muat ulang lalu laporkan lagi.`,
      );
    }
    const created = await repository.createReport(tx, {
      employeeId,
      companyId: employee.companyId,
      startDate: range[0],
      endDate: range[1],
      workDates: dates.map(toDate),
      days: dates.length,
      leaveTypeId: draft?.id ?? null,
      reportedAt: now,
      createdByEmployeeId: employeeId,
      idempotencyKey: idempotencyKey ?? null,
    });
    return { report: created, withdrawn: result.withdrawn };
  });
  // Audit: TM-D3 pengecualian (Q10) — snapshot Alpha yang ditarik ada di `before`.
  await audit(
    ctx,
    "leave.report.create",
    report.id,
    withdrawn.length > 0 ? { withdrawnAlpha: withdrawn } : null,
    {
      startDate: input.startDate,
      endDate: input.endDate,
      days: dates.length,
      draftType: draft?.code ?? null,
    },
  );
  // TM-D45: atasan dalam rantai + HR PT, hanya nama & tanggal.
  const notice = {
    type: "leave.report_new",
    title: `${employee.fullName} melapor tidak masuk`,
    body: `${dateLabel(input.startDate)} – ${dateLabel(input.endDate)} (${dates.length} hari kerja). Menunggu alasan.`,
    link: "/time/persetujuan-cuti",
    dedupeKey: `tm-leave-report:${report.id}`,
    target: { type: "LEAVE_REPORT" as const, id: report.id },
  };
  try {
    const chain = await resolveApprovalChain(employeeId);
    await notifyPeople(
      chain.map((entry) => entry.approverEmployeeId),
      notice,
      now,
    );
  } catch {
    // Notifikasi tambahan: kegagalan rantai tidak membatalkan laporan.
  }
  await notifyCompanyHr(employee.companyId, employeeId, notice, now);
  return (await toReportDtos(ctx, [report]))[0] as LeaveReportDto;
}

export async function myLeaveReports(ctx: RequestContext, now = new Date()) {
  const employeeId = selfEmployee(ctx);
  const { quickReportsPerMonth: limit } = await readTimeSettings();
  const month = (await settingsToday(now)).slice(0, 7);
  const { from, to } = monthRange(month);
  const [used, rows] = await Promise.all([
    repository.countReportsStarting(employeeId, toDate(from), toDate(to)),
    repository.listReports({ employeeId }, 100),
  ]);
  return { quota: { month, limit, used }, reports: await toReportDtos(ctx, rows) };
}

export interface ReportListQuery {
  companyId?: string | undefined;
  status?: LeaveReportStatus | undefined;
}

/** TM-D45: daftar laporan (bawaan "Menunggu alasan") untuk atasan rantai, HR PT, SA. */
export async function listLeaveReports(
  ctx: RequestContext,
  query: ReportListQuery,
): Promise<LeaveReportDto[]> {
  const actor = ctx.actor;
  const where: Record<string, unknown> = {
    ...hiddenFilter(actor, "employeeId"),
    status: query.status ?? "AWAITING_REASON",
  };
  if (actor.role === ROLE.SUPER_ADMIN) {
    if (query.companyId) where.companyId = query.companyId;
    return toReportDtos(ctx, await repository.listReports(where));
  }
  if (actor.role === ROLE.HR_ADMIN) {
    const scope = [...(actor.companyIds ?? [])];
    if (query.companyId && !scope.includes(query.companyId)) throw new ForbiddenError();
    where.companyId = query.companyId ?? { in: scope };
    return toReportDtos(ctx, await repository.listReports(where));
  }
  if (!actor.employeeId) throw new ForbiddenError();
  if (query.companyId) where.companyId = query.companyId;
  where.employeeId = {
    ...(where.employeeId as object | undefined),
    not: actor.employeeId,
  };
  const candidates = await repository.listReports(where);
  const inChain = new Map<string, boolean>();
  for (const row of candidates) {
    if (!inChain.has(row.employeeId)) {
      inChain.set(row.employeeId, await inChainOf(row.employeeId, actor.employeeId));
    }
  }
  return toReportDtos(
    ctx,
    candidates.filter((row) => inChain.get(row.employeeId)),
  );
}

export async function getLeaveReport(ctx: RequestContext, id: string): Promise<LeaveReportDto> {
  const row = await repository.findReport(id);
  if (!row || !(await canSeeReport(ctx, row))) throw new NotFoundError();
  return (await toReportDtos(ctx, [row]))[0] as LeaveReportDto;
}

/** Q2 Paket A: pemilik membatalkan selama masih "Menunggu alasan" (tetap dihitung kuota, Q1). */
export async function cancelLeaveReport(
  ctx: RequestContext,
  id: string,
  now = new Date(),
): Promise<LeaveReportDto> {
  const employeeId = selfEmployee(ctx);
  const row = await repository.findReport(id);
  if (!row || row.employeeId !== employeeId) throw new NotFoundError();
  if (row.status !== "AWAITING_REASON") {
    throw new BusinessRuleError('Hanya laporan yang masih "Menunggu alasan" yang bisa dibatalkan.');
  }
  const updated = await repository.withTransaction(async (tx) => {
    const claimed = await repository.claimReport(tx, row.id, "AWAITING_REASON", {
      status: "CANCELLED",
      cancelledAt: now,
    });
    if (claimed.count !== 1) throw new ConflictError("Laporan ini baru saja berubah.");
    return repository.findReport(row.id, tx);
  });
  await audit(ctx, "leave.report.cancel", row.id, { status: row.status }, { status: "CANCELLED" });
  return (await toReportDtos(ctx, [updated as repository.ReportRow]))[0] as LeaveReportDto;
}

// ── Lengkapi (TM-D38/D56) ──────────────────────────────────────────────────────

async function completedRequestDto(ctx: RequestContext, report: repository.ReportRow | null) {
  if (report?.status !== "COMPLETED" || !report.leaveRequestId) return null;
  const request = await repository.findRequest(report.leaveRequestId);
  return request ? ((await toDtos(ctx, [request]))[0] as LeaveRequestDto) : null;
}

export async function completeLeaveReport(
  ctx: RequestContext,
  id: string,
  input: LeaveReportCompleteInput,
  now = new Date(),
): Promise<LeaveRequestDto> {
  const employeeId = selfEmployee(ctx);
  const report = await repository.findReport(id);
  if (!report || report.employeeId !== employeeId) throw new NotFoundError();
  // Retry setelah respons hilang → pengajuan yang sudah dibuat (idempoten).
  const done = await completedRequestDto(ctx, report);
  if (done) return done;
  try {
    return await completeReport(ctx, report, input, now);
  } catch (error) {
    const again = await completedRequestDto(ctx, await repository.findReport(id));
    if (again) return again;
    throw error;
  }
}

async function completeReport(
  ctx: RequestContext,
  report: repository.ReportRow,
  input: LeaveReportCompleteInput,
  now: Date,
): Promise<LeaveRequestDto> {
  const employeeId = report.employeeId;
  if (report.status !== "AWAITING_REASON") {
    throw new BusinessRuleError('Laporan ini sudah tidak "Menunggu alasan".');
  }
  if (!policy.canReportAbsence(ctx.actor, employeeId)) throw new ForbiddenError();
  const employee = await employeeDirectory.employeeById(employeeId);
  if (!employee?.isActive) throw new ForbiddenError("Karyawan tidak aktif.");
  await ensureDefaultTypes();
  const type = await repository.findType(input.leaveTypeId);
  if (!type?.isActive) throw new BusinessRuleError("Jenis cuti/izin tidak tersedia.");
  // Q5b: hari yang kemudian berisi absen dilepas dari laporan.
  const reported = report.workDates.map(toIso);
  const punched = new Set(await datesWithPunches(employeeId, reported));
  const dates = reported.filter((d) => !punched.has(d));
  if (dates.length === 0) {
    await repository.withTransaction((tx) =>
      repository.claimReport(tx, report.id, "AWAITING_REASON", {
        status: "CANCELLED",
        cancelledAt: now,
      }),
    );
    await audit(
      ctx,
      "leave.report.cancel",
      report.id,
      { status: report.status },
      {
        status: "CANCELLED",
        reason: "Semua hari sudah berisi absen",
      },
    );
    throw new BusinessRuleError("Semua hari laporan sudah berisi absen; laporan dibatalkan.");
  }
  if (
    type.category === "SICK" &&
    type.maxDaysPerRequest !== null &&
    dates.length > type.maxDaysPerRequest
  ) {
    throw new BusinessRuleError(
      `${type.name} maksimal ${type.maxDaysPerRequest} hari per pengajuan.`,
    );
  }
  const chargeYear = chargeYearOf(dates);
  if (
    annualChargedDates(type, dates).length > 0 &&
    chargeYear !== null &&
    isLeaveYearExpired(chargeYear, await settingsToday(now))
  ) {
    throw new BusinessRuleError(
      `Saldo cuti ${chargeYear} sudah hangus; cuti tahunan untuk tanggal tersebut tidak bisa diajukan lagi.`,
    );
  }
  await assertCollectiveDates(type, dates);
  await assertAttachment(employeeId, type, dates.length, input.attachmentPath);
  // TM-D68/D73/TM-OD4 b: "di dalam masa" diukur dari rentang laporan; foto saat lapor ikut terbawa.
  const reportStart = toIso(report.startDate);
  const reportEnd = toIso(report.endDate);
  const phase = phaseOf(await settingsToday(now), reportStart, reportEnd);
  const locationRequired = type.requiresLocationPhoto && (await locationSwitchOn());
  if (input.locationPhoto && !type.requiresLocationPhoto) {
    throw new BusinessRuleError(`${type.name} tidak memakai foto lokasi.`);
  }
  const photo = input.locationPhoto
    ? await preparePhoto(
        employeeId,
        input.locationPhoto,
        { start: reportStart, end: reportEnd },
        now,
      )
    : null;
  const hasPhoto = photo !== null || report.locationPhoto !== null;
  if (locationRequired && phase === "DURING" && !hasPhoto) throw photoRequiredError(type.name);
  if (!(await periodsOpen(report.companyId, dates))) {
    throw new BusinessRuleError("Periode absensi pada rentang ini sudah ditutup.");
  }
  const first = dates[0] as string;
  const last = dates[dates.length - 1] as string;
  if ((await repository.overlapping(employeeId, toDate(first), toDate(last))).length > 0) {
    throw new ConflictError("Sudah ada pengajuan cuti/izin/sakit pada rentang ini.");
  }
  const replaced: { path: string | null } = { path: null };
  const request = await repository.withTransaction(async (tx) => {
    const claimed = await repository.claimReport(tx, report.id, "AWAITING_REASON", {
      status: "COMPLETED",
      completedAt: now,
      leaveTypeId: type.id,
    });
    if (claimed.count !== 1) throw new ConflictError("Laporan ini baru saja berubah.");
    const { request: created } = await insertLeaveRequest(tx, {
      employeeId,
      companyId: report.companyId,
      managerEmployeeId: employee.managerId,
      type,
      dates,
      startDate: first,
      endDate: last,
      reason: input.reason,
      attachmentPath: input.attachmentPath ?? null,
      accountId: ctx.actor.accountId,
      // TM-D50 (TM-OD1 terjawab): lapor cepat tetap boleh; kelebihan di atas saldo tanpa upah.
      overflow: "UNPAID",
      locationPhotoRequired: locationRequired,
    });
    await repository.updateReport(tx, report.id, { leaveRequestId: created.id });
    if (photo) {
      // Foto baru menimpa foto laporan (bila ada) dan sekaligus terhubung ke pengajuan.
      replaced.path = (
        await writePhoto(
          tx,
          { employeeId, companyId: report.companyId },
          { leaveRequestId: created.id, leaveReportId: report.id },
          photo,
        )
      ).replacedPath;
    } else {
      await repository.carryReportPhoto(tx, report.id, created.id);
    }
    return repository.findRequest(created.id, tx);
  });
  await removeReplaced(replaced.path);
  const row = request as repository.RequestRow;
  await notifyNewRequest(row, employee.fullName, "Pengajuan (lapor cepat)");
  if (locationRequired && phase === "AFTER" && !hasPhoto) {
    await notifyLocationMissing(row, employee.fullName, now);
  }
  await audit(
    ctx,
    "leave.report.complete",
    report.id,
    { status: report.status },
    {
      status: "COMPLETED",
      requestId: row.id,
      type: type.code,
      days: dates.length,
      locationPhotoRequired: locationRequired,
      locationPhoto: hasPhoto,
      ...(replaced.path ? { locationPhotoReplaced: true } : {}),
    },
  );
  return (await toDtos(ctx, [row]))[0] as LeaveRequestDto;
}

// ── Lonceng (TM-D44) ───────────────────────────────────────────────────────────

export interface NudgeResult {
  sentAt: string;
  remainingToday: number;
  nextAllowedAt: string | null;
}

export async function nudgeLeaveRequest(
  ctx: RequestContext,
  id: string,
  now = new Date(),
): Promise<NudgeResult> {
  const employeeId = selfEmployee(ctx);
  const row = await repository.findRequest(id);
  if (!row || row.employeeId !== employeeId) throw new NotFoundError();
  if (row.status !== "PENDING") {
    throw new BusinessRuleError("Lonceng hanya untuk pengajuan yang masih menunggu keputusan.");
  }
  if (!row.reason.trim()) throw new BusinessRuleError("Lengkapi alasan dulu.");
  const today = await settingsToday(now);
  const gapMs = LEAVE_NUDGE_GAP_MINUTES * 60_000;
  const { nudge, remaining } = await repository.withTransaction(async (tx) => {
    await repository.lockRequest(tx, row.id);
    const recent = await repository.nudgesSince(
      tx,
      row.id,
      new Date(now.getTime() - 36 * 3_600_000),
    );
    let todayCount = 0;
    for (const n of recent) if ((await settingsToday(n.createdAt)) === today) todayCount++;
    if (todayCount >= LEAVE_NUDGES_PER_DAY) {
      throw new BusinessRuleError(
        `Lonceng paling banyak ${LEAVE_NUDGES_PER_DAY} kali per hari untuk pengajuan ini.`,
      );
    }
    const last = recent[0]?.createdAt;
    if (last && now.getTime() - last.getTime() < gapMs) {
      const wait = Math.ceil((gapMs - (now.getTime() - last.getTime())) / 60_000);
      throw new BusinessRuleError(`Tunggu ${wait} menit lagi sebelum membunyikan lonceng lagi.`);
    }
    const created = await repository.createNudge(tx, {
      requestId: row.id,
      accountId: ctx.actor.accountId,
      createdAt: now,
    });
    return { nudge: created, remaining: LEAVE_NUDGES_PER_DAY - todayCount - 1 };
  });
  const person = await employeeDirectory.employeeById(employeeId);
  await notifyPendingApprovers(
    subjectOf(row.category),
    row.id,
    employeeId,
    {
      type: "leave.nudge",
      title:
        `Pengingat: ${row.type.name} ${person?.fullName ?? ""} menunggu keputusan Anda`.replace(
          "  ",
          " ",
        ),
      body: `${dateLabel(toIso(row.startDate))} – ${dateLabel(toIso(row.endDate))} (${row.days} hari).`,
      link: "/time/persetujuan-cuti",
      dedupeKey: `tm-leave-nudge:${nudge.id}`,
      target: { type: "LEAVE_REQUEST", id: row.id },
    },
    now,
  );
  await audit(ctx, "leave.request.nudge", row.id, null, { nudgeId: nudge.id });
  return {
    sentAt: nudge.createdAt.toISOString(),
    remainingToday: remaining,
    nextAllowedAt: remaining > 0 ? new Date(now.getTime() + gapMs).toISOString() : null,
  };
}

// ── Konsekuensi penolakan (TM-D43) ─────────────────────────────────────────────

export async function setRejectConsequence(
  ctx: RequestContext,
  id: string,
  input: LeaveRejectConsequenceInput,
  now = new Date(),
): Promise<LeaveRequestDto> {
  const row = await repository.findRequest(id);
  if (!row || !(await canSeeRequest(ctx, row))) throw new NotFoundError();
  const allowed = await consequenceAllowed(ctx, row, now);
  if (allowed === "invalid") {
    throw new BusinessRuleError('Konsekuensi hanya untuk laporan "Saya tidak masuk" yang ditolak.');
  }
  if (allowed === "forbidden") throw new ForbiddenError();
  if (allowed === "closed") {
    throw new BusinessRuleError("Periode absensi hari tersebut sudah ditutup.");
  }
  if (row.rejectConsequence === input.consequence) {
    throw new BusinessRuleError(
      `Konsekuensi sudah "${LEAVE_REJECT_CONSEQUENCE_LABELS[input.consequence]}".`,
    );
  }
  const updated = await repository.withTransaction(async (tx) => {
    await repository.lockRequest(tx, row.id);
    const current = await repository.findRequest(row.id, tx);
    if (!current || current.rejectConsequence === input.consequence) {
      throw new ConflictError("Konsekuensi baru saja diubah pihak lain.");
    }
    await applyConsequence(
      tx,
      current,
      current.rejectConsequence,
      input.consequence,
      ctx.actor.accountId,
    );
    await relabelConsequence(tx, current, input.consequence);
    const saved = await repository.updateRequest(tx, row.id, {
      rejectConsequence: input.consequence,
      rejectConsequenceNote: input.note,
      rejectConsequenceChangedByAccountId: ctx.actor.accountId,
      rejectConsequenceChangedAt: now,
    });
    await writeAudit(
      {
        actorAccountId: ctx.actor.accountId,
        action: "leave.request.consequence",
        entityType: "leave",
        entityId: row.id,
        before: { rejectConsequence: current.rejectConsequence },
        after: { rejectConsequence: input.consequence, days: current.days },
        reason: input.note,
        requestId: ctx.requestId ?? null,
        ip: ctx.ip ?? null,
      },
      tx,
    );
    return saved;
  });
  await notifyPeople(
    [row.employeeId],
    {
      type: "leave.request_consequence",
      title: `Konsekuensi ${row.type.name} ${dateLabel(toIso(row.startDate))} diubah`,
      body: `${row.days} hari dicatat "${LEAVE_REJECT_CONSEQUENCE_LABELS[input.consequence]}".`,
      link: "/absen/cuti",
      dedupeKey: `tm-leave-consequence:${row.id}:${now.getTime()}`,
      target: { type: "LEAVE_REQUEST", id: row.id },
    },
    now,
  );
  return (await toDtos(ctx, [updated]))[0] as LeaveRequestDto;
}

// ── Keputusan otomatis hari ke-7 (TM-D41/D42/D56) ───────────────────────────────

type OpenReport = Awaited<ReturnType<typeof repository.openReports>>[number];

/** TM-D42 (Q7): jenis draf bila aturan dokumennya terpenuhi (tanpa dokumen), selain itu cuti tahunan. */
async function autoTypeOf(report: Pick<OpenReport, "type" | "days">, tx?: repository.LeaveTx) {
  const draft = report.type;
  if (
    draft?.isActive &&
    (draft.documentRequiredAfterDays === null || report.days <= draft.documentRequiredAfterDays)
  ) {
    return draft;
  }
  const fallback = await repository.defaultAnnualType(tx);
  if (!fallback) throw new BusinessRuleError("Jenis cuti tahunan tidak tersedia.");
  return fallback;
}

/**
 * Terapkan hasil otomatis satu laporan di transaksi pemanggil (cron hari ke-7 / Tutup Periode lebih awal).
 * Belum dilengkapi → pengajuan + approval dibuat lalu disetujui otomatis; sudah dilengkapi & belum
 * diputus → approval yang ada disetujui otomatis. Idempoten: klaim atomik / status approval.
 */
async function autoDecideReport(
  tx: repository.LeaveTx,
  report: OpenReport,
  now: Date,
  afterCommit: AfterCommit,
): Promise<boolean> {
  if (report.status === "COMPLETED") {
    if (report.request?.status !== "PENDING") return false;
    const subject = subjectOf(report.request.type.category);
    const pending = await pendingApprovers(subject, report.request.id, tx);
    if (pending?.status !== "PENDING") return false;
    const ok = await autoApproveRequest(tx, pending.requestId, now, AUTO_NOTE, afterCommit);
    if (!ok) return false;
    await repository.updateReport(tx, report.id, { autoDecidedAt: now });
    await writeAudit(
      {
        actorAccountId: null,
        action: "leave.report.auto_decide",
        entityType: "leave",
        entityId: report.id,
        before: { status: report.status },
        after: { status: report.status, requestId: report.request.id, source: "PENDING_DECISION" },
        reason: AUTO_NOTE,
      },
      tx,
    );
    return true;
  }
  if (report.status !== "AWAITING_REASON") return false;
  const reported = report.workDates.map(toIso);
  const punched = new Set(await datesWithPunches(report.employeeId, reported));
  const dates = reported.filter((d) => !punched.has(d));
  if (dates.length === 0) {
    const claimed = await repository.claimReport(tx, report.id, "AWAITING_REASON", {
      status: "CANCELLED",
      cancelledAt: now,
    });
    return claimed.count === 1;
  }
  const type = await autoTypeOf(report, tx);
  const employee = await employeeDirectory.employeeById(report.employeeId);
  const claimed = await repository.claimReport(tx, report.id, "AWAITING_REASON", {
    status: "AUTO_DECIDED",
    autoDecidedAt: now,
    leaveTypeId: type.id,
  });
  if (claimed.count !== 1) return false;
  const { request, approval } = await insertLeaveRequest(tx, {
    employeeId: report.employeeId,
    companyId: report.companyId,
    managerEmployeeId: employee?.managerId ?? null,
    type,
    dates,
    startDate: dates[0] as string,
    endDate: dates[dates.length - 1] as string,
    reason: AUTO_REASON,
    attachmentPath: null,
    accountId: null,
    // TM-D50: keputusan otomatis tidak membuat hutang; kelebihan di atas saldo tanpa upah.
    overflow: "UNPAID",
  });
  await repository.updateReport(tx, report.id, { leaveRequestId: request.id });
  // TM-D74: foto lokasi laporan tetap dibawa ke pengajuan otomatis (tidak wajib).
  await repository.carryReportPhoto(tx, report.id, request.id);
  await autoApproveRequest(tx, approval.id, now, AUTO_NOTE, afterCommit);
  await writeAudit(
    {
      actorAccountId: null,
      action: "leave.report.auto_decide",
      entityType: "leave",
      entityId: report.id,
      before: { status: report.status },
      after: {
        status: "AUTO_DECIDED",
        requestId: request.id,
        type: type.code,
        days: dates.length,
        source: "UNCOMPLETED",
      },
      reason: AUTO_NOTE,
    },
    tx,
  );
  return true;
}

export interface QuickReportDailyResult {
  reminded: number;
  autoDecided: number;
  failed: number;
}

/** Cron `leave-daily` (TM-D41, Q3/Q6): pengingat hari ke-5 sekali, keputusan otomatis hari ke-7. */
export async function runQuickReportDaily(
  now = new Date(),
  /** Batasi ke karyawan tertentu (uji); tanpa nilai = semua laporan terbuka. */
  employeeIds?: string[],
): Promise<QuickReportDailyResult> {
  await ensureDefaultTypes();
  const today = await settingsToday(now);
  const result: QuickReportDailyResult = { reminded: 0, autoDecided: 0, failed: 0 };
  for (const report of await repository.openReports(employeeIds ? { employeeIds } : {})) {
    const reportedOn = await settingsToday(report.reportedAt);
    try {
      if (today >= addDays(reportedOn, QUICK_REPORT_AUTO_DAYS)) {
        const queue = afterCommitQueue();
        const ok = await repository.withTransaction((tx) =>
          autoDecideReport(tx, report, now, queue.afterCommit),
        );
        await queue.run();
        if (ok) result.autoDecided++;
      } else if (
        today >= addDays(reportedOn, QUICK_REPORT_REMINDER_DAYS) &&
        !report.reminderSentAt &&
        (await repository.claimReminder(report.id, now)).count === 1
      ) {
        await sendReminder(report, reportedOn, now);
        result.reminded++;
      }
    } catch {
      result.failed++;
    }
  }
  return result;
}

async function sendReminder(report: OpenReport, reportedOn: string, now: Date) {
  const due = dateLabel(addDays(reportedOn, QUICK_REPORT_AUTO_DAYS));
  const range = `${dateLabel(toIso(report.startDate))} – ${dateLabel(toIso(report.endDate))}`;
  if (report.status === "AWAITING_REASON") {
    const type = await autoTypeOf(report);
    await notifyPeople(
      [report.employeeId],
      {
        type: "leave.report_reminder",
        title: "Lengkapi alasan tidak masuk",
        body: `Laporan ${range} diputus otomatis ${due} sebagai ${type.name} bila belum dilengkapi.`,
        link: "/absen/cuti",
        dedupeKey: `tm-leave-report-reminder:${report.id}`,
        target: { type: "LEAVE_REPORT", id: report.id },
      },
      now,
    );
  } else if (report.request) {
    const person = await employeeDirectory.employeeById(report.employeeId);
    await notifyPendingApprovers(
      subjectOf(report.request.type.category),
      report.request.id,
      report.employeeId,
      {
        type: "leave.report_reminder",
        title: `${report.request.type.name} ${person?.fullName ?? ""} disetujui otomatis ${due}`,
        body: `${range}. Putuskan sebelum ${due} bila tidak setuju.`,
        link: "/time/persetujuan-cuti",
        dedupeKey: `tm-leave-report-reminder:${report.id}`,
        target: { type: "LEAVE_REQUEST", id: report.request.id },
      },
      now,
    );
  }
  await writeAudit({
    actorAccountId: null,
    action: "leave.report.reminder",
    entityType: "leave",
    entityId: report.id,
    before: null,
    after: { status: report.status },
  });
}

// ── Sambungan ke attendance (TM-D38/D41) ───────────────────────────────────────

const reportDates = (report: OpenReport) => [
  ...new Set([...report.workDates, ...(report.request?.workDates ?? [])].map(toIso)),
];

/** Didaftarkan saat wiring (leave.routes): pengecualian Alpha & penerapan lebih awal saat Tutup Periode. */
export function registerQuickReportIntegrations() {
  registerLeaveReportHooks({
    async excludedDates({ employeeIds, from, to }) {
      const rows = await repository.openReports({
        ...(employeeIds ? { employeeIds } : {}),
        from: toDate(from),
        to: toDate(to),
      });
      return new Set(rows.flatMap((r) => reportDates(r).map((d) => `${r.employeeId}|${d}`)));
    },
    async previewBeforeClose(companyId, from, to) {
      await ensureDefaultTypes();
      const rows = await repository.openReports({ companyId, from: toDate(from), to: toDate(to) });
      const items: QuickReportCloseItem[] = [];
      for (const r of rows) {
        const pending = r.status === "COMPLETED" && r.request;
        items.push({
          reportId: r.id,
          employeeId: r.employeeId,
          dates: (pending ? (r.request?.workDates ?? []) : r.workDates).map(toIso),
          typeName: pending ? (r.request?.type.name ?? "") : (await autoTypeOf(r)).name,
          source: pending ? "PENDING_DECISION" : "UNCOMPLETED",
        });
      }
      return items;
    },
    async applyBeforeClose(tx, { companyId, from, to, now, afterCommit }) {
      await ensureDefaultTypes();
      const rows = await repository.openReports({ companyId, from: toDate(from), to: toDate(to) });
      let applied = 0;
      for (const r of rows) if (await autoDecideReport(tx, r, now, afterCommit)) applied++;
      return applied;
    },
  });
}
