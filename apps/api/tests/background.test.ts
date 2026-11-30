import { afterEach, describe, expect, test } from "bun:test";
import { runInBackground, settleBackground } from "../src/core/background.ts";
import { createLogger } from "../src/core/logger.ts";

// Konteks request Vercel dibaca @vercel/functions dari simbol global ini.
const VERCEL_CONTEXT = Symbol.for("@vercel/request-context");
const globals = globalThis as Record<symbol, unknown>;

function captureLogger() {
  const lines: string[] = [];
  return { lines, logger: createLogger("info", (line) => lines.push(line)) };
}

afterEach(async () => {
  delete globals[VERCEL_CONTEXT];
  await settleBackground();
});

describe("runInBackground", () => {
  test("di luar Vercel: tugas berjalan tanpa ditunggu pemanggil; settleBackground menunggunya", async () => {
    let done = false;
    runInBackground("uji", async () => {
      await Bun.sleep(30);
      done = true;
    });
    expect(done).toBe(false);
    await settleBackground();
    expect(done).toBe(true);
  });

  test("tugas yang melempar tidak melempar ke pemanggil, tanpa rejection tak tertangani, dan di-log", async () => {
    const { lines, logger } = captureLogger();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      expect(() =>
        runInBackground(
          "gagal",
          async () => {
            throw new Error("smtp mati");
          },
          logger,
        ),
      ).not.toThrow();
      expect(() =>
        runInBackground(
          "gagal-sinkron",
          () => {
            throw new Error("langsung gagal");
          },
          logger,
        ),
      ).not.toThrow();
      await settleBackground();
      await Bun.sleep(10);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toHaveLength(0);
    expect(lines.join("\n")).toContain("smtp mati");
    expect(lines.join("\n")).toContain("langsung gagal");
  });

  test("di Vercel: promise didaftarkan ke waitUntil", async () => {
    const registered: Promise<unknown>[] = [];
    globals[VERCEL_CONTEXT] = {
      get: () => ({ waitUntil: (promise: Promise<unknown>) => registered.push(promise) }),
    };
    let done = false;
    runInBackground("vercel", async () => {
      done = true;
    });
    expect(registered).toHaveLength(1);
    await registered[0];
    expect(done).toBe(true);
  });

  test("waitUntil melempar → tugas tetap berjalan, pemanggil tidak terganggu", async () => {
    globals[VERCEL_CONTEXT] = {
      get: () => ({
        waitUntil: () => {
          throw new Error("konteks rusak");
        },
      }),
    };
    let done = false;
    expect(() =>
      runInBackground("vercel-rusak", async () => {
        done = true;
      }),
    ).not.toThrow();
    await settleBackground();
    expect(done).toBe(true);
  });
});
