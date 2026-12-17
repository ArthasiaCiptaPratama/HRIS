import { spyOn } from "bun:test";
import type { WorkerReply, WorkerRequest } from "../../src/image-worker.ts";

/**
 * EMP-D15: gambar berikutnya membuat worker olah gambar crash di tengah jalan (menjawab "started" lalu
 * mati). Gambar sesudahnya memakai worker sungguhan lagi.
 */
export function crashNextImage() {
  const spy = spyOn(Worker.prototype, "postMessage").mockImplementation(function (
    this: Worker,
    message: WorkerRequest,
  ) {
    spy.mockRestore();
    setTimeout(() => {
      const started: WorkerReply = { id: message.id, type: "started" };
      this.dispatchEvent(new MessageEvent("message", { data: started }));
      this.dispatchEvent(new Event("close"));
    }, 0);
  } as Worker["postMessage"]);
}
