# UI section: Portal karyawan (ESS) (`ess-portal`)

**Rute:** /absen/pengajuan, /absen/pengajuan/ubah-data, /absen/slip, /absen/profil, /ess

**Catatan desain:** Diatur flag FEATURES.essPortal; dipakai karyawan di HP. Gaji hanya untuk pemiliknya.

**File UI (12 file, ±2360 baris):**
- `apps/web/src/features/data-changes/components/change-comparison.tsx`
- `apps/web/src/features/data-changes/components/change-dialog.tsx`
- `apps/web/src/features/data-changes/pages/data-changes-page.tsx`
- `apps/web/src/features/ess/components/my-requests.tsx`
- `apps/web/src/features/ess/components/portal-ui.tsx`
- `apps/web/src/features/ess/pages/ess-entry.tsx`
- `apps/web/src/features/ess/pages/ess-page.tsx`
- `apps/web/src/features/ess/pages/portal-home.tsx`
- `apps/web/src/features/ess/pages/portal-payslip-detail.tsx`
- `apps/web/src/features/ess/pages/portal-payslip.tsx`
- `apps/web/src/features/ess/pages/portal-profile.tsx`
- `apps/web/src/features/ess/pages/portal-requests.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/data-changes.test.tsx`
- `apps/web/tests/ess-home-status.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
