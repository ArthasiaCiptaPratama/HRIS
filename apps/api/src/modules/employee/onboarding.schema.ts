import { z } from "@hono/zod-openapi";
import {
  documentTypeSchema,
  drivingLicenseTypeSchema,
  employmentCategoryGroupSchema,
  identityCheckStateSchema,
  ONBOARDING_BULK_RESEND_MAX,
  ONBOARDING_MAX_ROWS,
  onboardingInvitationStatusSchema,
  onboardingStatusSchema,
  ptkpStatusSchema,
  REVIEW_SECTIONS,
  WIZARD_SAVE_SECTIONS,
} from "@hris/shared";

// D-045 bagian a: DTO penerimaan karyawan baru (pratinjau, batch, antrean undangan, daftar calon).

export const previewBodySchema = z
  .object({
    /** Baris mentah: divalidasi per baris (bukan menolak seluruh request) supaya pratinjau informatif. */
    candidates: z.array(z.record(z.string(), z.unknown())).min(1).max(ONBOARDING_MAX_ROWS),
  })
  .openapi("OnboardingPreviewBody");

export const previewIssueSchema = z.object({
  field: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});

export const previewRowSchema = z.object({
  sourceRow: z.number().int(),
  /** Nomor yang dipakai: isian pengguna, atau usulan otomatis DD.MM.KODE.NNN. */
  employeeNumber: z.string().nullable(),
  suggested: z.boolean(),
  issues: z.array(previewIssueSchema),
});

export const previewResultSchema = z
  .object({ rows: z.array(previewRowSchema), valid: z.boolean() })
  .openapi("OnboardingPreview");
export type OnboardingPreview = z.infer<typeof previewResultSchema>;

export const invitationCountsSchema = z.object({
  queued: z.number().int(),
  sent: z.number().int(),
  failed: z.number().int(),
});

export const batchSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    companyId: z.uuid().nullable(),
    createdCount: z.number().int(),
    invitedCount: z.number().int(),
    createdAt: z.iso.datetime(),
    invitations: invitationCountsSchema,
  })
  .openapi("OnboardingBatch");
export type OnboardingBatchDto = z.infer<typeof batchSchema>;

export const processResultSchema = z
  .object({
    processed: z.number().int(),
    sent: z.number().int(),
    failed: z.number().int(),
    remaining: z.number().int(),
    /** true = batas per jam tercapai; sisa antrean diproses nanti. */
    rateLimited: z.boolean(),
  })
  .openapi("OnboardingInvitationProcess");
export type ProcessResult = z.infer<typeof processResultSchema>;

export const RESEND_BLOCK_CODES = [
  "CANCELLED",
  "ACTIVATED",
  "LOGGED_IN",
  "QUEUED",
  "NO_EMAIL",
  "EMAIL_MISMATCH",
] as const;

export const bulkResendBodySchema = z
  .object({
    employeeIds: z
      .array(z.uuid())
      .min(1)
      .max(ONBOARDING_BULK_RESEND_MAX, `Maksimal ${ONBOARDING_BULK_RESEND_MAX} orang per kirim.`)
      .refine((ids) => new Set(ids).size === ids.length, "Ada karyawan yang dipilih dua kali."),
  })
  .strict()
  .openapi("OnboardingBulkResend");
export const bulkResendResultSchema = z
  .object({
    queued: z.array(z.uuid()),
    /** Sudah punya undangan dalam antrean: tidak dibuat dobel, bukan kegagalan. */
    alreadyQueued: z.array(z.uuid()),
    /** `retryable` = gangguan sesaat; selain itu orangnya tidak (lagi) bisa dikirimi undangan. */
    failed: z.array(
      z.object({
        employeeId: z.uuid(),
        code: z.string(),
        message: z.string(),
        retryable: z.boolean(),
      }),
    ),
    /** Batas pengiriman antrean: per klik "Kirim antrean sekarang" dan per jam. */
    sendLimits: z.object({ perRun: z.number().int(), perHour: z.number().int() }),
  })
  .openapi("OnboardingBulkResendResult");
export type BulkResendResult = z.infer<typeof bulkResendResultSchema>;

export const candidateSchema = z
  .object({
    id: z.uuid(),
    employeeNumber: z.string().nullable(),
    fullName: z.string(),
    email: z.string().nullable(),
    companyId: z.uuid(),
    positionId: z.uuid(),
    employmentStatusId: z.uuid(),
    joinDate: z.iso.date(),
    onboardingStatus: onboardingStatusSchema,
    completionRequired: z.boolean(),
    batchId: z.uuid().nullable(),
    invitation: z
      .object({
        status: onboardingInvitationStatusSchema,
        sentAt: z.iso.datetime().nullable(),
        errorCode: z.string().nullable(),
      })
      .nullable(),
    account: z.object({ hasLoggedIn: z.boolean() }).nullable(),
    /** D-045 d: calon Dibatalkan — kapan dibatalkan & batas pemulihan (lalu dihapus permanen). */
    cancellation: z
      .object({ cancelledAt: z.iso.datetime(), restorableUntil: z.iso.datetime() })
      .nullable(),
    /** EMP-D11: verifikasi identitas karyawan existing (null = tidak berlaku). */
    identityCheck: z
      .object({ verified: z.boolean(), locked: z.boolean(), failures: z.number().int() })
      .nullable(),
    /** Alasan undangan tidak bisa dikirim ulang (null = bisa); aturan yang sama dipakai saat mengirim. */
    resendBlocked: z.object({ code: z.enum(RESEND_BLOCK_CODES), message: z.string() }).nullable(),
  })
  .openapi("OnboardingCandidate");
export type OnboardingCandidateDto = z.infer<typeof candidateSchema>;

export const candidateListQuerySchema = z.object({
  status: onboardingStatusSchema.optional(),
  batchId: z.uuid().optional(),
  companyId: z.uuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** Kosong = terbaru dibuat. `invitation` = tanggal kirim yang tampil; tanpa tanggal selalu di akhir. */
  sort: z
    .enum(["joinDate:asc", "joinDate:desc", "invitation:asc", "invitation:desc"])
    .openapi("OnboardingSort")
    .optional(),
  /** true = hanya yang bisa dikirimi ulang undangan (`resendBlocked` null). */
  resendable: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});
export type CandidateListQuery = z.infer<typeof candidateListQuerySchema>;

export const statusCountsSchema = z.record(onboardingStatusSchema, z.number().int());

export const inviteExistingBodySchema = z
  .object({
    employees: z
      .array(
        z.object({
          employeeId: z.uuid(),
          email: z
            .email()
            .max(254)
            .transform((v) => v.toLowerCase()),
        }),
      )
      .min(1)
      .max(200),
  })
  .openapi("OnboardingInviteExisting");
export type InviteExistingBody = z.infer<typeof inviteExistingBodySchema>;

export const inviteExistingResultSchema = z
  .object({
    queued: z.number().int(),
    skipped: z.array(z.object({ employeeId: z.uuid(), code: z.string(), message: z.string() })),
  })
  .openapi("OnboardingInviteExistingResult");

export const employeeIdParamSchema = z.object({ employeeId: z.uuid() });

// ONB-D1: ubah email / batalkan undangan akun yang belum pernah login.
export const invitationEmailBodySchema = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((v) => v.trim().toLowerCase()),
  })
  .openapi("OnboardingInvitationEmailBody");
export const invitationEmailResultSchema = z
  .object({
    employeeId: z.uuid(),
    email: z.string(),
    queued: z.boolean(),
    /** true = user Auth lama (buatan undangan) di-ban & dianonimkan, tautan lama tidak berlaku. */
    authUserRetired: z.boolean(),
  })
  .openapi("OnboardingInvitationEmailResult");
export const invitationCancelResultSchema = z
  .object({ employeeId: z.uuid(), cancelled: z.boolean(), authUserRetired: z.boolean() })
  .openapi("OnboardingInvitationCancelResult");
export const batchIdParamSchema = z.object({ id: z.uuid() });

// ── D-045 b: wizard milik sendiri (/onboarding/me) ──────────────────────────────────────────────

const nullableString = z.string().nullable();
export const myOnboardingSchema = z
  .object({
    employeeId: z.uuid(),
    /** ONB-D10: profil isian = kelompok status kepegawaian (`ONBOARDING_PROFILES` di @hris/shared). */
    profile: employmentCategoryGroupSchema,
    status: onboardingStatusSchema,
    mode: z.enum(["candidate", "completion"]).nullable(),
    editable: z.boolean(),
    submittedAt: z.iso.datetime().nullable(),
    /** D-045 c: catatan revisi yang berlaku (bagian bertanda saja yang terbuka). */
    revision: z
      .object({
        notes: z.partialRecord(z.enum(REVIEW_SECTIONS), z.string()),
        decidedAt: z.iso.datetime(),
      })
      .nullable(),
    personal: z.object({
      fullName: z.string(),
      gender: nullableString,
      birthPlace: nullableString,
      birthDate: nullableString,
      ktpNumber: nullableString,
      kkNumber: nullableString,
      religion: nullableString,
      maritalStatus: nullableString,
      ktpAddress: nullableString,
      ktpVillage: nullableString,
      ktpDistrict: nullableString,
      ktpCity: nullableString,
      ktpProvince: nullableString,
      domicileAddress: nullableString,
      domicileVillage: nullableString,
      domicileDistrict: nullableString,
      domicileCity: nullableString,
      domicileProvince: nullableString,
      originCity: nullableString,
      ethnicity: nullableString,
      bloodType: nullableString,
      phoneNumber: nullableString,
      npwpNumber: nullableString,
      npwpAbsent: z.boolean(),
      bpjsEmploymentNumber: nullableString,
      bpjsEmploymentAbsent: z.boolean(),
      bpjsHealthNumber: nullableString,
      bpjsHealthAbsent: z.boolean(),
    }),
    emergency: z.object({
      name: nullableString,
      relationship: nullableString,
      phone: nullableString,
      address: nullableString,
      contact2Name: nullableString,
      contact2Relationship: nullableString,
      contact2Phone: nullableString,
      contact2Address: nullableString,
    }),
    family: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        relationship: z.string(),
        birthDate: nullableString,
        phoneNumber: nullableString,
        gender: nullableString,
        birthPlace: nullableString,
        education: nullableString,
        occupation: nullableString,
        ageAtEntry: z.number().int().nullable(),
        workAddress: nullableString,
        relationDetail: nullableString,
        isDeceased: z.boolean(),
      }),
    ),
    bank: z.object({
      bankName: nullableString,
      accountNumber: nullableString,
      accountHolder: nullableString,
    }),
    educations: z.array(
      z.object({
        id: z.uuid(),
        level: nullableString,
        schoolName: z.string(),
        major: nullableString,
        graduationYear: z.number().int().nullable(),
        entryYear: z.number().int().nullable(),
      }),
    ),
    trainings: z.array(
      z.object({
        id: z.uuid(),
        trainingField: z.string(),
        organizer: nullableString,
        trainingYear: z.number().int().nullable(),
        certificateNumber: nullableString,
      }),
    ),
    /** ONB-D7 W2b: SIM per jenis (nomor per jenis; tanpa masa berlaku, K1). */
    drivingLicenses: z.array(z.object({ type: z.string(), number: nullableString })),
    workExperiences: z.array(
      z.object({
        id: z.uuid(),
        companyName: z.string(),
        position: z.string(),
        startYear: z.number().int(),
        endYear: z.number().int().nullable(),
      }),
    ),
    documents: z.array(
      z.object({
        id: z.uuid(),
        type: z.string(),
        /** Kode jenis katalog (D-055), mis. KTP, SIM, CERT_POP. */
        code: z.string(),
        /** Dokumen SIM: jenis SIM dari catatannya. */
        licenseType: nullableString,
        /** Sertifikat: baris sertifikasi (Pelatihan) yang dilampiri. */
        trainingId: z.uuid().nullable(),
        mimeType: z.string(),
        sizeBytes: z.number().int(),
        url: nullableString,
        removable: z.boolean(),
      }),
    ),
    photoUrl: nullableString,
    missing: z.array(z.object({ section: z.string(), field: z.string(), message: z.string() })),
    /**
     * EMP-D11: status verifikasi identitas (hanya wizard pemilik). Selama `required && !verified`,
     * semua data pribadi dikosongkan dari respons ini.
     */
    identityCheck: identityCheckStateSchema.optional(),
    /**
     * ONB-D5 (B1): langkah Keluarga pernah disimpan pemilik (turunan audit `employee.onboarding.self_update`,
     * BUKAN sumber kebenaran; hanya untuk isian awal "Punya anak/saudara?" di wizard). Hanya wizard pemilik.
     */
    familySaved: z.boolean().optional(),
    /**
     * ONB W3: data kerja dari HR + jawaban pemeriksaan calon (kartu Ringkasan; juga dibaca reviewer).
     * null = bukan calon (mode lengkapi) atau identitas belum terverifikasi. `checkedAt` null = belum
     * dijawab (Kirim → 422); `note` null = "Sudah benar", terisi = koreksi untuk HR.
     */
    workCheck: z
      .object({
        companyName: z.string(),
        departmentName: z.string(),
        positionName: z.string(),
        employmentStatusName: z.string(),
        joinDate: z.string(),
        employeeNumber: nullableString,
        checkedAt: z.iso.datetime().nullable(),
        note: nullableString,
      })
      .nullable(),
    employment: z
      .object({
        companyName: z.string(),
        employmentStatusName: z.string(),
        positionId: z.string(),
        positionOptions: z.array(z.object({ id: z.string(), name: z.string(), unit: z.string() })),
        joinDate: z.string(),
        contractEndDate: nullableString,
        contractRequired: z.boolean(),
      })
      .nullable(),
  })
  .openapi("MyOnboarding");

export const onboardingEmailInviteResultSchema = z
  .object({
    employeeId: z.uuid(),
    employeeNumber: z.string(),
    /** SENT = email terkirim sekarang; QUEUED = kuota per jam penuh, dikirim dari antrean; FAILED = gagal. */
    invitation: z.enum(["SENT", "QUEUED", "FAILED"]),
  })
  .openapi("OnboardingEmailInviteResult");

export const identityResetResultSchema = z
  .object({ employeeId: z.uuid(), reset: z.boolean() })
  .openapi("OnboardingIdentityReset");

export const sectionParamSchema = z.object({
  section: z.enum(WIZARD_SAVE_SECTIONS),
});

export const documentUploadUrlBodySchema = z
  .object({
    type: documentTypeSchema,
    contentType: z.enum(["application/pdf", "image/jpeg", "image/png"]),
  })
  .openapi("DocumentUploadUrlBody");

export const documentUploadUrlSchema = z
  .object({
    bucket: z.string(),
    path: z.string(),
    token: z.string(),
    signedUrl: z.string(),
    maxBytes: z.number().int(),
  })
  .openapi("DocumentUploadUrl");

export const documentConfirmBodySchema = z
  .object({
    type: documentTypeSchema,
    path: z.string().min(1).max(255),
    /** ONB-D7 W2b: berkas SIM jenis ini (jenis SIM katalog; `type` diabaikan). */
    licenseType: drivingLicenseTypeSchema.optional(),
    /** ONB-D7 W2b: berkas sertifikat untuk baris sertifikasi ini (`type` diabaikan). */
    trainingId: z.uuid().optional(),
  })
  .refine((b) => !(b.licenseType && b.trainingId), {
    message: "Pilih salah satu: SIM atau sertifikat.",
    path: ["trainingId"],
  })
  .openapi("DocumentConfirmBody");

export const documentIdParamSchema = z.object({ id: z.uuid() });

// ── D-045 c: review ─────────────────────────────────────────────────────────────────────────────

export const onboardingReviewSchema = myOnboardingSchema
  .extend({
    reviewMode: z.enum(["candidate", "completion"]),
    employeeNumber: z.string().nullable(),
    personalEmail: nullableString,
    work: z.object({
      companyId: z.uuid(),
      employmentStatusId: z.uuid(),
      positionId: z.uuid(),
      workLocationId: z.uuid().nullable(),
      gradeId: z.uuid().nullable(),
      managerId: z.uuid().nullable(),
      joinDate: z.string(),
      contractEndDate: nullableString,
    }),
    link: z.object({ name: z.string(), positionId: z.string() }).nullable(),
    ptkpStatus: ptkpStatusSchema.nullable(),
    canDecide: z.boolean(),
    reviews: z.array(
      z.object({
        id: z.uuid(),
        decision: z.enum(["APPROVED", "REVISION_REQUESTED", "CANCELLED"]),
        completion: z.boolean(),
        sectionNotes: z.partialRecord(z.enum(REVIEW_SECTIONS), z.string()).nullable(),
        reason: nullableString,
        decidedAt: z.iso.datetime(),
        reviewerEmail: nullableString,
      }),
    ),
  })
  .openapi("OnboardingReview");

export const decisionResultSchema = z
  .object({
    employeeId: z.uuid(),
    decision: z.enum(["APPROVED", "REVISION_REQUESTED", "CANCELLED"]),
  })
  .openapi("OnboardingDecisionResult");
