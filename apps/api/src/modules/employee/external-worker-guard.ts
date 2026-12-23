import { type Actor, isCompanyInScope } from "../../core/access/index.ts";
import { BusinessRuleError } from "../../core/errors.ts";
import { lockNationalIds } from "../../core/national-id-lock.ts";
import { canManageEmployees } from "./employee.policy.ts";
import * as repository from "./employee.repository.ts";

// EXT-D7: employee tidak membaca tabel tenaga eksternal; pencariannya disuntikkan dari app.ts.
export type ActiveExternalFinder = (
  tx: repository.EmployeeTx,
  nationalIds: string[],
) => Promise<{ nationalId: string; companyId: string }[]>;

let findActiveExternal: ActiveExternalFinder | undefined;

export function configureEmployee(next: { findActiveExternal: ActiveExternalFinder }): void {
  findActiveExternal = next.findActiveExternal;
}

/**
 * Dipanggil SETELAH NIK/status karyawan ditulis, di transaksi yang sama: karyawan aktif & disetujui tidak
 * boleh ber-NIK sama dengan tenaga eksternal aktif. Calon & karyawan nonaktif dilewati (dicek saat aktif).
 */
export async function assertNotActiveExternal(
  tx: repository.EmployeeTx,
  actor: Actor,
  employeeIds: string[],
): Promise<void> {
  // Gagal tertutup: tanpa konfigurasi, orang yang sama bisa aktif di dua tempat.
  if (!findActiveExternal) throw new Error("employee: findActiveExternal belum dikonfigurasi");
  const nationalIds = await repository.findActiveNationalIds(tx, employeeIds);
  if (nationalIds.length === 0) return;
  await lockNationalIds(tx, nationalIds);
  const owners = await findActiveExternal(tx, nationalIds);
  if (owners.length === 0) return;
  // 422, bukan 409: jalur Setujui onboarding menimpa pesan 409 dengan "NIP atau email baru saja dipakai".
  if (!canManageEmployees(actor)) throw new BusinessRuleError("NIK sudah terdaftar. Hubungi HR.");
  throw new BusinessRuleError(
    owners.every((o) => isCompanyInScope(actor, o.companyId))
      ? "NIK ini terdaftar sebagai tenaga eksternal aktif. Nonaktifkan dulu di Tenaga Kerja Eksternal."
      : "NIK sudah terdaftar. Hubungi Super Admin.",
  );
}
