# UI section: Akun, grant, audit (`iam`)

**Rute:** /personal/akun, /personal/grant, /personal/audit, /profil

**Catatan desain:** Layar admin keamanan; konfirmasi untuk aksi berisiko tetap ada.

**File UI (5 file, ±2026 baris):**
- `apps/web/src/features/iam/components/grant-batch-dialog.tsx`
- `apps/web/src/features/iam/pages/accounts-page.tsx`
- `apps/web/src/features/iam/pages/audit-logs-page.tsx`
- `apps/web/src/features/iam/pages/grants-page.tsx`
- `apps/web/src/features/iam/pages/profile-page.tsx`

**Test terkait (jalankan setelah poles):**
- (tidak ada test yang mengimpor file ini langsung)

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
