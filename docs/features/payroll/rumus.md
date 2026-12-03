# Rumus Payroll — satu tempat untuk dicek

> **Fungsi file ini:** semua rumus slip gaji & kompensasi dikumpulkan di satu halaman supaya bisa dicek cepat
> (permintaan pengguna 2026-11-30 17:0x WIB: "Untuk rumus rumus perhitunagn menurut saya sebaiknya di kumpulkan juga
> dalam dokumentasi docs agar bisa secara cepat di cek natni."). **Tanpa angka gaji orang.**
> Setiap rumus memuat rujukan keputusan dan **lokasi kode** (diisi saat kodenya ada; "–" = belum ada kode).
> Keputusan: [README payroll](README.md#keputusan) · rancangan jalur impor: [ESS design §4](../ess/design.md#4-slip-gaji-e1) ·
> rancangan jalur hitung: `docs/features/payroll/design.md` di branch `HRIS/Mat/Mac` (masuk develop saat merge Mat).

**Dua jalur, satu skema ([PAY-D24](README.md#pay-d24)):** jalur **impor** (E1, sekarang) memakai angka yang dihitung di
luar sistem; jalur **hitung** (Fase 8, rancangan Mat) menghitung sendiri. Keduanya mengisi tabel slip yang sama
(`payslips`, `payslip_items`) dan tampil dengan komponen yang sama.

## A. Jalur impor (E1) — berlaku

Simbol: `E_i` komponen Earnings, `D_j` komponen Deduction, `B_k` Benefits perusahaan, `K_*` komponen Kompensasi.
Semua nilai dari file impor (tabel massal atau laporan payroll finance, [PAY-D30](README.md#pay-d30)), kecuali yang ditandai "dihitung sistem".

| # | Rumus | Keterangan | Keputusan | Kode |
|---|---|---|---|---|
| A1 | `Total Earnings = Gaji Pokok + Tunjangan Tetap Fungsional + Tunjangan Tetap Makan & Transport + Rapel` | dihitung sistem (template `=SUM(D11:D20)`); Rapel sejak E1d | PAY-D3, PAY-D7, [PAY-D31](README.md#pay-d31) | `packages/shared/src/payroll.ts:computePayslipTotals` |
| A2 | `Total Deduction = BPJS Kesehatan (Employee) + BPJS TK Pensiun (Employee) + BPJS TK JHT (Employee) + PPh 21 + Pinjaman Karyawan` | dihitung sistem (template `=SUM(G11:G20)`); Pinjaman sejak E1d. Skema Nett: BPJS karyawan & PPh 21 kosong (ditanggung perusahaan, catatan di slip [PAY-D33](README.md#pay-d33)) | PAY-D3, PAY-D7, PAY-D31 | `computePayslipTotals` |
| A3 | `TAKE HOME PAY = Total Earnings − Total Deduction` | dihitung sistem (template `=D21-H21`); boleh negatif? → **ditolak saat validasi** (A9) | PAY-D3, PAY-D7 | – |
| A4 | `Benefits* = BPJS TK JHT + JKK + JKM + Pensiun + BPJS Kesehatan (Company)` | hanya ditampilkan; **tidak** masuk THP ("* the benefits that entitled for employee were not included in employee's take home pay") | PAY-D3 | – |
| A5 | `Total bersih Kompensasi = Lembur + THR + Bonus − Potongan Absen` | dihitung sistem; **THP slip tidak berubah**. Cicilan Kasbon **dihapus** (E1d): potongan pinjaman masuk Deduction (A2) supaya tidak dobel. Semua komponen nol → bagian disembunyikan ([PAY-D32](README.md#pay-d32)) | PAY-D6, [PAY-D21](README.md#pay-d21) → PAY-D31 | `computePayslipTotals` |
| A6 | `Jam lembur disetujui = Σ jam lembur berstatus disetujui milik karyawan dengan tanggal kerja dalam [period_start, period_end]` | info pendukung, **tanpa rupiah**; jam nyata yang disetujui (bukan jam setara pengali TM-D6) | PAY-D6, [PAY-D23](README.md#pay-d23) | – |
| A7 | `Hari tidak hadir = jumlah hari berstatus Alpha (tanpa keterangan) dalam [period_start, period_end]` | info pendukung, **tanpa rupiah**; izin/sakit/cuti tidak dihitung | PAY-D6, [PAY-D22](README.md#pay-d22), PAY-D23 | – |
| A8 | `[period_start, period_end] = bulan kalender periode` (tgl 1 s.d. akhir bulan) | cut-off tidak dicetak di slip; kepala slip menulis "Periode" = bulan periode ([PAY-D36](README.md#pay-d36)) | PAY-D23, PAY-D4 | – |

**A9. Validasi impor (semua-atau-tidak, [PAY-D7](README.md#pay-d7)):**
- NIP dikenal **dan** karyawan masuk cakupan periode: aktif kapan pun dalam bulan periode, PT saat cut-off ([PAY-D12](README.md#pay-d12)).
- Tidak ada NIP ganda. Tabel massal: kedua sheet ("Slip", "Kompensasi") ada dengan kolom sesuai urutan template. Laporan
  payroll: kolom wajib (NIP, GP, Upah Gross, Upah Nett, THP, Keterangan Gaji) dicari dari judulnya; NIP asing → seluruh
  file ditolak (PAY-D30).
- Laporan payroll: Gross/Nett/THP di file harus sama dengan A1/A12 (toleransi pembulatan A10); Keterangan Gaji wajib
  "Gross"/"Nett". Rekening beda dengan sistem = peringatan, bukan penolakan (PAY-D34).
- Setiap angka ≥ 0, maksimal 2 angka desimal, maksimal 13 digit sebelum koma (`Decimal(15,2)`); **sel kosong = 0**.
- THP (A3) ≥ 0. Total bersih Kompensasi (A5) boleh negatif? → **(usulan)** boleh, ditampilkan apa adanya dengan tanda minus.
- Baris pemegang grant sendiri ditolak untuk HR; SA yang mengisi ([PAY-D10](README.md#pay-d10)).
- Pesan kesalahan menyebut sheet, baris, kolom, dan jenis masalah — **tanpa nilai rupiah** (PROMPT §3 #7).

**A10. Desimal & pembulatan (jalur impor):**
- Disimpan apa adanya sebagai `Decimal(15,2)`; **tidak ada pembulatan** karena A1–A5 hanya penjumlahan/pengurangan
  angka berdesimal 2 (hasil tetap tepat). Perhitungan memakai sen `bigint`, tidak pernah `number` (PROMPT §4).
- **Laporan payroll ([PAY-D35](README.md#pay-d35)):** sel berpecahan > 2 desimal dibulatkan ke sen, setengah ke atas,
  lewat teks desimal (`reportMoneySchema`); total dihitung ulang dari nilai bulat. Selisih ≤ Rp1 dengan angka file =
  peringatan "selisih pembulatan"; > Rp1 = masalah (`checkReportTotals`, `REPORT_ROUNDING_TOLERANCE_CENTS`).
- Tampilan (layar & PDF): format `id-ID` dengan pemisah ribuan; sen ditampilkan hanya bila tidak `,00` **(usulan)**.

**A12. Laporan payroll finance (E1d, [PAY-D30](README.md#pay-d30)):** `Upah Gross = A1`, `Upah Nett = A1 − (BPJS
Kesehatan + BPJS TK JHT + BPJS TK JP + PPh 21)`, `THP = Upah Nett − Pinjaman Karyawan = A3`. Ketiganya hanya
dicocokkan, tidak disimpan; THP slip = hasil hitung sistem (`packages/shared/src/payroll.ts:checkReportTotals`).

**A11. Sandi PDF:** `tanggal lahir karyawan` format `DDMMYYYY` (mis. 17 Agustus 1990 → `17081990`); tanggal lahir
kosong → unduhan PDF ditahan ([PAY-D5](README.md#pay-d5), [PAY-D11](README.md#pay-d11)). Enkripsi AES-256.

## B. Jalur hitung (Fase 8) — **RANCANGAN**, belum berlaku

> Dari rancangan Mat (`HRIS/Mat/Mac` `docs/features/payroll/design.md` §6; keputusan Mat PAY-D1–D8 akan dinomori ulang
> menjadi **PAY-D13–D20** saat merge, lihat [README](README.md#penomoran-keputusan-jalur-hitung-mat)). **Tarif, batas, dan
> tabel tidak di-hardcode**: diambil dari tabel konfigurasi berlaku per tanggal (D-012, PROMPT §3 #10). Angka di bawah
> hanya **rujukan riset** untuk mengecek konfigurasi, bertanggal + bersumber, **(belum diverifikasi)** ke sumber primer.

`U` = upah sebulan dasar BPJS/lembur (gaji pokok + tunjangan tetap; daftar tunjangan tetap dari HR).

| # | Rumus | Rujukan angka (riset 2026-11-30, belum diverifikasi) | Keputusan | Kode |
|---|---|---|---|---|
| B1 | `BPJS Kesehatan karyawan = min(U, batas_kes) × tarif_kes_karyawan`; perusahaan = `min(U, batas_kes) × tarif_kes_perusahaan` | 1% / 4%; batas Rp12.000.000 (Perpres 64/2020) | D-012 | – |
| B2 | `JHT karyawan = U × tarif_jht_karyawan`; perusahaan = `U × tarif_jht_perusahaan` (tanpa batas) | 2% / 3,7% | D-012 | – |
| B3 | `JP karyawan = min(U, batas_jp) × tarif_jp_karyawan`; perusahaan = `min(U, batas_jp) × tarif_jp_perusahaan` | 1% / 2%; batas naik tiap Maret (2025: Rp10.547.400; 2026 belum dicek) (PP 45/2015) | D-012 | – |
| B4 | `JKK perusahaan = U × tarif_jkk(tingkat risiko PT)` | 0,24%–1,74% | D-012 | – |
| B5 | `JKM perusahaan = U × tarif_jkm` | 0,3% | D-012 | – |
| B6 | **PPh 21 masa Jan–Nov (TER):** `PPh = bruto bulan × tarif_TER(kategori, bruto bulan)`; kategori **A**: TK/0, TK/1, K/0 · **B**: TK/2, TK/3, K/1, K/2 · **C**: K/3 | PP 58/2023, PMK 168/2023; metode gross/gross-up/net = OD-1 (pengaturan per PT) | D-012, OD-1 | – |
| B7 | **PPh 21 masa terakhir (Desember / bulan keluar):** `PKP = bruto setahun − biaya jabatan − iuran pensiun/JHT karyawan − PTKP` (dibulatkan ke bawah ribuan); `PPh setahun = tarif Pasal 17 progresif × PKP`; `PPh masa terakhir = PPh setahun − Σ PPh masa sebelumnya` | biaya jabatan 5% maks Rp6.000.000/tahun; Pasal 17 (UU HPP): 5% ≤ 60 jt · 15% ≤ 250 jt · 25% ≤ 500 jt · 30% ≤ 5 M · 35% > 5 M; PTKP TK/0 Rp54 jt, +Rp4,5 jt kawin, +Rp4,5 jt per tanggungan (maks 3) | D-012, OD-1 | – |
| B8 | **Lembur:** `upah lembur = jam setara lembur disetujui × (1/173) × U` | jam setara = jam lembur × pengali TM-D6, sudah diterapkan modul TM | Mat PAY-D4 → PAY-D16 | – |
| B9 | **Potongan prorata:** `potongan = U × hari terpotong ÷ pembagi harian`; hari terpotong = Alpha + izin/cuti tanpa upah (`leave_types.is_paid = false`) | pembagi harian = Mat PAY-OD2 → **PAY-OD7** (21/22/25 hari kerja atau 30 hari kalender; menunggu HR); masuk/keluar di tengah periode = prorata hari kerja | Mat PAY-D5 → PAY-D17 | – |
| B10 | **THR:** masa kerja ≥ 12 bulan → `1 × U`; 1 ≤ masa kerja < 12 bulan → `(masa kerja bulan ÷ 12) × U` | Permenaker 6/2016 | Mat PAY-D1 → PAY-D13 | – |
| B11 | **Cuti keluar:** hak cuti dibayar di slip terakhir dengan dasar `exitWageBasis` (modul attendance) | – | Mat PAY-D6 → PAY-D18 | – |
| B12 | **Pembulatan jalur hitung:** satu aturan pembulatan rupiah di satu titik; input sama → hasil sama sampai rupiah terakhir (deterministik, dari snapshot) | aturan pastinya diputus di P2 | PLAN §5.5 | – |

Golden cases G1–G14 (rancangan Mat §8) wajib diverifikasi pihak luar sebelum jalur hitung dipakai (OD-3).

## C. Cara memperbarui file ini

- Rumus baru/berubah → ubah baris di sini **di commit yang sama** dengan kode/keputusannya; isi kolom **Kode** dengan
  `file:fungsi` (mis. `apps/api/src/modules/payroll/payslip-import.ts:computeTotals`).
- Angka tarif di bagian B **tidak** menjadi sumber konfigurasi; sumbernya tabel konfigurasi + dokumen resmi yang dicek.
