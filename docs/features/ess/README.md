# ESS — Portal Karyawan (Employee Self Service)

> **Kode prefix:** `ESS` (portal & pengajuan) · slip gaji & kompensasi memakai `PAY` ([payroll](../payroll/README.md)) · **Fase:** E0–E4 (lihat [ESS-D6](#ess-d6)) · **PIC:** Oatse · **Branch:** `HRIS/Oatse/Linux-Windows` (develop) · **Saklar `FEATURES`:** `essPortal`, `payslip`, `reimbursement`, `adminRequests` ([ESS-D8](#ess-d8))
> **Status:** Berjalan — rencana docs 2026-11-30 (grill Q1–Q15, ESS-D1–D11); **E0 kerangka Portal Karyawan ✔ develop 2026-11-30** (saklar `essPortal`, rilis `false`); **E1a backend Slip Gaji ✔ develop 2026-11-30**; **E1b web admin ✔ 2026-12-01**; **E1c tab Slip portal ✔ 2026-12-01** (saklar `payslip` true di develop, rilis tetap false); berikutnya E2 Reimbursement

Satu **Portal Karyawan** mobile-first untuk semua yang dikerjakan karyawan sendiri: absen, cuti, koreksi, lembur,
**reimbursement**, **form administrasi**, **slip gaji + kompensasi**, dan profil (data diri, dokumen, aset, SP).
PWA `/absen` yang sudah ada diperluas menjadi portal ini; isi `/ess` "Layanan Mandiri" pindah ke tab Profil.
Menu admin (HR/SA) tetap di web biasa. App Flutter (`Arthasia-Mobile`) mengikuti susunan yang sama per fase.

Permintaan pengguna 2026-11-30 (teks persis + jawaban grill: `.handoff/2026-11-30-1500-supervisor-ke-HRIS-rencana-ess-slip-gaji.md`,
`.supervisor/STATUS.md` §2026-11-30 sore). KUTIPAN PENGGUNA: "Focus ke feature: Slip Gaji (pakai template …) yang
berarti feature ESS: 1. Pengajuan Cuti …, Pengajuan gaji, dan Pengajuan lainnya 2. Absensi (APP PWA Kita mirip)
3. Payroll : Lebih ke Slip Gaji Yang berarti tinggal misahin dari yg ada, intinya untuk karyawan."

Dokumen fitur ini: **README** (status, checklist, keputusan) · [design.md](design.md) · [research.md](research.md) · [log.md](log.md).
Induk: [PROGRESS](../../PROGRESS.md). Fitur terkait: [payroll](../payroll/README.md) (PAY-D1–D8),
[time-management](../time-management/README.md) (absen/cuti/koreksi/lembur, milik Mat), [arsip](../arsip/README.md) (D-054 Layanan Mandiri).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

- [x] **Rencana** (2026-11-30)
  - [x] Riset web 4 topik (agy, Gemini Flash) + cek primer PP 36/2021 Pasal 53 → [research.md](research.md)
  - [x] Survei kode: `/ess`, PWA `/absen`, cuti (kartu `tm-cuti`), approval, payroll kosong, data kepala slip, pustaka PDF/Excel
  - [x] Grill Q1–Q15 dijawab pengguna (supervisor-17, 30 Nov ±14:20–14:55 WIB) → ESS-D1–D7, PAY-D1–D8
  - [x] Rancangan: istilah, alur, mesin status, model data, API, akses, nav + mockup, PDF + sandi, audit, saklar, risiko → [design.md](design.md)
  - [x] Docs rencana di develop: commit `docs: rencana portal karyawan ess dan slip gaji impor` (2026-11-30; hash & CI di handoff Hasil + laporan supervisor)
  - [~] Keputusan terbuka dijawab bertahap — ✔ ESS-OD2/OD3/OD5 → ESS-D8–D10, PAY-OD2/OD5 → PAY-D9/D10 (2026-11-30 ±15:4x); ✔ ESS-OD1 → ESS-D11, PAY-OD1 → PAY-D11, PAY-OD4 → PAY-D12 (pengguna 15:5x); sisa ESS-OD4/PAY-OD3 (retensi, bersama OD-11, tidak memblokir develop)
  - [ ] Rencana implementasi E0 disetujui
- [x] **E0 Kerangka Portal Karyawan** (web; [design §8](design.md#8-susunan-portal--mockup)) — rencana disetujui 2026-11-30 (supervisor atas nama pengguna); screenshot v2 disetujui pengguna (KUTIPAN 16:4x "Commit + push"); commit `feat: kerangka portal karyawan ess (ess-d1)` di develop (hash & CI di [log.md](log.md))
  - [x] Mockup nav: pengguna memilih **B — lima tab biasa** (KUTIPAN PENGGUNA 2026-11-30 16:0x WIB); Clock In/Out pindah ke kartu "Absen hari ini" di Beranda + tab Absen
  - [x] Screenshot 390 px + desktop (`QA/2026-11-30-ess-e0/`, 8 png + 4 `-v2`) dilihat pengguna sebelum commit (Q6); revisi 1–3 (saldo cuti sama, "Pengajuan saya", tab Profil) dikerjakan dulu (KUTIPAN 16:3x)
  - [x] Bottom nav [Beranda][Absen][Pengajuan][Slip][Profil] (`PortalBottomNav`, `portalTabFor`); Beranda: banner data, absen hari ini (`TodayPanel`), saldo cuti, slip terakhir (tersembunyi sampai `payslip`), Perlu ditindaklanjuti, Perlu keputusan Anda (atasan/HR)
  - [x] Tab Absen `/absen/kehadiran` = layar absen lama tanpa ubin yang pindah (Koreksi, Ajukan Lembur, Cuti, Approval, Layanan Mandiri, Profil)
  - [x] Tab Pengajuan: Cuti · Koreksi · Ajukan Lembur (halaman yang ada, logika/API tidak diubah; ESS-D5) · Reimbursement & Form Administrasi "Segera" · Ubah Data (`/absen/profil?tab=data`) + daftar "Pengajuan saya" (status, terbaru dulu; revisi pengguna 16:3x)
  - [x] Tab Slip: "Slip gaji segera hadir" (E1)
  - [x] Tab Profil: `MobileProfilePage` + isi `/ess` (`EssPage embedded`); `/ess` → `/absen/profil` (query ikut) untuk akun tertaut karyawan, akun lain tetap halaman web
  - [x] Saklar `essPortal` (develop true; rilis false = PWA lama utuh), `payslip`/`reimbursement`/`adminRequests` false; TM-D30 tetap (EMPLOYEE → `/absen` = Beranda portal)
  - [~] Kabari Mat — draf dikirim ke supervisor 2026-11-30; WA dikirim supervisor setelah pengguna konfirmasi
  - [x] Test web: `ess-portal.test.tsx` (nav, tab aktif, Beranda, Pengajuan, Slip, Profil, `/ess`), `ess-portal-off.test.tsx` (saklar mati), `employee-absen-home.test.tsx` disesuaikan; tanpa ubahan API/migrasi
  - (tambahan 2026-11-30: kuota Codex habis) poin 5–6 dikerjakan Claude sendiri, bukan Codex
- [x] **E1 Slip Gaji + Kompensasi** ([payroll README](../payroll/README.md), PAY-D1–D8) — E1a backend ✔ 2026-11-30 (skema, API, PDF bersandi, test); E1b web admin ✔ 2026-12-01 (`/payroll/slip`); E1c tab Slip portal ✔ 2026-12-01 (PAY-D28/D29)
  - [ ] Skema `payroll` (periode impor, slip berversi, kompensasi) + migrasi; grant `payroll.payslip.manage`
  - [ ] Unduh tabel massal (2 sheet) → unggah → validasi semua-atau-tidak → pratinjau → terbitkan → revisi n
  - [ ] Layar slip karyawan (rincian = tampilan template) + PDF bersandi DDMMYYYY + audit lihat/unduh
  - [ ] Kompensasi: total bersih sendiri + info pendukung (jam lembur disetujui, hari tidak hadir) tanpa rupiah
  - [ ] Policy + test matriks (SA, HR ber-grant PT sendiri/lain, HR tanpa grant, MANAGER, EMPLOYEE sendiri/orang lain)
- [~] **ESS-Rapi** (ESS-D16–D23; audit `QA/2026-12-01-ess-audit/AUDIT.md`) — rencana disetujui pengguna 2026-12-01
  - [x] **R-A** (2026-12-02, belum commit sampai pengguna melihat screenshot `QA/2026-12-01-ess-rapi/ra-*`): ubin Reimbursement/Form Administrasi disembunyikan sampai saklar `true` (ESS-D21); setelah login, akun bertaut karyawan di layar < 768 px/PWA → `/absen`, layar lebar → dashboard (ESS-D18, `prefersPortal` + `state.afterLogin`); Profil = kartu identitas (NIP · peran · lokasi · WIB/WITA/WIT) + daftar Data/Dokumen/Aset/SP → `/absen/profil/:bagian` + tautan web + Keluar di bawah (S-9); riwayat ubah data → Pengajuan › `/absen/pengajuan/ubah-data` (ESS-D17); `/ess?tab=` dan `/absen/profil?tab=` lama dialihkan ke layar bagiannya; samaran seragam "••••" + 4 terakhir (`maskAccountNumber`, S-6/S-7) + keterangan "disamarkan" di rincian slip admin; tombol `default` = teal `brand` (ESS-D20)
  - [~] **R-B** (tanpa berkas TM sampai Mat konfirmasi): Beranda baru (ESS-D16), Koreksi aksi dulu, form layar penuh (ESS-D19), Lembur & SPL hanya atasan/HR, Approval Alpha daftar ringkas (ESS-D22)
    - [x] (2026-12-02, belum commit sampai supervisor melihat `QA/2026-12-01-ess-rapi/rb-*`) bagian berkas ESS: `FormScreen` + `FilePicker` + `DatePicker` (pilihan bulan/tahun untuk tanggal lahir) diterapkan ke form Ubah data; Beranda = ringkasan + satu tombol absen + "Perlu tindakan (n)" + saldo cuti/slip, tanpa banner (info "Belum Clock In"/Alpha/jam pulang lewat jadi kalimat status berwarna)
      - [x] (tambahan 2026-12-04: flake CI rilis 47059666938) dialog Ubah data di `/ess` dimuat di latar saat data siap; test `data-changes` memuat modul dialog lebih dulu (tanpa naik timeout) — sebelum 5/10 gagal, sesudah 0/20 tunggal + 0/20 dengan beban
    - [ ] bagian berkas TM (menunggu Mat): tab Absen ringkas + aturan dilipat, Koreksi aksi dulu, form Cuti/Lembur/Koreksi memakai `FormScreen`, Lembur & SPL hanya atasan/HR, Approval Alpha daftar ringkas (ESS-D22)
  - [ ] **R-C**: form Cuti (Mat), aksi massal Alpha setelah branch Mat di develop
- [ ] **E2 Reimbursement** (ESS-D2, ESS-D3)
  - [ ] Modul `request` (usulan): pengajuan + item tak terbatas + bukti per item, approval Atasan → HR, tandai Dibayar
- [ ] **E3 Form Administrasi** (ESS-D4)
  - [ ] Jenis dikelola SA/HR (bawaan: Surat Keterangan Kerja, Permintaan Dokumen, Lainnya); HR PT menjawab Selesai (dokumen balasan) / Ditolak
- [ ] **E4 App Flutter** — setelah tiap fase web: sesi `Arthasia-Mobile` membangun layar dari spec OpenAPI (operasi bertipe, MOB-D7/D17); app v1 tetap prioritas bila bentrok (ESS-D6)
- [-] Pengajuan **kasbon** — backlog/fase lanjut (ESS-D7); sekarang hanya cicilan kasbon dari impor Kompensasi yang tampil

## Keputusan

Keputusan slip gaji & kompensasi (PAY-D1–D8) ada di [payroll README](../payroll/README.md#keputusan); di sini hanya ringkasannya.

| Kode | Keputusan | Dasar |
|---|---|---|
| <a id="ess-d1"></a>ESS-D1 | **Satu Portal Karyawan.** PWA `/absen` diperluas jadi portal ESS mobile-first, bottom nav **[Beranda][Absen][Pengajuan][Slip][Profil]**. Beranda: absen hari ini, saldo cuti, slip terakhir, pengajuan menunggu. Pengajuan: Cuti · Koreksi · Lembur · Reimbursement · Form Administrasi · Ubah data. Profil: data diri, dokumen, aset, SP (isi `/ess` pindah ke sini). Menu admin tetap di web biasa; app Flutter mengikuti susunan yang sama. **Perubahan tata letak ditunjukkan (mockup/screenshot) ke pengguna sebelum commit.** Mengubah TM-D30 (beranda absen → Beranda portal) dan saklar `selfService` (lihat [design §13](design.md#13-benturan-dengan-keputusan-lama)). | Pengguna Q6 "Satu portal karyawan (Recommended)" |
| <a id="ess-d2"></a>ESS-D2 | **"Pengajuan gaji" = Reimbursement**, multi-item: satu pengajuan = keperluan + item tak terbatas; tiap item tanggal, kategori, keterangan, nominal, **bukti foto/PDF wajib per item**; total dihitung otomatis. Belum ada batas nominal. KUTIPAN PENGGUNA: "Untuk kasbon/reimburse yang ditanggung oleh Karyawan untuk PT, akan masuk ke tab bernama reimbursement, di sini karyawan dapat mengajukan keperluan reimburse beserta bukti berupa struk atau bukti pembayaran dari reimbursement itu sendiri, dan ini bisa ditambah tabnya sebanyak apapun reimbursement mereka" | Pengguna Q7 + Q8 "Multi-item, Atasan → HR/SA (Recommended)" |
| <a id="ess-d3"></a>ESS-D3 | **Alur reimbursement:** Atasan langsung → HR_ADMIN PT karyawan (atau SA), memakai mesin approval yang ada (subjek baru `REIMBURSEMENT`). Setelah disetujui, HR_ADMIN PT/SA menandai **"Dibayar"** (tanggal + bukti transfer opsional). Tanpa grant baru; HR tidak memproses pengajuan dirinya sendiri (PLAN §4.5 #1). Mode approval: [ESS-D10](#ess-d10) (`PARALLEL` yang ada). | Pengguna Q8, Q14 "HR_ADMIN PT + SA (Recommended)" |
| <a id="ess-d4"></a>ESS-D4 | **"Pengajuan lainnya" = Form Administrasi** berjenis. Daftar jenis dikelola SA/HR; bawaan **Surat Keterangan Kerja, Permintaan Dokumen, Lainnya**. Karyawan mengisi keperluan + lampiran opsional; pengajuan **langsung ke HR PT, tanpa atasan**. Penangan HR_ADMIN/HR_PERSONNEL PT karyawan + SA menjawab **Selesai** (unggah dokumen balasan) atau **Ditolak** + alasan. Tanpa grant baru; HR tidak memproses pengajuannya sendiri. Tafsiran ini dikonfirmasi pengguna → [ESS-D11](#ess-d11). | Pengguna Q11 "Masuknya untuk ini ke pengajuan Form Administrasi"; Q14 |
| <a id="ess-d5"></a>ESS-D5 | **Cuti pindah ke portal saja.** Logika, API, dan approval cuti (modul `leave`, D-072, TM-D4/D5/D9) **tidak diubah**; halaman yang ada dipasang di tab Pengajuan. Sumber instruksi = kartu `.claude/skills/fitur-kecil/kartu/tm-cuti.md` (milik Mat). Mat dikabari lewat supervisor karena halamannya ikut pindah. | Pengguna Q12 "Pindah ke portal saja (Recommended)" |
| <a id="ess-d6"></a>ESS-D6 | **Urutan: web dulu, app menyusul per fase.** E0 kerangka portal → E1 Slip Gaji + Kompensasi → E2 Reimbursement → E3 Form Administrasi; E4 = sesi `Arthasia-Mobile` membangun layar dari spec OpenAPI setiap kali satu fase web selesai. App v1 tetap prioritas bila bentrok. Semua di balik saklar `FEATURES` (mati di rilis) sampai pengguna bilang rilis. | Pengguna Q13 "Web dulu, app menyusul per fase (Recommended)" |
| <a id="ess-d7"></a>ESS-D7 | **Pengajuan kasbon = backlog** (fase lanjut). Sekarang hanya **cicilan kasbon** yang datang dari file impor Kompensasi (PAY-D6) yang tampil. | Pengguna Q10 "Note as future planning" |
| <a id="ess-d8"></a>ESS-D8 | **Saklar `FEATURES`: empat** — `essPortal` (E0), `payslip` (E1), `reimbursement` (E2), `adminRequests` (E3); `selfService` tetap mengatur halaman admin Pengajuan Perubahan Data, tab Profil portal ikut `essPortal`. Develop `true`, rilis `false`; commit E1+ (migrasi/API) tidak di-merge ke rilis sampai kata pengguna (PROMPT §8). | ESS-OD2 = a, persetujuan supervisor-17 atas nama pengguna 2026-11-30 ±15:4x WIB |
| <a id="ess-d9"></a>ESS-D9 | **Bukti reimbursement & lampiran form administrasi** di bucket Supabase **private baru `ess-attachments`** (≤ 10 MB, JPG/PNG/PDF, cek `getObjectInfo` + magic bytes, unduh lewat signed URL pendek; tidak di log/email). | ESS-OD3 = a, persetujuan supervisor-17 atas nama pengguna 2026-11-30 ±15:4x WIB |
| <a id="ess-d10"></a>ESS-D10 | ~~Digantikan [ESS-D12](#ess-d12) (2026-12-01).~~ **Reimbursement memakai mode `PARALLEL` yang ada** (Atasan + HR wajib setuju, satu tolak = ditolak; seperti cuti) dengan tanda **"menunggu atasan"** di antrean HR; tanpa atasan → `SINGLE` HR (EMP-D9). Mesin approval tidak diubah. | ESS-OD5 = a, persetujuan supervisor-17 atas nama pengguna 2026-11-30 ±15:4x WIB |
| <a id="ess-d11"></a>ESS-D11 | **Form Administrasi sesuai tafsiran ESS-D4:** jenis dikelola SA/HR (bawaan Surat Keterangan Kerja, Permintaan Dokumen, Lainnya); keperluan + lampiran opsional; langsung ke HR PT tanpa atasan; HR_ADMIN/HR_PERSONNEL PT + SA menjawab Selesai (unggah dokumen balasan) / Ditolak + alasan. Di E3 surat diunggah HR (surat otomatis dari template = fase lanjut). | ESS-OD1; KUTIPAN PENGGUNA 2026-11-30 15:5x WIB (dialog supervisor-17): "Ya, sesuai tafsiran (Recommended)" |
| <a id="ess-d12"></a>ESS-D12 | **E2 Reimbursement menunggu mode approval berjenjang `TIERED` (branch Mat, TM-D46–D48) masuk develop**; mengganti [ESS-D10](#ess-d10) (`PARALLEL`). E2 ditunda sampai itu. | KUTIPAN PENGGUNA 2026-12-01 14:5x WIB via supervisor-e6 (dialog rencana E2): Q-E2-1 "B — tunggu TIERED Mat" |
| <a id="ess-d13"></a>ESS-D13 | **Kategori reimbursement = master global** (SA/HR kelola), bawaan Transport · Makan · Akomodasi · Kebutuhan kantor · Medis · Lainnya. | KUTIPAN PENGGUNA 2026-12-01 14:5x WIB via supervisor-e6 (dialog rencana E2): Q-E2-2 "A — global (Recommended)" |
| <a id="ess-d14"></a>ESS-D14 | **Menu admin Reimbursement di bawah grup Payroll.** | KUTIPAN PENGGUNA 2026-12-01 14:5x WIB via supervisor-e6 (dialog rencana E2): Q-E2-4 "C — di bawah Payroll" |
| <a id="ess-d15"></a>ESS-D15 | **Reimbursement boleh disimpan sebagai draf; Kirim mengunci isi.** | KUTIPAN PENGGUNA 2026-12-01 14:5x WIB via supervisor-e6 (dialog rencana E2): rencana E2 "Setuju (Recommended)" |
| <a id="ess-d16"></a>ESS-D16 | **Beranda ≠ Absen:** Beranda = ringkasan (status hari ini + tombol absen utama) + satu kartu "Perlu tindakan" berjumlah + saldo cuti/slip; Absen = jam, jadwal, riwayat, aturan (dilipat). Bilah bawah tetap 5 tab. | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q1 "Setuju (Recommended)" |
| <a id="ess-d17"></a>ESS-D17 | **Satu daftar "Pengajuan saya"** (tab Pengajuan, semua jenis, filter jenis); halaman Cuti/Lembur/Koreksi tidak memuat daftar sendiri; tab Profil "Riwayat pengajuan" dihapus. | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q2 "Setuju (Recommended)" |
| <a id="ess-d18"></a>ESS-D18 | **Mendarat setelah login:** akun bertaut karyawan di layar sempit/PWA → portal `/absen`; layar lebar → dashboard web (atasan/HR). | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q3 "Setuju keduanya (Recommended)" |
| <a id="ess-d19"></a>ESS-D19 | **Form pengajuan di HP = layar penuh** dengan kaki tetap [Kirim], tanggal `DatePicker` Indonesia, pemilih berkas kustom. | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q4 "Setuju semua (Recommended)" |
| <a id="ess-d20"></a>ESS-D20 | **Satu gaya tombol utama di seluruh app: teal `brand`.** | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q5 "Setuju semua (Recommended)" |
| <a id="ess-d21"></a>ESS-D21 | **Ubin fitur yang belum aktif disembunyikan** (bukan "Segera") sampai saklarnya `true`. | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q6 "Setuju semua (Recommended)" |
| <a id="ess-d22"></a>ESS-D22 | **Keputusan atasan:** daftar ringkas + rincian layar penuh + **aksi massal "Konfirmasi Alpha"** (satu catatan untuk yang dipilih). | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q7 "Setuju keduanya (Recommended)" |
| <a id="ess-d23"></a>ESS-D23 | **Paket "ESS-Rapi"** = temuan Tinggi + Sedang audit 2026-12-01, dikerjakan sebelum E2; layar Time Management dikoordinasikan dengan Mat. | KUTIPAN PENGGUNA 2026-12-01 15:xx WIB via supervisor-e6 (dialog audit `QA/2026-12-01-ess-audit/AUDIT.md`): Q8 "Paket ESS-Rapi: Tinggi + Sedang (Recommended)" |

Ringkasan PAY (isi lengkap di [payroll README](../payroll/README.md#keputusan)): PAY-D1 slip dari **impor per periode**
(hitung D-012 ditunda) · PAY-D2 akses **SA + grant `payroll.payslip.manage`** (mengubah PROMPT §3 #6 / D-011) ·
PAY-D3 **12 komponen tetap** template · PAY-D4 **Draf → Terbit → Revisi n** · PAY-D5 lihat setelah login, **PDF
bersandi DDMMYYYY**, tidak dikirim, diaudit · PAY-D6 **Kompensasi** sheet kedua (THP tidak berubah) · PAY-D7 **tabel
massal** dari sistem, validasi semua-atau-tidak · PAY-D8 template pengguna = tampilan slip · **PAY-D24 dua jalur, satu
skema** dengan rancangan hitung Mat (Fase 8) · PAY-D21–D23 rumus kompensasi & info pendukung. Semua rumus:
[payroll/rumus.md](../payroll/rumus.md).

## Keputusan terbuka

Ditulis 2026-11-30, dikirim ke supervisor sebagai teks lengkap. Jangan diputuskan sendiri (PROMPT §3 #2).

| Kode | Pertanyaan | Rekomendasi | Memblokir | Status |
|---|---|---|---|---|
| <a id="ess-od1"></a>ESS-OD1 | Tafsiran Form Administrasi (ESS-D4) benar? (jenis dikelola SA/HR; bawaan SKK, Permintaan Dokumen, Lainnya; tanpa atasan; HR jawab Selesai + dokumen / Ditolak + alasan) | Ya, sesuai tafsiran. Tambahan usulan: SKK **tidak** dibuat otomatis dari template di fase E3 (HR mengunggah surat jadi); surat otomatis = fase lanjut (lihat EMP-OD2 template dinamis) | E3 | **terjawab → [ESS-D11](#ess-d11)** (2026-11-30) |
| <a id="ess-od2"></a>ESS-OD2 | Nama & pembagian saklar `FEATURES` | `essPortal` (E0), `payslip` (E1), `reimbursement` (E2), `adminRequests` (E3). `selfService` tetap mengatur halaman admin "Pengajuan Perubahan Data"; tab Profil portal ikut `essPortal`. Saklar hanya menyembunyikan web — migrasi/API E1–E3 tetap ikut rilis (PROMPT §8 / catatan R0) → commit E1+ ditahan dari jalur rilis sampai pengguna bilang rilis | E0 | **terjawab → [ESS-D8](#ess-d8)** (2026-11-30) |
| <a id="ess-od3"></a>ESS-OD3 | Tempat bukti reimbursement & lampiran form administrasi | Bucket Supabase **private** baru `ess-attachments` (≤ 10 MB, JPG/PNG/PDF, cek `getObjectInfo` + magic bytes), unduh lewat signed URL berumur pendek, tidak masuk log/email (PROMPT §3 #7). Pola sama dengan `leave-attachments` | E2 | **terjawab → [ESS-D9](#ess-d9)** (2026-11-30) |
| <a id="ess-od4"></a>ESS-OD4 | Masa simpan bukti reimbursement, dokumen balasan form administrasi | Ikut [OD-11](../../decisions.md#od-11) (data karyawan keluar). Usulan sementara: bukti keuangan **10 tahun** (dokumen dasar pembukuan, UU KUP Pasal 28 ayat (11) — **belum diverifikasi**), surat balasan selama karyawan aktif + masa OD-11 | Rilis produksi E2/E3 (bukan E2 develop) | Menunggu |
| <a id="ess-od5"></a>ESS-OD5 | Reimbursement "Atasan → HR" (berurutan) vs mesin approval yang ada (`PARALLEL` = Atasan & HR memutus bersamaan, keduanya wajib setuju; `SINGLE`) | **Pakai `PARALLEL` yang ada** (seperti cuti): hasil akhirnya sama (keduanya wajib setuju, satu tolak = ditolak), HR melihat tanda "menunggu atasan". Mode berurutan baru (`SEQUENTIAL`) mengubah mesin approval milik bersama → hanya bila pengguna mau HR tidak melihat sebelum atasan setuju. Tanpa atasan → `SINGLE` HR (EMP-D9) | E2 | **terjawab → [ESS-D10](#ess-d10)** (2026-11-30) |

OD slip gaji: PAY-OD3 retensi slip masih terbuka; PAY-OD1/OD2/OD4/OD5 terjawab → PAY-D11/D9/D12/D10: [payroll README](../payroll/README.md#keputusan-terbuka).

## Kode

Belum ada. Rencana modul & folder: [design §11](design.md#11-struktur-folder-usulan) · codemap [ess](../../codemap/ess.md) (rencana).

## QA

Belum ada. Aturan & templat QA: skill `hris-qa-docs` ([docs/qa/README.md](../../qa/README.md)).
