import { z } from "@hono/zod-openapi";
import {
  contractPeriodInputSchema,
  EMPLOYEE_SORT_FIELDS,
  educationLevelSchema,
  employmentCategoryGroupSchema,
  employmentCategorySchema,
  employmentChangeTypeSchema,
  exitReasonSchema,
  fieldChangeSectionSchema,
  fieldChangeSourceSchema,
  genderSchema,
  movementTypeSchema,
  orgUnitTypeSchema,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  pivotDimensionSchema,
  pivotResultSchema,
  pivotStatusSchema,
  positionLevelSchema,
  ptkpStatusSchema,
  roleSchema,
  trainingTypeSchema,
} from "@hris/shared";
import { nullableRef } from "../../core/contract.ts";

// Tanggal murni (PROMPT §4): "YYYY-MM-DD".
const isoDate = z.iso.date();
const ref = z.object({ id: z.uuid(), name: z.string() });
const optionalText = (max: number) => z.string().trim().max(max).optional();

export const idParamSchema = z.object({ id: z.uuid() });

// "work" = data kerja saja (tanpa query/audit data sensitif); "full" = termasuk bagian yang boleh;
// "print" = bahan formulir .xlsx (SA/HR): data pribadi & keluarga bila boleh, rekening tidak dibaca.
export const detailViewSchema = z.enum(["full", "work", "print"]);
export type DetailView = z.infer<typeof detailViewSchema>;
export const detailQuerySchema = z.object({ view: detailViewSchema.default("full") });

// ── Daftar ──────────────────────────────────────────────────────────────────

// Enum bernama (MOB-D9): query inline `category` jadi `Category2` di klien Dart dan enum kembarnya tidak
// dibuat (klien `listEmployees` gagal kompilasi). Dipakai juga `EmployeeListStatus.category`.
const employmentCategoryRefSchema = z
  .enum(employmentCategorySchema.options)
  .openapi("EmploymentCategory");

const SORTS = EMPLOYEE_SORT_FIELDS.flatMap((field) => [`${field}:asc`, `${field}:desc`] as const);

export const listEmployeesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
  q: z.string().trim().min(1).max(100).optional(),
  // Default ditulis sebagai string sebelum transform supaya spec konsisten (`enum` string + `default: "true"`)
  // untuk klien hasil generate (app mobile, MOB-D9); hasil parse tetap boolean. Semua enum query di sini
  // bernama: enum query inline jadi nama polos di klien Dart (`Active` tidak dibuat sama sekali di f5ffc98).
  active: z
    .enum(["true", "false"])
    .openapi("EmployeeActiveFilter")
    .default("true")
    .transform((value) => value === "true"),
  category: employmentCategoryRefSchema.optional(),
  thlStatus: z.enum(["APPROACHING", "REQUIRED"]).openapi("EmployeeThlStatusFilter").optional(),
  pkwtStage: z.enum(["1", "2", "3", "NONE"]).openapi("EmployeePkwtStageFilter").optional(),
  // KTR-D5 (K2): PKWT/masa percobaan yang kontrak aktifnya berakhir ≤ N hari lagi, termasuk yang sudah lewat.
  contractEndsWithin: z.coerce.number().int().min(1).max(366).optional(),
  // D-038: grup kategori (Internal / Magang / Eksternal); digabung AND dengan `category` bila keduanya ada.
  group: z
    .enum(employmentCategoryGroupSchema.options)
    .openapi("EmploymentCategoryGroup")
    .optional(),
  // EMP-D12: opt-in khusus "Semua Karyawan Aktif" — sembunyikan kategori Magang. Default (tanpa param) tidak berubah.
  excludeInternship: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true")
    .openapi("EmployeeExcludeInternshipFilter"),
  // D-040: filter perusahaan (tetap dibatasi cakupan PT aktor).
  companyId: z.uuid().optional(),
  statusId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  positionId: z.uuid().optional(),
  workLocationId: z.uuid().optional(),
  // EMP-D6: homebase (POH) yang berlaku sekarang.
  homebaseId: z.uuid().optional(),
  // D-063: true = hanya karyawan yang NIP-nya belum ada.
  missingNumber: z
    .enum(["true", "false"])
    .openapi("EmployeeMissingNumberFilter")
    .transform((value) => value === "true")
    .optional(),
  managerWithoutAccount: z
    .enum(["true", "false"])
    .openapi("EmployeeManagerWithoutAccountFilter")
    .transform((value) => value === "true")
    .optional(),
  noRosterToday: z
    .enum(["true", "false"])
    .openapi("EmployeeNoRosterTodayFilter")
    .transform((v) => v === "true")
    .optional(),
  withoutManager: z
    .enum(["true", "false"])
    .openapi("EmployeeWithoutManagerFilter")
    .transform((v) => v === "true")
    .optional(),
  missingKtp: z
    .enum(["true", "false"])
    .openapi("EmployeeMissingKtpFilter")
    .transform((v) => v === "true")
    .optional(),
  sort: z
    .enum(SORTS as [string, ...string[]])
    .openapi("EmployeeSort")
    .default("fullName:asc"),
});
export type ListEmployeesQuery = z.infer<typeof listEmployeesQuerySchema>;

// M5d (MOB-D9): sub-objek item daftar diberi nama tetap; objek inline jadi kelas Dart bernomor
// (`Company12`, `Position11`, …) yang nomornya bergeser setiap spec berubah. Bentuk JSON tidak berubah.
const listRefSchema = ref.openapi("EmployeeListRef");
const listStatusSchema = ref
  .extend({ category: nullableRef(employmentCategoryRefSchema) })
  .openapi("EmployeeListStatus");
const listCompanySchema = ref.extend({ code: z.string() }).openapi("EmployeeListCompany");
// Opsi C daftar THL (2026-11-26): hari hadir APPROVED 3 bulan penuh + bulan berjalan (WIB).
const thlAttendanceMonthSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    presentDays: z.number().int(),
    pendingDays: z.number().int(),
    // Bulan berakhir sebelum tanggal masuk → tampil "–" (bukan 0).
    beforeJoin: z.boolean(),
  })
  .openapi("EmployeeThlAttendanceMonth");
const thlAttendanceSchema = z
  .object({
    months: z.array(thlAttendanceMonthSchema),
    currentMonth: thlAttendanceMonthSchema,
    // Bulan penuh berturut-turut ≥ 21 hari, mundur dari bulan penuh terakhir (0–3).
    streak: z.number().int(),
  })
  .openapi("EmployeeThlAttendance");

export const employeeAccountRefSchema = z
  .object({
    employeeId: z.uuid(),
    authUserId: z.uuid().nullable(),
    accountActive: z.boolean(),
    fullName: z.string(),
  })
  .openapi("EmployeeAccountRef");

export const employeeListItemSchema = z
  .object({
    id: z.uuid(),
    // D-063: null = NIP belum ada.
    employeeNumber: z.string().nullable(),
    fullName: z.string(),
    workEmail: z.string().nullable(),
    phoneNumber: z.string().nullable(),
    gender: genderSchema.nullable(),
    joinDate: isoDate,
    endDate: isoDate.nullable(),
    thlPresentDaysLastMonth: z.number().int().nullable(),
    thlStatus: z.enum(["NONE", "APPROACHING", "REQUIRED"]).openapi("EmployeeThlStatus").nullable(),
    thlAttendance: thlAttendanceSchema.nullable(),
    contractStage: z.number().int().nullable(),
    contractEndDate: isoDate.nullable(),
    isActive: z.boolean(),
    exitReason: exitReasonSchema.nullable(),
    employmentStatus: listStatusSchema,
    // D-039: perusahaan dalam grup.
    company: listCompanySchema,
    position: listRefSchema,
    department: nullableRef(listRefSchema),
    workLocation: nullableRef(listRefSchema),
    grade: nullableRef(listRefSchema),
    // EMP-D6: homebase (Point of Hire) yang berlaku sekarang; null = belum diisi.
    homebase: nullableRef(listRefSchema),
    manager: nullableRef(listRefSchema),
    // D-051/D-053: pos jabatan di bagan; atasan diatur manual (bukan otomatis dari pos).
    orgPostId: z.uuid().nullable(),
    managerOverride: z.boolean(),
    // D-037: URL baca bertanda tangan (berlaku singkat) untuk foto profil; null = belum ada foto.
    photoUrl: z.string().nullable(),
  })
  .openapi("EmployeeListItem");
export type EmployeeListItem = z.infer<typeof employeeListItemSchema>;

export const summaryQuerySchema = z.object({ companyId: z.uuid().optional() });
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

export const employeeSummarySchema = z
  .object({
    active: z.object({
      total: z.number().int(),
      byCategory: z.record(employmentCategorySchema, z.number().int()),
      uncategorized: z.number().int(),
      thlStatuses: z
        .object({ APPROACHING: z.number().int(), REQUIRED: z.number().int() })
        .openapi("EmployeeThlStatuses"),
      pkwtStages: z
        .object({
          stage1: z.number().int(),
          stage2: z.number().int(),
          stage3: z.number().int(),
          none: z.number().int(),
        })
        .openapi("EmployeePkwtStages"),
      // KTR-D5 (K2): badge menu "Kontrak akan habis" — akhir ≤ 60 hari lagi (soon) & sudah lewat (overdue).
      contractsEnding: z
        .object({ soon: z.number().int(), overdue: z.number().int() })
        .openapi("EmployeeContractsEnding"),
    }),
    inactive: z.number().int(),
  })
  .openapi("EmployeeSummary");
export type EmployeeSummary = z.infer<typeof employeeSummarySchema>;

// ── Detail ──────────────────────────────────────────────────────────────────
// PROMPT §5: field sensitif DIHILANGKAN dari respons (key tidak ada) bila aktor tidak berhak.

const personalSchema = z.object({
  ktpNumber: z.string().nullable(),
  npwpNumber: z.string().nullable(),
  kkNumber: z.string().nullable(),
  birthPlace: z.string().nullable(),
  birthDate: isoDate.nullable(),
  ktpAddress: z.string().nullable(),
  domicileAddress: z.string().nullable(),
  maritalStatus: z.enum(["SINGLE", "MARRIED", "DIVORCED", "WIDOWED"]).nullable(),
  religion: z
    .enum(["ISLAM", "PROTESTANT", "CATHOLIC", "HINDU", "BUDDHIST", "CONFUCIAN", "OTHER"])
    .nullable(),
  // D-041 (sensitif).
  bpjsEmploymentNumber: z.string().nullable(),
  bpjsHealthNumber: z.string().nullable(),
  ptkpStatus: ptkpStatusSchema.nullable(),
  originCity: z.string().nullable(),
  // D-059 (Formulir Data Karyawan → Import).
  personalEmail: z.string().nullable(),
  nickname: z.string().nullable(),
  nationality: z.string().nullable(),
  ethnicity: z.string().nullable(),
  bloodType: z.string().nullable(),
  drivingLicenseTypes: z.array(z.string()),
  drivingLicenseNumber: z.string().nullable(),
  /** Nomor per jenis SIM, mis. {"A": "…"}. */
  drivingLicenseNumbers: z.record(z.string(), z.string()).nullable(),
  emergencyContactAddress: z.string().nullable(),
  // D-061: rincian alamat (teks isian Form) & kontak darurat ke-2.
  domicileVillage: z.string().nullable(),
  domicileDistrict: z.string().nullable(),
  domicileCity: z.string().nullable(),
  domicileProvince: z.string().nullable(),
  ktpVillage: z.string().nullable(),
  ktpDistrict: z.string().nullable(),
  ktpCity: z.string().nullable(),
  ktpProvince: z.string().nullable(),
  emergencyContact2Name: z.string().nullable(),
  emergencyContact2Relationship: z.string().nullable(),
  emergencyContact2Phone: z.string().nullable(),
  emergencyContact2Address: z.string().nullable(),
});

const familyMemberSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  relationship: z.enum(["SPOUSE", "CHILD", "FATHER", "MOTHER", "SIBLING", "OTHER"]),
  address: z.string().nullable(),
  birthDate: isoDate.nullable(),
  phoneNumber: z.string().nullable(),
  // D-059
  gender: genderSchema.nullable(),
  birthPlace: z.string().nullable(),
  education: z.string().nullable(),
  occupation: z.string().nullable(),
  /** Usia saat didata (Form tidak menanyakan tanggal lahir orang tua/saudara). */
  ageAtEntry: z.number().int().nullable(),
  workAddress: z.string().nullable(),
  /** D-061: keterangan hubungan (saudara: Kakak/Adik). */
  relationDetail: z.string().nullable(),
  /** D-064: sudah meninggal. */
  isDeceased: z.boolean(),
});

const bankAccountSchema = z.object({
  bankName: z.string(),
  accountNumber: z.string(),
  accountHolder: z.string().nullable(),
});

const historySchema = z.object({
  id: z.uuid(),
  changeType: employmentChangeTypeSchema,
  effectiveDate: isoDate,
  fromStatus: ref.nullable(),
  toStatus: ref.nullable(),
  fromPosition: ref.nullable(),
  toPosition: ref.nullable(),
  fromCompany: ref.nullable(),
  toCompany: ref.nullable(),
  exitReason: exitReasonSchema.nullable(),
  note: z.string().nullable(),
  // D-054 (Arsip 1a): asal riwayat & keterangan perpindahan.
  source: z.enum(["SYSTEM", "MANUAL"]),
  movementType: movementTypeSchema.nullable(),
  decreeNumber: z.string().nullable(),
  toPositionName: z.string().nullable(),
  toDepartmentName: z.string().nullable(),
  // Pelaku perubahan (null = data awal/seed atau akun sudah tidak ada). name = nama pegawai
  // milik akun itu, atau email akun bila akun tidak terhubung ke data pegawai (mis. Super Admin).
  changedBy: z
    .object({
      name: z.string(),
      role: roleSchema,
      workLocation: z.string().nullable(),
    })
    .nullable(),
  createdAt: z.iso.datetime(),
});

// EMP-D6: satu baris riwayat homebase (data kerja). changedBy sama dengan riwayat kepegawaian.
export const employeeHomebaseEntrySchema = z
  .object({
    id: z.uuid(),
    homebase: z
      .object({
        id: z.uuid(),
        name: z.string(),
        city: z.string().nullable(),
        province: z.string().nullable(),
      })
      .openapi("EmployeeHomebaseRef"),
    effectiveFrom: isoDate,
    decreeNumber: z.string().nullable(),
    note: z.string().nullable(),
    changedBy: historySchema.shape.changedBy,
    createdAt: z.iso.datetime(),
  })
  .openapi("EmployeeHomebaseEntry");
export type EmployeeHomebaseEntry = z.infer<typeof employeeHomebaseEntrySchema>;

export const homebaseEntryParamSchema = z.object({ id: z.uuid(), entryId: z.uuid() });

export const employeeDetailSchema = employeeListItemSchema
  .extend({
    managerHasActiveAccount: z.boolean().nullable(),
    // ORG-D8: kode level asli dari file HR (penanda; level karyawan = level jabatan).
    hrLevelCode: z.string().nullable(),
    emergencyPhone: z.string().nullable(),
    // D-041: kontak darurat.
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
    personal: personalSchema.nullable().optional(),
    familyMembers: z.array(familyMemberSchema).optional(),
    bankAccount: bankAccountSchema.nullable().optional(),
    educations: z.array(
      z.object({
        id: z.uuid(),
        schoolName: z.string(),
        major: z.string().nullable(),
        graduationYear: z.number().int().nullable(),
        level: educationLevelSchema.nullable(),
        entryYear: z.number().int().nullable(),
      }),
    ),
    trainings: z.array(
      z.object({
        id: z.uuid(),
        trainingField: z.string(),
        organizer: z.string().nullable(),
        duration: z.string().nullable(),
        trainingYear: z.number().int().nullable(),
        // D-054 (Arsip 1a)
        type: trainingTypeSchema.nullable(),
        startDate: isoDate.nullable(),
        endDate: isoDate.nullable(),
        hours: z.number().int().nullable(),
        /** Rupiah; hanya ada untuk SA/HR. */
        cost: z.number().nullable().optional(),
        certificateNumber: z.string().nullable(),
      }),
    ),
    workExperiences: z.array(
      z.object({
        id: z.uuid(),
        companyName: z.string(),
        position: z.string(),
        startYear: z.number().int(),
        endYear: z.number().int().nullable(),
        description: z.string().nullable(),
      }),
    ),
    histories: z.array(historySchema),
    // EMP-D6: riwayat homebase terbaru dulu (maks. 20; lengkapnya GET /employees/{id}/homebases).
    homebases: z.array(employeeHomebaseEntrySchema),
  })
  .openapi("EmployeeDetail");
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

// ── Foto profil (D-037) ─────────────────────────────────────────────────────

export const photoUploadUrlBodySchema = z
  .object({ contentType: z.enum(["image/jpeg", "image/png", "image/webp"]) })
  .openapi("EmployeePhotoUploadUrlInput");
export type PhotoUploadUrlInput = z.infer<typeof photoUploadUrlBodySchema>;

export const photoUploadUrlSchema = z
  .object({
    bucket: z.string(),
    path: z.string(),
    token: z.string(),
    signedUrl: z.string(),
    maxBytes: z.number().int(),
  })
  .openapi("EmployeePhotoUploadUrl");
export type PhotoUploadUrl = z.infer<typeof photoUploadUrlSchema>;

// Path dibuat server (employees/<id>/<uuid>.<ext>); klien hanya mengembalikannya setelah unggah.
export const photoConfirmBodySchema = z
  .object({
    path: z
      .string()
      .regex(/^(?:[a-z0-9][a-z0-9-]*\/)*employees\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/),
  })
  .openapi("EmployeePhotoConfirmInput");
export type PhotoConfirmInput = z.infer<typeof photoConfirmBodySchema>;

export const photoResultSchema = z
  .object({ photoUrl: z.string().nullable() })
  .openapi("EmployeePhoto");
export type PhotoResult = z.infer<typeof photoResultSchema>;

// ── Tulis ───────────────────────────────────────────────────────────────────

const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{6,30}$/, "Nomor telepon tidak valid.");
const nullableUuid = z.uuid().nullable().optional();

export const createEmployeeBodySchema = z
  .object({
    // D-063: NIP boleh kosong (string kosong = null); sekali terisi tidak bisa dikosongkan lagi.
    employeeNumber: z
      .string()
      .trim()
      .max(30)
      .regex(/^[A-Za-z0-9./-]*$/, "Hanya huruf, angka, titik, garis miring, dan tanda hubung.")
      .transform((value) => (value === "" ? null : value))
      .nullable()
      .optional(),
    fullName: z.string().trim().min(2).max(150),
    workEmail: z.email().max(254).nullable().optional(),
    phoneNumber: phone.nullable().optional(),
    emergencyPhone: phone.nullable().optional(),
    emergencyContactName: z.string().trim().max(150).nullable().optional(),
    emergencyContactRelationship: z.string().trim().max(50).nullable().optional(),
    gender: genderSchema.nullable().optional(),
    joinDate: isoDate,
    // D-039: wajib; harus perusahaan dalam cakupan aktor (D-040).
    companyId: z.uuid(),
    employmentStatusId: z.uuid(),
    positionId: z.uuid(),
    workLocationId: nullableUuid,
    gradeId: nullableUuid,
    managerId: nullableUuid,
    // EMP-D6: homebase (POH) awal, berlaku mulai tanggal masuk (tanggal masuk di masa depan → hari ini).
    // Perubahan berikutnya lewat /employees/{id}/homebases (tidak lewat PATCH /employees/{id}).
    homebaseId: nullableUuid,
    // D-051: pos jabatan (opsional); jabatan harus sama dengan jabatan pos.
    orgPostId: nullableUuid,
    // D-053: true = atasan diisi manual (managerId); false = otomatis dari pos. Tanpa nilai: managerId
    // yang dikirim berarti manual.
    managerOverride: z.boolean().optional(),
    /**
     * EMP-D2: data profil lengkap (urutan Google Form) — `{ personal?, family[], educations[],
     * certifications[], bank? }`, divalidasi `employeeProfileInputSchema` (@hris/shared) di service.
     */
    profile: z.record(z.string(), z.unknown()).optional().openapi({
      description:
        "Data profil opsional (EMP-D2): personal, family, educations, certifications, bank",
    }),
  })
  .openapi("CreateEmployee");
export type CreateEmployeeInput = z.infer<typeof createEmployeeBodySchema>;

// Status kepegawaian diubah lewat /status-change supaya selalu tercatat di riwayat.
// `profile` hanya untuk tambah (EMP-D2); ubah data sensitif lewat PATCH /employees/{id}/profile (EMP-D4).
export const updateEmployeeBodySchema = createEmployeeBodySchema
  .omit({ employmentStatusId: true, profile: true, homebaseId: true })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Tidak ada perubahan yang dikirim.")
  .openapi("UpdateEmployee");
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeBodySchema>;

export const changeStatusBodySchema = z
  .object({
    employmentStatusId: z.uuid(),
    effectiveDate: isoDate,
    note: optionalText(500),
    contract: contractPeriodInputSchema.optional(),
  })
  .openapi("ChangeEmploymentStatus");
export type ChangeStatusInput = z.infer<typeof changeStatusBodySchema>;

export const deactivateBodySchema = z
  .object({ effectiveDate: isoDate, exitReason: exitReasonSchema, note: optionalText(500) })
  .openapi("DeactivateEmployee");
export type DeactivateInput = z.infer<typeof deactivateBodySchema>;

export const reactivateBodySchema = z
  .object({
    effectiveDate: isoDate,
    employmentStatusId: z.uuid().optional(),
    note: optionalText(500),
  })
  .openapi("ReactivateEmployee");
export type ReactivateInput = z.infer<typeof reactivateBodySchema>;

// ── Struktur organisasi & pilihan atasan ────────────────────────────────────

export const orgStructureSchema = z
  .object({
    departments: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        parentId: z.uuid().nullable(),
        // D-050: jenis unit organisasi.
        unitType: orgUnitTypeSchema,
        positions: z.array(
          z.object({
            id: z.uuid(),
            name: z.string(),
            level: positionLevelSchema.nullable(),
            employees: z.array(
              z.object({
                id: z.uuid(),
                fullName: z.string(),
                employeeNumber: z.string().nullable(),
                managerId: z.uuid().nullable(),
              }),
            ),
          }),
        ),
      }),
    ),
    totalEmployees: z.number().int(),
  })
  .openapi("OrgStructure");
export type OrgStructure = z.infer<typeof orgStructureSchema>;

export const managerOptionSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    employeeNumber: z.string().nullable(),
    position: z.string(),
    hasActiveAccount: z.boolean(),
  })
  .openapi("ManagerOption");
export type ManagerOption = z.infer<typeof managerOptionSchema>;

// ── Dashboard (D-035 lanjutan, 2026-09-30): agregat kepegawaian untuk SA/HR ──────
const countRow = z.object({ id: z.string().nullable(), name: z.string(), count: z.number().int() });
export const DASHBOARD_EDUCATION_LEVELS = ["SD", "SMP", "SMA", "Kuliah", "Tanpa Data"] as const;

export const dashboardSchema = z
  .object({
    overview: z.object({
      total: z.number().int(),
      active: z.number().int(),
      inactive: z.number().int(),
      /** EMP-D12: magang aktif (tidak dihitung di `active`); total = active + internship + inactive. */
      internship: z.number().int(),
      /** Rata-rata masa kerja karyawan aktif (tahun, 1 desimal); null bila belum ada karyawan aktif. */
      avgTenureYears: z.number().nullable(),
    }),
    incomplete: z.object({
      noRosterToday: z.number().int(),
      withoutManager: z.number().int(),
      managerWithoutAccount: z.number().int(),
      /** Null bila aktor tanpa grant data pribadi (D-065). */
      missingKtp: z.number().int().nullable(),
    }),
    /** Semua agregat di bawah hanya karyawan AKTIF. */
    byCategory: z.array(countRow.extend({ category: employmentCategorySchema.nullable() })),
    byLocation: z.array(countRow.extend({ city: z.string().nullable() })),
    byDepartment: z.array(countRow),
    byPosition: z.array(countRow),
    byJoinYear: z.array(z.object({ year: z.number().int(), count: z.number().int() })),
    byEducationPivot: z.array(
      z.object({
        category: z.string(),
        label: z.string(),
        levels: z.array(
          z.object({ level: z.enum(DASHBOARD_EDUCATION_LEVELS), count: z.number().int() }),
        ),
        total: z.number().int(),
      }),
    ),
  })
  .openapi("EmployeeDashboard");
export type EmployeeDashboard = z.infer<typeof dashboardSchema>;

// D-065: pivot agregat untuk widget Dashboard. `filter` boleh berulang: `?filter=category:PKWT&filter=…`.
export const dashboardPivotQuerySchema = z.object({
  rows: pivotDimensionSchema,
  cols: pivotDimensionSchema.optional(),
  status: pivotStatusSchema.default("active"),
  filter: z
    .union([z.string(), z.array(z.string()).max(100)])
    .optional()
    .openapi({ description: "dimensi:nilai, boleh berulang (mis. category:PERMANENT)" }),
});
// Dibungkus `z` milik @hono/zod-openapi: skema dari @hris/shared yang terbentuk sebelum ekstensi OpenAPI
// dimuat (urutan import) tidak punya method `.openapi()` di zod v4.
export const dashboardPivotSchema = z.object(pivotResultSchema.shape).openapi("DashboardPivot");

export const fieldChangesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
  section: fieldChangeSectionSchema.optional(),
});
export type FieldChangesQuery = z.infer<typeof fieldChangesQuerySchema>;
export const fieldChangeSchema = z.object({
  id: z.uuid(),
  groupId: z.uuid(),
  occurredAt: z.iso.datetime(),
  source: fieldChangeSourceSchema,
  section: fieldChangeSectionSchema,
  field: z.string(),
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
  valueHidden: z.boolean(),
  refId: z.uuid().nullable(),
  changedBy: historySchema.shape.changedBy,
});

export const employeeStatusChangeResultSchema = employeeListItemSchema
  .extend({ warnings: z.array(z.string()) })
  .openapi("EmployeeStatusChangeResult");
