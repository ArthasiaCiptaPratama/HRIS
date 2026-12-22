import { z } from "zod";
import {
  CATEGORIES_BY_GROUP,
  type EmploymentCategory,
  genderSchema,
  ptkpStatusSchema,
} from "./employee.ts";
import { ONBOARDING_SECTIONS } from "./onboarding-form.ts";

// D-045: onboarding karyawan baru — status, nomor induk otomatis, input penerimaan (API & web).

export const ONBOARDING_STATUSES = [
  "NOT_INVITED",
  "INVITED",
  "FILLING",
  "SUBMITTED",
  "REVISION_REQUESTED",
  "APPROVED",
  "CANCELLED",
] as const;
export const onboardingStatusSchema = z.enum(ONBOARDING_STATUSES);
export type OnboardingStatus = z.infer<typeof onboardingStatusSchema>;

export const ONBOARDING_STATUS_LABELS: Record<OnboardingStatus, string> = {
  NOT_INVITED: "Belum diundang",
  INVITED: "Diundang",
  FILLING: "Mengisi data",
  SUBMITTED: "Menunggu review",
  REVISION_REQUESTED: "Perlu revisi",
  APPROVED: "Disetujui",
  CANCELLED: "Dibatalkan",
};

export const ONBOARDING_INVITATION_STATUSES = ["QUEUED", "SENT", "FAILED"] as const;
export const onboardingInvitationStatusSchema = z.enum(ONBOARDING_INVITATION_STATUSES);
export type OnboardingInvitationStatus = z.infer<typeof onboardingInvitationStatusSchema>;

/** Batas baris per penerimaan (design §4.1). */
export const ONBOARDING_MAX_ROWS = 500;

/** ONB-D9: batas orang per kirim ulang undangan massal. */
export const ONBOARDING_BULK_RESEND_MAX = 100;

// ── EMP-D11 (audit PM T7): verifikasi identitas karyawan existing yang diundang ───────────────────

/** Gagal sebanyak ini → verifikasi terkunci sampai HR membukanya. */
export const IDENTITY_CHECK_MAX_ATTEMPTS = 5;

export const IDENTITY_CHECK_METHODS = ["employeeNumber", "birthDate"] as const;
export type IdentityCheckMethod = (typeof IDENTITY_CHECK_METHODS)[number];

/** Isian verifikasi: NIP **atau** tanggal lahir (YYYY-MM-DD). */
export const identityCheckInputSchema = z.union([
  z.object({ employeeNumber: z.string().trim().min(1).max(30) }).strict(),
  z.object({ birthDate: z.iso.date() }).strict(),
]);
export type IdentityCheckInput = z.infer<typeof identityCheckInputSchema>;

/** Status verifikasi untuk wizard pemilik data (tanpa nilai rujukan apa pun). */
export const identityCheckStateSchema = z.object({
  required: z.boolean(),
  verified: z.boolean(),
  locked: z.boolean(),
  attemptsLeft: z.number().int(),
  methods: z.array(z.enum(IDENTITY_CHECK_METHODS)),
});
export type IdentityCheckState = z.infer<typeof identityCheckStateSchema>;

// ── Nomor induk otomatis: DD.MM.KODE-PT.NNN (tanggal & bulan join, urut berjalan per PT) ──────────

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatEmployeeNumber(joinDate: string, companyCode: string, sequence: number) {
  const match = ISO_DATE.exec(joinDate);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  if (!match || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error("Tanggal masuk tidak valid (YYYY-MM-DD).");
  }
  return `${match[3]}.${match[2]}.${companyCode.toUpperCase()}.${String(sequence).padStart(3, "0")}`;
}

/**
 * Urut berikutnya untuk satu PT = angka terbesar di ujung nomor induk karyawan PT itu + 1.
 * Semua pola dihitung (25.11.ACP.023, 2511.ACP.041, ACP-2022-0006) supaya tidak bentrok dengan data lama.
 */
export function nextEmployeeNumberSequence(existing: readonly string[]): number {
  let max = 0;
  for (const number of existing) {
    const tail = /(\d+)\s*$/.exec(number)?.[1];
    if (tail) max = Math.max(max, Number(tail));
  }
  return max + 1;
}

/** Usulan nomor untuk satu batch (urut sesuai baris), melewati nomor yang sudah ada. */
export function suggestEmployeeNumbers(input: {
  existing: readonly string[];
  companyCode: string;
  joinDates: readonly string[];
}): string[] {
  const taken = new Set(input.existing.map((n) => n.toUpperCase()));
  let sequence = nextEmployeeNumberSequence(input.existing);
  return input.joinDates.map((joinDate) => {
    let number = formatEmployeeNumber(joinDate, input.companyCode, sequence);
    while (taken.has(number.toUpperCase())) {
      sequence += 1;
      number = formatEmployeeNumber(joinDate, input.companyCode, sequence);
    }
    taken.add(number.toUpperCase());
    sequence += 1;
    return number;
  });
}

// ── Input penerimaan (API memvalidasi ulang; web memakai bentuk yang sama) ──────────────────────

// Tanggal yang tidak ada (2026-13-45 / 2027-02-30) ditolak, bukan digeser Date.
const isoDate = z.iso.date("Tanggal tidak valid (YYYY-MM-DD).");
const optionalUuid = z.uuid().nullable().optional();

/** ONB-D13: onboarding hanya untuk Internal & Magang; status tanpa kategori dianggap internal. */
export const canOnboardCategory = (category: EmploymentCategory | null | undefined) =>
  !category || !CATEGORIES_BY_GROUP.EXTERNAL.includes(category);
export const EXTERNAL_ONBOARDING_MESSAGE =
  "Tenaga eksternal tidak lewat onboarding. Tambahkan lewat Tambah karyawan atau Impor data karyawan.";

/** Satu calon yang lolos, lengkap dengan data kerja (D-045 poin 1–3). */
export const onboardingCandidateSchema = z.object({
  sourceRow: z.number().int().min(1),
  fullName: z.string().trim().min(2, "Nama wajib diisi.").max(150),
  personalEmail: z
    .email("Email pribadi tidak valid.")
    .max(254)
    .transform((v) => v.toLowerCase()),
  phoneNumber: z.string().trim().max(30).nullable().optional(),
  gender: genderSchema.nullable().optional(),
  /** Kosong saat pratinjau = minta usulan otomatis. Wajib saat simpan. */
  employeeNumber: z
    .string()
    .trim()
    .max(30)
    .regex(/^[A-Za-z0-9./-]+$/, "Hanya huruf, angka, titik, garis miring, dan tanda hubung.")
    .optional(),
  companyId: z.uuid("Pilih perusahaan."),
  employmentStatusId: z.uuid("Pilih status kepegawaian."),
  positionId: z.uuid("Pilih jabatan."),
  joinDate: isoDate,
  workLocationId: optionalUuid,
  gradeId: optionalUuid,
  managerId: optionalUuid,
  /** Langkah Konfirmasi Undangan: false = disimpan "Belum diundang". */
  invite: z.boolean().default(true),
});
export type OnboardingCandidateInput = z.input<typeof onboardingCandidateSchema>;
export type OnboardingCandidate = z.output<typeof onboardingCandidateSchema>;

export const onboardingBatchInputSchema = z.object({
  name: z.string().trim().min(1, "Nama penerimaan wajib diisi.").max(150),
  sourceFileName: z.string().trim().max(255).nullable().optional(),
  sourceFileSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .optional(),
  candidates: z
    .array(onboardingCandidateSchema)
    .min(1, "Pilih minimal satu calon.")
    .max(ONBOARDING_MAX_ROWS),
});
export type OnboardingBatchInput = z.input<typeof onboardingBatchInputSchema>;

// ── D-045 c / D-047: keputusan reviewer ───────────────────────────────────────────────────────

/** Bagian yang bisa diberi catatan revisi (bagian wizard + dokumen). */
export const REVIEW_SECTIONS = [...ONBOARDING_SECTIONS, "employment", "documents"] as const;
export type ReviewSection = (typeof REVIEW_SECTIONS)[number];
export const REVIEW_SECTION_LABELS: Record<ReviewSection, string> = {
  personal: "Data pribadi",
  emergency: "Kontak darurat",
  family: "Keluarga",
  bank: "Rekening",
  professional: "Pendidikan & pengalaman",
  employment: "Kepegawaian",
  documents: "Dokumen",
};

export const ONBOARDING_DECISIONS = ["APPROVED", "REVISION_REQUESTED", "CANCELLED"] as const;
export type OnboardingDecision = (typeof ONBOARDING_DECISIONS)[number];

const sectionNotesSchema = z
  .partialRecord(z.enum(REVIEW_SECTIONS), z.string().trim().max(500))
  .transform((notes) =>
    Object.fromEntries(Object.entries(notes).filter(([, note]) => note && note.length > 0)),
  )
  .refine((notes) => Object.keys(notes).length > 0, "Beri catatan minimal pada satu bagian.")
  .pipe(z.partialRecord(z.enum(REVIEW_SECTIONS), z.string()));

export const onboardingDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("APPROVED"),
    ptkpStatus: ptkpStatusSchema,
    /** Koreksi data kerja oleh reviewer (hanya calon baru). */
    work: z
      .object({
        joinDate: isoDate.optional(),
        employmentStatusId: z.uuid().optional(),
        positionId: z.uuid().optional(),
        workLocationId: optionalUuid,
        gradeId: optionalUuid,
        managerId: optionalUuid,
        /** EMP-D6: homebase (POH) awal; berlaku mulai tanggal masuk. */
        homebaseId: optionalUuid,
      })
      .optional(),
  }),
  z.object({
    decision: z.literal("REVISION_REQUESTED"),
    sectionNotes: sectionNotesSchema,
  }),
  z.object({
    decision: z.literal("CANCELLED"),
    reason: z.string().trim().min(3, "Alasan wajib diisi.").max(500),
  }),
]);
export type OnboardingDecisionInput = z.input<typeof onboardingDecisionSchema>;
export type OnboardingDecisionBody = z.output<typeof onboardingDecisionSchema>;

// ── ONB W3: undang lewat email (satu orang) & calon memeriksa data kerja ─────────────────────────

/**
 * Penerimaan › "Undang lewat email": satu calon dengan data kerja dari HR (sama seperti baris Impor calon).
 * NIP kosong = usulan otomatis server.
 */
export const onboardingEmailInviteSchema = onboardingCandidateSchema.omit({
  sourceRow: true,
  invite: true,
});
export type OnboardingEmailInviteInput = z.input<typeof onboardingEmailInviteSchema>;

export const ONBOARDING_WORK_NOTE_MAX = 500;

/** Wizard › Ringkasan: "Sudah benar" atau "Ada yang perlu dikoreksi" + catatan untuk HR. */
export const onboardingWorkCheckSchema = z
  .object({
    correct: z.boolean({ error: "Pilih salah satu." }),
    note: z
      .string()
      .trim()
      .max(ONBOARDING_WORK_NOTE_MAX, `Maksimal ${ONBOARDING_WORK_NOTE_MAX} karakter.`)
      .nullable()
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.correct && (value.note ?? "").length < 3)
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "Tulis bagian yang perlu dikoreksi.",
      });
  });
export type OnboardingWorkCheckInput = z.input<typeof onboardingWorkCheckSchema>;

// ── ONB-D11 (W4b): link pendaftaran publik ───────────────────────────────────────────────────────

export const ONBOARDING_LINK_MAX_REGISTRATIONS = 500;
/** Tanggal masuk isian calon: hari ini (WIB) −30 s.d. +180 hari. */
export const ONBOARDING_LINK_JOIN_WINDOW = { pastDays: 30, futureDays: 180 } as const;
/** Geser tanggal ISO `YYYY-MM-DD` sebanyak `days` hari. */
export const shiftIsoDate = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** Tanggal hari ini (`YYYY-MM-DD`) di Asia/Jakarta. */
export const jakartaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
/** Rentang tanggal masuk yang diterima form publik, relatif ke `now` (zona Asia/Jakarta). */
export function linkJoinDateRange(now = new Date()) {
  const today = jakartaToday(now);
  return {
    min: shiftIsoDate(today, -ONBOARDING_LINK_JOIN_WINDOW.pastDays),
    max: shiftIsoDate(today, ONBOARDING_LINK_JOIN_WINDOW.futureDays),
  };
}
export const onboardingEmploymentSchema = z.object({
  positionId: z.uuid("Pilih jabatan."),
  // Rentang linkJoinDateRange dicek service hanya bila tanggal diubah: tanggal tersimpan yang sudah
  // lewat rentang tidak boleh mengunci simpan jabatan.
  joinDate: isoDate,
});
export const ONBOARDING_LINK_MAX_DAYS = 90;

/** HR membuat link: 1 PT + 1 status + jabatan bawaan (ONB-OD1). `expiresOn` = berlaku s.d. akhir hari itu (WIB). */
export const onboardingLinkCreateSchema = z.object({
  name: z.string().trim().min(3, "Nama link minimal 3 karakter.").max(100),
  companyId: z.uuid("Pilih perusahaan."),
  employmentStatusId: z.uuid("Pilih status kepegawaian."),
  positionId: z.uuid("Pilih jabatan bawaan."),
  defaultJoinDate: isoDate.nullable().optional(),
  maxRegistrations: z
    .number({ error: "Isi batas pendaftar." })
    .int()
    .min(1, "Minimal 1 pendaftar.")
    .max(
      ONBOARDING_LINK_MAX_REGISTRATIONS,
      `Maksimal ${ONBOARDING_LINK_MAX_REGISTRATIONS} pendaftar.`,
    ),
  expiresOn: isoDate,
});
export type OnboardingLinkCreateInput = z.input<typeof onboardingLinkCreateSchema>;

export const ONBOARDING_LINK_STATES = ["ACTIVE", "FULL", "EXPIRED", "CLOSED"] as const;
export type OnboardingLinkState = (typeof ONBOARDING_LINK_STATES)[number];
export const ONBOARDING_LINK_STATE_LABELS: Record<OnboardingLinkState, string> = {
  ACTIVE: "Aktif",
  FULL: "Penuh",
  EXPIRED: "Kedaluwarsa",
  CLOSED: "Ditutup",
};

/** Form publik `/daftar/:token`. `website` = isian jebakan bot (tersembunyi; terisi → diabaikan diam-diam). */
export const onboardingLinkRegisterSchema = z.object({
  fullName: z.string().trim().min(2, "Nama wajib diisi.").max(150),
  personalEmail: z
    .email("Email tidak valid.")
    .max(254)
    .transform((v) => v.toLowerCase()),
  phoneNumber: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ""))
    .refine((v) => /^(\+62|62|0)8\d{7,12}$/.test(v), "Nomor HP tidak valid (08…)."),
  joinDate: isoDate.refine((value) => {
    const { min, max } = linkJoinDateRange();
    return value >= min && value <= max;
  }, `Tanggal masuk paling cepat ${ONBOARDING_LINK_JOIN_WINDOW.pastDays} hari lalu dan paling lambat ${ONBOARDING_LINK_JOIN_WINDOW.futureDays} hari lagi.`),
  consent: z.literal(true, { error: "Setujui pemrosesan data untuk melanjutkan." }),
  website: z.string().max(200).optional(),
});
export type OnboardingLinkRegisterInput = z.input<typeof onboardingLinkRegisterSchema>;
