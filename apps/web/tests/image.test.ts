import { afterEach, describe, expect, it, vi } from "vitest";
import {
  centerCrop,
  DOCUMENT_IMAGE_INPUT_MAX_BYTES,
  fitWithin,
  ImageProcessingError,
  prepareDocumentFile,
} from "@/lib/image";

// D-037: potong & kecilkan pas foto profil (dipindah dari test Print data .xlsx, 2026-10-19).
describe("centerCrop & fitWithin (foto 3:4)", () => {
  it("potong tengah lanskap & potret ke 3:4", () => {
    expect(centerCrop(1600, 900, 3 / 4)).toEqual({ sx: 463, sy: 0, sw: 675, sh: 900 });
    expect(centerCrop(600, 1200, 3 / 4)).toEqual({ sx: 0, sy: 200, sw: 600, sh: 800 });
    expect(centerCrop(300, 400, 3 / 4)).toEqual({ sx: 0, sy: 0, sw: 300, sh: 400 });
    expect(() => centerCrop(0, 10, 1)).toThrow(ImageProcessingError);
  });

  it("diperkecil agar muat, tidak pernah diperbesar", () => {
    expect(fitWithin(1350, 1800, { width: 600, height: 800 })).toEqual({ width: 600, height: 800 });
    expect(fitWithin(300, 400, { width: 600, height: 800 })).toEqual({ width: 300, height: 400 });
  });
});

// ONB-D7: gambar dokumen digambar ulang ke JPEG (tanpa EXIF) sebelum diunggah.
describe("prepareDocumentFile", () => {
  const restore: (() => void)[] = [];
  afterEach(() => {
    for (const r of restore.splice(0)) r();
    vi.restoreAllMocks();
  });

  function stubCanvas(width: number, height: number) {
    const drawn: number[][] = [];
    const bitmap = { width, height, close: vi.fn() };
    const original = globalThis.createImageBitmap;
    globalThis.createImageBitmap = vi.fn(async () => bitmap) as never;
    restore.push(() => {
      globalThis.createImageBitmap = original;
    });
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue({
      fillRect: () => undefined,
      drawImage: (_b: unknown, x: number, y: number, w: number, h: number) =>
        drawn.push([x, y, w, h]),
    } as never);
    vi.spyOn(canvas, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["jpeg"], { type: "image/jpeg" })),
    );
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) =>
      tag === "canvas" ? canvas : create(tag),
    );
    return { drawn, bitmap };
  }

  it("PDF dikembalikan apa adanya", async () => {
    const pdf = new File(["%PDF-1.4"], "ktp.pdf", { type: "application/pdf" });
    expect(await prepareDocumentFile(pdf)).toBe(pdf);
  });

  it("JPG → JPEG baru (nama .jpg), sisi terpanjang dibatasi 3000 px, bitmap ditutup", async () => {
    const { drawn, bitmap } = stubCanvas(6000, 4000);
    const photo = new File(["x"], "ktp kamera.PNG", { type: "image/png" });
    const result = await prepareDocumentFile(photo);
    expect(result).not.toBe(photo);
    expect(result.type).toBe("image/jpeg");
    expect(result.name).toBe("ktp kamera.jpg");
    expect(drawn).toEqual([[0, 0, 3000, 2000]]);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("jenis dokumen tanpa JPEG → gambar tidak dikonversi", async () => {
    const png = new File(["x"], "scan.png", { type: "image/png" });
    expect(await prepareDocumentFile(png, ["image/png", "application/pdf"])).toBe(png);
  });

  it("gambar tidak terbaca → file asli (server yang menolak)", async () => {
    const original = globalThis.createImageBitmap;
    globalThis.createImageBitmap = vi.fn(async () => {
      throw new Error("decode");
    }) as never;
    restore.push(() => {
      globalThis.createImageBitmap = original;
    });
    const broken = new File(["x"], "rusak.jpg", { type: "image/jpeg" });
    expect(await prepareDocumentFile(broken)).toBe(broken);
  });

  it("gambar mentah > 15 MB ditolak", async () => {
    const big = new File(["x"], "besar.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: DOCUMENT_IMAGE_INPUT_MAX_BYTES + 1 });
    await expect(prepareDocumentFile(big)).rejects.toThrow("Ukuran gambar maksimal 15 MB.");
  });
});
