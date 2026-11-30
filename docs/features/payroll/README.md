# Payroll

> **Kode prefix:** `PAY` · **Fase:** E1 Slip Gaji impor (portal [ESS](../ess/README.md)) → 8 hitung payroll · **PIC:** Oatse (E1) · **Branch:** `HRIS/Oatse/Linux-Windows` (develop) · **Saklar `FEATURES`:** `payslip` ([ESS-D8](../ess/README.md#ess-d8))
> **Status:** Rencana — jalur pertama **Slip Gaji dari impor per periode** (PAY-D1–D12, 2026-11-30), belum ada kode. Fase 8 hitung otomatis tetap rencana lanjutan (menunggu OD-1–OD-3)

Dua jalur, berurutan:
1. **Slip Gaji impor (E1, PAY-D1):** gaji dihitung di luar sistem, angka per periode diunggah lewat tabel massal,
   divalidasi, dipratinjau, diterbitkan ke portal karyawan sebagai rincian + PDF bersandi sesuai template pengguna.
   Kompensasi (lembur, THR, bonus, potongan absen, cicilan kasbon) ikut terbit dari sheet kedua.
2. **Payroll hitung (Fase 8, D-012):** komponen & struktur gaji, BPJS, PPh 21 TER, periode hitung → review → lock →
   terbit. **Ditunda sadar** oleh PAY-D1, tidak dibatalkan; nanti mengisi slip yang sama dengan `source = CALCULATED`.

Nominal gaji hanya SUPER_ADMIN + pemegang grant `payroll.payslip.manage` untuk PT yang di-grant (PAY-D2) + karyawan atas slipnya sendiri.

Dokumen fitur ini: **README** (status, checklist, keputusan) · [log.md](log.md). Rancangan slip impor ada di
[ESS design §4](../ess/design.md#4-slip-gaji-e1) (satu rancangan bersama portal). Induk: [PROGRESS](../../PROGRESS.md).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

### E1 — Slip Gaji impor (jalur pertama, 2026-11-30)
- [x] Rencana + keputusan PAY-D1–D8 (grill Q1–Q5, Q9, Q15; 2026-11-30) → [ESS design §4](../ess/design.md#4-slip-gaji-e1)
- [x] Keputusan terbuka yang memblokir E1 — ✔ PAY-OD2/OD5 → PAY-D9/D10, PAY-OD1/OD4 → PAY-D11/D12 (2026-11-30); PAY-OD3 (retensi) tetap terbuka bersama OD-11, hanya memblokir produksi
- [ ] Skema `payroll` (`payslip_periods`, `payslips`, `payslip_versions`, `payslip_imports`) + grant `payroll.payslip.manage` + migrasi
- [ ] Policy + test matriks dulu (TDD): SA, HR ber-grant PT sendiri/lain, HR tanpa grant, HR_PERSONNEL, MANAGER, EMPLOYEE sendiri/orang lain
- [ ] Tabel massal (2 sheet) → unggah → validasi semua-atau-tidak → pratinjau → terbitkan → Revisi n (versi lama tersimpan)
- [ ] Layar slip karyawan (portal) + PDF bersandi DDMMYYYY (pustaka PDF berenkripsi dipilih) + audit lihat/unduh
- [ ] Kompensasi + info pendukung tanpa rupiah (jam lembur disetujui, hari tidak hadir)
- [ ] Web admin Payroll › Slip Gaji; notifikasi terbit/revisi tanpa angka
- [ ] Docs: codemap payroll, database, ERD, RELEASE (commit ditahan dari rilis sampai kata pengguna)

### Fase 8 — Payroll hitung (lanjutan; ditunda sadar oleh PAY-D1)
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

## Usulan Fase 8 hitung (Mat, belum diputuskan)

Bukan keputusan. Untuk E1 berlaku PAY-D1–D12 di atas. Diajukan ke Oatse/pemilik projek untuk Fase 8.

| ID | Usulan | Status terhadap develop |
|---|---|---|
| PAY-U1 | THR dihitung sistem sebagai payroll run khusus, termasuk prorata < 12 bulan (menjawab OD-2 untuk Fase 8). | Untuk E1 **digantikan** PAY-D6 (THR = angka impor Kompensasi); tetap usulan Fase 8. OD-2 tetap terbuka untuk Fase 8. |
| PAY-U2 | PIC Mat; kode P1 dimulai setelah izin Oatse/pemilik projek. | **Digantikan:** PIC E1 = Oatse. Usulan: Mat menawarkan diri untuk Fase 8 hitung, menunggu Oatse/pemilik projek. |
| PAY-U3 | Struktur gaji payroll terpisah dari Upah Grade (TM-D6); nominal hanya SA (D-011); Upah Grade tetap untuk estimasi/dashboard; THL di luar payroll (KTR-D8). | Bagian "nominal hanya SA" **digantikan** PAY-D2 (SA + grant `payroll.payslip.manage` per PT); sisanya usulan Fase 8. |
| PAY-U4 | Lembur di slip = jam setara lembur disetujui dari TM × 1/173 upah sebulan (pokok + tunjangan tetap). | Usulan Fase 8 (di E1 lembur = angka impor, PAY-D6). |
| PAY-U5 | Alpha dan izin/cuti tanpa upah memotong prorata; jenis lain dibayar penuh; penanda `isPaid` di `leave_types` pada P5. | Usulan Fase 8 (di E1 = "Potongan Absen" impor, PAY-D6). |
| PAY-U6 | Hak cuti karyawan keluar dibayar lewat slip terakhir; status hak keluar menjadi dibayar otomatis saat slip terbit; slip orang lain hanya SA. | Bagian akses **digantikan** PAY-D2/PAY-D12; hak keluar di slip = usulan Fase 8. |
| PAY-U7 | Slip di web + HP + PDF server-side (pdf-lib); PDF tanpa sandi tahap 1; unduh lewat endpoint ber-auth + audit; email tanpa nominal. | "Tanpa sandi" **digantikan** PAY-D5/PAY-D9 (PDF bersandi, dibuat saat unduh); bagian lain sejalan. |
| PAY-U8 | Periode payroll = tanggal mulai + akhir, bawaan satu bulan kalender per PT. | Sejalan dengan PAY-D4 (bulan + PT + cut-off). |

Keputusan terbuka usulan:
- **PAY-UOD1** (dulu PAY-OD2 Mat; bukan PAY-OD2 develop) Pembagi potongan harian (mis. 21/22/25 hari kerja, atau 30 hari kalender)? Menunggu HR. Pertanyaan cut-off Mat (dulu PAY-OD1) terjawab PAY-D4 develop.

Usulan paket Fase 8 (dulu daftar P0–P7 Mat):
- [x] **P0 — Rancangan + panduan UI + demo statis + dokumentasi cepat** (selesai: design.md, panduan UI, demo statis `rancangan/`, dokumentasi cepat)
- [ ] **P1 — Fondasi:** skema + migrasi lokal, konfigurasi tarif BPJS/TER/PTKP, CRUD komponen/struktur gaji, policy deny-by-default + audit, test 200/400/401/403, layar web di balik saklar `payroll`
- [ ] **P2 — Mesin hitung (TDD):** BPJS, lembur, potongan prorata, PPh 21 TER (setelah OD-1), golden cases oleh pihak luar (setelah OD-3)
- [ ] **P3 — Periode:** hitung → tinjau → kunci → terbit; snapshot; notifikasi tanpa nominal
- [ ] **P4 — Slip:** web, PDF server (pdf-lib), `/absen/slip`
- [ ] **P5 — Integrasi TM/cuti:** periode tertutup, lembur, Alpha, cuti tanpa upah (`isPaid`), hak keluar → slip terakhir
- [ ] **P6 — App HP:** Arthasia-Mobile `HRIS/Mat/IOS`, cek cepat + pengajuan cepat, koordinasi Oatse
- [ ] **P7 — THR**

Tautan: [design.md](design.md) · [rancangan/index.html](rancangan/index.html) · [dokumentasi cepat QA](../../qa/quick/2026-11-30-payroll-cuti-demo.md)

Asal: commit 4cbd60f (Mat), dinomori ulang 2026-11-30 setelah merge develop (pilihan pengguna P(a)).
