import type { WorkerReply, WorkerRequest } from "../image-worker.ts";
import { AppError } from "./errors.ts";
import { type ImageJob, type ImageResult, processImage } from "./image-ops.ts";
import { createLogger, type Logger } from "./logger.ts";

// Menjalankan olah gambar di worker supaya event loop API tetap melayani request lain. Tanpa ini, satu
// foto besar (lampiran impor / unggahan) menahan semua request di instance yang sama sampai transaksi
// baca Prisma melewati batasnya → 500 (EMP-D15; staging 15 & 16 Des 2026).
//
// - Satu gambar per waktu (memori dekode ±100 MB per gambar). Unggahan pengguna (`interactive`)
//   mendahului lampiran impor (`batch`); menunggu giliran dibatasi `queueTimeoutMs`.
// - Worker gagal dimuat → gambar diolah di thread ini dengan fungsi yang sama (`processImage`).
// - Worker crash/macet saat mengolah → gambarnya ditolak (`unreadable`) dan worker diganti. Tidak diulang
//   di thread ini: gambar yang sengaja dibuat berat akan memblokir API tanpa batas waktu.
// - Bun menandai `terminate()` masih eksperimental → satu worker dipakai ulang, dihentikan hanya bila rusak.

export type ImagePriority = "interactive" | "batch";

export interface ImageRunnerOptions {
  createWorker?: () => Worker;
  /** Worker harus menjawab "started" dalam waktu ini; lewat = gagal dimuat. */
  startTimeoutMs?: number;
  /** Batas satu gambar sejak "started"; lewat = macet. */
  jobTimeoutMs?: number;
  /** Batas menunggu giliran. */
  queueTimeoutMs?: number;
  /** Worker gagal dimuat → jeda sebelum dicoba lagi (tanpa menunggu startTimeout di setiap gambar). */
  retryAfterMs?: number;
  logger?: Logger;
}

type Task = {
  job: ImageJob;
  resolve: (result: ImageResult) => void;
  reject: (error: Error) => void;
  waiting: ReturnType<typeof setTimeout>;
};

/** `load` = worker belum mulai (bukan salah gambarnya); `crash`/`timeout` = berhenti saat mengolah. */
class WorkerUnavailable extends Error {
  constructor(readonly reason: "load" | "crash" | "timeout") {
    super(reason);
  }
}

// Dua literal terpisah: pelacak berkas Vercel (nft) hanya mengenali `new URL("<literal>", import.meta.url)`.
const spawnWorker = () =>
  import.meta.url.endsWith(".ts")
    ? new Worker(new URL("../image-worker.ts", import.meta.url).href)
    : new Worker(new URL("./image-worker.js", import.meta.url).href);

export function createImageRunner(options: ImageRunnerOptions = {}) {
  const {
    createWorker = spawnWorker,
    startTimeoutMs = 5_000,
    jobTimeoutMs = 40_000,
    queueTimeoutMs = 30_000,
    retryAfterMs = 5 * 60_000,
    logger = createLogger("info"),
  } = options;
  const queues: Record<ImagePriority, Task[]> = { interactive: [], batch: [] };
  let worker: Worker | undefined;
  let busy = false;
  let nextId = 0;
  let unavailableUntil = 0;

  function discard() {
    const old = worker;
    worker = undefined;
    try {
      old?.terminate();
    } catch {
      // Worker sudah mati.
    }
  }

  function runInWorker(job: ImageJob): Promise<ImageResult> {
    return new Promise((resolve, reject) => {
      let current: Worker;
      try {
        worker ??= createWorker();
        current = worker;
      } catch {
        reject(new WorkerUnavailable("load"));
        return;
      }
      nextId += 1;
      const id = nextId;
      let started = false;
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        current.removeEventListener("message", onMessage);
        current.removeEventListener("error", onGone);
        current.removeEventListener("close", onGone);
        // Worker menganggur tidak menahan proses (skrip/test) tetap hidup.
        current.unref();
        settle();
      };
      const unavailable = (reason: WorkerUnavailable["reason"]) =>
        finish(() => reject(new WorkerUnavailable(reason)));
      const onGone = (event: Event) => {
        event.preventDefault();
        unavailable(started ? "crash" : "load");
      };
      const onMessage = (event: MessageEvent<WorkerReply>) => {
        const message = event.data;
        if (message.id !== id) return;
        if (message.type === "started") {
          started = true;
          clearTimeout(timer);
          timer = setTimeout(() => unavailable("timeout"), jobTimeoutMs);
        } else if (message.type === "done") {
          finish(() => resolve(message.result));
        } else {
          finish(() => reject(new Error(message.message)));
        }
      };
      let timer = setTimeout(() => unavailable("load"), startTimeoutMs);
      current.addEventListener("message", onMessage);
      current.addEventListener("error", onGone);
      current.addEventListener("close", onGone);
      current.ref();
      try {
        current.postMessage({ id, job } satisfies WorkerRequest);
      } catch {
        unavailable("load");
      }
    });
  }

  async function execute(job: ImageJob): Promise<ImageResult> {
    if (Date.now() >= unavailableUntil) {
      try {
        return await runInWorker(job);
      } catch (error) {
        if (!(error instanceof WorkerUnavailable)) throw error;
        discard();
        if (error.reason !== "load") {
          logger.warn("image worker failed, image rejected", {
            reason: error.reason,
            bytes: job.bytes.byteLength,
          });
          return { status: "unreadable", message: "gambar tidak selesai diolah" };
        }
        unavailableUntil = Date.now() + retryAfterMs;
        logger.warn("image worker unavailable, processing in main thread", {
          reason: error.reason,
        });
      }
    }
    return processImage(job);
  }

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      for (;;) {
        const task = queues.interactive.shift() ?? queues.batch.shift();
        if (!task) break;
        clearTimeout(task.waiting);
        await execute(task.job).then(task.resolve, task.reject);
      }
    } finally {
      busy = false;
    }
  }

  return {
    run(job: ImageJob, priority: ImagePriority): Promise<ImageResult> {
      return new Promise((resolve, reject) => {
        const queue = queues[priority];
        const task: Task = {
          job,
          resolve,
          reject,
          waiting: setTimeout(() => {
            queue.splice(queue.indexOf(task), 1);
            reject(
              new AppError(
                503,
                "INTERNAL_ERROR",
                "Server sedang mengolah gambar lain. Coba lagi sebentar.",
              ),
            );
          }, queueTimeoutMs),
        };
        queue.push(task);
        void drain();
      });
    },
    /** Hentikan worker (test). */
    dispose: discard,
  };
}

const shared = createImageRunner();

/** Olah satu gambar tanpa memblokir event loop API. */
export const runImageJob = shared.run;
