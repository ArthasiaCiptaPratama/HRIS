import { z } from "zod";

// D-035/D-038: kategori navigasi "Data Karyawan Aktif". Nilai sama dengan enum Prisma `EmploymentCategory`.
export const EMPLOYMENT_CATEGORIES = [
  "PERMANENT",
  "PROBATION",
  "PKWT",
  "DAILY_WORKER",
  "INTERNSHIP",
  "OUTSOURCING",
  "VENDOR",
] as const;
export const employmentCategorySchema = z.enum(EMPLOYMENT_CATEGORIES);
export type EmploymentCategory = z.infer<typeof employmentCategorySchema>;

export const EMPLOYMENT_CATEGORY_LABELS: Record<EmploymentCategory, string> = {
  PERMANENT: "Karyawan Tetap",
  PROBATION: "Karyawan Percobaan",
  PKWT: "PKWT",
  DAILY_WORKER: "Harian Lepas (THL)",
  INTERNSHIP: "Magang",
  OUTSOURCING: "Outsourcing",
  VENDOR: "Vendor",
};

// D-038: kelompok kategori di sidebar & filter `?group=` (satu sumber untuk API dan web).
export const EMPLOYMENT_CATEGORY_GROUPS = ["INTERNAL", "INTERNSHIP", "EXTERNAL"] as const;
export const employmentCategoryGroupSchema = z.enum(EMPLOYMENT_CATEGORY_GROUPS);
export type EmploymentCategoryGroup = z.infer<typeof employmentCategoryGroupSchema>;

export const CATEGORIES_BY_GROUP: Record<EmploymentCategoryGroup, readonly EmploymentCategory[]> = {
  INTERNAL: ["PERMANENT", "PROBATION", "PKWT", "DAILY_WORKER"],
  INTERNSHIP: ["INTERNSHIP"],
  EXTERNAL: ["OUTSOURCING", "VENDOR"],
};
/** Tenaga eksternal (Outsourcing/Vendor) hanya data: tanpa onboarding (ONB-D13) & tanpa akses aplikasi (IAM-D6). */
export const isExternalCategory = (category: EmploymentCategory | null | undefined) =>
  Boolean(category) && CATEGORIES_BY_GROUP.EXTERNAL.includes(category as EmploymentCategory);
export const EXTERNAL_NO_ACCESS_MESSAGE =
  "Karyawan Outsourcing/Vendor hanya berupa data dan tidak punya akses aplikasi.";
/** EXT-D7: tidak ada jalan memberi karyawan status Outsourcing/Vendor; data lama tetap terbaca. */
export const EXTERNAL_NOT_EMPLOYEE_MESSAGE =
  "Vendor/Outsourcing dicatat di Tenaga Kerja Eksternal, bukan sebagai karyawan.";

// EMP-D13: populasi ekspor/impor — karyawan aktif (tanpa magang) atau peserta magang saja.
export const EMPLOYEE_POPULATIONS = ["EMPLOYEE", "INTERNSHIP"] as const;
export const employeePopulationSchema = z.enum(EMPLOYEE_POPULATIONS);
export type EmployeePopulation = z.infer<typeof employeePopulationSchema>;

// EMP-D14: kelompok lokasi ekspor dari lokasi kerja saat ini — Head Office (`is_head_office`) atau
// Site (lokasi non-HO **atau** tanpa lokasi kerja). Urutan di sini = urutan sheet di workbook.
export const EMPLOYEE_LOCATION_GROUPS = ["HEAD_OFFICE", "SITE"] as const;
export const employeeLocationGroupSchema = z.enum(EMPLOYEE_LOCATION_GROUPS);
export type EmployeeLocationGroup = z.infer<typeof employeeLocationGroupSchema>;
export const EMPLOYEE_LOCATION_GROUP_LABELS: Record<EmployeeLocationGroup, string> = {
  HEAD_OFFICE: "Head Office",
  SITE: "Site",
};

export const EMPLOYMENT_CATEGORY_GROUP_LABELS: Record<EmploymentCategoryGroup, string> = {
  INTERNAL: "Karyawan Internal",
  INTERNSHIP: "Program Magang",
  EXTERNAL: "Tenaga Kerja Eksternal",
};

// D-035: alasan pegawai dinonaktifkan. Nilai sama dengan enum Prisma `EmployeeExitReason`.
export const EXIT_REASONS = [
  "RESIGNATION",
  "TERMINATION",
  "CONTRACT_ENDED",
  "PROBATION_FAILED",
  "RETIREMENT",
  "DECEASED",
  "OTHER",
] as const;
export const exitReasonSchema = z.enum(EXIT_REASONS);
export type ExitReason = z.infer<typeof exitReasonSchema>;

export const EXIT_REASON_LABELS: Record<ExitReason, string> = {
  RESIGNATION: "Mengundurkan diri",
  TERMINATION: "PHK",
  CONTRACT_ENDED: "Kontrak berakhir",
  PROBATION_FAILED: "Tidak lulus masa percobaan",
  RETIREMENT: "Pensiun",
  DECEASED: "Meninggal dunia",
  OTHER: "Lainnya",
};

export const EMPLOYMENT_CHANGE_TYPES = [
  "HIRED",
  "STATUS_CHANGED",
  "CONTRACT_STAGE_CHANGED",
  "POSITION_CHANGED",
  "DEACTIVATED",
  "REACTIVATED",
  "COMPANY_CHANGED",
] as const;
export const employmentChangeTypeSchema = z.enum(EMPLOYMENT_CHANGE_TYPES);
export type EmploymentChangeType = z.infer<typeof employmentChangeTypeSchema>;

export const EMPLOYMENT_CHANGE_LABELS: Record<EmploymentChangeType, string> = {
  HIRED: "Mulai bekerja",
  STATUS_CHANGED: "Ubah status kepegawaian",
  CONTRACT_STAGE_CHANGED: "Pindah tahap kontrak",
  POSITION_CHANGED: "Ubah jabatan",
  DEACTIVATED: "Dinonaktifkan",
  REACTIVATED: "Diaktifkan kembali",
  COMPANY_CHANGED: "Pindah perusahaan",
};

export const GENDERS = ["MALE", "FEMALE"] as const;
export const genderSchema = z.enum(GENDERS);
export type Gender = z.infer<typeof genderSchema>;
export const GENDER_LABELS: Record<Gender, string> = { MALE: "Laki-laki", FEMALE: "Perempuan" };

export const EMPLOYEE_SORT_FIELDS = [
  "fullName",
  "employeeNumber",
  "joinDate",
  "endDate",
  "contractStage",
  "contractEndDate",
  // Opsi C daftar THL (2026-11-26): bulan berturut ≥ 21 hari hadir; dihitung, diurutkan di memori API.
  "thlStreak",
] as const;
export type EmployeeSortField = (typeof EMPLOYEE_SORT_FIELDS)[number];

// D-041: status PTKP. Nilai sama dengan enum Prisma `PtkpStatus` (TK0 = "TK/0").
export const PTKP_STATUSES = ["TK0", "TK1", "TK2", "TK3", "K0", "K1", "K2", "K3"] as const;
export const ptkpStatusSchema = z.enum(PTKP_STATUSES);
export type PtkpStatus = z.infer<typeof ptkpStatusSchema>;
export const PTKP_LABELS: Record<PtkpStatus, string> = {
  TK0: "TK/0",
  TK1: "TK/1",
  TK2: "TK/2",
  TK3: "TK/3",
  K0: "K/0",
  K1: "K/1",
  K2: "K/2",
  K3: "K/3",
};

// D-041: jenjang pendidikan. Nilai sama dengan enum Prisma `EducationLevel`.
export const EDUCATION_LEVELS = [
  "SD",
  "SMP",
  "SMA",
  "D1",
  "D2",
  "D3",
  "D4",
  "S1",
  "S2",
  "S3",
  "OTHER",
] as const;
export const educationLevelSchema = z.enum(EDUCATION_LEVELS);
export type EducationLevel = z.infer<typeof educationLevelSchema>;
export const EDUCATION_LEVEL_LABELS: Record<EducationLevel, string> = {
  SD: "SD",
  SMP: "SMP",
  SMA: "SMA/SMK",
  D1: "D1",
  D2: "D2",
  D3: "D3",
  D4: "D4",
  S1: "S1",
  S2: "S2",
  S3: "S3",
  OTHER: "Lainnya",
};
