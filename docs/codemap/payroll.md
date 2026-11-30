# Codemap — `payroll`

> Detail modul `payroll`, dipindah utuh dari `CODEMAP.md` §2/§3/§6 pada 2026-10-13. Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul) · peta modul: [CODEMAP §5](../CODEMAP.md#5-peta-modul). Fitur pemakai: [payroll](../features/payroll/README.md).

## Tabel & rincian

**2026-11-30 — rencana E1 Slip Gaji impor (PAY-D1–D8, belum ada kode):** tabel usulan `payslip_periods` (PT + bulan + cut-off, `DRAFT`/`PUBLISHED`, `source` `IMPORT`/`CALCULATED`), `payslips` (periode × karyawan), `payslip_versions` (append-only: snapshot kepala, 12 komponen template, total & THP, 5 kompensasi + total bersih, alasan revisi), `payslip_imports` (jejak unggah tanpa nilai); grant `payroll.payslip.manage` (enum `Permission`, iam). File usulan: `apps/api/src/modules/payroll/payroll.{policy,service,repository,routes,contract}.ts`, `payslip-import.ts`, `payslip-template-xlsx.ts`, `payslip-pdf.ts` (PDF bersandi — `pdf-lib` terpasang tidak mendukung enkripsi), `packages/shared/src/payroll/`, web `apps/web/src/features/payroll/` (admin) + tab Slip di portal (`features/ess/`). Rancangan: [ESS design §4, §7.1, §9](../features/ess/design.md#4-slip-gaji-e1). Tabel Fase 8 di bawah tetap rencana; `payroll_periods`/`payslips` Fase 8 akan memakai tabel slip E1 (`source = CALCULATED`), disatukan saat rencana Fase 8.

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
