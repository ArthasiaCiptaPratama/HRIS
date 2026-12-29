# UI section: TM: cuti, izin, sakit, cuti bersama (`tm-leave`)

**Rute:** /time/cuti, /time/persetujuan-cuti, /time/saldo-cuti, /time/master-cuti, /absen/cuti

**Catatan desain:** Pemilih jenis dua langkah (TM-D77), draf (TM-D79/D81), foto lokasi (TM-D66/D70), cuti bersama (TM-D94). Kartu syarat 'Sebelum mulai' harus tetap terlihat. Baca kartu .claude/skills/fitur-kecil/kartu/tm-cuti.md.

**File UI (7 file, ±4708 baris):**
- `apps/web/src/features/time-management/components/leave-collective.tsx`
- `apps/web/src/features/time-management/components/leave-drafts.tsx`
- `apps/web/src/features/time-management/components/leave-status.tsx`
- `apps/web/src/features/time-management/components/leave-type-picker.tsx`
- `apps/web/src/features/time-management/components/location-photo.tsx`
- `apps/web/src/features/time-management/pages/leave-admin-pages.tsx`
- `apps/web/src/features/time-management/pages/leave-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/leave-collective.test.tsx`
- `apps/web/tests/leave-drafts.test.tsx`
- `apps/web/tests/leave-location-photo.test.tsx`
- `apps/web/tests/leave-report.test.tsx`
- `apps/web/tests/leave-type-picker.test.tsx`
- `apps/web/tests/leave.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
