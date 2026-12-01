# Skema Uji Cuti — Role Atasan (2026-12-01)

Bagian dari [rencana Tahap G](2026-12-01-cuti-tahap-g.md); kasus rinci di [cases/time-management.md](../cases/time-management.md) TC-TM-074–099.

- **Akun:** `manager.lokal@arthasia.test` (Budi, MANAGER, atasan langsung Rina = tingkat 1). Untuk tingkat 2: isi atasan Budi di bagan dan atur unit Rina `approvalLevels = 2` (lihat role HR, H2).
- **Lingkungan:** lokal; web `/time/persetujuan-cuti`; API Swagger `/api/v1/doc`.
- **Catatan:** tampilan banyak tingkat di `ApprovalSteps` (W-B) belum dibuat → cek urutan tingkat lewat API.

| # | Skenario | Langkah | Hasil diharapkan | Kasus |
|---|---|---|---|---|
| A1 | Kotak masuk | Buka `/time/persetujuan-cuti` tab "Perlu keputusan" | Pengajuan Rina muncul saat giliran tingkat Budi | TC-TM-075 |
| A2 | Detail | Klik Detail | Sheet "Detail pengajuan": langkah persetujuan, lampiran, tombol Tolak & Setujui | TC-TM-078 |
| A3 | Setujui | Setujui | Langkah atasan selesai; menunggu HR (atau tingkat berikutnya) | TC-TM-075, 081 |
| A4 | Tolak cuti biasa | Tolak dengan catatan | Status Ditolak; tanpa konsekuensi | TC-TM-076 |
| A5 | Urutan tingkat (API) | Sebagai atasan tingkat 2, putus sebelum tingkat 1 | 403; setelah tingkat 1 setuju → boleh | TC-TM-081 |
| A6 | Tolak = final | Tingkat 2 menolak | Status Ditolak; HR tidak bisa memutus lagi | TC-TM-082 |
| A7 | Tab "Semua" | Tab Semua | Atasan dalam rantai melihat pengajuan bawahannya saja | TC-TM-085 |
| A8 | Lapor cepat belum ada alasan | Cari laporan Rina yang belum dilengkapi | Belum bisa diputus; menerima notifikasi tanggal saja | TC-TM-086, 093 |
| A9 | Tolak lapor cepat + konsekuensi | Tolak pengajuan dari lapor cepat; ubah ke "Tanpa upah" ≤ 24 jam (`PUT /reject-consequence`) | Bawaan "Potong cuti"; ubah ≤ 24 jam OK, > 24 jam ditolak; alasan wajib | TC-TM-096, 097 |
| A10 | Lonceng diterima | Rina menekan lonceng | Notifikasi pengingat ke Budi (giliran sekarang) | TC-TM-098 |

**Selesai bila:** A1–A10 LULUS; bukti di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/atasan/`.
