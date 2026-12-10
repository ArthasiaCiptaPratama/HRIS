import type { LeaveLocationPhotoInput } from "@hris/shared";
import { isHiddenEmployee } from "../../core/access/index.ts";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.ts";
import { isChainApprover } from "../approval/index.ts";
import {
  employeeDirectory,
  type RequestContext,
  readTimeSettings,
  settingsToday,
} from "../attendance/index.ts";
import * as policy from "./leave.policy.ts";
import * as repository from "./leave.repository.ts";
import {
  addDays,
  audit,
  type LeaveRequestDto,
  selfEmployee,
  subjectOf,
  toDate,
  toDtos,
  toIso,
} from "./leave.service.ts";
import {
  createLocationUpload,
  LEAVE_LOCATION_BUCKET,
  LOCATION_URL_TTL_SECONDS,
  locationStorage,
  notifyLocationMissing,
  preparePhoto,
  remindLocation,
  removeReplaced,
  writePhoto,
} from "./leave-location.ts";
import {
  getLeaveReport,
  inChainOf,
  type LeaveReportDto,
  reportTakesPhoto,
} from "./leave-report.service.ts";

// Endpoint & cron foto lokasi cuti (TM-D66–D73). Audit hanya berisi id — tanpa koordinat/path.

export async function createLocationPhotoUpload(
  ctx: RequestContext,
  contentType: "image/jpeg" | "image/webp",
) {
  const employeeId = selfEmployee(ctx);
  if (!policy.canSubmitLeaveLocationPhoto(ctx.actor, employeeId)) throw new ForbiddenError();
  return createLocationUpload(employeeId, contentType);
}

/** TM-D68: ambil/ganti foto lokasi pengajuan sendiri selama masa cuti. */
export async function setRequestLocationPhoto(
  ctx: RequestContext,
  id: string,
  input: LeaveLocationPhotoInput,
  now = new Date(),
): Promise<LeaveRequestDto> {
  const employeeId = selfEmployee(ctx);
  const row = await repository.findRequest(id);
  if (!row || row.employeeId !== employeeId) throw new NotFoundError();
  if (!policy.canSubmitLeaveLocationPhoto(ctx.actor, row.employeeId)) throw new ForbiddenError();
  if (row.status !== "PENDING" && row.status !== "APPROVED") {
    throw new BusinessRuleError("Foto lokasi hanya untuk pengajuan yang menunggu atau disetujui.");
  }
  if (!row.type.requiresLocationPhoto) {
    throw new BusinessRuleError(`${row.type.name} tidak memakai foto lokasi.`);
  }
  const photo = await preparePhoto(
    employeeId,
    input,
    { start: toIso(row.startDate), end: toIso(row.endDate) },
    now,
  );
  const saved = await repository.withTransaction((tx) =>
    writePhoto(tx, row, { leaveRequestId: row.id }, photo),
  );
  await removeReplaced(saved.replacedPath);
  await audit(
    ctx,
    row.locationPhoto ? "leave.location_photo.replace" : "leave.location_photo.create",
    row.id,
    row.locationPhoto ? { photoId: row.locationPhoto.id } : null,
    { photoId: saved.id },
  );
  const fresh = (await repository.findRequest(row.id)) as repository.RequestRow;
  return (await toDtos(ctx, [fresh]))[0] as LeaveRequestDto;
}

/** TM-D68: foto lokasi saat lapor cepat (dibawa ke pengajuan saat dilengkapi). */
export async function setReportLocationPhoto(
  ctx: RequestContext,
  id: string,
  input: LeaveLocationPhotoInput,
  now = new Date(),
): Promise<LeaveReportDto> {
  const employeeId = selfEmployee(ctx);
  const row = await repository.findReport(id);
  if (!row || row.employeeId !== employeeId) throw new NotFoundError();
  if (!policy.canSubmitLeaveLocationPhoto(ctx.actor, row.employeeId)) throw new ForbiddenError();
  if (row.status !== "AWAITING_REASON") {
    throw new BusinessRuleError('Foto lokasi laporan hanya selama "Menunggu alasan".');
  }
  if (!reportTakesPhoto(row)) {
    throw new BusinessRuleError(`${row.type?.name ?? "Jenis ini"} tidak memakai foto lokasi.`);
  }
  const photo = await preparePhoto(
    employeeId,
    input,
    { start: toIso(row.startDate), end: toIso(row.endDate) },
    now,
  );
  const saved = await repository.withTransaction((tx) =>
    writePhoto(tx, row, { leaveReportId: row.id }, photo),
  );
  await removeReplaced(saved.replacedPath);
  await audit(
    ctx,
    row.locationPhoto ? "leave.location_photo.replace" : "leave.location_photo.create",
    row.id,
    row.locationPhoto ? { photoId: row.locationPhoto.id } : null,
    { photoId: saved.id, reportId: row.id },
  );
  return getLeaveReport(ctx, row.id);
}

export interface LeaveLocationPhotoView {
  id: string;
  /** URL bertanda tangan 10 menit; null bila file sudah dihapus retensi (TM-D72). */
  url: string | null;
  latitude: number;
  longitude: number;
  accuracyM: number;
  altitudeM: number | null;
  isMock: boolean;
  capturedAt: string;
  workDate: string;
  /** TM-D70: tautan peta OpenStreetMap. */
  mapUrl: string;
  purged: boolean;
}

async function viewOf(
  ctx: RequestContext,
  photo: NonNullable<Awaited<ReturnType<typeof repository.findLocationPhotoOf>>>,
  entityId: string,
): Promise<LeaveLocationPhotoView> {
  const purged = photo.photoPurgedAt !== null;
  const urls = purged
    ? new Map<string, string>()
    : await locationStorage()
        .storage.createSignedUrls(
          LEAVE_LOCATION_BUCKET,
          [photo.storagePath],
          LOCATION_URL_TTL_SECONDS,
        )
        .catch(() => new Map<string, string>());
  // TM-D71: setiap kali foto + koordinat dibuka dicatat (hanya id).
  await audit(ctx, "leave.location_photo.view", entityId, null, { photoId: photo.id });
  const latitude = Number(photo.latitude);
  const longitude = Number(photo.longitude);
  return {
    id: photo.id,
    url: urls.get(photo.storagePath) ?? null,
    latitude,
    longitude,
    accuracyM: photo.accuracyM,
    altitudeM: photo.altitudeM,
    isMock: photo.isMock,
    capturedAt: photo.capturedAt.toISOString(),
    workDate: toIso(photo.workDate),
    mapUrl: `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`,
    purged,
  };
}

/** TM-D71: foto lokasi pengajuan — pemilik, atasan/approver rantai, HR PT, SA (IAM-D3). */
export async function viewRequestLocationPhoto(
  ctx: RequestContext,
  id: string,
): Promise<LeaveLocationPhotoView> {
  const row = await repository.findRequest(id);
  if (!row) throw new NotFoundError();
  const target = {
    employeeId: row.employeeId,
    companyId: row.companyId,
    managerId: row.managerEmployeeId,
  };
  let allowed = policy.canViewLeaveLocationPhoto(ctx.actor, target);
  if (!allowed && ctx.actor.employeeId !== null && !isHiddenEmployee(ctx.actor, row.employeeId)) {
    allowed = policy.canViewLeaveLocationPhoto(
      ctx.actor,
      target,
      await isChainApprover(subjectOf(row.category), row.id, ctx.actor.employeeId),
    );
  }
  if (!allowed) throw new NotFoundError();
  const photo = await repository.findLocationPhotoOf({ leaveRequestId: row.id });
  if (!photo) throw new NotFoundError("Foto lokasi belum ada.");
  return viewOf(ctx, photo, row.id);
}

/** TM-D71: foto lokasi lapor cepat — yang boleh melihat laporannya. */
export async function viewReportLocationPhoto(
  ctx: RequestContext,
  id: string,
): Promise<LeaveLocationPhotoView> {
  const row = await repository.findReport(id);
  if (!row) throw new NotFoundError();
  const target = { employeeId: row.employeeId, companyId: row.companyId };
  let allowed = policy.canViewLeaveReportLocationPhoto(ctx.actor, target, false);
  if (!allowed && !isHiddenEmployee(ctx.actor, row.employeeId)) {
    allowed = policy.canViewLeaveReportLocationPhoto(
      ctx.actor,
      target,
      await inChainOf(row.employeeId, ctx.actor.employeeId),
    );
  }
  if (!allowed) throw new NotFoundError();
  const photo = await repository.findLocationPhotoOf({ leaveReportId: row.id });
  if (!photo) throw new NotFoundError("Foto lokasi belum ada.");
  return viewOf(ctx, photo, row.id);
}

export interface LeaveLocationDailyResult {
  remindedFirst: number;
  remindedLast: number;
  hrNotified: number;
  skipped: boolean;
}

/**
 * TM-D69: pengingat hari pertama & hari terakhir cuti ke karyawan, notifikasi HR PT setelah hari
 * terakhir — hanya pengajuan wajib foto (snapshot) & saklar menyala saat cron jalan. Idempoten (kolom
 * *SentAt + dedupeKey). Dipanggil dari cron pagi `approval-digest` (08.00 WITA), bukan `leave-daily`
 * (tengah malam). Ketertinggalan dikejar s.d. 7 hari setelah cuti berakhir.
 */
export async function runLeaveLocationDaily(
  now = new Date(),
  /** Membatasi cakupan (dipakai test supaya data lokal lain tidak ikut diberi notifikasi). */
  employeeIds?: string[],
): Promise<LeaveLocationDailyResult> {
  const result = { remindedFirst: 0, remindedLast: 0, hrNotified: 0, skipped: false };
  if (!(await readTimeSettings()).leaveLocationPhotoRequired) return { ...result, skipped: true };
  const today = await settingsToday(now);
  const rows = await repository.locationDueRequests(
    toDate(addDays(today, -7)),
    toDate(today),
    employeeIds,
  );
  const people = await employeeDirectory.employeesByIds([
    ...new Set(rows.map((r) => r.employeeId)),
  ]);
  for (const row of rows) {
    const end = toIso(row.endDate);
    if (today < end) {
      if (row.locationReminderFirstSentAt) continue;
      const claimed = await repository.claimLocationNotice(
        row.id,
        "locationReminderFirstSentAt",
        now,
      );
      if (claimed.count === 1) {
        await remindLocation(row, "first", now);
        result.remindedFirst++;
      }
    } else if (today === end) {
      if (row.locationReminderLastSentAt) continue;
      // Cuti satu hari: hanya satu pengingat; penanda hari pertama ikut diisi.
      const claimed = await repository.claimLocationNotice(
        row.id,
        "locationReminderLastSentAt",
        now,
        row.locationReminderFirstSentAt ? {} : { locationReminderFirstSentAt: now },
      );
      if (claimed.count === 1) {
        await remindLocation(row, "last", now);
        result.remindedLast++;
      }
    } else if (!row.locationMissingNotifiedAt) {
      const name = people.get(row.employeeId)?.fullName ?? "Karyawan";
      if (await notifyLocationMissing(row, name, now)) result.hrNotified++;
    }
  }
  return result;
}
