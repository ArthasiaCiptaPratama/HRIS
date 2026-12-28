# Runbook produksi: deploy pertama, mundur, backup, dan pemulihan

> **Status:** bahan siap pakai, **belum pernah dijalankan terhadap produksi** (2026-12-28). Target: Supabase `Arthasia Main Database` (ref `olhoflvrweegmygbeezg`, Singapura). Nama env: [env-produksi.md](env-produksi.md).
> Setiap langkah bertanda 🔑 butuh izin pengguna untuk aksi itu saja. Repo dan log Actions publik: jangan menempel URL database, email, atau nilai env ke issue, log, atau dokumen.

## 0. Pagar GitHub (sebelum satu secret pun diisi)

Pemeriksaan di dalam workflow (branch, saklar, konfirmasi) bisa dihapus siapa saja yang bisa push ke branch lain. Yang benar-benar menahan secret adalah aturan environment di GitHub:

1. 🔑 Settings › Environments › buat `production`.
2. *Deployment branches and tags*: **Selected branches and tags**, isi hanya `main`. Jangan "No restriction", dan jangan "Protected branches only" selama `main` belum diproteksi.
3. *Required reviewers*: pengguna.
4. Baru sesudah itu isi `PROD_*`, hanya sebagai **environment secret**.
5. Project Vercel produksi tidak disambungkan ke Git, supaya tidak ada deploy otomatis di luar workflow.
6. Proteksi `main` (OD-9): tanpa itu, siapa pun yang bisa push ke `main` bisa mengubah workflow.

Aturan ini tersedia di paket Free hanya selama repo publik. Bila repo dijadikan private (OD-12), periksa lagi sebelum deploy.

## 1. Deploy pertama

Syarat: database utama sudah dikosongkan (Tahap 0), semua env terisi, kode sudah di `main`, CI hijau.

1. 🔑 Isi env Vercel, secret environment `production`, dan pengaturan Supabase.
   - **ID project Vercel dicek dua kali, sebaiknya oleh dua orang**: cocokkan `PROD_VERCEL_PROJECT_ID_API` dan `_WEB` dengan halaman Settings project produksinya. Workflow hanya menolak ID staging dan api = web; project lain yang env produksinya lengkap tetap lolos.
2. Cocokkan manual nilai Secret (`DATABASE_URL`, service role, `CRON_SECRET`, `SMTP_PASS`) dengan project produksi. Skrip hanya melaporkannya "ada, nilai tidak terbaca". Sesudah ini jangan mengubah env sampai workflow selesai.
3. 🔑 Set variabel repo `PRODUCTION_DEPLOY_ENABLED` = `true`.
4. 🔑 Actions › *Deploy produksi* › Run workflow: branch `main`, mode `pertama`, ketik konfirmasi. Urutan: periksa env → periksa database → migrasi → cek skema → api → bukti target api → web.
   - Bukti target: api menolak start bila `DATABASE_URL` bukan milik `EXPECTED_PROJECT_REF`, jadi tidak ada permintaan atau cron yang sampai ke database lain. Workflow lalu mewajibkan health api = 200 sebelum web di-deploy. Batasnya: ini membuktikan project dan koneksi, bukan kebenaran `CRON_SECRET`, SMTP, atau kunci service role; itu dibuktikan uji asap.
   - Domain api harus sudah aktif, karena health dibaca lewat `VITE_API_BASE_URL`.
5. Hapus variabel `PRODUCTION_DEPLOY_ENABLED` segera setelah selesai, dan batalkan run lain yang masih menunggu persetujuan (saklar tidak dibaca ulang setelah antre).
6. 🔑 Dari laptop, dengan env produksi (termasuk `EXPECTED_PROJECT_REF`) hanya di sesi shell itu (env shell mengalahkan `.env`; jangan menulisnya ke file):
   - `bun run --cwd apps/api storage:setup`
   - `bun run bootstrap:super-admin -- --email <email> --dry-run`, lalu tanpa `--dry-run`.
   - Keduanya mencetak project dan menolak bila database dan Supabase berbeda project. **Berhenti bila yang tercetak bukan `olhoflvrweegmygbeezg`**: env yang lupa diisi jatuh ke `.env` lokal. Tutup shell itu setelah selesai.
7. Uji asap: login Super Admin, undangan email, unggah foto, absen, cuti, dan cron tanpa rahasia dijawab 401.

Deploy berikutnya sama, dengan mode `lanjutan`, tanpa langkah 6. Pastikan ada backup hari itu sebelum migrasi (§4).

**Wajib sebelum mode `lanjutan`:** di Vercel, domain api dan web sudah menunjuk versi produksi terbaru. Bila belum (biasanya setelah Instant Rollback), *Promote* dulu dan jangan deploy sebelum itu beres. Health yang dibaca workflow lewat domain bisa dijawab versi lama, sehingga bukti target api menjadi palsu.

`pertama` mewajibkan database kosong. `lanjutan` membolehkan migrasi yang belum diterapkan, tetapi menolak migrasi gagal, migrasi yang tidak dikenal repo, dan checksum berbeda.

### TLS ke database
- Bila `EXPECTED_PROJECT_REF` terisi, api hanya menyambung lewat TLS dengan sertifikat dan hostname terverifikasi; tidak ada jalan mundur ke koneksi polos. `check:production` dan langkah migrasi juga begitu.
- Tanpa env itu, koneksi `pg` tidak memakai TLS dan Supabase menerimanya. Karena itu api dan skrip yang memakai `env.ts` menolak database produksi bila `EXPECTED_PROJECT_REF` kosong. `audit-employee-data.ts` selalu memakai TLS terverifikasi untuk produksi.
- **Prisma CLI dari laptop tidak membaca `EXPECTED_PROJECT_REF`.** Untuk perintah apa pun ke produksi (mis. `migrate resolve`), siapkan dulu di sesi shell itu, dari akar repo:
  ```bash
  bun -e 'import { SUPABASE_CA } from "./apps/api/src/core/supabase-ca.ts"; await Bun.write("/tmp/supabase-ca.crt", SUPABASE_CA)'
  read -rs PROD_URL   # tempel URL Session pooler tanpa parameter; tidak tampil dan tidak masuk riwayat
  export DIRECT_URL="$PROD_URL?sslmode=require&sslaccept=strict&sslcert=/tmp/supabase-ca.crt"
  cd apps/api && bunx prisma migrate status
  ```
  (bash). `sslaccept=strict` wajib: tanpa itu Prisma mengenkripsi tetapi tidak memeriksa sertifikat.
- CA: "Supabase Root 2021 CA", dari tautan resmi di [Database token access](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/database-token-access-for-trusted-partners) (`prod-ca-2021.crt`), diunduh 2026-12-28, disimpan di `apps/api/src/core/supabase-ca.ts`. Berlaku sampai **2031-04-26**. SHA-256 `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`. Cocokkan dengan sertifikat di dashboard (Database Settings › SSL Configuration) sebelum deploy pertama.
- Dicek 2026-12-28 tanpa login: pooler `aws-0` dan `aws-1` Singapura, port 5432 dan 6543, lolos verifikasi CA dan hostname. Host langsung `db.<ref>.supabase.co` belum dicek.
- 🔑 Nyalakan *Enforce SSL on incoming connections* di project **produksi**. Jangan di staging sebelum api staging memakai TLS: koneksinya bisa langsung putus.
- Galat TLS tampil sebagai `P1011` di log api dan migrasi, sebagai kode sertifikat (mis. `UNABLE_TO_VERIFY_LEAF_SIGNATURE`) atau "tanpa kode" di `check:production db`, dan hanya sebagai health bukan 200 dari luar. Bila Supabase mengganti CA, api berhenti menyambung. Ganti konstanta CA lalu deploy; jangan mematikan verifikasi.

## 2. Bila deploy gagal

| Berhenti di | Keadaan | Lanjut |
|---|---|---|
| Pemeriksaan env/database | Tidak ada yang berubah | Perbaiki yang disebut, jalankan ulang dengan mode yang sama |
| Migrasi, mode `pertama` | Database terisi sebagian | §2.1 |
| Migrasi, mode `lanjutan` | Skema berubah sebagian, api/web lama masih jalan | §2.2 |
| Cek skema, api, bukti target, atau web | Migrasi sudah lengkap | Perbaiki, jalankan ulang dengan mode `lanjutan` |

Log Actions hanya menampilkan kode `P####` dan nama langkah Vercel yang gagal. Rincian Vercel ada di dashboard-nya. Rincian migrasi ada di kolom `logs` tabel `public._prisma_migrations`; baca lewat SQL Editor, jangan disalin ke tempat publik.

**Migrasi yang gagal tidak dibatalkan utuh.** Diuji 2026-12-28 (Prisma 7, Postgres 17): tabel yang dibuat sebelum galat tetap ada, deploy ulang ditolak (`P3009`), dan `migrate resolve --rolled-back` saja membuat deploy berikutnya gagal lagi karena objeknya sudah ada.

### 2.1 Mode `pertama` gagal di tengah migrasi
Belum ada data asli, jadi jalan lanjutnya mengulang dari kosong. Pemeriksaan **tidak** dilonggarkan dan mode tidak diganti ke `lanjutan`.
1. Catat nama migrasi dan sebabnya. Perbaiki lewat develop → rilis → `main`.
2. Pastikan ref di dashboard adalah `olhoflvrweegmygbeezg`, lalu buktikan tidak ada data asli: hitung baris **setiap** tabel di skema aplikasi, user Auth, dan objek Storage. Isi yang wajar hanya data yang ditanam migrasi. Ada baris yang asalnya tidak jelas → berhenti, tanya pengguna.
3. 🔑 Hapus skema aplikasi dan tabel `public._prisma_migrations` (penghapusan data, izin pengguna tersendiri). Skema bawaan Supabase tidak disentuh.
4. Jalankan lagi mode `pertama`; pemeriksaan kosong membuktikan langkah 3 tuntas.

### 2.2 Mode `lanjutan` gagal di tengah migrasi
Sudah ada data asli: jangan mengosongkan.
1. Bandingkan isi `migration.sql` dengan keadaan database; tentukan pernyataan mana yang sudah jalan.
2. 🔑 Pilih satu, setelah dicoba di project pemulihan (§4): (a) batalkan bagian yang sudah jalan dengan SQL, lalu `prisma migrate resolve --rolled-back <nama>`; atau (b) selesaikan sisanya dengan SQL, lalu `prisma migrate resolve --applied <nama>`. Dari laptop, siapkan `DIRECT_URL` ber-TLS dulu (§1 "TLS ke database").
3. Jalankan ulang mode `lanjutan`.
4. Bila data rusak: pulihkan (§4).

## 3. Mundur

- **Api/web:** 🔑 Vercel › project produksi › Deployments › versi sebelumnya › *Instant Rollback*, untuk kedua project. Deploy pertama tidak punya versi sebelumnya: matikan akses web, atau hapus project.
  - Setelah rollback, Vercel berhenti memindahkan domain otomatis. Deploy berikutnya bisa hijau tetapi pengguna tetap di versi lama, padahal migrasi sudah jalan. Sesudah perbaikan di-deploy, *Promote* kedua project dan pastikan domain menunjuk versi baru.
  - Rollback juga mengembalikan env dan jadwal cron versi itu. Bila rahasia sudah diganti sejak versi itu, versi lama memakai rahasia yang tidak berlaku.
- **Database:** Prisma tidak punya migrasi turun. Perbaikan selalu migrasi baru. Karena itu migrasi harus cocok dengan kode versi sebelumnya (tambah dulu, hapus di rilis berikutnya); kalau tidak, rollback Vercel ikut rusak.
- **Data rusak:** pemulihan backup (§4), hanya setelah pengguna menerima hilangnya data sejak backup itu.

Usulan ini menunggu keputusan **OD-8**.

## 4. Backup dan pemulihan database

- Paket Pro: backup harian, tersimpan 7 hari. Kehilangan data terburuk mendekati **24 jam**. PITR tidak aktif (tambahan ± US$100/bulan untuk 7 hari; kehilangan terburuk ± 2 menit, dan menggantikan backup harian).
- Backup harian **tidak** memuat objek Storage (hanya metadatanya) dan tidak menyimpan password role khusus.
- Memulihkan ke project yang sama membuat project tidak bisa diakses selama proses dan menimpa data sesudah backup. Utamakan memulihkan ke project baru, lalu salin yang dibutuhkan.
- Menghapus project ikut menghapus semua backup-nya.

### Uji pemulihan (wajib sekali sebelum data asli, lalu berkala)
1. 🔑 Supabase produksi › Database › Backups › *Restore to a New Project* (fitur beta; biaya project baru ditampilkan sebelum konfirmasi). Region ikut sumber.
2. Salinan ini memuat akun dan hash password. Jangan mengarahkan api/web ke sana, dan batasi aksesnya. Ekstensi yang memanggil layanan luar (`pg_cron`, `pg_net`) langsung aktif bila terpasang; cek dulu di sumber.
3. Bandingkan dengan sumber pada waktu backup: jumlah migrasi berhasil, jumlah baris tabel utama (akun, karyawan, absen, saldo cuti), jumlah `auth.users`, jumlah `storage.objects` per bucket.
4. Pulihkan objek Storage contoh (§5), buka satu foto dan satu dokumen.
5. Catat lama pemulihan dan hasilnya di [log.md](log.md), tanpa data pribadi.
6. 🔑 Hapus project uji supaya tidak menambah biaya.

Yang harus diatur ulang bila project baru dijadikan produksi: pengaturan Auth (SMTP, Redirect URL, OTP, sign-up), kunci API, bucket + objek Storage, semua env dan secret, serta ref produksi di `apps/api/scripts/db-target.ts` dan `EXPECTED_PROJECT_REF`.

## 5. Backup dan pemulihan Storage

Bucket (semua private): `employee-photos`, `employee-documents` (dibuat `storage:setup`), serta `attendance-selfies`, `attendance-statements`, `leave-attachments`, `leave-location-photos` (dibuat aplikasi saat pertama dipakai).

1. 🔑 Buat kunci S3 di Supabase produksi › Storage › S3, dan simpan di `rclone config` laptop operator, bukan di repo. Kunci S3 melewati aturan akses, perlakukan seperti service role.
2. Cadangkan tiap bucket: `rclone copy <remote-produksi>:<bucket> <tujuan>/<tanggal>/<bucket>`. Pakai `copy`, bukan `sync`, supaya penghapusan di sumber tidak ikut menghapus cadangan.
3. Tujuan harus terenkripsi dan aksesnya terbatas (KTP, dokumen, selfie). **Tujuan dan jadwalnya belum diputuskan.** Jalankan sesudah backup database hari itu. Berkas yang dihapus atau diganti di antaranya tetap bisa tidak cocok; simpan `rclone lsf -R` sebagai daftar isi untuk pembanding.
4. Periksa: `rclone check <sumber> <cadangan> --one-way`.
5. Pulihkan: pastikan dulu endpoint remote tujuan memuat ref project **pemulihan**, bukan produksi (`rclone config show <remote>`; jangan salin keluarannya, berisi kunci). Lalu jalankan `storage:setup`, buat bucket lain dengan pengaturan yang sama, lalu `rclone copy --ignore-times` balik dengan path sama. Path tersimpan di database, jadi tidak boleh berubah. Tanpa `--ignore-times`, berkas bisa dilewati karena metadatanya sudah ikut dipulihkan bersama database.
6. Buktikan pemulihan dengan `rclone check --download` dan membuka beberapa berkas; membandingkan daftar saja bisa menipu.

Perintah rclone di atas **belum diuji** terhadap Supabase, termasuk dugaan tentang metadata. Bila gagal, pakai skrip resmi `supabase-js` di panduan [Migrating storage objects](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).
