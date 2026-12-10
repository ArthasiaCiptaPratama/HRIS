import {
  LEAVE_LOCATION_PHOTO_MAX_BYTES,
  LEAVE_LOCATION_PHOTO_REQUIRED,
  LEAVE_LOCATION_PHOTO_TYPES,
  type LeaveLocationPhotoInput,
  type LeaveLocationStatus,
} from "@hris/shared";
import { BusinessRuleError } from "../../core/errors.ts";
import { assertOwnedPath, type StorageAdmin } from "../../core/storage.ts";
import { dateLabel, readTimeSettings, settingsToday } from "../attendance/index.ts";
import * as repository from "./leave.repository.ts";
import { notifyCompanyHr, notifyPeople } from "./leave-notify.service.ts";

// Foto lokasi cuti (TM-D66–D73): bagian dasar yang dipakai pengajuan, pelengkapan lapor cepat, endpoint
// foto, cron pengingat, & purge. File terpisah tanpa import leave.service supaya tidak ada siklus import.
// Koordinat & path foto adalah data sensitif: tidak pernah masuk log, pesan error, atau audit.

export const LEAVE_LOCATION_BUCKET = "leave-location-photos";
export const LOCATION_URL_TTL_SECONDS = 10 * 60;

interface LocationDeps {
  storage: StorageAdmin;
  storagePathPrefix: string;
}
let deps: LocationDeps | undefined;
let bucketReady: Promise<unknown> | undefined;
export function configureLeaveLocation(next: LocationDeps) {
  deps = next;
}
export function locationStorage(): LocationDeps {
  if (!deps) throw new Error("leave-location: storage belum dikonfigurasi");
  return deps;
}
function ensureBucket() {
  bucketReady ??= locationStorage()
    .storage.ensurePrivateBucket({
      id: LEAVE_LOCATION_BUCKET,
      fileSizeLimit: LEAVE_LOCATION_PHOTO_MAX_BYTES,
      allowedMimeTypes: LEAVE_LOCATION_PHOTO_TYPES,
    })
    .catch((error) => {
      bucketReady = undefined;
      throw error;
    });
  return bucketReady;
}

const pathPrefixOf = (employeeId: string) =>
  `${locationStorage().storagePathPrefix}leave-location/${employeeId}/`;

export async function createLocationUpload(
  employeeId: string,
  contentType: (typeof LEAVE_LOCATION_PHOTO_TYPES)[number],
) {
  await ensureBucket();
  const ext = contentType === "image/webp" ? "webp" : "jpg";
  const path = `${pathPrefixOf(employeeId)}${crypto.randomUUID()}.${ext}`;
  const upload = await locationStorage().storage.createSignedUploadUrl(LEAVE_LOCATION_BUCKET, path);
  return {
    bucket: LEAVE_LOCATION_BUCKET,
    path,
    token: upload.token,
    signedUrl: upload.signedUrl,
    maxBytes: LEAVE_LOCATION_PHOTO_MAX_BYTES,
  };
}

/** Saklar server TM-D73 (4): kewajiban foto lokasi. */
export async function locationSwitchOn() {
  return (await readTimeSettings()).leaveLocationPhotoRequired;
}

export interface PreparedPhoto {
  storagePath: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
  altitudeM: number | null;
  isMock: boolean;
  capturedAt: Date;
  workDate: string;
}

/**
 * TM-D68/D70: foto hanya diterima selama masa cuti (tanggal lokal TM di [start, end]); objek harus milik
 * karyawan dan sudah terunggah. Waktu foto = waktu server.
 */
export async function preparePhoto(
  employeeId: string,
  input: LeaveLocationPhotoInput,
  window: { start: string; end: string },
  now = new Date(),
): Promise<PreparedPhoto> {
  const today = await settingsToday(now);
  if (today < window.start) {
    throw new BusinessRuleError(
      `Foto lokasi baru bisa diambil selama masa cuti (mulai ${dateLabel(window.start)}).`,
    );
  }
  if (today > window.end) {
    throw new BusinessRuleError("Masa cuti sudah lewat; foto lokasi tidak bisa diambil lagi.");
  }
  assertOwnedPath(
    input.photoPath,
    pathPrefixOf(employeeId),
    "Foto lokasi tidak valid. Ambil ulang.",
  );
  const info = await locationStorage().storage.getObjectInfo(
    LEAVE_LOCATION_BUCKET,
    input.photoPath,
  );
  if (!info || info.size <= 0 || info.size > LEAVE_LOCATION_PHOTO_MAX_BYTES) {
    throw new BusinessRuleError("Foto lokasi belum terunggah atau terlalu besar. Ambil ulang.");
  }
  return {
    storagePath: input.photoPath,
    latitude: input.latitude,
    longitude: input.longitude,
    accuracyM: Math.round(input.accuracyM),
    altitudeM:
      input.altitudeM === undefined || input.altitudeM === null
        ? null
        : Math.round(input.altitudeM),
    isMock: input.isMock ?? false,
    capturedAt: now,
    workDate: today,
  };
}

/**
 * Simpan foto pada pengajuan dan/atau laporan (satu baris per induk). Foto ulang menimpa baris yang sama;
 * `replacedPath` = objek lama yang dihapus pemanggil setelah commit.
 */
export async function writePhoto(
  tx: repository.LeaveTx,
  owner: { employeeId: string; companyId: string },
  parent: { leaveRequestId?: string; leaveReportId?: string },
  photo: PreparedPhoto,
): Promise<{ id: string; replacedPath: string | null }> {
  const data = {
    storagePath: photo.storagePath,
    latitude: photo.latitude,
    longitude: photo.longitude,
    accuracyM: photo.accuracyM,
    altitudeM: photo.altitudeM,
    isMock: photo.isMock,
    capturedAt: photo.capturedAt,
    workDate: new Date(`${photo.workDate}T00:00:00.000Z`),
    photoPurgedAt: null,
  };
  const existing = await repository.findLocationPhotoOf(parent, tx);
  // TM-D101: satu objek foto hanya untuk satu pengajuan/laporan (path lama tidak bisa dipakai ulang).
  if (await repository.photoPathTaken(tx, photo.storagePath, existing?.id)) throw photoTaken();
  if (existing) {
    await repository
      .updateLocationPhoto(tx, existing.id, { ...data, ...parent })
      .catch(mapPathConflict);
    return {
      id: existing.id,
      replacedPath:
        existing.storagePath !== photo.storagePath && !existing.photoPurgedAt
          ? existing.storagePath
          : null,
    };
  }
  const created = await repository
    .createLocationPhoto(tx, {
      ...data,
      ...parent,
      employeeId: owner.employeeId,
      companyId: owner.companyId,
    })
    .catch(mapPathConflict);
  return { id: created.id, replacedPath: null };
}

const photoTaken = () => new BusinessRuleError("Foto lokasi ini sudah dipakai. Ambil foto baru.");

/** TM-D101: unique index storage_path = jaring pengaman balapan dua simpan serentak → 422 yang sama. */
export function mapPathConflict(error: unknown): never {
  const e = error as { code?: string; meta?: unknown };
  if (e?.code === "P2002" && JSON.stringify(e.meta ?? "").includes("storage_path")) {
    throw photoTaken();
  }
  throw error;
}

/** Hapus objek foto lama setelah commit; gagal hapus tidak menggagalkan proses (sisa dibersihkan purge). */
export async function removeReplaced(path: string | null) {
  if (!path) return;
  await locationStorage()
    .storage.removeObjects(LEAVE_LOCATION_BUCKET, [path])
    .catch(() => undefined);
}

export type SubmitPhase = "BEFORE" | "DURING" | "AFTER";
export const phaseOf = (today: string, start: string, end: string): SubmitPhase =>
  today < start ? "BEFORE" : today > end ? "AFTER" : "DURING";

/** TM-OD4 b: di dalam masa cuti + saklar menyala + jenis wajib foto → foto harus ada sekarang (422). */
export function photoRequiredError(typeName: string) {
  return new BusinessRuleError(
    `${typeName} wajib foto lokasi selama masa cuti. Ambil foto lokasi lalu kirim lagi.`,
    [{ reason: LEAVE_LOCATION_PHOTO_REQUIRED }],
  );
}

export interface LocationPhotoState {
  /** Jenis memakai foto lokasi (TM-D66). */
  applicable: boolean;
  /** Snapshot saat diajukan/dilengkapi: saklar menyala & jenis wajib foto (TM-D73). */
  required: boolean;
  status: LeaveLocationStatus;
  capturedAt: string | null;
}

/**
 * TM-D69 + koreksi supervisor 2026-12-03: "Tidak ada" hanya bila wajib (snapshot) dan masa cuti lewat
 * tanpa foto — pengajuan lama sebelum fitur tidak ikut ditandai. Belum/Ada untuk jenis yang memakai foto.
 */
export function locationState(
  row: {
    status: string;
    endDate: Date;
    locationPhotoRequired: boolean;
    type: { requiresLocationPhoto: boolean };
    locationPhoto: { capturedAt: Date } | null;
  },
  today: string,
): LocationPhotoState {
  const applicable = row.type.requiresLocationPhoto;
  const required = row.locationPhotoRequired;
  const capturedAt = row.locationPhoto?.capturedAt.toISOString() ?? null;
  const active = row.status === "PENDING" || row.status === "APPROVED";
  const end = row.endDate.toISOString().slice(0, 10);
  let status: LeaveLocationStatus = "NOT_APPLICABLE";
  if (capturedAt) status = "PRESENT";
  else if (active && required && today > end) status = "MISSING";
  else if (active && (applicable || required) && today <= end) status = "PENDING";
  return { applicable, required, status, capturedAt };
}

const rangeLabel = (start: Date, end: Date) =>
  `${dateLabel(start.toISOString().slice(0, 10))} – ${dateLabel(end.toISOString().slice(0, 10))}`;

/** TM-D69/TM-OD4 b: HR PT diberi tahu sekali bahwa bukti lokasi tidak ada (informasi, tanpa dampak upah).
 * `true` = penanda baru saja diklaim (notifikasi dikirim sekali). */
export async function notifyLocationMissing(
  row: {
    id: string;
    employeeId: string;
    companyId: string;
    startDate: Date;
    endDate: Date;
    type: { name: string };
  },
  employeeName: string,
  now = new Date(),
): Promise<boolean> {
  const claimed = await repository.claimLocationNotice(row.id, "locationMissingNotifiedAt", now);
  if (claimed.count !== 1) return false;
  await notifyCompanyHr(
    row.companyId,
    row.employeeId,
    {
      type: "leave.location_missing",
      title: `Bukti lokasi tidak ada: ${employeeName}`,
      body: `${row.type.name} ${rangeLabel(row.startDate, row.endDate)}. Informasi saja, tanpa dampak upah.`,
      link: "/time/persetujuan-cuti",
      dedupeKey: `tm-leave-location-missing:${row.id}`,
      target: { type: "LEAVE_REQUEST", id: row.id },
    },
    now,
  );
  return true;
}

/** TM-D69: pengingat ke karyawan (hari pertama / hari terakhir cuti) bila foto belum ada. */
export function remindLocation(
  row: { id: string; employeeId: string; startDate: Date; endDate: Date; type: { name: string } },
  which: "first" | "last",
  now = new Date(),
) {
  return notifyPeople(
    [row.employeeId],
    {
      type: "leave.location_reminder",
      title:
        which === "last"
          ? "Hari terakhir: ambil foto lokasi cuti"
          : "Jangan lupa ambil foto lokasi cuti",
      body: `${row.type.name} ${rangeLabel(row.startDate, row.endDate)}: ambil foto lokasi paling lambat ${dateLabel(row.endDate.toISOString().slice(0, 10))}.`,
      link: "/time/cuti",
      dedupeKey: `tm-leave-location-${which}:${row.id}`,
      target: { type: "LEAVE_REQUEST", id: row.id },
    },
    now,
  );
}

/** TM-D72: foto lokasi dihapus mengikuti retensi selfie absen (`selfieRetentionMonths`). */
export async function purgeLeaveLocationPhotos(
  now = new Date(),
  employeeIds?: string[],
): Promise<{ purged: number }> {
  const settings = await readTimeSettings();
  const before = new Date(now);
  before.setUTCMonth(before.getUTCMonth() - settings.selfieRetentionMonths);
  const rows = await repository.expiredLocationPhotos(before, employeeIds);
  if (rows.length === 0) return { purged: 0 };
  await locationStorage().storage.removeObjects(
    LEAVE_LOCATION_BUCKET,
    rows.map((r) => r.storagePath),
  );
  await repository.markLocationPhotosPurged(
    rows.map((r) => r.id),
    now,
  );
  return { purged: rows.length };
}
