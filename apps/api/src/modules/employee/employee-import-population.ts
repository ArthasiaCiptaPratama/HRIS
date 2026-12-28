// EMP-D13: pemeriksaan populasi (karyawan aktif vs magang) atas data yang dibaca ulang di dalam
// transaksi simpan import (tanpa kunci). Murni (tanpa DB) supaya bisa diuji unit.
import { type EmploymentCategory, isExternalCategory } from "@hris/shared";

export type ImportTargetSnapshot = {
  id: string;
  companyId: string;
  managerId: string | null;
  /** Kategori status TERKINI (relasi `employmentStatus.category`). */
  category: string | null;
  /** IAM-D3: lokasi kerja terkini berpenanda Head Office. */
  headOffice: boolean;
};

/**
 * true bila ada target yang hilang, kini tidak boleh dilihat aktor, atau kategorinya (Magang / bukan)
 * tidak lagi cocok dengan populasi import — tanda pratinjau basi (409).
 */
export function importTargetsStale(
  expectedIds: readonly string[],
  fresh: readonly ImportTargetSnapshot[],
  internMode: boolean,
  canView: (target: ImportTargetSnapshot) => boolean,
): boolean {
  const byId = new Map(fresh.map((t) => [t.id, t]));
  return expectedIds.some((id) => {
    const target = byId.get(id);
    return !target || !canView(target) || (target.category === "INTERNSHIP") !== internMode;
  });
}

/** true bila status tujuan baris hilang, kini eksternal (EXT-D7), atau tidak cocok dengan populasi. */
export function targetStatusesStale(
  statusIds: readonly string[],
  fresh: readonly { id: string; category: EmploymentCategory | null }[],
  internMode: boolean,
): boolean {
  const byId = new Map(fresh.map((s) => [s.id, s.category]));
  return statusIds.some(
    (id) =>
      !byId.has(id) ||
      isExternalCategory(byId.get(id)) ||
      (byId.get(id) === "INTERNSHIP") !== internMode,
  );
}
