# UI section: Aplikasi absen (web HP) (`absen-mobile`)

**Rute:** /absen, /absen/kehadiran, riwayat, roster, notifikasi, profil

**Catatan desain:** HP 390 px, target sentuh ≥ 48 px, tanpa scroll horizontal; selfie + GPS; dipakai di lapangan tambang (sinar matahari, sinyal lemah).

**File UI (8 file, ±3103 baris):**
- `apps/web/src/features/time-management/components/home-insights.tsx`
- `apps/web/src/features/time-management/components/install-banner.tsx`
- `apps/web/src/features/time-management/components/personal-dashboard.tsx`
- `apps/web/src/features/time-management/components/punch-channel-note.tsx`
- `apps/web/src/features/time-management/components/roster-week.tsx`
- `apps/web/src/features/time-management/components/selfie-thumb.tsx`
- `apps/web/src/features/time-management/pages/absen-page.tsx`
- `apps/web/src/features/time-management/pages/mobile-pages.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/absen-install-banner.test.tsx`
- `apps/web/tests/ess-portal.test.tsx`
- `apps/web/tests/home-insights.test.tsx`
- `apps/web/tests/punch-channel-note.test.tsx`
- `apps/web/tests/work-roster.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
