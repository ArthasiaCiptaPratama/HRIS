# Dokumentasi Cepat — Data Uji Lokal Cuti Tahap G (2026-12-01)
- **Status:** BELUM DIUJI · **Tanggal:** 2026-12-01 · **Commit:** belum di-commit (dasar `6ebaf2b`) · **Pemilik:** Mat

## Apa ini
Seed lokal `db:seed:qa-tahap-g` untuk uji manual Tahap G (lapor cepat "Saya tidak masuk" + approval berjenjang) di aplikasi lokal. Membuat PT, unit, karyawan, akun, dan data cuti bertanda **QA-TG** lewat service asli (approval, saldo, label hari konsisten). Hanya timestamp yang dimundurkan (laporan hari ke-5/ke-7, penolakan > 24 jam) dan satu Alpha simulasi. Rencana: [plans/2026-12-01-cuti-tahap-g.md](../plans/2026-12-01-cuti-tahap-g.md).

## Cara menjalankan
Hanya DB & Auth **lokal**: PostgreSQL Docker `localhost:5432` + Supabase lokal `127.0.0.1:54321` (Colima/Docker menyala, `bun run auth:local:up` sekali). Script menolak target non-lokal (guard-local-db + cek `DATABASE_URL`/`DIRECT_URL`/`SUPABASE_URL`).

```bash
bun run db:which        # harus: local — PostgreSQL lokal + Supabase LOKAL
# override inline: .env tidak diubah
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/hris \
DIRECT_URL=postgresql://postgres:postgres@localhost:5432/hris \
STORAGE_PATH_PREFIX=dev/<nama>/ \
bun run --cwd apps/api db:seed:qa-tahap-g            # isi / isi ulang (aman diulang, relatif ke hari ini)
# … db:seed:qa-tahap-g -- --reset                    # hapus semua baris QA-TG lalu berhenti
```

- Isi ulang menghapus data transaksi karyawan QA-TG (laporan, pengajuan, approval, saldo, hari absen, notifikasi), lalu membuatnya lagi. Struktur dan akun diperbarui di tempat, dan baris tanpa penanda tidak disentuh.
- `--reset` menghapus semua baris QA-TG, dimulai dari anak: data transaksi, grant/PT akun, akun, karyawan, jabatan, unit, lokasi, lalu PT. User Auth lokal dan audit log tetap ada; user Auth ditautkan ulang saat seed berikutnya.
- Email dan push tidak dikirim (pengirim log, push nonaktif).
- Prasyarat:
  - `bun run db:seed` sudah dijalankan (master status karyawan);
  - ada satu akun SUPER_ADMIN aktif (pemberi grant);
  - pengaturan `quickReportsPerMonth` ≥ 2;
  - Master Cuti tahun ini (`db:seed:time`) disarankan.

## Login
- Login dengan email `qa-tg.<nama>@arthasia.test`.
- **Password** = password `karyawan.lokal@arthasia.test`. Hash-nya disalin di Auth lokal, jadi password tidak pernah dibaca atau dicetak.
- Bila akun itu tidak ada, seed memakai env `DEV_ACCOUNT_PASSWORD` (≥ 12 karakter).
- Satu akun per browser/jendela privat (aturan umum QA).

## Struktur (PT `QA-TG`)
| Unit | `approval_levels` | Efektif | Isi |
|---|---|---|---|
| QA-TG Kantor Pusat (lokasi Head Office) | kosong, tanpa induk | 1 | Dewi (L3), Maya |
| QA-TG Operasi | 2 | 2 | Hendra (L2), Budi (L1) |
| QA-TG Operasi Lapangan (induk: Operasi) | kosong | 2 (warisan) | Rina, Sari, Tono, Wati, Yoga, Lina, Eko, Fitri, Gilang, Hana |
| QA-TG Tambang | 3 | 3 | Joni, Kiki, Agus |

Rantai atasan: pengaju → Budi (L1) → Hendra (L2) → Dewi (L3). Kiki → Agus (akun **nonaktif**) → Hendra → Dewi.

## Akun & skenario
| Role | Email | Data awal | Untuk menguji |
|---|---|---|---|
| EMPLOYEE | qa-tg.rina@arthasia.test | Cuti tahunan H+7 (2 hari) menunggu L1 Budi (L2 Hendra); Alpha tanpa absen hari kerja kemarin; kuota bulan ini 0 | K1–K11, TC-TM-074/079/081/083/084/086/088/098 |
| EMPLOYEE | qa-tg.sari@arthasia.test | Laporan hari ini "Menunggu alasan" | Lengkapi/batalkan (TC-TM-091/092), approver belum bisa memutus (TC-TM-093) |
| EMPLOYEE | qa-tg.tono@arthasia.test | Laporan dibuat 5 hari lalu, draf Izin lainnya, pengingat belum terkirim | Job `leave-daily` → pengingat sekali (TC-TM-094) |
| EMPLOYEE | qa-tg.wati@arthasia.test | Laporan dibuat 7 hari lalu tanpa jenis | Job `leave-daily` → diputus otomatis, cuti tahunan (TC-TM-094); Tutup Periode (TC-TM-095) |
| EMPLOYEE | qa-tg.yoga@arthasia.test | Lapor cepat dilengkapi, menunggu L1 | Lonceng (TC-TM-098); tidak bisa dibatalkan; Budi tolak → konsekuensi (TC-TM-096) |
| EMPLOYEE | qa-tg.lina@arthasia.test | Lapor cepat dilengkapi, L1 Budi setuju, menunggu L2 | Hendra putus/tolak = final (TC-TM-081/082) |
| EMPLOYEE | qa-tg.eko@arthasia.test | Ditolak Budi 2 hari lalu, konsekuensi Potong cuti | Budi ubah > 24 j → 403; HR ubah → 200; Eko sendiri → 403/404 (TC-TM-097) |
| EMPLOYEE | qa-tg.fitri@arthasia.test | Ditolak hari ini, Budi ubah ke Tanpa upah | Label "Tanpa upah", ledger dibalik (TC-TM-097) |
| EMPLOYEE | qa-tg.gilang@arthasia.test | Laporan hari ini dibatalkan (dihitung kuota); saldo cuti 1 hari | Kuota 1/2 terpakai; ajukan > 1 hari → hutang (TC-TM-077/090) |
| EMPLOYEE | qa-tg.hana@arthasia.test | 2 laporan bulan ini (1 dibatalkan + 1 menunggu) | Laporan ke-3 → 422, `quota.used = 2` (TC-TM-090) |
| EMPLOYEE | qa-tg.joni@arthasia.test | Cuti menunggu, 3 tingkat Budi → Hendra → Dewi | Urutan 3 tingkat; nama approver Dewi (Head Office) untuk HR terbatas (TC-TM-099) |
| EMPLOYEE | qa-tg.kiki@arthasia.test | Cuti menunggu, langkah mulai L2 (L1 Agus nonaktif dilewati) | TM-D48 tingkat tanpa akun aktif dilewati |
| EMPLOYEE | qa-tg.maya@arthasia.test | Karyawan Head Office: laporan menunggu alasan + cuti menunggu L1 (unit bawaan 1 tingkat) | IAM-D3: tidak tampil untuk HR terbatas (TC-TM-099) |
| MANAGER (L1) | qa-tg.budi@arthasia.test | Atasan langsung semua pengaju | A1–A10 |
| MANAGER (L2) | qa-tg.hendra@arthasia.test | Atasan Budi | A5–A7, putus sebelum L1 → 403 |
| MANAGER (L3) | qa-tg.dewi@arthasia.test | Atasan Hendra, lokasi Head Office | Tingkat 3 (Joni, Kiki) |
| MANAGER (nonaktif) | qa-tg.agus@arthasia.test | Akun nonaktif | Tidak bisa login; bukti tingkat dilewati |
| HR_ADMIN | qa-tg.hr@arthasia.test | PT QA-TG + grant `org.structure.manage` | H1–H9, H11; `PUT /departments/{id}/approval-levels` → 200 |
| HR_ADMIN | qa-tg.hr-tanpa-grant@arthasia.test | PT QA-TG, tanpa grant | `PUT approval-levels` → 403 |
| HR_ADMIN | qa-tg.hr-terbatas@arthasia.test | PT QA-TG, `restrictHeadOffice` | H10 / TC-TM-099 |
| HR PT lain | hr.lokal@arthasia.test (sudah ada, PT ACP) | — | `PUT approval-levels` unit QA-TG → 403 |
| SA | akun SUPER_ADMIN lokal yang sudah ada | — | Override H4 (seed tidak membuat SA) |

ID unit dan pengajuan dicetak di akhir output seed (dibuat ulang setiap isi ulang, kecuali ID unit).

## Menjalankan job `leave-daily` (H8)
Panggil `GET http://localhost:3000/api/cron/leave-daily` dengan header `Authorization: Bearer <CRON_SECRET dari .env>`. Jangan menempel secret ke dokumen atau chat. Job ini memproses **semua** karyawan di DB lokal, bukan hanya QA-TG.

## Batasan
- Data dibuat relatif ke hari ini. Tanggal laporan memakai hari kerja Senin–Jumat (tanpa roster). Bila bulan berjalan belum punya hari kerja s.d. hari ini, skenario Hana dilewati (tertulis di output).
- Layar web lapor cepat (W-A) dan pengaturan tingkat (W-B) sudah ada (web selesai 2026-12-01) tetapi belum dicek di browser; langkah UI ada di `docs/qa/plans/2026-12-01-cuti-role-*.md`.
- Nama dan akun QA-TG berbeda dari akun di rencana (`karyawan.lokal`, `manager.lokal`). Lihat pemetaan di tabel di atas.

## Tautan
Script: `apps/api/scripts/seed-qa-tahap-g.ts` · TM README (TM-D38–D63): [../../features/time-management/README.md](../../features/time-management/README.md) · Skema uji per role: [plans/2026-12-01-cuti-role-karyawan.md](../plans/2026-12-01-cuti-role-karyawan.md), [atasan](../plans/2026-12-01-cuti-role-atasan.md), [hr](../plans/2026-12-01-cuti-role-hr.md)
