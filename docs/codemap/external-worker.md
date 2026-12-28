# Codemap — external-worker

Fitur: [tenaga-eksternal](../features/tenaga-eksternal/README.md). Tabel di skema Postgres `employee`: `vendors`, `external_workers`, `external_worker_files` (`apps/api/prisma/schema/external-worker.prisma`).

- `packages/shared/src/import/external.ts` — mode import eksternal: `suggestExternalMapping`, `normalizeExternalRow`, `isBlankExternalRow`, `normalizeVendorName`, `nikMatchesBirth`, `externalFieldLabel`, `externalIssueMessage`. `companyCode` = vendor, `positionName` = jabatan. Test: `packages/shared/tests/import-external.test.ts`.
- `apps/api/tests/integration/external-worker/schema.test.ts` — constraint tabel.
- `packages/shared/src/external-worker.ts` — skema isian tambah/ubah/pindahkan/nonaktifkan/aktifkan; `EXTERNAL_PERSONAL_KEYS` = isian yang butuh `employee.personal.*`.
- `apps/api/src/modules/external-worker/` — `external-worker.{routes,schema,policy,service,repository}.ts`, `external-worker-import.service.ts` (`analyze` dipakai pratinjau & simpan; simpan menghitung ulang di bawah kunci NIK).
- Endpoint `/api/v1/external-workers`: `GET /`, `/counts`, `/vendors`, `/{id}`; `GET /files/queue`, `/{id}/files/{kind}/url`; `POST /files/process`, `/{id}/files/{kind}` (simpan unggahan), `/{id}/files/{kind}/{retry,upload-url}`; `POST /`, `/import/preview`, `/import/commit`, `/{id}/transfer|deactivate|reactivate`; `PATCH /{id}`.
- `external-worker-files.service.ts` — antrean Drive (`processFiles`, `retryFile`), ganti (`createFileUploadUrl`, `confirmFile`), buka (`openFile`). Pengolah berkas dipakai dari modul employee lewat `index.ts` (`preparePhoto`, `prepareDocument`, `sanitizeUpload`). Test: `files.test.ts`.
- `apps/api/src/core/national-id-lock.ts` — `lockNationalIds` (urutan: baris orang → NIK).
- `apps/api/src/modules/employee/external-worker-guard.ts` — `assertNotActiveExternal`, dipanggil setelah NIK/status ditulis di tambah, ubah profil, import, wizard, setujui ubah data, aktifkan kembali, dan setujui onboarding. Pencarian sisi eksternal disuntikkan lewat `configureEmployee` (app.ts).
- Pintu lama (EXT-D7): `EXTERNAL_NOT_EMPLOYEE_MESSAGE` (shared); `assertNotExternalStatus` (employee.service), `chooseStatus` (employee-import.service), `assertNotExternal` (organization-admin.service). Test: `iam/external-no-access.test.ts`, `employee/import.test.ts`, `organization/master-data.test.ts`.
- Web `apps/web/src/features/employee/external/` — `api.ts` (hook + skema respons), `external-workers-page.tsx` (daftar pada rute `/personal/pegawai-aktif/{eksternal,outsourcing,vendor}`), `external-worker-sheet.tsx` (detail, `?tenaga=<id>`), `worker-files.tsx` (KTP, foto, `FileQueuePanel`), `worker-form.tsx` (tambah, ubah, pindahkan, nonaktifkan, aktifkan kembali).
- Web `features/employee/components/profile-panel.tsx` — presentasi detail bersama karyawan & eksternal (`ProfileSheet`, `ProfileLayout`, `ProfileCard`, `ProfileRow`, `Field`, `Locked`, `useDetailParam`); foto: `PhotoControl` di `employee-photo-control.tsx`.
- Web `features/employee/import/` — `external-import.tsx` (alur mode eksternal), `external-preview-grid.tsx`, `import-parts.tsx` (Stepper, UploadBox, KindSwitch; dipakai juga alur karyawan). `import-page.tsx` `ImportEmployeesPage` memilih alurnya.
- Web `features/employee/active-views.ts` `isExternalFilter`/`activeCount` — jumlah eksternal di sidebar & chip dari `/external-workers/counts`; `access.viewExternalWorkers` (Manager tidak melihat menu ini).
- Test web: `apps/web/tests/external-workers.test.tsx`.
- Test: `apps/api/tests/integration/external-worker/{workers,import,nik-race}.test.ts`.
