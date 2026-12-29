# UI section: TM: pernyataan, koreksi, rekap periode, kalender & pengaturan (`tm-period-calendar`)

**Rute:** /time/pernyataan, /time/rekap, /time/kalender, /time/pengaturan, /absen/koreksi, /absen/kalender, approval

**Catatan desain:** Tutup periode adalah aksi berisiko: peringatan & konfirmasi tetap menonjol.

**File UI (3 file, ±1691 baris):**
- `apps/web/src/features/time-management/components/leave-status.tsx`
- `apps/web/src/features/time-management/pages/calendar-settings-pages.tsx`
- `apps/web/src/features/time-management/pages/period-pages.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/leave-location-photo.test.tsx`
- `apps/web/tests/leave-report.test.tsx`
- `apps/web/tests/period-close-warning.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
