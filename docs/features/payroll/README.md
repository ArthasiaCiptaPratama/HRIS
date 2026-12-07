# Payroll

> **Kode prefix:** `PAY` · **Fase:** E1 Slip Gaji impor (portal [ESS](../ess/README.md)) → 8 hitung payroll · **PIC:** Oatse (E1) · **Branch:** `HRIS/Oatse/Linux-Windows` (develop) · **Saklar `FEATURES`:** `payslip` ([ESS-D8](../ess/README.md#ess-d8))
> **Status:** Rencana — jalur pertama **Slip Gaji dari impor per periode** (PAY-D1–D12, PAY-D21–D24, 2026-11-30), belum ada kode. Fase 8 hitung otomatis tetap rencana lanjutan (menunggu OD-1–OD-3)

Dua jalur, berurutan:
1. **Slip Gaji impor (E1, PAY-D1):** gaji dihitung di luar sistem, angka per periode diunggah lewat tabel massal,
   divalidasi, dipratinjau, diterbitkan ke portal karyawan sebagai rincian + PDF bersandi sesuai template pengguna.
   Kompensasi (lembur, THR, bonus, potongan absen, cicilan kasbon) ikut terbit dari sheet kedua.
2. **Payroll hitung (Fase 8, D-012):** komponen & struktur gaji, BPJS, PPh 21 TER, periode hitung → review → lock →
   terbit. **Ditunda sadar** oleh PAY-D1, tidak dibatalkan; nanti mengisi slip yang sama dengan `source = CALCULATED`.

**Dua jalur, satu skema ([PAY-D24](#pay-d24), keputusan pengguna 2026-11-30 17:0x WIB):** jalur impor (E1, Oatse) dan
jalur hitung (Fase 8, PIC Mat, rancangan di branch `HRIS/Mat/Mac` `design.md`) memakai tabel `payroll` yang sama
(`payroll_periods` mulai–akhir, `payroll_runs`, `payslips`, `payslip_items`). Untuk slip, keputusan pengguna yang
berlaku: PDF bersandi (PAY-D5), revisi untuk jalur impor (PAY-D4); jalur hitung tetap kunci final.

Nominal gaji hanya SUPER_ADMIN + pemegang grant `payroll.payslip.manage` untuk PT yang di-grant (PAY-D2) + karyawan atas slipnya sendiri.

Dokumen fitur ini: **README** (status, checklist, keputusan) · [rumus.md](rumus.md) (semua rumus, satu tempat) · [log.md](log.md). Rancangan slip impor ada di
[ESS design §4](../ess/design.md#4-slip-gaji-e1) (satu rancangan bersama portal). Induk: [PROGRESS](../../PROGRESS.md).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

### Jalur impor E1 — Slip Gaji impor (jalur pertama, 2026-11-30)
- [x] (tambahan 2026-12-04) Pratinjau memberi peringatan rekening sistem yang panjangnya tak biasa untuk bank dikenal, kecuali baris sudah memiliki peringatan rekening lain.
- [x] Rencana + keputusan PAY-D1–D8 (grill Q1–Q5, Q9, Q15; 2026-11-30) → [ESS design §4](../ess/design.md#4-slip-gaji-e1)
- [x] Keputusan terbuka yang memblokir E1 — ✔ PAY-OD2/OD5 → PAY-D9/D10, PAY-OD1/OD4 → PAY-D11/D12 (2026-11-30); PAY-OD3 (retensi) tetap terbuka bersama OD-11, hanya memblokir produksi
- [x] Skema `payroll` (`payroll_periods`, `payroll_runs`, `payslips`, `payslip_items` — PAY-D24, kompatibel rancangan Mat) + grant `payroll.payslip.manage` + migrasi — ✔ E1a 2026-11-30: migrasi `20261130084845_payroll_e1_payslip_import` (lokal, `db:check` tanpa selisih; unik parsial satu slip aktif), shared `payroll.ts` + izin
- [x] Policy + test matriks dulu (TDD): SA, HR ber-grant PT sendiri/lain, HR tanpa grant, HR_PERSONNEL, MANAGER, EMPLOYEE sendiri/orang lain — ✔ E1a: `payroll.policy.ts` 13 test + matriks integrasi
- [x] Tabel massal (2 sheet) → unggah → validasi semua-atau-tidak → pratinjau → terbitkan → Revisi n (versi lama tersimpan) — API ✔ E1a (`/payslip-periods*`, `/payslips/{id}*`, 13 test integrasi); web admin ✔ E1b 2026-12-01 (lokal, screenshot `QA/2026-12-01-ess-e1b/`)
- [x] Layar slip karyawan (portal) + PDF bersandi DDMMYYYY (pustaka PDF berenkripsi dipilih) + audit lihat/unduh — API ✔ E1a (`/payslips/me*`, PDF `@cantoo/pdf-lib` AES-256, 422 tanpa tanggal lahir PAY-D11, audit view/download); sisa: tab Slip portal (E1c) · tab Slip portal ✔ E1c 2026-12-01 (`/absen/slip`, rincian `/absen/slip/:periodId` layar penuh, kartu Beranda, PAY-D28/D29; saklar `payslip` true di develop)
- [~] Kompensasi + info pendukung tanpa rupiah (jam lembur disetujui, hari tidak hadir) — API ✔ E1a (fungsi bersama attendance `overtimeHoursByEmployee`/`alphaDaysByEmployee`, reviewer Mat); sisa: tampilan web
- [x] Web admin Payroll › Slip Gaji; notifikasi terbit/revisi tanpa angka — notifikasi ✔ E1a (in-app + push + email, tanpa angka); web admin ✔ E1b 2026-12-01: grup top nav **Payroll** › Slip Gaji › Periode Slip Gaji `/payroll/slip` (SA + HR_ADMIN ber-grant, saklar `payslip`), daftar/buat periode, detail (tabel massal, unggah → pratinjau, alasan revisi, Terbitkan dengan jumlah + total THP, Hapus draf, ⚠ tanpa tanggal lahir), ⋯ Rincian/Ubah/Riwayat versi/PDF
  - [x] (tambahan 2026-12-02) Tampilan detail & daftar periode lebih jelas — PAY-D37: kartu Ringkasan + Slip + Zona berbahaya, tabel dua baris berpaginasi (10/25/50), lencana status berwarna + ikon; screenshot `QA/2026-12-02-payroll-ux/` (data sintetis)
  - [x] (tambahan 2026-12-03) Pratinjau impor per orang + penyebab spesifik + bulan file + tiga jenis peringatan rekening — PAY-D38; screenshot `QA/2026-12-03-payroll-pratinjau/` (data sintetis)
- [~] **E1d impor laporan payroll finance** (PAY-D30–D35, 2026-12-02; rencana disetujui pengguna lewat supervisor-23) — shared (14 komponen, `reportMoneySchema`, `checkReportTotals`, `payslipVisibleSections`) · migrasi `20261202030253_payroll_e1d_salary_scheme` (lokal) · API pratinjau/commit format `PAYROLL_REPORT` (masalah + peringatan, skema, keterangan perubahan) · PDF/layar sembunyikan bagian kosong + catatan Nett · web unggah deteksi format (Codex) · menunggu screenshot data uji sintetis sebelum commit; tidak ke rilis
- [ ] Docs: codemap payroll, database, ERD, RELEASE (commit ditahan dari rilis sampai kata pengguna)

### Jalur hitung P0–P7 (PIC Mat; rancangan di `HRIS/Mat/Mac` `4cbd60f`, digabung Mat saat merge develop)

Checklist paket P0–P7, `design.md`, dan `rancangan/` milik Mat **tidak disalin ke develop**; Mat yang menggabungkan
dan menyelesaikan konflik README/log saat merge develop ↔ `HRIS/Mat/Mac`. Butir lama Fase 8 di bawah tetap sebagai
penanda sampai digantikan checklist Mat.
- [ ] Keputusan OD-1 (metode pajak), OD-2 (THR), OD-3 (verifikator)
- [ ] Golden cases disusun & diverifikasi pihak luar
- [ ] Skema + migrasi (tabel konfigurasi & struktur gaji; slip memakai tabel E1)
- [ ] Konfigurasi tarif BPJS, TER, PTKP
- [ ] Komponen gaji & struktur gaji per karyawan
- [ ] Perhitungan (TDD): BPJS, PPh 21 TER, perhitungan ulang masa pajak terakhir, lembur, potongan
- [ ] Periode: hitung → review → lock → terbit; snapshot
- [x] ~~Slip gaji (lihat & unduh)~~ → dikerjakan lebih dulu lewat jalur impor E1 (PAY-D1, 2026-11-30)
- [ ] Policy + test
- [ ] Web: konfigurasi, struktur gaji, proses payroll
- [ ] Formulir 1721-A1 (bukti potong tahunan) — backlog bersama Fase 8

## Keputusan

Isi lengkap keputusan lama di [decisions.md](../../decisions.md).

- [D-011](../../decisions.md#d-011) Gaji hanya SA; HR ber-grant tutup periode absensi — **diubah sebagian oleh PAY-D2**
- [D-012](../../decisions.md#d-012) BPJS + PPh 21 TER otomatis, tarif dari tabel — **ditunda sadar oleh PAY-D1** (tetap rencana Fase 8)

**Keputusan baru** (2026-11-30; grill pengguna lewat supervisor-17, teks pilihan di `.supervisor/STATUS.md` §2026-11-30 sore):

| ID | Keputusan | Alasan / sumber |
|---|---|---|
| <a id="pay-d1"></a>PAY-D1 | **Sumber angka slip = impor per periode.** Gaji tetap dihitung di luar sistem, diunggah per periode, divalidasi, dipratinjau, lalu diterbitkan (layar + PDF sesuai template). Hitung otomatis BPJS/PPh 21 (D-012, Fase 8 penuh) = fase lanjut; OD-1/2/3 tidak menghalangi slip impor tetapi tetap terbuka untuk Fase 8. **Mengubah urutan D-012 secara sadar** (ditunda, tidak dibatalkan). | Pengguna Q1 "Impor per periode (Recommended)" |
| <a id="pay-d2"></a>PAY-D2 | **Akses slip:** SA selalu boleh; HR_ADMIN tertentu bisa diberi grant baru **`payroll.payslip.manage`** (per PT yang ditugaskan, masa berlaku opsional, diaudit — pola grant yang ada). Pemegang grant melihat & mengelola nominal slip **hanya untuk PT yang di-grant**. Tanpa grant, HR tetap tidak melihat nominal (inti D-011 tetap). **Keputusan pengguna yang mengubah PROMPT §3 #6, D-011, dan PLAN §4.1/§4.2 ("gaji tidak pernah bisa di-grant") secara sadar** — pengecualian kedua setelah KTR-D13. | Pengguna Q2 "SA + grant khusus (Recommended)"; teks opsi: "SA selalu boleh; HR_ADMIN tertentu bisa diberi grant baru `payroll.payslip.manage` (per PT, ada masa berlaku, tercatat audit)… D-011 tetap: tanpa grant, HR tidak melihat nominal". Dicatat sebagai keputusan (bukan OD) atas arahan supervisor-17 2026-11-30 ±15:10 |
| <a id="pay-d3"></a>PAY-D3 | **Komponen = kolom tetap persis template** (12): Earnings Gaji Pokok, Tunjangan Tetap Fungsional, Tunjangan Tetap Makan & Transport; Deduction BPJS Kesehatan (Employee), BPJS TK Pension (Employee), BPJS TK JHT (Employee), PPh 21; Benefits perusahaan BPJS TK JHT, JKK, JKM, Pension, BPJS Kesehatan (Company) — tidak masuk THP. | Pengguna Q3 "Kolom tetap persis template" |
| <a id="pay-d4"></a>PAY-D4 | **Siklus:** periode = bulan + PT + tanggal cut-off. **Draf** (karyawan belum melihat) → **Terbitkan** (notifikasi). Salah angka → unggah ulang / ubah per karyawan → **"Revisi n"**; versi lama tetap tersimpan dan diaudit; karyawan dapat notifikasi. **Mengubah PLAN §5.5 "lock = tidak bisa diubah, koreksi di periode berikutnya" untuk jalur impor**; aturan lock tetap untuk jalur hitung Fase 8. | Pengguna Q4 "Draf→Terbit, revisi berversi (Recommended)" |
| <a id="pay-d5"></a>PAY-D5 | **Lihat slip:** cukup login, tanpa PIN tambahan. Rincian tampil di layar; **PDF diunduh dengan sandi tanggal lahir `DDMMYYYY`** (dijelaskan di layar). Slip **tidak** dikirim lewat email/WA; notifikasi hanya "slip terbit". **Setiap lihat & unduh diaudit.** Fallback tanggal lahir kosong: [PAY-D11](#pay-d11). | Pengguna Q5 "Login + PDF bersandi (Recommended)" |
| <a id="pay-d6"></a>PAY-D6 | **Kompensasi ikut file impor periode:** sheet kedua (Lembur, THR, Bonus, Potongan Absen, Cicilan Kasbon), terbit bersama slip dengan **total bersih sendiri**; info pendukung otomatis tanpa rupiah (jam lembur disetujui, hari tidak hadir periode itu). **THP slip tidak berubah.** KUTIPAN PENGGUNA: "lembur, THR, bonus, potongan absen, cicilan kasbon nanti masuk ke ESS kategori Kompensasi". | Pengguna Q9 "Ikut file impor periode (Recommended)" |
| <a id="pay-d7"></a>PAY-D7 | **File impor = tabel massal dibuat sistem:** semua karyawan aktif PT (NIP + nama terisi); sheet "Slip" 12 kolom, sheet "Kompensasi" 5 kolom. Validasi **semua-atau-tidak**: NIP dikenal dan ada di PT itu, angka ≥ 0, sel kosong = 0. Total & THP dihitung sistem. | Pengguna Q15 "Tabel massal dari sistem (Recommended)" |
| <a id="pay-d8"></a>PAY-D8 | **Template pengguna (`Template_Kosong_Slip_Gaji.xlsx`) = tampilan slip** di layar dan PDF (kepala CONFIDENTIAL, Payroll CutOff, ID/Name, Job Position, Organization, Grade/Level, PTKP, NPWP, Bank; Earnings/Deduction/THP; Benefits* + catatan). Kepala dibekukan ke versi slip saat terbit. | Pengguna Q15 (bagian "template dipakai sebagai tampilan slip"); permintaan awal 30 Nov |
| <a id="pay-d9"></a>PAY-D9 | **PDF slip dibuat saat diunduh** dari versi slip yang beku (hasil identik), **tidak disimpan** di storage; sandi = tanggal lahir terkini. | PAY-OD2, persetujuan supervisor-17 atas nama pengguna 2026-11-30 ±15:4x WIB |
| <a id="pay-d10"></a>PAY-D10 | **HR pemegang `payroll.payslip.manage` tidak boleh mengimpor/merevisi baris slip dirinya sendiri**: baris itu dilewati dengan pesan, SA yang mengisi (pola `canAdjustBalance`, PLAN §4.5 #1); HR tetap melihat slipnya sendiri seperti karyawan. | PAY-OD5 = a, persetujuan supervisor-17 atas nama pengguna 2026-11-30 ±15:4x WIB |
| <a id="pay-d11"></a>PAY-D11 | **Tanggal lahir kosong → unduhan PDF ditahan** dengan pesan "Lengkapi tanggal lahir lewat Ubah data untuk mengunduh PDF"; rincian di layar tetap tampil; halaman periode admin menampilkan daftar slip tanpa tanggal lahir agar HR melengkapi. Tanpa sandi pengganti (NIP/NIK) dan tanpa PDF tanpa sandi. | PAY-OD1; KUTIPAN PENGGUNA 2026-11-30 15:5x WIB (dialog supervisor-17): "Tahan unduhan PDF (Recommended)" |
| <a id="pay-d12"></a>PAY-D12 | **Cakupan periode:** tabel massal memuat karyawan yang **aktif kapan pun dalam bulan periode** di PT itu (masuk ≤ cut-off, keluar ≥ awal bulan); PT = PT saat cut-off. **Karyawan nonaktif** (tidak bisa login): SA/HR ber-grant mengunduh PDF bersandi slipnya untuk diserahkan (diaudit) — memenuhi PP 36/2021 Pasal 53 ayat (2). | PAY-OD4; KUTIPAN PENGGUNA 2026-11-30 15:5x WIB (dialog supervisor-17): "Ikut periode + HR unduhkan (Recommended)" |
| <a id="pay-d21"></a>PAY-D21 | **Total bersih Kompensasi = Lembur + THR + Bonus − Potongan Absen − Cicilan Kasbon** ([rumus A5](rumus.md#a-jalur-impor-e1--berlaku)). | Q-E1a, KUTIPAN PENGGUNA 2026-11-30 16:5x WIB: "Lembur+THR+Bonus−Potongan−Kasbon (Recommended)" |
| <a id="pay-d22"></a>PAY-D22 | **"Hari tidak hadir" di info pendukung = hari Alpha (tanpa keterangan) saja**; izin/sakit/cuti tidak dihitung (rumus A7). | Q-E1b, KUTIPAN PENGGUNA 2026-11-30 16:5x WIB: "Hanya Alpha (Recommended)" |
| <a id="pay-d23"></a>PAY-D23 | **Rentang info pendukung & periode E1 = bulan kalender periode** (tgl 1 s.d. akhir bulan = `period_start`–`period_end`); cut-off hanya tampilan (rumus A6–A8). | Q-E1c, KUTIPAN PENGGUNA 2026-11-30 16:5x WIB: "Bulan kalender periode (Recommended)" |
| <a id="pay-d24"></a>PAY-D24 | **Dua jalur, satu skema.** Slip **impor** (E1, Oatse) jalan sekarang sebagai jalur pertama; **hitung penuh** (Fase 8, PIC Mat) menjadi lanjutan yang mengisi tabel slip yang sama. Skema E1 mengikuti sketsa data rancangan Mat: `payroll_periods` (`period_start`/`period_end`, `kind`, + `source`, `cutoff_date`), `payroll_runs` (`IMPORT`/`CALCULATE`), `payslips` (+ `version`/`superseded_at` untuk Revisi n jalur impor), `payslip_items` (`component_code`, `group`). PAY-D1–D12 tetap; keputusan Mat dinomori ulang PAY-D13–D20 saat merge. Untuk slip berlaku PAY-D5 (PDF bersandi) dan PAY-D4 (revisi jalur impor); jalur hitung tetap kunci final (PLAN §5.5). | KUTIPAN PENGGUNA 2026-11-30 17:0x WIB (dialog bentrok payroll Mat): "Dua jalur, satu skema (Recommended)" |
| <a id="pay-d25"></a>PAY-D25 | **PDF serah memuat NPWP & nomor rekening utuh.** PDF slip yang diunduh SA/HR ber-grant `payroll.payslip.manage` (mis. untuk karyawan nonaktif, PAY-D12) — sama seperti PDF karyawan sendiri — tidak disamarkan; tetap bersandi tanggal lahir karyawan (PAY-D5) dan setiap unduhan diaudit. **Layar admin** (pratinjau periode, riwayat versi) tetap menyamarkan NPWP/rekening bila aktor tanpa `employee.personal.read` / `employee.bank.read`. | KUTIPAN PENGGUNA 2026-11-30 16:4x WIB (dialog supervisor-ad): "Utuh khusus PDF serah (Recommended)" |
| <a id="pay-d26"></a>PAY-D26 | **Batasan E1: PT tabel massal = PT karyawan saat ini.** Riwayat penempatan PT belum tersimpan, jadi "PT saat cut-off" (PAY-D12) dibaca sebagai PT saat tabel diunduh/diimpor; karyawan yang pindah PT di tengah bulan muncul di PT barunya. Rentang aktif mengikuti PAY-D23 (bulan kalender: masuk ≤ akhir bulan, keluar ≥ awal bulan; cut-off hanya tampilan). Riwayat PT → Backlog. | KUTIPAN PENGGUNA 2026-11-30 16:4x WIB (dialog supervisor-ad): "Terima, catat sebagai batasan (Recommended)" |
| <a id="pay-d27"></a>PAY-D27 | **Baris tanpa angka di tabel massal = dilewati, tanpa slip.** Tabel massal tetap memuat semua karyawan aktif PT, tetapi sel angka dikosongkan untuk karyawan yang belum punya slip (yang sudah punya slip terisi nilainya). Saat impor, NIP yang **semua sel angkanya kosong di kedua sheet** dilewati: tidak dibuat slip (slip lama, bila ada, tetap). Sel kosong di baris yang terisi tetap = 0 (PAY-D7); angka 0 yang diketik dihitung terisi. Pratinjau menampilkan jumlah "Dilewati". | KUTIPAN PENGGUNA 2026-12-01 11:1x WIB via supervisor-e6: Q1 "A — Dilewati, tanpa slip (Recommended)". |
| <a id="pay-d28"></a>PAY-D28 | **THP di tab Slip portal tampil langsung** (tanpa sembunyi •••• / tombol mata): cukup login (PAY-D5), layar milik karyawan sendiri. Beranda hanya menyebut bulan slip terakhir (tanpa rupiah). | KUTIPAN PENGGUNA 2026-12-01 11:xx WIB via supervisor-e6: Q-E1c-1 "A — tampil langsung (Recommended)". |
| <a id="pay-d29"></a>PAY-D29 | **Karyawan hanya melihat versi slip yang berlaku + alasan revisinya**; versi lama tidak ditampilkan di portal (tetap tersimpan & diaudit, terlihat admin di Riwayat versi). | KUTIPAN PENGGUNA 2026-12-01 11:xx WIB via supervisor-e6: Q-E1c-2 "A — versi berlaku + alasan (Recommended)". |

| <a id="pay-d30"></a>PAY-D30 | **Impor menerima laporan payroll finance apa adanya** ("LAPORAN PAYROLL …", judul kolom 2 baris) selain tabel massal. Format dideteksi dari judul kolom (bukan posisi; toleran spasi/baris baru/huruf besar); data = baris ber-NIP sampai "GRAND TOTAL"; No/Nama/Jabatan/Bank/Atas Nama/Lokasi Kerja/kolom tanpa judul diabaikan. Gross, Nett, THP di file **dihitung ulang** dari komponen (rumus A12); tidak cocok → masalah per baris tanpa angka. NIP asing / bukan PT periode → seluruh file ditolak (PAY-D7). | KUTIPAN PENGGUNA 2026-12-02 09:4x–10:0x WIB via supervisor-23 (dialog E1d): format impor "Terima file payroll ini langsung (Recommended)"; Q3 "Tolak seluruh file (Recommended)" |
| <a id="pay-d31"></a>PAY-D31 | **Komponen 12 → 14:** Rapel = Earnings `ARREARS`, Pinjaman Karyawan = Deduction `EMPLOYEE_LOAN` (tabel massal ikut). **Cicilan Kasbon dihapus dari Kompensasi** supaya potongan pinjaman tidak dobel — mengubah [PAY-D21](#pay-d21) (rumus A5). | KUTIPAN PENGGUNA 2026-12-02 09:4x–10:0x WIB via supervisor-23 (dialog E1d): "Rapel = Earnings, Pinjaman = Deduction (Recommended)" |
| <a id="pay-d32"></a>PAY-D32 | **Bagian Benefits* & Kompensasi disembunyikan bila semua komponennya nol** (layar admin, portal, PDF; `payslipVisibleSections`). Laporan finance tidak memuat keduanya; bisa diunggah terpisah nanti lewat tabel massal (baris laporan tidak menimpa nilai Benefits/Kompensasi yang sudah ada). | KUTIPAN PENGGUNA 2026-12-02 09:4x–10:0x WIB via supervisor-23 (dialog E1d): "Sembunyikan bila kosong (Recommended)" |
| <a id="pay-d33"></a>PAY-D33 | **Skema gaji per slip** (`payslips.salary_scheme` GROSS/NETT dari "Keterangan Gaji"; kosong di laporan = masalah; tabel massal mempertahankan skema slip lama). Slip Nett diberi catatan kecil di bawah Deduction: "Skema gaji: Nett — PPh 21 & BPJS karyawan ditanggung perusahaan"; Gross tanpa catatan. | KUTIPAN PENGGUNA 2026-12-02 09:4x–10:0x WIB via supervisor-23 (dialog E1d): Gross/Nett "Ya, catatan kecil (Recommended)" |
| <a id="pay-d34"></a>PAY-D34 | **Rekening di file hanya dibandingkan, tidak disimpan:** slip tetap memakai rekening sistem (snapshot). Nomor rekening (digit saja, nama bank tidak) berbeda/kosong di sistem → **peringatan** di pratinjau (••••+4 digit), bukan penolakan. "Keterangan Perubahan" (≥ 5 huruf) = alasan revisi bawaan slip itu saat periode terbit; alasan umum hanya wajib untuk baris berubah tanpa keterangan (atau impor tanpa perubahan, perilaku lama). Peringatan di pratinjau **digabung per jenis** (satu baris + jumlah + "Lihat daftar"); masalah yang memblokir tetap per baris (KUTIPAN PENGGUNA 2026-12-02 10:3x WIB via supervisor-23: "Digabung per jenis (Recommended)"). | KUTIPAN PENGGUNA 2026-12-02 09:4x–10:0x WIB via supervisor-23 (dialog E1d): rencana "Setuju (Recommended)"; Q2 "A — nomor saja (Recommended)" |
| <a id="pay-d35"></a>PAY-D35 | **Angka laporan berpecahan > 2 desimal (rumus prorata) dibulatkan ke sen, setengah ke atas** (`reportMoneySchema`, lewat teks desimal); total dihitung ulang dari nilai bulat. Selisih ≤ Rp1 terhadap Gross/Nett/THP file = peringatan "selisih pembulatan"; THP slip = hasil hitung ulang. Tabel massal tetap menolak > 2 desimal (PAY-D7). | KUTIPAN PENGGUNA 2026-12-02 09:4x–10:0x WIB via supervisor-23 (dialog E1d): Q1 "A — bulatkan ke sen (Recommended)" |
| <a id="pay-d36"></a>PAY-D36 | **Rapikan template slip** (PDF, rincian admin, portal): kotak Deduction memakai kolom "Rp" + nilai rata kanan seperti Earnings (termasuk Total in IDR); satu baris kosong antara logo dan kepala; label "Payroll CutOff" → **"Periode"** berisi bulan + tahun periode slip (`period_start`), tanpa tanggal. PDF: isi (kolom B–H) **dipusatkan horizontal** (celah kiri = kanan); nilai kepala yang terlalu panjang (Organization) dibungkus dua baris, tidak dipotong. Subjudul halaman admin diseragamkan: "PT … · Periode Juni 2026 · Cut-off 25 Juni 2026" (KUTIPAN PENGGUNA 11:2x "Seragamkan"; label BPJS panjang dibiarkan mengecil otomatis — "Biarkan"). Lanjutan 11:3x: label "Periode:" dan "ID/Name:" bertitik dua, nama karyawan tebal (layar + PDF); label "BPJS Ketenagakerjaan Pension (Employee/Company)" → **"Pensiun"** di semua tampilan (kode komponen tetap; judul kolom lama tetap diterima saat unggah). Mengubah tampilan [PAY-D8](#pay-d8). | KUTIPAN PENGGUNA 2026-12-02 11:0x WIB via supervisor-23: "Silahkan rapihkan template agar sisi Earning dan Dediction disamakan rapih …" |
| <a id="pay-d37"></a>PAY-D37 | **Tampilan admin periode slip.** Detail: tombol ← + judul + lencana status di luar kartu; aksi kanan [Unduh template] [Unggah ulang/revisi] + satu primer [Terbitkan]. Kartu **Ringkasan periode**: baris fakta label–nilai berikon segaris dengan angka (Perusahaan selebar 2 kolom, Cut-off, Diterbitkan "01 Des 2026 · 10.35 WIB" + "oleh <nama karyawan bertaut / peran akun>", email penerbit hanya tooltip; Draf = "Belum diterbitkan · Karyawan belum melihat slip"; API menambah `publisher` {employeeId, employeeName, role, email} secara aditif), lalu 4 angka ( Slip terisi x / y karyawan aktif, Total THP, Rata-rata THP dibulatkan ke rupiah, Tanpa tanggal lahir; peringatan sebagai baris di dasar kartu). Kartu **Slip karyawan (n)**: kolom Karyawan dua baris (nama + NIP), urut nama/NIP dari header, Kompensasi 0 = "—", versi = lencana "Revisi n", seluruh baris membuka rincian, ⋯ bertooltip; selalu dipaginasi, bawaan 10 baris, pilihan 10/25/50 disimpan per peramban (`TablePagination` bersama, label "Baris"), cari/urut untuk seluruh data dan kembali ke halaman 1. **Hapus draf** pindah ke kartu "Zona berbahaya" di bawah (hanya Draf). HP: kolom Kompensasi dan ⋯ disembunyikan (aksi ada di rincian). Daftar periode dalam kartu "Periode (n)", paginasi sama bila > 10 periode. **Lencana status**: Draf = kuning lembut + pensil, Terbit = hijau + centang (token tema, AA), ukuran besar + tooltip di samping judul. | KUTIPAN PENGGUNA 2026-12-02 16:0x–16:4x WIB via supervisor-23: "tampilan sekarnag terlihat kurang profesional dan trust…", "V1 — dua kartu + Zona berbahaya (Recommended)", "…dibatasin yg mucnul berapa per page nya", "\"Terbit\" / \"Draf\" ini perlu peningkatan juga", 16:5x "Cut-off … Diterbitkan … oleh admin… Perlu ditingkatkan lagi … kurang ter notice dan kurang jelas" |
| <a id="pay-d38"></a>PAY-D38 | **Pratinjau impor menjelaskan siapa & kenapa.** Baris masalah/peringatan = orang (nama + NIP), bukan baris Excel; nomor baris jadi info sekunder; kolom Sheet hanya untuk tabel massal. Penyebab NIP di luar daftar periode dibedakan (`code`): tidak ada di HRIS · belum disetujui · PT lain · keluar sebelum periode · masuk setelah periode; karyawan tersembunyi (IAM-D3) tetap pesan generik. Nama/id karyawan HRIS dan nama PT lain hanya dikirim bila karyawan dalam cakupan aktor (SA selalu). **Q-SEC (a):** akun bercakupan terbatas (PT tertentu / Head Office tersembunyi) mendapat satu pesan "NIP tidak ditemukan di PT yang Anda kelola. Periksa NIP atau minta Super Admin." untuk NIP tak dikenal, karyawan PT di luar cakupan, dan karyawan tersembunyi — penyebab lain (PT lain, keluar/masuk, belum disetujui) hanya untuk karyawan dalam cakupan, supaya impor tidak menjadi alat menebak karyawan PT lain. NIP tidak dipantulkan API (web membacanya dari file); nama dari file hanya di peramban, ditandai "(nama di file)". Galat commit tanpa nama. Bulan file (judul sel atas / nama file) ≠ bulan periode → satu peringatan di atas, tidak menghalangi simpan. Rekening dibedakan: angka 0 di depan hilang di data HRIS · berbeda · belum ada; tidak pernah menulis data karyawan dari file (slip memakai rekening sistem); "Buka profil" membuka panel profil bersama (`?pegawai=`) bila aktor berhak. Simpan sebagian (butir 5) tidak termasuk. | KUTIPAN PENGGUNA 2026-12-03 16:19 WIB via supervisor-cd: "kerjakan 1-4. Perhatikan juga UI dan UX nya. Jangan asal nambah component tampa memperhtikan UI dan UX nya."; Q1 (a) + Q2 (a) + Q-SEC (a, temuan review keamanan otomatis) persetujuan supervisor atas nama pengguna |

### Usulan rancangan hitung dari branch Mat (bukan keputusan)

**2026-12-01: Mat menyerahkan payroll sepenuhnya ke Oatse** (E1 impor + Fase 8 hitung; info lewat supervisor-e6 dari WA
Mat 11:29). Nomor cadangan **PAY-D13–D20 dan PAY-OD6–OD7 tidak dipakai** (dibiarkan kosong supaya nomor lain tidak
bergeser). Isi rancangan di branch `HRIS/Mat/Mac` (`4cbd60f`, 2026-11-30) di bawah hanya **rujukan usulan** untuk
Fase 8; tiap butir baru menjadi keputusan setelah ditanyakan ke pengguna (dengan nomor baru PAY-D28 dst.).

| Nomor di branch Mat | Nomor cadangan (tidak dipakai) | Isi usulan |
|---|---|---|
| PAY-D1 | PAY-D13 | THR dihitung sistem (run khusus, prorata < 12 bulan) — menjawab OD-2 untuk jalur hitung |
| PAY-D2 | PAY-D14 | PIC Mat; kode P1 setelah izin |
| PAY-D3 | PAY-D15 | Struktur gaji terpisah dari Upah Grade (TM-D6) |
| PAY-D4 | PAY-D16 | Lembur = jam setara × 1/173 × upah sebulan |
| PAY-D5 | PAY-D17 | Alpha & izin/cuti tanpa upah memotong prorata |
| PAY-D6 | PAY-D18 | Hak cuti keluar dibayar di slip terakhir. *"Slip orang lain hanya SA"* digantikan PAY-D2 (grant `payroll.payslip.manage`) |
| PAY-D7 | PAY-D19 | Slip web + HP + PDF server. *"PDF tanpa password tahap 1"* digantikan PAY-D5 (PDF bersandi) |
| PAY-D8 | PAY-D20 | Periode = tanggal mulai + akhir, bawaan satu bulan kalender per PT (dipakai skema E1, PAY-D24) |
| PAY-OD1 | PAY-OD6 | Cut-off periode payroll (bukan bulan kalender)? — sebagian dijawab: cut-off = kolom tampilan (PAY-D23) |
| PAY-OD2 | PAY-OD7 | Pembagi potongan harian (menunggu HR) |

Keputusan Q-E1a/b/c = PAY-D21–D23, dua jalur satu skema = PAY-D24, PDF serah utuh = PAY-D25, batasan PT = PAY-D26, baris tanpa angka dilewati = PAY-D27, THP portal = PAY-D28, versi di portal = PAY-D29, impor laporan payroll finance (E1d) = PAY-D30–D35, rapikan template = PAY-D36, tampilan admin periode = PAY-D37, pratinjau impor per orang = PAY-D38; keputusan baru berikutnya mulai
PAY-D39 / PAY-OD8.

## Keputusan terbuka

- [OD-1](../../decisions.md#od-1) Metode PPh 21 — Fase 8 saja
- [OD-2](../../decisions.md#od-2) THR dihitung sistem? — Fase 8 saja (THR di E1 = angka impor Kompensasi)
- [OD-3](../../decisions.md#od-3) Verifikator golden cases payroll — Fase 8 saja

| Kode | Pertanyaan | Rekomendasi | Memblokir | Status |
|---|---|---|---|---|
| <a id="pay-od1"></a>PAY-OD1 | Sandi PDF bila **tanggal lahir kosong** | **Unduh PDF ditahan** dengan pesan "Lengkapi tanggal lahir lewat Ubah data untuk mengunduh PDF"; rincian di layar tetap tampil; daftar "slip tanpa tanggal lahir" di halaman periode admin agar HR melengkapi. Alternatif ditolak: NIP (diketahui banyak orang), NIK (data sensitif lain), tanpa sandi (melanggar PAY-D5) | E1 | **terjawab → [PAY-D11](#pay-d11)** (2026-11-30) |
| <a id="pay-od2"></a>PAY-OD2 | PDF **dibuat saat unduh** atau **disimpan** di storage saat terbit | **Dibuat saat unduh** dari versi slip (data beku → hasil sama), tidak ada file slip mengendap di storage; sandi selalu tanggal lahir terkini. Simpan file hanya bila nanti perlu arsip PDF identik | E1 | **terjawab → [PAY-D9](#pay-d9)** (2026-11-30) |
| <a id="pay-od3"></a>PAY-OD3 | **Masa simpan** slip/versi & audit lihat/unduh | Slip & versi **10 tahun** (dokumen dasar pembukuan/pajak, UU KUP Pasal 28 ayat (11) — **belum diverifikasi**), audit ikut kebijakan audit yang ada; dikunci bersama [OD-11](../../decisions.md#od-11) | Rilis produksi E1 | Menunggu |
| <a id="pay-od4"></a>PAY-OD4 | Karyawan **keluar/masuk/pindah PT di tengah periode**: masuk tabel massal yang mana? Karyawan nonaktif (tidak bisa login, PLAN §4.5 #2) mendapat slip terakhirnya bagaimana? | Tabel massal = karyawan yang **aktif kapan pun dalam bulan periode** di PT itu (masuk ≤ cut-off, keluar ≥ awal bulan); PT = PT saat cut-off. Karyawan nonaktif: HR ber-grant/SA bisa **unduh PDF bersandi** slipnya untuk diserahkan (diaudit) | E1 | **terjawab → [PAY-D12](#pay-d12)** (2026-11-30) |
| <a id="pay-od5"></a>PAY-OD5 | Pemegang grant (HR) **mengimpor/merevisi baris slip dirinya sendiri** | **Ditolak** untuk HR (baris diri sendiri dilewati dengan pesan; SA yang mengisi), pola `canAdjustBalance` cuti & PLAN §4.5 #1; HR tetap melihat slipnya sendiri seperti karyawan lain | E1 | **terjawab → [PAY-D10](#pay-d10)** (2026-11-30) |

## Kode

Belum ada. Rencana file: [ESS design §11](../ess/design.md#11-struktur-folder-usulan) · detail modul: [payroll](../../codemap/payroll.md).

## QA

Belum ada dokumen QA.

Aturan & templat QA: skill `hris-qa-docs` ([docs/qa/README.md](../../qa/README.md)).
