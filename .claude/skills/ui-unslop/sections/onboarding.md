# UI section: Onboarding karyawan baru (`onboarding`)

**Rute:** /onboarding (wizard), /personal/penerimaan, impor onboarding

**Catatan desain:** Wizard multi-langkah untuk calon karyawan; data pribadi sensitif (NIK, rekening) — jangan tampilkan nilai di contoh/screenshot publik.

**File UI (4 file, ±3793 baris):**
- `apps/web/src/features/onboarding/pages/onboarding-import-page.tsx`
- `apps/web/src/features/onboarding/pages/onboarding-page.tsx`
- `apps/web/src/features/onboarding/pages/onboarding-review-page.tsx`
- `apps/web/src/features/onboarding/pages/onboarding-wizard-page.tsx`

**Test terkait (jalankan setelah poles):**
- (tidak ada test yang mengimpor file ini langsung)

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
