import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { passwordResetBodySchema } from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import type { EmailSender } from "../../core/email.ts";
import { ForbiddenError } from "../../core/errors.ts";
import type { Logger } from "../../core/logger.ts";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok, paginatedEnvelope } from "../../core/response.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import { canReadOwnAccount } from "./iam.policy.ts";
import {
  accountInviteQueuedSchema,
  accountSchema,
  assignCompaniesBodySchema,
  auditLogSchema,
  changeRoleBodySchema,
  createGrantBatchBodySchema,
  createGrantBodySchema,
  dashboardLayoutResponseSchema,
  grantAccountSchema,
  grantBatchResultSchema,
  grantSchema,
  idParamSchema,
  inviteAccountBodySchema,
  linkEmployeeBodySchema,
  linkSuggestionSchema,
  listAccountsQuerySchema,
  listAuditLogsQuerySchema,
  listGrantAccountsQuerySchema,
  listGrantsQuerySchema,
  meResponseSchema,
  revokeGrantBatchBodySchema,
  revokeGrantBatchResultSchema,
  revokeGrantBodySchema,
  saveDashboardLayoutBodySchema,
  transferPrimaryBodySchema,
} from "./iam.schema.ts";
import * as service from "./iam.service.ts";
import { type LoginContactDirectory, requestPasswordReset } from "./login.service.ts";

export interface IamRouteDeps {
  /** authenticate + loadActor, dirakit di app.ts. */
  protect: MiddlewareHandler[];
  authAdmin: AuthAdmin;
  /** URL web untuk link undangan (callback set password). */
  appUrl: string;
  /** D-048: lupa password lewat API (tautan dikirim SMTP aplikasi ke email pribadi). */
  passwordReset?: {
    emailSender: EmailSender;
    directory: LoginContactDirectory;
    logger: Logger;
  };
}

const P = API_BASE_PATH;
const security = [{ [BEARER_SCHEME]: [] }];
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const errors = (...codes: (keyof typeof ERROR_RESPONSES)[]) =>
  Object.fromEntries(codes.map((code) => [code, ERROR_RESPONSES[code]]));

function ctxOf(c: Context): service.RequestContext {
  return {
    actor: c.get("actor"),
    requestId: c.get("requestId"),
    ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim(),
  };
}

const routes = {
  passwordReset: createRoute({
    method: "post",
    path: `${P}/auth/password-reset`,
    tags: ["IAM"],
    summary:
      "Lupa password (publik): NIP atau email → tautan ke email pribadi; respons selalu sama",
    request: {
      body: {
        content: { "application/json": { schema: passwordResetBodySchema } },
        required: true,
      },
    },
    responses: {
      200: json("Diterima", dataEnvelope(z.object({ accepted: z.literal(true) }))),
      ...errors(400, 500),
    },
  }),
  me: createRoute({
    method: "get",
    path: `${P}/me`,
    tags: ["IAM"],
    summary: "Profil akun yang sedang login: role, grant aktif, keterhubungan karyawan",
    security,
    responses: {
      200: json("Profil akses akun sendiri", dataEnvelope(meResponseSchema)),
      ...errors(401, 403, 500),
    },
  }),
  getDashboardLayout: createRoute({
    method: "get",
    path: `${P}/me/dashboard-layout`,
    tags: ["IAM"],
    summary: "Susunan widget Dashboard akun sendiri (SA/HR; null = susunan bawaan) — D-065",
    security,
    responses: {
      200: json("Susunan dashboard", dataEnvelope(dashboardLayoutResponseSchema)),
      ...errors(401, 403, 500),
    },
  }),
  saveDashboardLayout: createRoute({
    method: "put",
    path: `${P}/me/dashboard-layout`,
    tags: ["IAM"],
    summary: "Simpan susunan widget Dashboard akun sendiri (SA/HR) — D-065",
    security,
    request: body(saveDashboardLayoutBodySchema),
    responses: {
      200: json("Susunan tersimpan", dataEnvelope(dashboardLayoutResponseSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  resetDashboardLayout: createRoute({
    method: "delete",
    path: `${P}/me/dashboard-layout`,
    tags: ["IAM"],
    summary: "Kembalikan Dashboard akun sendiri ke susunan bawaan (SA/HR) — D-065",
    security,
    responses: {
      200: json("Susunan dihapus", dataEnvelope(dashboardLayoutResponseSchema)),
      ...errors(401, 403, 500),
    },
  }),
  listAccounts: createRoute({
    method: "get",
    path: `${P}/accounts`,
    tags: ["IAM"],
    summary: "Daftar akun (SUPER_ADMIN, HR_ADMIN)",
    security,
    request: { query: listAccountsQuerySchema },
    responses: {
      200: json("Daftar akun", paginatedEnvelope(accountSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  getAccount: createRoute({
    method: "get",
    path: `${P}/accounts/{id}`,
    tags: ["IAM"],
    summary: "Detail akun (SUPER_ADMIN, HR_ADMIN, atau akun sendiri)",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Detail akun", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  inviteAccount: createRoute({
    method: "post",
    path: `${P}/accounts/invite`,
    tags: ["IAM"],
    summary:
      "Undang akun lewat email (SA: semua role kecuali SUPER_ADMIN [Utama saja]; HR: EMPLOYEE)",
    security,
    request: body(inviteAccountBodySchema),
    responses: {
      201: json("Akun dibuat & undangan terkirim", dataEnvelope(accountSchema)),
      202: json(
        "ONB-D2: role Karyawan — masuk antrean Undang Karyawan Terdaftar (lengkapi data)",
        dataEnvelope(accountInviteQueuedSchema),
      ),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  linkEmployee: createRoute({
    method: "put",
    path: `${P}/accounts/{id}/employee`,
    operationId: "linkAccountEmployee",
    tags: ["IAM"],
    summary:
      "Tautkan akun yang belum tertaut ke data karyawan (SA; HR: Karyawan/Manager di PT-nya)",
    security,
    request: { params: idParamSchema, ...body(linkEmployeeBodySchema) },
    responses: {
      200: json("Akun ditautkan", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  linkSuggestions: createRoute({
    method: "get",
    path: `${P}/accounts/{id}/link-suggestions`,
    operationId: "listAccountLinkSuggestions",
    tags: ["IAM"],
    summary: "Saran karyawan untuk ditautkan (email pribadi/kerja sama dengan email akun)",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Saran", dataEnvelope(z.array(linkSuggestionSchema))),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  changeRole: createRoute({
    method: "patch",
    path: `${P}/accounts/{id}/role`,
    tags: ["IAM"],
    summary: "Ubah role akun (SUPER_ADMIN; role SUPER_ADMIN hanya oleh Utama)",
    security,
    request: { params: idParamSchema, ...body(changeRoleBodySchema) },
    responses: {
      200: json("Role diubah", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  assignCompanies: createRoute({
    method: "put",
    path: `${P}/accounts/{id}/companies`,
    tags: ["IAM"],
    summary: "Set penugasan perusahaan akun HR_ADMIN (SUPER_ADMIN; D-040) — menggantikan yang lama",
    security,
    request: { params: idParamSchema, ...body(assignCompaniesBodySchema) },
    responses: {
      200: json("Penugasan diperbarui", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
  deactivate: createRoute({
    method: "post",
    path: `${P}/accounts/{id}/deactivate`,
    tags: ["IAM"],
    summary: "Nonaktifkan akun (SA; HR hanya EMPLOYEE & MANAGER) — user Auth di-ban",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Akun dinonaktifkan", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  reactivate: createRoute({
    method: "post",
    path: `${P}/accounts/{id}/reactivate`,
    tags: ["IAM"],
    summary: "Aktifkan kembali akun (aturan sama dengan nonaktifkan)",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Akun diaktifkan", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  transferPrimary: createRoute({
    method: "post",
    path: `${P}/accounts/primary-super-admin/transfer`,
    tags: ["IAM"],
    summary: "Serahkan status Super Admin Utama (hanya Utama; wajib login ulang ≤ 5 menit)",
    security,
    request: body(transferPrimaryBodySchema),
    responses: {
      200: json("Status Utama diserahkan (akun tujuan)", dataEnvelope(accountSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
  listGrants: createRoute({
    method: "get",
    path: `${P}/grants`,
    tags: ["IAM"],
    summary: "Daftar grant izin (SUPER_ADMIN)",
    security,
    request: { query: listGrantsQuerySchema },
    responses: {
      200: json("Daftar grant", paginatedEnvelope(grantSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  listGrantAccounts: createRoute({
    method: "get",
    path: `${P}/grants/accounts`,
    tags: ["IAM"],
    summary: "Ringkasan grant per akun: izin aktif, kedaluwarsa terdekat, status (SUPER_ADMIN)",
    security,
    request: { query: listGrantAccountsQuerySchema },
    responses: {
      200: json("Ringkasan per akun", paginatedEnvelope(grantAccountSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  createGrant: createRoute({
    method: "post",
    path: `${P}/grants`,
    tags: ["IAM"],
    summary: "Beri grant izin ke HR_ADMIN/MANAGER (SUPER_ADMIN)",
    security,
    request: body(createGrantBodySchema),
    responses: {
      201: json("Grant dibuat", dataEnvelope(grantSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  createGrantBatch: createRoute({
    method: "post",
    path: `${P}/grants/batch`,
    tags: ["IAM"],
    summary: "Beri grant banyak akun × banyak izin sekaligus (SUPER_ADMIN); dryRun = pratinjau",
    security,
    request: body(createGrantBatchBodySchema),
    responses: {
      200: json("Hasil per kombinasi akun × izin", dataEnvelope(grantBatchResultSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
  revokeGrantBatch: createRoute({
    method: "post",
    path: `${P}/grants/revoke-batch`,
    tags: ["IAM"],
    summary: "Cabut banyak grant sekaligus (SUPER_ADMIN); yang sudah tidak aktif dilewati",
    security,
    request: body(revokeGrantBatchBodySchema),
    responses: {
      200: json("Hasil per grant", dataEnvelope(revokeGrantBatchResultSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  revokeGrant: createRoute({
    method: "post",
    path: `${P}/grants/{id}/revoke`,
    tags: ["IAM"],
    summary: "Cabut grant izin (SUPER_ADMIN); berlaku di request berikutnya",
    security,
    request: {
      params: idParamSchema,
      body: { content: { "application/json": { schema: revokeGrantBodySchema } } },
    },
    responses: {
      200: json("Grant dicabut", dataEnvelope(grantSchema)),
      ...errors(400, 401, 403, 404, 409, 500),
    },
  }),
  listAuditLogs: createRoute({
    method: "get",
    path: `${P}/audit-logs`,
    tags: ["Audit"],
    summary: "Audit log (SUPER_ADMIN)",
    security,
    request: { query: listAuditLogsQuerySchema },
    responses: {
      200: json("Audit log", paginatedEnvelope(auditLogSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
};

export function registerIamRoutes(app: OpenAPIHono, deps: IamRouteDeps): void {
  // Setiap route IAM terproteksi: authenticate + loadActor terpasang per route (bukan per prefix path).
  const guard = <R extends object>(route: R) => ({ ...route, middleware: deps.protect });
  const redirectTo = `${deps.appUrl.replace(/\/+$/, "")}/auth/callback`;

  // D-048: publik (tanpa token). Hasil internal tidak pernah dikembalikan (cegah enumerasi akun).
  app.openapi(routes.passwordReset, async (c) => {
    if (deps.passwordReset) {
      await requestPasswordReset(c.req.valid("json").identifier, {
        ...deps.passwordReset,
        authAdmin: deps.authAdmin,
        redirectTo,
      });
    }
    return c.json(ok({ accepted: true as const }), 200);
  });

  app.openapi(guard(routes.me), async (c) => {
    const actor = c.get("actor");
    if (!canReadOwnAccount(actor)) throw new ForbiddenError();
    return c.json(ok(await service.getMe(actor)), 200);
  });

  app.openapi(guard(routes.getDashboardLayout), async (c) =>
    c.json(ok(await service.getDashboardLayout(c.get("actor"))), 200),
  );
  app.openapi(guard(routes.saveDashboardLayout), async (c) =>
    c.json(ok(await service.saveDashboardLayout(c.get("actor"), c.req.valid("json").layout)), 200),
  );
  app.openapi(guard(routes.resetDashboardLayout), async (c) =>
    c.json(ok(await service.resetDashboardLayout(c.get("actor"))), 200),
  );

  app.openapi(guard(routes.listAccounts), async (c) =>
    c.json(await service.listAccounts(ctxOf(c), c.req.valid("query")), 200),
  );
  app.openapi(guard(routes.getAccount), async (c) =>
    c.json(ok(await service.getAccount(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(routes.inviteAccount), async (c) => {
    const result = await service.inviteAccount(ctxOf(c), c.req.valid("json"), {
      authAdmin: deps.authAdmin,
      redirectTo,
    });
    return result.kind === "queued"
      ? c.json(ok({ employeeId: result.employeeId, queued: true as const }), 202)
      : c.json(ok(result.account), 201);
  });
  app.openapi(guard(routes.linkEmployee), async (c) =>
    c.json(
      ok(
        await service.linkAccountEmployee(
          ctxOf(c),
          c.req.valid("param").id,
          c.req.valid("json").employeeId,
        ),
      ),
      200,
    ),
  );
  app.openapi(guard(routes.linkSuggestions), async (c) =>
    c.json(ok(await service.listLinkSuggestions(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(routes.assignCompanies), async (c) =>
    c.json(
      ok(await service.assignCompanies(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.changeRole), async (c) =>
    c.json(
      ok(await service.changeRole(ctxOf(c), c.req.valid("param").id, c.req.valid("json").role)),
      200,
    ),
  );
  app.openapi(guard(routes.deactivate), async (c) =>
    c.json(ok(await service.setAccountActive(ctxOf(c), c.req.valid("param").id, false, deps)), 200),
  );
  app.openapi(guard(routes.reactivate), async (c) =>
    c.json(ok(await service.setAccountActive(ctxOf(c), c.req.valid("param").id, true, deps)), 200),
  );
  app.openapi(guard(routes.transferPrimary), async (c) =>
    c.json(
      ok(
        await service.transferPrimary(
          { ...ctxOf(c), passwordAuthAt: c.get("auth").passwordAuthAt },
          c.req.valid("json").targetAccountId,
        ),
      ),
      200,
    ),
  );
  app.openapi(guard(routes.listGrants), async (c) =>
    c.json(await service.listGrants(ctxOf(c), c.req.valid("query")), 200),
  );
  app.openapi(guard(routes.listGrantAccounts), async (c) =>
    c.json(await service.listGrantAccounts(ctxOf(c), c.req.valid("query")), 200),
  );
  app.openapi(guard(routes.createGrant), async (c) =>
    c.json(ok(await service.createGrant(ctxOf(c), c.req.valid("json"))), 201),
  );
  app.openapi(guard(routes.createGrantBatch), async (c) =>
    c.json(ok(await service.createGrantBatch(ctxOf(c), c.req.valid("json"))), 200),
  );
  app.openapi(guard(routes.revokeGrantBatch), async (c) =>
    c.json(ok(await service.revokeGrantBatch(ctxOf(c), c.req.valid("json"))), 200),
  );
  app.openapi(guard(routes.revokeGrant), async (c) =>
    c.json(
      ok(await service.revokeGrant(ctxOf(c), c.req.valid("param").id, c.req.valid("json")?.reason)),
      200,
    ),
  );
  app.openapi(guard(routes.listAuditLogs), async (c) =>
    c.json(await service.listAuditLogs(ctxOf(c), c.req.valid("query")), 200),
  );
}
