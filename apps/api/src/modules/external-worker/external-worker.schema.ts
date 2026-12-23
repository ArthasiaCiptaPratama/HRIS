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

export const detailSchema = listItemSchema
  .extend({
    exitNote: z.string().nullable(),
    /** Null = aktor tidak punya izin `employee.personal.read`. */
    personal: nullableRef(personalSchema),
    can: z.object({ manage: z.boolean(), writePersonal: z.boolean() }),
  })
  .openapi("ExternalWorkerDetail");
export type ExternalWorkerDetail = z.infer<typeof detailSchema>;

export const countsQuerySchema = z.object({ companyId: z.uuid().optional() });
export const countsSchema = z
  .object({ VENDOR: z.number().int(), OUTSOURCING: z.number().int() })
  .openapi("ExternalWorkerCounts");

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
