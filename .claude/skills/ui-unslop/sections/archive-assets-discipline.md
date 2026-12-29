# UI section: Arsip, aset/APD, surat peringatan, dokumen (`archive-assets-discipline`)

**Rute:** /personal/arsip/:section, arsip/aset, arsip/peringatan, /master-data/aset, jenis-pelanggaran, jenis-dokumen

**Catatan desain:** Daftar + formulir; status (dipinjam/dikembalikan, SP1–SP3) harus jelas tanpa hanya mengandalkan warna.

**File UI (17 file, ±7320 baris):**
- `apps/web/src/features/archive/components/archive-sections.tsx`
- `apps/web/src/features/archive/config.tsx`
- `apps/web/src/features/archive/pages/archive-page.tsx`
- `apps/web/src/features/assets/components/asset-actions.tsx`
- `apps/web/src/features/assets/components/asset-forms.tsx`
- `apps/web/src/features/assets/components/display.tsx`
- `apps/web/src/features/assets/components/holdings.tsx`
- `apps/web/src/features/assets/pages/asset-masters-page.tsx`
- `apps/web/src/features/assets/pages/assets-page.tsx`
- `apps/web/src/features/discipline/components/letter-display.tsx`
- `apps/web/src/features/discipline/components/letter-forms.tsx`
- `apps/web/src/features/discipline/components/letter-list.tsx`
- `apps/web/src/features/discipline/pages/violation-types-page.tsx`
- `apps/web/src/features/discipline/pages/warning-letters-page.tsx`
- `apps/web/src/features/documents/components/document-dialog.tsx`
- `apps/web/src/features/documents/components/documents-tab.tsx`
- `apps/web/src/features/documents/pages/document-types-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/approval-steps.test.tsx`
- `apps/web/tests/assets.test.tsx`
- `apps/web/tests/attendance-people.test.tsx`
- `apps/web/tests/leave-collective.test.tsx`
- `apps/web/tests/leave-drafts.test.tsx`
- `apps/web/tests/leave-location-photo.test.tsx`
- `apps/web/tests/leave.test.tsx`
- `apps/web/tests/time-management.test.ts`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
