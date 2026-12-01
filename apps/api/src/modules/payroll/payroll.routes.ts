import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { XLSX_CONTENT_TYPE } from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok } from "../../core/response.ts";
import * as s from "./payroll.contract.ts";
import * as service from "./payroll.service.ts";

export interface PayrollRouteDeps {
  protect: MiddlewareHandler[];
}
const P = API_BASE_PATH;
const ctxOf = (c: Context): service.RequestContext => ({
  actor: c.get("actor"),
  requestId: c.get("requestId"),
  ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim(),
});
const json = <T extends z.ZodType>(schema: T) => ({
  description: "Berhasil",
  content: { "application/json": { schema: dataEnvelope(schema) } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const errors = ERROR_RESPONSES;
const binary = (mime: string) => ({
  description: "Berkas",
  content: { [mime]: { schema: z.string().openapi({ format: "binary" }) } },
});
export function registerPayrollRoutes(app: OpenAPIHono, deps: PayrollRouteDeps) {
  const route = <R extends Parameters<typeof createRoute>[0]>(r: R) => ({
    ...createRoute({ tags: ["Payroll"], security: [{ [BEARER_SCHEME]: [] }], ...r }),
    middleware: deps.protect,
  });
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslip-periods`,
      summary: "Daftar periode slip",
      request: { query: s.periodQuery },
      responses: { 200: json(z.array(s.adminPeriodSchema)), ...errors },
    }),
    async (c) =>
      c.json(ok(await service.listPeriods(ctxOf(c), c.req.valid("query").companyId)), 200),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/payslip-periods`,
      summary: "Buat periode slip",
      request: { ...body(s.periodInput) },
      responses: { 201: json(s.adminPeriodSchema), ...errors },
    }),
    async (c) => c.json(ok(await service.createPeriod(ctxOf(c), c.req.valid("json"))), 201),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslip-periods/{id}`,
      summary: "Rincian periode slip",
      request: { params: s.idParams },
      responses: { 200: json(s.adminPeriodSchema), ...errors },
    }),
    async (c) => c.json(ok(await service.getPeriod(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslip-periods/{id}/payslips`,
      summary: "Pratinjau slip admin",
      request: { params: s.idParams },
      responses: { 200: json(z.array(s.adminSlipSchema)), ...errors },
    }),
    async (c) => c.json(ok(await service.listPayslips(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/payslip-periods/{id}/import/preview`,
      summary: "Validasi semua baris impor",
      request: { params: s.idParams, ...body(s.importInput) },
      responses: { 200: json(s.importResultSchema), ...errors },
    }),
    async (c) =>
      c.json(
        ok(await service.previewImport(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/payslip-periods/{id}/import/commit`,
      summary: "Simpan impor atomik",
      request: { params: s.idParams, ...body(s.importInput) },
      responses: { 200: json(s.importResultSchema), ...errors },
    }),
    async (c) =>
      c.json(
        ok(await service.commitImport(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/payslip-periods/{id}/publish`,
      summary: "Terbitkan slip periode",
      request: { params: s.idParams },
      responses: { 200: json(s.adminPeriodSchema), ...errors },
    }),
    async (c) => c.json(ok(await service.publish(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslips/me`,
      summary: "Daftar slip milik sendiri",
      responses: { 200: json(z.array(s.mySlipSummarySchema)), ...errors },
    }),
    async (c) => c.json(ok(await service.listMyPayslips(ctxOf(c))), 200),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslips/me/{periodId}`,
      summary: "Rincian slip milik sendiri",
      request: { params: s.periodParams },
      responses: { 200: json(s.mySlipSchema), ...errors },
    }),
    async (c) =>
      c.json(ok(await service.getMyPayslip(ctxOf(c), c.req.valid("param").periodId)), 200),
  );
  app.openapi(
    route({
      method: "put",
      path: `${P}/payslips/{id}`,
      summary: "Ubah slip atau buat revisi",
      request: { params: s.idParams, ...body(s.editInput) },
      responses: { 200: json(s.slipSchema), ...errors },
    }),
    async (c) =>
      c.json(
        ok(await service.editPayslip(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslips/{id}/versions`,
      summary: "Riwayat versi slip admin",
      request: { params: s.idParams },
      responses: { 200: json(z.array(s.slipSchema)), ...errors },
    }),
    async (c) => c.json(ok(await service.listVersions(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(
    route({
      method: "delete",
      path: `${P}/payslip-periods/{id}`,
      summary: "Hapus periode draf",
      request: { params: s.idParams },
      responses: { 204: { description: "Dihapus" }, ...errors },
    }),
    async (c) => {
      await service.deletePeriod(ctxOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslip-periods/{id}/template`,
      summary: "Unduh tabel massal slip",
      request: { params: s.idParams },
      responses: { 200: binary(XLSX_CONTENT_TYPE), ...errors },
    }),
    async (c) => {
      const bytes = await service.template(ctxOf(c), c.req.valid("param").id);
      return c.body(new Uint8Array(bytes), 200, {
        "Content-Type": XLSX_CONTENT_TYPE,
        "Cache-Control": "no-store",
        "Content-Disposition": 'attachment; filename="tabel-slip-gaji.xlsx"',
      });
    },
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslips/me/{periodId}/pdf`,
      summary: "Unduh PDF slip bersandi",
      request: { params: s.periodParams },
      responses: { 200: binary("application/pdf"), ...errors },
    }),
    async (c) => {
      const file = await service.downloadPdf(ctxOf(c), c.req.valid("param").periodId, true);
      return c.body(new Uint8Array(file.bytes), 200, {
        "Content-Type": "application/pdf",
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
      });
    },
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/payslips/{id}/pdf`,
      summary: "Unduh PDF slip bersandi",
      request: { params: s.idParams },
      responses: { 200: binary("application/pdf"), ...errors },
    }),
    async (c) => {
      const file = await service.downloadPdf(ctxOf(c), c.req.valid("param").id, false);
      return c.body(new Uint8Array(file.bytes), 200, {
        "Content-Type": "application/pdf",
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
      });
    },
  );
}
