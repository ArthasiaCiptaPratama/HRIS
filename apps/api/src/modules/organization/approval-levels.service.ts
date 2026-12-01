import { APPROVAL_LEVELS_DEFAULT, type ApprovalLevelCount, unitApprovalLevels } from "@hris/shared";
import * as repository from "./organization.repository.ts";

/**
 * TM-D52: jumlah tingkat atasan efektif untuk pemegang jabatan ini — unit = unit jabatan
 * (`positions.department_id`; pos bagan selalu sejalan dengan jabatan karyawan, D-051). Kosong = ikut
 * induk terdekat; puncak kosong / jabatan tak dikenal = 1. Tanpa cache: perubahan langsung berlaku.
 */
export async function getEffectiveApprovalLevels(
  positionId: string,
  tx?: repository.OrganizationTx,
): Promise<ApprovalLevelCount> {
  const departmentId = await repository.findPositionDepartmentId(positionId, tx);
  if (!departmentId) return APPROVAL_LEVELS_DEFAULT;
  const units = await repository.listUnitApprovalLevels(tx);
  return unitApprovalLevels(units).get(departmentId) ?? APPROVAL_LEVELS_DEFAULT;
}
