# UI section: Slip gaji (admin) (`payroll`)

**Rute:** /payroll/slip, /payroll/slip/:id

**Catatan desain:** Nominal gaji hanya SUPER_ADMIN; zona berbahaya tetap jelas; jangan sembunyikan peringatan.

**File UI (6 file, ±2236 baris):**
- `apps/web/src/features/payroll/components.tsx`
- `apps/web/src/features/payroll/edit-slip-dialog.tsx`
- `apps/web/src/features/payroll/import-preview.tsx`
- `apps/web/src/features/payroll/pages/period-page.tsx`
- `apps/web/src/features/payroll/pages/periods-page.tsx`
- `apps/web/src/features/payroll/slip-details.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/payroll/components.test.tsx`
- `apps/web/tests/payroll/slip-sections.test.tsx`
- `apps/web/tests/payroll/sort.test.ts`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
