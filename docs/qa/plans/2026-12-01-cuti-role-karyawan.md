# Skema Uji Cuti — Role Karyawan (2026-12-01)

Bagian dari [rencana Tahap G](2026-12-01-cuti-tahap-g.md); kasus rinci di [cases/time-management.md](../cases/time-management.md) TC-TM-074–099. Data uji dan akun: [seed QA Tahap G](../quick/2026-12-01-tahap-g-seed.md).

- **Status:** BELUM DIUJI. Backend sudah di-commit (`774b9ec`); web W-A/W-B dan seed `db:seed:qa-tahap-g` sudah selesai tetapi belum di-commit.
- **Akun:** `qa-tg.rina@arthasia.test` (EMPLOYEE, unit Operasi Lapangan = 2 tingkat warisan, atasan langsung `qa-tg.budi`). Untuk laporan lain: `qa-tg.sari` (menunggu alasan), `qa-tg.yoga` (menunggu L1), `qa-tg.gilang` (kuota 1/2), `qa-tg.hana` (kuota habis), `qa-tg.maya` (unit 1 tingkat). Password = password `karyawan.lokal@arthasia.test`; satu akun per jendela privat.
- **Lingkungan:** lokal (`bun run db:which` = local + Supabase LOKAL), web `http://localhost:5173`, API `http://localhost:3000` (Swagger `/api/v1/doc`).
- **Data uji:** jalankan `db:seed:qa-tahap-g` sesuai [seed QA](../quick/2026-12-01-tahap-g-seed.md). Prasyarat: `db:seed` dasar dan satu SUPER_ADMIN aktif. Seed sudah menyiapkan rantai atasan, tingkat approval unit, dan data awal tiap akun; tidak ada langkah setup manual.
- **Layar:** web `/time/cuti` (desktop) dan `/absen/cuti` (portal HP); keduanya memakai `LeavePage` yang sama.
- **Cek browser (tiap layar):** mode terang dan gelap, lebar HP (~390 px) tanpa scroll horizontal, tombol/Dialog terbaca dan bisa dipakai.

| # | Skenario | Langkah | Hasil diharapkan | Kasus |
|---|---|---|---|---|
| K1 | Lihat saldo | Login `qa-tg.rina`, buka `/time/cuti` | Kartu "Saldo cuti {tahun}" (+ hutang tahun lalu bila ada); riwayat saldo; cuti tahunan H+7 (2 hari) "Menunggu persetujuan" dari seed | TC-TM-074 |
| K2 | Ajukan cuti biasa | Ajukan › Cuti Tahunan, pilih tanggal lain dari kalender (tidak bentrok H+7), isi alasan, Kirim | "Menunggu persetujuan"; `ApprovalSteps` memuat "Berjenjang: Atasan → tingkat 2 → tingkat 3, HR paralel", langkah "Atasan", "Atasan tingkat 2", "HR" dengan nama approver; "Menunggu tingkat 2"; HR "Paralel dengan atasan"; saldo Ditahan naik | TC-TM-074, 081 |
| K3 | Saldo kurang | Login `qa-tg.gilang` (saldo 1 hari), ajukan 2 hari | Peringatan saldo/hutang (D-072); tetap terkirim | TC-TM-077 |
| K4 | Batalkan | Batalkan pengajuan yang masih menunggu | Status Dibatalkan; saldo kembali | — |
| K5 | Ajukan ulang setelah ditolak | Login `qa-tg.eko`, pada pengajuan Ditolak › Ajukan ulang | Form terisi; tanggal harus ke depan | — |
| K6 | Lapor cepat (UI) | `qa-tg.rina`: klik "Saya tidak masuk"; Dialog: rentang tanggal hari ini, jenis draf boleh kosong; klik "Kirim laporan" | Alert amber "Sisa kuota lapor cepat bulan ini: {n} dari {limit}. Laporan yang dibatalkan tetap dihitung. Boleh mulai 7 hari ke belakang sampai hari mendatang, maksimal 7 hari kalender."; kartu laporan "Menunggu alasan" + "Lengkapi alasan sebelum {tgl}; lewat dari itu laporan diputuskan otomatis."; hari ini bukan Alpha | TC-TM-086, 087 |
| K7 | Lapor untuk kemarin yang sudah Alpha | `qa-tg.rina` (Alpha kemarin dari seed): "Saya tidak masuk" tanggal kemarin | Alpha otomatis ditarik; tanggal dengan surat pernyataan/koreksi ditolak (pesan error di Dialog) | TC-TM-088 |
| K8 | Batas lapor | Tanggal mulai H−8; rentang 8 hari; mulai besok s.d. 8 hari. Lalu login `qa-tg.hana` dan lapor (ke-3 bulan ini) | Dialog menolak dengan pesan; untuk Hana Alert destructive kuota habis dan tombol "Saya tidak masuk" nonaktif; API `GET /leave-reports/me` `quota.used = 2` | TC-TM-089, 090 |
| K9 | Lengkapi alasan | `qa-tg.sari`: pada kartu "Menunggu alasan" klik "Lengkapi", Dialog: jenis + alasan + lampiran, kirim | Jadi pengajuan cuti biasa berjenjang ("Menunggu persetujuan"); tombol "Batalkan" hilang | TC-TM-091, 092 |
| K9b | Batalkan laporan | `qa-tg.rina` (laporan dari K6, bila belum dilengkapi): klik "Batalkan" | Laporan Dibatalkan, hari diproses normal; kuota tetap terhitung; setelah dilengkapi tidak bisa dibatalkan | TC-TM-091 |
| K10 | Lonceng | `qa-tg.yoga` (atau Rina): klik lonceng "Ingatkan approver" pada pengajuan menunggu, ulangi 3× | Ke-1 toast "Pengingat terkirim ke approver. Sisa hari ini: {n}."; kartu "Sisa n kali hari ini; berikutnya {waktu}."; jeda < 1 jam ditolak; setelah jatah habis "Jatah lonceng hari ini habis." | TC-TM-098 |
| K11 | Tidak bisa ubah konsekuensi sendiri | `qa-tg.eko`: pada pengajuan Ditolak tidak ada "Ubah konsekuensi" (UI di halaman persetujuan hanya untuk approver/HR); API `PUT /leave-requests/{id}/reject-consequence` sebagai Eko | Ditolak (403/404) | TC-TM-097 |

**Selesai bila:** K1–K11 LULUS di lokal; bukti di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/karyawan/`.
