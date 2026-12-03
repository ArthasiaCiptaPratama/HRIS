# Skema Uji Cuti — Role Atasan (2026-12-01)

Bagian dari [rencana Tahap G](2026-12-01-cuti-tahap-g.md); kasus rinci di [cases/time-management.md](../cases/time-management.md) TC-TM-074–099. Data uji dan akun: [seed QA Tahap G](../quick/2026-12-01-tahap-g-seed.md).

- **Status:** BELUM DIUJI. Backend sudah di-commit (`774b9ec`); web W-A/W-B dan seed `db:seed:qa-tahap-g` sudah selesai tetapi belum di-commit.
- **Akun:** `qa-tg.budi@arthasia.test` (MANAGER, tingkat 1, atasan langsung semua pengaju), `qa-tg.hendra@arthasia.test` (tingkat 2, atasan Budi), `qa-tg.dewi@arthasia.test` (tingkat 3, atasan Hendra). Password = password `karyawan.lokal@arthasia.test`; satu akun per jendela privat.
- **Lingkungan:** lokal; web `http://localhost:5173/time/persetujuan-cuti`; API Swagger `/api/v1/doc`.
- **Data uji:** jalankan `db:seed:qa-tahap-g` (prasyarat `db:seed` dasar dan satu SUPER_ADMIN aktif). Rantai atasan dan tingkat unit sudah diatur seed; tidak perlu mengisi atasan Budi atau mengatur `approvalLevels`.
- **Cek browser (tiap layar):** mode terang dan gelap, lebar HP (~390 px) tanpa scroll horizontal, Dialog/Sheet tidak terpotong.

| # | Skenario | Langkah | Hasil diharapkan | Kasus |
|---|---|---|---|---|
| A1 | Kotak masuk | Login `qa-tg.budi`, buka `/time/persetujuan-cuti` tab "Perlu keputusan" | Pengajuan Rina, Yoga, Joni muncul saat giliran tingkat Budi | TC-TM-075 |
| A2 | Detail | Klik Detail pada pengajuan Rina | Sheet "Detail pengajuan": baris "Berjenjang: Atasan → tingkat 2 → tingkat 3, HR paralel", langkah "Atasan" (nama Budi), "Atasan tingkat 2" ("Menunggu tingkat 2"), "HR" ("Paralel dengan atasan"), lampiran, tombol Tolak & Setujui | TC-TM-078, 081 |
| A3 | Setujui | Setujui pengajuan Rina | Langkah atasan selesai; menunggu tingkat 2/HR | TC-TM-075, 081 |
| A4 | Tolak cuti biasa | Tolak pengajuan cuti biasa (mis. Joni) dengan catatan | Status Ditolak; Dialog tolak tidak menampilkan "Konsekuensi penolakan" (bukan asal lapor cepat); tanpa konsekuensi | TC-TM-076 |
| A5 | Urutan tingkat | Login `qa-tg.hendra`, buka pengajuan yang L1-nya belum memutus (mis. Rina sebelum A3) lalu coba setujui | Ditolak (403) sebelum tingkat 1; setelah Budi setuju (A3) boleh | TC-TM-081 |
| A6 | Tolak = final | `qa-tg.hendra` menolak pengajuan Lina (L1 sudah setuju) | Status Ditolak; HR tidak bisa memutus lagi | TC-TM-082 |
| A6b | Tiga tingkat & tingkat dilewati | `qa-tg.dewi`: lihat pengajuan Joni setelah Budi dan Hendra setuju; lihat pengajuan Kiki (langkah mulai L2, L1 Agus nonaktif dilewati) | Urutan L1 → L2 → L3 tampil di `ApprovalSteps`; Kiki langsung giliran Hendra | TC-TM-081; TM-D48 |
| A7 | Tab "Semua" | Tab Semua sebagai Hendra dan Dewi | Atasan dalam rantai melihat pengajuan bawahannya; rekan di luar rantai tidak | TC-TM-085 |
| A8 | Tab "Menunggu alasan" | Budi buka tab "Menunggu alasan" | Laporan Sari (belum dilengkapi) tampil, tanpa tombol putus; hanya tanggal | TC-TM-086, 093 |
| A9 | Tolak lapor cepat + konsekuensi | Budi tolak pengajuan Yoga (asal lapor cepat); di Dialog tolak, bagian "Konsekuensi penolakan": "Potong cuti tahunan" (bawaan) atau "Tanpa upah"; isi catatan | Kartu menampilkan badge konsekuensi + catatan; alasan wajib bila memilih "Tanpa upah" | TC-TM-096 |
| A9b | Ubah konsekuensi | Budi buka Eko (ditolak 2 hari lalu) dan Fitri (ditolak hari ini); Detail Sheet › "Ubah konsekuensi" | Fitri: bisa diubah ke "Tanpa upah" (label dan ledger berubah); Eko (> 24 jam): tombol tidak tersedia / 403 lewat API | TC-TM-097 |
| A10 | Lonceng diterima | Karyawan menekan lonceng (K10), Budi cek notifikasi | Notifikasi pengingat ke Budi (giliran sekarang) | TC-TM-098 |

**Selesai bila:** A1–A10 LULUS; bukti di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/atasan/`.
