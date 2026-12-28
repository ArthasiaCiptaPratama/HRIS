import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import {
  type Check,
  checkApi,
  checkDatabase,
  checkEnv,
  errorCode,
  readRepoMigrations,
} from "../scripts/check-production.ts";
import {
  PRODUCTION_PROJECT_REF as PROD,
  pairedProjectTarget,
  STAGING_PROJECT_REF as STAGING,
} from "../scripts/db-target.ts";
import { databaseProjectRef, supabaseProjectRef } from "../src/core/project-ref.ts";

const PASSWORD = "sandi-palsu-9f3";
const pooler = (ref: string, port = 6543) =>
  `postgresql://postgres.${ref}:${PASSWORD}@aws-0-ap-southeast-1.pooler.supabase.com:${port}/postgres`;
const LOCAL_DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const api = (ref: string) => `https://${ref}.supabase.co`;

const failed = (checks: Check[]) => checks.filter((c) => c.status === "gagal").map((c) => c.name);
const script = (name: string) => fileURLToPath(new URL(`../scripts/${name}`, import.meta.url));
const run = (name: string, args: string[], env: Record<string, string> = {}) => {
  const result = Bun.spawnSync(["bun", script(name), ...args], {
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
  });
  return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` };
};

describe("db-target: project Supabase", () => {
  test("ref database hanya dari host Supabase yang sah", () => {
    expect(databaseProjectRef(pooler(PROD))).toBe(PROD);
    expect(databaseProjectRef(`postgresql://postgres:x@db.${PROD}.supabase.co:5432/postgres`)).toBe(
      PROD,
    );
    expect(databaseProjectRef(LOCAL_DB)).toBe("local");
    for (const url of [
      undefined,
      "",
      "bukan-url",
      `postgresql://postgres.${PROD}:x@evil.example.com:5432/postgres`,
      `postgresql://postgres.${PROD}:x@pooler.supabase.com.evil.test:5432/postgres`,
      "postgresql://postgres:x@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres",
      `https://db.${PROD}.supabase.co`,
      `postgresql://postgres.${PROD}:x@evil.test,a.pooler.supabase.com:5432/postgres`,
      `${pooler(PROD)}?host=db.${STAGING}.supabase.co`,
      `${pooler(PROD)}?user=postgres.${STAGING}`,
      `${pooler(PROD)}?port=1`,
      `${LOCAL_DB}?host=db.${PROD}.supabase.co`,
    ])
      expect(databaseProjectRef(url)).toBeNull();
  });

  test("ref SUPABASE_URL", () => {
    expect(supabaseProjectRef(api(PROD))).toBe(PROD);
    expect(supabaseProjectRef("http://127.0.0.1:54321")).toBe("local");
    for (const url of [
      undefined,
      "",
      "x",
      `http://${PROD}.supabase.co`,
      `https://${PROD}.evil.test`,
    ])
      expect(supabaseProjectRef(url)).toBeNull();
  });

  test("pasangan sah: project sama, lokal + lokal, lokal + staging (D-023)", () => {
    expect(pairedProjectTarget(pooler(PROD), api(PROD))).toBe(PROD);
    expect(pairedProjectTarget(pooler(STAGING), api(STAGING))).toBe(STAGING);
    expect(pairedProjectTarget(LOCAL_DB, "http://127.0.0.1:54321")).toBe("local");
    expect(pairedProjectTarget(LOCAL_DB, api(STAGING))).toBe("local");
  });

  test("pasangan ditolak: beda project, lokal + produksi, tak dikenal, kosong", () => {
    for (const [db, supabase] of [
      [pooler(PROD), api(STAGING)],
      [pooler(STAGING), api(PROD)],
      [LOCAL_DB, api(PROD)],
      [pooler(PROD), "http://127.0.0.1:54321"],
      ["bukan-url", "bukan-url"],
      [undefined, undefined],
    ])
      expect(pairedProjectTarget(db, supabase)).toBeNull();
  });
});

const API_ENV = {
  DATABASE_URL: pooler(PROD),
  SUPABASE_URL: api(PROD),
  EXPECTED_PROJECT_REF: PROD,
  SUPABASE_SERVICE_ROLE_KEY: "kunci-palsu-a1",
  CRON_SECRET: "cron-palsu-b2",
  CORS_ORIGINS: "https://hris.example.test",
  APP_URL: "https://hris.example.test",
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_USER: "pengirim-palsu@example.test",
  SMTP_PASS: "smtp-palsu-c3",
  EMAIL_FROM: "pengirim-palsu@example.test",
  LOGIN_EMAIL_DOMAIN: "login.example.invalid",
};
const WEB_ENV = {
  VITE_API_BASE_URL: "https://api.example.test/api/v1",
  VITE_SUPABASE_URL: api(PROD),
  VITE_SUPABASE_ANON_KEY: "sb_publishable_palsu",
  VITE_LOGIN_EMAIL_DOMAIN: "login.example.invalid",
};
const without = (env: Record<string, string>, key: string) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => k !== key));

describe("check-production env", () => {
  test("env lengkap lolos", () => {
    expect(failed(checkEnv(API_ENV, WEB_ENV))).toEqual([]);
  });

  test("setiap nama wajib yang hilang atau kosong = gagal", () => {
    for (const key of Object.keys(API_ENV)) {
      expect(failed(checkEnv(without(API_ENV, key), WEB_ENV))).toContain(key);
      expect(failed(checkEnv({ ...API_ENV, [key]: " " }, WEB_ENV))).toContain(key);
    }
    for (const key of Object.keys(WEB_ENV)) {
      expect(failed(checkEnv(API_ENV, without(WEB_ENV, key)))).toContain(key);
      expect(failed(checkEnv(API_ENV, { ...WEB_ENV, [key]: "" }))).toContain(key);
    }
  });

  test("Secret Vercel dilaporkan tidak terbaca, bukan lolos; env publik tidak boleh Secret", () => {
    const secret = checkEnv({ ...API_ENV, DATABASE_URL: "[SENSITIVE]" }, WEB_ENV);
    expect(secret.find((c) => c.name === "DATABASE_URL")?.status).toBe("tidak terbaca");
    expect(failed(checkEnv({ ...API_ENV, SUPABASE_URL: "[SENSITIVE]" }, WEB_ENV))).toContain(
      "SUPABASE_URL",
    );
    expect(failed(checkEnv(API_ENV, { ...WEB_ENV, VITE_SUPABASE_URL: "[SENSITIVE]" }))).toContain(
      "VITE_SUPABASE_URL",
    );
  });

  test("nilai yang ditolak env.ts gagal sebelum deploy, juga saat DATABASE_URL tidak terbaca", () => {
    for (const extra of [{}, { DATABASE_URL: "[SENSITIVE]" }]) {
      expect(failed(checkEnv({ ...API_ENV, ...extra }, WEB_ENV))).toEqual([]);
      for (const bad of [{ SMTP_PORT: "0" }, { LOG_LEVEL: "" }])
        expect(failed(checkEnv({ ...API_ENV, ...extra, ...bad }, WEB_ENV))).toEqual([
          "Validasi start api (env.ts)",
        ]);
    }
    const optional = checkEnv({ ...API_ENV, FCM_SERVICE_ACCOUNT_JSON: "[SENSITIVE]" }, WEB_ENV);
    expect(optional.find((c) => c.name === "FCM_SERVICE_ACCOUNT_JSON")?.status).toBe(
      "tidak terbaca",
    );
  });

  test("target atau nilai salah = gagal pada nama itu", () => {
    const apiCases: [string, string][] = [
      ["DATABASE_URL", pooler(STAGING)],
      ["DATABASE_URL", pooler(PROD, 5432)],
      ["DATABASE_URL", LOCAL_DB],
      ["DATABASE_URL", `${pooler(PROD)}?sslmode=disable`],
      ["DATABASE_URL", pooler(PROD).replace(/postgres$/, "lain")],
      ["EXPECTED_PROJECT_REF", STAGING],
      ["EXPECTED_PROJECT_REF", "[SENSITIVE]"],
      ["SUPABASE_URL", api(STAGING)],
      ["APP_URL", "http://hris.example.test"],
      ["APP_URL", "https://lain.example.test"],
      ["CORS_ORIGINS", "https://hris.example.test,https://hris-staging-web.vercel.app"],
      ["CORS_ORIGINS", "https://hris.example.test,https://hris-demo-web.vercel.app"],
      ["CORS_ORIGINS", "https://hris.example.test,http://localhost:5173"],
      ["CORS_ORIGINS", "https://hris.example.test/"],
      ["LOGIN_EMAIL_DOMAIN", "stg.login.example.invalid"],
      ["LOGIN_EMAIL_DOMAIN", "login.example.com"],
      ["STORAGE_PATH_PREFIX", "dev/a/"],
      ["NODE_ENV", "development"],
      ["HRIS_ALLOW_REMOTE_DB", "1"],
      ["LOCAL_DATABASE_URL", LOCAL_DB],
    ];
    for (const [key, value] of apiCases)
      expect(failed(checkEnv({ ...API_ENV, [key]: value }, WEB_ENV))).toContain(key);
    const webCases: [string, string][] = [
      ["VITE_API_BASE_URL", "https://hris-staging-api.vercel.app/api/v1"],
      ["VITE_API_BASE_URL", "https://api.example.test"],
      ["VITE_API_BASE_URL", "https://api.example.test/?x=/api/v1"],
      ["VITE_HC_DEV_URL", "http://localhost:4000"],
      ["VITE_SUPABASE_URL", api(STAGING)],
      ["VITE_SUPABASE_ANON_KEY", "sb_secret_palsu"],
      ["VITE_LOGIN_EMAIL_DOMAIN", "lain.example.invalid"],
      ["VITE_SUPABASE_SERVICE_ROLE_KEY", "kunci-palsu-a1"],
    ];
    for (const [key, value] of webCases)
      expect(failed(checkEnv(API_ENV, { ...WEB_ENV, [key]: value }))).toContain(key);
  });
});

describe("check-production CLI: keluaran tanpa nilai", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "check-production-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const envFile = (name: string, env: Record<string, string>) => {
    const file = path.join(dir, name);
    writeFileSync(
      file,
      Object.entries(env)
        .map(([k, v]) => `${k}="${v}"`)
        .join("\n"),
    );
    return file;
  };
  const expectNoValues = (output: string) => {
    for (const value of [...Object.values(API_ENV), ...Object.values(WEB_ENV), PASSWORD, "pooler."])
      expect(output).not.toContain(value === "587" ? "=587" : value);
  };

  test("env: exit 0 bila lengkap, 1 bila salah, tanpa mencetak nilai", () => {
    const web = envFile("web", WEB_ENV);
    const good = run("check-production.ts", ["env", "--api", envFile("ok", API_ENV), "--web", web]);
    expect(good.exitCode).toBe(0);
    expectNoValues(good.output);
    const bad = envFile("bad", { ...API_ENV, DATABASE_URL: pooler(STAGING), APP_URL: "bukan url" });
    const result = run("check-production.ts", ["env", "--api", bad, "--web", web]);
    expect(result.exitCode).toBe(1);
    expectNoValues(result.output);
    const missing = run("check-production.ts", ["env", "--api", `${dir}/tidak-ada`, "--web", web]);
    expect(missing.exitCode).toBe(1);
  });

  test("db: target salah ditolak tanpa koneksi dan tanpa mencetak nilai", () => {
    for (const url of [
      undefined,
      "bukan-url",
      LOCAL_DB,
      pooler(STAGING, 5432),
      pooler(PROD, 6543),
      `${pooler(PROD, 5432)}?schema=lain`,
      `${pooler(PROD, 5432)}?`,
      `${pooler(PROD, 5432)}#`,
      `${pooler(PROD, 5432)} `,
    ]) {
      const result = run(
        "check-production.ts",
        ["db", "--mode", "pertama"],
        url === undefined ? {} : { DIRECT_URL: url },
      );
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain("DIRECT_URL");
      expect(result.output).not.toContain("Koneksi");
      expectNoValues(result.output);
    }
  });

  test("galat koneksi hanya menyisakan kode", () => {
    const leak = `gagal ke ${pooler(PROD)}`;
    expect(errorCode(Object.assign(new Error(leak), { code: "28P01" }))).toBe("28P01");
    for (const error of [new Error(leak), Object.assign(new Error(leak), { code: leak }), null])
      expect(errorCode(error)).toBe("tanpa kode");
  });

  test("argumen salah = exit 1", () => {
    expect(run("check-production.ts", []).exitCode).toBe(1);
    expect(
      run("check-production.ts", ["db", "--mode", "x"], { DIRECT_URL: pooler(PROD, 5432) })
        .exitCode,
    ).toBe(1);
  });
});

describe("check-production api", () => {
  test("hanya health 200 yang lolos", async () => {
    let status = 503;
    const server = Bun.serve({ port: 0, fetch: () => new Response("", { status }) });
    const base = `http://localhost:${server.port}/api/v1`;
    expect(failed(await checkApi(base, 0))).toEqual(["Health api"]);
    status = 200;
    expect(failed(await checkApi(base, 0))).toEqual([]);
    await server.stop(true);
    expect(failed(await checkApi(base, 0))).toEqual(["Health api"]);
    expect(failed(await checkApi(undefined))).toEqual(["Health api"]);
  });
});

describe("setup-storage & bootstrap: project berbeda ditolak", () => {
  const mismatched = {
    DATABASE_URL: pooler(PROD),
    SUPABASE_URL: api(STAGING),
    SUPABASE_SERVICE_ROLE_KEY: "kunci-palsu-a1-cukup-panjang",
  };
  for (const [name, args] of [
    ["setup-storage.ts", []],
    ["bootstrap-super-admin.ts", ["--email", "sa@example.test"]],
    ["bootstrap-super-admin.ts", ["--email", "sa@example.test", "--dry-run"]],
  ] as [string, string[]][])
    test(`${name} ${args.join(" ")}`, () => {
      const result = run(name, args, mismatched);
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain("project yang berbeda");
      expect(result.output).not.toContain(PASSWORD);
      expect(result.output).not.toContain("kunci-palsu");
    });
});

// Database sementara di Postgres lokal/CI; skema auth & storage Supabase ditiru seperlunya.
describe("check-production db", () => {
  const name = `check_prod_${crypto.randomUUID().slice(0, 8)}`;
  const adminUrl = process.env.DATABASE_URL as string;
  const admin = new Client({ connectionString: adminUrl });
  let db: Client;
  const MIGRATIONS = new Map([
    ["1_awal", "a".repeat(64)],
    ["2_lanjut", "b".repeat(64)],
  ]);
  const check = (mode: "pertama" | "lanjutan") => checkDatabase(db, mode, MIGRATIONS);

  beforeAll(async () => {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    db = new Client({ connectionString: url.href });
    await db.connect();
  });
  afterAll(async () => {
    await db?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  const reset = async () => {
    await db.query(`
      DROP SCHEMA IF EXISTS auth, storage, employee CASCADE;
      DROP SCHEMA public CASCADE; CREATE SCHEMA public;
      CREATE SCHEMA auth; CREATE TABLE auth.users (id int);
      CREATE SCHEMA storage; CREATE TABLE storage.objects (id int);
      CREATE TABLE storage.buckets (id int);`);
  };

  test("pertama: project Supabase kosong lolos", async () => {
    await reset();
    expect(failed(await check("pertama"))).toEqual([]);
  });

  test("pertama: setiap sisa isi ditolak", async () => {
    for (const sql of [
      "CREATE SCHEMA employee",
      "CREATE TABLE public.sisa (id int)",
      "CREATE VIEW public.sisa AS SELECT 1 AS x",
      "CREATE TYPE public.sisa AS ENUM ('a')",
      `CREATE FUNCTION public.sisa() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
       CREATE TRIGGER sisa AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.sisa()`,
      "INSERT INTO storage.buckets VALUES (1)",
      "CREATE TABLE auth._prisma_migrations (id int)",
      "INSERT INTO auth.users VALUES (1)",
      "INSERT INTO storage.objects VALUES (1)",
      "DROP TABLE auth.users",
    ]) {
      await reset();
      await db.query(sql);
      expect({ sql, failed: failed(await check("pertama")).length }).toEqual({ sql, failed: 1 });
    }
  });

  const history = async (rows: string) => {
    await reset();
    await db.query(`
      CREATE TABLE public._prisma_migrations (migration_name text, checksum text,
        finished_at timestamptz, rolled_back_at timestamptz);
      ${rows ? `INSERT INTO public._prisma_migrations VALUES ${rows}` : ""}`);
  };
  const APPLIED = `('1_awal','${"a".repeat(64)}',now(),null)`;

  test("lanjutan: migrasi yang belum diterapkan boleh; baris rolled back diabaikan", async () => {
    await history(`${APPLIED}, ('2_lanjut','x',null,now())`);
    const checks = await check("lanjutan");
    expect(failed(checks)).toEqual([]);
    expect(checks.some((c) => c.reason?.includes("1 belum diterapkan"))).toBe(true);
  });

  test("lanjutan: riwayat kosong, gagal, tak dikenal, atau checksum beda ditolak", async () => {
    await reset();
    expect(failed(await check("lanjutan"))).toHaveLength(1);
    for (const rows of [
      "",
      `('1_awal','${"a".repeat(64)}',null,now())`,
      `${APPLIED}, ('2_lanjut','${"b".repeat(64)}',null,null)`,
      `${APPLIED}, ('3_asing','c',now(),null)`,
      `('1_awal','beda',now(),null)`,
    ]) {
      await history(rows);
      expect({ rows, failed: failed(await check("lanjutan")).length }).toEqual({ rows, failed: 1 });
    }
  });

  test("pertama ditolak pada database yang sudah dimigrasi", async () => {
    await history(APPLIED);
    expect(failed(await check("pertama")).length).toBeGreaterThan(0);
  });

  test("nama dari database tidak bisa memalsukan baris log; nama kosong tetap ditolak", async () => {
    await history(`${APPLIED}, (E'x\\n::error::palsu','c',now(),null), ('','c',now(),null)`);
    const checks = await check("lanjutan");
    expect(failed(checks)).toEqual(["Migrasi tidak dikenal repo"]);
    expect(JSON.stringify(checks)).not.toMatch(/\\n|::/);
    await history(`${APPLIED}, ('','c',now(),null)`);
    expect(failed(await check("lanjutan"))).toEqual(["Migrasi tidak dikenal repo"]);
  });

  test("setiap query berjalan dalam transaksi read-only, dan ditutup juga saat gagal", async () => {
    await reset();
    const readOnly: unknown[] = [];
    const spy = {
      query: async (sql: string) => {
        if (sql.startsWith("SELECT"))
          readOnly.push(
            (await db.query("SHOW transaction_read_only")).rows[0].transaction_read_only,
          );
        if (sql.includes("storage.objects")) throw new Error("sengaja");
        return db.query(sql);
      },
    };
    await expect(checkDatabase(spy, "pertama", MIGRATIONS)).rejects.toThrow("sengaja");
    expect(readOnly.length).toBeGreaterThan(3);
    expect(new Set(readOnly)).toEqual(new Set(["on"]));
    expect((await db.query("SHOW transaction_read_only")).rows[0].transaction_read_only).toBe(
      "off",
    );
  });

  test("lanjutan lolos pada database yang benar-benar dimigrasi Prisma dari repo ini", async () => {
    const repo = readRepoMigrations();
    expect(repo.size).toBeGreaterThan(80);
    // DB developer boleh berisi migrasi dari branch lain.
    const checks = await checkDatabase(admin, "lanjutan", repo);
    expect(checks[0]?.reason).toContain(" 0 belum diterapkan");
    const problems = failed(checks);
    expect(problems.filter((name) => name !== "Migrasi tidak dikenal repo")).toEqual([]);
  });
});
