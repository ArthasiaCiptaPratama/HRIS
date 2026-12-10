import { ROLE } from "@hris/shared";
import { type Actor, isHiddenEmployee } from "../../core/access/index.ts";

// Modul leave (desain time-management.md §9, PLAN §4.3). Keputusan murni; data target dari pemanggil.

const isSa = (actor: Actor) => actor.role === ROLE.SUPER_ADMIN;
const isHr = (actor: Actor) => actor.role === ROLE.HR_ADMIN;
const hrOf = (actor: Actor, companyId: string) =>
  isHr(actor) && (actor.companyIds?.has(companyId) ?? false);

/** Jenis cuti/izin/sakit: semua akun melihat (dipakai form pengajuan cuti karyawan). SA kelola. */
export const canViewLeaveMaster = (actor: Actor) => actor.accountId.length > 0;
export const canManageLeaveMaster = (actor: Actor) => isSa(actor);
/**
 * Halaman Master Cuti (kuota per tahun): SA, HR, MANAGER — tidak untuk karyawan biasa (pemilik projek
 * 2026-10-19). Karyawan tetap melihat saldo & jenis cuti miliknya lewat halaman Cuti.
 */
export const canViewLeaveYears = (actor: Actor) =>
  isSa(actor) || isHr(actor) || actor.role === ROLE.MANAGER;

export interface LeaveTarget {
  employeeId: string;
  companyId: string;
  managerId: string | null;
}

/**
 * Lihat saldo & pengajuan seorang karyawan: SA; HR PT-nya; karyawan sendiri; atasan langsungnya apa pun
 * role akunnya (ORG-D9 — konteks memutuskan cuti bawahan). Daftar cuti tim (scope all) tetap MANAGER.
 */
export function canViewEmployeeLeave(
  actor: Actor,
  target: LeaveTarget,
  /** TM-D48: aktor approver rantai pengajuan ini (dihitung service) — melihat sebelum gilirannya. */
  chainApprover = false,
): boolean {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (isSa(actor)) return true;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return true;
  // IAM-D3: karyawan tersembunyi (Head Office) tidak terlihat HR yang dibatasi.
  if (hrOf(actor, target.companyId) && !isHiddenEmployee(actor, target.employeeId)) return true;
  if (actor.employeeId !== null && target.managerId === actor.employeeId) return true;
  return chainApprover && actor.employeeId !== null;
}

/** TM-D38: lapor cepat "Saya tidak masuk" hanya untuk diri sendiri (akun terhubung ke data karyawan). */
export const canReportAbsence = (actor: Actor, employeeId: string) =>
  canRequestLeave(actor, employeeId);

/**
 * TM-D38/D45: melihat laporan cepat — pemilik, atasan dalam rantai pengaju (`inChain`, dihitung service
 * dari resolver rantai), HR PT-nya, SA. IAM-D3 berlaku untuk semua.
 */
export function canViewLeaveReport(
  actor: Actor,
  target: Pick<LeaveTarget, "employeeId" | "companyId">,
  inChain: boolean,
): boolean {
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (isSa(actor)) return true;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return true;
  if (hrOf(actor, target.companyId)) return true;
  return inChain && actor.employeeId !== null;
}

/**
 * TM-D43 (Q4 Paket A): memilih/mengubah konsekuensi penolakan lapor cepat — HR PT-nya / SA kapan saja,
 * penolak dalam 24 jam (`recentRejecter`, dihitung service). Pemilik tidak pernah (termasuk HR/SA pemilik).
 * Syarat periode terbuka dicek service.
 */
export function canSetRejectConsequence(
  actor: Actor,
  target: Pick<LeaveTarget, "employeeId" | "companyId">,
  recentRejecter: boolean,
): boolean {
  if (isHiddenEmployee(actor, target.employeeId)) return false;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return false;
  if (isSa(actor) || hrOf(actor, target.companyId)) return true;
  return recentRejecter;
}

/** Daftar saldo/pengajuan per PT & penyesuaian/import saldo: SA; HR PT ditugaskan. */
export const canManageBalances = (actor: Actor, companyId: string) =>
  isSa(actor) || hrOf(actor, companyId);

/** Mengajukan cuti/izin/sakit: hanya untuk diri sendiri (akun terhubung ke data karyawan). */
export const canRequestLeave = (actor: Actor, employeeId: string) =>
  actor.employeeId !== null && actor.employeeId === employeeId;

/** Menjalankan pekerjaan harian cuti secara manual (jatah, pelunasan, hangus, cuti bersama). */
export const canRunLeaveJobs = (actor: Actor) => isSa(actor);

/** Audit 4: saldo sendiri tidak boleh diubah lewat jalur HR, SA dikecualikan. */
export function canAdjustBalance(
  actor: Actor,
  target: Pick<LeaveTarget, "employeeId" | "companyId">,
): boolean {
  return (
    canManageBalances(actor, target.companyId) &&
    !isHiddenEmployee(actor, target.employeeId) &&
    !(isHr(actor) && actor.employeeId === target.employeeId)
  );
}

/** TM-D68/D70: mengambil/mengganti foto lokasi cuti — hanya karyawan pemilik pengajuan/laporan. */
export const canSubmitLeaveLocationPhoto = (actor: Actor, employeeId: string) =>
  canRequestLeave(actor, employeeId);

/**
 * TM-D71 (yes eksplisit pengguna 2026-12-03): melihat foto lokasi + koordinat pengajuan = sama dengan
 * lampiran cuti — pemilik, atasan langsung/approver rantai (`chainApprover`, dihitung service), HR PT, SA;
 * IAM-D3 berlaku. Setiap tampilan diaudit oleh service.
 */
export const canViewLeaveLocationPhoto = (
  actor: Actor,
  target: LeaveTarget,
  chainApprover = false,
): boolean => canViewEmployeeLeave(actor, target, chainApprover);

/** TM-D71: foto lokasi lapor cepat — sama dengan yang boleh melihat laporannya. */
export const canViewLeaveReportLocationPhoto = (
  actor: Actor,
  target: Pick<LeaveTarget, "employeeId" | "companyId">,
  inChain: boolean,
): boolean => canViewLeaveReport(actor, target, inChain);

/**
 * TM-D84: draf pengajuan cuti — pemilik (akun terhubung karyawan itu) atau SA; HR/atasan/rekan
 * tidak (service membalas 404 agar keberadaan tidak bocor). IAM-D3 berlaku juga untuk SA. Akses SA
 * ke milik orang lain diaudit oleh service.
 */
export function canManageOwnLeaveDraft(actor: Actor, ownerEmployeeId: string): boolean {
  if (isHiddenEmployee(actor, ownerEmployeeId)) return false;
  return isSa(actor) || canRequestLeave(actor, ownerEmployeeId);
}

/** TM-D84: mengirim draf menjadi pengajuan hanya oleh pemiliknya (SA tidak mengajukan atas nama orang). */
export const canSubmitLeaveDraft = (actor: Actor, ownerEmployeeId: string) =>
  !isHiddenEmployee(actor, ownerEmployeeId) && canRequestLeave(actor, ownerEmployeeId);
