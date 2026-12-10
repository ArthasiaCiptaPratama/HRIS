import { expect } from "bun:test";
import { getPrisma } from "../../src/core/db.ts";
import { runLeaveLocationDaily } from "../../src/modules/leave/index.ts";
import { patchAttendanceSettings } from "./attendance.ts";
import type { createFakeStorage } from "./storage.ts";

type Call = (
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) => Response | Promise<Response>;

/**
 * TM-D65: semua jenis cuti/izin/sakit wajib lampiran. Unggah lampiran palsu (storage memori) milik
 * pemilik `headers` lewat endpoint asli, lalu kembalikan path-nya untuk `attachmentPath`.
 */
export function leaveDocUploader(call: Call, fake: ReturnType<typeof createFakeStorage>) {
  return async (headers: Record<string, string>) => {
    const res = await call("POST", "/leave/attachment-upload", headers, {
      contentType: "application/pdf",
    });
    if (res.status !== 200) throw new Error(`attachment-upload ${res.status}`);
    const { path } = ((await res.json()) as { data: { path: string } }).data;
    fake.putObject("leave-attachments", path, { size: 20_000, contentType: "application/pdf" });
    return path;
  };
}

/** TM-D70: unggah foto lokasi palsu (storage memori) lewat endpoint asli; kembalikan path-nya. */
export function locationPhotoUploader(call: Call, fake: ReturnType<typeof createFakeStorage>) {
  return async (headers: Record<string, string>, size = 150_000) => {
    const res = await call("POST", "/leave/location-photo-upload", headers, {
      contentType: "image/jpeg",
    });
    if (res.status !== 200) throw new Error(`location-photo-upload ${res.status}`);
    const { path } = ((await res.json()) as { data: { path: string } }).data;
    fake.putObject("leave-location-photos", path, { size, contentType: "image/jpeg" });
    return path;
  };
}

/**
 * TM-D75: jenis bawaan `codes` (harus sudah ada — panggil GET /leave-types dulu) wajib foto lokasi selama
 * test, tanpa bergantung seed lokal. Kembalikan pemulih nilai mentah semula (hanya kolom ini).
 */
export async function requireLocationPhoto(codes: string[]) {
  const prisma = getPrisma();
  const before = await prisma.leaveType.findMany({
    where: { code: { in: codes } },
    select: { id: true, requiresLocationPhoto: true },
  });
  if (before.length !== codes.length) throw new Error("jenis cuti bawaan belum ada");
  await prisma.leaveType.updateMany({
    where: { code: { in: codes } },
    data: { requiresLocationPhoto: true },
  });
  return async () => {
    for (const { id, requiresLocationPhoto } of before) {
      await prisma.leaveType.update({ where: { id }, data: { requiresLocationPhoto } });
    }
  };
}

/**
 * TM-D75: jalankan `fn` dengan Cuti tahunan wajib foto & saklar server menyala, lalu buktikan tidak ada
 * pengajuan wajib foto & cron foto lokasi tidak mengirim apa pun untuk `employeeIds` pada `at`.
 * Pengaturan & kolom jenis dipulihkan persis (nilai mentah).
 */
export async function withoutPhotoDemand(employeeIds: string[], at: Date, fn: () => Promise<void>) {
  const restoreTypes = await requireLocationPhoto(["CUTI_TAHUNAN"]);
  const restoreSwitch = await patchAttendanceSettings({ leaveLocationPhotoRequired: true });
  try {
    await fn();
    expect(
      await getPrisma().leaveRequest.count({
        where: { employeeId: { in: employeeIds }, locationPhotoRequired: true },
      }),
    ).toBe(0);
    expect(await runLeaveLocationDaily(at, employeeIds)).toEqual({
      remindedFirst: 0,
      remindedLast: 0,
      hrNotified: 0,
      skipped: false,
    });
  } finally {
    await restoreSwitch();
    await restoreTypes();
  }
}
