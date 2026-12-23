# Log — IAM — akun, role, grant, audit, notifikasi

Entri terbaru di **atas**. Format satu entri (salin):

```
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-12-22 — Impor ke Outsourcing/Vendor menonaktifkan akun (Oatse)
- **Dikerjakan:** susulan IAM-D6 (`634db321`): `employee-import.service.ts` `becomesExternal` → `releasePendingManagerSteps` + `deactivateAccountOfEmployee(…, "employee.import")`; masalah baris `STATUS_EXTERNAL_ACCOUNT_DISABLED` (peringatan) dan `STATUS_EXTERNAL_PROTECTED_ACCOUNT` (error).
- **Keputusan:** IAM-D6 butir (D), persetujuan supervisor atas nama pengguna.
- **Verifikasi:** 2 test baru di `import.test.ts` (gagal dulu, lalu lulus); test ONB-D13 "impor tetap menerima Outsourcing & Vendor" tetap lulus. typecheck, biome, boundaries ✔; shared 655 ✔, web 956 ✔, api 2315 ✔ / 2 ✘ (cuti lama, hanya lokal).
- **Masalah / catatan:** blokir login di Supabase terjadi di tengah transaksi impor (sama dengan baris keluar IMP-D3): bila baris sesudahnya gagal, data kembali tetapi blokir yang sudah terkirim tidak ditarik; HR memulihkan dengan menonaktifkan lalu mengaktifkan lagi di menu Akun. **Catatan lama** (perilaku sejak IMP-D3), sengaja tidak dikerjakan sekarang (supervisor 2026-12-22). Sisa yang tidak menonaktifkan akun: perubahan kategori status di Master Data (API tetap menolak). 
- **Susulan (`be733281`):** karyawan yang dipilih sebagai pemegang bagan `ASLI-` tidak ikut dicari akunnya, jadi penjaga akun Super Admin/HR terlewat, termasuk penjaga email pribadi yang sudah lama ada; diperbaiki + 1 test (gagal dulu). Label singkat & petunjuk error di pratinjau. api 2316 ✔ / 2 ✘ (cuti lama, lokal), web 956 ✔.
- **Browser (lokal, 1366 px):** baris Super Admin gagal dengan pesan jelas, baris Manager tersimpan dan sesinya dikeluarkan; peringatan "akun akan dinonaktifkan" ada di rincian baris (tooltip). Bukti `QA/2026-12-22-iam-d6/`.

### 2026-12-22 — Karyawan Outsourcing/Vendor tanpa akses aplikasi (Oatse)
- **Dikerjakan:** `scopeRequestActor` menolak akun karyawan eksternal di setiap permintaan (kecuali SUPER_ADMIN); `assertLinkableEmployee`, aktifkan kembali akun, dan naik ke SUPER_ADMIN → 422; `changeStatus` ke eksternal menonaktifkan akun + melepas persetujuan yang menunggu; peringatan di halaman Ubah Status.
- **Keputusan:** IAM-D6.
- **Verifikasi:** test `external-no-access.test.ts` (gagal dulu, lalu lulus) + 1 test web. shared 655 ✔, web 956 ✔, api 2313 ✔ / 2 ✘ (test cuti lama yang hanya gagal di lokal). Data uji `employees.test.ts` dibetulkan: karyawan Outsourcing yang dipakai login diberi status internal. Gerbang tidak menambah query: `findActorEmployee` 2 query sebelum dan sesudah (kategori disaring di `where`; lewat `select` relasi menjadi 3). Staging (SELECT): 0 karyawan eksternal, 0 akun mereka.
- **Masalah / catatan:** karyawan yang menjadi eksternal lewat impor atau Master Data: akunnya masih tertulis "Aktif", masih bisa menerima email reset password, dan persetujuan yang menunggunya tidak dilepas otomatis; aksesnya tetap ditolak API. Saran karyawan dengan email sama di menu Akun masih bisa menampilkan karyawan eksternal; menautkannya ditolak 422.
- **Browser (lokal, 1366 & 390 px):** peringatan muncul untuk Outsourcing/Vendor saja, simpan berhasil, sesi karyawan itu lalu dikeluarkan ke halaman login; bukti di `QA/2026-12-22-iam-d6/`.
- **Berikutnya:** ikut paket rilis #163.

### 2026-12-14 — Tabel Administrasi: filter per kolom, Grant per akun, aksi "Kelola" (Oatse)

- **Permintaan:** pengguna lewat supervisor UI/UX Administrasi (IAM-D5).
- **API (aditif, tanpa migrasi):** `GET /grants/accounts` (SA; ringkasan grant per akun: email, role, akun aktif, izin aktif, total, berlaku terdekat, status; filter `q`, `permissions`, `status`; paginasi). `GET /accounts` membawa `employeeName` dan `q` mencocokkan email **atau** nama karyawan.
- **Web:**
  - Komponen bersama `table-filters.tsx` (`useTableFilters`, `ColumnFilterButton`, `FilterButton`, `ActiveFilters`, `FilterToolbar`; nilai di URL) + `row-actions-menu.tsx` (`RowActionsMenu`).
  - `DataTable`: `meta.filter` opsional (opt-in; 22 halaman lain tidak berubah).
  - Grant izin ditulis ulang: satu baris per akun, dialog Kelola (izin dikelompokkan, riwayat, Tambah izin, Cabut terpilih) + dialog konfirmasi cabut beralasan (menggantikan `window.prompt`).
  - Akun (kolom Nama karyawan paling kiri, "Belum tertaut" teks kecil, Kelola ▾), Audit log (Entitas = pilihan, Aktor, Waktu di popover), Penerimaan (chip status → filter Status dengan jumlah; Kelola ▾), Pengajuan Perubahan Data (Status bawaan Menunggu, Bagian).
  - HP 390px: kolom sekunder disembunyikan, ringkasan kecil di bawah nama/email; popover Filter bergulir.
- **Codex** (luna-high, 1 ronde) memigrasi Akun/Audit/Penerimaan/Pengajuan ke pola filter; diff dibaca utuh. Dua perbaikan Claude: memo kolom Pengajuan (isi filter header basi) dan filter Entitas jadi pilihan (API mencocokkan persis).
- **Data uji lokal:** 4 akun `qa.*@example.test` (HR aktif dengan grant, HR nonaktif, Manager, Karyawan bekas ganti role) — hanya DB lokal.
- **Verifikasi:** test api `grants-accounts.test.ts` (baru, 3) + `accounts.test.ts` (nama) + iam/contract 159 ✔; web typecheck, `biome ci`, boundaries ✔; test web terkait ✔. Screenshot `QA/2026-12-14-ui-admin/01–14`.
- **Susulan (uji asap):** kotak cari berisi spasi saja mengirim `q=" "` → 400 (bug lama). Helper query web iam & data-changes kini men-trim teks dan tidak mengirim nilai kosong (Penerimaan sudah men-trim); test `admin-pages` "cari berisi spasi saja".
- **Batasan:** pilihan Aktor di Audit memuat 100 akun pertama.
- **Berikutnya:** ikut rilis staging berikutnya (setelah freeze 18 Des) bila pengguna memutuskan.

### 2026-12-01 — Teks Grant izin sesuai PAY-D2 (Oatse)
- **Dikerjakan:** `grants-page.tsx` + `grant-batch-dialog.tsx`: "Data gaji tidak pernah bisa di-grant" → "Data gaji hanya
  lewat izin Kelola slip gaji (HR Admin, per PT) dan upah harian THL" (temuan T6 audit ESS,
  `QA/2026-12-01-ess-audit/AUDIT.md`). Kode keputusan dihapus dari teks UI.
- **Verifikasi:** `tests/admin-pages.test.tsx` 8 ✔ (+ cek teks baru & teks lama tidak kembali); typecheck ✔; biome ✔.

### 2026-12-01 — Keluar hanya di perangkat ini + tujuan login tidak berhak (Oatse)
- **Dikerjakan:** `auth-provider.tsx` `signOut({ scope: "local" })` (semua tombol Keluar / "Masuk dengan akun lain"),
  `providers.tsx` 401 → `signOut({ scope: "local" })`; `login-page.tsx` membawa `state.afterLogin`, `guards.tsx`
  `Denied`: tujuan `?next` tidak berhak tepat setelah login → Beranda + toast (EMPLOYEE tetap ke /absen #102, rute dibuka
  langsung tetap "Akses ditolak").
- **Pemicu:** pengguna login sebagai SA lalu langsung melihat "Akses ditolak" (`?next=/absen` sisa sesi HR; SA tanpa data
  karyawan). Sesi HR-nya sendiri tercabut karena agen menekan "Masuk dengan akun lain" di salinan sesi headless (signOut
  `global`).
- **Keputusan:** IAM-D4.
- **Verifikasi:** `tests/auth-routing.test.tsx` (+2 test, 401 → `scope: "local"`); typecheck; test web penuh.
- **Cek app Flutter (tidak diubah):** `profile_screen.dart:17`, `core/providers.dart:84,93` memanggil `auth.signOut()`
  tanpa scope; bawaan `gotrue` Dart 2.27.3 = `SignOutScope.local`, jadi sudah sesuai IAM-D4.

### 2026-11-30 — Email notifikasi di latar (backlog IAM-D2) (Oatse)
- **Permintaan:** serah-terima supervisor-77 (KUTIPAN PENGGUNA 13:2x WIB "lanjut kerjakan 5-7", dialog 7: "Test EMP-D7 flaky, SMTP latar (grant)"); rencana + keputusan kecil disetujui supervisor atas nama pengguna.
- **Dikerjakan:** `notify({ email: true })` mencatat email di `email_outbox` (PENDING, attempts 0, `next_attempt_at` +15 menit sebagai kunci agar cron tidak mengirim dobel) lalu mengirim SMTP di latar (`core/background.ts` `runInBackground`: `waitUntil` @vercel/functions bila ada, tidak pernah melempar; `settleBackground()` untuk test). Sukses → baris dihapus; gagal → percobaan 1 + backoff lama. Cron `email-retry` `0 2 * * *` → `*/15 * * * *` (paket Pro terverifikasi: cron `*/5` attendance-reminders sudah ter-deploy; FND-D1). `NotifyResult.emailed` dihapus (tidak dipakai pemanggil). Tanpa migrasi. Codex tidak dipakai (kuota habis), dikerjakan sendiri.
- **Verifikasi:** ukur dengan SMTP buatan 3 dtk/email: `POST /grants` 3056 → 48 ms, `POST /grants/batch` (3 akun) 9036 → 33 ms. Test baru `grants-email-background.test.ts` (SMTP ditahan sampai respons kembali), `background.test.ts` (4), `notification.test.ts` (+2: kunci cron, latar terpotong). typecheck ✔, biome ci ✔ (1 peringatan lama), boundaries ✔, `bun run test` shared 490 / api 1662 / web 579 ✔.
- **Catatan:** perilaku `waitUntil` di runtime Bun Vercel belum diverifikasi (dok resmi hanya Node/Edge); bila terpotong email terkirim lewat cron ≤15 menit. Isi email sekarang tersimpan sebentar di `email_outbox` untuk setiap email (bukan hanya yang gagal); tetap tanpa data sensitif (PLAN §5.6).
- **Berikutnya:** cek log staging setelah rilis (email grant sampai; tidak ada `background task failed`).

### 2026-11-27 — Perbaikan race dialog "Atur PT" (temuan verifikasi staging gel. 41) (Oatse)
- **Gejala:** dialog dibuka sebelum daftar PT (`/master-data`) termuat → pilihan kosong → Simpan melepas semua PT akun.
- **Perbaikan:** web — Simpan nonaktif + "Memuat daftar perusahaan…" sampai termuat, pilihan diisi ulang dari akun setelah termuat, melepas semua PT butuh centang konfirmasi; API — `PUT /accounts/:id/companies` menolak (422) pengosongan semua PT akun yang punya penugasan kecuali `allowEmpty: true`.
- **Verifikasi:** test API `companies.test.ts` (+1), web `company-scope.test.tsx` (+2); verifikasi penuh sebelum commit.
- **Persetujuan:** supervisor-af atas nama pengguna (bugfix).

### 2026-11-27 — Tanpa akses karyawan Head Office (IAM-D3) (Oatse)
- **Permintaan:** pengguna via supervisor-af ±10:2x WIB (admin site tidak melihat/mengubah karyawan HO, termasuk absensi); keputusan kecil A–D persetujuan supervisor.
- **Skema:** migrasi `20261127033900_iam_d3_head_office_restriction` (`work_locations.is_head_office` + backfill "Kantor Head Office", `accounts.restrict_head_office`).
- **API:** `Actor.hiddenEmployeeIds` dimuat per request di `loadActor`; `isInCompanyScope` kini wajib `employeeId`; penyaring `hiddenFilter` dipasang di daftar karyawan, direktori, absensi/lembur/cuti/approval/roster, aset, SP, onboarding, laporan, analitik, akun, export; tulis/pindah/import ke lokasi HO → 422; tutup periode → 403; penerima notifikasi HR mengecualikan akun dibatasi untuk karyawan HO. SA mengatur lewat `PUT /accounts/:id/companies` (`restrictHeadOffice`, audit `iam.account.restrict_head_office`); ganti role ke non-HR mematikannya; master lokasi kerja punya `isHeadOffice`.
- **Web:** dialog Atur PT (centang "Tanpa akses karyawan Head Office") + badge "Tanpa Head Office"; master Lokasi kerja (centang + kolom Head Office).
- **Pengerjaan:** inti & API SA oleh Claude; pemasangan mekanis oleh Codex sol-high (berhenti di tengah karena kuota, diff diterapkan lalu ditinjau penuh); perbaikan review: data karyawan milik akun sendiri tidak pernah disembunyikan, pengingat untuk diri sendiri tidak dilewati, sinkron atasan bagan tidak melewati karyawan HO, tutup periode ditolak walau tanpa karyawan HO.
- **Review independen (subagen Claude):** diperbaiki — notifikasi pengajuan lembur & perubahan roster tidak lagi ke HR dibatasi untuk karyawan HO; karyawan HO tidak bisa dipilih sebagai atasan (create/update, pesan sama dengan "tidak ada"); pola/crew yang dipakai karyawan HO tidak bisa diubah/diarsipkan akun dibatasi (422). Dicatat (Backlog): akun dibatasi yang menjadi atasan langsung karyawan HO masih menerima notifikasi atasan & langkah atasannya macet sampai HR/SA mengambil alih; sinkron atasan bagan oleh akun dibatasi ikut menghitung ulang atasan karyawan HO (sengaja, konsistensi data); nama atasan HO tetap tampil pada karyawan yang terlihat; hitungan agregat master (jumlah karyawan per lokasi/jabatan/status, anggota template, pemegang pos) masih termasuk HO; tukar shift layanan diri dengan rekan HO ditolak.
- **Keputusan:** IAM-D3.
- **Verifikasi:** lihat laporan akhir sesi (typecheck, biome, boundaries, test shared/api/web, `head-office-restriction.test.ts` 16 test termasuk kinerja ±100 karyawan HO).
- **Berikutnya:** rilis staging + set opsi akun admin.site (kata pengguna, oleh supervisor).

### 2026-11-27 — Grant & cabut banyak sekaligus (IAM-D2) (Oatse)
- **Permintaan:** pengguna via supervisor (26 Nov 17:4x, "Setuju dialog ini"; "Cabut terpilih" ikut sekarang).
- **API:** `POST /iam/grants/batch` (akun × izin, `dryRun`, status per kombinasi `created`/`skipped_active`/`skipped_not_grantable`/`skipped_inactive`), `POST /iam/grants/revoke-batch`; satu transaksi, audit per grant + `batchId`, notifikasi digabung per penerima; filter `GET /grants?accountIds=&permissions=` (dipisah koma).
- **Web:** `components/grant-batch-dialog.tsx` (pilih akun + filter PT + "Semua HR Admin/Manager", izin dengan peringatan role, berlaku sampai + alasan untuk semua, pratinjau server, tabel hasil); halaman Grant izin: kolom centang, filter akun & izin, "Cabut terpilih" + dialog konfirmasi + alasan.
- **Keputusan:** IAM-D2.
- **Verifikasi:** `tests/integration/iam/grants-batch.test.ts` (campuran, pratinjau tak menulis, audit + notifikasi, 400/401/403/404/422, atomik, batas 50 akun/15 izin, revoke batch); web `tests/grants-batch.test.tsx` 3 test; verifikasi penuh + screenshot `QA/2026-11-26-ux-kontrak/grant-*`.
- **Berikutnya:** rilis staging (butuh kata pengguna).

### 2026-10-28 — Reset sandi Auth akun QA `hr.arthasia` di staging (Oatse, sesi HRIS-mobile)
- **Dikerjakan:** login `hr.arthasia@gmail.com` ditolak di web staging (temuan supervisor; akun aktif, terkonfirmasi, tidak dibanned). Atas kutipan pengguna 16:13 WIB "reset sandi hr.arthasia di staging ke …" (sandi tidak dicatat di repo), 16:14 WIB sandi Auth diganti lewat Supabase Auth Admin API `updateUserById` (service role dari `.env` lokal, tidak dicetak) di project staging `iwgzuwcxsxnbjibhbqgh`.
- **Keputusan:** —
- **Verifikasi:** id, email, role, app/user metadata, status konfirmasi & ban sama persis sebelum/sesudah; `signInWithPassword` (anon key) OK, user cocok; sesi uji di-sign out.
- **Masalah / catatan:** tidak ada data aplikasi yang diubah; hanya sandi satu user Auth.
- **Berikutnya:** —

### 2026-10-26 — Gabung `HRIS/Mat/Mac` (IAM-D1, TM-D13 fase A) ke develop (Oatse)
- **Dikerjakan:** merge `origin/HRIS/Mat/Mac` (`e76bd16` switcher akun uji dev, `92b8f5b` tombol muat ulang persetujuan, `1f66690` role HR Kepegawaian IAM-D1, `5df7538` absen per shift TM-D13 fase A) → develop `d3c1ebc`, tanpa konflik; induk: PLAN §4.1/§4.3 + indeks §8 (TM-D11–D13, IAM-D1), RELEASE antrean #62, PROGRESS.
- **Keputusan:** — (TM-D13 & IAM-D1 sudah diputuskan pemilik projek 2026-10-23)
- **Verifikasi:** `db:deploy` 2 migrasi (`20261023080413_role_hr_personnel`, `20261023084227_shift_starts_next_day`) · `db:check` tanpa selisih · typecheck ✔ · biome ✔ 653 file · boundaries ✔ 526 modul · test shared 335 · api 928 · web 323 (`--maxWorkers=4`); simulasi CI DB kosong `hris_ci`: 45 migrasi + api 928 lulus (DB dihapus lagi).
- **Masalah / catatan:** endpoint `/api/v1/dev/test-*` (login akun uji tanpa password) hanya terdaftar saat `NODE_ENV=development` dan ditolak di luar itu; web hanya `import.meta.env.DEV`. Branch Mat sebelumnya belum memuat develop `9b43cc8`.
- **Berikutnya:** push develop (izin) → Mat pull develop → rilis gel. 14 (2 migrasi) bila diminta, lalu ganti role akun QA HR di staging.

### 2026-10-23 — Role HR Kepegawaian (IAM-D1) (Mat)
- **Dikerjakan:**
  - Role `HR_PERSONNEL` (shared `ROLES`, `COMPANY_ASSIGNED_ROLES`/`usesAssignedCompanies`; enum Prisma + migrasi `role_hr_personnel`).
  - iam: `loadActor`, Atur PT, ganti role mempertahankan PT antar-role HR.
  - employee: `employeeListScope`/`canViewEmployee` untuk role ini; `isEmploymentOnly` → detail tanpa kontak darurat, pendidikan, pelatihan, riwayat kerja; dokumen & Arsip tertutup.
  - Web: `access.employmentOnly`/`readArchive`/`viewInactiveEmployees`, menu, guard route Arsip & Tidak Aktif, tab detail, halaman Akun/Profil, label.
  - Akun uji lokal `hr.kepegawaian@arthasia.test` (ikut `db:seed:acceptance`).
- **Staging (data saja, audit atas nama SA Utama):** akun QA `hr.arthasia@gmail.com` (HR_ADMIN, ACP)
  - Grant onboarding/perubahan data/SP dicabut.
  - Grant data pribadi diberikan lalu dicabut lagi sesuai keputusan akhir.
  - Password diganti atas permintaan pemilik projek.
  - Role diganti ke HR Kepegawaian **setelah** migrasi dirilis.
  - Keadaan awal dicatat untuk dikembalikan bila diminta.
- **Keputusan:** IAM-D1.
- **Verifikasi:**
  - `hr-personnel.test.ts` 6/6, termasuk sweep semua endpoint OpenAPI: di luar allowlist yang ditinjau, tidak ada 2xx; kotak masuk keputusan kosong.
  - Web: `navigation`/`employee-detail` (HR Kepegawaian); browser lokal: aset, laporan, lembur, arsip → "Akses ditolak"; detail hanya Kepegawaian + Riwayat.
- **Berikutnya:**
  - Rilis migrasi ke staging lewat workflow.
  - Ganti role akun QA.
  - Perbarui PLAN §4.1/§4.3 saat merge ke develop.


Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

