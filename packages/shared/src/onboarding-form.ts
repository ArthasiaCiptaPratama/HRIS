import { z } from "zod";
import {
  CATEGORIES_BY_GROUP,
  EDUCATION_LEVELS,
  type EmploymentCategory,
  type EmploymentCategoryGroup,
  genderSchema,
} from "./employee.ts";
import {
  DRIVING_LICENSE_LABELS,
  type DrivingLicenseType,
  drivingLicenseTypeSchema,
  isBloodTypeValue,
} from "./personal-fields.ts";

// D-045 bagian b: isian wizard onboarding (design §7). Skema per bagian dipakai API (simpan draf —
// semua field boleh kosong) dan web (form). Kelengkapan untuk KIRIM dicek onboardingCompleteness().

export const RELIGIONS = [
  "ISLAM",
  "PROTESTANT",
  "CATHOLIC",
  "HINDU",
  "BUDDHIST",
  "CONFUCIAN",
  "OTHER",
] as const;
export const religionSchema = z.enum(RELIGIONS);
export type ReligionValue = z.infer<typeof religionSchema>;
export const RELIGION_LABELS: Record<ReligionValue, string> = {
  ISLAM: "Islam",
  PROTESTANT: "Kristen Protestan",
  CATHOLIC: "Katolik",
  HINDU: "Hindu",
  BUDDHIST: "Buddha",
  CONFUCIAN: "Konghucu",
  OTHER: "Lainnya",
};

export const MARITAL_STATUSES = ["SINGLE", "MARRIED", "DIVORCED", "WIDOWED"] as const;
export const maritalStatusSchema = z.enum(MARITAL_STATUSES);
export type MaritalStatusValue = z.infer<typeof maritalStatusSchema>;
export const MARITAL_STATUS_LABELS: Record<MaritalStatusValue, string> = {
  SINGLE: "Belum menikah",
  MARRIED: "Menikah",
  DIVORCED: "Cerai hidup",
  WIDOWED: "Cerai mati",
};

export const FAMILY_RELATIONSHIPS = [
  "SPOUSE",
  "CHILD",
  "FATHER",
  "MOTHER",
  "SIBLING",
  "OTHER",
] as const;
export const familyRelationshipSchema = z.enum(FAMILY_RELATIONSHIPS, {
  error: "Pilih hubungan keluarga.",
});
export type FamilyRelationshipValue = z.infer<typeof familyRelationshipSchema>;
export const FAMILY_RELATIONSHIP_LABELS: Record<FamilyRelationshipValue, string> = {
  SPOUSE: "Suami/Istri",
  CHILD: "Anak",
  FATHER: "Ayah",
  MOTHER: "Ibu",
  SIBLING: "Saudara kandung",
  OTHER: "Lainnya",
};

export const FAMILY_EDUCATION_OPTIONS = [
  "Belum sekolah",
  "SD",
  "SMP",
  "SMA/SMK",
  "D1",
  "D2",
  "D3",
  "S1",
  "S2",
  "S3",
] as const;

export const DOCUMENT_TYPES = [
  "KTP",
  "KK",
  "DIPLOMA",
  "BANK_BOOK",
  "NPWP",
  "BPJS_EMPLOYMENT",
  "BPJS_HEALTH",
  "CERTIFICATE",
  "CV",
  "OTHER",
] as const;
export const documentTypeSchema = z.enum(DOCUMENT_TYPES);
export type DocumentType = z.infer<typeof documentTypeSchema>;
export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  KTP: "KTP",
  KK: "Kartu Keluarga",
  DIPLOMA: "Ijazah terakhir",
  BANK_BOOK: "Buku rekening (halaman depan)",
  NPWP: "Kartu NPWP",
  BPJS_EMPLOYMENT: "Kartu BPJS Ketenagakerjaan",
  BPJS_HEALTH: "Kartu BPJS Kesehatan",
  CERTIFICATE: "Sertifikat",
  CV: "CV",
  OTHER: "Lainnya",
};
/** Dokumen yang selalu wajib (design §7 langkah 6). */
export const REQUIRED_DOCUMENTS: readonly DocumentType[] = ["KTP", "KK", "DIPLOMA", "BANK_BOOK"];
/** Batas ukuran dokumen karyawan (MB); hanya KTP yang lebih besar (EMP-D16). */
export const DOCUMENT_MAX_SIZE_MB = 5;
export const KTP_MAX_SIZE_MB = 7;
/** Batas satu jenis dokumen: kode jenis (master data) atau jenis wizard; KTP sama di keduanya. */
export const documentMaxSizeMb = (code: string) =>
  code === "KTP" ? KTP_MAX_SIZE_MB : DOCUMENT_MAX_SIZE_MB;
export const DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

// ── Skema per bagian (draf: semua opsional; format tetap divalidasi) ─────────────────────────

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Maksimal ${max} karakter.`)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
const digits = (length: number, label: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s.-]/g, ""))
    .refine(
      (v) => v === "" || new RegExp(`^\\d{${length}}$`).test(v),
      `${label} harus ${length} digit.`,
    )
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal YYYY-MM-DD.")
  .nullable()
  .optional();
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ""))
  .refine((v) => v === "" || /^(\+62|62|0)8\d{7,12}$/.test(v), "Nomor HP tidak valid (08…).")
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();
// Rentang 1950–2100 dicek di service hanya untuk baris baru/tahun yang diubah (ONB-D3): baris lama hasil import
// yang tahunnya janggal tidak boleh mengunci penyimpanan.
const year = z
  .number({ error: "Tahun harus 4 digit antara 1950–2100." })
  .int("Tahun harus 4 digit antara 1950–2100.")
  .nullable()
  .optional();

export const personalSectionSchema = z
  .object({
    fullName: text(150),
    gender: genderSchema.nullable().optional(),
    birthPlace: text(100),
    birthDate: isoDate,
    ktpNumber: digits(16, "NIK KTP"),
    kkNumber: digits(16, "Nomor KK"),
    religion: religionSchema.nullable().optional(),
    maritalStatus: maritalStatusSchema.nullable().optional(),
    ktpAddress: text(500),
    ktpVillage: text(100),
    ktpDistrict: text(100),
    ktpCity: text(100),
    ktpProvince: text(100),
    domicileAddress: text(500),
    domicileVillage: text(100),
    domicileDistrict: text(100),
    domicileCity: text(100),
    domicileProvince: text(100),
    originCity: text(100),
    ethnicity: text(50),
    bloodType: z
      .string()
      .trim()
      // Minus Unicode/en dash/em dash (keyboard HP) dianggap "-".
      .transform((v) =>
        v
          .toUpperCase()
          .replace(/\s+/g, "")
          .replace(/[\u2212\u2013\u2014]/g, "-"),
      )
      .refine(
        (v) => v === "" || isBloodTypeValue(v),
        'Golongan darah: A, B, AB, atau O (boleh + / -), atau pilih "Belum tahu".',
      )
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .optional(),
    phoneNumber: phone,
    npwpNumber: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s.-]/g, ""))
      .refine((v) => v === "" || /^\d{15,16}$/.test(v), "NPWP 15 atau 16 digit.")
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .optional(),
    npwpAbsent: z.boolean().optional(),
    bpjsEmploymentNumber: text(20),
    bpjsEmploymentAbsent: z.boolean().optional(),
    bpjsHealthNumber: text(20),
    bpjsHealthAbsent: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    const pairs = [
      ["npwpNumber", "npwpAbsent"],
      ["bpjsEmploymentNumber", "bpjsEmploymentAbsent"],
      ["bpjsHealthNumber", "bpjsHealthAbsent"],
    ] as const;
    for (const [number, absent] of pairs) {
      if (v[number] && v[absent]) {
        ctx.addIssue({
          code: "custom",
          path: [absent],
          message: "Isi nomor ATAU centang 'belum punya', tidak keduanya.",
        });
      }
    }
  });
export type PersonalSection = z.input<typeof personalSectionSchema>;

const emergencyContact1Shape = { name: text(150), relationship: text(50), phone };
/** Pengajuan ubah data ESS hanya mengenal kontak darurat 1 (nama/hubungan/HP); kolom W1b dibuang. */
export const emergencyChangeSchema = z.object(emergencyContact1Shape);

export const emergencySectionSchema = z
  .object({
    ...emergencyContact1Shape,
    address: text(500),
    contact2Name: text(150),
    contact2Relationship: text(50),
    contact2Phone: phone,
    contact2Address: text(500),
  })
  .superRefine((v, ctx) => {
    if (
      ![v.contact2Name, v.contact2Relationship, v.contact2Phone, v.contact2Address].some(
        (x) => x != null && x !== "",
      )
    )
      return;
    for (const field of ["contact2Name", "contact2Phone"] as const) {
      if (v[field] == null || v[field] === "")
        ctx.addIssue({
          code: "custom",
          path: [field],
          message:
            field === "contact2Name"
              ? "Nama kontak darurat 2 wajib diisi."
              : "No. HP kontak darurat 2 wajib diisi.",
        });
    }
  });
export type EmergencySection = z.input<typeof emergencySectionSchema>;

const familyMemberBaseShape = {
  id: z.uuid().optional(),
  name: z.string().trim().min(1, "Nama wajib diisi.").max(150),
  relationship: familyRelationshipSchema,
  birthDate: isoDate,
  phoneNumber: phone,
};
/**
 * Pengajuan ubah data ESS (keluarga): hanya kolom yang diterapkan `apply()` ESS. Kolom Form ACP W1b
 * (ONB-D5) dibuang supaya pengajuan tidak "disetujui" tanpa pernah ditulis.
 */
export const familyChangeSectionSchema = z.object({
  members: z.array(z.object(familyMemberBaseShape)).max(20),
});

export const familyMemberSchema = z.object({
  ...familyMemberBaseShape,
  gender: genderSchema.nullable().optional(),
  birthPlace: text(100),
  education: text(50),
  occupation: text(100),
  ageAtEntry: z
    .number({ error: "Usia 0–130." })
    .int("Usia 0–130.")
    .min(0, "Usia 0–130.")
    .max(130, "Usia 0–130.")
    .nullable()
    .optional(),
  workAddress: text(500),
  relationDetail: text(30),
  isDeceased: z.boolean().optional(),
});
export const familySectionSchema = z.object({ members: z.array(familyMemberSchema).max(20) });
export type FamilySection = z.input<typeof familySectionSchema>;

export const bankSectionSchema = z.object({
  bankName: text(100),
  accountNumber: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s.-]/g, ""))
    .refine((v) => v === "" || /^\d{6,20}$/.test(v), "Nomor rekening 6–20 digit.")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  accountHolder: text(150),
});
export type BankSection = z.input<typeof bankSectionSchema>;

export const educationEntrySchema = z.object({
  id: z.uuid().optional(),
  level: z.enum(EDUCATION_LEVELS, { error: "Pilih jenjang pendidikan." }),
  schoolName: z.string().trim().min(1, "Nama sekolah/kampus wajib diisi.").max(150),
  major: text(100),
  graduationYear: year,
  entryYear: year,
});
export const trainingEntrySchema = z.object({
  id: z.uuid().optional(),
  trainingField: z.string().trim().min(1, "Bidang pelatihan wajib diisi.").max(150),
  organizer: text(150),
  trainingYear: year,
});
// Urutan tahun (selesai ≥ mulai) dan rentangnya dicek di service hanya untuk baris baru/yang diubah (ONB-D3), bukan di sini:
// baris lama hasil import yang kebetulan terbalik tidak boleh mengunci penyimpanan.
export const workExperienceEntrySchema = z.object({
  id: z.uuid().optional(),
  companyName: z.string().trim().min(1, "Nama perusahaan wajib diisi.").max(150),
  position: z.string().trim().min(1, "Jabatan wajib diisi.").max(100),
  startYear: z
    .number({ error: "Tahun mulai wajib diisi." })
    .int("Tahun mulai harus 4 digit antara 1950–2100."),
  endYear: year,
});
export const professionalSectionSchema = z.object({
  educations: z.array(educationEntrySchema).max(10),
  // Pelatihan/sertifikasi tidak lewat bagian ini (ONB-D7 W2b: bagian `credentials`); server menolak `trainings`.
  workExperiences: z.array(workExperienceEntrySchema).max(30),
});
export type ProfessionalSection = z.input<typeof professionalSectionSchema>;

// ONB-D7 W2b: SIM & sertifikasi (setara Form ACP). Masa berlaku SIM tidak ditanya (K1, D-061 tetap);
// sertifikasi opsional untuk semua karyawan (K3) dan disimpan sebagai baris Pelatihan (nama, nomor, tahun).
export const licenseEntrySchema = z.object({
  type: drivingLicenseTypeSchema,
  number: text(30),
});
export const certificationEntrySchema = z.object({
  id: z.uuid().optional(),
  trainingField: z.string().trim().min(1, "Jenis sertifikasi wajib diisi.").max(150),
  certificateNumber: text(60),
  trainingYear: year,
});
export const credentialsSectionSchema = z.object({
  drivingLicenses: z
    .array(licenseEntrySchema)
    .max(11)
    .refine(
      (list) => new Set(list.map((l) => l.type)).size === list.length,
      "Jenis SIM tidak boleh dobel.",
    ),
  certifications: z.array(certificationEntrySchema).max(30),
});
export type CredentialsSection = z.input<typeof credentialsSectionSchema>;
/** Catatan dokumen SIM per jenis (sama dengan awalan catatan hasil import, mis. "SIM A — …"). */
export const drivingLicenseDocumentNote = (type: DrivingLicenseType) =>
  `SIM ${DRIVING_LICENSE_LABELS[type]}`;

export const ONBOARDING_SECTIONS = [
  "personal",
  "emergency",
  "family",
  "bank",
  "professional",
] as const;
export type OnboardingSection = (typeof ONBOARDING_SECTIONS)[number];
/** Bagian yang disimpan wizard; `credentials` (SIM & sertifikasi) dinilai HR di bawah "Dokumen". */
export const WIZARD_SAVE_SECTIONS = [...ONBOARDING_SECTIONS, "employment", "credentials"] as const;
export type WizardSaveSection = (typeof WIZARD_SAVE_SECTIONS)[number];

// ── Kelengkapan (wajib untuk KIRIM) ────────────────────────────────────────────────────────────

export interface OnboardingSnapshot {
  viaLink?: boolean;
  contractEndDate?: string | null;
  personal: {
    fullName?: string | null;
    gender?: string | null;
    birthPlace?: string | null;
    birthDate?: string | null;
    ktpNumber?: string | null;
    kkNumber?: string | null;
    religion?: string | null;
    maritalStatus?: MaritalStatusValue | null;
    ktpAddress?: string | null;
    ktpVillage?: string | null;
    ktpDistrict?: string | null;
    ktpCity?: string | null;
    ktpProvince?: string | null;
    domicileAddress?: string | null;
    domicileVillage?: string | null;
    domicileDistrict?: string | null;
    domicileCity?: string | null;
    domicileProvince?: string | null;
    originCity?: string | null;
    ethnicity?: string | null;
    bloodType?: string | null;
    phoneNumber?: string | null;
    npwpNumber?: string | null;
    npwpAbsent?: boolean;
    bpjsEmploymentNumber?: string | null;
    bpjsEmploymentAbsent?: boolean;
    bpjsHealthNumber?: string | null;
    bpjsHealthAbsent?: boolean;
  };
  emergency: {
    name?: string | null;
    relationship?: string | null;
    phone?: string | null;
    address?: string | null;
  };
  family: {
    name: string;
    relationship: FamilyRelationshipValue;
    gender?: string | null;
    birthPlace?: string | null;
    birthDate?: string | null;
    education?: string | null;
    occupation?: string | null;
    ageAtEntry?: number | null;
    isDeceased?: boolean;
    relationDetail?: string | null;
  }[];
  bank: { bankName?: string | null; accountNumber?: string | null; accountHolder?: string | null };
  educations: { level: string; schoolName: string; entryYear?: number | null }[];
  documents: DocumentType[];
  hasPhoto: boolean;
}

export interface MissingItem {
  section: OnboardingSection | "employment" | "documents";
  field: string;
  message: string;
}

const PERSONAL_SUBMIT_REQUIRED: [keyof OnboardingSnapshot["personal"], string][] = [
  ["fullName", "Nama lengkap"],
  ["gender", "Jenis kelamin"],
  ["birthPlace", "Tempat lahir"],
  ["birthDate", "Tanggal lahir"],
  ["ktpNumber", "NIK KTP"],
  ["religion", "Agama"],
  ["maritalStatus", "Status perkawinan"],
  ["ktpAddress", "Alamat KTP"],
  ["ktpVillage", "Kelurahan/desa (alamat KTP)"],
  ["ktpDistrict", "Kecamatan (alamat KTP)"],
  ["ktpCity", "Kabupaten/kota (alamat KTP)"],
  ["ktpProvince", "Provinsi (alamat KTP)"],
  ["domicileAddress", "Alamat domisili"],
  ["domicileVillage", "Kelurahan/desa (alamat domisili)"],
  ["domicileDistrict", "Kecamatan (alamat domisili)"],
  ["domicileCity", "Kabupaten/kota (alamat domisili)"],
  ["domicileProvince", "Provinsi (alamat domisili)"],
  ["phoneNumber", "No. HP"],
  ["ethnicity", "Suku"],
  ["bloodType", "Golongan darah"],
];

// Syarat setuju HR (ONB-D4): kolom yang tetap ditanyakan wizard dan sudah wajib sebelum W1a. Sengaja LEBIH
// LONGGAR dari aturan lama: No. KK, kota asal, dan status BPJS TK/Kes tidak lagi wajib karena Form ACP tidak
// menanyakannya (G2; dikonfirmasi pengguna 07-12). Kolom baru W1a (suku, gol. darah, wilayah) hanya syarat kirim,
// supaya kiriman lama tidak gagal disetujui.
const PERSONAL_APPROVE_REQUIRED: [keyof OnboardingSnapshot["personal"], string][] = [
  ["fullName", "Nama lengkap"],
  ["gender", "Jenis kelamin"],
  ["birthPlace", "Tempat lahir"],
  ["birthDate", "Tanggal lahir"],
  ["ktpNumber", "NIK KTP"],
  ["religion", "Agama"],
  ["maritalStatus", "Status perkawinan"],
  ["ktpAddress", "Alamat KTP"],
  ["domicileAddress", "Alamat domisili"],
  ["phoneNumber", "No. HP"],
];

// ── Profil isian per kelompok status kepegawaian (ONB-D10, design §17.2) ──────────────────────

const EXTERNAL_PERSONAL_APPROVE: [keyof OnboardingSnapshot["personal"], string][] =
  PERSONAL_APPROVE_REQUIRED.filter(([field]) => field !== "religion" && field !== "maritalStatus");
const EXTERNAL_PERSONAL_SUBMIT: [keyof OnboardingSnapshot["personal"], string][] =
  PERSONAL_SUBMIT_REQUIRED.filter(
    ([field]) => !["religion", "maritalStatus", "ethnicity", "bloodType"].includes(field),
  );

export interface OnboardingProfile {
  group: EmploymentCategoryGroup;
  /** Bagian data yang tampil & boleh disimpan; bagian lain ditolak API (422 SECTION_NOT_APPLICABLE). */
  sections: readonly OnboardingSection[];
  /** SIM & sertifikasi di langkah Dokumen. */
  credentials: boolean;
  /** Alamat KD1 & kontak darurat 2. */
  emergencyDetail: boolean;
  /** NPWP & BPJS (nomor dan kartunya). */
  taxIds: boolean;
  /** Pendaftar link wajib mengisi tanggal berakhir kontrak (ONB-D12). */
  contractEndDate: boolean;
  personalSubmit: readonly [keyof OnboardingSnapshot["personal"], string][];
  personalApprove: readonly [keyof OnboardingSnapshot["personal"], string][];
  requiredDocuments: readonly DocumentType[];
  /** null = semua jenis boleh diunggah. */
  allowedDocuments: readonly DocumentType[] | null;
}

const INTERNAL_PROFILE: Omit<OnboardingProfile, "group"> = {
  sections: ONBOARDING_SECTIONS,
  credentials: true,
  emergencyDetail: true,
  taxIds: true,
  contractEndDate: false,
  personalSubmit: PERSONAL_SUBMIT_REQUIRED,
  personalApprove: PERSONAL_APPROVE_REQUIRED,
  requiredDocuments: REQUIRED_DOCUMENTS,
  allowedDocuments: null,
};

export const ONBOARDING_PROFILES: Record<EmploymentCategoryGroup, OnboardingProfile> = {
  INTERNAL: { group: "INTERNAL", ...INTERNAL_PROFILE },
  // Isi sama dengan internal; profil terpisah supaya bisa berbeda nanti.
  INTERNSHIP: { group: "INTERNSHIP", ...INTERNAL_PROFILE },
  EXTERNAL: {
    group: "EXTERNAL",
    sections: ["personal", "emergency"],
    credentials: false,
    emergencyDetail: false,
    taxIds: false,
    contractEndDate: true,
    personalSubmit: EXTERNAL_PERSONAL_SUBMIT,
    personalApprove: EXTERNAL_PERSONAL_APPROVE,
    requiredDocuments: ["KTP"],
    allowedDocuments: ["KTP"],
  },
};

/** Kelompok dari kategori status; status tanpa kategori = INTERNAL (profil terlengkap). */
export function onboardingGroupOf(
  category: EmploymentCategory | null | undefined,
): EmploymentCategoryGroup {
  if (!category) return "INTERNAL";
  const found = (Object.keys(CATEGORIES_BY_GROUP) as EmploymentCategoryGroup[]).find((group) =>
    CATEGORIES_BY_GROUP[group].includes(category),
  );
  return found ?? "INTERNAL";
}

/**
 * Bagian data + Dokumen yang berlaku untuk profil (langkah wizard, catatan revisi, review).
 * Kepegawaian hanya untuk calon yang daftar lewat link (ONB-D12).
 */
export const profileCovers = (profile: OnboardingProfile, section: string, viaLink = false) =>
  section === "documents" ||
  (section === "employment" ? viaLink : (profile.sections as readonly string[]).includes(section));

/** Field Pribadi yang ditanyakan untuk profil ini. */
export const profileAsks = (
  profile: OnboardingProfile,
  field: keyof OnboardingSnapshot["personal"],
) => profile.personalSubmit.some(([key]) => key === field);

export function onboardingCompleteness(
  s: OnboardingSnapshot,
  options: {
    stage?: "submit" | "approve";
    /** Mode calon: data suami/istri saat tidak menikah ikut dilaporkan (ONB-D5). */
    candidate?: boolean;
    /** ONB-D10: kelompok status calon; default INTERNAL. */
    group?: EmploymentCategoryGroup;
  } = {},
): MissingItem[] {
  const missing: MissingItem[] = [];
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  const stage = options.stage ?? "submit";
  const profile = ONBOARDING_PROFILES[options.group ?? "INTERNAL"];
  if (s.viaLink && profile.contractEndDate && !s.contractEndDate)
    missing.push({
      section: "employment",
      field: "contractEndDate",
      message: "Tanggal berakhir kontrak wajib diisi.",
    });
  const has = (section: OnboardingSection) => profile.sections.includes(section);
  const requiredPersonal = stage === "approve" ? profile.personalApprove : profile.personalSubmit;
  for (const [field, label] of requiredPersonal) {
    if (empty(s.personal[field]))
      missing.push({ section: "personal", field, message: `${label} wajib diisi.` });
  }
  if (!s.hasPhoto)
    missing.push({ section: "personal", field: "photo", message: "Foto profil wajib diunggah." });
  const optionalNumbers = [
    ["npwpNumber", "npwpAbsent", "NPWP"],
    // G2 (W1a): nomor/status BPJS TK/Kes tidak ditanyakan wizard lagi (ikut Form ACP) → tidak wajib di kirim
    // maupun setuju.
  ] as const;
  for (const [number, absent, label] of profile.taxIds ? optionalNumbers : []) {
    if (empty(s.personal[number]) && !s.personal[absent]) {
      missing.push({
        section: "personal",
        field: number,
        message: `${label}: isi nomor atau centang "belum punya".`,
      });
    }
  }
  if (empty(s.emergency.name))
    missing.push({
      section: "emergency",
      field: "name",
      message: "Nama kontak darurat wajib diisi.",
    });
  if (empty(s.emergency.relationship))
    missing.push({
      section: "emergency",
      field: "relationship",
      message: "Hubungan kontak darurat wajib diisi.",
    });
  if (empty(s.emergency.phone))
    missing.push({
      section: "emergency",
      field: "phone",
      message: "No. HP kontak darurat wajib diisi.",
    });
  if (stage === "submit" && profile.emergencyDetail && empty(s.emergency.address))
    missing.push({
      section: "emergency",
      field: "address",
      message: "Alamat kontak darurat wajib diisi.",
    });
  if (
    has("family") &&
    stage === "approve" &&
    s.personal.maritalStatus === "MARRIED" &&
    !s.family.some((m) => m.relationship === "SPOUSE")
  ) {
    missing.push({
      section: "family",
      field: "spouse",
      message: "Data suami/istri wajib diisi (status menikah).",
    });
  }
  if (has("family") && stage === "submit") {
    const requiredParent = (
      relationship: "FATHER" | "MOTHER",
      field: "father" | "mother",
      label: string,
    ) => {
      const parent = s.family.find((m) => m.relationship === relationship);
      if (!parent) {
        missing.push({ section: "family", field, message: `Data ${label} wajib diisi.` });
        return;
      }
      if (empty(parent.name))
        missing.push({
          section: "family",
          field: `${field}.name`,
          message: `Nama ${label} wajib diisi.`,
        });
      if (!parent.isDeceased) {
        for (const [key, caption] of [
          ["ageAtEntry", "Usia"],
          ["education", "Pendidikan"],
          ["occupation", "Pekerjaan"],
        ] as const) {
          if (empty(parent[key]))
            missing.push({
              section: "family",
              field: `${field}.${key}`,
              message: `${caption} ${label} wajib diisi.`,
            });
        }
      }
    };
    requiredParent("FATHER", "father", "ayah");
    requiredParent("MOTHER", "mother", "ibu");
    if (s.personal.maritalStatus === "MARRIED") {
      const spouse = s.family.find((m) => m.relationship === "SPOUSE");
      if (!spouse)
        missing.push({
          section: "family",
          field: "spouse",
          message: "Data suami/istri wajib diisi (status menikah).",
        });
      else {
        const spouseFields = [
          ["name", "Nama"],
          ["gender", "Jenis kelamin"],
          ["birthPlace", "Tempat lahir"],
          ["birthDate", "Tanggal lahir"],
          ["occupation", "Pekerjaan"],
        ] as const;
        // Sama dengan orang tua/anak/saudara: suami/istri yang sudah meninggal cukup namanya.
        for (const [key, caption] of spouse.isDeceased ? spouseFields.slice(0, 1) : spouseFields)
          if (empty(spouse[key]))
            missing.push({
              section: "family",
              field: `spouse.${key}`,
              message: `${caption} suami/istri wajib diisi.`,
            });
      }
    } else if (options.candidate && s.family.some((m) => m.relationship === "SPOUSE")) {
      // ONB-D5: calon tidak menikah tidak boleh mengirim data suami/istri (mode lengkapi: data import tetap).
      missing.push({
        section: "family",
        field: "spouse",
        message:
          "Ada data suami/istri, padahal status perkawinan bukan menikah. Hapus atau ubah status.",
      });
    }
    for (const [index, member] of s.family.entries()) {
      // Sama dengan orang tua: anggota yang sudah meninggal (mis. import "Alm.") tidak ditanyai usia dst.
      if (member.isDeceased) continue;
      const requireFields =
        member.relationship === "CHILD"
          ? ([
              ["gender", "Jenis kelamin"],
              ["birthPlace", "Tempat lahir"],
              ["birthDate", "Tanggal lahir"],
              ["education", "Pendidikan"],
            ] as const)
          : member.relationship === "SIBLING"
            ? ([
                ["relationDetail", "Keterangan hubungan"],
                ["ageAtEntry", "Usia"],
                ["education", "Pendidikan"],
                ["occupation", "Pekerjaan"],
              ] as const)
            : [];
      for (const [key, caption] of requireFields)
        if (empty(member[key]))
          missing.push({
            section: "family",
            field: `members.${index}.${key}`,
            message: `${caption} ${member.relationship === "CHILD" ? "anak" : "saudara"} ${member.name} wajib diisi.`,
          });
    }
  }
  if (has("bank")) {
    if (empty(s.bank.bankName))
      missing.push({ section: "bank", field: "bankName", message: "Nama bank wajib diisi." });
    if (empty(s.bank.accountNumber))
      missing.push({
        section: "bank",
        field: "accountNumber",
        message: "Nomor rekening wajib diisi.",
      });
    if (empty(s.bank.accountHolder))
      missing.push({
        section: "bank",
        field: "accountHolder",
        message: "Nama pemilik rekening wajib diisi.",
      });
  }
  if (has("professional") && s.educations.length === 0) {
    missing.push({
      section: "professional",
      field: "education",
      message: "Pendidikan terakhir wajib diisi.",
    });
  }
  const docs = new Set(s.documents);
  const required = [...profile.requiredDocuments];
  if (profile.taxIds && !empty(s.personal.npwpNumber)) required.push("NPWP");
  // Kartu BPJS: tidak menghalangi KIRIM (nomor tidak lagi ditanyakan wizard, jadi karyawan tidak bisa melihat
  // atau mengosongkan nomor dari import/draf lama), tetapi tetap wajib saat SETUJU bila nomornya ada (aturan lama
  // dipertahankan; HR bisa minta revisi dokumen atau mengunggahnya sendiri).
  if (profile.taxIds && stage === "approve") {
    if (!empty(s.personal.bpjsEmploymentNumber)) required.push("BPJS_EMPLOYMENT");
    if (!empty(s.personal.bpjsHealthNumber)) required.push("BPJS_HEALTH");
  }
  for (const type of required) {
    if (!docs.has(type)) {
      missing.push({
        section: "documents",
        field: type,
        message: `${DOCUMENT_TYPE_LABELS[type]} wajib diunggah.`,
      });
    }
  }
  return missing;
}

/** Jenjang pendidikan diurutkan dari tertinggi (untuk tampilan "pendidikan terakhir"). */
export const EDUCATION_RANK = Object.fromEntries(EDUCATION_LEVELS.map((level, i) => [level, i]));
