# Riset — ESS Portal Karyawan + Slip Gaji

> Diakses 2026-11-30. Riset web dikerjakan worker `agy-research` (Gemini 3.8 Flash) untuk supervisor-17; hasil mentah
> di `~/.cache/agy-research/20261130-141058-*.md` (4 file, tidak di repo). Isi riset = petunjuk, bukan fakta final.
> Klaim yang belum dicek ke sumber primer ditandai **(belum diverifikasi)**. Yang dicek sendiri oleh sesi HRIS ditandai
> **(dicek)** dengan sumbernya.
> Rangkuman keputusan: [README](README.md) · rancangan: [design.md](design.md).

## 1. Kewajiban slip gaji (bukti pembayaran upah)

- **(dicek)** PP No. 36 Tahun 2021 tentang Pengupahan, **Pasal 53** (teks dari PDF resmi
  `peraturan.go.id/files3/pp-no-36-tahun-2021_asli.pdf`, diekstrak `pdftotext` 2026-11-30):
  - (1) "Upah wajib dibayarkan oleh Pengusaha kepada Pekerja/Buruh yang bersangkutan."
  - (2) "Pengusaha wajib memberikan bukti pembayaran Upah yang memuat rincian Upah yang diterima oleh Pekerja/Buruh
    pada saat Upah dibayarkan."
  - (3) "Pembayaran Upah oleh Pengusaha dilakukan berdasarkan Perjanjian Kerja, Peraturan Perusahaan, atau Perjanjian
    Kerja Bersama."
  - (4) Upah dapat dibayarkan ke pihak ketiga berdasarkan surat kuasa (penjelasan: surat kuasa wajib mencantumkan batas
    waktu/periode).
  - Penjelasan ayat (1)–(3): "Cukup jelas."
- **(dicek)** Pasal 79 ayat (1) PP 36/2021: pelanggaran Pasal 53 ayat (2) dikenai **sanksi administratif** bertahap
  (teguran tertulis, pembatasan kegiatan usaha, penghentian sementara alat produksi, pembekuan kegiatan usaha).
- **(dicek, metadata saja)** Halaman BPK `peraturan.bpk.go.id/Details/161909/pp-no-36-tahun-2021`: PP 36/2021 berstatus
  berlaku, diubah oleh **PP 51/2023** (10 Nov 2023; abstrak: formula & penetapan upah minimum, dewan pengupahan) dan
  **PP 49/2025** (perubahan kedua). Apakah Pasal 53/79 ikut diubah **belum diverifikasi** pasal per pasal (abstrak PP
  51/2023 tidak menyebut bukti pembayaran upah).
- Bentuk slip tidak diatur rinci (tidak ada format wajib). Isi template pengguna (identitas, periode/cut-off, komponen
  pendapatan, potongan, THP) sudah memuat "rincian Upah yang diterima". Slip elektronik di portal **(belum
  diverifikasi)** dianggap memenuhi bila bisa diakses karyawan saat upah dibayar — praktik umum produk HRIS.

**Implikasi:** slip harus terbit **saat** upah dibayar → tanggal terbit periode dicatat (PAY-D4); karyawan yang tidak
bisa login (nonaktif, PLAN §4.5 #2) tetap berhak atas bukti upah bulan terakhirnya → SA/HR mengunduhkan PDF (PAY-D12).

## 2. Regulasi angka di slip (relevan untuk Fase 8 hitung; slip impor tidak menghitung)

Semua **(belum diverifikasi)** — dari agy, mengutip JDIH BPK:
- BPJS Kesehatan 5% (4% perusahaan, 1% karyawan), batas upah Rp12.000.000 (Perpres 64/2020).
- BPJS TK: JHT 5,7% (3,7% / 2%); JP 3% (2% / 1%) dengan batas upah naik tiap Maret (2025: Rp10.547.400); JKK
  0,24–1,74% (perusahaan); JKM 0,3% (perusahaan).
- PPh 21 TER (PP 58/2023, PMK 168/2023): Jan–Nov tarif efektif kategori A/B/C menurut PTKP; Desember dihitung ulang
  tarif Pasal 17 setahun.
- Tarif tetap disimpan di tabel konfigurasi saat Fase 8 (PROMPT §3 #10); slip impor hanya menyimpan angka.

## 3. Modul ESS di produk HRIS Indonesia

**(belum diverifikasi)** — agy, dari halaman fitur Talenta (Mekari), Gadjian, LinovHR, KantorKu, Jibble:
- **MVP umum:** absen HP (GPS + selfie), cuti/izin + saldo + approval atasan, lembur, **slip gaji** lihat/unduh, ajukan
  perubahan data diri.
- **Lanjutan:** reimbursement (foto struk, batas per grade, approval berjenjang ke finance), **kasbon/pinjaman/EWA**
  dengan potongan cicilan otomatis di payroll, **formulir 1721-A1** (bukti potong PPh 21 tahunan) di slip Desember,
  permintaan surat (Surat Keterangan Kerja, paklaring) dengan template + tanda tangan digital.
- **Posisi HRIS ini:** MVP sudah ada kecuali slip (E1). Reimbursement (E2) dan surat/permintaan (E3) masuk; kasbon =
  backlog (ESS-D7); 1721-A1 = backlog bersama Fase 8 (butuh hitung pajak tahunan).

## 4. Pola UX slip gaji

**(belum diverifikasi)** — agy, dari pusat bantuan Talenta, BambooHR, Deel, Workday, Gadjian:
- Daftar per periode (terbaru di atas; BambooHR menampilkan 6 bulan terakhir) → rincian berjenjang (THP, bruto,
  potongan) → unduh PDF.
- **Dua model keamanan:** produk lokal (Talenta) memakai sandi slip terpisah (bawaan tanggal lahir) + OTP sebelum
  angka tampil; produk global memakai MFA aplikasi tanpa sandi PDF. Pengguna memilih login saja + PDF bersandi
  tanggal lahir (PAY-D5).
- **Terbit:** admin meninjau ringkasan bruto–neto, mengunci, lalu terbit manual atau terjadwal (Talenta *Scheduled
  Publish*). Jadwal terbit = ide lanjutan (tidak di E1).
- **Koreksi:** produk global tidak mengubah slip terbit; koreksi lewat *off-cycle run* atau periode berikutnya. Pengguna
  memilih **revisi berversi** (PAY-D4) — lebih sederhana untuk slip impor, jejak tetap lengkap.
- **Cut-off ganda** (Talenta): cut-off absensi/lembur terpisah dari cut-off gaji. Di sini periode slip punya satu
  tanggal cut-off (PAY-D4); periode absensi tetap D-071.
- **Impor Excel vs hitung di sistem:** banyak produk mendukung keduanya (template impor gaji Talenta, unggah massal
  slip Deel). Mendukung PAY-D1 sebagai langkah pertama.

## 5. Pengajuan (reimbursement, kasbon, lembur, koreksi, surat)

**(belum diverifikasi)** — agy:
- **Reimbursement/kasbon:** kategori, nominal, tanggal transaksi, (kasbon: tenor/cicilan); foto struk/faktur wajib;
  sebagian produk memakai OCR & cek struk ganda; batas per grade; setelah disetujui disinkronkan ke payroll (dibayar
  bersama gaji atau dipotong cicilan).
- **Alur umum:** Karyawan → Atasan (operasional) → HR/Finance (cek kebijakan, pembayaran).
- **Surat Keterangan Kerja:** keperluan (KPR, visa, kredit bank, beasiswa) + instansi tujuan; data induk terisi otomatis
  ke template; ke HR/Admin.
- **Formulir umum:** formulir kustom untuk permintaan lain (aset, tukar shift).

**Implikasi rancangan:** reimbursement multi-item dengan bukti per item (ESS-D2) sejalan dengan praktik umum. OCR, cek
struk ganda, batas per grade, dan sinkron otomatis ke payroll = ide lanjutan (tidak di E2). Form Administrasi E3 tanpa
template otomatis dulu (ESS-D11).

## 6. Teknis (dicek di repo)

- **(dicek)** `apps/api/package.json`: `pdf-lib` 1.17.1 (dipakai BAST aset, SP, Formulir Aplikasi). pdf-lib 1.17.1 tidak
  menyediakan enkripsi/sandi PDF (**dari pengetahuan umum pustaka, belum diverifikasi ke dokumentasi**) → E1 butuh
  pustaka lain atau fork; dipilih di rencana E1 setelah cek registry npm (versi, lisensi, umur ≥ 2 minggu).
- **(dicek)** `apps/web/package.json`: `read-excel-file` 9.3.10 untuk membaca Excel di web.
- **(dicek)** Mesin approval: mode `PARALLEL` / `SINGLE`, langkah `MANAGER` / `HR` (`apps/api/prisma/schema/approval.prisma`);
  belum ada mode berurutan → ESS-D10.
- **(dicek)** Data kepala slip yang sudah ada: `employees` (NIP, nama, PT, jabatan, unit, grade/level),
  `employee_personal.birth_date/ptkp_status/npwp_number`, `employee_bank_accounts`. Belum ada: cut-off, nominal.
- **(dicek)** Template pengguna dibaca dari `xl/sharedStrings.xml` + `xl/worksheets/sheet1.xml` (rumus D21, H21, H23 di §4.1 design).

## 7. UU PDP No. 27/2022

**(belum diverifikasi)** — agy: slip memuat data pribadi keuangan; praktik baik = PDF bersandi atau portal
terautentikasi. Rancangan: akses login + audit + PDF bersandi + tanpa kirim email/WA (PAY-D5); bukti reimburse di bucket
private (ESS-D9); masa simpan ikut OD-11 (ESS-OD4, PAY-OD3).
