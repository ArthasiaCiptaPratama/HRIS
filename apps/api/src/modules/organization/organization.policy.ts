import { type PositionLevel, ROLE } from "@hris/shared";
import { type Actor, hasPermission, isInCompanyScope } from "../../core/access/index.ts";

// PLAN §4.3 "Kebijakan": struktur organisasi, jabatan, level, lokasi → 👁 untuk semua role.
export function canReadMasterData(actor: Actor): boolean {
  return actor.accountId.length > 0;
}

// D-049: daftar admin master data (termasuk arsip & jumlah karyawan pemakai) — SA & HR (👁).
export function canViewMasterDataAdmin(actor: Actor): boolean {
  return actor.role === ROLE.SUPER_ADMIN || actor.role === ROLE.HR_ADMIN;
}

// D-049 / PLAN §4.3: tambah, ubah, arsip, pulihkan, hapus, gabungkan master data — SUPER_ADMIN saja
// (bukan hak eksklusif Utama). HR hanya MENAMBAH lewat import (D-042), dijaga di modul employee.
export function canManageMasterData(actor: Actor): boolean {
  return actor.role === ROLE.SUPER_ADMIN;
}

/**
 * ORG-D5: ubah zona HO/Site sebuah unit — SA, atau HR ber-izin `org.structure.manage` untuk unit milik PT
 * cakupannya (pengecualian sempit D-049); unit korporat/tanpa PT hanya SA.
 */
export function canManageUnitZone(actor: Actor, unit: { companyId: string | null }): boolean {
  return canManageOrgStructure(actor, unit.companyId);
}

/**
 * TM-D47: jumlah tingkat atasan approval cuti/izin sebuah unit — sama dengan zona: SA, atau HR ber-izin
 * `org.structure.manage` untuk unit PT cakupannya; unit korporat/tanpa PT hanya SA.
 */
export function canManageUnitApprovalLevels(
  actor: Actor,
  unit: { companyId: string | null },
): boolean {
  return canManageOrgStructure(actor, unit.companyId);
}

/** ORG-D2: struktur PT sendiri untuk HR berizin; korporat hanya SUPER_ADMIN. */
export function canManageOrgStructure(actor: Actor, companyId: string | null): boolean {
  if (actor.role === ROLE.SUPER_ADMIN) return true;
  return (
    actor.role === ROLE.HR_ADMIN &&
    companyId !== null &&
    hasPermission(actor, "org.structure.manage") &&
    // IAM-D3: struktur = tingkat PT; penempatan karyawan tersembunyi ditolak di service.
    isInCompanyScope(actor, { companyId, employeeId: null })
  );
}

/** ORG-D2: Direksi / Direktur Utama remain SA-only even if their unit has a PT. */
export function canManageOrgPost(
  actor: Actor,
  post: { companyId: string | null; level: PositionLevel | null },
): boolean {
  return canManageOrgStructure(
    actor,
    post.level === "L6" || post.level === "L7" ? null : post.companyId,
  );
}
