import { z } from "@hono/zod-openapi";
import {
  EXTERNAL_IMPORT_FIELD_KEYS,
  externalWorkerPersonalSchema,
  externalWorkerTypeSchema,
  IMPORT_MAX_ROWS,
} from "@hris/shared";
import { nullableRef } from "../../core/contract.ts";

export const idParamSchema = z.object({ id: z.uuid() });

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  type: externalWorkerTypeSchema.optional(),
  vendorId: z.uuid().optional(),
  companyId: z.uuid().optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "ALL"]).default("ACTIVE"),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const vendorSchema = z.object({ id: z.uuid(), name: z.string() }).openapi("ExternalVendor");

export const listItemSchema = z
  .object({
    id: z.uuid(),
    type: externalWorkerTypeSchema,
    fullName: z.string(),
    jobTitle: z.string(),
    vendor: vendorSchema,
    company: z.object({ id: z.uuid(), code: z.string().nullable(), name: z.string() }),
    joinDate: z.string(),
    isActive: z.boolean(),
    endDate: z.string().nullable(),
  })
  .openapi("ExternalWorker");
export type ExternalWorkerDto = z.infer<typeof listItemSchema>;

const personalSchema = z
  .object(
    Object.fromEntries(
      Object.keys(externalWorkerPersonalSchema.shape).map((key) => [key, z.string().nullable()]),
    ) as Record<keyof typeof externalWorkerPersonalSchema.shape, z.ZodNullable<z.ZodString>>,
  )
  .openapi("ExternalWorkerPersonal");

export const fileKindSchema = z.enum(["KTP", "PHOTO"]);
export type FileKind = z.infer<typeof fileKindSchema>;
export const fileParamSchema = idParamSchema.extend({ kind: fileKindSchema });

export const detailSchema = listItemSchema
  .extend({
    exitNote: z.string().nullable(),
    /** Null = aktor tidak punya izin `employee.personal.read`. */
    personal: nullableRef(personalSchema),
    /** Tautan foto bertanda tangan 5 menit; null = tidak ada foto atau tidak berhak. */
    photoUrl: z.string().nullable(),
    /** Hanya jenis yang boleh dibuka/diubah aktor. `status` null = belum ada berkas. */
    files: z.array(
      z.object({
        kind: fileKindSchema,
        status: z.enum(["PENDING", "PROCESSING", "DONE", "SKIPPED", "FAILED"]).nullable(),
        reason: z.string().nullable(),
        stored: z.boolean(),
        canOpen: z.boolean(),
        canUpload: z.boolean(),
        canRetry: z.boolean(),
      }),
    ),
    can: z.object({ manage: z.boolean(), writePersonal: z.boolean() }),
  })
  .openapi("ExternalWorkerDetail");
export type ExternalWorkerDetail = z.infer<typeof detailSchema>;

export const countsQuerySchema = z.object({ companyId: z.uuid().optional() });
export const countsSchema = z
  .object({ VENDOR: z.number().int(), OUTSOURCING: z.number().int() })
  .openapi("ExternalWorkerCounts");

// ── Berkas (KTP, foto) ───────────────────────────────────────────────────────

export const fileQueueSchema = z
  .object({
    driveConfigured: z.boolean(),
    pending: z.number().int(),
    failed: z.number().int(),
    /** Berkas gagal (maks. 50) beserta alasannya. */
    problems: z.array(
      z.object({
        workerId: z.uuid(),
        fullName: z.string(),
        kind: fileKindSchema,
        reason: z.string().nullable(),
      }),
    ),
  })
  .openapi("ExternalWorkerFileQueue");
export type FileQueue = z.infer<typeof fileQueueSchema>;

export const processFilesSchema = z
  .object({ retryFailed: z.boolean().optional() })
  .openapi("ExternalWorkerFileProcess");

const uploadTypeSchema = z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
export type FileUploadType = z.infer<typeof uploadTypeSchema>;
export const fileUploadUrlSchema = z
  .object({ contentType: uploadTypeSchema })
  .openapi("ExternalWorkerFileUploadRequest");
export const fileUploadSchema = z
  .object({
    bucket: z.string(),
    path: z.string(),
    token: z.string(),
    signedUrl: z.string(),
    maxBytes: z.number().int(),
  })
  .openapi("ExternalWorkerFileUpload");
export const fileConfirmSchema = z
  .object({ path: z.string().min(1).max(300) })
  .openapi("ExternalWorkerFileConfirm");
export const fileUrlSchema = z
  .object({ url: z.string(), expiresInSeconds: z.number().int() })
  .openapi("ExternalWorkerFileUrl");

// ── Import ──────────────────────────────────────────────────────────────────

const fieldKey = z.enum(EXTERNAL_IMPORT_FIELD_KEYS);
// NIK bertipe angka harus sampai apa adanya: server yang menahannya.
const cell = z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]);
const vendorKey = z.string().min(1).max(150);

export const vendorChoiceSchema = z.union([
  z.object({ vendorId: z.uuid() }),
  /** Sama dengan vendor lain di file (salah ketik). */
  z.object({ sameAs: vendorKey }),
  z.object({ create: z.literal(true) }),
]);
export type VendorChoice = z.infer<typeof vendorChoiceSchema>;

export const importBodySchema = z
  .object({
    type: externalWorkerTypeSchema,
    companyId: z.uuid(),
    rows: z
      .array(
        z.object({
          sourceRow: z.number().int().min(1).max(1_000_000),
          raw: z.partialRecord(fieldKey, cell),
        }),
      )
      .min(1)
      .max(IMPORT_MAX_ROWS),
    /** Nama vendor baku di file → pilihan HR. */
    vendorChoices: z
      .record(vendorKey, vendorChoiceSchema)
      .refine((v) => Object.keys(v).length <= IMPORT_MAX_ROWS, "Terlalu banyak vendor")
      .default({}),
  })
  .openapi("ExternalWorkerImportRequest");
export type ImportBody = z.infer<typeof importBodySchema>;

export const commitBodySchema = importBodySchema
  .extend({ previewHash: z.string().regex(/^[a-f0-9]{64}$/) })
  .openapi("ExternalWorkerImportCommit");
export type CommitBody = z.infer<typeof commitBodySchema>;

const importCountsSchema = z.object({
  total: z.number().int(),
  create: z.number().int(),
  skip: z.number().int(),
  hold: z.number().int(),
});

export const previewSchema = z
  .object({
    counts: importCountsSchema,
    rows: z.array(
      z.object({
        sourceRow: z.number().int(),
        action: z.enum(["CREATE", "SKIP", "HOLD"]),
        issues: z.array(
          z.object({
            field: fieldKey.nullable(),
            code: z.string(),
            severity: z.enum(["ERROR", "WARNING"]),
            message: z.string(),
          }),
        ),
      }),
    ),
    vendors: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        status: z.enum(["EXISTING", "NEW", "CHOICE_REQUIRED"]),
        rowCount: z.number().int(),
        /** Vendor yang mirip: `id` = sudah ada di sistem, `key` = nama lain di file ini. */
        similar: z
          .object({ id: z.uuid().nullable(), key: z.string(), name: z.string() })
          .nullable(),
      }),
    ),
    /** Kolom yang tidak akan disimpan karena izin aktor. */
    skippedFields: z.array(fieldKey),
    previewHash: z.string(),
  })
  .openapi("ExternalWorkerImportPreview");
export type ImportPreview = z.infer<typeof previewSchema>;

export const commitResultSchema = z
  .object({ counts: importCountsSchema, vendorsCreated: z.number().int() })
  .openapi("ExternalWorkerImportResult");
export type CommitResult = z.infer<typeof commitResultSchema>;
