import { Jimp } from "jimp";

// Olah gambar JPEG/PNG (dekode → kecilkan → encode ulang; EXIF hilang, orientasi diterapkan) dengan Jimp.
// Jimp = JS murni dan sinkron: foto HP memblokir thread beberapa detik. Karena itu dipanggil lewat
// `core/image-runner.ts` (worker), bukan langsung dari modul. File ini dipakai worker DAN jalur cadangan,
// jadi hasilnya sama di kedua jalur; tidak boleh mengimpor env, DB, atau storage.

export interface ImageJob {
  bytes: Uint8Array;
  /** Sisi terpanjang hasil; gambar lebih kecil tidak dibesarkan. */
  maxSide: number;
  /** Batas ukuran hasil; null = tanpa batas (pemanggil memeriksa sendiri). */
  maxBytes: number | null;
  /** Coba PNG dulu; tidak muat → JPEG. */
  preferPng?: boolean;
  /** Kualitas JPEG yang dicoba berurutan sampai muat. */
  qualities: readonly number[];
}

export type ImageResult =
  | { status: "ok"; bytes: Uint8Array; contentType: "image/jpeg" | "image/png" }
  /** Tidak bisa didekode (rusak/melebihi batas memori dekoder). */
  | { status: "unreadable"; message: string }
  /** Terbaca, tetapi tidak ada hasil yang muat di `maxBytes`. */
  | { status: "too_large" };

export async function processImage(job: ImageJob): Promise<ImageResult> {
  let image: Awaited<ReturnType<typeof Jimp.read>>;
  try {
    image = await Jimp.read(Buffer.from(job.bytes));
  } catch (error) {
    return {
      status: "unreadable",
      message: error instanceof Error ? error.message : "gambar rusak",
    };
  }
  if (image.width > job.maxSide || image.height > job.maxSide) {
    image.scaleToFit({ w: job.maxSide, h: job.maxSide });
  }
  const fits = (bytes: Uint8Array) => job.maxBytes === null || bytes.byteLength <= job.maxBytes;
  if (job.preferPng) {
    const png = new Uint8Array(await image.getBuffer("image/png"));
    if (fits(png)) return { status: "ok", bytes: png, contentType: "image/png" };
    // PNG hasil encode ulang bisa lebih besar dari aslinya → JPEG (format yang juga diizinkan).
  }
  for (const quality of job.qualities) {
    const jpeg = new Uint8Array(await image.getBuffer("image/jpeg", { quality }));
    if (fits(jpeg)) return { status: "ok", bytes: jpeg, contentType: "image/jpeg" };
  }
  return { status: "too_large" };
}
