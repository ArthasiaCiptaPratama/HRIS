// Pemeriksaan sebelum deploy produksi (deploy-production.yml). BACA SAJA.
// Pakai: bun run check:production env --api <file> --web <file>   (file hasil `vercel pull`, path absolut)
//        bun run check:production db --mode pertama|lanjutan      (membaca DIRECT_URL)
//        bun run check:production api --web <file>                (sesudah deploy api)
// Log Actions repo ini publik: hanya nama env, nama skema/migrasi, dan alasan tetap yang dicetak.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parse } from "dotenv";
import { Client } from "pg";
import {
  databaseProjectRef,
  isLocalHostname,
  supabaseProjectRef,
} from "../src/core/project-ref.ts";
import { SUPABASE_SSL } from "../src/core/supabase-ca.ts";
import { parseEnv } from "../src/env.ts";
import { PRODUCTION_PROJECT_REF } from "./db-target.ts";

export type Check = { name: string; status: "ok" | "gagal" | "tidak terbaca"; reason?: string };
type EnvMap = Record<string, string | undefined>;

const result = (name: string, problem: string | false | null | undefined): Check =>
  problem ? { name, status: "gagal", reason: problem } : { name, status: "ok" };

// ---------------------------------------------------------------------------
// Env Vercel

/** Ditulis Vercel CLI (61.1.0) untuk Secret, yang nilainya tidak bisa dibaca ulang. */
const VERCEL_SECRET_PLACEHOLDER = "[SENSITIVE]";
const SECRETS = new Set(["DATABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "SMTP_PASS"]);
const OPTIONAL_SECRETS = ["GOOGLE_SERVICE_ACCOUNT_JSON", "FCM_SERVICE_ACCOUNT_JSON"];
const unreadable = (name: string): Check => ({
  name,
  status: "tidak terbaca",
  reason: "ada, nilai tidak terbaca (Secret), belum terbukti benar",
});

/** Aturan env.ts yang dipakai api saat start; pesannya hanya memuat nama env dan alasan. */
function runtimeProblem(api: EnvMap): string | null {
  const readable = databaseProjectRef(api.DATABASE_URL) !== null;
  try {
    parseEnv({
      ...api,
      // Pengganti agar aturan lain tetap diuji; DATABASE_URL sendiri dilaporkan terpisah.
      ...(!readable && {
        DATABASE_URL: `postgresql://postgres@db.${PRODUCTION_PROJECT_REF}.supabase.co/postgres`,
      }),
    });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "ditolak env.ts";
  }
}

function webUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "bukan URL";
  }
  if (url.protocol !== "https:") return "harus https";
  if (isLocalHostname(url.hostname)) return "alamat lokal";
  return /staging|demo/i.test(url.hostname) ? "alamat staging/demo" : null;
}

function postgresProblem(value: string | undefined, port: string): string | null {
  if (databaseProjectRef(value) !== PRODUCTION_PROJECT_REF) return "bukan project produksi";
  const url = new URL(value as string);
  // `pg` dan Prisma membaca parameter secara berbeda (mis. ?host=, ?schema=); TLS diatur di db.ts dan workflow.
  // Teks mentah, bukan url.search: "?" atau "#" di ujung terbaca kosong tetapi menghapus opsi TLS migrasi.
  if (/[?#\s]/.test(value as string)) return "tidak boleh memakai parameter URL atau spasi";
  if (url.pathname !== "/postgres") return "nama database harus postgres";
  return url.port === port ? null : `port harus ${port}`;
}

const supabaseProblem = (value: string) =>
  supabaseProjectRef(value) === PRODUCTION_PROJECT_REF ? null : "bukan project produksi";

export function checkEnv(api: EnvMap, web: EnvMap): Check[] {
  const required = (env: EnvMap, name: string, problem?: (value: string) => string | null) => {
    const value = env[name]?.trim();
    if (value === undefined) return result(name, "tidak ada");
    if (value === "") return result(name, "kosong");
    if (value !== VERCEL_SECRET_PLACEHOLDER) return result(name, problem?.(value));
    if (!SECRETS.has(name)) return result(name, "tersimpan sebagai Secret, harus bisa dibaca");
    return unreadable(name);
  };
  const origins = (api.CORS_ORIGINS ?? "").split(",").map((origin) => origin.trim());
  const forbidden = (env: EnvMap, pattern: RegExp) =>
    Object.keys(env)
      .filter((name) => pattern.test(name))
      .map((name) => result(name, "tidak boleh ada di produksi"));

  return [
    required(api, "DATABASE_URL", (value) => postgresProblem(value, "6543")),
    required(api, "SUPABASE_URL", supabaseProblem),
    // Bukti target untuk DATABASE_URL yang tidak terbaca: api menolak start bila ref-nya berbeda.
    required(api, "EXPECTED_PROJECT_REF", (value) =>
      value === PRODUCTION_PROJECT_REF ? null : "bukan project produksi",
    ),
    required(api, "SUPABASE_SERVICE_ROLE_KEY"),
    required(api, "CRON_SECRET"),
    required(api, "CORS_ORIGINS", () => {
      for (const origin of origins) {
        const problem = webUrlProblem(origin);
        if (problem) return problem;
        if (new URL(origin).origin !== origin) return "harus origin saja, tanpa path";
      }
      return null;
    }),
    required(
      api,
      "APP_URL",
      (value) =>
        webUrlProblem(value) ??
        (origins.includes(new URL(value).origin) ? null : "origin tidak ada di CORS_ORIGINS"),
    ),
    required(api, "SMTP_HOST"),
    required(api, "SMTP_PORT"),
    required(api, "SMTP_USER"),
    required(api, "SMTP_PASS"),
    required(api, "EMAIL_FROM"),
    required(api, "LOGIN_EMAIL_DOMAIN", (value) =>
      /^(stg\.|dev-)/.test(value) || !value.endsWith(".invalid")
        ? "harus domain .invalid khusus produksi"
        : null,
    ),
    result("STORAGE_PATH_PREFIX", api.STORAGE_PATH_PREFIX?.trim() && "harus kosong"),
    result("NODE_ENV", api.NODE_ENV && api.NODE_ENV !== "production" && "harus production"),
    ...OPTIONAL_SECRETS.filter((name) => api[name] === VERCEL_SECRET_PLACEHOLDER).map(unreadable),
    ...forbidden(api, /^LOCAL_|^HRIS_ALLOW_REMOTE_DB$/),
    result("Validasi start api (env.ts)", runtimeProblem(api)),
    required(
      web,
      "VITE_API_BASE_URL",
      (value) =>
        webUrlProblem(value) ??
        (value === `${new URL(value).origin}/api/v1` ? null : "harus <origin>/api/v1"),
    ),
    required(web, "VITE_SUPABASE_URL", supabaseProblem),
    // Kunci secret di sini akan ikut terbit di bundle web.
    required(web, "VITE_SUPABASE_ANON_KEY", (value) =>
      value.startsWith("sb_publishable_") ? null : "harus publishable key (sb_publishable_…)",
    ),
    required(web, "VITE_LOGIN_EMAIL_DOMAIN", (value) =>
      value === api.LOGIN_EMAIL_DOMAIN?.trim() ? null : "berbeda dari LOGIN_EMAIL_DOMAIN",
    ),
    ...forbidden(web, /^VITE_.*(SERVICE_ROLE|SECRET)|^VITE_HC_DEV_URL$/),
  ];
}

// ---------------------------------------------------------------------------
// Database

/** Skema bawaan project Supabase (dicek 2026-12-28). Skema lain = database belum kosong. */
const SUPABASE_SCHEMAS = new Set([
  "auth",
  "extensions",
  "graphql",
  "graphql_public",
  "pgbouncer",
  "public",
  "realtime",
  "storage",
  "vault",
]);

const MIGRATIONS_DIR = path.join(import.meta.dirname, "..", "prisma", "migrations");

/** Nama migrasi → checksum seperti yang dicatat Prisma (sha256 isi `migration.sql`). */
export function readRepoMigrations(): Map<string, string> {
  return new Map(
    readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => [
        entry.name,
        createHash("sha256")
          .update(readFileSync(path.join(MIGRATIONS_DIR, entry.name, "migration.sql")))
          .digest("hex"),
      ]),
  );
}

/** Nama dari database masuk ke log publik: karakter lain (mis. baris baru, `::`) bisa memalsukan anotasi. */
const safeNames = (names: string[]) =>
  names
    .sort()
    .map((name) => name.replace(/[^\w.-]/g, "?"))
    .join(", ");

type Queryable = { query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }> };

export async function checkDatabase(
  db: Queryable,
  mode: "pertama" | "lanjutan",
  repo: Map<string, string>,
): Promise<Check[]> {
  await db.query("BEGIN TRANSACTION READ ONLY");
  try {
    return mode === "pertama" ? await checkEmpty(db) : await checkHistory(db, repo);
  } finally {
    await db.query("ROLLBACK");
  }
}

const RELATIONS = `FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','v','m','f','S')`;

async function checkEmpty(db: Queryable): Promise<Check[]> {
  const exists = async (sql: string) =>
    (await db.query(`SELECT EXISTS (${sql}) AS found`)).rows[0]?.found === true;
  const table = (name: string) => exists(`SELECT 1 WHERE to_regclass('${name}') IS NOT NULL`);

  const schemas = (
    await db.query(
      "SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'",
    )
  ).rows
    .map((row) => String(row.nspname))
    .filter((schema) => !SUPABASE_SCHEMAS.has(schema));
  const publicRelations = await exists(
    `SELECT 1 ${RELATIONS} AND n.nspname = 'public' AND NOT EXISTS (
       SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')`,
  );
  const publicTypes = await exists(
    `SELECT 1 FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('e','d')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e')`,
  );
  // Trigger sisa di auth.users (pola umum `handle_new_user`) ikut jalan pada setiap user Auth baru.
  const authTriggers = await exists(
    `SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('auth.users') AND NOT tgisinternal`,
  );
  const history = await exists(
    `SELECT 1 ${RELATIONS} AND n.nspname <> 'public' AND c.relname = '_prisma_migrations'`,
  );
  const hasUsers = await table("auth.users");
  const storageRows = async (name: string) =>
    (await table(`storage.${name}`)) && (await exists(`SELECT 1 FROM storage.${name}`));

  return [
    result("Skema", schemas.length > 0 && `ada skema lain: ${safeNames(schemas)}`),
    result("Skema public", (publicRelations || publicTypes) && "tidak kosong"),
    result("Trigger auth.users", authTriggers && "ada trigger buatan sendiri"),
    result("Riwayat migrasi", history && "sudah ada"),
    result(
      "User Auth",
      !hasUsers
        ? "tabel auth.users tidak ada (bukan project Supabase?)"
        : (await exists("SELECT 1 FROM auth.users")) && "sudah ada user",
    ),
    result("Bucket Storage", (await storageRows("buckets")) && "sudah ada bucket"),
    result("Objek Storage", (await storageRows("objects")) && "sudah ada berkas"),
  ];
}

async function checkHistory(db: Queryable, repo: Map<string, string>): Promise<Check[]> {
  const found = await db.query("SELECT to_regclass('public._prisma_migrations') AS name");
  if (!found.rows[0]?.name) return [result("Riwayat migrasi", "tidak ada; pakai mode pertama")];
  const rows = (
    await db.query(
      `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished
       FROM public._prisma_migrations WHERE rolled_back_at IS NULL`,
    )
  ).rows.map((row) => ({ name: String(row.name), checksum: row.checksum, finished: row.finished }));
  const problem = (label: string, bad: typeof rows) =>
    result(label, bad.length > 0 && `${bad.length}: ${safeNames(bad.map((row) => row.name))}`);
  const applied = rows.filter((row) => row.finished);
  const names = new Set(applied.map((row) => row.name));
  const pending = [...repo.keys()].filter((name) => !names.has(name)).length;
  return [
    rows.length === 0
      ? result("Riwayat migrasi", "kosong")
      : {
          name: "Riwayat migrasi",
          status: "ok",
          reason: `${applied.length} terpasang, ${pending} belum diterapkan`,
        },
    problem(
      "Migrasi gagal/belum selesai",
      rows.filter((row) => !row.finished),
    ),
    problem(
      "Migrasi tidak dikenal repo",
      applied.filter((row) => !repo.has(row.name)),
    ),
    problem(
      "Checksum berbeda dari repo",
      applied.filter((row) => repo.has(row.name) && repo.get(row.name) !== row.checksum),
    ),
  ];
}

// ---------------------------------------------------------------------------
// Api sesudah deploy

/** Api dengan EXPECTED_PROJECT_REF salah tidak bisa start, jadi health 200 = database produksi terhubung. */
export async function checkApi(baseUrl: string | undefined, delayMs = 5_000): Promise<Check[]> {
  const name = "Health api";
  if (!baseUrl) return [result(name, "VITE_API_BASE_URL tidak ada")];
  let problem = "";
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    if (attempt > 1) await Bun.sleep(delayMs);
    try {
      const { status } = await fetch(`${baseUrl}/health`, {
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (status === 200) return [result(name, null)];
      problem = `HTTP ${status}`;
    } catch (error) {
      problem = `tidak terjangkau (${errorCode(error)})`;
    }
  }
  return [result(name, problem)];
}

// ---------------------------------------------------------------------------
// CLI

/** Hanya SQLSTATE/errno; pesan asli bisa memuat host, user, atau nilai. */
export function errorCode(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  return /^[A-Z0-9_]{3,40}$/.test(code) ? code : "tanpa kode";
}

function readEnvFile(file: string | undefined): EnvMap {
  if (!file || !existsSync(file)) throw new UsageError("File env tidak ditemukan.");
  return parse(readFileSync(file));
}

class UsageError extends Error {}

async function runDatabase(mode: string | undefined): Promise<Check[]> {
  if (mode !== "pertama" && mode !== "lanjutan")
    throw new UsageError("--mode harus pertama atau lanjutan.");
  const target = result("DIRECT_URL", postgresProblem(process.env.DIRECT_URL, "5432"));
  if (target.status !== "ok") return [target];
  const client = new Client({
    connectionString: process.env.DIRECT_URL,
    ssl: SUPABASE_SSL,
    connectionTimeoutMillis: 15_000,
    statement_timeout: 30_000,
  });
  // Tanpa listener, putus koneksi mendadak mencetak galat mentah.
  client.on("error", () => {});
  try {
    await client.connect();
    return [target, ...(await checkDatabase(client, mode, readRepoMigrations()))];
  } catch (error) {
    return [target, result("Koneksi/pemeriksaan database", `gagal (${errorCode(error)})`)];
  } finally {
    await client.end().catch(() => {});
  }
}

async function main(): Promise<Check[]> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { api: { type: "string" }, web: { type: "string" }, mode: { type: "string" } },
  });
  if (positionals[0] === "env") return checkEnv(readEnvFile(values.api), readEnvFile(values.web));
  if (positionals[0] === "db") return runDatabase(values.mode);
  if (positionals[0] === "api") return checkApi(readEnvFile(values.web).VITE_API_BASE_URL);
  throw new UsageError(
    "Gunakan: env --api <file> --web <file> | db --mode pertama|lanjutan | api --web <file>",
  );
}

if (import.meta.main) {
  const out = (line: string) => process.stdout.write(`${line}\n`);
  try {
    const checks = await main();
    const icon = { ok: "✔", gagal: "✘", "tidak terbaca": "⚠" };
    for (const { name, status, reason } of checks)
      out(`${icon[status]} ${name}: ${status}${reason ? ` (${reason})` : ""}`);
    if (checks.some((check) => check.status === "gagal")) process.exitCode = 1;
  } catch (error) {
    out(
      `✘ ${error instanceof UsageError ? error.message : `Galat tak terduga (${errorCode(error)})`}`,
    );
    process.exitCode = 1;
  }
}
