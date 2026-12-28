import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  identityCheckInputSchema,
  onboardingBatchInputSchema,
  onboardingEmailInviteSchema,
  onboardingStatusSchema,
  onboardingWorkCheckSchema,
} from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok } from "../../core/response.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import { FALLBACK_ANONYMOUS_AUTH_DOMAIN } from "../../core/supabase-admin.ts";
import {
  batchIdParamSchema,
  batchSchema,
  bulkResendBodySchema,
  bulkResendResultSchema,
  candidateListQuerySchema,
  candidateSchema,
  decisionResultSchema,
  documentConfirmBodySchema,
  documentIdParamSchema,
  documentUploadUrlBodySchema,
  documentUploadUrlSchema,
  employeeIdParamSchema,
  identityResetResultSchema,
  invitationCancelResultSchema,
  invitationEmailBodySchema,
  invitationEmailResultSchema,
  inviteExistingBodySchema,
  inviteExistingResultSchema,
  myOnboardingSchema,
  onboardingEmailInviteResultSchema,
  onboardingReviewSchema,
  previewBodySchema,
  previewResultSchema,
  processResultSchema,
  sectionParamSchema,
  statusCountsSchema,
} from "./onboarding.schema.ts";
import * as service from "./onboarding.service.ts";
import * as review from "./onboarding-review.service.ts";
import * as wizard from "./onboarding-wizard.service.ts";

// D-045 bagian a: Penerimaan Karyawan Baru (SA semua PT, HR PT ditugaskan — policy di service).

const P = API_BASE_PATH;
const security = [{ [BEARER_SCHEME]: [] }];
const TAGS = ["Onboarding"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const errors = (...codes: (keyof typeof ERROR_RESPONSES)[]) =>
  Object.fromEntries(codes.map((code) => [code, ERROR_RESPONSES[code]]));

const routes = {
  preview: createRoute({
    method: "post",
    path: `${P}/onboarding-batches/preview`,
    tags: TAGS,
    summary: "Pratinjau calon lolos: validasi per baris + usulan nomor induk (tanpa menulis)",
    security,
    request: body(previewBodySchema),
    responses: {
      200: json("Pratinjau", dataEnvelope(previewResultSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  create: createRoute({
    method: "post",
    path: `${P}/onboarding-batches`,
    tags: TAGS,
    summary: "Simpan penerimaan (1 transaksi): calon + antrean undangan",
    security,
    request: body(onboardingBatchInputSchema),
    responses: {
      201: json("Penerimaan", dataEnvelope(batchSchema)),
      ...errors(400, 401, 403, 409, 422, 500),
    },
  }),
  listBatches: createRoute({
    method: "get",
    path: `${P}/onboarding-batches`,
    tags: TAGS,
    summary: "Riwayat penerimaan (100 terbaru, sesuai cakupan PT)",
    security,
    responses: {
      200: json("Penerimaan", dataEnvelope(z.array(batchSchema))),
      ...errors(401, 403, 500),
    },
  }),
  getBatch: createRoute({
    method: "get",
    path: `${P}/onboarding-batches/{id}`,
    tags: TAGS,
    summary: "Detail & progres undangan satu penerimaan",
    security,
    request: { params: batchIdParamSchema },
    responses: {
      200: json("Penerimaan", dataEnvelope(batchSchema)),
      ...errors(401, 403, 404, 500),
    },
  }),
  process: createRoute({
    method: "post",
    path: `${P}/onboarding-invitations/process`,
    tags: TAGS,
    summary: "Kirim ≤ 10 undangan dari antrean (di bawah batas per jam)",
    security,
    responses: {
      200: json("Hasil", dataEnvelope(processResultSchema)),
      ...errors(401, 403, 500),
    },
  }),
  list: createRoute({
    method: "get",
    path: `${P}/onboarding`,
    tags: TAGS,
    summary: "Daftar calon & karyawan yang diundang melengkapi data (per status/batch/PT)",
    security,
    request: { query: candidateListQuerySchema },
    responses: {
      200: json(
        "Calon",
        z.object({
          data: z.array(candidateSchema),
          meta: z.object({
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
            counts: statusCountsSchema,
          }),
        }),
      ),
      ...errors(400, 401, 403, 500),
    },
  }),
  resend: createRoute({
    method: "post",
    path: `${P}/onboarding/{employeeId}/resend-invitation`,
    tags: TAGS,
    summary: "Undang sekarang / kirim ulang undangan (masuk antrean)",
    security,
    request: { params: employeeIdParamSchema },
    responses: {
      200: json("Antre", dataEnvelope(z.object({ employeeId: z.uuid(), queued: z.boolean() }))),
      ...errors(401, 403, 404, 409, 422, 500),
    },
  }),
  resendMany: createRoute({
    method: "post",
    path: `${P}/onboarding/resend-invitations`,
    operationId: "resendOnboardingInvitations",
    tags: TAGS,
    summary: "Kirim ulang undangan massal (masuk antrean; hasil per orang)",
    security,
    request: body(bulkResendBodySchema),
    responses: {
      200: json("Hasil per orang", dataEnvelope(bulkResendResultSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  changeInvitationEmail: createRoute({
    method: "put",
    path: `${P}/onboarding/{employeeId}/invitation-email`,
    operationId: "changeOnboardingInvitationEmail",
    tags: TAGS,
    summary: "Ubah email undangan (akun belum pernah login) lalu kirim ulang lewat antrean",
    security,
    request: { params: employeeIdParamSchema, ...body(invitationEmailBodySchema) },
    responses: {
      200: json("Antre ke email baru", dataEnvelope(invitationEmailResultSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  cancelInvitation: createRoute({
    method: "delete",
    path: `${P}/onboarding/{employeeId}/invitation`,
    operationId: "cancelOnboardingInvitation",
    tags: TAGS,
    summary: "Batalkan undangan (akun belum pernah login dilepas, bisa diundang ulang)",
    security,
    request: { params: employeeIdParamSchema },
    responses: {
      200: json("Dibatalkan", dataEnvelope(invitationCancelResultSchema)),
      ...errors(401, 403, 404, 422, 500),
    },
  }),
  resetIdentityCheck: createRoute({
    method: "post",
    path: `${P}/onboarding/{employeeId}/identity-reset`,
    operationId: "resetOnboardingIdentityCheck",
    tags: TAGS,
    summary: "Buka kunci verifikasi identitas karyawan existing yang diundang (EMP-D11)",
    security,
    request: { params: employeeIdParamSchema },
    responses: {
      200: json("Dibuka", dataEnvelope(identityResetResultSchema)),
      ...errors(401, 403, 404, 422, 500),
    },
  }),
  inviteByEmail: createRoute({
    method: "post",
    path: `${P}/onboarding/invite-email`,
    operationId: "inviteOnboardingByEmail",
    tags: TAGS,
    summary: "Undang satu calon lewat email (data kerja dari HR) dan langsung coba kirim (ONB W3)",
    description:
      "Sama seperti satu baris Impor calon (validasi, cakupan PT, email/NIP unik, antrean, audit) dalam " +
      'penerimaan baru bernama "Undangan email <tanggal>". NIP kosong = usulan otomatis. Email langsung ' +
      "dicoba kirim bila kuota per jam masih ada; bila penuh tetap di antrean (`invitation: QUEUED`). " +
      "422 BUSINESS_RULE_VIOLATION = isian tidak valid, `details[].path` per field. 409 = NIP/email terpakai.",
    security,
    request: body(onboardingEmailInviteSchema),
    responses: {
      201: json("Calon diundang", dataEnvelope(onboardingEmailInviteResultSchema)),
      ...errors(400, 401, 403, 409, 422, 500),
    },
  }),
  inviteExisting: createRoute({
    method: "post",
    path: `${P}/onboarding/invite-existing`,
    tags: TAGS,
    summary: "Undang karyawan terdaftar tanpa akun (diminta melengkapi data kosong)",
    security,
    request: body(inviteExistingBodySchema),
    responses: {
      200: json("Hasil", dataEnvelope(inviteExistingResultSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
};

const wizardRoutes = {
  me: createRoute({
    method: "get",
    path: `${P}/onboarding/me`,
    tags: TAGS,
    summary: "Wizard: data onboarding milik sendiri + daftar kekurangan",
    security,
    responses: {
      200: json("Onboarding", dataEnvelope(myOnboardingSchema)),
      ...errors(401, 403, 404, 500),
    },
  }),
  verifyIdentity: createRoute({
    method: "post",
    path: `${P}/onboarding/me/verify-identity`,
    operationId: "verifyMyOnboardingIdentity",
    tags: TAGS,
    summary: "Wizard: verifikasi identitas dengan NIP atau tanggal lahir (EMP-D11)",
    security,
    request: body(identityCheckInputSchema),
    responses: {
      200: json("Terverifikasi; data wizard utuh", dataEnvelope(myOnboardingSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
  workCheck: createRoute({
    method: "put",
    path: `${P}/onboarding/me/work-check`,
    operationId: "saveMyOnboardingWorkCheck",
    tags: TAGS,
    summary:
      "Wizard: jawab kartu Data kerja (sudah benar / perlu dikoreksi) — hanya calon (ONB W3)",
    description:
      "Wajib dijawab sebelum Kirim (422). Calon tidak mengubah kolom kerja/NIP; koreksi berupa catatan " +
      "≤ 500 karakter yang dibaca HR saat review. 422 juga untuk mode lengkapi (karyawan terdaftar).",
    security,
    request: body(onboardingWorkCheckSchema),
    responses: {
      200: json("Onboarding", dataEnvelope(myOnboardingSchema)),
      ...errors(400, 401, 403, 404, 422, 429, 500),
    },
  }),
  save: createRoute({
    method: "put",
    path: `${P}/onboarding/me/{section}`,
    tags: TAGS,
    summary: "Wizard: simpan draf satu bagian (calon: semua; existing: hanya field kosong)",
    description:
      "400 VALIDATION_ERROR = isian tidak valid, `details[].path` per field (termasuk `…N.id` baris yang " +
      "bukan milik karyawan ini dan tahun baris baru/diubah). 422 BUSINESS_RULE_VIOLATION = aturan bisnis " +
      "(kolom terisi di mode lengkapi, pelatihan/sertifikasi yang masih punya dokumen sertifikat dari HR). " +
      "`credentials` = SIM per jenis & sertifikasi (ONB-D7 W2b), dibuka catatan revisi bagian Dokumen. 409 CONFLICT = NIK KTP " +
      "sudah dipakai karyawan lain (pesan tanpa nama/id pemilik). 429 RATE_LIMITED = lebih dari 240 simpan " +
      "per jam per akun (ONB-D7).",
    security,
    request: {
      params: sectionParamSchema,
      body: {
        content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
        required: true,
      },
    },
    responses: {
      200: json("Onboarding", dataEnvelope(myOnboardingSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 429, 500),
    },
  }),
  uploadUrl: createRoute({
    method: "post",
    path: `${P}/onboarding/me/documents/upload-url`,
    tags: TAGS,
    summary: "Wizard: URL unggah dokumen (bucket private employee-documents)",
    description: "429 RATE_LIMITED = lebih dari 30 URL unggah per jam per akun (ONB-D7).",
    security,
    request: body(documentUploadUrlBodySchema),
    responses: {
      200: json("URL unggah", dataEnvelope(documentUploadUrlSchema)),
      ...errors(400, 401, 403, 404, 422, 429, 500),
    },
  }),
  confirm: createRoute({
    method: "post",
    path: `${P}/onboarding/me/documents`,
    tags: TAGS,
    summary: "Wizard: konfirmasi dokumen terunggah (cek tipe & ukuran)",
    description:
      "ONB-D7: jenis file dari isi (magic-byte); JPG/PNG disimpan ulang tanpa EXIF/GPS di path baru. " +
      "W2b: `licenseType` = berkas SIM jenis itu (jenis harus sudah disimpan), `trainingId` = berkas sertifikat " +
      "baris sertifikasi itu; versi unggahan sendiri diganti, versi dari HR/import → 422. " +
      "409 CONFLICT = unggahan yang sama dikonfirmasi dua kali.",
    security,
    request: body(documentConfirmBodySchema),
    responses: {
      201: json("Dokumen", dataEnvelope(z.object({ id: z.uuid() }))),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  removeDocument: createRoute({
    method: "delete",
    path: `${P}/onboarding/me/documents/{id}`,
    tags: TAGS,
    summary: "Wizard: hapus dokumen sendiri",
    security,
    request: { params: documentIdParamSchema },
    responses: {
      200: json("Dihapus", dataEnvelope(z.object({ id: z.uuid() }))),
      ...errors(401, 403, 404, 422, 500),
    },
  }),
  submit: createRoute({
    method: "post",
    path: `${P}/onboarding/me/submit`,
    tags: TAGS,
    summary: "Wizard: kirim untuk direview (hanya bila data wajib lengkap)",
    security,
    responses: {
      200: json("Onboarding", dataEnvelope(myOnboardingSchema)),
      ...errors(401, 403, 404, 422, 500),
    },
  }),
};

// D-045 c: review (SA, atau HR_ADMIN ber-grant `employee.onboarding.review` di PT calon).
const reviewRoutes = {
  detail: createRoute({
    method: "get",
    path: `${P}/onboarding/{employeeId}`,
    tags: TAGS,
    summary: "Review: isian lengkap + dokumen calon (akses data sensitif diaudit)",
    security,
    request: { params: employeeIdParamSchema },
    responses: {
      200: json("Review", dataEnvelope(onboardingReviewSchema)),
      ...errors(401, 403, 404, 500),
    },
  }),
  restore: createRoute({
    method: "post",
    path: `${P}/onboarding/{employeeId}/restore`,
    tags: TAGS,
    summary:
      "Pulihkan penerimaan yang dibatalkan (≤ 30 hari) ke status sebelumnya; akun aktif lagi",
    security,
    request: { params: employeeIdParamSchema },
    responses: {
      200: json(
        "Dipulihkan",
        dataEnvelope(z.object({ employeeId: z.uuid(), status: onboardingStatusSchema })),
      ),
      ...errors(401, 403, 404, 422, 500),
    },
  }),
  decide: createRoute({
    method: "post",
    path: `${P}/onboarding/{employeeId}/decision`,
    tags: TAGS,
    summary: "Review: setujui (+ PTKP, koreksi data kerja) / minta revisi / batalkan penerimaan",
    security,
    request: {
      params: employeeIdParamSchema,
      body: {
        content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
        required: true,
      },
    },
    responses: {
      200: json("Keputusan", dataEnvelope(decisionResultSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
};

export function registerOnboardingRoutes(
  app: OpenAPIHono,
  deps: {
    protect: MiddlewareHandler[];
    invitations: service.InvitationDeps;
    storage?: StorageAdmin | undefined;
    storagePathPrefix?: string | undefined;
    loginEmailDomain?: string | undefined;
  },
): void {
  const guard = <R extends object>(route: R) => ({ ...route, middleware: deps.protect });
  const ctx = (c: Context): service.OnboardingContext => ({
    actor: c.get("actor"),
    requestId: c.get("requestId"),
    ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim(),
  });
  app.openapi(guard(routes.preview), async (c) =>
    c.json(ok(await service.previewBatch(ctx(c), c.req.valid("json").candidates)), 200),
  );
  app.openapi(guard(routes.create), async (c) =>
    c.json(ok(await service.createBatch(ctx(c), c.req.valid("json"))), 201),
  );
  app.openapi(guard(routes.listBatches), async (c) =>
    c.json(ok(await service.listBatches(ctx(c))), 200),
  );
  app.openapi(guard(routes.getBatch), async (c) =>
    c.json(ok(await service.getBatch(ctx(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(routes.process), async (c) =>
    c.json(ok(await service.processInvitations(c.get("actor"), deps.invitations)), 200),
  );
  app.openapi(guard(routes.list), async (c) => {
    const query = c.req.valid("query");
    const result = await service.listCandidates(ctx(c), query);
    return c.json(
      {
        data: result.rows,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: result.total,
          counts: result.counts,
        },
      },
      200,
    );
  });
  app.openapi(guard(routes.resend), async (c) =>
    c.json(ok(await service.resendInvitation(ctx(c), c.req.valid("param").employeeId)), 200),
  );
  app.openapi(guard(routes.resendMany), async (c) =>
    c.json(
      ok(
        await service.resendInvitations(ctx(c), c.req.valid("json").employeeIds, deps.invitations),
      ),
      200,
    ),
  );
  const adminDeps: service.InvitationAdminDeps = {
    authAdmin: deps.invitations.authAdmin,
    anonymousDomain: deps.loginEmailDomain ?? FALLBACK_ANONYMOUS_AUTH_DOMAIN,
  };
  app.openapi(guard(routes.changeInvitationEmail), async (c) =>
    c.json(
      ok(
        await service.changeInvitationEmail(
          ctx(c),
          c.req.valid("param").employeeId,
          c.req.valid("json").email,
          adminDeps,
        ),
      ),
      200,
    ),
  );
  app.openapi(guard(routes.cancelInvitation), async (c) =>
    c.json(
      ok(await service.cancelInvitation(ctx(c), c.req.valid("param").employeeId, adminDeps)),
      200,
    ),
  );
  app.openapi(guard(routes.resetIdentityCheck), async (c) =>
    c.json(ok(await service.resetIdentityCheck(ctx(c), c.req.valid("param").employeeId)), 200),
  );
  app.openapi(guard(routes.inviteByEmail), async (c) =>
    c.json(ok(await service.inviteByEmail(ctx(c), c.req.valid("json"), deps.invitations)), 201),
  );
  app.openapi(guard(routes.inviteExisting), async (c) =>
    c.json(ok(await service.inviteExisting(ctx(c), c.req.valid("json"))), 200),
  );

  // D-045 b: wizard milik sendiri.
  const wctx = (c: Context): wizard.WizardContext => ({
    ...ctx(c),
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
  });
  app.openapi(guard(wizardRoutes.me), async (c) =>
    c.json(ok(await wizard.getMyOnboarding(wctx(c))), 200),
  );
  app.openapi(guard(wizardRoutes.verifyIdentity), async (c) =>
    c.json(ok(await wizard.verifyMyIdentity(wctx(c), c.req.valid("json"))), 200),
  );
  // Didaftarkan sebelum `/onboarding/me/{section}` agar "work-check" tidak ditangkap rute bagian.
  app.openapi(guard(wizardRoutes.workCheck), async (c) =>
    c.json(ok(await wizard.saveWorkCheck(wctx(c), c.req.valid("json"))), 200),
  );
  app.openapi(guard(wizardRoutes.save), async (c) =>
    c.json(
      ok(await wizard.saveSection(wctx(c), c.req.valid("param").section, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(wizardRoutes.uploadUrl), async (c) =>
    c.json(ok(await wizard.createDocumentUploadUrl(wctx(c), c.req.valid("json"))), 200),
  );
  app.openapi(guard(wizardRoutes.confirm), async (c) =>
    c.json(ok(await wizard.confirmDocument(wctx(c), c.req.valid("json"))), 201),
  );
  app.openapi(guard(wizardRoutes.removeDocument), async (c) =>
    c.json(ok(await wizard.deleteDocument(wctx(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(wizardRoutes.submit), async (c) =>
    c.json(ok(await wizard.submitMyOnboarding(wctx(c))), 200),
  );

  const reviewDeps = {
    authAdmin: deps.invitations.authAdmin,
    storage: deps.storage,
    loginEmailDomain: deps.loginEmailDomain,
  };
  app.openapi(guard(reviewRoutes.detail), async (c) =>
    c.json(ok(await review.getReview(ctx(c), c.req.valid("param").employeeId, reviewDeps)), 200),
  );
  app.openapi(guard(reviewRoutes.restore), async (c) =>
    c.json(
      ok(await review.restoreCandidate(ctx(c), c.req.valid("param").employeeId, reviewDeps)),
      200,
    ),
  );
  app.openapi(guard(reviewRoutes.decide), async (c) =>
    c.json(
      ok(
        await review.decide(
          ctx(c),
          c.req.valid("param").employeeId,
          c.req.valid("json"),
          reviewDeps,
        ),
      ),
      200,
    ),
  );
}
