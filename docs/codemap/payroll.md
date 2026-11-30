# Codemap — `payroll`

> Detail modul `payroll`, dipindah utuh dari `CODEMAP.md` §2/§3/§6 pada 2026-10-13. Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul) · peta modul: [CODEMAP §5](../CODEMAP.md#5-peta-modul). Fitur pemakai: [payroll](../features/payroll/README.md).

## Tabel & rincian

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
