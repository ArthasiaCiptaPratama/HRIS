import { FEATURES, tmOn } from "@/app/feature-flags";

/**
 * Portal Karyawan aktif (ESS-D1/D8): saklar `essPortal` DAN absen HP (`tmAbsen`) menyala. Akses per akun tetap
 * `tmAccess.punch` (akun tertaut karyawan) di guard rute `/absen`.
 */
export const portalOn = (): boolean => FEATURES.essPortal && tmOn("tmAbsen");
