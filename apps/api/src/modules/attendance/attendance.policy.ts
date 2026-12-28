import { ROLE } from "@hris/shared";
import {
  type Actor,
  hasPermission,
  isApprover,
  isHiddenEmployee,
  isInCompanyScope,
} from "../../core/access/index.ts";

// Time Management (PLAN §4.3, desain time-management.md §9). Keputusan murni; data target dari pemanggil.

const isSa = (actor: Actor) => actor.role === ROLE.SUPER_ADMIN;
const isHr = (actor: Actor) => actor.role === ROLE.HR_ADMIN;
/** IAM-D3: HR atas karyawan tertentu = PT dalam cakupan DAN karyawan tidak tersembunyi (Head Office). */
const hrOfEmployee = (actor: Actor, target: { companyId: string; employeeId: string }) =>
  isHr(actor) &&
  actor.companyIds !== null &&
  isInCompanyScope(actor, { companyId: target.companyId, employeeId: target.employeeId });

// Kalender libur: SA kelola; semua akun melihat (PLAN §4.3 "Kalender libur").
export const canReadHolidays = (actor: Actor) => actor.accountId.length > 0;
export const canManageHolidays = (actor: Actor) => isSa(actor);

// Pengaturan Time Management: SA ubah; semua akun membaca (zona waktu jam shift dipakai semua layar).
export const canReadTimeSettings = (actor: Actor) => actor.accountId.length > 0;
export const canManageTimeSettings = (actor: Actor) => isSa(actor);

// ── Roster (D-069, desain §9) ───────────────────────────────────────────────────
/** Kelola shift, pola, crew, grid, import roster untuk PT tertentu: SA semua; HR PT ditugaskan. */
export function canManageRoster(actor: Actor, companyId: string): boolean {
  if (isSa(actor)) return true;
  return isHr(actor) && (actor.companyIds?.has(companyId) ?? false);
}

/** TM-D110: pindah / keluar crew oleh SA langsung berlaku; HR tetap lewat persetujuan (TM-D24). */
export const canMoveCrewDirectly = (actor: Actor) => isSa(actor);

/** TM-D1: atur lokasi absen per karyawan PT tertentu: SA semua; HR PT ditugaskan (sama dengan kelola roster). */
export function canManageAttendanceLocation(actor: Actor, companyId: string): boolean {
  return canManageRoster(actor, companyId);
}

/** Lihat master roster (shift, pola, crew) PT: SA, HR PT-nya, MANAGER & karyawan PT tempat ia terdaftar. */
export function canViewRosterSetup(actor: Actor, companyId: string): boolean {
  if (isSa(actor)) return true;
  return actor.companyIds?.has(companyId) ?? false;
}

export interface RosterTarget {
  employeeId: string;
  companyId: string;
  managerId: string | null;
}

/**
 * Lihat roster/absen seorang karyawan: SA; HR PT-nya; karyawan sendiri; atasan langsungnya apa pun role
 * akunnya (ORG-D9 — konteks memutuskan pengajuan bawahan). Grid/daftar tim tetap khusus MANAGER.
 */
export function canViewEmployeeRoster(actor: Actor, target: RosterTarget): boolean {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (isSa(actor)) return true;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return true;
  if (hrOfEmployee(actor, target)) return true;
  return actor.employeeId !== null && target.managerId === actor.employeeId;
}

/**
 * TM-D13 Fase B: verifikasi Alpha — atasan karyawan (snapshot hari absen); SA; HR PT-nya (karyawan tanpa
 * atasan / atasan berhalangan). Karyawan tidak memverifikasi Alpha-nya sendiri.
 */
export function canVerifyAlpha(
  actor: Actor,
  target: { employeeId: string; companyId: string; managerEmployeeId: string | null },
): boolean {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return false;
  if (isSa(actor)) return true;
  if (hrOfEmployee(actor, target)) return true;
  return actor.employeeId !== null && target.managerEmployeeId === actor.employeeId;
}

/** Antrean verifikasi Alpha: SA, HR, atau atasan (MANAGER / akun yang punya bawahan langsung, ORG-D9). */
export const canViewAlphaVerifications = (actor: Actor) =>
  isSa(actor) || isHr(actor) || isApprover(actor);

/** Ajukan perubahan roster: karyawan untuk dirinya; MANAGER juga atas nama tim (desain §4.2). */
export function canRequestRosterChange(actor: Actor, target: RosterTarget): boolean {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (actor.employeeId === null) return false;
  if (actor.employeeId === target.employeeId) return true;
  return actor.role === ROLE.MANAGER && target.managerId === actor.employeeId;
}

/**
 * TM-D17: buat/batalkan perintah lembur (SPL) — Atasan langsung karyawan; HR PT-nya; SA. Tidak untuk diri
 * sendiri (kecuali SA).
 */
export function canOrderOvertime(actor: Actor, target: RosterTarget): boolean {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (isSa(actor)) return true;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return false;
  if (hrOfEmployee(actor, target)) return true;
  return actor.employeeId !== null && target.managerId === actor.employeeId;
}

/** SPL susulan (sudah dijalani): HR PT & SA saja; atasan hanya sebelum dijalani (Q1 opsi B, 2026-10-26). */
export function canOrderOvertimeRetroactive(actor: Actor, companyId: string): boolean {
  if (isSa(actor)) return true;
  return isHr(actor) && (actor.companyIds?.has(companyId) ?? false);
}

// ── TM-D6 lembur & biaya / TM-D7 istirahat ─────────────────────────────────────
/** Rupiah per orang & tabel upah grade: SA; HR ber-grant `labor.cost.read` (PT dicek pemanggil). */
export const canSeeLaborCost = (actor: Actor) =>
  isSa(actor) || (isHr(actor) && hasPermission(actor, "labor.cost.read"));
/** Ubah upah grade: SA saja. */
export const canManageGradeWages = (actor: Actor) => isSa(actor);
/** Lokasi wajib absen istirahat: SA + HR (sama dengan pengaturan lokasi absen). */
export const canManageBreakLocations = (actor: Actor) => isSa(actor) || isHr(actor);
/** Atasan melihat TOTAL rupiah lembur timnya per bulan (bukan per orang). */
export const canSeeTeamCostTotal = (actor: Actor) =>
  actor.role === ROLE.MANAGER && actor.employeeId !== null;

/** Audit 4: HR tidak boleh mengubah lokasi absennya sendiri; SA dikecualikan. */
export function canSetEmployeeAttendanceLocation(actor: Actor, target: RosterTarget): boolean {
  return (
    canManageAttendanceLocation(actor, target.companyId) &&
    !isHiddenEmployee(actor, target.employeeId) &&
    !(isHr(actor) && actor.employeeId === target.employeeId)
  );
}

/** Sel ber-crew tetap melalui ROSTER_EDIT; larangan diri sendiri hanya untuk penerapan langsung. */
export function canApplyRosterCell(
  actor: Actor,
  companyId: string,
  employeeId: string,
  hasCrew: boolean,
): boolean {
  return (
    canManageRoster(actor, companyId) &&
    !isHiddenEmployee(actor, employeeId) &&
    (hasCrew || !(isHr(actor) && actor.employeeId === employeeId))
  );
}

/** ORG-D9: antrean "Perlu keputusan" absen: SA, HR, atasan (role apa pun yang punya bawahan langsung). */
export const canListAttendanceInbox = (actor: Actor) =>
  isSa(actor) || isHr(actor) || isApprover(actor);

/** Data Absen Harian (semua hari tim) hanya untuk operator HR/SA dan MANAGER yang terhubung ke karyawan. */
export const canListAttendanceDays = (actor: Actor) =>
  isSa(actor) || isHr(actor) || (actor.role === ROLE.MANAGER && actor.employeeId !== null);

/** Cakupan rekap HR/atasan, tanpa pengecualian layanan diri dari canViewEmployeeRoster. */
export function canListEmployeeAttendanceDays(actor: Actor, target: RosterTarget): boolean {
  if (isSa(actor)) return true;
  if (isHr(actor)) return hrOfEmployee(actor, target);
  return (
    actor.role === ROLE.MANAGER &&
    actor.employeeId !== null &&
    target.managerId === actor.employeeId
  );
}

/**
 * TM-D31 (Q1-B): ekspor Excel data absen. SA semua PT; HR hanya PT yang ditugaskan; MANAGER tertaut karyawan
 * (baris dibatasi bawahan langsung oleh service); lainnya ditolak. `companyId` diisi → wajib dalam cakupan.
 */
export function canExportAttendance(actor: Actor, companyId?: string): boolean {
  if (isSa(actor)) return true;
  const inScope = companyId === undefined || (actor.companyIds?.has(companyId) ?? false);
  if (isHr(actor)) return inScope;
  return actor.role === ROLE.MANAGER && actor.employeeId !== null && inScope;
}

/**
 * TM-D33: Data Absen Harian tampilan "Per karyawan" — cakupan sama persis dengan `listDays` scope=all. SA semua
 * PT; HR hanya PT yang ditugaskan (`companyId` di luar cakupan → tolak); MANAGER tertaut karyawan (baris
 * dibatasi bawahan langsung oleh service, `companyId` hanya menyaring); lainnya ditolak.
 */
export function canListAttendancePeople(actor: Actor, companyId?: string): boolean {
  if (isSa(actor)) return true;
  if (isHr(actor)) return companyId === undefined || (actor.companyIds?.has(companyId) ?? false);
  return actor.role === ROLE.MANAGER && actor.employeeId !== null;
}
