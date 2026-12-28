// Worker rusak untuk test image-runner: perilaku dipilih lewat `?mode=` (load dites dengan berkas tak ada).
declare const self: Worker;
const mode = new URL(import.meta.url).searchParams.get("mode") ?? process.env.BROKEN_IMAGE_WORKER;

self.onmessage = (event: MessageEvent<{ id: number }>) => {
  if (mode === "silent") return;
  self.postMessage({ id: event.data.id, type: "started" });
  if (mode === "crash") setTimeout(() => process.exit(1), 0);
  // "hang": tidak pernah selesai (loop sibuk, seperti dekoder yang macet).
  if (mode === "hang") for (;;);
};
