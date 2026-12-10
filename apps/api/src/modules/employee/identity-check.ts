import {
  IDENTITY_CHECK_MAX_ATTEMPTS,
  type IdentityCheckInput,
  type IdentityCheckMethod,
  type IdentityCheckState,
} from "@hris/shared";

// EMP-D11 (audit PM T7): karyawan existing yang diundang (APPROVED + completion_required) membuktikan
// identitasnya dengan mengetik ulang NIP atau tanggal lahir sebelum data sensitif tampil. Calon baru
// (portal) tidak diwajibkan: data sensitifnya mereka isi sendiri. Karyawan tanpa NIP dan tanpa tanggal
// lahir juga tidak diwajibkan (tidak ada rujukan untuk dicocokkan) — tidak terkunci.

/**
 * Saklar kunci aplikasi EMP-D11 (env `ONBOARDING_IDENTITY_LOCK`, bawaan menyala). `off` = karyawan existing
 * yang belum verifikasi tetap bisa memakai semua API (mis. absen) — dipakai di staging sampai setelah
 * 16 Des 2026. Verifikasi di dalam wizard (data sensitif hasil import, batas percobaan, kunci HR) tetap berlaku.
 * Calon yang belum disetujui (D-045) tidak terpengaruh.
 */
export function identityLockEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ONBOARDING_IDENTITY_LOCK?.trim().toLowerCase() !== "off";
}

export interface IdentityRow {
  onboardingStatus: string;
  completionRequired: boolean;
  employeeNumber: string | null;
  identityVerifiedAt: Date | null;
  identityCheckFailures: number;
  birthDate: Date | null;
}

export function identityMethods(row: Pick<IdentityRow, "employeeNumber" | "birthDate">) {
  const methods: IdentityCheckMethod[] = [];
  if (row.employeeNumber) methods.push("employeeNumber");
  if (row.birthDate) methods.push("birthDate");
  return methods;
}

/**
 * Metode yang diterima saat ini. Saklar kunci mati (`ONBOARDING_IDENTITY_LOCK=off`): akun belum verifikasi
 * bisa memakai aplikasi, dan NIP terbaca di banyak tempat (detail/daftar, direktori, slip gaji) → bila ada
 * tanggal lahir, hanya tanggal lahir yang diterima. Karyawan yang hanya punya NIP tetap memakai NIP (sisa
 * risiko diterima, EMP-D11 butir 4).
 */
export function allowedIdentityMethods(
  row: Pick<IdentityRow, "employeeNumber" | "birthDate">,
  lockEnabled = identityLockEnabled(),
): IdentityCheckMethod[] {
  const methods = identityMethods(row);
  if (!lockEnabled && methods.includes("birthDate")) return ["birthDate"];
  return methods;
}

/** Verifikasi berlaku untuk akun ini (sudah lolos atau belum). */
export function identityCheckApplies(row: IdentityRow): boolean {
  return (
    row.onboardingStatus === "APPROVED" && row.completionRequired && identityMethods(row).length > 0
  );
}

/** Belum lolos → akun dikunci ke wizard dan data sensitif tidak dikirim. */
export function isIdentityCheckPending(row: IdentityRow): boolean {
  return identityCheckApplies(row) && row.identityVerifiedAt === null;
}

export function isIdentityCheckLocked(row: Pick<IdentityRow, "identityCheckFailures">) {
  return row.identityCheckFailures >= IDENTITY_CHECK_MAX_ATTEMPTS;
}

export function identityStateOf(row: IdentityRow): IdentityCheckState {
  const required = identityCheckApplies(row);
  return {
    required,
    verified: row.identityVerifiedAt !== null,
    locked: required && row.identityVerifiedAt === null && isIdentityCheckLocked(row),
    attemptsLeft: Math.max(0, IDENTITY_CHECK_MAX_ATTEMPTS - row.identityCheckFailures),
    methods: required ? allowedIdentityMethods(row) : [],
  };
}

// Spasi & tanda baca (format otomatis DD.MM.KODE-PT.NNN) diabaikan agar salah ketik pemisah tidak
// menghabiskan jatah percobaan.
const normalizeNumber = (value: string) => value.replace(/[\s.\-/_]+/g, "").toUpperCase();

/** Cocokkan isian dengan data rujukan. Metode yang rujukannya kosong selalu gagal (tidak dibocorkan). */
export function matchesIdentity(
  row: Pick<IdentityRow, "employeeNumber" | "birthDate">,
  input: IdentityCheckInput,
): boolean {
  if ("employeeNumber" in input) {
    return (
      row.employeeNumber !== null &&
      normalizeNumber(row.employeeNumber) === normalizeNumber(input.employeeNumber)
    );
  }
  return row.birthDate !== null && row.birthDate.toISOString().slice(0, 10) === input.birthDate;
}

export const methodOf = (input: IdentityCheckInput): IdentityCheckMethod =>
  "employeeNumber" in input ? "employeeNumber" : "birthDate";
