# Skema Uji Cuti — Role HR / Super Admin (2026-12-01)

Bagian dari [rencana Tahap G](2026-12-01-cuti-tahap-g.md); kasus rinci di [cases/time-management.md](../cases/time-management.md) TC-TM-074–099. Data uji dan akun: [seed QA Tahap G](../quick/2026-12-01-tahap-g-seed.md).

- **Status:** BELUM DIUJI. Backend sudah di-commit (`774b9ec`); web W-A/W-B dan seed `db:seed:qa-tahap-g` sudah selesai tetapi belum di-commit.
- **Akun:**
  - `qa-tg.hr@arthasia.test` (HR_ADMIN PT QA-TG + grant `org.structure.manage`).
  - `qa-tg.hr-tanpa-grant@arthasia.test` (tanpa grant).
  - `qa-tg.hr-terbatas@arthasia.test` (`restrictHeadOffice`, IAM-D3).
  - `hr.lokal@arthasia.test` (HR PT ACP, untuk uji lintas PT).
  - SA: akun SUPER_ADMIN lokal. `superadmin.lokal` tidak punya baris `iam.accounts` tertaut; pakai SUPER_ADMIN lokal lain atau tautkan dulu.
- **Lingkungan:** lokal; web `/time/persetujuan-cuti`, `/time/saldo-cuti`, `/time/master-cuti`, Master Data › Unit, Time Management › Pengaturan, Tutup Periode; API Swagger `/api/v1/doc`.
- **Data uji:** jalankan `db:seed:qa-tahap-g` (prasyarat `db:seed` dasar dan satu SUPER_ADMIN aktif). Tingkat unit dan data karyawan sudah diatur seed: Kantor Pusat 1 tingkat, Operasi 2, Operasi Lapangan mewarisi 2, Tambang 3.
- **Cek browser (tiap layar):** mode terang dan gelap, lebar HP (~390 px) tanpa scroll horizontal, tabel Unit dan Dialog tetap terbaca.

| # | Skenario | Langkah | Hasil diharapkan | Kasus |
|---|---|---|---|---|
| H1 | Saldo & master cuti | Login `qa-tg.hr`; buka Saldo Cuti (cari nama/NIP) dan Master Cuti | Tabel saldo per karyawan; kuota tahun ini | TC-TM-078 |
| H2 | Atur tingkat approval unit | Master Data › Unit, kolom "Tingkat approval": ubah Kantor Pusat ke "2 tingkat" lalu kembalikan | Toast "Tingkat approval {unit} diperbarui."; audit tercatat; Operasi Lapangan menampilkan "Ikut induk (2)". Login `qa-tg.hr-tanpa-grant` dan `hr.lokal` (unit QA-TG, lewat API): select tidak tersedia, badge read-only; API `PUT /departments/{id}/approval-levels` → 403; 0 atau 4 → 400 | TC-TM-080 |
| H2b | Tingkat di pengajuan baru | Setelah H2 (Kantor Pusat 2 tingkat), `qa-tg.maya` ajukan cuti; lalu kembalikan ke 1 tingkat dan ajukan lagi | 1 tingkat: langkah "Atasan" + HR; 2 tingkat: ada "Atasan tingkat 2". Pengajuan lama tidak berubah | TC-TM-079, 080 |
| H3 | Langkah HR | Setujui langkah HR (`qa-tg.hr`) pada pengajuan menunggu atasan | Diterima tanpa menunggu tingkat atasan | TC-TM-081 |
| H4 | Override SA | SA setujui pengajuan yang menunggu atasan (alasan wajib) | Semua tingkat tertutup; tanpa alasan → 422 | TC-TM-083 |
| H5 | Approver tetap | Ganti atasan Rina di bagan / nonaktifkan akun Budi | Langkah tetap pada approver lama; perlu override SA | TC-TM-084 |
| H6 | Daftar "Menunggu alasan" | Tab "Menunggu alasan" di `/time/persetujuan-cuti` sebagai `qa-tg.hr` (API cadangan: `GET /leave-reports?companyId=…`) | Laporan Sari, Maya dll. di PT QA-TG; sebagai `hr.lokal` untuk PT QA-TG → 403 | TC-TM-086 |
| H7 | Ubah konsekuensi | Detail Sheet › "Ubah konsekuensi" pada Eko (ditolak > 24 jam), periode terbuka | 200, label & ledger berubah; periode tertutup → 422; audit tercatat | TC-TM-097 |
| H8 | Job harian | Jalankan `leave-daily` (tanpa UI; lihat cara di [seed QA](../quick/2026-12-01-tahap-g-seed.md)) dengan data Tono (hari ke-5) dan Wati (hari ke-7) | Tono: pengingat sekali ke karyawan ("Menunggu alasan"); Wati: diputus otomatis + potong cuti | TC-TM-094 |
| H9 | Tutup Periode | Pratinjau & tutup bulan berisi laporan terbuka (Wati/Sari) | Blok "lapor cepat" di pratinjau; setelah tutup hari jadi cuti, bukan Alpha | TC-TM-095 |
| H10 | IAM-D3 | Login `qa-tg.hr-terbatas`; buka tab "Menunggu alasan" dan detail pengajuan Joni | Laporan/pengajuan Maya (Head Office) tidak tampil (404); nama approver Dewi (Head Office) kosong | TC-TM-099 |
| H11 | Notifikasi | `qa-tg.sari` / `qa-tg.rina` lapor cepat; `qa-tg.hr` cek notifikasi | HR PT menerima notifikasi (hanya tanggal) | TC-TM-086 |
| H12 | Pengaturan kuota | Time Management › Pengaturan: ubah "Kuota lapor cepat per bulan" | Tersimpan; Alert kuota di layar karyawan ikut berubah (kembalikan ke ≥ 2 setelah uji) | TC-TM-090 |

**Selesai bila:** H1–H12 LULUS; bukti di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/hr/`.
