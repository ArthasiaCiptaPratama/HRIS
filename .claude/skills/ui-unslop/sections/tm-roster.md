# UI section: TM: roster, pola kerja, tukar shift (`tm-roster`)

**Rute:** /time/roster, /time/roster/pengaturan, /time/pola-kerja, /time/perubahan-roster, /absen/roster, /absen/tukar-shift

**Catatan desain:** Grid roster padat (shift malam lewat tengah malam, crew); kode warna shift harus tetap terbaca dan disertai label.

**File UI (10 file, ±4643 baris):**
- `apps/web/src/features/time-management/components/pattern-chips.tsx`
- `apps/web/src/features/time-management/components/roster-edit-list.tsx`
- `apps/web/src/features/time-management/components/roster-template-tab.tsx`
- `apps/web/src/features/time-management/components/roster-week.tsx`
- `apps/web/src/features/time-management/components/template-assign-dialog.tsx`
- `apps/web/src/features/time-management/components/work-roster-assign-dialog.tsx`
- `apps/web/src/features/time-management/pages/roster-changes-page.tsx`
- `apps/web/src/features/time-management/pages/roster-page.tsx`
- `apps/web/src/features/time-management/pages/roster-setup-page.tsx`
- `apps/web/src/features/time-management/pages/work-roster-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/roster-edit.test.tsx`
- `apps/web/tests/template-assign.test.tsx`
- `apps/web/tests/work-roster.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
