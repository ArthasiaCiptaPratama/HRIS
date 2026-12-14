# Codemap — `appraisal`

> Modul Penilaian Kinerja (PK, fitur [penilaian-kinerja](../features/penilaian-kinerja/README.md); rancangan [rancangan-skema-api.md](../features/penilaian-kinerja/rancangan-skema-api.md)). Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul). Skema Postgres `appraisal` (migrasi `20261210092249_pk_appraisals`); FK ke `employee` (karyawan/penilai/superior, **RESTRICT**) dan `organization` (PT). Dependensi satu arah: `appraisal → employee/index.ts, organization/index.ts, iam/index.ts` (modul lain tidak mengimpor `appraisal`).

## API (`apps/api/src/modules/appraisal/`, T2a 2026-12-11)

```
├── index.ts                     [done] registerAppraisalRoutes
├── appraisal.routes.ts          [done] 12 operasi di /api/v1/appraisals (+ /{id}, aksi alur, ganti orang, riwayat, antrean, draf massal) dan /api/v1/appraisal-templates; tanpa saklar API
├── appraisal.contract.ts        [done] DTO OpenAPI
├── appraisal.policy.ts          [done] matriks akses berbasis snapshot penilai/superior (TDD)
├── appraisal.service.ts         [done] CRUD draf, draf massal (≤ APPRAISAL_BULK_MAX), PATCH, ganti penilai/superior, daftar & antrean;
│                                       assertAssignable: calon onboarding & karyawan nonaktif → 422 (review Oatse T1 (1));
│                                       reassign: hanya peran yang diganti wajib siap (review Oatse T2a (1))
├── appraisal-flow.service.ts    [done] state machine (kirim, ajukan, setujui, tolak, buka ulang, hapus) dengan kunci baris bersyarat;
│                                       SUBMIT menghitung total/persen/rating lewat `computeResult` @hris/shared (rating = pita predikat)
├── appraisal.repository.ts      [done] query + transaksi (RepeatableRead untuk alur); tipe `AppraisalListScope` ditulis ulang di sini (repository tidak boleh impor policy)
├── __tests__/appraisal.policy.test.ts        [done] matriks akses
└── __tests__/appraisal-flow.service.test.ts  [done] transisi, audit tanpa nilai sensitif, sapuan rating vs pita per templat
```

- Shared: `packages/shared/src/appraisal/` — `templates.ts` (kriteria & pita predikat per templat G12/G3), `scoring.ts` (`computeResult`, `percentage`, `rating`), `status.ts` (transisi), `schemas.ts` (input). Test `packages/shared/tests/appraisal.test.ts`.
- Pendukung di modul lain: `employee` → `getEmployeeBriefs`, `listEmployeeBriefs`, `getCandidateEmployeeIds`.
- Integration: `apps/api/tests/integration/appraisal/appraisal-checks.test.ts` (CHECK & index unik, sapuan persen semua templat), `appraisal-people.test.ts` (calon/nonaktif 422, batal calon tetap terhapus), `appraisals.test.ts` (HTTP: akses daftar/detail per peran, `my-tasks`, reassign tidak macet, balapan sungguhan PATCH skor vs submit lewat kunci baris).
- Skrip yang menghapus karyawan wajib menghapus appraisal lebih dulu (FK RESTRICT): `seed-qa-tahap-g.ts`, `seed-dashboard-demo.ts`, `import-org-local.ts`.

## Web

Masih prototipe `apps/web/src/features/appraisal/` (localStorage, saklar `appraisalPrototype` = dev saja); memakai skor/templat dari `@hris/shared`. Integrasi API = T3a.
