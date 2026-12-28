import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { X509Certificate } from "node:crypto";
import { type AddressInfo, createServer, type Server } from "node:net";
import path from "node:path";
import { databaseSsl } from "../db.ts";
import { SUPABASE_CA } from "../supabase-ca.ts";

const SSL_REQUEST = 80877103;
const STARTUP_MESSAGE = 196608;

// Server palsu yang menjawab "tidak punya TLS" dan mencatat paket pertama tiap koneksi.
const codes: number[] = [];
let server: Server;
beforeAll(async () => {
  server = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (data: Buffer) => {
      const code = data.readInt32BE(4);
      codes.push(code);
      if (code === SSL_REQUEST) socket.write("N");
      else socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
beforeEach(() => {
  codes.length = 0;
});
afterAll(() => {
  server.close();
});

/** getPrisma sungguhan di proses terpisah: env dibaca sekali per proses, dan harus menunjuk project di EXPECTED. */
async function connectWithGetPrisma(expectedRef: string) {
  const { port } = server.address() as AddressInfo;
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "-e",
      `const { getPrisma, overrideDatabaseUrl } = await import("./db.ts");
       await overrideDatabaseUrl("postgresql://u:rahasia@127.0.0.1:${port}/x");
       console.log(await getPrisma().$queryRaw\`SELECT 1\`.then(() => "tersambung", (e) => e.message));
       process.exit(0);`,
    ],
    {
      cwd: path.join(import.meta.dirname, ".."),
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: "postgresql://postgres@db.prodref.supabase.co:6543/postgres",
        SUPABASE_URL: "https://prodref.supabase.co",
        EXPECTED_PROJECT_REF: expectedRef,
      },
      stderr: "pipe",
    },
  );
  return (await new Response(child.stdout).text()) + (await new Response(child.stderr).text());
}

describe("TLS database produksi", () => {
  test("getPrisma dengan EXPECTED_PROJECT_REF: server tanpa TLS ditolak sebelum user/sandi dikirim", async () => {
    const output = await connectWithGetPrisma("prodref");
    expect(output).toContain("does not support SSL");
    expect(output).not.toContain("rahasia");
    expect(new Set(codes)).toEqual(new Set([SSL_REQUEST]));
  });

  test("getPrisma tanpa EXPECTED_PROJECT_REF (lokal, staging): perilaku lama", async () => {
    await connectWithGetPrisma("");
    expect(new Set(codes)).toEqual(new Set([STARTUP_MESSAGE]));
  });

  test("sertifikat selalu diverifikasi, dengan Supabase Root 2021 CA", () => {
    expect(databaseSsl({ EXPECTED_PROJECT_REF: "prodref" })).toEqual({
      ssl: { ca: SUPABASE_CA, rejectUnauthorized: true },
    });
    expect(new X509Certificate(SUPABASE_CA).fingerprint256).toBe(
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
    );
  });

  test("migrasi di workflow memakai TLS terverifikasi", async () => {
    const file = path.join(
      import.meta.dirname,
      "../../../../../.github/workflows/deploy-production.yml",
    );
    expect(await Bun.file(file).text()).toContain(
      'export DIRECT_URL="$DIRECT_URL?sslmode=require&sslaccept=strict&sslcert=$RUNNER_TEMP/supabase-ca.crt"',
    );
  });
});
