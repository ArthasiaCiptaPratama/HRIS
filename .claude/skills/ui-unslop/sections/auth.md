# UI section: Login & akun (`auth`)

**Rute:** /login, /lupa-password, /auth/callback, /auth/atur-password

**Catatan desain:** Layar publik sebelum masuk; satu kolom, ringkas, tanpa navigasi.

**File UI (6 file, ±728 baris):**
- `apps/web/src/features/auth/auth-provider.tsx`
- `apps/web/src/features/auth/components/guards.tsx`
- `apps/web/src/features/auth/pages/auth-callback-page.tsx`
- `apps/web/src/features/auth/pages/forgot-password-page.tsx`
- `apps/web/src/features/auth/pages/login-page.tsx`
- `apps/web/src/features/auth/pages/set-password-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/absen-standalone.test.tsx`
- `apps/web/tests/auth-routing.test.tsx`
- `apps/web/tests/employee-forbidden-redirect.test.tsx`
- `apps/web/tests/employee-form-reset.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
