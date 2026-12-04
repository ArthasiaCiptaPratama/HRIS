import { z } from "@hono/zod-openapi";
import {
  COMPENSATION_CODES,
  importMoneySchema,
  PAYSLIP_COMPONENT_CODES,
  PAYSLIP_IMPORT_ISSUE_CODES,
  payslipEditInputSchema,
  payslipImportInputSchema,
  payslipPeriodInputSchema,
  roleSchema,
} from "@hris/shared";

const money = z.string().regex(/^-?\d+\.\d{2}$/);
export const idParams = z.object({ id: z.uuid() });
export const periodParams = z.object({ periodId: z.uuid() });
export const periodQuery = z.object({ companyId: z.uuid().optional() });
export const periodInput = payslipPeriodInputSchema.extend({}).openapi("PayslipPeriodInput");
export const importInput = payslipImportInputSchema.extend({}).openapi("PayslipImportInput");
export const editInput = payslipEditInputSchema
  .extend({
    values: z.record(
      z.string(),
      z.union([z.string(), z.number(), z.null()]).transform((value, ctx) => {
        const result = importMoneySchema.safeParse(value);
        if (result.success) return result.data;
        ctx.addIssue({
          code: "custom",
          message: "Harus angka ≥ 0, maksimal 2 angka di belakang titik desimal",
        });
        return z.NEVER;
      }),
    ),
  })
  .openapi("PayslipEditInput");
export const periodSchema = z
  .object({
    id: z.uuid(),
    companyId: z.uuid(),
    periodStart: z.string(),
    periodEnd: z.string(),
    cutoffDate: z.string(),
    kind: z.enum(["REGULAR", "THR"]),
    source: z.enum(["IMPORT", "CALCULATED"]),
    status: z.enum(["DRAFT", "CALCULATED", "LOCKED", "PUBLISHED"]),
    publishedAt: z.string().nullable(),
  })
  .openapi("PayslipPeriod");
export const adminPeriodSchema = periodSchema
  .extend({
    slipCount: z.number().int(),
    employeeCount: z.number().int().nullable(),
    publishedByName: z.string().nullable(),
    /** PAY-D37: penerbit terstruktur — web menampilkan nama karyawan atau peran, email hanya tooltip. */
    publisher: z
      .object({
        employeeId: z.uuid().nullable(),
        employeeName: z.string().nullable(),
        role: roleSchema,
        email: z.string(),
      })
      .nullable(),
  })
  .openapi("PayslipAdminPeriod");
export const payslipHeaderSchema = z
  .object({
    employeeNumber: z.string().nullable(),
    fullName: z.string(),
    jobPosition: z.string(),
    organization: z.string(),
    companyName: z.string(),
    gradeLevel: z.string(),
    ptkp: z.string().nullable(),
    npwp: z.string().nullable(),
    bankName: z.string().nullable(),
    accountNumber: z.string().nullable(),
  })
  .openapi("PayslipHeader");
export const itemSchema = z
  .object({
    componentCode: z.enum([...PAYSLIP_COMPONENT_CODES, ...COMPENSATION_CODES]),
    group: z.enum(["EARNING", "DEDUCTION", "BENEFIT", "COMPENSATION"]),
    amount: money,
  })
  .openapi("PayslipItem");
export const slipSchema = z
  .object({
    id: z.uuid(),
    periodId: z.uuid(),
    employeeId: z.uuid(),
    version: z.number().int(),
    header: payslipHeaderSchema,
    items: z.array(itemSchema),
    totalEarnings: money,
    totalDeductions: money,
    takeHomePay: money,
    totalBenefits: money,
    compensationNet: money,
    /** PAY-D33: null = impor tabel massal (tanpa keterangan skema). */
    salaryScheme: z.enum(["GROSS", "NETT"]).nullable(),
    revisionReason: z.string().nullable(),
    publishedAt: z.string().nullable(),
    supersededAt: z.string().nullable(),
  })
  .openapi("Payslip");
export const adminSlipSchema = slipSchema
  .extend({ missingBirthDate: z.boolean() })
  .openapi("PayslipAdminPreview");
export const importIssueSchema = z
  .object({
    sheet: z.enum(["Slip", "Kompensasi", "Laporan"]),
    row: z.number().int(),
    column: z.string(),
    message: z.string(),
    /** PAY-D38: jenis untuk pengelompokan pratinjau. */
    code: z.enum(PAYSLIP_IMPORT_ISSUE_CODES),
    /** Nama & id karyawan HRIS: hanya bila karyawan dalam cakupan aktor (null untuk NIP tak dikenal/tersembunyi). */
    fullName: z.string().nullable(),
    employeeId: z.string().uuid().nullable(),
  })
  .openapi("PayslipImportIssue");
export const importChangeSchema = z
  .object({
    employeeNumber: z.string().nullable(),
    fullName: z.string(),
    kind: z.enum(["NEW", "CHANGED"]),
    takeHomePayBefore: money.nullable(),
    takeHomePayAfter: money,
  })
  .openapi("PayslipImportChange");
export const importSummarySchema = z
  .object({
    new: z.number().int(),
    changed: z.number().int(),
    unchanged: z.number().int(),
    skipped: z.number().int(),
  })
  .openapi("PayslipImportSummary");
export const importResultSchema = z
  .object({
    issues: z.array(importIssueSchema),
    /** Tidak menolak impor: selisih pembulatan, rekening file ≠ sistem (PAY-D34, PAY-D35). */
    warnings: z.array(importIssueSchema),
    summary: importSummarySchema,
    changes: z.array(importChangeSchema),
    /** Periode terbit: alasan umum wajib karena ada baris berubah tanpa keterangan perubahan (PAY-D34). */
    revisionReasonRequired: z.boolean(),
  })
  .openapi("PayslipImportResult");
export const versionSchema = z
  .object({
    version: z.number().int(),
    publishedAt: z.string().nullable(),
    revisionReason: z.string().nullable(),
  })
  .openapi("PayslipVersion");
export const mySlipSummarySchema = z
  .object({
    id: z.uuid(),
    period: periodSchema,
    version: z.number().int(),
    publishedAt: z.string().nullable(),
    takeHomePay: money,
  })
  .openapi("MyPayslipSummary");
export const mySlipSchema = slipSchema
  .extend({
    period: periodSchema,
    overtimeHours: z.number(),
    alphaDays: z.number().int(),
    versions: z.array(versionSchema),
    pdfAvailable: z.boolean(),
  })
  .openapi("MyPayslip");
