import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  externalWorkerCreateSchema,
  externalWorkerDeactivateSchema,
  externalWorkerReactivateSchema,
  externalWorkerTransferSchema,
  externalWorkerUpdateSchema,
} from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import type { GoogleDriveReader } from "../../core/google-drive.ts";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import {
  dataEnvelope,
  ERROR_RESPONSES,
  ok,
  paginated,
  paginatedEnvelope,
} from "../../core/response.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import * as s from "./external-worker.schema.ts";
import * as service from "./external-worker.service.ts";
import * as files from "./external-worker-files.service.ts";
import * as imports from "./external-worker-import.service.ts";

// EXT-D1–D9: tenaga Vendor/Outsourcing (hanya pendataan, terpisah dari karyawan).

export interface ExternalWorkerRouteDeps {
  protect: MiddlewareHandler[];
  storage: StorageAdmin;
  storagePathPrefix: string;
  googleDrive: GoogleDriveReader;
}

const P = `${API_BASE_PATH}/external-workers`;
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const errors = (...codes: (keyof typeof ERROR_RESPONSES)[]) =>
  Object.fromEntries(codes.map((code) => [code, ERROR_RESPONSES[code]]));
const read = errors(400, 401, 403, 404, 500);
const write = errors(400, 401, 403, 404, 409, 422, 500);

export function registerExternalWorkerRoutes(
  app: OpenAPIHono,
  deps: ExternalWorkerRouteDeps,
): void {
  const route = <R extends Parameters<typeof createRoute>[0]>(r: R) => ({
    ...createRoute({ tags: ["External Worker"], security: [{ [BEARER_SCHEME]: [] }], ...r }),
    middleware: deps.protect,
  });
  const ctxOf = (c: Context): service.RequestContext => ({
    actor: c.get("actor"),
    requestId: c.get("requestId"),
    ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim(),
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
    googleDrive: deps.googleDrive,
  });
  const detail = { 200: json("Detail", dataEnvelope(s.detailSchema)), ...write };

  app.openapi(
    route({
      method: "get",
      path: P,
      summary: "Daftar tenaga eksternal (SA/HR/HR Kepegawaian, PT dalam cakupan)",
      request: { query: s.listQuerySchema },
      responses: { 200: json("Daftar", paginatedEnvelope(s.listItemSchema)), ...read },
    }),
    async (c) => {
      const { rows, meta } = await service.listWorkers(ctxOf(c), c.req.valid("query"));
      return c.json(paginated(rows, meta), 200);
    },
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/counts`,
      summary: "Jumlah tenaga eksternal aktif per jenis",
      request: { query: s.countsQuerySchema },
      responses: { 200: json("Jumlah", dataEnvelope(s.countsSchema)), ...read },
    }),
    async (c) =>
      c.json(ok(await service.countWorkers(ctxOf(c), c.req.valid("query").companyId)), 200),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/vendors`,
      summary: "Daftar perusahaan vendor",
      responses: { 200: json("Vendor", dataEnvelope(z.array(s.vendorSchema))), ...read },
    }),
    async (c) => c.json(ok(await service.listVendors(ctxOf(c))), 200),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/files/queue`,
      summary: "Berkas yang menunggu diambil dari Google Drive atau gagal",
      responses: { 200: json("Antrean", dataEnvelope(s.fileQueueSchema)), ...read },
    }),
    async (c) => c.json(ok(await files.getFileQueue(ctxOf(c))), 200),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/files/process`,
      summary: "Ambil beberapa berkas dari Google Drive; panggil lagi sampai pending = 0",
      request: body(s.processFilesSchema),
      responses: { 200: json("Antrean", dataEnvelope(s.fileQueueSchema)), ...write },
    }),
    async (c) => c.json(ok(await files.processFiles(ctxOf(c), c.req.valid("json"))), 200),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/import/preview`,
      summary: "Pratinjau import tenaga eksternal (butuh employee.personal.write)",
      request: body(s.importBodySchema),
      responses: { 200: json("Pratinjau", dataEnvelope(s.previewSchema)), ...write },
    }),
    async (c) => c.json(ok(await imports.previewImport(ctxOf(c), c.req.valid("json"))), 200),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/import/commit`,
      summary: "Simpan import tenaga eksternal; baris yang ditahan tidak disimpan",
      request: body(s.commitBodySchema),
      responses: { 201: json("Tersimpan", dataEnvelope(s.commitResultSchema)), ...write },
    }),
    async (c) => c.json(ok(await imports.commitImport(ctxOf(c), c.req.valid("json"))), 201),
  );
  app.openapi(
    route({
      method: "post",
      path: P,
      summary: "Tambah tenaga eksternal (butuh employee.personal.write)",
      request: body(externalWorkerCreateSchema),
      responses: { 201: json("Dibuat", dataEnvelope(s.detailSchema)), ...write },
    }),
    async (c) => c.json(ok(await service.createWorker(ctxOf(c), c.req.valid("json"))), 201),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/{id}`,
      summary: "Detail tenaga eksternal; data pribadi hanya dengan employee.personal.read",
      request: { params: s.idParamSchema },
      responses: { 200: json("Detail", dataEnvelope(s.detailSchema)), ...read },
    }),
    async (c) => c.json(ok(await service.getWorker(ctxOf(c), c.req.valid("param").id)), 200),
  );
  app.openapi(
    route({
      method: "patch",
      path: `${P}/{id}`,
      summary: "Ubah isian yang dikirim saja",
      request: { params: s.idParamSchema, ...body(externalWorkerUpdateSchema) },
      responses: detail,
    }),
    async (c) =>
      c.json(
        ok(await service.updateWorker(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/{id}/transfer`,
      summary: "Pindahkan ke vendor, PT, atau jenis lain",
      request: { params: s.idParamSchema, ...body(externalWorkerTransferSchema) },
      responses: detail,
    }),
    async (c) =>
      c.json(
        ok(await service.transferWorker(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/{id}/deactivate`,
      summary: "Nonaktifkan (tanggal selesai wajib)",
      request: { params: s.idParamSchema, ...body(externalWorkerDeactivateSchema) },
      responses: detail,
    }),
    async (c) =>
      c.json(
        ok(await service.deactivateWorker(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/{id}/reactivate`,
      summary: "Aktifkan kembali",
      request: { params: s.idParamSchema, ...body(externalWorkerReactivateSchema) },
      responses: detail,
    }),
    async (c) =>
      c.json(
        ok(await service.reactivateWorker(ctxOf(c), c.req.valid("param").id, c.req.valid("json"))),
        200,
      ),
  );
  app.openapi(
    route({
      method: "get",
      path: `${P}/{id}/files/{kind}/url`,
      summary: "Tautan baca berkas (5 menit, dicatat di audit)",
      request: { params: s.fileParamSchema },
      responses: { 200: json("Tautan", dataEnvelope(s.fileUrlSchema)), ...read },
    }),
    async (c) => {
      const { id, kind } = c.req.valid("param");
      return c.json(ok(await files.openFile(ctxOf(c), id, kind)), 200);
    },
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/{id}/files/{kind}/retry`,
      summary: "Ambil ulang satu berkas dari Google Drive",
      request: { params: s.fileParamSchema },
      responses: detail,
    }),
    async (c) => {
      const { id, kind } = c.req.valid("param");
      return c.json(ok(await files.retryFile(ctxOf(c), id, kind)), 200);
    },
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/{id}/files/{kind}/upload-url`,
      summary: "Tautan unggah berkas pengganti",
      request: { params: s.fileParamSchema, ...body(s.fileUploadUrlSchema) },
      responses: { 200: json("Tautan", dataEnvelope(s.fileUploadSchema)), ...write },
    }),
    async (c) => {
      const { id, kind } = c.req.valid("param");
      const { contentType } = c.req.valid("json");
      return c.json(ok(await files.createFileUploadUrl(ctxOf(c), id, kind, contentType)), 200);
    },
  );
  app.openapi(
    route({
      method: "post",
      path: `${P}/{id}/files/{kind}`,
      summary: "Simpan berkas yang sudah diunggah; berkas lama diganti",
      request: { params: s.fileParamSchema, ...body(s.fileConfirmSchema) },
      responses: detail,
    }),
    async (c) => {
      const { id, kind } = c.req.valid("param");
      return c.json(ok(await files.confirmFile(ctxOf(c), id, kind, c.req.valid("json").path)), 200);
    },
  );
}
