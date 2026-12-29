# Codemap — `appraisal`

> Modul Penilaian Kinerja (PK, fitur [penilaian-kinerja](../features/penilaian-kinerja/README.md); rancangan [rancangan-skema-api.md](../features/penilaian-kinerja/rancangan-skema-api.md)). Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul). Skema Postgres `appraisal` (migrasi `20261210092249_pk_appraisals`); FK ke `employee` (karyawan/penilai/superior, **RESTRICT**) dan `organization` (PT). Dependensi satu arah: `appraisal → employee/index.ts, organization/index.ts, iam/index.ts, notification/index.ts` (modul lain tidak mengimpor `appraisal`).

## API (`apps/api/src/modules/appraisal/`, T2a 2026-12-11)

```
├── index.ts                     [done] registerAppraisalRoutes
├── appraisal.routes.ts          [done] /api/v1/appraisals (+ /{id}, aksi alur, ganti orang, riwayat, PDF, antrean, draf massal), /api/v1/appraisal-templates, /api/v1/appraisal-recaps (+ /export); tanpa saklar API
├── appraisal.contract.ts        [done] DTO OpenAPI
├── appraisal.policy.ts          [done] matriks akses berbasis snapshot penilai/superior (TDD)
├── appraisal.service.ts         [done] CRUD draf, draf massal (≤ APPRAISAL_BULK_MAX; `existsResult`: id hanya bila `canViewAppraisal`), PATCH, ganti penilai/superior, daftar & antrean;
│                                       assertAssignable: calon onboarding & karyawan nonaktif → 422 (review Oatse T1 (1));
│                                       reassign: hanya peran yang diganti wajib siap (review Oatse T2a (1));
│                                       HR/SA menunjuk diri sendiri → 422 di buat, PATCH draf, override massal, reassign (N3, `appraisalSelfAssignViolation`)
├── appraisal-flow.service.ts    [done] state machine (kirim, ajukan, setujui, tolak, buka ulang, hapus) dengan kunci baris bersyarat;
│                                       SUBMIT menghitung total/persen/rating lewat `computeResult` @hris/shared (rating = pita predikat);
│                                       `lock`: `updatedAt` selalu dicocokkan, kecuali simpan Penilai tanpa `expectedUpdatedAt`; dasar isian lama (`expectedRevision` beda, atau REJECT/REASSIGN_APPRAISER sesudah `baseUpdatedAt`) → 409 `APPRAISAL_STALE`;
│                                       `enforce(…, expectedUpdatedAt)`: akses (404/403) → versi basi 409 `APPRAISAL_STALE` → status 422; wajib dikirim di approve/reject
│                                       `applyTransition` mengembalikan `{ row, eventId }`; pemanggil mengirim notifikasi setelah commit
│                                       `warningsFor`: `*_NO_ACCESS` (akun dibatasi HO, karyawan HO) → 422 / SEND_BLOCKED; ke klien = `*_NO_ACCOUNT` (`publicWarnings`); di SQL lewat `assignabilityOf` → `needsReassignmentSql`
├── appraisal-notify.service.ts  [done] T2b: `notifyTransition`, `notifyReassigned`, `notifyBulkSent` (satu per Penilai); tidak pernah melempar, `push: false`, dedupeKey `appraisal-event:<id>`; HR dibatasi HO dan HR yang dinilai sendiri dilewati; massal menyaring karyawan HO per penerima sebelum menghitung
├── appraisal-pdf.ts             [done] T2b: `buildAppraisalPdf` murni (pdf-lib, A4, WinAnsi, bungkus per karakter, pindah halaman); dipanggil `service.pdf` (404 tidak terlihat, 422 belum Disetujui)
├── appraisal-recap.service.ts   [done] T2b: `recap` (agregat di DB dalam satu snapshot, penyaring = daftar scope=hr) dan `exportRecap` (xlsx Ringkasan + Detail, audit `appraisal.recap.export`)
├── appraisal.repository.ts      [done] query + transaksi (RepeatableRead untuk alur); tipe `AppraisalListScope` ditulis ulang di sini (repository tidak boleh impor policy)
├── __tests__/appraisal.policy.test.ts        [done] matriks akses
├── __tests__/appraisal-pdf.test.ts           [done] teks, posisi, dan batas halaman dibaca balik dari PDF
└── __tests__/appraisal-flow.service.test.ts  [done] transisi, audit tanpa nilai sensitif, sapuan rating vs pita per templat
```

- Shared: `packages/shared/src/appraisal/` — `templates.ts` (kriteria & pita predikat per templat G12/G3), `scoring.ts` (`computeResult`, `percentage`, `rating`), `status.ts` (transisi; alasan 409 `APPRAISAL_STALE` / `APPRAISAL_PERIOD_EXISTS` di `details[0].reason`), `schemas.ts` (input). Test `packages/shared/tests/appraisal.test.ts`.
- Pendukung di modul lain: `employee` → `getEmployeeBriefs`, `listEmployeeBriefs`, `listActiveEmployeeIds` (rekap), `getCandidateEmployeeIds`; `iam` → `getEmployeeAccountStates`, `listCompanyHrRecipients`; `notification` → `notify`.
- Integration: `apps/api/tests/integration/appraisal/appraisal-checks.test.ts` (CHECK & index unik, sapuan persen semua templat), `appraisal-people.test.ts` (calon/nonaktif 422, batal calon tetap terhapus), `appraisals.test.ts` (HTTP: akses daftar/detail per peran, `my-tasks`, reassign tidak macet, N2-N5, balapan sungguhan lewat kunci baris: PATCH vs submit/reassign/DELETE, autosave paralel, superior diganti; konfirmasi basi `expectedUpdatedAt` di semua aksi, alasan 409, EXISTS massal lintas PT; isian lama setelah buka ulang/tolak/ganti penilai A→B→A; error di tengah draf massal), `appraisal-outputs.test.ts` (T2b: penerima dan isi notifikasi, PDF per peran dan status, rekap vs daftar, ekspor).
- Skrip yang menghapus karyawan wajib menghapus appraisal lebih dulu (FK RESTRICT): `seed-qa-tahap-g.ts`, `seed-dashboard-demo.ts`, `import-org-local.ts`.

## Web (`apps/web/src/features/appraisal/`, T3a 2026-12-28)

```
├── api.ts                        [done] hook TanStack Query (daftar `scope`, detail, riwayat, templat, buat, massal, ubah, kirim, ganti, buka ulang, hapus); semua kunci cache memuat id akun; `apiAs`: token dan akun dicek dari sesi yang sama, jawaban setelah sesi berganti dibuang; mutasi `networkMode: "always"`; hanya `APPRAISAL_STALE` yang memuat ulang; `putDetail` tidak menimpa versi lebih baru
├── schemas.ts                    [done] zod subset kontrak API
├── pages/appraisals-page.tsx     [done] daftar HR: filter & urut di URL, cakupan PT top bar, lencana
├── pages/appraisal-detail-page.tsx [done] orang, hasil, kriteria (baca saja), catatan, riwayat; tombol dari `can`
├── pages/recap-page.tsx          [done] T2b: rekap satu PT satu periode (`?year&semester`, PT = pemilih top bar); angka menautkan ke daftar tersaring; unduh Excel
└── components/                   display, fields, dialog-shell, create-dialog, bulk-dialog, action-dialogs (versi = saat dialog dibuka; alasan bertahan bila basi), person-picker-dialog, download-button (PDF & Excel: mutasi, hanya saat ditekan, tanpa diulang)
```

- Saklar `FEATURES.appraisal` (= `import.meta.env.DEV`, PK-D12); rute `/personal/penilaian-kinerja[/rekap|/:id]` di bawah `access.manageEmployees`.
- Test `apps/web/tests/appraisal-page.test.tsx`, `appraisal-flag-off.test.tsx`, `appraisal-outputs.test.tsx` (PDF, rekap, Excel, tautan notifikasi portal).
- Notifikasi: web (lonceng, `/notifikasi`) membuka `link` apa adanya; daftar portal (`features/time-management/pages/mobile-pages.tsx` `canOpenHere`) hanya menautkan notifikasi PK.

### Portal Penilai/Superior (T3b 2026-12-28, PK-D16)

```
├── pages/portal-queue-page.tsx   [done] /absen/penilaian?antrean=nilai|setujui&halaman=n
├── pages/portal-detail-page.tsx  [done] /absen/penilaian/:id: form atau baca saja, setujui/tolak, alasan tolak, penjaga pindah halaman; 404 = hanya isian sendiri yang belum tersimpan
├── components/score-form.tsx     [done] radio 1–4 per kriteria, Catatan, Area pengembangan, perkiraan (`computeResult`), Ajukan (jawaban simpan terakhir berbeda dari isi saat konfirmasi = konfirmasi diulang)
├── use-score-draft.ts            [done] simpan otomatis: hanya field berubah, satu PATCH berjalan, 403/404/409/422 = berhenti & isian dipertahankan; tiap PATCH membawa `expectedRevision` + `baseUpdatedAt` dari dasar isian;
│                                       memulihkan isian setelah masuk lagi (server berubah di field yang sama = ditahan, tidak menimpa); `drop()` membatalkan antrean dan menandai cache detail basi
└── draft-store.ts                [done] isian belum tersimpan di memori tab, kunci akun + penilaian; dihapus `auth-provider` saat Keluar / akun lain masuk
```

- Kartu Beranda: `features/ess/pages/portal-home.tsx` (`useAppraisalTasks`). Rute hanya bila `FEATURES.appraisal && portalOn()`; judul shell di `time-management/pages/absen-page.tsx` `MOBILE_TITLES`.
- Test `apps/web/tests/appraisal-portal.test.tsx`.

### Hasil milik karyawan (T3c 2026-12-29, PK-D10/D15/D16)

- `pages/portal-mine-page.tsx` [done] `/absen/profil/penilaian?halaman=n`: daftar `scope=self` (hanya Disetujui). Rincian = `portal-detail-page.tsx` (tanpa riwayat dan tanpa tombol karena `can` semuanya false). Baris masuk di `features/ess/pages/portal-profile.tsx`.
- PK-D15: daftar milik sendiri dan `useAppraisal` memakai `gcTime: 0`, jadi yang dibuka ulang tidak tampil dari cache.
