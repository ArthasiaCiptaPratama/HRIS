# Template slip gaji (rujukan, tanpa data)

- `Template_Kosong_Slip_Gaji.xlsx` — template kosong dari pengguna (2026-11-30), sumber tampilan slip (PAY-D3/D8).
  Tidak berisi data karyawan (sel nilai "Null"/kosong).
- `render-libreoffice.png` — render template (LibreOffice, skala cetak template 64%).

Dipetakan ke kode (2026-12-01, permintaan pengguna "PDF + layar persis template"):

**Penyesuaian PAY-D36 (2026-12-02, permintaan pengguna):** satu baris kosong disisipkan setelah logo (baris 5), jadi
baris template ≥ 5 bergeser +1 di PDF (kepala 6–9, kotak 11–22, catatan Nett 23, THP 24, Benefits 27–35); label
"Payroll CutOff" → **"Periode"** berisi bulan + tahun periode slip ("Juni 2026", dari `period_start`, bukan tanggal
cut-off); kotak Deduction memakai kolom "Rp" (G) + nilai rata kanan (H) seperti Earnings, termasuk Total in IDR. Isi B–H
dipusatkan horizontal di A4 (`MARGIN_X`, celah kiri = kanan); nilai kepala terlalu panjang dibungkus dua baris (`wrap`). Tabel
di bawah = nomor baris template asli.

| Template | PDF `apps/api/src/modules/payroll/payslip-pdf.ts` | Layar `apps/web/src/features/payroll/slip-details.tsx` |
|---|---|---|
| `pageSetup` A4 potret skala 64%, margin 0,25/0,35 in; kolom A–H 4·34·15·17·4·38·15·17; baris 19 pt (2–3, 10–21 = 22 pt) | konstanta grid sama | dua kolom (≥ md), satu kolom di HP dengan urutan sama |
| Logo `xl/media/image1.png` di A1→B5 | `BRAND_LOGO_PNG_BASE64` (logo sama, potongan tepi beda) pada posisi anchor | `BrandLogo` |
| F2:H2 CONFIDENTIAL Arial tebal 12 merah, rata kanan | Helvetica tebal, merah | teks merah tebal |
| B5:B8 / F5:F8 label tebal 10; C:D / G:H nilai bergaris bawah; B5 "Payroll CutOff" + tanggal | baris 6–9; B6 **"Periode"** + bulan tahun (PAY-D36) | sama |
| B10:D21 / F10:H21 kotak garis medium, kepala & total `#D9D9D9`; Earnings kolom "Rp" (C) + nilai D; Deduction nilai G:H rata kiri | baris 11–22; **Deduction = Earnings**: "Rp" di G, nilai H rata kanan, Total in IDR "Rp" + nilai (PAY-D36) | kolom label · Rp · nilai sama di kedua kotak |
| F23:G23 TAKE HOME PAY tebal rata kanan; H23 `#FFF200` `"Rp" #,##0` | sama | sama |
| B26 Benefits * (garis bawah medium), B27:C31 label, D nilai rata tengah `#,##0;…;-` | sama | sama |
| B34 catatan miring 9 | sama | sama |
| — | Kompensasi (PAY-D6) = bagian tambahan bergaya Benefits di bawah catatan | sama |

Sengaja beda: font Calibri → Helvetica (font standar PDF); latar kuning sel isian D11:D13 (penanda isian di Excel)
tidak ditiru; periode ditulis "Juni 2026" (PAY-D36); nol tampil "-" sesuai format angka template. Label Deduction
terpanjang ("BPJS Ketenagakerjaan Pensiun (Employee)") lebih lebar dari kolom F, jadi di PDF hurufnya dikecilkan otomatis.
Label template "Pension" ditulis **"Pensiun"** (Employee & Company, PAY-D36); judul kolom lama tetap diterima saat unggah
(`PAYSLIP_LABEL_ALIASES`). Label "Periode:" dan "ID/Name:" bertitik dua; nama karyawan di ID/Name dicetak tebal.
