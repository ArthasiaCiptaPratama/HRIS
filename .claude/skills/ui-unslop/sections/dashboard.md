# UI section: Dashboard & analitik (`dashboard`)

**Rute:** / (dashboard), widget board

**Catatan desain:** Widget bisa diatur; angka biaya tenaga kerja hanya untuk role berhak. Satu elemen menonjol per layar (grafik), sisanya tenang.

**File UI (9 file, ±3495 baris):**
- `apps/web/src/features/dashboard/dashboard-board.tsx`
- `apps/web/src/features/dashboard/insight-widgets.tsx`
- `apps/web/src/features/dashboard/pivot-chart.tsx`
- `apps/web/src/features/dashboard/pivot-widget.tsx`
- `apps/web/src/features/dashboard/simple-widgets.tsx`
- `apps/web/src/features/dashboard/team-analytics.tsx`
- `apps/web/src/features/dashboard/widget-editor.tsx`
- `apps/web/src/features/dashboard/widget-shell.tsx`
- `apps/web/src/features/system/pages/dashboard-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/dashboard-analytics.test.tsx`
- `apps/web/tests/dashboard-pivot-data.test.ts`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
