# UI section: TM: lembur & SPL (`tm-overtime`)

**Rute:** /time/lembur, /time/upah-grade, /absen/lembur, /absen/lembur-spl

**Catatan desain:** Nominal upah hanya role berhak; status approval jelas.

**File UI (4 file, ±1424 baris):**
- `apps/web/src/features/time-management/components/overtime-claims.tsx`
- `apps/web/src/features/time-management/components/overtime-orders.tsx`
- `apps/web/src/features/time-management/pages/overtime-claim-page.tsx`
- `apps/web/src/features/time-management/pages/overtime-pages.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/overtime-claims.test.tsx`
- `apps/web/tests/overtime.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
