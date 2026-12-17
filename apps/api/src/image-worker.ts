import { type ImageJob, type ImageResult, processImage } from "./core/image-ops.ts";

// Entrypoint worker olah gambar (dijalankan `core/image-runner.ts`). Di-build sebagai berkas terpisah
// `dist/image-worker.js` (package.json, vercel.json, Dockerfile); jangan diimpor dari kode lain.
declare const self: Worker;

export type WorkerRequest = { id: number; job: ImageJob };
export type WorkerReply =
  | { id: number; type: "started" }
  | { id: number; type: "done"; result: ImageResult }
  | { id: number; type: "failed"; message: string };

const reply = (message: WorkerReply) => self.postMessage(message);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, job } = event.data;
  reply({ id, type: "started" });
  try {
    reply({ id, type: "done", result: await processImage(job) });
  } catch (error) {
    reply({ id, type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};
