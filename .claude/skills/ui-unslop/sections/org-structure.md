# UI section: Struktur organisasi & master (`org-structure`)

**Rute:** /personal/struktur-organisasi, /master-data/* (pos-jabatan, level, :kind), lokasi geofence

**Catatan desain:** Kanvas bagan (React Flow) dan peta geofence; jaga keterbacaan node, jangan tambah efek.

**File UI (11 file, ±5353 baris):**
- `apps/web/src/features/employee/org-chart/edit/edit-bar.tsx`
- `apps/web/src/features/employee/org-chart/edit/edit-dialogs.tsx`
- `apps/web/src/features/employee/org-chart/org-chart-canvas.tsx`
- `apps/web/src/features/employee/org-chart/person-card-dialog.tsx`
- `apps/web/src/features/employee/org-chart/post-node.tsx`
- `apps/web/src/features/employee/pages/org-structure-page.tsx`
- `apps/web/src/features/organization/components/geofence-map.tsx`
- `apps/web/src/features/organization/components/geofence-picker.tsx`
- `apps/web/src/features/organization/pages/levels-page.tsx`
- `apps/web/src/features/organization/pages/master-data-page.tsx`
- `apps/web/src/features/organization/pages/org-posts-page.tsx`

**Test terkait (jalankan setelah poles):**
- `apps/web/tests/geofence-map.test.tsx`
- `apps/web/tests/master-data.test.tsx`
- `apps/web/tests/org-chart-compact-edit.test.tsx`
- `apps/web/tests/org-chart-page.test.tsx`

**Komponen bersama yang mungkin dipakai:** `apps/web/src/components/` (ui/*, data-table, page-header, form-screen, empty-state, list-panel). Jangan ubah komponen bersama dari section ini; usulkan di laporan.
