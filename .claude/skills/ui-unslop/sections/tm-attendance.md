# UI section: TM: absensi harian & lokasi (`tm-attendance`)

**Rute:** /time/absen-harian, /time/lokasi-absen

**Catatan desain:** Tabel per hari/orang, detail selfie & GPS, ekspor Excel.

**File UI (13 file, ±3576 baris):**
- `apps/web/src/features/time-management/components/alpha-verification-list.tsx`
- `apps/web/src/features/time-management/components/attendance-day-detail.tsx`
- `apps/web/src/features/time-management/components/attendance-export-dialog.tsx`
- `apps/web/src/features/time-management/components/attendance-export-people-picker.tsx`
- `apps/web/src/features/time-management/components/attendance-export-sections.tsx`
- `apps/web/src/features/time-management/components/attendance-people-view.tsx`
- `apps/web/src/features/time-management/components/attendance-person-dialog.tsx`
- `apps/web/src/features/time-management/components/attendance-record.tsx`
- `apps/web/src/features/time-management/components/display.tsx`
- `apps/web/src/features/time-management/components/load-more-sentinel.tsx`
- `apps/web/src/features/time-management/components/refresh-button.tsx`
- `apps/web/src/features/time-management/pages/attendance-days-page.tsx`
- `apps/web/src/features/time-management/pages/location-settings-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/alpha-verification.test.tsx`
- `apps/web/tests/approval-steps.test.tsx`
- `apps/web/tests/assets.test.tsx`
- `apps/web/tests/attendance-export.test.tsx`
- `apps/web/tests/attendance-people.test.tsx`
- `apps/web/tests/attendance-record.test.tsx`
- `apps/web/tests/leave-collective.test.tsx`
- `apps/web/tests/leave-drafts.test.tsx`
- `apps/web/tests/leave-location-photo.test.tsx`
- `apps/web/tests/leave.test.tsx`
- `apps/web/tests/refresh-button.test.tsx`
- `apps/web/tests/time-management.test.ts`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
