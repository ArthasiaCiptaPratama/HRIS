import { afterEach, describe, expect, test } from "bun:test";
import { Jimp } from "jimp";
import { type ImageJob, processImage } from "../image-ops.ts";
import { createImageRunner, type ImageRunnerOptions } from "../image-runner.ts";
import { createLogger } from "../logger.ts";

// EMP-D15: olah gambar di worker — event loop API tidak terblokir, worker gagal dimuat → jalur cadangan
// yang tetap meng-encode ulang, crash/macet → gambar ditolak, antrean satu per waktu dengan batas tunggu.
const MARKER = "GPS-RAHASIA";
const jpeg = async (width: number, height: number) =>
  new Uint8Array(await new Jimp({ width, height, color: 0xcc3333ff }).getBuffer("image/jpeg"));
/** JPEG + segmen APP1 berisi penanda; harus hilang dari setiap hasil. */
async function taggedJpeg(width = 200, height = 100) {
  const bytes = await jpeg(width, height);
  const payload = new TextEncoder().encode(`Exif\0\0${MARKER}`);
  const size = payload.byteLength + 2;
  return new Uint8Array([
    ...bytes.subarray(0, 2),
    0xff,
    0xe1,
    size >> 8,
    size & 0xff,
    ...payload,
    ...bytes.subarray(2),
  ]);
}
const job = (bytes: Uint8Array, extra: Partial<ImageJob> = {}): ImageJob => ({
  bytes,
  maxSide: 100,
  maxBytes: null,
  qualities: [85],
  ...extra,
});

const runners: ReturnType<typeof createImageRunner>[] = [];
function setup(options: ImageRunnerOptions = {}) {
  const logs: string[] = [];
  const runner = createImageRunner({
    logger: createLogger("info", (line) => logs.push(line)),
    ...options,
  });
  runners.push(runner);
  return { ...runner, logs };
}
const broken = (mode: string) => () => {
  return new Worker(new URL(`./fixtures/broken-image-worker.ts`, import.meta.url).href, {
    env: { ...process.env, BROKEN_IMAGE_WORKER: mode },
  } as WorkerOptions);
};
afterEach(() => {
  for (const runner of runners.splice(0)) runner.dispose();
});

describe("hasil", () => {
  test("worker = fungsi langsung, byte demi byte; metadata hilang", async () => {
    const { run, logs } = setup();
    const bytes = await taggedJpeg();
    for (const extra of [{}, { preferPng: true }, { maxBytes: 10 }]) {
      const viaWorker = await run(job(bytes, extra), "interactive");
      expect(viaWorker).toEqual(await processImage(job(bytes, extra)));
      if (viaWorker.status === "ok") {
        expect(Buffer.from(viaWorker.bytes).includes(MARKER)).toBe(false);
      }
    }
    expect(await run(job(new Uint8Array([1, 2, 3])), "interactive")).toMatchObject({
      status: "unreadable",
    });
    expect(logs).toEqual([]);
  });
});

describe("worker gagal dimuat → diolah di thread utama, bukan diteruskan mentah", () => {
  const cases: [string, ImageRunnerOptions][] = [
    [
      "gagal dimuat (berkas tidak ada)",
      { createWorker: () => new Worker(new URL("./tidak-ada.ts", import.meta.url).href) },
    ],
    [
      "konstruktor melempar",
      {
        createWorker: () => {
          throw new Error("Worker tidak didukung");
        },
      },
    ],
    ["tidak pernah menjawab", { createWorker: broken("silent"), startTimeoutMs: 300 }],
  ];
  test.each(cases)("%s", async (_name, options) => {
    const { run, logs } = setup(options);
    const bytes = await taggedJpeg();
    const result = await run(job(bytes), "interactive");
    expect(result).toEqual(await processImage(job(bytes)));
    if (result.status !== "ok") throw new Error(result.status);
    expect(Buffer.from(result.bytes).includes(MARKER)).toBe(false);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0] as string)).toMatchObject({ level: "warn", reason: "load" });
  });

  test("gagal dimuat tidak dicoba ulang di setiap gambar", async () => {
    let spawned = 0;
    const failing = setup({
      createWorker: () => {
        spawned += 1;
        throw new Error("x");
      },
    });
    const bytes = await jpeg(20, 20);
    await failing.run(job(bytes), "batch");
    await failing.run(job(bytes), "batch");
    expect(spawned).toBe(1);
  });
});

describe("worker crash/macet saat mengolah → gambar ditolak, gambar berikutnya jalan", () => {
  test.each([["crash"], ["timeout"]])("%s", async (reason) => {
    let created = 0;
    const { run, logs } = setup({
      createWorker: () => {
        created += 1;
        return created === 1
          ? broken(reason === "crash" ? "crash" : "hang")()
          : new Worker(new URL("../../image-worker.ts", import.meta.url).href);
      },
      jobTimeoutMs: 1_000,
    });
    const bytes = await jpeg(20, 20);
    const [rejected, next] = await Promise.all([
      run(job(bytes), "batch"),
      run(job(bytes), "batch"),
    ]);
    expect(rejected.status).toBe("unreadable");
    expect(next.status).toBe("ok");
    expect(created).toBe(2);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0] as string)).toMatchObject({ level: "warn", reason });
  });
});

describe("antrean", () => {
  test("unggahan pengguna mendahului lampiran impor yang menunggu", async () => {
    const { run } = setup();
    const bytes = await jpeg(600, 400);
    const order: string[] = [];
    const add = (name: string, priority: "interactive" | "batch") =>
      run(job(bytes), priority).then(() => order.push(name));
    await Promise.all([
      add("impor-1", "batch"),
      add("impor-2", "batch"),
      add("impor-3", "batch"),
      add("unggahan", "interactive"),
    ]);
    expect(order).toEqual(["impor-1", "unggahan", "impor-2", "impor-3"]);
  });

  test("menunggu giliran terlalu lama → 503, antrean berikutnya tetap jalan", async () => {
    const { run } = setup({
      createWorker: broken("hang"),
      jobTimeoutMs: 400,
      queueTimeoutMs: 100,
    });
    const bytes = await jpeg(20, 20);
    const first = run(job(bytes), "batch");
    await expect(run(job(bytes), "interactive")).rejects.toMatchObject({ status: 503 });
    // Macet → ditolak; antrean tidak ikut berhenti.
    expect((await first).status).toBe("unreadable");
    expect((await run(job(bytes), "interactive")).status).toBe("unreadable");
  });
});
