import { z } from "zod";
import { employmentCategorySchema } from "./employee.ts";

// D-049: input kelola master data organisasi — dipakai API (validasi body) & web (form) dengan aturan sama.

export const MASTER_DATA_KINDS = [
  "companies",
  "departments",
  "positions",
  "employment-statuses",
  "grades",
  "work-locations",
  // EMP-D6: Homebase / Point of Hire.
  "homebases",
] as const;
export const masterDataKindSchema = z.enum(MASTER_DATA_KINDS);
export type MasterDataKind = z.infer<typeof masterDataKindSchema>;

export const MASTER_DATA_LABELS: Record<MasterDataKind, string> = {
  companies: "Perusahaan",
  // D-050: tabel/API "departments" menyimpan semua unit organisasi (Direktorat … Seksi).
  departments: "Unit organisasi",
  positions: "Jabatan",
  "employment-statuses": "Status kepegawaian",
  grades: "Grade",
  "work-locations": "Site / lokasi kerja",
  homebases: "Homebase (POH)",
};

/** Perusahaan tidak bisa digabung (badan hukum berbeda, D-039). */
export const MERGEABLE_MASTER_DATA: readonly MasterDataKind[] = [
  "departments",
  "positions",
  "employment-statuses",
  "grades",
  "work-locations",
  "homebases",
];

// ── D-050: unit organisasi berjenjang & level jabatan ───────────────────────────

export const ORG_UNIT_TYPES = ["DIRECTORATE", "DIVISION", "DEPARTMENT", "SECTION"] as const;
export const orgUnitTypeSchema = z.enum(ORG_UNIT_TYPES);
export type OrgUnitType = z.infer<typeof orgUnitTypeSchema>;

export const ORG_UNIT_TYPE_LABELS: Record<OrgUnitType, string> = {
  DIRECTORATE: "Direktorat",
  DIVISION: "Divisi",
  DEPARTMENT: "Departemen",
  SECTION: "Seksi",
};

/**
 * Induk yang sah per jenis. Semua jenis boleh tanpa induk (puncak). Departemen boleh langsung di
 * bawah Direktorat (tanpa Divisi); Direktorat boleh di bawah Direktorat (mis. Direktorat Operasional
 * di bawah Direktorat Utama).
 */
export const ORG_UNIT_PARENTS: Record<OrgUnitType, readonly OrgUnitType[]> = {
  DIRECTORATE: ["DIRECTORATE"],
  DIVISION: ["DIRECTORATE"],
  DEPARTMENT: ["DIRECTORATE", "DIVISION"],
  SECTION: ["DIVISION", "DEPARTMENT"],
};

export function canBeChildOf(child: OrgUnitType, parent: OrgUnitType | null): boolean {
  return parent === null || ORG_UNIT_PARENTS[child].includes(parent);
}

/**
 * ORG-D1 (mengubah D-050 (4)): 8 level jabatan bernomor sesuai legenda warna bagan site ACP.
 * Urutan dari puncak ke bawah (L7 Direktur Utama → L1B Helper → L0 Magang) untuk bagan & laporan.
 */
export const POSITION_LEVELS = ["L7", "L6", "L5", "L4", "L3", "L2", "L1A", "L1B", "L0"] as const;
export const positionLevelSchema = z.enum(POSITION_LEVELS);
export type PositionLevel = z.infer<typeof positionLevelSchema>;

export const POSITION_LEVEL_LABELS: Record<PositionLevel, string> = {
  L7: "L7 · Direktur Utama",
  L6: "L6 · Direksi",
  L5: "L5 · KTT",
  L4: "L4 · Superintendent",
  L3: "L3 · Supervisor / Manager",
  L2: "L2 · Foreman",
  L1A: "L1a · Staff / Officer",
  L1B: "L1b · Helper",
  L0: "L0 · Magang",
};

/**
 * ORG-D8 (Grade = Level, langkah cepat): kode level dari file HR ("3A", "1B", "L4", "1").
 * - EXACT: kode sama dengan level bagan (0, 1A, 1B, 2–7; awalan "L"/"Level" boleh).
 * - SUB_LEVEL: 2–7 + huruf (mis. 3A) → dimasukkan ke level angkanya, ditandai (sub-level belum ada).
 * - AMBIGUOUS: "1" tanpa A/B → level tidak diisi (L1A atau L1B?), ditandai.
 * - UNKNOWN: bentuk lain → hanya disimpan sebagai kode HR.
 */
export type HrLevelMatch = "EXACT" | "SUB_LEVEL" | "AMBIGUOUS" | "UNKNOWN";
export interface HrLevelCode {
  /** Kode yang disimpan (huruf besar, tanpa spasi, maks 10). */
  code: string;
  level: PositionLevel | null;
  match: HrLevelMatch;
}

export function parseHrLevelCode(raw: string | null | undefined): HrLevelCode | null {
  const code = (raw ?? "").replace(/\s+/g, "").toUpperCase().slice(0, 10);
  if (!code) return null;
  const core = code.replace(/^(LEVEL|LV|L)/, "");
  const m = /^(\d)([A-Z]?)$/.exec(core);
  if (!m) return { code, level: null, match: "UNKNOWN" };
  const digit = Number(m[1]);
  const letter = m[2] ?? "";
  if (digit === 0 && !letter) return { code, level: "L0", match: "EXACT" };
  if (digit === 1) {
    if (letter === "A") return { code, level: "L1A", match: "EXACT" };
    if (letter === "B") return { code, level: "L1B", match: "EXACT" };
    return { code, level: null, match: letter ? "UNKNOWN" : "AMBIGUOUS" };
  }
  if (digit >= 2 && digit <= 7) {
    const level = `L${digit}` as PositionLevel;
    return { code, level, match: letter ? "SUB_LEVEL" : "EXACT" };
  }
  return { code, level: null, match: "UNKNOWN" };
}

/** ORG-D8: penanda kode HR tampil bila kode tidak sama persis dengan level jabatan. */
export function hrLevelCodeDiffers(code: string | null, level: PositionLevel | null): boolean {
  if (!code) return false;
  const parsed = parseHrLevelCode(code);
  return !(parsed?.match === "EXACT" && parsed.level === level);
}

/** Teks penjelasan penanda kode HR (tooltip detail/header & peringatan Pratinjau import). */
export function hrLevelCodeNote(code: string, level: PositionLevel | null): string {
  const parsed = parseHrLevelCode(code);
  const label = (l: PositionLevel) => POSITION_LEVEL_LABELS[l].split(" · ")[0];
  if (!parsed || parsed.match === "UNKNOWN") return `Kode HR ${code} tidak dikenal sebagai level.`;
  if (parsed.match === "AMBIGUOUS") return `Kode HR ${code} tanpa A/B: L1a atau L1b belum jelas.`;
  if (parsed.match === "SUB_LEVEL" && parsed.level) {
    return `Kode HR ${code} dimasukkan ke ${label(parsed.level)} (sub-level belum ada).`;
  }
  if (parsed.level && level && parsed.level !== level) {
    return `Kode HR ${code} berbeda dengan level jabatan ${label(level)}.`;
  }
  return `Kode HR ${code}.`;
}

export const MASTER_DATA_VIEWS = ["active", "archived", "all"] as const;
export const masterDataViewSchema = z.enum(MASTER_DATA_VIEWS);
export type MasterDataView = z.infer<typeof masterDataViewSchema>;

const name = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Wajib diisi.")
    .max(max, `Maksimal ${max} karakter.`)
    .transform((value) => value.replace(/\s+/g, " "));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Maksimal ${max} karakter.`)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();

// D-045: kode PT ikut di nomor induk karyawan (DD.MM.KODE.NNN) → huruf besar/angka, tanpa titik.
export const companyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,10}$/, "2–10 huruf besar atau angka, tanpa spasi/titik.");

const npwp = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s.-]/g, ""))
  .refine((value) => value === "" || /^\d{15,16}$/.test(value), "NPWP 15 atau 16 digit.")
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

export const companyInputSchema = z.object({
  code: companyCodeSchema,
  name: name(150),
  npwpNumber: npwp,
  address: optionalText(500),
});
export type CompanyInput = z.infer<typeof companyInputSchema>;

// ORG-D5: zona tersimpan di unit; null = ikut induk (akar null = Head Office).
export const ORG_UNIT_ZONES = ["HEAD_OFFICE", "SITE"] as const;
export const orgUnitZoneSchema = z.enum(ORG_UNIT_ZONES);
export type OrgUnitZone = z.infer<typeof orgUnitZoneSchema>;
export const ORG_UNIT_ZONE_LABELS: Record<OrgUnitZone, string> = {
  HEAD_OFFICE: "Head Office",
  SITE: "Site",
};
export const unitZoneInputSchema = z.object({ zone: orgUnitZoneSchema.nullable() });
export type UnitZoneInput = z.infer<typeof unitZoneInputSchema>;

// TM-D47/D52: jumlah tingkat atasan approval cuti/izin per unit; null = ikut induk (akar null = 1).
export const unitApprovalLevelsInputSchema = z.object({
  approvalLevels: z
    .number("Jumlah tingkat harus berupa angka.")
    .int("Jumlah tingkat bilangan bulat.")
    .min(1, "Jumlah tingkat 1–3.")
    .max(3, "Jumlah tingkat 1–3.")
    .nullable(),
});
export type UnitApprovalLevelsInput = z.infer<typeof unitApprovalLevelsInputSchema>;

export const departmentInputSchema = z.object({
  name: name(100),
  /** D-050: jenis unit; tanpa nilai saat tambah = Departemen. */
  unitType: orgUnitTypeSchema.optional(),
  parentId: z.uuid().nullable().optional(),
  /** D-052: PT pemilik; kosong = fungsi korporat / unit lintas grup. */
  companyId: z.uuid().nullable().optional(),
  /** ORG-D5: zona HO/Site; null = ikut induk. */
  zone: orgUnitZoneSchema.nullable().optional(),
});
export type DepartmentInput = z.infer<typeof departmentInputSchema>;

export const positionInputSchema = z.object({
  name: name(100),
  departmentId: z.uuid("Pilih unit organisasi."),
  /** D-050: level jabatan (opsional). */
  level: positionLevelSchema.nullable().optional(),
});
export type PositionInput = z.infer<typeof positionInputSchema>;

export const employmentStatusInputSchema = z.object({
  name: name(50),
  category: employmentCategorySchema.nullable().optional(),
});
export type EmploymentStatusInput = z.infer<typeof employmentStatusInputSchema>;

export const gradeInputSchema = z.object({ name: name(50) });
export type GradeInput = z.infer<typeof gradeInputSchema>;

/** Koordinat Decimal(9,6) (PROMPT §6): maks 6 angka di belakang koma. */
const coordinate = (min: number, max: number, label: string) =>
  z
    .number(`${label} harus berupa angka.`)
    .min(min, `${label} antara ${min} dan ${max}.`)
    .max(max, `${label} antara ${min} dan ${max}.`)
    .refine(
      (value) => Math.abs(value * 1e6 - Math.round(value * 1e6)) < 1e-6,
      "Maksimal 6 angka desimal.",
    )
    .nullable()
    .optional();

// Minimal 1 m (permintaan pemilik projek 2026-10-05, D-049 poin 5).
export const GEOFENCE_RADIUS_MIN = 1;
export const GEOFENCE_RADIUS_MAX = 10_000;

// PLAN §5.4 geofence: angka atau pemilih peta (D-049 poin 5). Latitude, longitude, radius diisi semua atau
// dikosongkan semua (dicek juga oleh API setelah digabung dengan nilai lama pada PATCH).
export const workLocationBaseSchema = z.object({
  name: name(100),
  city: optionalText(100),
  address: optionalText(500),
  latitude: coordinate(-90, 90, "Latitude"),
  longitude: coordinate(-180, 180, "Longitude"),
  radiusM: z
    .number("Radius harus berupa angka.")
    .int("Radius dalam meter bulat.")
    .min(GEOFENCE_RADIUS_MIN, `Radius ${GEOFENCE_RADIUS_MIN}–${GEOFENCE_RADIUS_MAX} m.`)
    .max(GEOFENCE_RADIUS_MAX, `Radius ${GEOFENCE_RADIUS_MIN}–${GEOFENCE_RADIUS_MAX} m.`)
    .nullable()
    .optional(),
  // IAM-D3: penanda Head Office (karyawan di lokasi ini tersembunyi dari akun HR yang dibatasi).
  isHeadOffice: z.boolean().optional(),
});

/** Aturan geofence lengkap-atau-kosong; dipakai form web & API (create, dan PATCH setelah digabung). */
export function geofenceIncomplete(value: {
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  radiusM?: number | null | undefined;
}): boolean {
  const parts = [value.latitude, value.longitude, value.radiusM].map(
    (part) => part !== null && part !== undefined,
  );
  return parts.some(Boolean) && !parts.every(Boolean);
}

export const GEOFENCE_INCOMPLETE_MESSAGE =
  "Isi latitude, longitude, dan radius sekaligus, atau kosongkan ketiganya.";

export const workLocationInputSchema = workLocationBaseSchema.superRefine((value, ctx) => {
  if (geofenceIncomplete(value)) {
    ctx.addIssue({ code: "custom", path: ["latitude"], message: GEOFENCE_INCOMPLETE_MESSAGE });
  }
});
export type WorkLocationInput = z.infer<typeof workLocationInputSchema>;

export const mergeMasterDataInputSchema = z.object({ targetId: z.uuid("Pilih tujuan.") });
export type MergeMasterDataInput = z.infer<typeof mergeMasterDataInputSchema>;

// EMP-D6: Homebase / Point of Hire (POH) — kota/daerah asal rekrut; bukan lokasi kerja (tanpa geofence).
export const homebaseBaseSchema = z.object({
  name: name(100),
  city: optionalText(100),
  province: optionalText(100),
  note: optionalText(500),
});
export const homebaseInputSchema = homebaseBaseSchema;
export type HomebaseInput = z.infer<typeof homebaseInputSchema>;

/**
 * EMP-D6: baris riwayat homebase karyawan. `effectiveFrom` boleh mundur, tidak boleh di masa depan (dicek
 * API dengan tanggal WIB). Satu tanggal berlaku per karyawan hanya satu baris.
 */
export const employeeHomebaseInputSchema = z.object({
  homebaseId: z.uuid("Pilih homebase."),
  effectiveFrom: z.iso.date("Tanggal berlaku tidak valid (YYYY-MM-DD)."),
  decreeNumber: optionalText(60),
  note: optionalText(500),
});
export type EmployeeHomebaseInput = z.infer<typeof employeeHomebaseInputSchema>;

/** EMP-D6: koreksi satu baris riwayat homebase (field yang dikirim saja). */
export const employeeHomebaseUpdateSchema = employeeHomebaseInputSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Tidak ada perubahan yang dikirim.");
export type EmployeeHomebaseUpdate = z.infer<typeof employeeHomebaseUpdateSchema>;
