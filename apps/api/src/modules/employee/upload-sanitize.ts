// ONB-D7 (W2a): pemeriksaan isi unggahan di server. Browser mengunggah langsung ke Storage lewat URL
// bertanda tangan, jadi tipe file yang diklaim browser tidak dipercaya:
// - jenis file ditentukan dari byte awal (magic-byte), bukan dari klaim browser/nama file;
// - JPEG/PNG didekode lalu di-encode ulang (orientasi EXIF diterapkan, EXIF/GPS/komentar hilang) dan
//   disimpan di path baru; objek mentah dihapus setelah baris DB tersimpan (commit) atau saat gagal;
// - WebP (foto profil) tidak bisa didekode Jimp → struktur RIFF diperiksa dan chunk EXIF/XMP dibuang;
// - PDF cukup magic-byte (K5).
import { createHash } from "node:crypto";
import { Jimp } from "jimp";
import { BusinessRuleError, ConflictError } from "../../core/errors.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import { findDocumentByStoragePath } from "./document.repository.ts";
import { sniffMime } from "./import-attachment-files.ts";

export interface UploadRules {
  /** Tipe yang diizinkan (hasil sniff). */
  allowed: readonly string[];
  maxBytes: number;
  /** Sisi terpanjang hasil encode ulang (gambar lebih besar dikecilkan). */
  maxSide: number;
  /** Batas lebar × tinggi sebelum didekode (memori fungsi serverless). */
  maxPixels: number;
  /** Foto profil: selalu JPEG. Dokumen: format asal dipertahankan bila muat. */
  forceJpeg?: boolean;
  messages: { missing: string; invalid: string };
  /**
   * Path sudah dipakai baris DB? Dicek SEBELUM unduh/dekode untuk setiap path turunan yang mungkin:
   * unggahan yang sama sudah tersimpan → objek mentah dibuang + 409 tanpa kerja berat (token unggah
   * bisa dipakai ulang ±2 jam). Juga dicek ulang saat rollback agar objek milik baris lain tidak dihapus.
   */
  isClaimed?: (path: string) => Promise<boolean>;
}

export interface SanitizedUpload {
  path: string;
  contentType: string;
  size: number;
  /** Path objek berbeda dari unggahan mentah (gambar di-encode ulang). */
  rewritten: boolean;
  /** Setelah baris DB tersimpan: hapus objek mentah (bila diganti). Gagal hapus diabaikan. */
  commit(): Promise<void>;
  /** Simpan gagal: hapus hasil olahan (bila ada). Objek mentah tetap urusan pemanggil. */
  rollback(): Promise<void>;
}

const EXTENSION: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
/** Batas piksel sebelum didekode (RGBA 4 byte/piksel: 25 MP ≈ 100 MB, 16 MP ≈ 64 MB). */
export const DOCUMENT_MAX_PIXELS = 25_000_000;
export const PHOTO_MAX_PIXELS = 16_000_000;

async function removeQuietly(storage: StorageAdmin, bucket: string, path: string) {
  await storage.removeObjects(bucket, [path]).catch(() => undefined);
}

/**
 * Path hasil olahan diturunkan dari path mentah (bukan acak): konfirmasi ganda untuk unggahan yang
 * sama menghasilkan path yang sama, jadi tetap tertahan constraint unik `storage_path` di DB.
 * Bentuknya UUID + ekstensi seperti path dari endpoint upload-url (lolos assertOwnedPath).
 */
export function derivedPath(path: string, contentType: string): string {
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  const h = createHash("sha256").update(`onb-d7:${path}`).digest("hex");
  const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
  return `${dir}${uuid}.${EXTENSION[contentType]}`;
}

/**
 * Lebar × tinggi dari header JPEG/PNG tanpa mendekode piksel; null bila header tidak terbaca atau
 * PNG berkedalaman > 8 bit per kanal (memori dekode berlipat; dokumen/foto tidak memerlukannya).
 */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (sniffMime(bytes) === "image/png") {
    if (bytes.byteLength < 25) return null;
    if ((bytes[24] ?? 0) > 8) return null;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  let offset = 2;
  while (offset + 9 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) return null;
    // Byte pengisi 0xFF sebelum marker diperbolehkan spesifikasi JPEG.
    while (bytes[offset + 1] === 0xff && offset + 9 < bytes.byteLength) offset += 1;
    const marker = bytes[offset + 1] ?? 0;
    // SOF0–SOF15 kecuali DHT (C4), JPG (C8), DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

async function reencode(
  bytes: Uint8Array,
  mime: "image/jpeg" | "image/png",
  rules: UploadRules,
): Promise<{ bytes: Uint8Array; contentType: "image/jpeg" | "image/png" } | null> {
  const size = imageDimensions(bytes);
  if (!size || size.width <= 0 || size.height <= 0 || size.width * size.height > rules.maxPixels) {
    return null;
  }
  let image: Awaited<ReturnType<typeof Jimp.read>>;
  try {
    image = await Jimp.read(Buffer.from(bytes));
  } catch {
    return null;
  }
  if (image.width > rules.maxSide || image.height > rules.maxSide) {
    image.scaleToFit({ w: rules.maxSide, h: rules.maxSide });
  }
  if (mime === "image/png" && !rules.forceJpeg) {
    const png = new Uint8Array(await image.getBuffer("image/png"));
    if (png.byteLength <= rules.maxBytes) return { bytes: png, contentType: "image/png" };
    // PNG hasil encode ulang bisa lebih besar dari aslinya → JPEG (format yang juga diizinkan).
  }
  for (const quality of [88, 75, 60]) {
    const jpeg = new Uint8Array(await image.getBuffer("image/jpeg", { quality }));
    if (jpeg.byteLength <= rules.maxBytes) return { bytes: jpeg, contentType: "image/jpeg" };
  }
  return null;
}

/** Chunk WebP yang dipertahankan (gambar, alfa, animasi, profil warna); selebihnya dibuang. */
const WEBP_KEPT_CHUNKS = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

/**
 * WebP: validasi rangkaian chunk RIFF lalu pertahankan hanya chunk gambar (EXIF, XMP, dan chunk tak
 * dikenal dibuang; flag EXIF/XMP VP8X ikut dibersihkan). null bila struktur tidak valid.
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array | null {
  const ascii = (from: number) => String.fromCharCode(...bytes.subarray(from, from + 4));
  if (bytes.byteLength < 20 || ascii(0) !== "RIFF" || ascii(8) !== "WEBP") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = 8 + view.getUint32(4, true);
  if (riffEnd > bytes.byteLength) return null;
  const kept: Uint8Array[] = [];
  let offset = 12;
  let first = true;
  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) return null;
    const fourcc = ascii(offset);
    const size = view.getUint32(offset + 4, true);
    const dataEnd = offset + 8 + size;
    if (dataEnd > riffEnd) return null;
    if (first && !["VP8 ", "VP8L", "VP8X"].includes(fourcc)) return null;
    first = false;
    if (WEBP_KEPT_CHUNKS.has(fourcc)) {
      // Byte padding (ukuran ganjil) ditulis ulang sebagai 0.
      const chunk = new Uint8Array(8 + size + (size % 2));
      chunk.set(bytes.subarray(offset, dataEnd));
      if (fourcc === "VP8X" && size > 0) chunk[8] = (chunk[8] ?? 0) & ~0x0c;
      kept.push(chunk);
    }
    offset = dataEnd + (size % 2);
  }
  if (first) return null;
  const body = kept.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(12 + body);
  out.set(bytes.subarray(0, 12));
  new DataView(out.buffer).setUint32(4, 4 + body, true);
  let at = 12;
  for (const c of kept) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * Periksa & bersihkan objek yang diunggah browser ke `bucket/path`. Gagal → objek mentah dihapus
 * (lewat `discardRaw`, supaya pemanggil bisa melindungi path yang sudah dipakai dokumen lain) lalu
 * BusinessRuleError. Berhasil → path/tipe/ukuran yang harus disimpan ke DB.
 */
export async function sanitizeUpload(
  storage: StorageAdmin,
  bucket: string,
  path: string,
  rules: UploadRules,
  discardRaw: () => Promise<void> = () => removeQuietly(storage, bucket, path),
): Promise<SanitizedUpload> {
  const reject = async (): Promise<never> => {
    await discardRaw();
    throw new BusinessRuleError(rules.messages.invalid);
  };
  const info = await storage.getObjectInfo(bucket, path);
  if (!info) throw new BusinessRuleError(rules.messages.missing);
  // Unggahan yang sama sudah tersimpan (konfirmasi ulang/token dipakai ulang) → 409 tanpa unduh/dekode.
  if (rules.isClaimed) {
    const isClaimed = rules.isClaimed;
    const candidates = rules.allowed.filter((t) => EXTENSION[t]).map((t) => derivedPath(path, t));
    const claimed = await Promise.all(candidates.map((c) => isClaimed(c)));
    if (claimed.some(Boolean)) {
      await discardRaw();
      throw new ConflictError("File sudah digunakan oleh dokumen lain. Unggah file baru.");
    }
  }
  if (info.size <= 0 || info.size > rules.maxBytes) return reject();
  const raw = await storage.downloadObject(bucket, path);
  if (!raw) throw new BusinessRuleError(rules.messages.missing);
  if (raw.byteLength <= 0 || raw.byteLength > rules.maxBytes) return reject();
  const mime = sniffMime(raw);
  if (!rules.allowed.includes(mime)) return reject();

  // Dipakai apa adanya hanya bila tipe tersimpan & ekstensi path cocok dengan isi; selain itu isinya
  // disalin ke path turunan dengan tipe yang benar (Storage tidak menyajikan PDF sebagai image/jpeg).
  const keep = (contentType: string): SanitizedUpload | null =>
    info.contentType === contentType && path.endsWith(`.${EXTENSION[contentType]}`)
      ? {
          path,
          contentType,
          size: raw.byteLength,
          rewritten: false,
          commit: async () => undefined,
          rollback: async () => undefined,
        }
      : null;
  let clean: { bytes: Uint8Array; contentType: string } | null;
  if (mime === "application/pdf") {
    clean = { bytes: raw, contentType: mime };
    const kept = keep(mime);
    if (kept) return kept;
  } else if (mime === "image/webp") {
    const stripped = stripWebpMetadata(raw);
    clean = stripped ? { bytes: stripped, contentType: mime } : null;
    const kept = clean && clean.bytes.byteLength === raw.byteLength ? keep(mime) : null;
    if (kept) return kept;
  } else if (mime === "image/jpeg" || mime === "image/png") {
    clean = await reencode(raw, mime, rules);
  } else {
    clean = null;
  }
  if (!clean || !rules.allowed.includes(clean.contentType)) return reject();

  const target = derivedPath(path, clean.contentType);
  // Ditimpa (upsert): isinya deterministik dari objek mentah yang sama, jadi sisa konfirmasi yang
  // terputus atau konfirmasi paralel menulis isi setara; constraint unik DB yang menahan baris ganda.
  await storage.uploadObject(bucket, target, clean.bytes, clean.contentType, { upsert: true });
  return {
    path: target,
    contentType: clean.contentType,
    size: clean.bytes.byteLength,
    rewritten: true,
    commit: () => removeQuietly(storage, bucket, path),
    rollback: async () => {
      // Konfirmasi paralel bisa sudah menyimpan baris dengan path ini → jangan dihapus.
      if (rules.isClaimed && (await rules.isClaimed(target).catch(() => true))) return;
      await removeQuietly(storage, bucket, target);
    },
  };
}

/** Sisi terpanjang gambar dokumen (KTP/KK/ijazah tetap terbaca). */
const DOCUMENT_MAX_SIDE = 3000;

export function documentUploadRules(
  allowed: readonly string[],
  maxBytes: number,
  invalid = "Dokumen harus PDF, JPG, atau PNG maksimal 5 MB.",
): UploadRules {
  return {
    allowed,
    maxBytes,
    maxSide: DOCUMENT_MAX_SIDE,
    maxPixels: DOCUMENT_MAX_PIXELS,
    messages: { missing: "Dokumen belum terunggah. Coba unggah ulang.", invalid },
    isClaimed: async (target) => (await findDocumentByStoragePath(target)) !== null,
  };
}
