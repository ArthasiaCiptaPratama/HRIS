// ONB-D7 (W2a): sanitasi unggahan di server — magic-byte, encode ulang tanpa EXIF, WebP, path turunan.
// Murni storage palsu; tidak menyentuh DB.
import { describe, expect, test } from "bun:test";
import { Jimp } from "jimp";
import { AppError } from "../../../src/core/errors.ts";
import {
  derivedPath,
  documentUploadRules,
  imageDimensions,
  PHOTO_MAX_PIXELS,
  sanitizeUpload,
  stripWebpMetadata,
  type UploadRules,
} from "../../../src/modules/employee/upload-sanitize.ts";
import { createFakeStorage, webpSample } from "../../helpers/storage.ts";

const BUCKET = "employee-documents";
const DIR = "employees/00000000-0000-4000-8000-000000000001/documents/";
const MB = 1024 * 1024;
const DOC_RULES = documentUploadRules(["application/pdf", "image/jpeg", "image/png"], 5 * MB);
const NO_CLAIM: UploadRules = { ...DOC_RULES, isClaimed: undefined };
const PHOTO_RULES: UploadRules = {
  allowed: ["image/jpeg", "image/png", "image/webp"],
  maxBytes: 2 * MB,
  maxSide: 1024,
  maxPixels: PHOTO_MAX_PIXELS,
  forceJpeg: true,
  messages: { missing: "Foto belum terunggah.", invalid: "Foto tidak valid." },
};
const enc = new TextEncoder();

const rawPath = (ext: string) => `${DIR}${crypto.randomUUID()}.${ext}`;

async function jpeg(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(
    await new Jimp({ width, height, color: 0xcc3333ff }).getBuffer("image/jpeg"),
  );
}

/** JPEG + segmen APP1 EXIF: Orientation (0x0112) + teks "GPS-RAHASIA" yang harus hilang. */
function withExif(bytes: Uint8Array, orientation: number): Uint8Array {
  const tiff = new Uint8Array(8 + 2 + 12 + 4);
  const t = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d, 0x00, 0x2a]); // big-endian TIFF
  t.setUint32(4, 8);
  t.setUint16(8, 1); // satu entri IFD
  t.setUint16(10, 0x0112);
  t.setUint16(12, 3); // SHORT
  t.setUint32(14, 1);
  t.setUint16(18, orientation);
  t.setUint32(22, 0);
  const marker = enc.encode("GPS-RAHASIA");
  const payload = new Uint8Array(6 + tiff.byteLength + marker.byteLength);
  payload.set(enc.encode("Exif\0\0"));
  payload.set(tiff, 6);
  payload.set(marker, 6 + tiff.byteLength);
  const segment = new Uint8Array(4 + payload.byteLength);
  segment.set([0xff, 0xe1]);
  new DataView(segment.buffer).setUint16(2, payload.byteLength + 2);
  segment.set(payload, 4);
  const out = new Uint8Array(bytes.byteLength + segment.byteLength);
  out.set(bytes.subarray(0, 2)); // SOI
  out.set(segment, 2);
  out.set(bytes.subarray(2), 2 + segment.byteLength);
  return out;
}

const contains = (haystack: Uint8Array, needle: string) =>
  Buffer.from(haystack).includes(Buffer.from(needle));

async function rejected(promise: Promise<unknown>): Promise<AppError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

describe("sanitizeUpload — dokumen", () => {
  test("PDF asli dipakai apa adanya (path sama, tidak ada unggah ulang)", async () => {
    const fake = createFakeStorage();
    const path = rawPath("pdf");
    fake.putObject(BUCKET, path, { size: 2048, contentType: "application/pdf" });
    const result = await sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES);
    expect(result).toMatchObject({ path, contentType: "application/pdf", rewritten: false });
    expect(fake.uploaded).toHaveLength(0);
    await result.commit();
    expect(fake.has(BUCKET, path)).toBe(true);
  });

  test("klaim PDF tapi isinya HTML → ditolak 422 & objek mentah dihapus", async () => {
    const fake = createFakeStorage();
    const path = rawPath("pdf");
    const html = enc.encode("<html><script>alert(1)</script></html>");
    fake.putObject(BUCKET, path, { size: html.byteLength, contentType: "application/pdf" }, html);
    const error = await rejected(sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES));
    expect(error.status).toBe(422);
    expect(error.message).toBe("Dokumen harus PDF, JPG, atau PNG maksimal 5 MB.");
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("klaim PNG tapi isinya WebP (tidak diizinkan untuk dokumen) → ditolak", async () => {
    const fake = createFakeStorage();
    const path = rawPath("png");
    const webp = webpSample();
    fake.putObject(BUCKET, path, { size: webp.byteLength, contentType: "image/png" }, webp);
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES));
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("JPEG ber-EXIF: di-encode ulang tanpa EXIF, orientasi diterapkan, path turunan", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const bytes = withExif(await jpeg(40, 20), 6); // 6 = putar 90° searah jarum jam
    expect(contains(bytes, "GPS-RAHASIA")).toBe(true);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);

    const result = await sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES);
    expect(result.rewritten).toBe(true);
    expect(result.path).toBe(derivedPath(path, "image/jpeg"));
    expect(result.path.startsWith(DIR)).toBe(true);
    expect(result.contentType).toBe("image/jpeg");
    const clean = fake.bytesOf(BUCKET, result.path);
    expect(clean).not.toBeNull();
    expect(contains(clean as Uint8Array, "Exif")).toBe(false);
    expect(contains(clean as Uint8Array, "GPS-RAHASIA")).toBe(false);
    expect(result.size).toBe((clean as Uint8Array).byteLength);
    const decoded = await Jimp.read(Buffer.from(clean as Uint8Array));
    expect([decoded.width, decoded.height]).toEqual([20, 40]);
    // Mentah baru dihapus setelah commit (baris DB tersimpan).
    expect(fake.has(BUCKET, path)).toBe(true);
    await result.commit();
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("rollback menghapus hasil olahan, mentah tetap (urusan pemanggil)", async () => {
    const fake = createFakeStorage();
    const path = rawPath("png");
    fake.putObject(BUCKET, path, { size: 500, contentType: "image/png" });
    const result = await sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES);
    expect(result.contentType).toBe("image/png");
    expect(fake.has(BUCKET, result.path)).toBe(true);
    await result.rollback();
    expect(fake.has(BUCKET, result.path)).toBe(false);
    expect(fake.has(BUCKET, path)).toBe(true);
  });

  test("gambar besar dikecilkan ke sisi terpanjang aturan", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const bytes = await jpeg(1200, 300);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);
    const result = await sanitizeUpload(fake.storage, BUCKET, path, { ...DOC_RULES, maxSide: 600 });
    const decoded = await Jimp.read(Buffer.from(fake.bytesOf(BUCKET, result.path) as Uint8Array));
    expect([decoded.width, decoded.height]).toEqual([600, 150]);
  });

  test("header PNG mengaku resolusi raksasa → ditolak tanpa didekode", async () => {
    const fake = createFakeStorage();
    const path = rawPath("png");
    const bytes = new Uint8Array(await new Jimp({ width: 4, height: 4 }).getBuffer("image/png"));
    const view = new DataView(bytes.buffer);
    view.setUint32(16, 50_000);
    view.setUint32(20, 50_000);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/png" }, bytes);
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES));
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("JPEG rusak (magic-byte benar, isi sampah) → ditolak", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 1, 2, 3, 4, 5]);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES));
  });

  test("ukuran melebihi batas (info) → ditolak tanpa diunduh", async () => {
    const fake = createFakeStorage();
    const path = rawPath("pdf");
    fake.putObject(BUCKET, path, { size: 6 * MB, contentType: "application/pdf" });
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES));
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("objek belum ada → pesan 'belum terunggah'", async () => {
    const fake = createFakeStorage();
    const error = await rejected(sanitizeUpload(fake.storage, BUCKET, rawPath("pdf"), DOC_RULES));
    expect(error.message).toBe("Dokumen belum terunggah. Coba unggah ulang.");
  });

  test("tanpa isClaimed: path turunan yang sudah ada ditimpa (upsert, isi deterministik)", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const bytes = await jpeg(10, 10);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);
    const first = await sanitizeUpload(fake.storage, BUCKET, path, NO_CLAIM);
    const firstBytes = fake.bytesOf(BUCKET, first.path);
    const second = await sanitizeUpload(fake.storage, BUCKET, path, NO_CLAIM);
    expect(second.path).toBe(first.path);
    expect(fake.bytesOf(BUCKET, second.path)).toEqual(firstBytes);
  });

  test("unggahan yang path turunannya sudah diklaim → 409 & mentah dibuang TANPA unduh/dekode", async () => {
    const fake = createFakeStorage();
    const path = rawPath("png");
    fake.putObject(BUCKET, path, { size: 5 * MB, contentType: "image/png" });
    const claimedPath = derivedPath(path, "image/jpeg");
    const rules = { ...DOC_RULES, isClaimed: async (p: string) => p === claimedPath };
    const error = await rejected(sanitizeUpload(fake.storage, BUCKET, path, rules));
    expect(error.status).toBe(409);
    expect(fake.downloads).toHaveLength(0);
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("rollback tidak menghapus objek turunan yang sudah diklaim baris lain", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const bytes = await jpeg(10, 10);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);
    let claimed = false;
    const rules = { ...DOC_RULES, isClaimed: async () => claimed };
    const result = await sanitizeUpload(fake.storage, BUCKET, path, rules);
    claimed = true; // konfirmasi paralel menyimpan baris lebih dulu
    await result.rollback();
    expect(fake.has(BUCKET, result.path)).toBe(true);
  });

  test("PNG 16 bit per kanal → ditolak sebelum didekode", async () => {
    const fake = createFakeStorage();
    const path = rawPath("png");
    const bytes = new Uint8Array(await new Jimp({ width: 4, height: 4 }).getBuffer("image/png"));
    bytes[24] = 16;
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/png" }, bytes);
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES));
    expect(fake.has(BUCKET, path)).toBe(false);
  });

  test("batas piksel per aturan: 20 MP lolos cek header dokumen, ditolak untuk foto", () => {
    expect(20_000_000 <= DOC_RULES.maxPixels).toBe(true);
    expect(20_000_000 > PHOTO_RULES.maxPixels).toBe(true);
  });

  test("PDF di path .jpg berklaim image/jpeg → disalin ke path .pdf turunan bertipe PDF", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const pdf = enc.encode("%PDF-1.4\n%%EOF\n");
    fake.putObject(BUCKET, path, { size: pdf.byteLength, contentType: "image/jpeg" }, pdf);
    const result = await sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES);
    expect(result).toMatchObject({ contentType: "application/pdf", rewritten: true });
    expect(result.path).toBe(derivedPath(path, "application/pdf"));
    expect(result.path.endsWith(".pdf")).toBe(true);
    expect(fake.uploaded.at(-1)).toMatchObject({ contentType: "application/pdf" });
  });

  test("objek turunan sisa konfirmasi terputus (tidak dipakai) → ditimpa, bukan 409", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    const bytes = await jpeg(10, 10);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);
    const rules = { ...DOC_RULES, isClaimed: async () => false };
    await sanitizeUpload(fake.storage, BUCKET, path, rules);
    const result = await sanitizeUpload(fake.storage, BUCKET, path, rules);
    expect(fake.has(BUCKET, result.path)).toBe(true);
    // Sudah diklaim baris DB → 409 sebelum unduh.
    const claimed = { ...DOC_RULES, isClaimed: async () => true };
    expect((await rejected(sanitizeUpload(fake.storage, BUCKET, path, claimed))).status).toBe(409);
  });

  test("JPEG dengan byte pengisi 0xFF sebelum marker tetap terbaca", () => {
    const sof = [
      0xff, 0xff, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x40, 0x03, 0, 0, 0, 0,
    ];
    const bytes = new Uint8Array([0xff, 0xd8, ...sof, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageDimensions(bytes)).toEqual({ width: 64, height: 32 });
  });

  test("BMP yang menyamar punya header JPEG berukuran kecil tidak dipercaya", () => {
    // "BM" + SOF0 palsu 64 × 32; ukuran BMP sebenarnya (byte 18–25) 50.000 × 50.000.
    const bytes = new Uint8Array(64);
    bytes.set([0x42, 0x4d, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x40, 0x03]);
    new DataView(bytes.buffer).setUint32(18, 50_000, true);
    new DataView(bytes.buffer).setUint32(22, 50_000, true);
    expect(imageDimensions(bytes)).toBeNull();
  });

  test("discardRaw pemanggil dipakai saat menolak (mis. path milik dokumen lain tidak dihapus)", async () => {
    const fake = createFakeStorage();
    const path = rawPath("pdf");
    fake.putObject(BUCKET, path, { size: 10, contentType: "text/plain" });
    let called = 0;
    await rejected(
      sanitizeUpload(fake.storage, BUCKET, path, DOC_RULES, async () => {
        called += 1;
      }),
    );
    expect(called).toBe(1);
    expect(fake.has(BUCKET, path)).toBe(true);
  });
});

describe("sanitizeUpload — foto profil", () => {
  test("PNG → JPEG (forceJpeg) di path .jpg turunan", async () => {
    const fake = createFakeStorage();
    const path = rawPath("png");
    fake.putObject(BUCKET, path, { size: 500, contentType: "image/png" });
    const result = await sanitizeUpload(fake.storage, BUCKET, path, PHOTO_RULES);
    expect(result.contentType).toBe("image/jpeg");
    expect(result.path).toBe(derivedPath(path, "image/jpeg"));
    expect(result.path.endsWith(".jpg")).toBe(true);
  });

  test("WebP tanpa metadata dipakai apa adanya", async () => {
    const fake = createFakeStorage();
    const path = rawPath("webp");
    fake.putObject(BUCKET, path, { size: 100, contentType: "image/webp" });
    const result = await sanitizeUpload(fake.storage, BUCKET, path, PHOTO_RULES);
    expect(result).toMatchObject({ path, contentType: "image/webp", rewritten: false });
  });

  test("WebP ber-EXIF/XMP → chunk dibuang, flag VP8X dibersihkan, path turunan", async () => {
    const fake = createFakeStorage();
    const path = rawPath("webp");
    const bytes = webpSample([
      { fourcc: "EXIF", data: enc.encode("GPS-RAHASIA") },
      { fourcc: "XMP ", data: enc.encode("<x:xmpmeta/>") },
    ]);
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/webp" }, bytes);
    const result = await sanitizeUpload(fake.storage, BUCKET, path, PHOTO_RULES);
    expect(result.rewritten).toBe(true);
    expect(result.path).toBe(derivedPath(path, "image/webp"));
    const clean = fake.bytesOf(BUCKET, result.path) as Uint8Array;
    expect(contains(clean, "GPS-RAHASIA")).toBe(false);
    expect(contains(clean, "xmpmeta")).toBe(false);
    expect((clean[20] ?? 0) & 0x0c).toBe(0); // flag EXIF/XMP di VP8X
    const view = new DataView(clean.buffer, clean.byteOffset);
    expect(view.getUint32(4, true)).toBe(clean.byteLength - 8);
  });

  test("WebP: chunk tak dikenal dibuang, ICCP dipertahankan", () => {
    const bytes = webpSample([
      { fourcc: "ICCP", data: enc.encode("profil") },
      { fourcc: "ZZZZ", data: enc.encode("<script>muatan</script>") },
    ]);
    const clean = stripWebpMetadata(bytes) as Uint8Array;
    expect(contains(clean, "profil")).toBe(true);
    expect(contains(clean, "muatan")).toBe(false);
    expect(contains(clean, "ZZZZ")).toBe(false);
  });

  test("WebP dengan ukuran chunk melampaui file → ditolak", async () => {
    const bytes = webpSample();
    new DataView(bytes.buffer).setUint32(16, 9999, true);
    expect(stripWebpMetadata(bytes)).toBeNull();
    const fake = createFakeStorage();
    const path = rawPath("webp");
    fake.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/webp" }, bytes);
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, PHOTO_RULES));
  });

  test("PDF sebagai foto → ditolak", async () => {
    const fake = createFakeStorage();
    const path = rawPath("jpg");
    fake.putObject(BUCKET, path, { size: 300, contentType: "image/jpeg" }, enc.encode("%PDF-1.4"));
    await rejected(sanitizeUpload(fake.storage, BUCKET, path, PHOTO_RULES));
  });
});
