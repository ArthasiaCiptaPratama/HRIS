# Codemap — `payroll`

> Detail modul `payroll`, dipindah utuh dari `CODEMAP.md` §2/§3/§6 pada 2026-10-13. Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul) · peta modul: [CODEMAP §5](../CODEMAP.md#5-peta-modul). Fitur pemakai: [payroll](../features/payroll/README.md).

## Tabel & rincian

**2026-11-30 — E1a backend Slip Gaji impor (kode, lokal; belum di rilis):**
- Skema: `prisma/schema/payroll.prisma` + migrasi `20261130084845_payroll_e1_payslip_import` (`payroll_periods`, `payroll_runs`, `payslips` + `version`/`superseded_at`/`revision_reason`, unik parsial `payslips_active_period_employee_key` = satu slip aktif per periode×karyawan, `payslip_items`). Izin DB `PAYROLL_PAYSLIP_MANAGE` ↔ `payroll.payslip.manage` (`iam.service.ts`).
- Shared `packages/shared/src/payroll.ts`: 12 `PAYSLIP_COMPONENTS` + 5 `COMPENSATION_COMPONENTS`, `importMoneySchema`, `computePayslipTotals` (rumus A1–A5), `payslipPdfPassword` (DDMMYYYY), skema input periode/impor/edit.
- `apps/api/src/modules/payroll/`: `payroll.policy.ts` (`canManagePayslips`, `canManagePayslipsInCompany`, `canEditPayslipRow` PAY-D10/IAM-D3, `canViewOwnPayslip`) · `payroll.service.ts` (periode, tabel massal xlsx lewat `buildWorkbook`, `prepareImport` semua-atau-tidak tanpa nominal di pesan, `commitImport`/`editPayslip` → DRAFT timpa v1 / PUBLISHED Revisi n hanya baris berubah, `publish` membekukan kepala slip, portal `listMyPayslips`/`getMyPayslip`/`downloadPdf`, masking NPWP/rekening di layar admin tanpa `employee.personal.read`/`employee.bank.read` — PDF serah selalu utuh, PAY-D25, audit `payroll.*`, notifikasi tanpa angka) · `payroll.repository.ts` (`lockPeriod` `FOR UPDATE`, `activeSlips`, `supersede`, `saveSlip`) · `payroll.routes.ts` + `payroll.schema.ts` + `payroll.contract.ts` (OpenAPI bernama; portal `listMyPayslips`/`getMyPayslip`/`downloadMyPayslipPdf` di `APP_OPERATION_IDS`) · `payslip-pdf.ts` (`@cantoo/pdf-lib` 2.11.1, A4 meniru template, AES-256 `encrypt`) · `index.ts` (`registerPayrollRoutes`, didaftarkan di `app.ts`).
- Endpoint: `GET/POST /payslip-periods`, `GET/DELETE /payslip-periods/{id}`, `GET …/{id}/template`, `POST …/{id}/import/preview|commit`, `GET …/{id}/payslips`, `POST …/{id}/publish`, `PUT /payslips/{id}`, `GET /payslips/{id}/versions`, `GET /payslips/{id}/pdf`, `GET /payslips/me`, `GET /payslips/me/{periodId}`, `GET /payslips/me/{periodId}/pdf`.
- Data lintas modul (lewat `index.ts`): employee `listPayslipEmployees` (aktif kapan pun dalam bulan, PT **saat ini** — batasan PAY-D26) + `getPayslipHeaders` (kepala slip + tanggal lahir untuk sandi, tidak disimpan di snapshot); attendance `overtimeHoursByEmployee` (jam nyata disetujui dari `attendanceFacts`, tanpa pengali TM-D6) + `alphaDaysByEmployee` (`payroll-facts.ts`, dipakai bersama jalur hitung Mat).
- Test: `modules/payroll/__tests__/payroll.policy.test.ts`, `tests/integration/payroll/payslips.test.ts` (13), `modules/attendance/__tests__/payroll-facts.test.ts` (3), shared `tests/payroll.test.ts`.

**2026-11-30 — rencana E1 Slip Gaji impor (PAY-D1–D12, PAY-D21–D24; belum ada kode):** dua jalur, satu skema (PAY-D24) — tabel E1 = bagian pertama sketsa rancangan hitung Mat: `payroll_periods` (PT, `period_start`/`period_end`, `cutoff_date`, `kind`, `source` `IMPORT`/`CALCULATED`, status), `payroll_runs` (`kind` `IMPORT` jejak unggah tanpa nilai / `CALCULATE`), `payslips` (snapshot kepala, total, THP, `version` + `superseded_at` untuk Revisi n, unik parsial satu slip aktif), `payslip_items` (`component_code`, `group`, `amount`); grant `payroll.payslip.manage`. File usulan: `apps/api/src/modules/payroll/payroll.{policy,service,repository,routes,contract}.ts`, `payslip-import.ts`, `payslip-pdf.ts` (`@cantoo/pdf-lib`, spike AES-256 lolos 2026-11-30), `packages/shared/src/payroll/`, web admin + tab Slip portal. Rancangan: [ESS design §4, §7.1, §9](../features/ess/design.md#4-slip-gaji-e1) · rumus: [payroll/rumus.md](../features/payroll/rumus.md). Baris tabel di bawah = rancangan lama Fase 8; disatukan dengan sketsa Mat saat P1.

### `payroll`
| Tabel | Isi penting |
|---|---|
| `tax_ter_rates`, `ptkp_values`, `bpjs_rates` | Konfigurasi tarif berlaku per tanggal (policy SUPER_ADMIN) |
| `salary_components` | `code`, `name`, `type` (earning/deduction), `is_fixed`, `is_taxable`, rumus |
| `employee_salary_structures` | Struktur gaji per karyawan, berlaku per tanggal |
| `employee_salary_items` | Nominal komponen per struktur |
| `payroll_periods` | `period`, `status` (`DRAFT`/`CALCULATED`/`LOCKED`/`PUBLISHED`) |
| `payroll_runs` | Eksekusi perhitungan + input snapshot |
| `payslips`, `payslip_items` | Hasil per karyawan + rincian komponen, BPJS, PPh 21 |
