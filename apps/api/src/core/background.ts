import { waitUntil } from "@vercel/functions";
import { createLogger, type Logger } from "./logger.ts";

// Pekerjaan sesudah respons (mis. kirim email notifikasi). Di Vercel didaftarkan ke `waitUntil` supaya
// fungsi tidak dihentikan sebelum selesai; di luar Vercel (dev, test) cukup promise biasa. Pekerjaan yang
// tetap terpotong harus bisa dilanjutkan dari data yang sudah tersimpan (mis. antrean email_outbox + cron).

const running = new Set<Promise<void>>();
const defaultLogger = createLogger("info");

/** Tidak pernah melempar dan tidak meninggalkan rejection tak tertangani. */
export function runInBackground(
  label: string,
  task: () => Promise<unknown>,
  logger: Logger = defaultLogger,
): void {
  const job: Promise<void> = Promise.resolve()
    .then(task)
    .then(
      () => undefined,
      (error: unknown) => {
        try {
          logger.error("background task failed", {
            task: label,
            error: (error instanceof Error ? error.message : String(error)).slice(0, 480),
          });
        } catch {
          // Logger rusak tidak boleh menggagalkan proses.
        }
      },
    )
    .finally(() => {
      running.delete(job);
    });
  running.add(job);
  try {
    waitUntil(job);
  } catch {
    // Konteks Vercel tidak ada / berubah: pekerjaan tetap berjalan sebagai promise biasa.
  }
}

/** Menunggu semua pekerjaan latar yang sedang berjalan (test & penutupan proses). */
export async function settleBackground(): Promise<void> {
  while (running.size > 0) {
    await Promise.all([...running]);
  }
}
