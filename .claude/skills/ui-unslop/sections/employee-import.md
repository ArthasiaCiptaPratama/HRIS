# UI section: Impor karyawan (`employee-import`)

**Rute:** /personal/import

**Catatan desain:** Alur langkah (unggah → pemetaan → lengkapi → pratinjau) dengan grid lembar; jangan ubah alur langkah.

**File UI (11 file, ±4729 baris):**
- `apps/web/src/features/employee/import/attachments-panel.tsx`
- `apps/web/src/features/employee/import/complete-step.tsx`
- `apps/web/src/features/employee/import/import-guide.tsx`
- `apps/web/src/features/employee/import/import-page.tsx`
- `apps/web/src/features/employee/import/info-tip.tsx`
- `apps/web/src/features/employee/import/mapping-step.tsx`
- `apps/web/src/features/employee/import/open-attachments.tsx`
- `apps/web/src/features/employee/import/preview-step.tsx`
- `apps/web/src/features/employee/import/sheet/preview-sheet.tsx`
- `apps/web/src/features/employee/import/sheet/sheet-grid.tsx`
- `apps/web/src/features/employee/import/unit-matching.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/import-attachments.test.tsx`
- `apps/web/tests/import-mapping-summary.test.tsx`
- `apps/web/tests/import-sheet-grid.test.ts`
- `apps/web/tests/import-sheet-jump.test.tsx`
- `apps/web/tests/import-unit-matching.test.ts`
- `apps/web/tests/thl-import-preview.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
