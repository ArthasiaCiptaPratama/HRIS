import { ROLE } from "@hris/shared";
import { type Actor, hasPermission, isCompanyInScope } from "../../core/access/index.ts";

// EXT-D5: keputusan akses murni; default tolak. Cakupan = PT tempat bertugas (D-040). IAM-D3 (Head Office
// tersembunyi) tidak berlaku: tenaga eksternal tidak punya lokasi kerja.

export const canManageExternalWorkers = (actor: Actor): boolean =>
  actor.role === ROLE.SUPER_ADMIN || actor.role === ROLE.HR_ADMIN;

/** Daftar, detail kerja, dan jumlah. HR Kepegawaian hanya melihat data kerja (IAM-D1). */
export const canViewExternalWorkers = (actor: Actor): boolean =>
  canManageExternalWorkers(actor) || actor.role === ROLE.HR_PERSONNEL;

export const canViewExternalWorker = (actor: Actor, target: { companyId: string }): boolean =>
  canViewExternalWorkers(actor) && isCompanyInScope(actor, target.companyId);

/** Tanpa izin ini: NIK, kontak, alamat, dan pencarian NIK tidak tersedia. */
export const canReadExternalPersonal = (actor: Actor): boolean =>
  canManageExternalWorkers(actor) && hasPermission(actor, "employee.personal.read");

export const canWriteExternalPersonal = (actor: Actor): boolean =>
  canManageExternalWorkers(actor) && hasPermission(actor, "employee.personal.write");

/** KTP butuh izin dokumen; foto cukup hak kelola. HR Kepegawaian tidak melihat berkas apa pun. */
export const canReadExternalFile = (actor: Actor, kind: "KTP" | "PHOTO"): boolean =>
  canManageExternalWorkers(actor) &&
  (kind === "PHOTO" || hasPermission(actor, "employee.documents.read"));

export const canWriteExternalFile = (actor: Actor, kind: "KTP" | "PHOTO"): boolean =>
  canManageExternalWorkers(actor) &&
  (kind === "PHOTO" || hasPermission(actor, "employee.documents.write"));
