import { describe, expect, test } from "bun:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Env } from "../../env.ts";
import { registerDevRoutes } from "../dev.ts";
import { createLogger } from "../logger.ts";

function setup(nodeEnv: Env["NODE_ENV"] = "development") {
  const app = new OpenAPIHono();
  registerDevRoutes(app, { logger: createLogger("error", () => {}), nodeEnv });
  app.get("/api/v1/dev/probe", (c) => c.text("ok"));
  return app;
}
const peer = (address: string) => ({ requestIP: () => ({ address, family: "IPv4", port: 1234 }) });

describe("dev routes", () => {
  test("menolak peer non-loopback dan metadata koneksi kosong meski header dipalsukan", async () => {
    const app = setup();
    for (const address of ["192.168.1.2", "203.0.113.1", "::ffff:192.168.1.2"]) {
      for (const [url, method] of [
        ["db", "GET"],
        ["db", "POST"],
        ["probe", "GET"],
      ]) {
        const res = await app.request(
          `http://localhost/api/v1/dev/${url}`,
          {
            method,
            headers: { "X-Forwarded-For": "127.0.0.1", "X-Real-IP": "::1" },
          },
          peer(address),
        );
        expect(res.status).toBe(403);
      }
    }
    expect((await app.request("/api/v1/dev/db")).status).toBe(403);
  });
  test("development mengizinkan peer loopback IPv4/IPv6", async () => {
    for (const address of ["127.0.0.1", "127.0.0.2", "::1", "::ffff:127.0.0.1"]) {
      expect((await setup().request("/api/v1/dev/probe", {}, peer(address))).status).toBe(200);
    }
  });
  test("adapter Bun meneruskan alamat socket loopback ke middleware", async () => {
    const app = setup();
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/v1/dev/probe`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    } finally {
      await server.stop(true);
    }
  });
  test("lewat tunnel/proxy (peer loopback, asal luar) ditolak; Host lokal tanpa header penerus diterima", async () => {
    const app = setup();
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
    const status = async (headers: Record<string, string>) =>
      (await fetch(`http://127.0.0.1:${server.port}/api/v1/dev/probe`, { headers })).status;
    try {
      const throughProxy: Record<string, string>[] = [
        { "X-Forwarded-For": "203.0.113.9" },
        { "X-Forwarded-Host": "abc.ngrok.app" },
        { "X-Forwarded-Proto": "https" },
        { Forwarded: "for=203.0.113.9" },
        { "CF-Connecting-IP": "203.0.113.9" },
        { "X-Real-IP": "203.0.113.9" },
        { Via: "1.1 proxy" },
        { Host: "abc.trycloudflare.com" },
        { Host: "localhost.evil.com" },
      ];
      for (const headers of throughProxy) {
        expect([headers, await status(headers)]).toEqual([headers, 403]);
      }
      // Browser dari web lokal (Vite memanggil API langsung, tanpa proxy) & proses lokal lain.
      const direct: Record<string, string>[] = [
        { Host: "localhost:3000", Origin: "http://localhost:5173" },
        { Host: "127.0.0.1:3000" },
        { Host: "[::1]:3000" },
      ];
      for (const headers of direct) {
        expect([headers, await status(headers)]).toEqual([headers, 200]);
      }
    } finally {
      await server.stop(true);
    }
  });
  test("permintaan dari situs lain (Origin luar/null) ditolak; web lokal & proses tanpa Origin diterima", async () => {
    const app = setup();
    // Target tidak valid: lolos penjaga = 400 (validasi), DB tidak pernah berpindah.
    const status = async (method: "GET" | "POST", origin?: string) =>
      (
        await app.request(
          "http://localhost:3000/api/v1/dev/db",
          {
            method,
            headers: { "Content-Type": "text/plain", ...(origin ? { Origin: origin } : {}) },
            ...(method === "POST" ? { body: '{"target":"tidak-valid"}' } : {}),
          },
          peer("127.0.0.1"),
        )
      ).status;
    for (const origin of [
      "https://situs-jahat.example",
      "http://localhost.evil.com",
      "http://localhost@evil.com",
      "null",
    ]) {
      expect([origin, await status("GET", origin)]).toEqual([origin, 403]);
      expect([origin, await status("POST", origin)]).toEqual([origin, 403]);
    }
    for (const origin of [
      "http://localhost:5173",
      "http://localhost:5180",
      "http://127.0.0.1:5173",
      "http://[::1]:5173",
      undefined,
    ]) {
      expect([origin, await status("GET", origin)]).toEqual([origin, 200]);
      expect([origin, await status("POST", origin)]).toEqual([origin, 400]);
    }
  });
  test("production/test menonaktifkan route dev walau peer loopback", async () => {
    for (const mode of ["production", "test"] as const) {
      for (const method of ["GET", "POST"]) {
        expect(
          (await setup(mode).request("/api/v1/dev/db", { method }, peer("127.0.0.1"))).status,
        ).toBe(404);
      }
    }
  });
});
