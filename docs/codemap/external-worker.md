# Codemap — external-worker

Fitur: [tenaga-eksternal](../features/tenaga-eksternal/README.md). Tabel di skema Postgres `employee`: `vendors`, `external_workers`, `external_worker_files` (`apps/api/prisma/schema/external-worker.prisma`).

- `packages/shared/src/import/external.ts` — mode import eksternal: `suggestExternalMapping`, `normalizeExternalRow`, `isBlankExternalRow`, `normalizeVendorName`, `nikMatchesBirth`, `externalFieldLabel`, `externalIssueMessage`. `companyCode` = vendor, `positionName` = jabatan. Test: `packages/shared/tests/import-external.test.ts`.
- `apps/api/tests/integration/external-worker/schema.test.ts` — constraint tabel.
- `packages/shared/src/external-worker.ts` — skema isian tambah/ubah/pindahkan/nonaktifkan/aktifkan; `EXTERNAL_PERSONAL_KEYS` = isian yang butuh `employee.personal.*`.
- `apps/api/src/modules/external-worker/` — `external-worker.{routes,schema,policy,service,repository}.ts`, `external-worker-import.service.ts` (`analyze` dipakai pratinjau & simpan; simpan menghitung ulang di bawah kunci NIK).
- Endpoint `/api/v1/external-workers`: `GET /`, `/counts`, `/vendors`, `/{id}`; `POST /`, `/import/preview`, `/import/commit`, `/{id}/transfer|deactivate|reactivate`; `PATCH /{id}`.
- `apps/api/src/core/national-id-lock.ts` — `lockNationalIds` (urutan: baris orang → NIK).
- `apps/api/src/modules/employee/external-worker-guard.ts` — `assertNotActiveExternal`, dipanggil setelah NIK/status ditulis di tambah, ubah profil, import, wizard, setujui ubah data, aktifkan kembali, dan setujui onboarding. Pencarian sisi eksternal disuntikkan lewat `configureEmployee` (app.ts).
- Web `apps/web/src/features/employee/external/` — `api.ts` (hook + skema respons), `external-workers-page.tsx` (daftar + dialog detail pada rute `/personal/pegawai-aktif/{eksternal,outsourcing,vendor}`), `worker-form.tsx` (tambah, ubah, pindahkan, nonaktifkan, aktifkan kembali).
- Web `features/employee/import/` — `external-import.tsx` (alur mode eksternal), `external-preview-grid.tsx`, `import-parts.tsx` (Stepper, UploadBox, KindSwitch; dipakai juga alur karyawan). `import-page.tsx` `ImportEmployeesPage` memilih alurnya.
- Web `features/employee/active-views.ts` `isExternalFilter`/`activeCount` — jumlah eksternal di sidebar & chip dari `/external-workers/counts`; `access.viewExternalWorkers` (Manager tidak melihat menu ini).
- Test web: `apps/web/tests/external-workers.test.tsx`.
- Test: `apps/api/tests/integration/external-worker/{workers,import,nik-race}.test.ts`.
