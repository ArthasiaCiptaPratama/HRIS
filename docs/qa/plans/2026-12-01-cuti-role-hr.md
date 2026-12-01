# Skema Uji Cuti — Role HR / Super Admin (2026-12-01)

Bagian dari [rencana Tahap G](2026-12-01-cuti-tahap-g.md); kasus rinci di [cases/time-management.md](../cases/time-management.md) TC-TM-074–099.

- **Akun:** `hr.lokal@arthasia.test` (HR_ADMIN PT), `hr.kepegawaian@arthasia.test` (HR terbatas, IAM-D1/D3), `superadmin.lokal@arthasia.test` (SA; perlu ditautkan di DB lokal).
- **Lingkungan:** lokal; web `/time/persetujuan-cuti`, `/time/saldo-cuti`, `/time/master-cuti`, Tutup Periode; API Swagger `/api/v1/doc`.
- **Catatan:** layar pengaturan tingkat approval per unit (W-B) belum dibuat → lewat API.

| # | Skenario | Langkah | Hasil diharapkan | Kasus |
|---|---|---|---|---|
| H1 | Saldo & master cuti | Buka Saldo Cuti (cari nama/NIP) dan Master Cuti | Tabel saldo per karyawan; kuota tahun ini | TC-TM-078 |
| H2 | Atur tingkat approval unit | `PUT /departments/{id}/approval-levels` `{approvalLevels: 2}` | 200 + audit; PT lain / tanpa grant → 403; 0 atau 4 → 400 | TC-TM-080 |
| H3 | Langkah HR | Setujui langkah HR kapan saja | Diterima tanpa menunggu tingkat atasan | TC-TM-081 |
| H4 | Override SA | SA setujui pengajuan yang menunggu atasan (alasan wajib) | Semua tingkat tertutup; tanpa alasan → 422 | TC-TM-083 |
| H5 | Approver tetap | Ganti atasan Rina / nonaktifkan akun atasan | Langkah tetap pada approver lama; perlu override SA | TC-TM-084 |
| H6 | Daftar "Menunggu alasan" | `GET /leave-reports?companyId=…` | Laporan karyawan PT sendiri; PT lain → 403 | TC-TM-086 |
| H7 | Ubah konsekuensi | `PUT /leave-requests/{id}/reject-consequence` kapan saja (periode terbuka) | 200, label & ledger berubah; periode tertutup → 422; audit tercatat | TC-TM-097 |
| H8 | Job harian | Jalankan `leave-daily` dengan laporan berumur 5 & 7 hari | Pengingat sekali; hari ke-7 diputus otomatis + potong cuti | TC-TM-094 |
| H9 | Tutup Periode | Pratinjau & tutup bulan berisi laporan terbuka | Blok "lapor cepat" di pratinjau; setelah tutup hari jadi cuti, bukan Alpha | TC-TM-095 |
| H10 | IAM-D3 | Login `hr.kepegawaian` / HR terbatas, buka laporan karyawan Head Office | Tidak tampil (404); nama approver HO kosong | TC-TM-099 |
| H11 | Notifikasi | Rina lapor cepat | HR PT menerima notifikasi (hanya tanggal) | TC-TM-086 |

**Selesai bila:** H1–H11 LULUS; bukti di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/hr/`.
