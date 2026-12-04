import {
  COMPENSATION_CODES,
  PAYSLIP_COMPONENT_CODES,
  PAYSLIP_IMPORT_ISSUE_CODES,
  roleSchema,
} from "@hris/shared";
import { z } from "zod";

const money = z.string().regex(/^-?\d+\.\d{2}$/);
/** Periode seperti di portal karyawan (tanpa info admin). */
export const basePeriodSchema = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  periodStart: z.string(),
  periodEnd: z.string(),
  cutoffDate: z.string(),
  kind: z.enum(["REGULAR", "THR"]),
  source: z.enum(["IMPORT", "CALCULATED"]),
  status: z.enum(["DRAFT", "CALCULATED", "LOCKED", "PUBLISHED"]),
  publishedAt: z.string().nullable(),
});
/** Periode layar admin: + jumlah slip/karyawan & penerbit (`adminPeriodSchema` api). */
export const periodSchema = basePeriodSchema.extend({
  slipCount: z.number().int(),
  employeeCount: z.number().int().nullable(),
  publishedByName: z.string().nullable(),
  /** PAY-D37: tampilkan nama karyawan / peran; email hanya di tooltip. */
  publisher: z
    .object({
      employeeId: z.string().nullable(),
      employeeName: z.string().nullable(),
      role: roleSchema,
      email: z.string(),
    })
    .nullable(),
});
export type PayslipPeriod = z.infer<typeof periodSchema>;
export const slipSchema = z.object({
  id: z.uuid(),
  periodId: z.uuid(),
  employeeId: z.uuid(),
  version: z.number().int(),
  header: z.object({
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
  }),
  items: z.array(
    z.object({
      componentCode: z.enum([...PAYSLIP_COMPONENT_CODES, ...COMPENSATION_CODES]),
      group: z.enum(["EARNING", "DEDUCTION", "BENEFIT", "COMPENSATION"]),
      amount: money,
    }),
  ),
  totalEarnings: money,
  totalDeductions: money,
  takeHomePay: money,
  totalBenefits: money,
  compensationNet: money,
  /** PAY-D33: null = impor tabel massal. */
  salaryScheme: z.enum(["GROSS", "NETT"]).nullable(),
  revisionReason: z.string().nullable(),
  publishedAt: z.string().nullable(),
  supersededAt: z.string().nullable(),
});
export type Payslip = z.infer<typeof slipSchema>;
export const adminSlipSchema = slipSchema.extend({ missingBirthDate: z.boolean() });
export type AdminPayslip = z.infer<typeof adminSlipSchema>;
export const importIssueSchema = z.object({
  /** "Laporan" = laporan payroll finance (PAY-D30). */
  sheet: z.enum(["Slip", "Kompensasi", "Laporan"]),
  row: z.number().int(),
  column: z.string(),
  message: z.string(),
  /** PAY-D38: jenis untuk pengelompokan; nama & id HRIS hanya bila karyawan dalam cakupan aktor. */
  code: z.enum(PAYSLIP_IMPORT_ISSUE_CODES).default("OTHER"),
  fullName: z.string().nullable().default(null),
  employeeId: z.string().nullable().default(null),
});
export type ImportIssue = z.infer<typeof importIssueSchema>;
export const importChangeSchema = z.object({
  employeeNumber: z.string().nullable(),
  fullName: z.string(),
  kind: z.enum(["NEW", "CHANGED"]),
  takeHomePayBefore: money.nullable(),
  takeHomePayAfter: money,
});
export type ImportChange = z.infer<typeof importChangeSchema>;
export const importResultSchema = z.object({
  issues: z.array(importIssueSchema),
  /** Tidak menolak impor: selisih pembulatan, rekening file ≠ sistem (PAY-D34, PAY-D35). */
  warnings: z.array(importIssueSchema),
  /** Periode terbit: alasan umum wajib (ada baris berubah tanpa Keterangan Perubahan, PAY-D34). */
  revisionReasonRequired: z.boolean(),
  summary: z.object({
    new: z.number().int(),
    changed: z.number().int(),
    unchanged: z.number().int(),
    skipped: z.number().int(),
  }),
  changes: z.array(importChangeSchema),
});
export type ImportResult = z.infer<typeof importResultSchema>;

// ── Portal karyawan (E1c): `GET /payslips/me`, `GET /payslips/me/{periodId}` ──
export const mySlipSummarySchema = z.object({
  id: z.uuid(),
  period: basePeriodSchema,
  version: z.number().int(),
  publishedAt: z.string().nullable(),
  takeHomePay: money,
});
export type MySlipSummary = z.infer<typeof mySlipSummarySchema>;
export const mySlipSchema = slipSchema.extend({
  period: basePeriodSchema,
  overtimeHours: z.number(),
  alphaDays: z.number().int(),
  versions: z.array(
    z.object({
      version: z.number().int(),
      publishedAt: z.string().nullable(),
      revisionReason: z.string().nullable(),
    }),
  ),
  pdfAvailable: z.boolean(),
});
export type MySlip = z.infer<typeof mySlipSchema>;
