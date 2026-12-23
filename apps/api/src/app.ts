import { OpenAPIHono } from "@hono/zod-openapi";
import type { ErrorBody, ErrorCode } from "@hris/shared";
import type { Context } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { type ActorLoader, enforceOnboardingLock, loadActor } from "./core/access/index.ts";
import { type AppVersionPolicy, appVersionGate } from "./core/app-version.ts";
import { authenticate, createSupabaseVerifier, type TokenVerifier } from "./core/auth/index.ts";
import { pingDatabase } from "./core/db.ts";
import { registerDevRoutes } from "./core/dev.ts";
import { registerDevAccountRoutes } from "./core/dev-accounts.ts";
import { supabaseTarget, switchable } from "./core/dev-runtime.ts";
import { createLogSender, createSmtpSender, type EmailSender } from "./core/email.ts";
import {
  AppError,
  INTERNAL_ERROR_MESSAGE,
  UnauthenticatedError,
  ValidationError,
} from "./core/errors.ts";
import {
  createServiceAccountDrive,
  type GoogleDriveReader,
  UNCONFIGURED_DRIVE,
} from "./core/google-drive.ts";
import { type DatabaseCheck, registerHealth } from "./core/health.ts";
import { createLogger, type Logger, redactPath, requestLogger } from "./core/logger.ts";
import { registerOpenApi } from "./core/openapi.ts";
import { createFcmSender, type PushSender, UNCONFIGURED_PUSH } from "./core/push.ts";
import { detectSchemaGap, SchemaOutdatedError } from "./core/schema-drift.ts";
import { createSupabaseStorage, type StorageAdmin, UNCONFIGURED_STORAGE } from "./core/storage.ts";
import {
  type AuthAdmin,
  createSupabaseAdmin,
  FALLBACK_ANONYMOUS_AUTH_DOMAIN,
  UNCONFIGURED_AUTH_ADMIN,
} from "./core/supabase-admin.ts";
import { type Env, getEnv } from "./env.ts";
import { registerCronRoutes } from "./jobs/cron.ts";
import { registerAnalyticsRoutes } from "./modules/analytics/index.ts";
import { registerAppraisalRoutes } from "./modules/appraisal/index.ts";
import { configureApproval, registerApprovalRoutes } from "./modules/approval/index.ts";
import { registerAssetRoutes, runAssetDaily } from "./modules/asset/index.ts";
import {
  closeOverdueDays,
  countAttendanceByMonth,
  employeesWithRosterOn,
  extendAllRosters,
  markNoAttendanceAlpha,
  purgeSelfies,
  registerAttendanceRoutes,
  runApprovalDigest,
  runAttendanceReminders,
} from "./modules/attendance/index.ts";
import { registerContractRoutes, registerThlAttendanceCounter } from "./modules/contract/index.ts";
import { registerDisciplineRoutes, runDisciplineDaily } from "./modules/discipline/index.ts";
import {
  configureEmployee,
  correctEmployeeContract,
  createEmployeeContract,
  employeeLoginDirectory,
  employeeMasterDataSupport,
  employeeScopeForIam,
  endEmployeeContract,
  extendEmployeeContract,
  getEmployeeBriefs,
  getEmployeeContracts,
  processOnboardingInvitations,
  promoteEmployee,
  purgeCancelledCandidates,
  purgeStaleLinkRegistrations,
  registerEmployeeRoutes,
  registerOnboardingLinkRoutes,
  registerRosterCoverage,
  remindStaleInvitations,
  scopeRequestActor,
  setEmployeeDailyWage,
} from "./modules/employee/index.ts";
import {
  findActiveExternalByNationalIds,
  registerExternalWorkerRoutes,
} from "./modules/external-worker/index.ts";
import { configureIam, loadActor as loadIamActor, registerIamRoutes } from "./modules/iam/index.ts";
import {
  purgeLeaveLocationPhotos,
  registerLeaveRoutes,
  runLeaveDaily,
  runLeaveLocationDaily,
} from "./modules/leave/index.ts";
import { configureNotification, registerNotificationRoutes } from "./modules/notification/index.ts";
import { configureOrganization, registerOrganizationRoutes } from "./modules/organization/index.ts";
import { registerPayrollRoutes } from "./modules/payroll/index.ts";
import { registerReportRoutes } from "./modules/report/index.ts";

export interface AppDeps {
  logger: Logger;
  corsOrigins: string[];
  checkDatabase: DatabaseCheck;
  tokenVerifier: TokenVerifier;
  actorLoader: ActorLoader;
  authAdmin: AuthAdmin;
  storage: StorageAdmin;
  /** PLAN §3.3: prefix path objek Storage (lokal `dev/<nama>/`, staging/produksi kosong). */
  storagePathPrefix: string;
  appUrl: string;
  emailSender: EmailSender;
  cronSecret: string | undefined;
  /** D-045: batas undangan aktivasi per jam. */
  onboardingInvitesPerHour: number;
  /** D-048: domain alamat login NIK (per lingkungan; kosong = nonaktif). */
  loginEmailDomain: string | undefined;
  /** D-060: Google Drive (service account) untuk lampiran Import. */
  googleDrive: GoogleDriveReader;
  /** MOB-D6: pengirim push FCM ke app mobile. */
  pushSender: PushSender;
  /** MOB-D7: versi minimum app mobile; undefined = semua versi diterima. */
  appVersion: AppVersionPolicy | undefined;
}

// Hanya terjadi saat NODE_ENV=test tanpa SUPABASE_URL (env.ts mewajibkannya di tempat lain).
const REJECT_ALL_VERIFIER: TokenVerifier = {
  verify: async () => {
    throw new UnauthenticatedError();
  },
};

// Target Supabase dibaca lewat supabaseTarget(): sama dengan env, kecuali ditukar tombol switch (dev).
// Gagal-tertutup: NODE_ENV=test tidak pernah memakai Auth Admin sungguhan (pakai tests/helpers/auth-admin.ts).
export function defaultAuthAdmin(): AuthAdmin {
  const { url, serviceRoleKey } = supabaseTarget();
  return getEnv().NODE_ENV !== "test" && url && serviceRoleKey
    ? createSupabaseAdmin(url, serviceRoleKey)
    : UNCONFIGURED_AUTH_ADMIN;
}

// D-037: test tidak pernah menyentuh bucket sungguhan (pakai tests/helpers/storage.ts).
function defaultStorage(): StorageAdmin {
  const { url, serviceRoleKey } = supabaseTarget();
  return getEnv().NODE_ENV !== "test" && url && serviceRoleKey
    ? createSupabaseStorage(url, serviceRoleKey)
    : UNCONFIGURED_STORAGE;
}

// D-060: test tidak pernah memanggil Google (pakai pembaca palsu lewat overrides).
function defaultGoogleDrive(): GoogleDriveReader {
  const { NODE_ENV, GOOGLE_SERVICE_ACCOUNT_JSON } = getEnv();
  return NODE_ENV !== "test" && GOOGLE_SERVICE_ACCOUNT_JSON
    ? createServiceAccountDrive(GOOGLE_SERVICE_ACCOUNT_JSON)
    : UNCONFIGURED_DRIVE;
}

// D-025: SMTP hanya bila lengkap (staging/produksi); lokal → email dicatat ke log saja.
// NODE_ENV=test selalu log: test tidak boleh mengirim email sungguhan walau `.env` berisi SMTP_*.
export function selectEmailSender(env: Env, logger: Logger): EmailSender {
  const { NODE_ENV, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM } = env;
  return NODE_ENV !== "test" && SMTP_HOST && SMTP_PORT && SMTP_USER && SMTP_PASS && EMAIL_FROM
    ? createSmtpSender({
        host: SMTP_HOST,
        port: SMTP_PORT,
        user: SMTP_USER,
        pass: SMTP_PASS,
        from: EMAIL_FROM,
      })
    : createLogSender(logger);
}

// MOB-D6: test tidak pernah mengirim push sungguhan (pakai pengirim palsu lewat overrides).
function defaultPushSender(): PushSender {
  const { NODE_ENV, FCM_SERVICE_ACCOUNT_JSON } = getEnv();
  return NODE_ENV !== "test" && FCM_SERVICE_ACCOUNT_JSON
    ? createFcmSender(FCM_SERVICE_ACCOUNT_JSON)
    : UNCONFIGURED_PUSH;
}

function defaultAppVersion(): AppVersionPolicy | undefined {
  const { MOBILE_MIN_VERSION, MOBILE_APK_URL } = getEnv();
  return MOBILE_MIN_VERSION
    ? { minVersion: MOBILE_MIN_VERSION, downloadUrl: MOBILE_APK_URL ?? null }
    : undefined;
}

function defaultVerifier(): TokenVerifier {
  const supabaseUrl = supabaseTarget().url;
  return supabaseUrl ? createSupabaseVerifier({ supabaseUrl }) : REJECT_ALL_VERIFIER;
}

const HTTP_STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  400: "VALIDATION_ERROR",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "BUSINESS_RULE_VIOLATION",
};

function errorJson(
  c: Context,
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  details?: unknown[],
) {
  const body: ErrorBody = {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
      requestId: c.get("requestId"),
    },
  };
  return c.json(body, status);
}

export function createApp(overrides: Partial<AppDeps> = {}): OpenAPIHono {
  registerThlAttendanceCounter(countAttendanceByMonth);
  registerRosterCoverage(async (ids, isoDate) =>
    employeesWithRosterOn(ids, new Date(`${isoDate}T00:00:00.000Z`)),
  );
  const logger = overrides.logger ?? createLogger(getEnv().LOG_LEVEL);
  // DEV-only: client Supabase dibangun ulang saat tombol switch menukar target (core/dev.ts).
  const live = <T extends object>(build: () => T): T =>
    getEnv().NODE_ENV === "development" ? switchable(build) : build();
  const deps: AppDeps = {
    logger,
    corsOrigins: overrides.corsOrigins ?? getEnv().CORS_ORIGINS,
    checkDatabase: overrides.checkDatabase ?? pingDatabase,
    tokenVerifier: overrides.tokenVerifier ?? live(defaultVerifier),
    // D-040: iam memuat role/grant/PT penugasan; employee melengkapi PT tempat aktor terdaftar.
    actorLoader:
      overrides.actorLoader ??
      (async (authUserId) => {
        const actor = await loadIamActor(authUserId);
        return actor ? scopeRequestActor(actor) : null;
      }),
    authAdmin: overrides.authAdmin ?? live(defaultAuthAdmin),
    storage: overrides.storage ?? live(defaultStorage),
    storagePathPrefix: overrides.storagePathPrefix ?? getEnv().STORAGE_PATH_PREFIX,
    appUrl: overrides.appUrl ?? getEnv().APP_URL,
    emailSender: overrides.emailSender ?? selectEmailSender(getEnv(), logger),
    cronSecret: "cronSecret" in overrides ? overrides.cronSecret : getEnv().CRON_SECRET,
    onboardingInvitesPerHour:
      overrides.onboardingInvitesPerHour ?? getEnv().ONBOARDING_INVITES_PER_HOUR,
    loginEmailDomain:
      "loginEmailDomain" in overrides ? overrides.loginEmailDomain : getEnv().LOGIN_EMAIL_DOMAIN,
    googleDrive: overrides.googleDrive ?? defaultGoogleDrive(),
    pushSender: overrides.pushSender ?? defaultPushSender(),
    appVersion: "appVersion" in overrides ? overrides.appVersion : defaultAppVersion(),
  };
  // D-045: undangan aktivasi kembali ke /auth/callback web (atur password).
  const invitations = {
    authAdmin: deps.authAdmin,
    redirectTo: `${deps.appUrl.replace(/\/+$/, "")}/auth/callback`,
    perHour: deps.onboardingInvitesPerHour,
    loginEmailDomain: deps.loginEmailDomain,
    logger: deps.logger,
  };
  configureNotification({
    sender: deps.emailSender,
    appUrl: deps.appUrl,
    logger: deps.logger,
    push: deps.pushSender,
  });
  configureIam({ employeeScope: employeeScopeForIam });
  // D-049: organization tidak membaca tabel employee; jumlah pemakai & gabungkan disuntik dari employee.
  configureOrganization({ employeeSupport: employeeMasterDataSupport });
  // EXT-D7: employee tidak membaca tabel tenaga eksternal; pencarian NIK aktifnya disuntikkan.
  configureEmployee({ findActiveExternal: findActiveExternalByNationalIds });
  configureApproval({ employeeNames: getEmployeeBriefs });

  const app = new OpenAPIHono({
    // PROMPT §5: input yang tidak lolos Zod → 400 VALIDATION_ERROR lewat envelope standar.
    // Hanya path & pesan issue; nilai input tidak dikembalikan supaya tidak memantulkan data sensitif.
    defaultHook: (result) => {
      if (!result.success) {
        throw new ValidationError(
          result.error.issues.map((issue) => ({
            path: issue.path.join("."),
            code: issue.code,
            message: issue.message,
          })),
        );
      }
    },
  });

  app.use("*", requestId({ generator: () => crypto.randomUUID() }));
  app.use("*", requestLogger(deps.logger));
  app.use("*", secureHeaders());
  app.use(
    "*",
    cors({
      origin: deps.corsOrigins,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type", "X-Request-Id", "Idempotency-Key"],
      exposeHeaders: ["X-Request-Id"],
      maxAge: 600,
    }),
  );

  // Respons API berisi data pribadi/per akun: jangan disimpan cache browser/proxy (PLAN §10 PDP).
  // Cache sisi klien diatur TanStack Query di memori, bukan cache HTTP.
  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "private, no-store");
  });

  app.use("/api/*", appVersionGate(deps.appVersion));

  registerOpenApi(app);
  registerHealth(app, deps.checkDatabase);

  // Endpoint terproteksi: verifikasi JWT → muat akun, role, grant dari DB (D-008).
  // D-045 b: calon onboarding yang belum disetujui hanya boleh memakai endpoint wizard.
  const protect = [
    authenticate(deps.tokenVerifier),
    loadActor(deps.actorLoader),
    enforceOnboardingLock(),
  ];
  registerIamRoutes(app, {
    protect,
    authAdmin: deps.authAdmin,
    appUrl: deps.appUrl,
    passwordReset: {
      emailSender: deps.emailSender,
      directory: employeeLoginDirectory,
      logger: deps.logger,
    },
  });
  registerNotificationRoutes(app, { protect });
  registerPayrollRoutes(app, { protect });
  registerOrganizationRoutes(app, { protect });
  // ARS-D1–D6 (Arsip 2a): aset per unit & pembagian APD.
  registerAssetRoutes(app, { protect });
  // ARS-D7–D13 (Arsip 2b): surat peringatan.
  registerDisciplineRoutes(app, { protect });
  registerAppraisalRoutes(app, { protect });
  // ARS-D16/D17 (Arsip 3): laporan batch 1.
  registerReportRoutes(app, { protect });
  // DSB-D1: dashboard analitik SDM & biaya.
  registerAnalyticsRoutes(app, { protect });
  // Time Management (D-067–D-072): mesin approval & modul attendance.
  registerApprovalRoutes(app, { protect });
  registerAttendanceRoutes(app, {
    protect,
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
  });
  registerLeaveRoutes(app, {
    protect,
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
  });
  registerContractRoutes(app, {
    protect,
    handlers: {
      read: getEmployeeContracts,
      setWage: setEmployeeDailyWage,
      create: createEmployeeContract,
      extend: extendEmployeeContract,
      correct: correctEmployeeContract,
      promote: promoteEmployee,
      fail: (ctx, id, input) =>
        endEmployeeContract(ctx, id, undefined, input, { authAdmin: deps.authAdmin }, true),
      end: (ctx, id, contractId, input) =>
        endEmployeeContract(ctx, id, contractId, input, { authAdmin: deps.authAdmin }),
    },
  });
  registerEmployeeRoutes(app, {
    protect,
    authAdmin: deps.authAdmin,
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
    invitations,
    loginEmailDomain: deps.loginEmailDomain,
    googleDrive: deps.googleDrive,
  });
  // EXT-D5: tenaga Vendor/Outsourcing.
  registerExternalWorkerRoutes(app, {
    protect,
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
    googleDrive: deps.googleDrive,
  });
  // ONB-D11: link pendaftaran publik (rute HR + rute publik tanpa `protect`).
  registerOnboardingLinkRoutes(app, { protect, invitations, appUrl: deps.appUrl });
  registerCronRoutes(app, {
    cronSecret: deps.cronSecret,
    logger: deps.logger,
    // D-045: cadangan pemroses antrean undangan (Vercel Hobby: maks 1×/hari).
    // D-045 d: satu cron harian onboarding — hapus calon batal > 30 hari, pengingat undangan > 14 hari,
    // lalu sisa antrean undangan (Vercel Hobby: maks 1×/hari per cron).
    extraJobs: {
      "onboarding-maintenance": async () => {
        const maintenance = {
          authAdmin: deps.authAdmin,
          storage: deps.storage,
          anonymousDomain: deps.loginEmailDomain ?? FALLBACK_ANONYMOUS_AUTH_DOMAIN,
          logger: deps.logger,
        };
        return {
          purge: await purgeCancelledCandidates(maintenance),
          // ONB-D11: pendaftar link tanpa aktivasi > 7 hari + catatan rate limit > 24 jam.
          purgeLinkRegistrations: await purgeStaleLinkRegistrations(maintenance),
          reminders: await remindStaleInvitations(),
          invitations: await processOnboardingInvitations(null, invitations),
        };
      },
      // D-069: perpanjang roster semua crew sampai horizon pengaturan Time Management.
      "roster-extend": () => extendAllRosters(),
      // D-070: hari absen tanpa absen pulang → NO_CHECKOUT + approval; D-013: retensi selfie 12 bulan.
      "attendance-daily": async () => ({
        noCheckout: await closeOverdueDays(),
        // TM-D3: hari kerja tanpa absen sama sekali → Alpha (koreksi s.d. tanggal kerja + 3 hari).
        noAttendance: await markNoAttendanceAlpha(),
        // Lokal (bukan produksi): foto absen disimpan selamanya (permintaan pemilik projek 2026-10-12).
        purgeSelfies:
          getEnv().NODE_ENV === "production" ? await purgeSelfies() : { purged: 0, skipped: true },
        // TM-D72: foto lokasi cuti mengikuti retensi selfie (produksi saja, sama seperti selfie).
        purgeLeaveLocationPhotos:
          getEnv().NODE_ENV === "production"
            ? await purgeLeaveLocationPhotos()
            : { purged: 0, skipped: true },
      }),
      // TM-D2: pengingat Clock In/Out per shift + hari terakhir koreksi Alpha (disarankan tiap 30 menit).
      "attendance-reminders": () => runAttendanceReminders(),
      // Ringkasan antrean keputusan harian untuk SA/HR/atasan (rekomendasi OD-15).
      // TM-D69: pengingat foto lokasi cuti & notifikasi HR ikut cron pagi ini (08.00 WITA), bukan
      // leave-daily yang jalan tengah malam.
      "approval-digest": async () => ({
        ...(await runApprovalDigest()),
        leaveLocation: await runLeaveLocationDaily(),
      }),
      // D-072 + TM-D9/D103/D104: cuti bersama tanpa absen, jatah (saat tanggal masuk tiba), sisa tahun
      // lalu hangus setelah 31 Mar, pelunasan hutang akhir Jan, hak cuti karyawan keluar.
      "leave-daily": () => runLeaveDaily(),
      // ARS-D5/D6: pinjaman terlambat, APD jatuh tempo ganti, aset karyawan keluar.
      "asset-daily": () => runAssetDaily(),
      // ARS-D8/D9: SP kedaluwarsa + pengingat konfirmasi.
      "discipline-daily": () => runDisciplineDaily(),
    },
  });

  // DEV-ONLY: tombol switch DB lokal ⇄ Supabase dari web. Tidak pernah ada di staging/produksi
  // (NODE_ENV=production/test) sehingga tak bisa dipakai menukar koneksi DB di lingkungan nyata.
  if (getEnv().NODE_ENV === "development") {
    registerDevRoutes(app, { logger: deps.logger });
    registerDevAccountRoutes(app);
  }

  app.notFound((c) => errorJson(c, 404, "NOT_FOUND", "Endpoint tidak ditemukan."));

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return errorJson(c, err.status, err.code, err.message, err.details);
    }
    if (err instanceof HTTPException) {
      const code = HTTP_STATUS_TO_CODE[err.status];
      if (code) {
        const message =
          code === "VALIDATION_ERROR" ? "Format permintaan tidak valid." : "Permintaan ditolak.";
        return errorJson(c, err.status, code, message);
      }
    }
    // Skema DB aktif tertinggal dari kode (tabel/kolom belum ada) → 503 SCHEMA_OUTDATED yang jelas.
    const gap = detectSchemaGap(err);
    if (gap) {
      const outdated = new SchemaOutdatedError(gap, getEnv().NODE_ENV !== "production");
      deps.logger.warn("schema outdated", {
        requestId: c.get("requestId"),
        path: redactPath(c.req.path),
        ...gap,
      });
      return errorJson(c, outdated.status, outdated.code, outdated.message, outdated.details);
    }
    // Detail hanya di log server (PROMPT §5: 500 INTERNAL_ERROR).
    deps.logger.error("unhandled error", { requestId: c.get("requestId"), error: err });
    return errorJson(c, 500, "INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE);
  });

  return app;
}
