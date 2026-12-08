import { Jimp } from "jimp";
import type { StorageAdmin, StoredObjectInfo } from "../../src/core/storage.ts";

/**
 * ONB-D7: isi bawaan bila test hanya memberi info (tipe + ukuran) — PDF sungguhan diberi padding ke
 * ukuran yang diklaim, gambar = PNG/JPEG kecil yang bisa dibaca Jimp, tipe lain = teks biasa.
 */
export async function sampleBytes(contentType: string | null, size = 1024): Promise<Uint8Array> {
  if (contentType === "application/pdf") {
    const head = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
    const bytes = new Uint8Array(Math.max(size, head.byteLength));
    bytes.fill(0x20);
    bytes.set(head);
    return bytes;
  }
  if (contentType === "image/png" || contentType === "image/jpeg") {
    const image = new Jimp({ width: 8, height: 8, color: 0x3366ccff });
    return new Uint8Array(await image.getBuffer(contentType));
  }
  if (contentType === "image/webp") return webpSample();
  return new TextEncoder().encode("bukan file yang diizinkan");
}

/** WebP lossless 1×1 minimal (RIFF + VP8L) — cukup untuk cek struktur, tidak didekode. */
export function webpSample(extraChunks: { fourcc: string; data: Uint8Array }[] = []): Uint8Array {
  const vp8l = new Uint8Array([0x2f, 0x00, 0x00, 0x00, 0x00, 0x88, 0x88, 0x08, 0x08, 0x00]);
  const chunks: Uint8Array[] = [];
  const pushChunk = (fourcc: string, data: Uint8Array) => {
    const header = new Uint8Array(8);
    header.set(new TextEncoder().encode(fourcc));
    new DataView(header.buffer).setUint32(4, data.byteLength, true);
    chunks.push(header, data);
    if (data.byteLength % 2) chunks.push(new Uint8Array(1));
  };
  if (extraChunks.length) {
    // VP8X: flag EXIF (0x08) / XMP (0x04) + kanvas 1×1.
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | 0x04;
    pushChunk("VP8X", vp8x);
  }
  pushChunk("VP8L", vp8l);
  for (const c of extraChunks) pushChunk(c.fourcc, c.data);
  const body = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(12 + body);
  out.set(new TextEncoder().encode("RIFF"));
  new DataView(out.buffer).setUint32(4, 4 + body, true);
  out.set(new TextEncoder().encode("WEBP"), 8);
  let offset = 12;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Storage palsu (D-037): objek disimpan di memori, tidak pernah menghubungi Supabase (PROMPT §10). */
export function createFakeStorage() {
  const objects = new Map<string, StoredObjectInfo>(); // "bucket/path" → info
  const contents = new Map<string, Uint8Array>(); // "bucket/path" → isi (bila diberikan)
  const uploadUrls: string[] = [];
  const removed: string[] = [];
  const uploaded: { key: string; contentType: string; size: number }[] = [];
  /** ONB-D7: jumlah unduhan (untuk memastikan konfirmasi ulang tidak mengunduh/mendekode). */
  const downloads: string[] = [];
  const key = (bucket: string, path: string) => `${bucket}/${path}`;

  const storage: StorageAdmin = {
    async createSignedUploadUrl(bucket, path) {
      uploadUrls.push(key(bucket, path));
      return { signedUrl: `https://storage.test/upload/${key(bucket, path)}`, token: "tok", path };
    },
    async createSignedUrls(bucket, paths) {
      const result = new Map<string, string>();
      for (const path of paths) {
        if (objects.has(key(bucket, path))) {
          result.set(path, `https://storage.test/sign/${key(bucket, path)}?token=x`);
        }
      }
      return result;
    },
    async getObjectInfo(bucket, path) {
      return objects.get(key(bucket, path)) ?? null;
    },
    async downloadObject(bucket, path) {
      downloads.push(key(bucket, path));
      const info = objects.get(key(bucket, path));
      if (!info) return null;
      return contents.get(key(bucket, path)) ?? sampleBytes(info.contentType, info.size);
    },
    async removeObjects(bucket, paths) {
      for (const path of paths) {
        objects.delete(key(bucket, path));
        contents.delete(key(bucket, path));
        removed.push(key(bucket, path));
      }
    },
    async uploadObject(bucket, path, bytes, contentType, options) {
      if (objects.has(key(bucket, path)) && !options?.upsert) throw new Error("object exists");
      objects.set(key(bucket, path), { size: bytes.byteLength, contentType });
      contents.set(key(bucket, path), bytes);
      uploaded.push({ key: key(bucket, path), contentType, size: bytes.byteLength });
    },
    async ensurePrivateBucket() {
      return "created";
    },
  };

  return {
    storage,
    uploadUrls,
    removed,
    downloads,
    /** D-060: unggahan dari server (lampiran Import). */
    uploaded,
    /**
     * Mensimulasikan browser yang sudah mengunggah ke signed upload URL. Tanpa `bytes`, isi dibuat
     * dari `info.contentType` (lihat sampleBytes).
     */
    putObject(bucket: string, path: string, info: StoredObjectInfo, bytes?: Uint8Array) {
      objects.set(key(bucket, path), info);
      if (bytes) contents.set(key(bucket, path), bytes);
      else contents.delete(key(bucket, path));
    },
    /** Isi objek yang tersimpan (hasil unggah server), untuk diperiksa test. */
    bytesOf(bucket: string, path: string) {
      return contents.get(key(bucket, path)) ?? null;
    },
    has(bucket: string, path: string) {
      return objects.has(key(bucket, path));
    },
  };
}
