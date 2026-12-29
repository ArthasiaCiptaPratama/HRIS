# UI section: Laporan HR (`reports`)

**Rute:** /personal/laporan (tab demografi, masa kerja, pergerakan, ulang tahun, aset, perubahan data, THL)

**Catatan desain:** Banyak tab + grafik (evilcharts); satu grafik utama per tab.

**File UI (12 file, ±3628 baris):**
- `apps/web/src/features/reports/components/people-list.tsx`
- `apps/web/src/features/reports/components/report-chart.tsx`
- `apps/web/src/features/reports/components/report-state.tsx`
- `apps/web/src/features/reports/components/report-ui.tsx`
- `apps/web/src/features/reports/components/tabs/assets-tab.tsx`
- `apps/web/src/features/reports/components/tabs/birthdays-tab.tsx`
- `apps/web/src/features/reports/components/tabs/data-changes-tab.tsx`
- `apps/web/src/features/reports/components/tabs/demographics-tab.tsx`
- `apps/web/src/features/reports/components/tabs/movements-tab.tsx`
- `apps/web/src/features/reports/components/tabs/tenure-tab.tsx`
- `apps/web/src/features/reports/components/tabs/thl-attendance-wage-tab.tsx`
- `apps/web/src/features/reports/pages/reports-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/reports.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
