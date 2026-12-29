# UI section: Kerangka aplikasi & sistem (`shell-system`)

**Rute:** layout, navigasi, notifikasi, halaman galat/maintenance/404, switcher dev

**Catatan desain:** Mengubah kerangka berdampak ke semua layar: hanya spasi/warna token, tanpa mengubah navigasi. Switcher dev hanya di mode dev.

**File UI (9 file, ±1097 baris):**
- `apps/web/src/features/notification/components/notification-bell.tsx`
- `apps/web/src/features/notification/pages/notifications-page.tsx`
- `apps/web/src/features/system/components/dev-account-switcher.tsx`
- `apps/web/src/features/system/components/dev-db-switcher.tsx`
- `apps/web/src/features/system/components/maintenance-illustration.tsx`
- `apps/web/src/features/system/pages/dashboard-page.tsx`
- `apps/web/src/features/system/pages/error-page.tsx`
- `apps/web/src/features/system/pages/maintenance-page.tsx`
- `apps/web/src/features/system/pages/not-found-page.tsx`

**Test terkait (jalankan setelah poles):**
- (tidak ada test yang mengimpor file ini langsung)

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
