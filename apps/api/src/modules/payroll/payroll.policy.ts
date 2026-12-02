import {
  type Actor,
  hasPermission,
  isCompanyInScope,
  isInCompanyScope,
} from "../../core/access/index.ts";

// PAY-D2 (E1): nominal slip hanya SA + HR_ADMIN ber-grant `payroll.payslip.manage` di PT yang ditugaskan (D-040,
// IAM-D3) + karyawan atas slipnya sendiri yang sudah terbit. Pengecualian sadar atas PROMPT §3 #6 / D-011.
// Struktur gaji & hitung payroll Fase 8 tetap SA (keputusan jalur hitung, rancangan Mat).

export function canManagePayslips(actor: Actor): boolean {
  return (
    actor.role === "SUPER_ADMIN" ||
    (actor.role === "HR_ADMIN" && hasPermission(actor, "payroll.payslip.manage"))
  );
}

/** Aksi tingkat periode/PT: buat periode, unduh tabel massal, daftar slip, terbit. */
export function canManagePayslipsInCompany(actor: Actor, companyId: string): boolean {
  return (
    actor.role === "SUPER_ADMIN" || (canManagePayslips(actor) && isCompanyInScope(actor, companyId))
  );
}

/**
 * Isi/ubah/lihat nominal satu baris slip. PAY-D10: HR tidak mengisi baris dirinya sendiri (SA yang mengisi;
 * PLAN §4.5 #1). IAM-D3: karyawan tersembunyi (Head Office) di luar cakupan.
 */
export function canEditPayslipRow(
  actor: Actor,
  target: { employeeId: string; companyId: string },
): boolean {
  if (actor.role === "SUPER_ADMIN") return true;
  if (!canManagePayslips(actor)) return false;
  if (actor.employeeId !== null && actor.employeeId === target.employeeId) return false;
  return isInCompanyScope(actor, target);
}

/** Portal: karyawan melihat/mengunduh slipnya sendiri yang sudah terbit (PAY-D5). */
export function canViewOwnPayslip(
  actor: Actor,
  target: { employeeId: string; published: boolean },
): boolean {
  return actor.employeeId !== null && actor.employeeId === target.employeeId && target.published;
}
