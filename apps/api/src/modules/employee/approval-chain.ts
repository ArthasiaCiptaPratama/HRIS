import { buildApprovalChain } from "@hris/shared";
import { NotFoundError } from "../../core/errors.ts";
import type { ChainEntry } from "../approval/index.ts";
import { employeesWithActiveAccount } from "../iam/index.ts";
import { getEffectiveApprovalLevels } from "../organization/index.ts";
import type { EmployeeTx } from "./employee.repository.ts";
import * as repository from "./org-chart.repository.ts";

/**
 * TM-D47/D48/D51/D52: rantai atasan approval berjenjang (cuti/izin) untuk pengaju, snapshot saat
 * pengajuan dibuat (TM-D54). Jumlah tingkat dari unit jabatan pengaju (mewarisi induk, bawaan 1); tingkat
 * N = atasan ke-N di rantai `managerId` (override manual dihormati, ORG-D9). Tingkat tanpa atasan, tanpa
 * akun aktif, = pengaju, atau orang yang sudah di rantai dilewati (celah tetap). `[]` = HR saja.
 * Hasil memenuhi validasi `createApprovalRequest` mode TIERED.
 */
export async function resolveApprovalChain(
  requesterEmployeeId: string,
  tx?: EmployeeTx,
): Promise<ChainEntry[]> {
  const requester = await repository.findRequesterLink(requesterEmployeeId, tx);
  if (!requester) throw new NotFoundError("Karyawan pengaju tidak ditemukan.");
  const levels = await getEffectiveApprovalLevels(requester.positionId, tx);
  const managerOf = new Map<string, string | null>([[requester.id, requester.managerId]]);
  const candidates: string[] = [];
  let cursor = requester.managerId;
  // Klien transaksi interaktif tidak boleh query paralel → satu query kecil per tingkat (maks 3).
  for (let level = 1; level <= levels && cursor && !managerOf.has(cursor); level += 1) {
    candidates.push(cursor);
    if (level === levels) break;
    const [row] = await repository.findManagerLinks([cursor], tx);
    managerOf.set(cursor, row?.managerId ?? null);
    cursor = row?.managerId ?? null;
  }
  if (candidates.length === 0) return [];
  const active = await employeesWithActiveAccount(candidates);
  return buildApprovalChain({
    requesterEmployeeId: requester.id,
    levels,
    managerOf,
    hasActiveAccount: (id) => active.has(id),
  });
}
