import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  appraisalBulkDraftInputSchema,
  appraisalCreateInputSchema,
  appraisalDecisionNoteSchema,
  appraisalListQuerySchema,
  appraisalReassignInputSchema,
  appraisalRecapQuerySchema,
  appraisalUpdateInputSchema,
} from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { AppError, INTERNAL_ERROR_MESSAGE, ValidationError } from "../../core/errors.ts";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok, paginatedEnvelope } from "../../core/response.ts";
import { detectSchemaGap } from "../../core/schema-drift.ts";
import * as s from "./appraisal.contract.ts";
import * as service from "./appraisal.service.ts";
import type { FlowAction, RequestContext } from "./appraisal-flow.service.ts";
import * as recapService from "./appraisal-recap.service.ts";

export interface AppraisalRouteDeps {
  protect: MiddlewareHandler[];
}

const P = `${API_BASE_PATH}/appraisals` as const;
const ID = `${P}/{id}` as const;
const tags = ["Appraisal"];
const security = [{ [BEARER_SCHEME]: [] }];
const params = z.object({ id: z.uuid() });
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T, required = true) => ({
  body: { content: { "application/json": { schema } }, required },
});
const errors = (...codes: (keyof typeof ERROR_RESPONSES)[]) =>
  Object.fromEntries(codes.map((code) => [code, ERROR_RESPONSES[code]]));
const read = errors(400, 401, 404, 500);
const write = errors(400, 401, 403, 404, 409, 422, 500);
const updatedAt = z.iso.datetime({ offset: true });
// Versi yang dilihat pengguna saat konfirmasi; wajib untuk setujui/tolak.
const expected = { expectedUpdatedAt: updatedAt.optional() };
const flowBody = z.strictObject(expected);
const reason = z.string().trim().min(1).max(2000);
const reopenBody = z.strictObject({ reason, ...expected });
const deleteBody = z.strictObject({ reason: reason.optional(), ...expected });
const approveBody = appraisalDecisionNoteSchema.extend({ expectedUpdatedAt: updatedAt });
const rejectBody = approveBody.extend({ note: reason });
const reassignBody = appraisalReassignInputSchema.safeExtend(expected);
// Dasar isian Penilai: revisi dan versi isi yang sedang disunting (simpan otomatis dari tab lama → 409).
const patchBody = appraisalUpdateInputSchema.extend({
  ...expected,
  expectedRevision: z.number().int().optional(),
  baseUpdatedAt: updatedAt.optional(),
});

const ctxOf = (c: Context): RequestContext => ({
  actor: c.get("actor"),
  requestId: c.get("requestId"),
  ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim(),
});

// Prisma errors can contain request field values. Keep setup/auth errors and schema-drift handling
// on the standard path, and strip unexpected appraisal operation errors before the app logs them.
async function safe<T>(handle: () => T | Promise<T>): Promise<T> {
  try {
    return await handle();
  } catch (error) {
    if (error instanceof AppError || error instanceof HTTPException || detectSchemaGap(error))
      throw error;
    throw new AppError(500, "INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE);
  }
}

export function registerAppraisalRoutes(app: OpenAPIHono, deps: AppraisalRouteDeps) {
  const guard = <R extends object>(r: R) => ({ ...r, middleware: deps.protect });
  const route = <R extends Parameters<typeof createRoute>[0]>(r: R) =>
    guard(createRoute({ tags, security, ...r }));

  app.openapi(
    route({
      method: "get",
      path: `${API_BASE_PATH}/appraisal-templates`,
      summary: "Templat penilaian kinerja",
      responses: { 200: json("Templat", dataEnvelope(z.array(s.template))), ...errors(401, 500) },
    }),
    async (c) => c.json(ok(await safe(() => service.templates(ctxOf(c)))), 200),
  );

  const recapQuery = { query: appraisalRecapQuerySchema.strict() };
  app.openapi(
    route({
      method: "get",
      path: `${API_BASE_PATH}/appraisal-recaps`,
      summary: "Rekap penilaian per perusahaan dan periode",
      request: recapQuery,
      responses: {
        200: json("Rekap", dataEnvelope(s.recap)),
        ...errors(400, 401, 403, 404, 500),
      },
    }),
    async (c) =>
      c.json(ok(await safe(() => recapService.recap(ctxOf(c), c.req.valid("query")))), 200),
  );

  app.openapi(
    route({
      method: "get",
      path: `${API_BASE_PATH}/appraisal-recaps/export`,
      summary: "Ekspor rekap penilaian ke Excel",
      request: recapQuery,
      responses: {
        200: json("Berkas xlsx", dataEnvelope(s.file)),
        ...errors(400, 401, 403, 404, 422, 500),
      },
    }),
    async (c) =>
      c.json(ok(await safe(() => recapService.exportRecap(ctxOf(c), c.req.valid("query")))), 200),
  );

  app.openapi(
    route({
      method: "get",
      path: P,
      summary: "Daftar penilaian sesuai cakupan",
      request: { query: appraisalListQuerySchema.strict() },
      responses: {
        200: json("Daftar", paginatedEnvelope(s.listItem)),
        ...errors(400, 401, 403, 500),
      },
    }),
    async (c) => c.json(await safe(() => service.list(ctxOf(c), c.req.valid("query"))), 200),
  );

  app.openapi(
    route({
      method: "get",
      path: `${P}/my-tasks`,
      summary: "Hitungan penilaian yang menunggu tindakan",
      responses: { 200: json("Hitungan", dataEnvelope(s.tasks)), ...errors(401, 500) },
    }),
    async (c) => c.json(ok(await safe(() => service.myTasks(ctxOf(c)))), 200),
  );

  app.openapi(
    route({
      method: "get",
      path: ID,
      summary: "Detail penilaian",
      request: { params },
      responses: { 200: json("Penilaian", dataEnvelope(s.detail)), ...read },
    }),
    async (c) => c.json(ok(await safe(() => service.get(ctxOf(c), c.req.valid("param").id))), 200),
  );

  app.openapi(
    route({
      method: "post",
      path: P,
      summary: "Buat draf penilaian",
      request: body(appraisalCreateInputSchema),
      responses: { 201: json("Dibuat", s.detailWithWarnings), ...write },
    }),
    async (c) => c.json(await safe(() => service.create(ctxOf(c), c.req.valid("json"))), 201),
  );

  app.openapi(
    route({
      method: "post",
      path: `${P}/bulk-drafts`,
      summary: "Buat draf massal per perusahaan dan periode",
      request: body(appraisalBulkDraftInputSchema),
      responses: { 200: json("Hasil draf massal", dataEnvelope(s.bulk)), ...write },
    }),
    async (c) =>
      c.json(ok(await safe(() => service.bulkDrafts(ctxOf(c), c.req.valid("json")))), 200),
    (result) => {
      if (
        !result.success &&
        result.error.issues.some(
          ({ path, code }) =>
            code === "too_big" &&
            path.length === 1 &&
            (path[0] === "employeeIds" || path[0] === "overrides"),
        )
      )
        throw service.bulkLimit();
      if (!result.success) throw new ValidationError();
      return undefined;
    },
  );

  app.openapi(
    route({
      method: "patch",
      path: ID,
      summary: "Ubah draf atau isi penilaian",
      request: { params, ...body(patchBody) },
      responses: { 200: json("Diubah", s.detailWithWarnings), ...write },
    }),
    async (c) =>
      c.json(
        await safe(() => service.patch(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );

  const decisions = [
    { path: "send", action: "SEND_TO_APPRAISER", summary: "Kirim ke penilai", schema: flowBody },
    { path: "submit", action: "SUBMIT", summary: "Ajukan ke superior", schema: flowBody },
    {
      path: "approve",
      action: "APPROVE",
      summary: "Setujui penilaian",
      schema: approveBody,
    },
    {
      path: "reject",
      action: "REJECT",
      summary: "Tolak dan kembalikan ke penilai",
      schema: rejectBody,
    },
  ] as const satisfies readonly {
    path: string;
    action: FlowAction;
    summary: string;
    schema: z.ZodType;
  }[];

  for (const { path, action, summary, schema } of decisions) {
    app.openapi(
      route({
        method: "post",
        path: `${ID}/${path}`,
        summary,
        request: { params, ...body(schema) },
        responses: { 200: json("Penilaian", dataEnvelope(s.detail)), ...write },
      }),
      async (c) => {
        const input = c.req.valid("json");
        return c.json(
          ok(
            await safe(() => service.transition(ctxOf(c), c.req.valid("param").id, action, input)),
          ),
          200,
        );
      },
    );
  }

  app.openapi(
    route({
      method: "post",
      path: `${ID}/reopen`,
      summary: "Buka ulang penilaian",
      request: { params, ...body(reopenBody) },
      responses: { 200: json("Dibuka ulang", s.detailWithWarnings), ...write },
    }),
    async (c) =>
      c.json(
        await safe(() => service.reopen(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );

  app.openapi(
    route({
      method: "post",
      path: `${ID}/reassign`,
      summary: "Ganti penilai atau superior",
      request: { params, ...body(reassignBody) },
      responses: { 200: json("Penugasan diubah", dataEnvelope(s.detail)), ...write },
    }),
    async (c) =>
      c.json(
        ok(
          await safe(() =>
            service.reassign(ctxOf(c), c.req.valid("param").id, c.req.valid("json")),
          ),
        ),
        200,
      ),
  );

  app.openapi(
    route({
      method: "delete",
      path: ID,
      summary: "Hapus penilaian",
      request: { params, ...body(deleteBody, false) },
      responses: { 200: json("Dihapus", dataEnvelope(s.deleted)), ...write },
    }),
    async (c) =>
      c.json(
        ok(
          await safe(() => service.remove(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        ),
        200,
      ),
  );

  app.openapi(
    route({
      method: "get",
      path: `${ID}/pdf`,
      summary: "PDF formulir penilaian yang sudah disetujui",
      request: { params },
      responses: { 200: json("Berkas PDF", dataEnvelope(s.file)), ...read, ...errors(422) },
    }),
    async (c) => c.json(ok(await safe(() => service.pdf(ctxOf(c), c.req.valid("param").id))), 200),
  );

  app.openapi(
    route({
      method: "get",
      path: `${ID}/events`,
      summary: "Riwayat perubahan penilaian",
      request: { params },
      responses: { 200: json("Riwayat", dataEnvelope(z.array(s.event))), ...read },
    }),
    async (c) =>
      c.json(ok(await safe(() => service.events(ctxOf(c), c.req.valid("param").id))), 200),
  );
}
