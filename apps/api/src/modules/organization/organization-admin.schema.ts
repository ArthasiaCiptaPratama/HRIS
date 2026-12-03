import { z } from "@hono/zod-openapi";
import {
  employmentCategorySchema,
  masterDataViewSchema,
  orgUnitTypeSchema,
  orgUnitZoneSchema,
  positionLevelSchema,
} from "@hris/shared";

// D-049: DTO halaman admin master data (SA kelola, HR lihat). Hanya jumlah karyawan — tanpa data per orang.

const base = {
  id: z.uuid(),
  name: z.string(),
  archived: z.boolean(),
  /** Karyawan aktif yang memakai item ini (untuk departemen: lewat jabatannya). */
  employeeCount: z.number().int(),
};

export const companyAdminSchema = z
  .object({
    ...base,
    code: z.string(),
    npwpNumber: z.string().nullable(),
    address: z.string().nullable(),
    /** Karyawan aktif + nonaktif; kode PT terkunci bila > 0 (dipakai nomor induk, D-045). */
    totalEmployeeCount: z.number().int(),
  })
  .openapi("CompanyAdmin");

export const departmentAdminSchema = z
  .object({
    ...base,
    unitType: orgUnitTypeSchema,
    parentId: z.uuid().nullable(),
    parentName: z.string().nullable(),
    // D-052: PT pemilik (null = fungsi korporat / lintas grup).
    companyId: z.uuid().nullable(),
    companyCode: z.string().nullable(),
    // ORG-D5: zona tersimpan (null = ikut induk; akar null = Head Office).
    zone: orgUnitZoneSchema.nullable(),
    /** ORG-D5: aktor boleh mengubah zona unit ini (SA; HR ber-izin untuk PT cakupannya). */
    canEditZone: z.boolean(),
    // TM-D47/D52: tingkat atasan approval cuti/izin tersimpan (null = ikut induk) & efektif (akar null = 1).
    approvalLevels: z.number().int().min(1).max(3).nullable(),
    effectiveApprovalLevels: z.number().int().min(1).max(3),
    /** TM-D47: aktor boleh mengubah tingkat atasan unit ini (SA; HR ber-izin untuk PT cakupannya). */
    canEditApprovalLevels: z.boolean(),
    positionCount: z.number().int(),
  })
  .openapi("DepartmentAdmin");

export const positionAdminSchema = z
  .object({
    ...base,
    departmentId: z.uuid(),
    departmentName: z.string(),
    level: positionLevelSchema.nullable(),
  })
  .openapi("PositionAdmin");

export const employmentStatusAdminSchema = z
  .object({ ...base, category: employmentCategorySchema.nullable() })
  .openapi("EmploymentStatusAdmin");

export const gradeAdminSchema = z.object(base).openapi("GradeAdmin");

export const workLocationAdminSchema = z
  .object({
    ...base,
    city: z.string().nullable(),
    address: z.string().nullable(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    radiusM: z.number().int().nullable(),
    isHeadOffice: z.boolean(),
  })
  .openapi("WorkLocationAdmin");

// EMP-D6: Homebase / Point of Hire. employeeCount = karyawan aktif yang homebase-nya sekarang item ini.
export const homebaseAdminSchema = z
  .object({
    ...base,
    city: z.string().nullable(),
    province: z.string().nullable(),
    note: z.string().nullable(),
  })
  .openapi("HomebaseAdmin");

export type CompanyAdmin = z.infer<typeof companyAdminSchema>;
export type DepartmentAdmin = z.infer<typeof departmentAdminSchema>;
export type PositionAdmin = z.infer<typeof positionAdminSchema>;
export type EmploymentStatusAdmin = z.infer<typeof employmentStatusAdminSchema>;
export type GradeAdmin = z.infer<typeof gradeAdminSchema>;
export type WorkLocationAdmin = z.infer<typeof workLocationAdminSchema>;
export type HomebaseAdmin = z.infer<typeof homebaseAdminSchema>;

export const adminListQuerySchema = z.object({
  view: masterDataViewSchema.default("active"),
  q: z.string().trim().min(1).max(100).optional(),
});
export type AdminListQuery = z.infer<typeof adminListQuerySchema>;

export const idParamSchema = z.object({ id: z.uuid() });

export const mutationResultSchema = z.object({ id: z.uuid() }).openapi("MasterDataMutation");

export const mergeResultSchema = z
  .object({
    id: z.uuid(),
    targetId: z.uuid(),
    movedEmployees: z.number().int(),
    movedHistories: z.number().int(),
    movedPositions: z.number().int(),
  })
  .openapi("MasterDataMerge");
export type MergeResult = z.infer<typeof mergeResultSchema>;
