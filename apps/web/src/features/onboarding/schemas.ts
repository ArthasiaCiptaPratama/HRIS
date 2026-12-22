import {
  employmentCategoryGroupSchema,
  identityCheckStateSchema,
  ONBOARDING_DECISIONS,
  ONBOARDING_LINK_STATES,
  onboardingInvitationStatusSchema,
  onboardingStatusSchema,
  ptkpStatusSchema,
  REVIEW_SECTIONS,
} from "@hris/shared";
import { z } from "zod";

// D-045 bagian a: bentuk respons API penerimaan (sama dengan onboarding.schema.ts di api).

export const previewSchema = z.object({
  rows: z.array(
    z.object({
      sourceRow: z.number(),
      employeeNumber: z.string().nullable(),
      suggested: z.boolean(),
      issues: z.array(
        z.object({ field: z.string().nullable(), code: z.string(), message: z.string() }),
      ),
    }),
  ),
  valid: z.boolean(),
});
export type OnboardingPreview = z.infer<typeof previewSchema>;

export const batchSchema = z.object({
  id: z.string(),
  name: z.string(),
  companyId: z.string().nullable(),
  createdCount: z.number(),
  invitedCount: z.number(),
  createdAt: z.string(),
  invitations: z.object({ queued: z.number(), sent: z.number(), failed: z.number() }),
});
export type OnboardingBatch = z.infer<typeof batchSchema>;

export const processResultSchema = z.object({
  processed: z.number(),
  sent: z.number(),
  failed: z.number(),
  remaining: z.number(),
  rateLimited: z.boolean(),
});
export type ProcessResult = z.infer<typeof processResultSchema>;

export const candidateSchema = z.object({
  id: z.string(),
  employeeNumber: z.string().nullable(),
  fullName: z.string(),
  email: z.string().nullable(),
  companyId: z.string(),
  positionId: z.string(),
  employmentStatusId: z.string(),
  joinDate: z.string(),
  onboardingStatus: onboardingStatusSchema,
  completionRequired: z.boolean(),
  batchId: z.string().nullable(),
  invitation: z
    .object({
      status: onboardingInvitationStatusSchema,
      sentAt: z.string().nullable(),
      errorCode: z.string().nullable(),
    })
    .nullable(),
  account: z.object({ hasLoggedIn: z.boolean() }).nullable(),
  // D-045 d: calon Dibatalkan — batas pemulihan sebelum dihapus permanen.
  cancellation: z
    .object({ cancelledAt: z.string(), restorableUntil: z.string() })
    .nullable()
    .default(null),
  // EMP-D11: verifikasi identitas karyawan existing (null = tidak berlaku).
  identityCheck: z
    .object({ verified: z.boolean(), locked: z.boolean(), failures: z.number() })
    .nullable()
    .default(null),
  // ONB-D9: alasan undangan tidak bisa dikirim ulang (null = bisa). Aturannya hanya di server.
  resendBlocked: z.object({ code: z.string(), message: z.string() }).nullable().default(null),
});
export type OnboardingCandidateRow = z.infer<typeof candidateSchema>;

export const bulkResendResultSchema = z.object({
  queued: z.array(z.string()),
  alreadyQueued: z.array(z.string()),
  failed: z.array(
    z.object({
      employeeId: z.string(),
      code: z.string(),
      message: z.string(),
      retryable: z.boolean(),
    }),
  ),
  sendLimits: z.object({ perRun: z.number(), perHour: z.number() }),
});

export const candidatePageSchema = z.object({
  data: z.array(candidateSchema),
  meta: z.object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    counts: z.record(onboardingStatusSchema, z.number()),
  }),
});

/** ONB W3: hasil "Undang lewat email". */
export const emailInviteResultSchema = z.object({
  employeeId: z.string(),
  employeeNumber: z.string(),
  invitation: z.enum(["SENT", "QUEUED", "FAILED"]),
});

export const inviteExistingResultSchema = z.object({
  queued: z.number(),
  skipped: z.array(z.object({ employeeId: z.string(), code: z.string(), message: z.string() })),
});

export const onboardingLinkSchema = z.object({
  id: z.string(),
  name: z.string(),
  companyId: z.string(),
  companyName: z.string(),
  employmentStatusId: z.string(),
  employmentStatusName: z.string(),
  positionId: z.string(),
  positionName: z.string(),
  defaultJoinDate: z.string().nullable(),
  maxRegistrations: z.number(),
  registrationCount: z.number(),
  expiresAt: z.string(),
  closedAt: z.string().nullable(),
  createdAt: z.string(),
  state: z.enum(ONBOARDING_LINK_STATES),
});
export const publicOnboardingLinkSchema = z.object({
  companyName: z.string(),
  employmentStatusName: z.string(),
  defaultJoinDate: z.string().nullable(),
});
export const onboardingLinkCreateResultSchema = onboardingLinkSchema.extend({
  url: z.string().url(),
});

export const one = <T extends z.ZodType>(item: T) => z.object({ data: item });

// ── D-045 b: wizard milik sendiri (/onboarding/me) ──────────────────────────────────────────────
const ns = z.string().nullable();
export const myOnboardingSchema = z.object({
  employeeId: z.string(),
  profile: employmentCategoryGroupSchema,
  status: onboardingStatusSchema,
  mode: z.enum(["candidate", "completion"]).nullable(),
  editable: z.boolean(),
  submittedAt: ns,
  // D-045 c: catatan revisi yang berlaku (hanya bagian bertanda yang terbuka).
  revision: z
    .object({
      notes: z.partialRecord(z.enum(REVIEW_SECTIONS), z.string()),
      decidedAt: z.string(),
    })
    .nullable()
    .default(null),
  personal: z.object({
    fullName: z.string(),
    gender: ns,
    birthPlace: ns,
    birthDate: ns,
    ktpNumber: ns,
    kkNumber: ns,
    religion: ns,
    maritalStatus: ns,
    ktpAddress: ns,
    domicileAddress: ns,
    originCity: ns,
    phoneNumber: ns,
    npwpNumber: ns,
    npwpAbsent: z.boolean(),
    bpjsEmploymentNumber: ns,
    bpjsEmploymentAbsent: z.boolean(),
    bpjsHealthNumber: ns,
    bpjsHealthAbsent: z.boolean(),
    // W1a: suku & golongan darah (sensitif) + rincian wilayah alamat KTP/domisili (nama, bukan kode).
    // Default null agar respons API lama tetap terbaca.
    ethnicity: ns.default(null),
    bloodType: ns.default(null),
    ktpVillage: ns.default(null),
    ktpDistrict: ns.default(null),
    ktpCity: ns.default(null),
    ktpProvince: ns.default(null),
    domicileVillage: ns.default(null),
    domicileDistrict: ns.default(null),
    domicileCity: ns.default(null),
    domicileProvince: ns.default(null),
  }),
  emergency: z.object({
    name: ns,
    relationship: ns,
    phone: ns,
    // W1b (ONB-D5): alamat kontak darurat 1 + kontak darurat 2 opsional.
    address: ns.default(null),
    contact2Name: ns.default(null),
    contact2Relationship: ns.default(null),
    contact2Phone: ns.default(null),
    contact2Address: ns.default(null),
  }),
  // W0: `id` baris dikirim ulang saat simpan (upsert per id; opsional agar API lama tetap terbaca).
  family: z.array(
    z.object({
      id: z.string().optional(),
      name: z.string(),
      relationship: z.string(),
      birthDate: ns,
      phoneNumber: ns,
      // W1b (ONB-D5): kolom keluarga Form ACP.
      gender: ns.default(null),
      birthPlace: ns.default(null),
      education: ns.default(null),
      occupation: ns.default(null),
      ageAtEntry: z.number().nullable().default(null),
      workAddress: ns.default(null),
      relationDetail: ns.default(null),
      isDeceased: z.boolean().default(false),
    }),
  ),
  bank: z.object({ bankName: ns, accountNumber: ns, accountHolder: ns }),
  educations: z.array(
    z.object({
      id: z.string().optional(),
      level: ns,
      schoolName: z.string(),
      major: ns,
      entryYear: z.number().nullable().default(null),
      graduationYear: z.number().nullable(),
    }),
  ),
  trainings: z.array(
    z.object({
      id: z.string().optional(),
      trainingField: z.string(),
      organizer: ns,
      trainingYear: z.number().nullable(),
      // ONB-D7 W2b: sertifikasi = baris Pelatihan (nama, nomor, tahun).
      certificateNumber: z.string().nullable().default(null),
    }),
  ),
  /** ONB-D7 W2b: SIM per jenis (tanpa masa berlaku, K1). */
  drivingLicenses: z
    .array(z.object({ type: z.string(), number: z.string().nullable() }))
    .default([]),
  workExperiences: z.array(
    z.object({
      id: z.string().optional(),
      companyName: z.string(),
      position: z.string(),
      startYear: z.number(),
      endYear: z.number().nullable(),
    }),
  ),
  documents: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      /** Kode jenis katalog (KTP, SIM, CERT_POP, …). */
      code: z.string().default(""),
      licenseType: z.string().nullable().default(null),
      trainingId: z.string().nullable().default(null),
      mimeType: z.string(),
      sizeBytes: z.number(),
      url: ns,
      removable: z.boolean(),
    }),
  ),
  photoUrl: ns,
  missing: z.array(z.object({ section: z.string(), field: z.string(), message: z.string() })),
  // EMP-D11: verifikasi identitas karyawan existing yang diundang (data pribadi kosong sebelum lolos).
  identityCheck: identityCheckStateSchema.optional(),
  // ONB-D5 (B1): langkah Keluarga pernah disimpan (turunan audit; hanya untuk isian awal ya/belum).
  familySaved: z.boolean().default(false),
  /** ONB W3: data kerja dari HR + jawaban calon (null = mode lengkapi). */
  workCheck: z
    .object({
      companyName: z.string(),
      departmentName: z.string(),
      positionName: z.string(),
      employmentStatusName: z.string(),
      joinDate: z.string(),
      employeeNumber: z.string().nullable(),
      checkedAt: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable()
    .default(null),
  employment: z
    .object({
      companyName: z.string(),
      employmentStatusName: z.string(),
      positionId: z.string(),
      positionOptions: z.array(z.object({ id: z.string(), name: z.string(), unit: z.string() })),
      joinDate: z.string(),
      contractEndDate: z.string().nullable(),
      contractRequired: z.boolean(),
    })
    .nullable()
    .default(null),
});
export type MyOnboarding = z.infer<typeof myOnboardingSchema>;

// D-045 c: halaman review (SA / HR + grant).
export const onboardingReviewSchema = myOnboardingSchema.extend({
  reviewMode: z.enum(["candidate", "completion"]),
  employeeNumber: z.string().nullable(),
  personalEmail: ns,
  work: z.object({
    companyId: z.string(),
    employmentStatusId: z.string(),
    positionId: z.string(),
    workLocationId: ns,
    gradeId: ns,
    managerId: ns,
    joinDate: z.string(),
    contractEndDate: z.string().nullable().default(null),
  }),
  link: z.object({ name: z.string(), positionId: z.string() }).nullable().default(null),
  ptkpStatus: ptkpStatusSchema.nullable(),
  canDecide: z.boolean(),
  reviews: z.array(
    z.object({
      id: z.string(),
      decision: z.enum(ONBOARDING_DECISIONS),
      completion: z.boolean(),
      sectionNotes: z.partialRecord(z.enum(REVIEW_SECTIONS), z.string()).nullable(),
      reason: ns,
      decidedAt: z.string(),
      reviewerEmail: ns,
    }),
  ),
});
export type OnboardingReview = z.infer<typeof onboardingReviewSchema>;

export const documentUploadUrlSchema = z.object({
  bucket: z.string(),
  path: z.string(),
  token: z.string(),
  signedUrl: z.string(),
  maxBytes: z.number(),
});
