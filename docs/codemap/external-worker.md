# Codemap — external-worker

Fitur: [tenaga-eksternal](../features/tenaga-eksternal/README.md). Tabel di skema Postgres `employee`: `vendors`, `external_workers`, `external_worker_files` (`apps/api/prisma/schema/external-worker.prisma`).

- `packages/shared/src/import/external.ts` — mode import eksternal: `suggestExternalMapping`, `normalizeExternalRow`, `isBlankExternalRow`, `normalizeVendorName`, `nikMatchesBirth`, `externalFieldLabel`, `externalIssueMessage`. `companyCode` = vendor, `positionName` = jabatan. Test: `packages/shared/tests/import-external.test.ts`.
- `apps/api/tests/integration/external-worker/schema.test.ts` — constraint tabel.
