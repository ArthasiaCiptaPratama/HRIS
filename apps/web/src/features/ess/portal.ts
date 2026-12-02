import { FEATURES, tmOn } from "@/app/feature-flags";

/**
 * Portal Karyawan aktif (ESS-D1/D8): saklar `essPortal` DAN absen HP (`tmAbsen`) menyala. Akses per akun tetap
 * `tmAccess.punch` (akun tertaut karyawan) di guard rute `/absen`.
 */
export const portalOn = (): boolean => FEATURES.essPortal && tmOn("tmAbsen");

/**
 * ESS-D18: layar sempit (HP, < 768 px) atau aplikasi layar utama → portal menjadi tujuan setelah login bagi akun
 * bertaut karyawan; layar lebar tetap dashboard web.
 */
export function prefersPortal(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (typeof window.matchMedia !== "function") return false;
    return (
      window.matchMedia("(max-width: 767px)").matches ||
      window.matchMedia("(display-mode: standalone)").matches
    );
  } catch {
    return false;
  }
}

/**
 * Tujuan portal untuk tab Layanan Mandiri lama (`/ess?tab=`, `/absen/profil?tab=`): tiap bagian Profil kini layar
 * sendiri (S-9), riwayat ubah data di Pengajuan (ESS-D17). Tanpa tab / tab tak dikenal = "Data saya" (bawaan `/ess`).
 */
export const PORTAL_OLD_TABS: Record<string, string> = {
  data: "/absen/profil/data",
  documents: "/absen/profil/documents",
  assets: "/absen/profil/assets",
  sp: "/absen/profil/sp",
  requests: "/absen/pengajuan/ubah-data",
};
