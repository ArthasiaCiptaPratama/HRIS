# Log — Payroll

### 2026-12-04 — Peringatan panjang rekening di pratinjau slip (Oatse, via Codex luna-high)
- **Dikerjakan:** shared menambah `ACCOUNT_LENGTH` dan helper tanpa nomor rekening; API mengecek rekening sistem bila tak ada warning rekening lain; UI mengelompokkan kode sebagai perbaikan profil.
- **Keputusan:** panjang rekening tetap peringatan dan hanya bank dikenal yang dicek.
- **Verifikasi (tree utama):** helper shared diuji (BRI 14 digit, warning lain, bank tak dikenal); test integrasi `payroll/payslips.test.ts` ditambah kasus BRI 14 digit → `ACCOUNT_LENGTH` (15 test ✔, DB lokal); typecheck/biome/boundaries ✔; web payroll ✔.
- **Berikutnya:** RELEASE #133 kandidat gel. 49.

Entri terbaru di **atas**. Format satu entri (salin):

```
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-12-03 — Pratinjau impor per orang, penyebab spesifik, bulan file, rekening (Oatse)
- **Dikerjakan:** checklist "(tambahan 2026-12-03) Pratinjau impor per orang …" — butir 1–4 serah-terima supervisor-cd (butir 5 simpan sebagian tidak dikerjakan). API `PayslipImportIssue` + `code`/`fullName`/`employeeId` (aditif), penyebab NIP di luar periode, tiga jenis peringatan rekening; web parser nama per baris + bulan file, pratinjau dikelompokkan per jenis dengan satu baris per orang, "Buka profil" lewat panel profil bersama.
- **Keputusan:** PAY-D38 (Q1 (a) nama PT/karyawan hanya dalam cakupan aktor; Q2 (a) bulan beda cukup peringatan).
- **Verifikasi:** typecheck ✔ · biome ✔ (1 peringatan lama) · boundaries ✔ · shared 532 · api 1800 · web 711 (1 skip) ✔. Uji lokal Zen headless (file laporan sintetis dari karyawan seed): screenshot `QA/2026-12-03-payroll-pratinjau/` s1–s4 (desktop 1366 + HP 390); "Buka profil" membuka panel profil dan pratinjau tetap ada setelah ditutup. Periode uji Desember 2026 dihapus lagi (payroll lokal 0 periode).
- **Masalah / catatan:** galat commit (400) memuat `code` tanpa nama/id; NIP tidak dipantulkan API (test "diagnostics never echo identifiers"). Data payroll lokal dikosongkan atas KUTIPAN PENGGUNA 16:23 (audit log tidak dihapus).
- **Lanjutan (commit perapian):** 4 perapian UI dari review supervisor-cd (garis antar orang seragam; keterangan kelompok = tindakan saja, tanpa mengulang judul — `splitMessage`; "Buka profil" bergaya tautan brand; PT lain "Terdaftar di PT lain: <PT>." dan baris hanya nama PT) + Q-SEC (a): review keamanan otomatis atas `7b09dc0` menandai oracle keberadaan NIP lintas PT → akun bercakupan terbatas mendapat satu pesan untuk NIP tak dikenal/di luar cakupan/tersembunyi. Screenshot s1–s4 diambil ulang tanpa skala bingkai (garis 1 px hilang bila diskalakan).
- **Berikutnya:** butir 5 (simpan sebagian) menunggu keputusan pengguna.

### 2026-12-02 — Tampilan admin periode slip lebih jelas (Oatse)
- **Dikerjakan:** checklist "Web admin Payroll › Slip Gaji" sub-item PAY-D37. Dua varian nyata dibandingkan (V1 kartu
  terpisah + Zona berbahaya, V2 satu panel + menu Lainnya); pengguna memilih V1, V2 dan saklar sementara `?v=`/`?ps=`
  dihapus. Tabel slip: Karyawan dua baris, Revisi n, "—" untuk 0, paginasi 10/25/50 (localStorage
  `hris.pageSize.*`, `TablePagination` + prop `sizes`), HP tanpa kolom Kompensasi/⋯. Daftar periode dalam kartu,
  cut-off di bawah bulan di HP, paginasi bila > 10. Lencana status Draf/Terbit berwarna + ikon (`PeriodStatusBadge`
  `size="lg"` di judul). Baris meta kalimat abu → fakta label–nilai (Perusahaan, Cut-off, Diterbitkan tanggal + jam WIB
  + penerbit bernama/peran, email di tooltip; API `publisher` aditif). `PageHeader` + prop `leading`/`breadcrumb` (aditif), `divideMoney` (rata-rata dibulatkan).
- **Keputusan:** PAY-D37 (KUTIPAN PENGGUNA 16:0x–16:5x via supervisor-23). Label pemilih tetap "Baris" seperti tabel
  lain (keputusan supervisor, konsistensi app).
- **Verifikasi:** typecheck ✔ · biome ci ✔ (1 warning lama di API) · check:boundaries ✔ · test payroll 49/49 (baru:
  paginasi 27 slip, cari kembali ke hal 1, ukuran tersimpan; penerbit bertaut / peran tanpa email) · integrasi API payroll 14/14 (`publisher`) · suite web penuh (lihat RELEASE #127). Screenshot
  desktop 1366 + HP 390 di `QA/2026-12-02-payroll-ux/` dengan data sintetis (periode Okt/Nov/Des 2026; tabel 34 baris
  dari respons yang dilipatgandakan di peramban, tanpa tulis DB).
- **Masalah / catatan:** garis antarbaris yang kadang hilang di screenshot = artefak subpiksel headless.
- **Berikutnya:** —

### 2026-12-02 — Rapikan template slip (Oatse)
- **Pemicu:** KUTIPAN PENGGUNA 11:0x WIB lewat supervisor-23 (Deduction pakai "Rp" seperti Earnings, baris kosong di
  bawah logo, "Payroll CutOff" → "Periode" bulan + tahun).
- **Dikerjakan:** `payslip-pdf.ts` (baris template ≥ 5 bergeser +1, logo berhenti di atas baris 5, `formatPayslipMonth`
  menggantikan `formatPayslipDate`, Earnings/Deduction memakai helper yang sama label · Rp · nilai, Total in IDR ikut);
  `slip-details.tsx` (prop `cutoffDate` → `periodStart`, kolom `MONEY_ROW` sama di kedua kotak, `pt-5` di bawah logo);
  pemanggil admin + portal; pemetaan `template/README.md`.
- **Lanjutan (KUTIPAN PENGGUNA 11:2x):** PDF dipusatkan horizontal (render 1075 px: celah kiri 95 px, kanan 97 px);
  nilai Organization panjang dibungkus dua baris; subjudul admin "PT … · Periode … · Cut-off …"; teks bantu form periode
  tidak lagi menyebut "Payroll CutOff".
- **Lanjutan (KUTIPAN PENGGUNA 11:3x):** "Periode:" / "ID/Name:" bertitik dua; nama karyawan tebal (PDF: teks berbagian
  `parts`, kata berfont sama digabung per run); label Pension → Pensiun (Employee & Company) + `PAYSLIP_LABEL_ALIASES`
  untuk tabel massal lama; parser laporan menerima judul "Pension"/"Pensiun".
- **Keputusan:** PAY-D36.
- **Verifikasi:** lihat laporan commit. Screenshot sintetis `QA/2026-12-02-payroll-e1d/p1–p2` (render PDF) + `t1–t2`.
- **Catatan:** "Periode" diambil dari `period_start`. Bila cut-off jatuh di bulan lain (form periode mengizinkan
  tanggal bebas), slip tetap menulis bulan periode. Di DB lokal semua periode ber-cut-off di bulan yang sama.

### 2026-12-02 — E1d impor laporan payroll finance (Oatse)
- **Pemicu:** tugas supervisor-23; rencana + Q1–Q3 disetujui pengguna (KUTIPAN PENGGUNA 2026-12-02 10:0x WIB).
- **Dikerjakan:** shared (Rapel `ARREARS`, Pinjaman Karyawan `EMPLOYEE_LOAN`, kasbon keluar dari Kompensasi,
  `SALARY_SCHEMES`, `reportMoneySchema`, `checkReportTotals`, `payslipVisibleSections`, format impor
  `PAYROLL_REPORT`); migrasi `20261202030253_payroll_e1d_salary_scheme` (`payslips.salary_scheme`); API pratinjau/commit
  laporan (masalah tanpa angka, `warnings`, `revisionReasonRequired`, Keterangan Perubahan = alasan revisi per slip,
  rekening dibandingkan ber-masking); PDF + `slip-details` sembunyikan bagian kosong + catatan Nett; web unggah deteksi
  format (Codex sol-medium, fixture sintetis).
- **Keputusan:** PAY-D30–D35.
- **Verifikasi:** lihat laporan commit. File asli finance hanya dibaca lokal untuk struktur (tidak disalin ke repo/test/log).
- **Tambahan:** peringatan pratinjau digabung per jenis (`groupWarnings`, keputusan pengguna 10:3x). File asli dicoba di
  localhost (pratinjau 58 baru, 0 masalah) dengan 58 karyawan uji lokal (hanya NIP/nama/jabatan; skrip di scratchpad,
  penanda departemen "[UJI E1d] Impor Payroll"). Screenshot data sintetis: `QA/2026-12-02-payroll-e1d/` (periode uji
  lokal Juni 2026). Catatan: 3 slip sintetis sempat tersimpan di periode lokal Januari 2027 yang dipakai pengguna;
  dihapus dari DB lokal atas KUTIPAN PENGGUNA 10:4x WIB "Hapus 3 slip palsu" (3 slip + itemnya, SQL tepat sasaran,
  db:which = localhost; slip periode 61 → 58, slip pengguna tidak disentuh).
- **Berikutnya:** screenshot data uji sintetis → OK pengguna → commit develop (tidak ke rilis).

### 2026-12-01 — E1c tab Slip di portal karyawan (Oatse)
- **Dikerjakan:** `features/ess/pages/portal-payslip.tsx` (tab Slip: slip terbaru + THP + [Lihat rincian] [PDF], periode
  lama sebagai daftar, kosong = satu kalimat), `portal-payslip-detail.tsx` (rute `/absen/slip/:periodId`, layar penuh di
  bingkai HP, `SlipDetails` template + info pendukung, alasan revisi versi berlaku, kaki tetap sandi PDF / Ubah data bila
  tanggal lahir kosong), kartu "Slip terakhir" di Beranda (bulan saja); `useMyPayslips`/`useMyPayslip`, skema portal
  (`basePeriodSchema`, `mySlipSchema`); saklar `payslip` → true di develop.
- **Keputusan:** PAY-D28 (THP tampil langsung), PAY-D29 (versi berlaku + alasan).
- **Verifikasi:** lihat laporan commit; screenshot HP 390 px `QA/2026-12-01-ess-e1b/v4-10…15`.

### 2026-12-01 — PDF + layar slip persis template (Oatse)
- **Pemicu:** KUTIPAN PENGGUNA 11:xx lewat supervisor-e6 "kenapa ga pake template yg kemarinn??" + "Ya, PDF + layar persis
  template (Recommended)".
- **Dikerjakan:** `payslip-pdf.ts` ditulis ulang mengikuti grid template (pageSetup 64%, kolom/baris, logo anchor, kotak
  medium, abu-abu `#D9D9D9`, THP `#FFF200`, angka `#,##0` nol "-", tanggal Indonesia, penanda "Revisi n" kecil);
  `slip-details.tsx` (admin, dipakai juga portal E1c) mengikuti tata letak yang sama; `formatTemplateMoney` (web) =
  `formatPayslipMoney` (api). Rujukan template + pemetaan sel: [template/README.md](template/README.md). Tambahan kecil
  untuk E1c: `pdfAvailable` di `GET /payslips/me/{periodId}` (PAY-D11, tombol PDF portal nonaktif sejak awal).
- **Catatan Mat:** payroll diserahkan sepenuhnya ke Oatse; cadangan PAY-D13–D20/PAY-OD6–OD7 tidak dipakai (README).
- **Verifikasi:** lihat laporan commit; perbandingan `QA/2026-12-01-ess-e1b/v4-01-pdf-vs-template.png`.

### 2026-12-01 — PDF slip admin: sandi menyebut pemilik (Oatse)
- **Pemicu:** pengguna mengira sandi PDF Hendra Gunawan salah. DB lokal punya dua "Hendra Gunawan" (ACP-2018-0004 lahir
  1982-12-08, ACP-2025-0018 lahir 1996-06-21); PDF milik ACP-2018-0004 terbuka dengan 08121982 — kode benar.
- **Dikerjakan:** kaki dialog rincian admin "Sandi PDF: tanggal lahir <NIP> · <Nama> (DDMMYYYY)" (pilihan A pengguna,
  tanpa menampilkan tanggal lahir); test integrasi PDF jalur admin dengan sandi dihitung dari tanggal lahir di DB
  (1996-06-21 → 21061996; 19960621/20061996/08121982 ditolak).
- **Verifikasi:** typecheck ✔ · test payroll api 13 ✔ · web payroll 27 ✔.

### 2026-12-01 — E1b web admin Slip Gaji (Oatse + Codex sol-medium)
- **Dikerjakan:** `apps/web/src/features/payroll/` baru — `pages/periods-page.tsx` (daftar periode per PT + Periode baru),
  `pages/period-page.tsx` (detail: Unduh tabel massal, Unggah → pratinjau Baru/Berubah/Sama/Masalah, alasan revisi bila
  Terbit, Terbitkan dengan jumlah slip + total THP, Hapus draf, ⚠ tanpa tanggal lahir PAY-D11, tabel urut NIP + ⋯
  Rincian/Ubah/Riwayat versi/Unduh PDF), `import.ts` (validasi struktur lokal), `import-preview.tsx`,
  `edit-slip-dialog.tsx`, `slip-details.tsx` (tampilan template), `api.ts`, `schemas.ts`, `format.ts` (`formatMoney`,
  `sumMoney` bigint). Nav grup **Payroll** (opsi A pengguna), rute `/payroll/slip[/:id]` di balik saklar `payslip`
  (tetap `false` sampai E1c), `access.managePayslips`. Masking NPWP/rekening tetap di API (PAY-D25).
- **Codex:** `1130-164314-e1b-web-admin` berhenti karena kuota Codex habis; `cw verify` ulang ✔, review Claude, diterapkan
  lalu dilengkapi Claude (total THP, urut NIP, memuat riwayat, placeholder bulan untuk Firefox, key biome, test sumMoney).
- **Verifikasi:** typecheck ✔ · `bunx biome ci .` ✔ (1 peringatan lama) · boundaries ✔ · test shared 514 / api 1690 / web 628 ✔ ·
  uji manual Zen headless DB lokal (SA): 11 screenshot `QA/2026-12-01-ess-e1b/`; HR tanpa grant → Akses ditolak.
- **Temuan:** `.env` lokal berisi SMTP + FCM sungguhan → menerbitkan/merevisi slip di dev mengirim email/push nyata;
  uji memakai API dengan salinan env tanpa SMTP/FCM.
- **Audit UI/UX (KUTIPAN PENGGUNA 10:xx lewat supervisor-e6, "Check the UI/UX don't make ai slop…"):** dialog Periode
  baru memakai pilihan Bulan/Tahun + `DatePicker` baru (`components/ui/date-picker.tsx`, sepasang `DateRangePicker`,
  format Indonesia); lencana Draf `secondary` / Terbit `success`; uang `Rp …` rata kanan `tabular-nums`, nol diredupkan;
  `BackLink` + lencana di samping judul (pola review Penerimaan); aksi di baris toolbar (judul tidak terdesak di 1024 px);
  Hapus draf pindah ke menu ⋯ (destruktif); ringkasan Jumlah slip/Total THP/Total Kompensasi/Diterbitkan; rincian &
  riwayat versi di dialog tengah (kepala + kaki Unduh PDF/Ubah tetap; panel samping ditolak pengguna 10:3x); dialog Ubah berkelompok
  (Earnings/Deduction/Benefits/Kompensasi) dengan kaki THP tetap; EmptyState/Skeleton; kode keputusan dihapus dari teks
  UI. Screenshot `*-v2.png` (1366 px, 1024 px).
- **Review UX alur kerja (KUTIPAN PENGGUNA 10:4x–11:1x lewat supervisor-e6; mockup disetujui "Setuju, implementasi"):**
  satu aksi utama per status (Draf kosong = empty state "Unduh tabel massal"; Draf berisi = Terbitkan; Terbit = tanpa
  tombol utama, "Unggah revisi"); baris fakta di bawah judul (n dari N karyawan aktif · total THP · ⚠ tanpa tanggal lahir ·
  terbit oleh siapa); pratinjau berisi daftar perubahan THP lama → baru, "Dilewati", "Baris Excel", alasan tombol
  nonaktif; konfirmasi Terbitkan menyebut akibat + karyawan aktif tanpa slip; toast + langkah berikutnya; nama berkas
  `Slip-Gaji_<PT>_<bulan>.xlsx` / `Slip-Gaji_<NIP>_<bulan>[_revisi-n].pdf`; tabel slip = `ListPanel` + `DataTable`
  (pola Semua Karyawan Aktif) dengan urut NIP/nama/THP/Kompensasi/Versi di klien + cari nama/NIP; rincian = dialog
  tengah (bukan panel samping). Tanpa penanda langkah (permintaan pengguna).
- **API (tanpa migrasi):** PAY-D27 di `prepareImport` (+ `summary.skipped`) dan template (sel kosong untuk karyawan tanpa
  slip); `changes` di respons preview/commit; `adminPeriodSchema` (`slipCount`, `employeeCount` di detail,
  `publishedByName`) untuk daftar/detail/buat/terbit — portal karyawan tetap `periodSchema`. Repo `activeSlipOwners`.
  Test integrasi +1 (template kosong, dilewati, angka 0 dihitung, daftar perubahan, info periode, portal tanpa info admin).
- **Keputusan:** PAY-D27.
- **Berikutnya:** E1c tab Slip portal.

### 2026-11-30 — PAY-D25 PDF serah utuh, PAY-D26 batasan PT (Oatse)
- **Dikerjakan:** `downloadPdf` jalur admin tidak lagi menyamarkan NPWP/rekening (layar admin tetap tersamar); test integrasi memata-matai `buildPayslipPdf` untuk PDF HR tanpa grant baca (uji mutasi: merah tanpa fix). PAY-D26 + Backlog "riwayat PT" di PROGRESS.
- **Keputusan:** PAY-D25, PAY-D26 — KUTIPAN PENGGUNA 16:4x WIB lewat supervisor-ad. Catatan: PAY-D12 "masuk ≤ cut-off" dibaca menurut PAY-D23 (bulan kalender, cut-off hanya tampilan) — perilaku E1a tetap.
- **Verifikasi:** lihat entri commit di bawah / laporan.
- **Berikutnya:** E1b web admin (mockup letak menu dulu).

### 2026-11-30 — E1a backend Slip Gaji impor (Oatse + Codex sol-high)
- **Dikerjakan:** checklist jalur impor E1: skema + migrasi `20261130084845_payroll_e1_payslip_import` + grant `payroll.payslip.manage`; shared `payroll.ts`; policy + matriks; API periode / tabel massal xlsx 2 sheet / impor pratinjau+commit semua-atau-tidak / terbit / Revisi n (hanya baris berubah, versi lama `superseded_at`) / edit per karyawan / riwayat versi / portal `me` / PDF bersandi AES-256 (`@cantoo/pdf-lib` 2.11.1); fungsi bersama attendance `overtimeHoursByEmployee` + `alphaDaysByEmployee` (reviewer Mat) dan employee `listPayslipEmployees` + `getPayslipHeaders`. Codex `1130-155102-e1a-payroll` terputus karena kernel panic ±16:05; diff parsialnya diterapkan ke tree, lalu diselesaikan dan direview di sesi Claude (import organization di `directory.service.ts` dijadikan statis; test `grants-batch` memakai `PERMISSIONS.length + 1` karena izin bertambah 15 → 16).
- **Keputusan:** tidak ada keputusan baru. Asumsi: PT di tabel massal = PT karyawan **saat ini** (riwayat PT belum ada; PAY-D12 menyebut PT saat cut-off); kepala slip dibekukan ulang saat terbit; PDF admin memasking NPWP/rekening bila aktor tanpa `employee.personal.read`/`employee.bank.read`.
- **Verifikasi:** `bun run typecheck` ✔ · `bunx biome ci .` ✔ (1 peringatan lama `roster-edit.service.ts:584`) · `bun run check:boundaries` ✔ 0 pelanggaran · `bun run test` ✔ shared 514 · api 1689 · web 604 · `db:check` tanpa selisih (DB lokal).
- **Masalah / catatan:** API tidak bersaklar (ESS-D8: saklar hanya web) → commit E1 **tidak** di-merge ke rilis sampai kata pengguna. Retensi PAY-OD3 masih terbuka (blok produksi).
- **Commit:** `9b346de` (CI 46389859788 ✔) + `8989a4b` (CI 46390551793 ✔), push `HRIS/Oatse/Linux-Windows`.
- **Tambahan (review keamanan setelah push):** `deletePeriod` → 403 untuk HR bila draf memuat baris yang hanya boleh disentuh SA (baris dirinya sendiri PAY-D10 / karyawan tersembunyi IAM-D3) + test integrasi. Terbit tetap aksi tingkat PT (tidak mengubah angka).
- **Berikutnya:** E1b web admin Payroll › Slip Gaji (mockup letak menu dulu), E1c tab Slip portal.

### 2026-11-30 — Dua jalur satu skema, rumus.md, PAY-D21–D24 (Oatse)
- **Dikerjakan:** baca rancangan payroll Mat (`origin/HRIS/Mat/Mac` `4cbd60f`: design.md + README PAY-D1–D8 Mat);
  usulan kompatibilitas skema disetujui. [rumus.md](rumus.md) baru (semua rumus jalur impor + rancangan jalur hitung,
  tanpa angka gaji orang); README dua bagian (jalur impor E1 / jalur hitung P0–P7 Mat); tabel cadangan nomor
  keputusan Mat; ESS design §7.1 + codemap payroll/database memakai tabel rancangan Mat (`payroll_periods` mulai–akhir,
  `payroll_runs`, `payslips` + versi, `payslip_items`). Spike `@cantoo/pdf-lib` 2.11.1 (scratchpad): AES-256 rev 6,
  tanpa/salah sandi ditolak, sandi benar terbaca, ±230 ms di Bun. File branch Mat tidak diubah.
- **Keputusan:** PAY-D21 (Q-E1a rumus Kompensasi), PAY-D22 (Q-E1b hanya Alpha), PAY-D23 (Q-E1c bulan kalender) —
  KUTIPAN PENGGUNA 16:5x; PAY-D24 dua jalur satu skema — KUTIPAN PENGGUNA 17:0x "Dua jalur, satu skema (Recommended)".
  PAY-D13–D20 / PAY-OD6–OD7 dicadangkan untuk keputusan Mat (nomor ulang saat merge).
- **Verifikasi:** cek tautan relatif + anchor.
- **Berikutnya:** E1a (shared, skema + migrasi, policy, API, fungsi attendance bersama — reviewer Mat).

### 2026-11-30 — PAY-OD1/OD4 dijawab pengguna (Oatse)
- **Keputusan:** PAY-D11 (tanggal lahir kosong → unduhan PDF ditahan), PAY-D12 (aktif kapan pun dalam bulan, PT saat
  cut-off; nonaktif → SA/HR unduhkan PDF) — KUTIPAN PENGGUNA 15:5x WIB lewat supervisor-17. Sisa PAY-OD3 (retensi).
- **Verifikasi:** dokumen saja.

### 2026-11-30 — PAY-OD2/OD5 terjawab (Oatse)
- **Keputusan:** PAY-D9 (PDF dibuat saat unduh dari versi beku, tidak disimpan), PAY-D10 (HR ber-grant tidak
  mengimpor/merevisi baris slip dirinya; SA yang mengisi) — persetujuan supervisor-17 atas nama pengguna ±15:4x WIB.
  Sisa: PAY-OD1, PAY-OD4 (ke pengguna), PAY-OD3 (retensi, OD-11).
- **Verifikasi:** dokumen saja.

### 2026-11-30 — Jalur Slip Gaji impor direncanakan (Oatse)
- **Dikerjakan:** README diperbarui: jalur pertama = Slip Gaji impor per periode (E1 portal [ESS](../ess/README.md)),
  Fase 8 hitung = lanjutan; checklist E1 baru; item Fase 8 "Slip gaji (lihat & unduh)" dialihkan ke E1. Rancangan di
  [ESS design §4](../ess/design.md#4-slip-gaji-e1). Tanpa kode.
- **Keputusan:** PAY-D1–D8 (grill pengguna Q1–Q5, Q9, Q15, 2026-11-30 lewat supervisor-17). D-012 ditunda sadar;
  D-011/PROMPT §3 #6 diubah sebagian (PAY-D2); PLAN §5.5 lock → revisi berversi untuk jalur impor (PAY-D4).
  Terbuka: PAY-OD1–OD5.
- **Verifikasi:** dokumen saja (cek tautan & ID, lihat log ESS).
- **Berikutnya:** jawaban PAY-OD1–OD5 → rencana implementasi E1 setelah E0.

Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

