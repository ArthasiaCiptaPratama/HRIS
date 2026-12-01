# Skema Uji Cuti — Role Karyawan (2026-12-01)

Bagian dari [rencana Tahap G](2026-12-01-cuti-tahap-g.md); kasus rinci di [cases/time-management.md](../cases/time-management.md) TC-TM-074–099.

- **Akun:** `karyawan.lokal@arthasia.test` (Rina, EMPLOYEE, atasan = Budi). Password lokal sama untuk semua akun `@arthasia.test`.
- **Lingkungan:** lokal (`bun run db:which` = local + Supabase LOKAL), web `http://localhost:5173`, API `http://localhost:3000` (Swagger `/api/v1/doc`).
- **Layar:** web `/time/cuti` (desktop) dan `/absen/cuti` (portal HP, tab Pengajuan).
- **Catatan:** layar web "Saya tidak masuk" belum dibuat (W-A) → langkah lapor cepat lewat API.

| # | Skenario | Langkah | Hasil diharapkan | Kasus |
|---|---|---|---|---|
| K1 | Lihat saldo | Buka `/time/cuti` | Kartu "Saldo cuti {tahun}" (+ hutang tahun lalu bila ada); riwayat saldo | TC-TM-074 |
| K2 | Ajukan cuti biasa | Ajukan › Cuti Tahunan, pilih tanggal dari kalender, isi alasan, Kirim | Pengajuan "Menunggu persetujuan"; langkah Atasan (tingkat 1) & HR tampil; saldo Ditahan naik | TC-TM-074, 079 |
| K3 | Saldo kurang | Ajukan melebihi saldo | Peringatan saldo/hutang (D-072); tetap terkirim | TC-TM-077 |
| K4 | Batalkan | Batalkan pengajuan yang masih menunggu | Status Dibatalkan; saldo kembali | — |
| K5 | Ajukan ulang setelah ditolak | Pada pengajuan Ditolak › Ajukan ulang | Form terisi; tanggal harus ke depan | — |
| K6 | Lapor cepat (API) | `POST /leave-reports` tanggal hari ini | Status "Menunggu alasan"; hari ini bukan Alpha | TC-TM-086, 087 |
| K7 | Lapor untuk kemarin yang sudah Alpha | `POST /leave-reports` tanggal kemarin | Alpha otomatis ditarik; tanggal dengan surat pernyataan/koreksi ditolak | TC-TM-088 |
| K8 | Batas lapor | Mulai H−8, rentang 8 hari, laporan ke-3 dalam sebulan | Ditolak; kuota terlihat di `GET /leave-reports/me` | TC-TM-089, 090 |
| K9 | Lengkapi alasan | `POST /leave-reports/{id}/complete` (jenis + alasan) | Jadi pengajuan cuti biasa berjenjang; tidak bisa dibatalkan lagi | TC-TM-091, 092 |
| K10 | Lonceng | `POST /leave-requests/{id}/nudge` 3× | Ke-1 terkirim; jeda < 1 jam ditolak; maks 2/hari | TC-TM-098 |
| K11 | Tidak bisa ubah konsekuensi sendiri | `PUT /leave-requests/{id}/reject-consequence` sebagai Rina | Ditolak (403/404) | TC-TM-097 |

**Selesai bila:** K1–K11 LULUS di lokal; bukti di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/karyawan/`.
