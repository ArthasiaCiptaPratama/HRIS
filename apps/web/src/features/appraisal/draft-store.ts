import type { AppraisalDetail } from "./schemas";

// Isian Penilai yang belum diterima server. Hanya di memori tab ini (bukan localStorage/sessionStorage:
// isinya sensitif), supaya sesi yang berakhir sendiri (401) tidak menghilangkan ketikan. Dihapus saat
// Keluar dan saat akun lain masuk (auth-provider).

export interface Edits {
  scores?: Record<string, number>;
  notes?: string;
  developmentAreas?: string;
}
export interface PendingEdits {
  edits: Edits;
  /** Isi server saat isian ini mulai dibuat; dipakai mengenali perubahan dari tempat lain. */
  base: Pick<
    AppraisalDetail,
    "revision" | "updatedAt" | "templateCode" | "scores" | "notes" | "developmentAreas"
  >;
}

const pending = new Map<string, PendingEdits>();
const keyOf = (userId: string, appraisalId: string) => `${userId}:${appraisalId}`;

export const readPendingEdits = (userId: string, appraisalId: string) =>
  pending.get(keyOf(userId, appraisalId)) ?? null;

export function writePendingEdits(userId: string, appraisalId: string, value: PendingEdits | null) {
  if (value) pending.set(keyOf(userId, appraisalId), value);
  else pending.delete(keyOf(userId, appraisalId));
}

/** Tanpa `keepUserId` = hapus semua; dengan `keepUserId` = hapus milik akun lain. */
export function wipePendingEdits(keepUserId?: string) {
  for (const key of pending.keys())
    if (keepUserId === undefined || !key.startsWith(`${keepUserId}:`)) pending.delete(key);
}
