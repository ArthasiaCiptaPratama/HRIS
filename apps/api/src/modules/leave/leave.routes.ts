import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  leaveAdjustInputSchema,
  leaveAttachmentUploadSchema,
  leaveBalanceImportSchema,
  leaveDraftInputSchema,
  leaveLocationPhotoInputSchema,
  leaveLocationPhotoUploadSchema,
  leavePreviewInputSchema,
  leaveRejectConsequenceInputSchema,
  leaveReportCompleteSchema,
  leaveReportInputSchema,
  leaveRequestInputSchema,
  leaveTypeInputSchema,
  leaveYearInputSchema,
} from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import { ValidationError } from "../../core/errors.ts";
import { idempotencyHeaders, idempotencyKeyOf } from "../../core/idempotency.ts";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok } from "../../core/response.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import type { RequestContext } from "../attendance/index.ts";
import {
  leaveAttachmentUploadResultSchema,
  leaveBalanceImportResultSchema,
  leaveBalanceSchema,
  leaveDeletedSchema,
  leaveDraftSchema,
  leaveExitSettlementSchema,
  leaveJobResultSchema,
  leaveLedgerSchema,
  leaveLocationPhotoSchema,
  leaveLocationPhotoUploadResultSchema,
  leaveMeSchema,
  leaveMyReportsSchema,
  leaveNudgeResultSchema,
  leavePreviewSchema,
  leaveRejectConsequenceSchema,
  leaveReportSchema,
  leaveReportStatusSchema,
  leaveRequestSchema,
  leaveRequestScopeSchema,
  leaveRequestStatusSchema,
  leaveTypeCategorySchema,
  leaveTypeSchema,
  leaveYearSchema,
} from "./leave.contract.ts";
import * as service from "./leave.service.ts";
import * as daily from "./leave-daily.service.ts";
import * as drafts from "./leave-draft.service.ts";
import * as exits from "./leave-exit.service.ts";
import * as locations from "./leave-location.service.ts";
import { configureLeaveLocation } from "./leave-location.ts";
import * as reports from "./leave-report.service.ts";

// Dokumentasi body saja (validasi tetap `strict(...)`): enum bernama (MOB-D9).
const consequenceBodySchema = leaveRejectConsequenceInputSchema.extend({
  consequence: leaveRejectConsequenceSchema,
});
const leaveTypeBodySchema = leaveTypeInputSchema.extend({ category: leaveTypeCategorySchema });

// Tahap E — cuti, izin, sakit (D-072). Body divalidasi skema @hris/shared di handler (400 VALIDATION_ERROR).
const P = API_BASE_PATH;
const security = [{ [BEARER_SCHEME]: [] }];
const TAGS = ["Time Management"];
const errors = (...codes: (keyof typeof ERROR_RESPONSES)[]) =>
  Object.fromEntries(codes.map((code) => [code, ERROR_RESPONSES[code]]));
const idParam = z.object({ id: z.uuid() });

function strict<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }
  return parsed.data;
}

const ctxOf = (c: Context): RequestContext => ({
  actor: c.get("actor"),
  requestId: c.get("requestId"),
  ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim(),
});
const body = (c: Context) => c.req.json().catch(() => ({}));
const param = (c: Context) => c.req.param("id") as string;

/** MOB-D7 #1: body & respons bertipe di OpenAPI (codegen app mobile). Validasi body tetap `strict`. */
const route = (
  method: "get" | "post" | "put" | "delete",
  path: string,
  summary: string,
  spec: {
    response: z.ZodType;
    body?: z.ZodType;
    params?: z.ZodObject;
    query?: z.ZodObject;
    headers?: z.ZodObject;
  },
) =>
  createRoute({
    method,
    path: `${P}${path}`,
    tags: TAGS,
    summary,
    security,
    request: {
      ...(spec.params ? { params: spec.params } : {}),
      ...(spec.query ? { query: spec.query } : {}),
      ...(spec.headers ? { headers: spec.headers } : {}),
      ...(spec.body
        ? { body: { content: { "application/json": { schema: spec.body } }, required: true } }
        : {}),
    },
    responses: {
      200: {
        description: summary,
        content: { "application/json": { schema: dataEnvelope(spec.response) } },
      },
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  });

type Handler = (c: Context) => Promise<unknown>;
const yearQuery = z.object({ year: z.coerce.number().int().min(2020).max(2100) });
const exitPaidInput = z.object({ note: z.string().trim().max(300).optional() });
const ownerQuery = z.object({
  employeeId: z
    .uuid()
    .optional()
    .openapi({ description: "Hanya SA: milik karyawan lain (diaudit)" }),
});
const ownerOfQuery = (c: Context) =>
  strict(ownerQuery, { employeeId: c.req.query("employeeId") || undefined }).employeeId;
const draftSubmitInput = z
  .object({ locationPhoto: leaveLocationPhotoInputSchema.optional() })
  .strict();
const leaveJobInput = z.object({
  job: z.enum(["grant", "settle", "expire", "collective", "daily"]),
  value: z.string().max(10).default(""),
});

const ROUTES: [ReturnType<typeof route>, Handler][] = [
  [
    route("get", "/leave-types", "Jenis cuti, izin, sakit", {
      response: z.array(leaveTypeSchema),
    }),
    (c) => service.listTypes(ctxOf(c)),
  ],
  [
    route("post", "/leave-types", "Tambah jenis cuti/izin/sakit (SA)", {
      body: leaveTypeBodySchema,
      response: leaveTypeSchema,
    }),
    async (c) => service.saveType(ctxOf(c), null, strict(leaveTypeInputSchema, await body(c))),
  ],
  [
    route("put", "/leave-types/{id}", "Ubah jenis cuti/izin/sakit (SA)", {
      params: idParam,
      body: leaveTypeBodySchema,
      response: leaveTypeSchema,
    }),
    async (c) => service.saveType(ctxOf(c), param(c), strict(leaveTypeInputSchema, await body(c))),
  ],
  [
    route("get", "/leave-years", "Master Cuti per tahun", { response: z.array(leaveYearSchema) }),
    (c) => service.listYears(ctxOf(c)),
  ],
  [
    route("put", "/leave-years", "Simpan Master Cuti satu tahun (SA)", {
      body: leaveYearInputSchema,
      response: leaveYearSchema,
    }),
    async (c) => service.saveYear(ctxOf(c), strict(leaveYearInputSchema, await body(c))),
  ],
  [
    route("get", "/leave/me", "Saldo, buku besar, & pengajuan saya", { response: leaveMeSchema }),
    (c) => service.myLeave(ctxOf(c)),
  ],
  [
    route("post", "/leave/preview", "Pratinjau hari terhitung & pembebanan saldo", {
      body: leavePreviewInputSchema,
      response: leavePreviewSchema,
    }),
    async (c) => service.previewLeave(ctxOf(c), strict(leavePreviewInputSchema, await body(c))),
  ],
  [
    route("post", "/leave/attachment-upload", "URL unggah lampiran (surat dokter, dll.)", {
      body: leaveAttachmentUploadSchema,
      response: leaveAttachmentUploadResultSchema,
    }),
    async (c) =>
      service.createAttachmentUpload(
        ctxOf(c),
        strict(leaveAttachmentUploadSchema, await body(c)).contentType,
      ),
  ],
  // TM-D66–D73: foto lokasi cuti (kamera langsung + GPS, waktu server; dilihat = diaudit).
  [
    route(
      "post",
      "/leave/location-photo-upload",
      "URL unggah foto lokasi cuti (kamera langsung, bucket private, maks 1 MB)",
      { body: leaveLocationPhotoUploadSchema, response: leaveLocationPhotoUploadResultSchema },
    ),
    async (c) =>
      locations.createLocationPhotoUpload(
        ctxOf(c),
        strict(leaveLocationPhotoUploadSchema, await body(c)).contentType,
      ),
  ],
  [
    route(
      "put",
      "/leave-requests/{id}/location-photo",
      "Ambil/ganti foto lokasi pengajuan sendiri selama masa cuti (TM-D68)",
      { params: idParam, body: leaveLocationPhotoInputSchema, response: leaveRequestSchema },
    ),
    async (c) =>
      locations.setRequestLocationPhoto(
        ctxOf(c),
        param(c),
        strict(leaveLocationPhotoInputSchema, await body(c)),
      ),
  ],
  [
    route(
      "get",
      "/leave-requests/{id}/location-photo",
      "Lihat foto lokasi + koordinat pengajuan (TM-D71: pemilik, approver, HR PT, SA; diaudit)",
      { params: idParam, response: leaveLocationPhotoSchema },
    ),
    (c) => locations.viewRequestLocationPhoto(ctxOf(c), param(c)),
  ],
  [
    route(
      "put",
      "/leave-reports/{id}/location-photo",
      'Ambil/ganti foto lokasi lapor cepat "Menunggu alasan" (dibawa saat dilengkapi, TM-D68)',
      { params: idParam, body: leaveLocationPhotoInputSchema, response: leaveReportSchema },
    ),
    async (c) =>
      locations.setReportLocationPhoto(
        ctxOf(c),
        param(c),
        strict(leaveLocationPhotoInputSchema, await body(c)),
      ),
  ],
  [
    route(
      "get",
      "/leave-reports/{id}/location-photo",
      "Lihat foto lokasi + koordinat lapor cepat (TM-D71; diaudit)",
      { params: idParam, response: leaveLocationPhotoSchema },
    ),
    (c) => locations.viewReportLocationPhoto(ctxOf(c), param(c)),
  ],
  [
    route(
      "get",
      "/leave-requests",
      "Pengajuan cuti/izin/sakit: inbox keputusan / semua dalam cakupan",
      {
        query: z.object({
          scope: leaveRequestScopeSchema.optional(),
          companyId: z.uuid().optional(),
          status: leaveRequestStatusSchema.optional(),
        }),
        response: z.array(leaveRequestSchema),
      },
    ),
    (c) =>
      service.listLeaveRequests(ctxOf(c), {
        scope: c.req.query("scope") === "all" ? "all" : "inbox",
        companyId: c.req.query("companyId"),
        status: c.req.query("status"),
      }),
  ],
  [
    route(
      "post",
      "/leave-requests",
      "Ajukan cuti/izin/sakit (berjenjang: atasan bertingkat + HR paralel). Header opsional: Idempotency-Key",
      {
        body: leaveRequestInputSchema,
        headers: idempotencyHeaders(
          "Opsional, satu kunci per pengajuan (MOB-D22). Kunci sama → pengajuan yang sudah tercatat " +
            "(200); kunci milik orang lain → 409.",
        ),
        response: leaveRequestSchema,
      },
    ),
    async (c) =>
      service.createLeaveRequest(
        ctxOf(c),
        strict(leaveRequestInputSchema, await body(c)),
        idempotencyKeyOf(c),
      ),
  ],
  // TM-D38–D45: lapor cepat "Saya tidak masuk". `/me` didaftarkan sebelum `/{id}`.
  [
    route(
      "post",
      "/leave-reports",
      'Lapor cepat "Saya tidak masuk" tanpa jenis (TM-D38). Header opsional: Idempotency-Key',
      {
        body: leaveReportInputSchema,
        headers: idempotencyHeaders(
          "Opsional, satu kunci per laporan (MOB-D22). Kunci sama → laporan yang sudah tercatat " +
            "(200); kunci milik orang lain → 409.",
        ),
        response: leaveReportSchema,
      },
    ),
    async (c) =>
      reports.createLeaveReport(
        ctxOf(c),
        strict(leaveReportInputSchema, await body(c)),
        idempotencyKeyOf(c),
      ),
  ],
  [
    route("get", "/leave-reports/me", "Laporan tidak masuk saya + kuota bulan ini (TM-D40)", {
      response: leaveMyReportsSchema,
    }),
    (c) => reports.myLeaveReports(ctxOf(c)),
  ],
  [
    route(
      "get",
      "/leave-reports",
      'Laporan "Menunggu alasan": atasan dalam rantai, HR PT, SA (TM-D45)',
      {
        query: z.object({
          companyId: z.uuid().optional(),
          status: leaveReportStatusSchema.optional(),
        }),
        response: z.array(leaveReportSchema),
      },
    ),
    (c) =>
      reports.listLeaveReports(ctxOf(c), {
        companyId: c.req.query("companyId") || undefined,
        status: strict(leaveReportStatusSchema.optional(), c.req.query("status") || undefined),
      }),
  ],
  [
    route("get", "/leave-reports/{id}", "Detail laporan tidak masuk", {
      params: idParam,
      response: leaveReportSchema,
    }),
    (c) => reports.getLeaveReport(ctxOf(c), param(c)),
  ],
  [
    route(
      "post",
      "/leave-reports/{id}/complete",
      "Lengkapi laporan (jenis + alasan + dokumen) → pengajuan cuti/izin berjenjang (TM-D56)",
      { params: idParam, body: leaveReportCompleteSchema, response: leaveRequestSchema },
    ),
    async (c) =>
      reports.completeLeaveReport(
        ctxOf(c),
        param(c),
        strict(leaveReportCompleteSchema, await body(c)),
      ),
  ],
  [
    route("post", "/leave-reports/{id}/cancel", 'Batalkan laporan yang masih "Menunggu alasan"', {
      params: idParam,
      response: leaveReportSchema,
    }),
    (c) => reports.cancelLeaveReport(ctxOf(c), param(c)),
  ],
  [
    route("get", "/leave-requests/{id}", "Detail pengajuan (lampiran, approval)", {
      params: idParam,
      response: leaveRequestSchema,
    }),
    (c) => service.getLeaveRequest(ctxOf(c), param(c)),
  ],
  [
    route("post", "/leave-requests/{id}/cancel", "Batalkan pengajuan sendiri yang masih menunggu", {
      params: idParam,
      response: leaveRequestSchema,
    }),
    (c) => service.cancelLeaveRequest(ctxOf(c), param(c)),
  ],
  [
    route(
      "post",
      "/leave-requests/{id}/nudge",
      "Lonceng ke approver yang menunggu (TM-D44: maks 2/hari, jarak ≥ 1 jam)",
      { params: idParam, response: leaveNudgeResultSchema },
    ),
    (c) => reports.nudgeLeaveRequest(ctxOf(c), param(c)),
  ],
  [
    route(
      "put",
      "/leave-requests/{id}/reject-consequence",
      "Pilih/ubah konsekuensi lapor cepat ditolak: potong cuti / tanpa upah (TM-D43, alasan wajib)",
      { params: idParam, body: consequenceBodySchema, response: leaveRequestSchema },
    ),
    async (c) =>
      reports.setRejectConsequence(
        ctxOf(c),
        param(c),
        strict(leaveRejectConsequenceInputSchema, await body(c)),
      ),
  ],
  [
    route("get", "/leave-balances", "Saldo cuti per PT (SA, HR PT)", {
      query: yearQuery.extend({ companyId: z.uuid(), q: z.string().max(100).optional() }),
      response: z.array(leaveBalanceSchema),
    }),
    (c) =>
      service.balanceTable(
        ctxOf(c),
        c.req.query("companyId") as string,
        Number(c.req.query("year")),
        c.req.query("q") || undefined,
      ),
  ],
  [
    route("get", "/leave-balances/employees/{id}", "Buku besar saldo cuti seorang karyawan", {
      params: idParam,
      query: yearQuery,
      response: leaveLedgerSchema,
    }),
    (c) => service.employeeLedger(ctxOf(c), param(c), Number(c.req.query("year"))),
  ],
  [
    route("post", "/leave-balances/adjust", "Penyesuaian saldo cuti (alasan wajib)", {
      body: leaveAdjustInputSchema,
      response: leaveLedgerSchema,
    }),
    async (c) => service.adjustBalance(ctxOf(c), strict(leaveAdjustInputSchema, await body(c))),
  ],
  [
    route("post", "/leave-balances/import/preview", "Pratinjau import saldo awal", {
      body: leaveBalanceImportSchema,
      response: leaveBalanceImportResultSchema,
    }),
    async (c) =>
      service.importBalances(ctxOf(c), strict(leaveBalanceImportSchema, await body(c)), false),
  ],
  [
    route(
      "post",
      "/leave-balances/import/commit",
      "Simpan import saldo awal (baris diri sendiri HR ditolak)",
      {
        body: leaveBalanceImportSchema,
        response: leaveBalanceImportResultSchema,
      },
    ),
    async (c) =>
      service.importBalances(ctxOf(c), strict(leaveBalanceImportSchema, await body(c)), true),
  ],
  [
    route("get", "/leave-exit-settlements", "Hak cuti karyawan keluar (TM-D9) (SA, HR PT)", {
      query: z.object({ companyId: z.uuid().optional() }),
      response: z.array(leaveExitSettlementSchema),
    }),
    (c) => exits.listExitSettlements(ctxOf(c), c.req.query("companyId") || undefined),
  ],
  [
    route("post", "/leave-exit-settlements/{id}/recalculate", "Hitung ulang hak cuti keluar", {
      params: idParam,
      response: leaveExitSettlementSchema,
    }),
    (c) => exits.recalculateExitSettlement(ctxOf(c), param(c)),
  ],
  [
    route("post", "/leave-exit-settlements/{id}/paid", "Tandai hak cuti keluar sudah diproses", {
      params: idParam,
      body: exitPaidInput,
      response: leaveExitSettlementSchema,
    }),
    async (c) => {
      const input = strict(exitPaidInput, await body(c));
      return exits.markExitSettlementPaid(ctxOf(c), param(c), input.note);
    },
  ],
  // TM-D79/D81–D84: draf pengajuan (pemilik + SA diaudit; orang lain 404).
  [
    route("get", "/leave-drafts", "Draf pengajuan cuti milik sendiri (SA: ?employeeId=)", {
      query: ownerQuery,
      response: z.array(leaveDraftSchema),
    }),
    (c) => drafts.listLeaveDrafts(ctxOf(c), ownerOfQuery(c)),
  ],
  [
    route("post", "/leave-drafts", "Simpan draf pengajuan cuti (maks 10; tanpa foto lokasi)", {
      body: leaveDraftInputSchema,
      response: leaveDraftSchema,
    }),
    async (c) => drafts.createLeaveDraft(ctxOf(c), strict(leaveDraftInputSchema, await body(c))),
  ],
  [
    route("put", "/leave-drafts/{id}", "Ubah draf pengajuan cuti (isi diganti seluruhnya)", {
      params: idParam,
      body: leaveDraftInputSchema,
      response: leaveDraftSchema,
    }),
    async (c) =>
      drafts.updateLeaveDraft(ctxOf(c), param(c), strict(leaveDraftInputSchema, await body(c))),
  ],
  [
    route("delete", "/leave-drafts/{id}", "Hapus draf pengajuan cuti (+ lampirannya)", {
      params: idParam,
      response: leaveDeletedSchema,
    }),
    (c) => drafts.deleteLeaveDraft(ctxOf(c), param(c)),
  ],
  [
    route(
      "post",
      "/leave-drafts/{id}/submit",
      "Kirim draf menjadi pengajuan (aturan pengajuan biasa; hanya pemilik). Header opsional: Idempotency-Key",
      {
        params: idParam,
        body: draftSubmitInput,
        headers: idempotencyHeaders(
          "Opsional; bawaan draft-<id>. Ulangan setelah terkirim → pengajuan yang sama (200).",
        ),
        response: leaveRequestSchema,
      },
    ),
    async (c) =>
      drafts.submitLeaveDraft(
        ctxOf(c),
        param(c),
        strict(draftSubmitInput, await body(c)),
        idempotencyKeyOf(c),
      ),
  ],
  [
    route(
      "post",
      "/leave-jobs",
      "Jalankan pekerjaan cuti manual (SA): jatah/pelunasan/hangus/cuti bersama",
      { body: leaveJobInput, response: leaveJobResultSchema },
    ),
    async (c) => {
      const input = strict(leaveJobInput, await body(c));
      return daily.runLeaveJob(ctxOf(c), input.job, input.value);
    },
  ],
];

export interface LeaveRouteDeps {
  protect: MiddlewareHandler[];
  /** Lampiran pengajuan (surat dokter, dll.) di bucket private leave-attachments. */
  storage: StorageAdmin;
  storagePathPrefix?: string | undefined;
}

export function registerLeaveRoutes(app: OpenAPIHono, deps: LeaveRouteDeps): void {
  service.configureLeave({
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix ?? "",
  });
  configureLeaveLocation({
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix ?? "",
  });
  drafts.configureLeaveDraft({
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix ?? "",
  });
  service.registerLeaveIntegrations();
  reports.registerQuickReportIntegrations();
  for (const [definition, handler] of ROUTES) {
    app.openapi({ ...definition, middleware: deps.protect }, (async (c: Context) =>
      c.json(ok(await handler(c)), 200)) as never);
  }
}
