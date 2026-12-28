import { z } from "zod";
import {
  databaseProjectRef,
  PRODUCTION_PROJECT_REF,
  supabaseProjectRef,
} from "./core/project-ref.ts";

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === "" ? undefined : value));

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DIRECT_URL: optionalString,

    CORS_ORIGINS: z
      .string()
      .default("http://localhost:5173")
      .transform((value) =>
        value
          .split(",")
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      ),
    APP_URL: z.url().default("http://localhost:5173"),

    // Wajib di luar NODE_ENV=test (verifikasi JWT via JWKS, core/auth). Test memakai verifier pengganti.
    SUPABASE_URL: optionalString.pipe(z.url().optional()),
    SUPABASE_SERVICE_ROLE_KEY: optionalString,
    // Produksi: ref project Supabase yang wajib dipakai. Terisi = api menolak start bila DATABASE_URL atau
    // SUPABASE_URL menunjuk project lain (nilai Secret Vercel tidak bisa diperiksa sebelum deploy).
    EXPECTED_PROJECT_REF: optionalString,
    CRON_SECRET: optionalString,
    SMTP_HOST: optionalString,
    SMTP_PORT: optionalString
      .transform((value) => (value === undefined ? undefined : Number(value)))
      .pipe(z.number().int().min(1).max(65535).optional()),
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    EMAIL_FROM: optionalString,
    // D-045: batas undangan aktivasi per jam (di bawah limit email Supabase Auth ± 30/jam).
    ONBOARDING_INVITES_PER_HOUR: optionalString
      .transform((value) => (value === undefined ? 25 : Number(value)))
      .pipe(z.number().int().min(1).max(1000)),
    // D-048: domain alamat login turunan NIK, PER LINGKUNGAN (Auth staging dipakai bersama lokal, D-023):
    // lokal `dev-<nama>.login.akselerasi.invalid`, staging `stg.login.akselerasi.invalid`. Kosong = login
    // NIK nonaktif (persetujuan onboarding tidak mengganti email Auth).
    LOGIN_EMAIL_DOMAIN: optionalString.pipe(
      z
        .string()
        .regex(
          /^(?=.{3,200}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/,
          "lowercase hostname, e.g. stg.login.akselerasi.invalid",
        )
        .optional(),
    ),
    // D-060: isi file kunci service account Google (JSON satu baris) untuk lampiran Drive di Import.
    // Kosong = lampiran tercatat di antrean, belum bisa diproses.
    GOOGLE_SERVICE_ACCOUNT_JSON: optionalString,
    // MOB-D6: isi file kunci service account Firebase (JSON satu baris) untuk push FCM. Kosong = tanpa push.
    FCM_SERVICE_ACCOUNT_JSON: optionalString,
    // MOB-D7: versi minimum app mobile (MAJOR.MINOR.PATCH). Kosong = semua versi diterima.
    MOBILE_MIN_VERSION: optionalString.pipe(
      z
        .string()
        .regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/, "MAJOR.MINOR.PATCH, e.g. 1.0.0")
        .optional(),
    ),
    // MOB-D4: tautan unduh APK terbaru, dikirim bersama galat APP_UPDATE_REQUIRED.
    MOBILE_APK_URL: optionalString.pipe(z.url().optional()),
    // TM-D102: jatah cuti otomatis (cron `leave-daily` & job SA `grant`). Bawaan MATI; hanya "true" = hidup.
    LEAVE_DAILY_GRANT_ENABLED: z
      .string()
      .optional()
      .transform((value) => value === "true"),
    // PLAN §3.3: lokal `dev/<nama-developer>/` (bucket staging dipakai bersama); staging/produksi kosong.
    STORAGE_PATH_PREFIX: z
      .string()
      .regex(/^(?:[a-z0-9][a-z0-9-]*\/)*$/, "lowercase segments ending with '/', e.g. dev/name/")
      .max(64)
      .default(""),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "test" && !env.SUPABASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_URL"],
        message: "required outside NODE_ENV=test",
      });
    }
    const expected = env.EXPECTED_PROJECT_REF;
    // Tanpa EXPECTED_PROJECT_REF koneksi tidak memakai TLS (core/db.ts); berlaku juga untuk skrip dari laptop.
    // Teks mentah: URL dengan ?host= dll. tidak dikenali databaseProjectRef, tetapi tetap menuju produksi.
    if (!expected && env.DATABASE_URL.includes(PRODUCTION_PROJECT_REF))
      ctx.addIssue({
        code: "custom",
        path: ["EXPECTED_PROJECT_REF"],
        message: "required for the production database",
      });
    if (expected && databaseProjectRef(env.DATABASE_URL) !== expected)
      ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "not EXPECTED_PROJECT_REF" });
    // `pg` membuang CA dari db.ts bila URL membawa parameter SSL (mis. sslmode=disable).
    if (expected && /[?#]/.test(env.DATABASE_URL))
      ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "must not have parameters" });
    if (expected && supabaseProjectRef(env.SUPABASE_URL) !== expected)
      ctx.addIssue({ code: "custom", path: ["SUPABASE_URL"], message: "not EXPECTED_PROJECT_REF" });
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Hanya nama variabel & alasan; nilai env (bisa berisi rahasia) tidak pernah ditampilkan.
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment variables: ${problems}`);
  }
  return result.data;
}

let cached: Env | undefined;

// Lazy supaya import modul tidak gagal sebelum env siap (mis. saat test mengganti env).
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
