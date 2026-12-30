import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  decodePivotFilters,
  employeeHomebaseInputSchema,
  employeeHomebaseUpdateSchema,
} from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import { ValidationError } from "../../core/errors.ts";
import type { GoogleDriveReader } from "../../core/google-drive.ts";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok, paginatedEnvelope } from "../../core/response.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import { registerArchiveRoutes } from "./archive.routes.ts";
import * as pivot from "./dashboard-pivot.service.ts";
import { registerDataChangeRoutes } from "./data-change.routes.ts";
import { registerDocumentRoutes } from "./document.routes.ts";
import { employeeAccountRefSchema, employeeStatusChangeResultSchema } from "./employee.contract.ts";
import {
  changeStatusBodySchema,
  createEmployeeBodySchema,
  dashboardPivotQuerySchema,
  dashboardPivotSchema,
  dashboardSchema,
  deactivateBodySchema,
  detailQuerySchema,
  employeeDetailSchema,
  employeeHomebaseEntrySchema,
  employeeListItemSchema,
  employeeSummarySchema,
  fieldChangeSchema,
  fieldChangesQuerySchema,
  homebaseEntryParamSchema,
  idParamSchema,
  listEmployeesQuerySchema,
  managerOptionSchema,
  orgStructureSchema,
  photoConfirmBodySchema,
  photoResultSchema,
  photoUploadUrlBodySchema,
  photoUploadUrlSchema,
  reactivateBodySchema,
  summaryQuerySchema,
  updateEmployeeBodySchema,
} from "./employee.schema.ts";
import * as service from "./employee.service.ts";
import { employeeExportBodySchema, employeeExportFileSchema } from "./employee-export.schema.ts";
import { exportEmployees } from "./employee-export.service.ts";
import * as employeeForm from "./employee-form.service.ts";
import { registerEmployeeImportRoutes } from "./employee-import.routes.ts";
import * as homebase from "./homebase.service.ts";
import { registerOnboardingRoutes } from "./onboarding.routes.ts";
import type { InvitationDeps as OnboardingInvitationDeps } from "./onboarding.service.ts";
import {
  approvalLineQuerySchema,
  approvalLineSchema,
  orgChartQuerySchema,
  orgChartSchema,
  orgPersonCardSchema,
} from "./org-chart.schema.ts";
import * as orgChart from "./org-chart.service.ts";
import {
  orgChartChangesBodySchema,
  orgChartChangesPreviewSchema,
  orgChartChangesResultSchema,
} from "./org-chart-edit.contract.ts";
import * as orgChartEdit from "./org-chart-edit.service.ts";

export interface EmployeeRouteDeps {
  /** authenticate + loadActor, dirakit di app.ts. */
  protect: MiddlewareHandler[];
  authAdmin: AuthAdmin;
  /** D-037: foto profil di Supabase Storage. */
  storage: StorageAdmin;
  /** PLAN §3.3: prefix path objek Storage (lokal `dev/<nama>/`). */
  storagePathPrefix?: string;
  /** D-045: undangan aktivasi (tautan kembali ke web, batas per jam). */
  invitations?: OnboardingInvitationDeps;
  /** D-048: domain alamat login NIK lingkungan ini (kosong = nonaktif). */
  loginEmailDomain?: string | undefined;
  /** D-060: Google Drive (service account) untuk lampiran Import. */
  googleDrive?: GoogleDriveReader;
}

const P = API_BASE_PATH;
const security = [{ [BEARER_SCHEME]: [] }];
const TAGS = ["Employee"];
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

const mutation = <T extends z.ZodType>(
  path: string,
  summary: string,
  schema: T,
  result: z.ZodType = employeeListItemSchema,
) =>
  createRoute({
    method: "post",
    path,
    tags: TAGS,
    summary,
    security,
    request: { params: idParamSchema, ...body(schema) },
    responses: {
      200: json("Data kerja karyawan setelah perubahan", dataEnvelope(result)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  });

// EMP-D6: riwayat homebase (Point of Hire). Bukan operasi app (tidak di APP_OPERATION_IDS). Body memakai
// skema shared tanpa nama `.openapi()` (aturan 7c849f5).
const homebaseRoutes = {
  list: createRoute({
    method: "get",
    path: `${P}/employees/{id}/homebases`,
    tags: TAGS,
    summary:
      "Riwayat homebase (POH) karyawan, terbaru dulu — siapa saja yang boleh melihat data kerja",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Riwayat homebase", dataEnvelope(z.array(employeeHomebaseEntrySchema))),
      ...errors(400, 401, 404, 500),
    },
  }),
  create: createRoute({
    method: "post",
    path: `${P}/employees/{id}/homebases`,
    tags: TAGS,
    summary:
      "Tambah homebase berlaku per tanggal (≤ hari ini) — SA/HR sesuai cakupan PT; nilai sekarang dihitung ulang",
    security,
    request: {
      params: idParamSchema,
      body: {
        content: { "application/json": { schema: employeeHomebaseInputSchema } },
        required: true,
      },
    },
    responses: {
      201: json("Baris riwayat dibuat", dataEnvelope(employeeHomebaseEntrySchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  update: createRoute({
    method: "patch",
    path: `${P}/employees/{id}/homebases/{entryId}`,
    tags: TAGS,
    summary: "Koreksi satu baris riwayat homebase — SA/HR sesuai cakupan PT",
    security,
    request: {
      params: homebaseEntryParamSchema,
      body: {
        content: { "application/json": { schema: employeeHomebaseUpdateSchema } },
        required: true,
      },
    },
    responses: {
      200: json("Baris riwayat diubah", dataEnvelope(employeeHomebaseEntrySchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  remove: createRoute({
    method: "delete",
    path: `${P}/employees/{id}/homebases/{entryId}`,
    tags: TAGS,
    summary: "Hapus satu baris riwayat homebase (koreksi) — SA/HR sesuai cakupan PT",
    security,
    request: { params: homebaseEntryParamSchema },
    responses: {
      200: json("Baris riwayat dihapus", dataEnvelope(z.object({ id: z.uuid() }))),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
};

const routes = {
  fieldChanges: createRoute({
    method: "get",
    path: `${P}/employees/{id}/field-changes`,
    tags: TAGS,
    summary: "Riwayat perubahan data karyawan (nilai sesuai hak akses)",
    security,
    request: { params: idParamSchema, query: fieldChangesQuerySchema },
    responses: {
      200: json("Perubahan per field", paginatedEnvelope(fieldChangeSchema)),
      ...errors(400, 401, 404, 500),
    },
  }),
  list: createRoute({
    method: "get",
    path: `${P}/employees`,
    tags: TAGS,
    summary: "Daftar karyawan berpaginasi (SA/HR semua, MANAGER tim) + filter kategori/departemen",
    security,
    request: { query: listEmployeesQuerySchema },
    responses: {
      200: json("Daftar karyawan", paginatedEnvelope(employeeListItemSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  summary: createRoute({
    method: "get",
    path: `${P}/employees/summary`,
    tags: TAGS,
    summary:
      "Jumlah karyawan aktif per kategori & nonaktif (cakupan sama dengan daftar; ?companyId=)",
    security,
    request: { query: summaryQuerySchema },
    responses: {
      200: json("Ringkasan", dataEnvelope(employeeSummarySchema)),
      ...errors(401, 403, 500),
    },
  }),
  dashboard: createRoute({
    method: "get",
    path: `${P}/dashboard`,
    tags: TAGS,
    summary: "Agregat kepegawaian untuk Dashboard (SA/HR; hanya jumlah, tanpa data per orang)",
    security,
    responses: {
      200: json("Dashboard", dataEnvelope(dashboardSchema)),
      ...errors(401, 403, 500),
    },
  }),
  dashboardPivot: createRoute({
    method: "get",
    path: `${P}/dashboard/pivot`,
    tags: TAGS,
    summary:
      "Pivot agregat karyawan untuk widget Dashboard (SA/HR; dimensi pribadi butuh grant) — D-065",
    security,
    request: { query: dashboardPivotQuerySchema },
    responses: {
      200: json("Matriks jumlah karyawan", dataEnvelope(dashboardPivotSchema)),
      ...errors(400, 401, 403, 500),
    },
  }),
  managerOptions: createRoute({
    method: "get",
    path: `${P}/employees/manager-options`,
    tags: TAGS,
    summary: "Pilihan atasan: karyawan aktif ber-akun MANAGER/SUPER_ADMIN (SA/HR)",
    security,
    responses: {
      200: json("Pilihan atasan", dataEnvelope(z.array(managerOptionSchema))),
      ...errors(401, 403, 500),
    },
  }),
  orgStructure: createRoute({
    method: "get",
    path: `${P}/org-structure`,
    tags: TAGS,
    summary: "Struktur organisasi: departemen → jabatan → karyawan aktif (direktori, semua role)",
    security,
    responses: {
      200: json("Struktur organisasi", dataEnvelope(orgStructureSchema)),
      ...errors(401, 403, 500),
    },
  }),
  orgChart: createRoute({
    method: "get",
    path: `${P}/org-chart`,
    tags: TAGS,
    summary:
      "Bagan organisasi per PT (D-051): pos jabatan, garis atasan & fungsional, pemegang (kolom direktori), panel fungsi korporat — semua role",
    security,
    request: { query: orgChartQuerySchema },
    responses: {
      200: json("Bagan organisasi", dataEnvelope(orgChartSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  orgApprovalLine: createRoute({
    method: "get",
    path: `${P}/org-chart/approval-line`,
    tags: TAGS,
    summary:
      "Garis atasan sebuah pos beserta referensi akun (dibaca HC): SA, HR di PT-nya, MANAGER/EMPLOYEE untuk pos di bawah posnya",
    security,
    request: { query: approvalLineQuerySchema },
    responses: {
      200: json("Garis atasan", dataEnvelope(approvalLineSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  orgChartChanges: createRoute({
    method: "post",
    path: `${P}/org-chart/changes`,
    tags: TAGS,
    summary:
      "Terapkan perubahan bagan berurutan dan atomik (ORG-D2; izin org.structure.manage per PT)",
    security,
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: orgChartChangesBodySchema } },
      },
    },
    responses: {
      200: json("Perubahan diterapkan", dataEnvelope(orgChartChangesResultSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  orgChartChangesPreview: createRoute({
    method: "post",
    path: `${P}/org-chart/changes/preview`,
    tags: TAGS,
    summary:
      "Pratinjau perubahan bagan, atasan otomatis, dan pengajuan berjalan tanpa menyimpan (ORG-D2)",
    security,
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: orgChartChangesBodySchema } },
      },
    },
    responses: {
      200: json("Ringkasan dampak", dataEnvelope(orgChartChangesPreviewSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  orgPersonCard: createRoute({
    method: "get",
    path: `${P}/org-chart/people/{id}`,
    tags: TAGS,
    summary:
      "Kartu profil kerja orang di bagan (nama, foto, jabatan, unit, PT, lokasi, email kantor)",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Kartu profil kerja", dataEnvelope(orgPersonCardSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  get: createRoute({
    method: "get",
    path: `${P}/employees/{id}`,
    tags: TAGS,
    summary:
      "Detail karyawan; bagian sensitif hanya bila berhak (grant) & view=full, dicatat di audit. view=print (SA/HR) = bahan formulir .xlsx, dicatat di audit",
    security,
    request: { params: idParamSchema, query: detailQuerySchema },
    responses: {
      200: json("Detail karyawan", dataEnvelope(employeeDetailSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  accountRef: createRoute({
    method: "get",
    path: `${P}/employees/{id}/account-ref`,
    tags: TAGS,
    summary:
      "Referensi akun karyawan untuk diri sendiri, SA, HR dalam cakupan PT, atau N+1 sendiri",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Referensi akun karyawan", dataEnvelope(employeeAccountRefSchema)),
      ...errors(400, 401, 404, 500),
    },
  }),
  printForm: createRoute({
    method: "post",
    path: `${P}/employees/{id}/print`,
    tags: TAGS,
    summary:
      "Print data: Formulir Data Karyawan (PDF dari template HR) — SA/HR, data pribadi bila berhak, dicatat di audit",
    security,
    request: {
      params: idParamSchema,
      body: {
        content: {
          "application/json": {
            schema: z
              .object({
                /** Pas foto JPEG/PNG (base64) dari browser — foto profil tersimpan WebP, pdf-lib tidak bisa. */
                photoBase64: z.string().max(4_000_000).nullable().optional(),
              })
              .openapi("EmployeeFormInput"),
          },
        },
        required: false,
      },
    },
    responses: {
      200: json(
        "Berkas PDF (base64)",
        dataEnvelope(
          z
            .object({
              fileName: z.string(),
              contentType: z.literal("application/pdf"),
              contentBase64: z.string(),
              photo: z.enum(["included", "none", "unsupported", "failed"]),
            })
            .openapi("EmployeeFormFile"),
        ),
      ),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  create: createRoute({
    method: "post",
    path: `${P}/employees`,
    tags: TAGS,
    summary: "Tambah karyawan (SA/HR); riwayat 'mulai bekerja' dibuat otomatis",
    security,
    request: body(createEmployeeBodySchema),
    responses: {
      201: json("Karyawan dibuat", dataEnvelope(employeeListItemSchema)),
      ...errors(400, 401, 403, 409, 422, 500),
    },
  }),
  updateProfile: createRoute({
    method: "patch",
    path: `${P}/employees/{id}/profile`,
    tags: TAGS,
    summary:
      "Ubah data pribadi, keluarga, rekening karyawan langsung (EMP-D4) — SA / HR ber-grant employee.personal.write / employee.bank.write di PT-nya",
    security,
    request: {
      params: idParamSchema,
      body: {
        content: {
          "application/json": {
            schema: z.record(z.string(), z.unknown()).openapi("UpdateEmployeeProfile", {
              description:
                "`{ personal?, family?, bank? }` — bagian yang dikirim diganti utuh (employeeProfileUpdateSchema)",
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      200: json("Detail karyawan setelah diubah", dataEnvelope(employeeDetailSchema)),
      ...errors(400, 401, 403, 404, 409, 500),
    },
  }),
  update: createRoute({
    method: "patch",
    path: `${P}/employees/{id}`,
    tags: TAGS,
    summary: "Ubah data kerja karyawan aktif (SA/HR); status lewat /status-change",
    security,
    request: { params: idParamSchema, ...body(updateEmployeeBodySchema) },
    responses: {
      200: json("Karyawan diubah", dataEnvelope(employeeListItemSchema)),
      ...errors(400, 401, 403, 404, 409, 422, 500),
    },
  }),
  changeStatus: mutation(
    `${P}/employees/{id}/status-change`,
    "Ubah status kepegawaian; PKWT/percobaan melalui tab Kepegawaian; Outsourcing/Vendor ditolak",
    changeStatusBodySchema,
    employeeStatusChangeResultSchema,
  ),
  deactivate: mutation(
    `${P}/employees/{id}/deactivate`,
    "Nonaktifkan karyawan (resign/PHK/kontrak habis/...); akun login ikut dinonaktifkan (SA/HR)",
    deactivateBodySchema,
  ),
  reactivate: mutation(
    `${P}/employees/{id}/reactivate`,
    "Aktifkan kembali karyawan nonaktif (SA/HR); akun login tidak otomatis aktif",
    reactivateBodySchema,
  ),
  photoUploadUrl: createRoute({
    method: "post",
    path: `${P}/employees/{id}/photo/upload-url`,
    tags: TAGS,
    summary:
      "Minta URL unggah foto profil (SA/HR, atau karyawan untuk dirinya sendiri); unggah langsung ke Storage lalu konfirmasi",
    security,
    request: { params: idParamSchema, ...body(photoUploadUrlBodySchema) },
    responses: {
      200: json("Path & token unggah sekali pakai", dataEnvelope(photoUploadUrlSchema)),
      // ONB-D7: foto milik sendiri maksimal 30 URL per jam per akun.
      ...errors(400, 401, 403, 404, 422, 429, 500),
    },
  }),
  photoConfirm: createRoute({
    method: "post",
    path: `${P}/employees/{id}/photo`,
    tags: TAGS,
    summary:
      "Pasang foto yang sudah diunggah (diperiksa: ada, JPG/PNG/WebP, ≤ 2 MB); foto lama dihapus; dicatat di audit",
    security,
    request: { params: idParamSchema, ...body(photoConfirmBodySchema) },
    responses: {
      200: json("URL baca foto (berlaku singkat)", dataEnvelope(photoResultSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
  photoDelete: createRoute({
    method: "delete",
    path: `${P}/employees/{id}/photo`,
    tags: TAGS,
    summary: "Hapus foto profil; dicatat di audit",
    security,
    request: { params: idParamSchema },
    responses: {
      200: json("Foto dihapus", dataEnvelope(photoResultSchema)),
      ...errors(400, 401, 403, 404, 422, 500),
    },
  }),
};

export function registerEmployeeRoutes(app: OpenAPIHono, deps: EmployeeRouteDeps): void {
  const guard = <R extends object>(route: R) => ({ ...route, middleware: deps.protect });
  const ctx = (c: Context): service.RequestContext => ({
    ...ctxOf(c),
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
    nikLogin: { authAdmin: deps.authAdmin, domain: deps.loginEmailDomain },
    googleDrive: deps.googleDrive,
  });

  // D-054: Arsip karyawan (/archive/*, /employees/{id}/<kategori>).
  registerArchiveRoutes(app, { protect: deps.protect, ctx });
  // D-055: dokumen karyawan & jenis dokumen (/document-types, /archive/documents, /employees/{id}/documents).
  registerDocumentRoutes(app, { protect: deps.protect, ctx });
  // D-054 / OD-6: pengajuan perubahan data diri (/self/*, /data-changes) + Arsip Keluarga/Bank.
  registerDataChangeRoutes(app, { protect: deps.protect, ctx });
  // D-042: import karyawan (/employee-imports/*).
  registerEmployeeImportRoutes(app, { protect: deps.protect, ctx });
  registerOnboardingRoutes(app, {
    protect: deps.protect,
    storage: deps.storage,
    storagePathPrefix: deps.storagePathPrefix,
    loginEmailDomain: deps.loginEmailDomain,
    invitations: deps.invitations ?? {
      authAdmin: deps.authAdmin,
      redirectTo: "http://localhost:5173/auth/callback",
      perHour: 25,
    },
  });

  app.openapi(
    guard(
      createRoute({
        method: "post",
        path: `${P}/employees/export`,
        tags: TAGS,
        security,
        summary:
          "Ekspor massal data karyawan aktif ke Excel — SA/HR sesuai cakupan PT dan izin baca",
        request: body(employeeExportBodySchema),
        responses: {
          200: json("File Excel karyawan", dataEnvelope(employeeExportFileSchema)),
          ...errors(400, 401, 403, 422, 500),
        },
      }),
    ),
    async (c) => c.json(ok(await exportEmployees(ctx(c), c.req.valid("json"))), 200),
  );

  app.openapi(guard(routes.fieldChanges), async (c) =>
    c.json(
      await service.listFieldChanges(ctx(c), c.req.valid("param").id, c.req.valid("query")),
      200,
    ),
  );

  app.openapi(guard(homebaseRoutes.list), async (c) =>
    c.json(ok(await homebase.listEmployeeHomebases(ctx(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(homebaseRoutes.create), async (c) =>
    c.json(
      ok(await homebase.addEmployeeHomebase(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      201,
    ),
  );
  app.openapi(guard(homebaseRoutes.update), async (c) => {
    const { id, entryId } = c.req.valid("param");
    return c.json(
      ok(await homebase.updateEmployeeHomebase(ctx(c), id, entryId, c.req.valid("json"))),
      200,
    );
  });
  app.openapi(guard(homebaseRoutes.remove), async (c) => {
    const { id, entryId } = c.req.valid("param");
    return c.json(ok(await homebase.deleteEmployeeHomebase(ctx(c), id, entryId)), 200);
  });

  // Route statis didaftarkan sebelum /employees/{id} (validasi UUID juga menolak "summary").
  app.openapi(guard(routes.list), async (c) =>
    c.json(await service.listEmployees(ctx(c), c.req.valid("query")), 200),
  );
  app.openapi(guard(routes.summary), async (c) =>
    c.json(ok(await service.getSummary(ctx(c), c.req.valid("query"))), 200),
  );
  app.openapi(guard(routes.dashboard), async (c) =>
    c.json(ok(await service.getDashboard(ctx(c))), 200),
  );
  app.openapi(guard(routes.dashboardPivot), async (c) => {
    const { filter, ...query } = c.req.valid("query");
    const filters = decodePivotFilters(filter);
    if (!filters) {
      throw new ValidationError([{ path: "filter", message: "Format filter: dimensi:nilai" }]);
    }
    return c.json(ok(await pivot.getDashboardPivot(ctx(c), { ...query, filters })), 200);
  });
  app.openapi(guard(routes.managerOptions), async (c) =>
    c.json(ok(await service.listManagerOptions(ctx(c))), 200),
  );
  app.openapi(guard(routes.orgStructure), async (c) =>
    c.json(ok(await service.getOrgStructure(ctx(c))), 200),
  );
  app.openapi(guard(routes.orgChart), async (c) =>
    c.json(ok(await orgChart.getOrgChart(ctx(c), c.req.valid("query"))), 200),
  );
  app.openapi(guard(routes.orgApprovalLine), async (c) =>
    c.json(ok(await orgChart.getApprovalLine(ctx(c), c.req.valid("query"))), 200),
  );
  app.openapi(guard(routes.orgChartChanges), async (c) =>
    c.json(ok(await orgChartEdit.applyOrgChartChanges(ctx(c), c.req.valid("json"))), 200),
  );
  app.openapi(guard(routes.orgChartChangesPreview), async (c) =>
    c.json(ok(await orgChartEdit.previewOrgChartChanges(ctx(c), c.req.valid("json"))), 200),
  );
  app.openapi(guard(routes.orgPersonCard), async (c) =>
    c.json(ok(await orgChart.getPersonCard(ctx(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(routes.get), async (c) =>
    c.json(
      ok(await service.getEmployee(ctx(c), c.req.valid("param").id, c.req.valid("query").view)),
      200,
    ),
  );
  app.openapi(guard(routes.accountRef), async (c) =>
    c.json(ok(await service.getEmployeeAccountRef(ctx(c), c.req.valid("param").id)), 200),
  );
  app.openapi(guard(routes.printForm), async (c) =>
    c.json(
      ok(
        await employeeForm.exportEmployeeForm(
          ctx(c),
          c.req.valid("param").id,
          c.req.valid("json")?.photoBase64 ?? null,
        ),
      ),
      200,
    ),
  );
  app.openapi(guard(routes.create), async (c) =>
    c.json(ok(await service.createEmployee(ctx(c), c.req.valid("json"))), 201),
  );
  app.openapi(guard(routes.update), async (c) =>
    c.json(
      ok(await service.updateEmployee(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.updateProfile), async (c) =>
    c.json(
      ok(await service.updateEmployeeProfile(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.changeStatus), async (c) =>
    c.json(
      ok(await service.changeStatus(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.deactivate), async (c) =>
    c.json(
      ok(
        await service.deactivateEmployee(
          ctx(c),
          c.req.valid("param").id,
          c.req.valid("json"),
          deps,
        ),
      ),
      200,
    ),
  );
  app.openapi(guard(routes.reactivate), async (c) =>
    c.json(
      ok(await service.reactivateEmployee(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.photoUploadUrl), async (c) =>
    c.json(
      ok(await service.createPhotoUploadUrl(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.photoConfirm), async (c) =>
    c.json(
      ok(await service.confirmPhoto(ctx(c), c.req.valid("param").id, c.req.valid("json"))),
      200,
    ),
  );
  app.openapi(guard(routes.photoDelete), async (c) =>
    c.json(ok(await service.deletePhoto(ctx(c), c.req.valid("param").id)), 200),
  );
}
