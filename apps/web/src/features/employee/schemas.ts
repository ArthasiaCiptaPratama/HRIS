import {
  educationLevelSchema,
  employmentCategorySchema,
  employmentChangeTypeSchema,
  exitReasonSchema,
  fieldChangeSectionSchema,
  fieldChangeSourceSchema,
  genderSchema,
  movementTypeSchema,
  orgUnitTypeSchema,
  orgUnitZoneSchema,
  paginationMetaSchema,
  positionLevelSchema,
  ptkpStatusSchema,
  roleSchema,
  trainingTypeSchema,
} from "@hris/shared";
import { z } from "zod";

// Subset respons API modul employee & organization
// (sumber kebenaran: apps/api/src/modules/{employee,organization}/*.schema.ts).

const ref = z.object({ id: z.string(), name: z.string() });

const thlAttendanceMonthSchema = z.object({
  month: z.string(),
  presentDays: z.number(),
  pendingDays: z.number(),
  beforeJoin: z.boolean(),
});
const thlAttendanceSchema = z.object({
  months: z.array(thlAttendanceMonthSchema),
  currentMonth: thlAttendanceMonthSchema,
  streak: z.number(),
});
export type ThlAttendance = z.infer<typeof thlAttendanceSchema>;

export const employeeListItemSchema = z.object({
  id: z.string(),
  employeeNumber: z.string().nullable(),
  fullName: z.string(),
  workEmail: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  gender: genderSchema.nullable(),
  joinDate: z.string(),
  endDate: z.string().nullable(),
  thlStatus: z.enum(["NONE", "APPROACHING", "REQUIRED"]).nullable().optional(),
  thlPresentDaysLastMonth: z.number().nullable().optional(),
  /** Opsi C daftar THL (2026-11-26): 3 bulan penuh + bulan berjalan, streak bulan ≥ 21. */
  thlAttendance: thlAttendanceSchema.nullable().optional(),
  contractStage: z.number().int().nullable().default(null),
  contractEndDate: z.iso.date().nullable().default(null),
  isActive: z.boolean(),
  exitReason: exitReasonSchema.nullable(),
  employmentStatus: ref.extend({ category: employmentCategorySchema.nullable() }),
  /** D-039: perusahaan dalam grup. */
  company: ref.extend({ code: z.string() }),
  position: ref,
  department: ref.nullable(),
  workLocation: ref.nullable(),
  grade: ref.nullable(),
  /** EMP-D6: homebase (POH) yang berlaku sekarang; opsional agar respons lama tetap terbaca. */
  homebase: ref.nullable().optional(),
  manager: ref.nullable(),
  // D-051/D-053: pos jabatan & atasan manual (data lama tanpa field ini tetap terbaca).
  orgPostId: z.string().nullable().optional(),
  managerOverride: z.boolean().optional(),
  /** D-037: URL baca bertanda tangan (berlaku ±10 menit); null = belum ada foto. */
  photoUrl: z.string().nullable(),
});
export type EmployeeListItem = z.infer<typeof employeeListItemSchema>;

export const employeePageSchema = z.object({
  data: z.array(employeeListItemSchema),
  meta: paginationMetaSchema,
});
export type EmployeePage = z.infer<typeof employeePageSchema>;

export const one = <T extends z.ZodType>(item: T) => z.object({ data: item });

export const summarySchema = z.object({
  active: z.object({
    total: z.number(),
    byCategory: z.record(employmentCategorySchema, z.number()),
    uncategorized: z.number(),
    thlStatuses: z
      .object({ APPROACHING: z.number(), REQUIRED: z.number() })
      .default({ APPROACHING: 0, REQUIRED: 0 }),
    pkwtStages: z
      .object({
        stage1: z.number(),
        stage2: z.number(),
        stage3: z.number(),
        none: z.number(),
      })
      .default({ stage1: 0, stage2: 0, stage3: 0, none: 0 }),
    // KTR-D5 (K2): badge menu "Kontrak akan habis".
    contractsEnding: z
      .object({ soon: z.number(), overdue: z.number() })
      .default({ soon: 0, overdue: 0 }),
  }),
  inactive: z.number(),
});
export type EmployeeSummary = z.infer<typeof summarySchema>;

// Dashboard SA/HR (GET /dashboard): agregat karyawan — jumlah saja, tanpa data per orang.
const countRow = z.object({ id: z.string().nullable(), name: z.string(), count: z.number() });
export const DASHBOARD_EDUCATION_LEVELS = ["SD", "SMP", "SMA", "Kuliah", "Tanpa Data"] as const;
export const dashboardSchema = z.object({
  // EMP-D11 (audit PM T9): kartu "Data belum lengkap". Opsional: web tetap jalan bila API lebih lama.
  incomplete: z
    .object({
      noRosterToday: z.number(),
      withoutManager: z.number(),
      managerWithoutAccount: z.number(),
      missingKtp: z.number().nullable(),
    })
    .optional(),
  overview: z.object({
    total: z.number(),
    active: z.number(),
    inactive: z.number(),
    /** EMP-D12: magang aktif, tidak termasuk `active` (opsional agar respons lama tetap terbaca). */
    internship: z.number().optional(),
    avgTenureYears: z.number().nullable(),
  }),
  byCategory: z.array(countRow.extend({ category: employmentCategorySchema.nullable() })),
  byLocation: z.array(countRow.extend({ city: z.string().nullable() })),
  byDepartment: z.array(countRow),
  byPosition: z.array(countRow),
  byJoinYear: z.array(z.object({ year: z.number(), count: z.number() })),
  byEducationPivot: z.array(
    z.object({
      category: z.string(),
      label: z.string(),
      levels: z.array(z.object({ level: z.enum(DASHBOARD_EDUCATION_LEVELS), count: z.number() })),
      total: z.number(),
    }),
  ),
});
export type EmployeeDashboard = z.infer<typeof dashboardSchema>;

const changedBySchema = z
  .object({ name: z.string(), role: roleSchema, workLocation: z.string().nullable() })
  .nullable();

/** EMP-D6: satu baris riwayat homebase (GET /employees/{id}/homebases). */
export const employeeHomebaseEntrySchema = z.object({
  id: z.string(),
  homebase: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string().nullable(),
    province: z.string().nullable(),
  }),
  effectiveFrom: z.string(),
  decreeNumber: z.string().nullable(),
  note: z.string().nullable(),
  changedBy: changedBySchema,
  createdAt: z.string(),
});
export type EmployeeHomebaseEntry = z.infer<typeof employeeHomebaseEntrySchema>;

export const employeeDetailSchema = employeeListItemSchema.extend({
  managerHasActiveAccount: z.boolean().nullable().default(null),
  /** ORG-D8: kode level asli dari file HR; opsional agar respons lama tetap terbaca. */
  hrLevelCode: z.string().nullable().optional(),
  emergencyPhone: z.string().nullable(),
  emergencyContactName: z.string().nullable(),
  emergencyContactRelationship: z.string().nullable(),
  account: z.object({ role: roleSchema, isActive: z.boolean() }).nullable(),
  access: z.object({
    manage: z.boolean(),
    deactivate: z.boolean(),
    personal: z.boolean(),
    bank: z.boolean(),
    print: z.boolean(),
    photo: z.boolean(),
  }),
  personal: z
    .object({
      ktpNumber: z.string().nullable(),
      npwpNumber: z.string().nullable(),
      kkNumber: z.string().nullable(),
      birthPlace: z.string().nullable(),
      birthDate: z.string().nullable(),
      ktpAddress: z.string().nullable(),
      domicileAddress: z.string().nullable(),
      maritalStatus: z.string().nullable(),
      religion: z.string().nullable(),
      // D-041 (sensitif).
      bpjsEmploymentNumber: z.string().nullable(),
      bpjsHealthNumber: z.string().nullable(),
      ptkpStatus: ptkpStatusSchema.nullable(),
      originCity: z.string().nullable(),
      // D-059 (Formulir Data Karyawan → Import); opsional agar respons lama tetap terbaca.
      personalEmail: z.string().nullable().optional(),
      nickname: z.string().nullable().optional(),
      nationality: z.string().nullable().optional(),
      ethnicity: z.string().nullable().optional(),
      bloodType: z.string().nullable().optional(),
      drivingLicenseTypes: z.array(z.string()).optional(),
      drivingLicenseNumber: z.string().nullable().optional(),
      drivingLicenseNumbers: z.record(z.string(), z.string()).nullable().optional(),
      emergencyContactAddress: z.string().nullable().optional(),
      // D-061
      domicileVillage: z.string().nullable().optional(),
      domicileDistrict: z.string().nullable().optional(),
      domicileCity: z.string().nullable().optional(),
      domicileProvince: z.string().nullable().optional(),
      ktpVillage: z.string().nullable().optional(),
      ktpDistrict: z.string().nullable().optional(),
      ktpCity: z.string().nullable().optional(),
      ktpProvince: z.string().nullable().optional(),
      emergencyContact2Name: z.string().nullable().optional(),
      emergencyContact2Relationship: z.string().nullable().optional(),
      emergencyContact2Phone: z.string().nullable().optional(),
      emergencyContact2Address: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  familyMembers: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        relationship: z.string(),
        address: z.string().nullable(),
        birthDate: z.string().nullable(),
        phoneNumber: z.string().nullable(),
        // D-059
        gender: z.string().nullable().optional(),
        birthPlace: z.string().nullable().optional(),
        education: z.string().nullable().optional(),
        occupation: z.string().nullable().optional(),
        ageAtEntry: z.number().nullable().optional(),
        workAddress: z.string().nullable().optional(),
        // D-061: keterangan hubungan (saudara: Kakak/Adik).
        relationDetail: z.string().nullable().optional(),
        isDeceased: z.boolean().optional(),
      }),
    )
    .optional(),
  bankAccount: z
    .object({
      bankName: z.string(),
      accountNumber: z.string(),
      accountHolder: z.string().nullable(),
    })
    .nullable()
    .optional(),
  educations: z.array(
    z.object({
      id: z.string(),
      schoolName: z.string(),
      major: z.string().nullable(),
      graduationYear: z.number().nullable(),
      level: educationLevelSchema.nullable(),
      entryYear: z.number().nullable().optional(),
    }),
  ),
  trainings: z.array(
    z.object({
      id: z.string(),
      trainingField: z.string(),
      organizer: z.string().nullable(),
      duration: z.string().nullable(),
      trainingYear: z.number().nullable(),
      // D-054 (Arsip 1a); opsional agar respons lama tetap terbaca.
      type: trainingTypeSchema.nullable().optional(),
      startDate: z.string().nullable().optional(),
      endDate: z.string().nullable().optional(),
      hours: z.number().nullable().optional(),
      /** Hanya ada untuk SA/HR. */
      cost: z.number().nullable().optional(),
      certificateNumber: z.string().nullable().optional(),
    }),
  ),
  workExperiences: z
    .array(
      z.object({
        id: z.string(),
        companyName: z.string(),
        position: z.string(),
        startYear: z.number(),
        endYear: z.number().nullable(),
        description: z.string().nullable(),
      }),
    )
    .optional(),
  histories: z.array(
    z.object({
      id: z.string(),
      changeType: employmentChangeTypeSchema,
      contractStage: z.string().nullable().optional(),
      contractStartDate: z.iso.date().nullable().optional(),
      contractEndDate: z.iso.date().nullable().optional(),
      effectiveDate: z.string(),
      fromStatus: ref.nullable(),
      toStatus: ref.nullable(),
      fromPosition: ref.nullable(),
      toPosition: ref.nullable(),
      fromCompany: ref.nullable(),
      toCompany: ref.nullable(),
      exitReason: exitReasonSchema.nullable(),
      note: z.string().nullable(),
      // D-054 (Arsip 1a)
      source: z.enum(["SYSTEM", "MANUAL"]).optional(),
      movementType: movementTypeSchema.nullable().optional(),
      decreeNumber: z.string().nullable().optional(),
      toPositionName: z.string().nullable().optional(),
      toDepartmentName: z.string().nullable().optional(),
      changedBy: changedBySchema,
      createdAt: z.string(),
    }),
  ),
  /** EMP-D6: riwayat homebase terbaru dulu (maks. 20). */
  homebases: z.array(employeeHomebaseEntrySchema).optional(),
});
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

export const masterDataSchema = z.object({
  /** D-040: hanya perusahaan dalam cakupan pengguna. */
  companies: z.array(ref.extend({ code: z.string() })),
  // D-050: departments = semua unit organisasi (dengan jenis); jabatan ber-level opsional.
  departments: z.array(
    ref.extend({
      parentId: z.string().nullable(),
      unitType: orgUnitTypeSchema,
      // D-052: PT pemilik (null = unit grup); dipakai pencocokan unit per PT di Import (D-064).
      companyId: z.string().nullable().optional(),
      // ORG-D5: zona tersimpan (null = ikut induk).
      zone: orgUnitZoneSchema.nullable().optional(),
    }),
  ),
  positions: z.array(
    ref.extend({ departmentId: z.string(), level: positionLevelSchema.nullable() }),
  ),
  employmentStatuses: z.array(ref.extend({ category: employmentCategorySchema.nullable() })),
  grades: z.array(ref),
  workLocations: z.array(ref.extend({ city: z.string().nullable() })),
  /** EMP-D6: homebase (POH) aktif; opsional agar respons lama tetap terbaca. */
  homebases: z
    .array(ref.extend({ city: z.string().nullable(), province: z.string().nullable() }))
    .optional(),
});
export type MasterData = z.infer<typeof masterDataSchema>;

export const orgStructureSchema = z.object({
  departments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      parentId: z.string().nullable(),
      unitType: orgUnitTypeSchema,
      positions: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          level: positionLevelSchema.nullable(),
          employees: z.array(
            z.object({
              id: z.string(),
              fullName: z.string(),
              employeeNumber: z.string().nullable(),
              managerId: z.string().nullable(),
            }),
          ),
        }),
      ),
    }),
  ),
  totalEmployees: z.number(),
});
export type OrgStructure = z.infer<typeof orgStructureSchema>;

export const managerOptionSchema = z.object({
  hasActiveAccount: z.boolean(),
  id: z.string(),
  fullName: z.string(),
  employeeNumber: z.string().nullable(),
  position: z.string(),
});
export type ManagerOption = z.infer<typeof managerOptionSchema>;

// ── Form ────────────────────────────────────────────────────────────────────
// Pesan bahasa Indonesia; aturan sama dengan createEmployeeBodySchema di API.

const optionalPhone = z
  .string()
  .trim()
  .refine((v) => v === "" || /^\+?[0-9 ()-]{6,30}$/.test(v), "Nomor telepon tidak valid.");

export const employeeFormSchema = z.object({
  employeeNumber: z
    .string()
    .trim()
    .max(30, "Maksimal 30 karakter.")
    // D-063: boleh kosong (NIP belum diketahui).
    .regex(/^[A-Za-z0-9./-]*$/, "Hanya huruf, angka, titik, garis miring, dan tanda hubung."),
  fullName: z.string().trim().min(2, "Nama minimal 2 karakter.").max(150),
  workEmail: z
    .string()
    .trim()
    .refine((v) => v === "" || z.email().safeParse(v).success, "Email tidak valid."),
  phoneNumber: optionalPhone,
  emergencyPhone: optionalPhone,
  emergencyContactName: z.string().trim().max(150),
  emergencyContactRelationship: z.string().trim().max(50),
  gender: z.enum(["", "MALE", "FEMALE"]),
  joinDate: z.iso.date("Tanggal masuk wajib diisi."),
  companyId: z.string().min(1, "Pilih perusahaan."),
  employmentStatusId: z.string().min(1, "Pilih status kepegawaian."),
  departmentId: z.string().min(1, "Pilih unit organisasi."),
  positionId: z.string().min(1, "Pilih jabatan."),
  workLocationId: z.string(),
  /**
   * EMP-D6: tambah = homebase awal (berlaku mulai tanggal masuk, ikut POST /employees). Ubah data = homebase
   * baru bila diganti → POST /employees/{id}/homebases dengan berlaku mulai + no. SK di bawah.
   */
  homebaseId: z.string(),
  homebaseEffectiveFrom: z.string(),
  homebaseDecreeNumber: z.string(),
  managerId: z.string(),
  // D-051/D-053: pos jabatan (opsional) & atasan diatur manual.
  orgPostId: z.string(),
  managerManual: z.boolean(),
});
export type EmployeeForm = z.infer<typeof employeeFormSchema>;

// ── D-051: bagan organisasi (kanvas) ────────────────────────────────────────
const chartCompany = z.object({ id: z.string(), code: z.string(), name: z.string() });

export const orgChartSchema = z.object({
  company: chartCompany,
  companies: z.array(chartCompany),
  units: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      unitType: orgUnitTypeSchema,
      parentId: z.string().nullable(),
      corporate: z.boolean(),
      /** ORG-D5: zona tersimpan; null = ikut induk (akar null = Head Office). */
      zone: orgUnitZoneSchema.nullable(),
    }),
  ),
  posts: z.array(
    z.object({
      id: z.string(),
      /** ORG-D2: jabatan pos (mode edit: ganti jabatan, cek pemegang). */
      positionId: z.string(),
      positionName: z.string(),
      level: positionLevelSchema.nullable(),
      departmentId: z.string(),
      corporate: z.boolean(),
      reportsToId: z.string().nullable(),
      functionalReportsToId: z.string().nullable(),
      headcount: z.number(),
      sortOrder: z.number(),
      holders: z.array(
        z.object({ id: z.string(), fullName: z.string(), photoUrl: z.string().nullable() }),
      ),
    }),
  ),
  unplacedCount: z.number(),
  canOpenDetail: z.boolean(),
  canManage: z.boolean(),
  /** ORG-D2: mode edit (SA, atau HR ber-izin org.structure.manage di PT ini) + revisi untuk 409. */
  canEdit: z.boolean().default(false),
  canEditCorporate: z.boolean().default(false),
  revision: z.number().default(0),
});
export type OrgChart = z.infer<typeof orgChartSchema>;
export type OrgChartPost = OrgChart["posts"][number];

export const orgPersonCardSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  photoUrl: z.string().nullable(),
  position: z.string(),
  department: z.string().nullable(),
  company: z.object({ code: z.string(), name: z.string() }),
  workLocation: z.string().nullable(),
  workEmail: z.string().nullable(),
});
export type OrgPersonCard = z.infer<typeof orgPersonCardSchema>;

export const fieldChangeSchema = z.object({
  id: z.string(),
  groupId: z.string(),
  occurredAt: z.string(),
  source: fieldChangeSourceSchema,
  section: fieldChangeSectionSchema,
  field: z.string(),
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
  valueHidden: z.boolean(),
  refId: z.string().nullable(),
  changedBy: employeeDetailSchema.shape.histories.element.shape.changedBy,
});
export type EmployeeFieldChange = z.infer<typeof fieldChangeSchema>;
export const fieldChangesPageSchema = z.object({
  data: z.array(fieldChangeSchema),
  meta: paginationMetaSchema,
});
