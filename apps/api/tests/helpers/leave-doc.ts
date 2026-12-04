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
