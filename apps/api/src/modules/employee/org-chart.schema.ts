import { z } from "@hono/zod-openapi";
import { orgUnitTypeSchema, orgUnitZoneSchema, positionLevelSchema } from "@hris/shared";

// D-051: bagan organisasi berbasis pos jabatan. Isi = kolom direktori (PLAN §4.3: nama, jabatan,
// unit, email kantor) — tanpa data pribadi, sehingga boleh untuk semua role di PT-nya.

const companyRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const orgChartQuerySchema = z.object({ companyId: z.uuid().optional() });

export const orgChartSchema = z
  .object({
    revision: z.number().int(),
    canEdit: z.boolean(),
    canEditCorporate: z.boolean(),
    company: companyRef,
    /** PT yang boleh dipilih aktor (pemilih PT). */
    companies: z.array(companyRef),
    units: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        unitType: orgUnitTypeSchema,
        parentId: z.uuid().nullable(),
        /** true = fungsi korporat grup (unit tanpa PT, D-052). */
        corporate: z.boolean(),
        /** ORG-D5: zona tersimpan; null = ikut induk (akar null = Head Office). */
        zone: orgUnitZoneSchema.nullable(),
      }),
    ),
    posts: z.array(
      z.object({
        id: z.uuid(),
        positionName: z.string(),
        positionId: z.uuid(),
        level: positionLevelSchema.nullable(),
        departmentId: z.uuid(),
        corporate: z.boolean(),
        reportsToId: z.uuid().nullable(),
        functionalReportsToId: z.uuid().nullable(),
        headcount: z.number().int(),
        sortOrder: z.number().int(),
        /** Semua pemegang (sama dengan /org-posts), termasuk yang tidak tampil di `holders` bagi aktor. */
        holderCount: z.number().int().min(0),
        holders: z.array(
          z.object({ id: z.uuid(), fullName: z.string(), photoUrl: z.string().nullable() }),
        ),
      }),
    ),
    /** Karyawan aktif PT ini yang belum ditempatkan di pos mana pun. */
    unplacedCount: z.number().int(),
    /** SA/HR: klik kotak membuka detail karyawan; role lain: kartu profil kerja. */
    canOpenDetail: z.boolean(),
    /** SA: tautan ke Master Data › Pos jabatan. */
    canManage: z.boolean(),
  })
  .openapi("OrgChart");
export type OrgChart = z.infer<typeof orgChartSchema>;

export const approvalLineQuerySchema = z.object({ companyId: z.uuid(), postId: z.uuid() });

export const approvalLineSchema = z
  .object({
    company: z.object({ id: z.uuid() }),
    revision: z.number().int(),
    postId: z.uuid(),
    /** Pos di atas `postId`, dari atasan terdekat sampai puncak; pos kosong tetap ada. */
    line: z.array(
      z.object({
        postId: z.uuid(),
        positionId: z.uuid(),
        positionName: z.string(),
        level: positionLevelSchema.nullable(),
        departmentId: z.uuid(),
        departmentName: z.string(),
        corporate: z.boolean(),
        holders: z.array(
          z.object({
            employeeId: z.uuid(),
            fullName: z.string(),
            authUserId: z.uuid().nullable(),
            accountActive: z.boolean(),
          }),
        ),
        /** Pemegang yang tidak boleh dilihat aktor: pos ini terisi, bukan kosong. */
        hiddenHolderCount: z.number().int().min(0),
      }),
    ),
  })
  .openapi("OrgApprovalLine");
export type ApprovalLine = z.infer<typeof approvalLineSchema>;

export const orgPersonCardSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    photoUrl: z.string().nullable(),
    position: z.string(),
    department: z.string().nullable(),
    company: z.object({ code: z.string(), name: z.string() }),
    workLocation: z.string().nullable(),
    workEmail: z.string().nullable(),
  })
  .openapi("OrgPersonCard");
export type OrgPersonCard = z.infer<typeof orgPersonCardSchema>;
