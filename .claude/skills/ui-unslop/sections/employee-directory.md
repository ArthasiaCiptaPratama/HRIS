# UI section: Data karyawan (`employee-directory`)

**Rute:** /personal/pegawai-aktif/:category, pegawai-tidak-aktif, ubah-status, pengaktifan, kontrak-akan-habis, /personal/:employeeId, tambah-karyawan

**Catatan desain:** Tabel padat (DataTable); data pribadi sensitif; banyak dialog form.

**File UI (27 file, ±8454 baris):**
- `apps/web/src/features/employee/components/choice-card.tsx`
- `apps/web/src/features/employee/components/company-switcher.tsx`
- `apps/web/src/features/employee/components/contract-period-fields.tsx`
- `apps/web/src/features/employee/components/employee-avatar.tsx`
- `apps/web/src/features/employee/components/employee-detail-sheet.tsx`
- `apps/web/src/features/employee/components/employee-export-dialog.tsx`
- `apps/web/src/features/employee/components/employee-form-dialog.tsx`
- `apps/web/src/features/employee/components/employee-homebase-editor.tsx`
- `apps/web/src/features/employee/components/employee-list-view.tsx`
- `apps/web/src/features/employee/components/employee-photo-control.tsx`
- `apps/web/src/features/employee/components/employee-picker.tsx`
- `apps/web/src/features/employee/components/employee-work-fields.tsx`
- `apps/web/src/features/employee/components/employment-contract-dialog.tsx`
- `apps/web/src/features/employee/components/employment-contract-section.tsx`
- `apps/web/src/features/employee/components/hr-level-chip.tsx`
- `apps/web/src/features/employee/components/print-employee-button.tsx`
- `apps/web/src/features/employee/components/reactivate-dialog.tsx`
- `apps/web/src/features/employee/components/status-badge.tsx`
- `apps/web/src/features/employee/components/thl-list-columns.tsx`
- `apps/web/src/features/employee/components/thl-section.tsx`
- `apps/web/src/features/employee/create/employee-create-page.tsx`
- `apps/web/src/features/employee/create/profile-steps.tsx`
- `apps/web/src/features/employee/pages/activation-page.tsx`
- `apps/web/src/features/employee/pages/active-employees-page.tsx`
- `apps/web/src/features/employee/pages/change-status-page.tsx`
- `apps/web/src/features/employee/pages/contract-expiring-page.tsx`
- `apps/web/src/features/employee/pages/inactive-employees-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/employee-contract.test.tsx`
- `apps/web/tests/employee-form-reset.test.tsx`
- `apps/web/tests/employee-status-actions.test.tsx`
- `apps/web/tests/hr-level-chip.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
