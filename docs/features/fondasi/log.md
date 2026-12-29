# Log — Fondasi

Entri terbaru di **atas**. Format satu entri (salin):

```
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

### 2026-12-28 — Supabase produksi ditetapkan (Oatse)
- **Keputusan:** FND-D2 (Supabase produksi = `Arthasia Main Database`; OD-4 terjawab penuh bersama FND-D1).
- **Dikerjakan:** docs saja: README fondasi, decisions, PLAN, PROGRESS, RELEASE. Tidak ada yang ditulis ke project produksi.
- **Berikutnya:** OD-5, OD-8, OD-9, OD-12 tetap terbuka; aksi keluar mengikuti runbook, satu izin per aksi.

### 2026-12-28 — Fondasi produksi, bahan lokal (Oatse)
- **Dikerjakan:** item README "Fondasi produksi, bahan lokal": workflow `deploy-production.yml`, `check:production` (env, db, api), penjaga start api `EXPECTED_PROJECT_REF`, pengaman target pada bootstrap dan `storage:setup`, [env-produksi.md](env-produksi.md), [runbook-produksi.md](runbook-produksi.md).
- **Keputusan:** tidak ada keputusan baru; OD-5, OD-8, OD-9, OD-12 tetap terbuka.
- **Verifikasi:** typecheck ✔ · biome ✔ · boundaries ✔ · db:check ✔ · actionlint ✔ · api 2425 ✔ · shared 675 ✔ · web 977 ✔ (1 skip). Dua tinjauan kode independen, temuannya ditindaklanjuti.
- **Tambahan TLS (sama hari):** pemindai keamanan menemukan koneksi `pg` tanpa `sslmode` berjalan polos. Produksi kini wajib TLS dengan sertifikat dan hostname terverifikasi di api, `check:production`, `audit-employee-data`, dan migrasi, dan database produksi ditolak bila `EXPECTED_PROJECT_REF` kosong. Satu peninjau khusus; diuji lokal dengan sertifikat benar, CA salah, hostname salah, dan server tanpa TLS. Staging tidak diubah.
- **Masalah / catatan:** belum pernah dijalankan di GitHub, Vercel, atau project produksi; perintah rclone belum diuji.
- **Berikutnya:** aksi keluar satu per satu dengan izin pengguna, mulai dari pagar GitHub (runbook §0).

### 2026-12-17 — Merge pindah app HRIS ⇄ HC (Mat `8a4f9f98`) + 3 perbaikan review (Oatse)
- **Sumber:** KUTIPAN PENGGUNA 15:52 WIB: "1 aja. Untuk HC jangan sentuh sebelum saya minta" (1 = gabungkan commit Mat ke develop + perbaiki 3 catatan ringan) via supervisor.
- **Dikerjakan:** merge tanpa konflik; perbaikan (a)–(c) di item README "Perbaikan review": `core/dev.ts` `isDirectLocal`, `dev-account-switcher.tsx` `fetchTestAccounts` (null = tidak bisa dibaca), `dev-app-switch.tsx` `hcDevBase`, `.env.example`.
- **Keputusan:** tidak ada keputusan baru (dev tooling).
- **Verifikasi:** typecheck ✔ · biome ✔ · boundaries ✔ · shared 647 ✔ · api 2259/2261 ⚠ (2 gagal lama, data jenis cuti DB lokal) · web 947 ✔ (1 skip). Server dev sungguhan: permintaan seperti browser 200, lewat header tunnel/Host luar 403 (termasuk `POST /dev/db`), endpoint biasa tidak terdampak.
- **Lanjutan (tinjauan keamanan otomatis, persetujuan supervisor atas nama pengguna):** POST lintas situs ke `/dev/db` terbukti lolos penjaga (400 validasi, target tidak valid) → `isLocalOrigin` di `core/dev.ts`, kini 403; test baru gagal di kode lama, lulus sesudahnya. Temuan kedua (header bisa tidak dikirim/dipalsukan): batas yang diterima — tunnel yang menulis ulang Host dan tidak menambah header penerus (mis. `ssh -R`) tetap tampak lokal; yang terbuka: daftar & sesi akun uji lokal serta pemindah DB (`/dev/db`), dan hanya bila pemilik laptop membuka tunnel seperti itu ke API dev.
- **Masalah / catatan:** alur lintas app dengan HC belum diuji (repo HC tidak boleh disentuh). HC yang memanggil endpoint dev dari prosesnya tetap jalan selama tidak meneruskan header penerus.

### 2026-12-17 — DEV-only: pindah app lokal HRIS ⇄ HC Service (Mat/Claude)
- **Dikerjakan:** item README "DEV-only: pindah app lokal HRIS ⇄ HC Service": tombol Buka HC di panel DB dev, penerima `?devAs=` (tangkap dini di `lib/supabase.ts` → `lib/dev-as.ts`, konfirmasi, sesi akun uji per tab), `fullName` opsional di `GET /dev/test-accounts` (repository `listActiveAccountsByEmailSuffix` + `listTestAccounts`), `startTestSession`/`fetchTestAccounts` diekstrak dari `dev-account-switcher.tsx`.
- **Keputusan:** tidak ada keputusan baru (dev tooling); tanpa skema/migrasi, tanpa CORS baru, `supabase/config.toml` tetap.
- **Verifikasi:** lihat laporan sesi (typecheck, biome, boundaries, test web, test api).
- **Masalah / catatan:** `?devAs=` harus ditangkap sebelum router: guard membawa tab belum login ke `/login?next=…` dan EMPLOYEE ke `/absen` (query hilang). Uji end-to-end lintas app belum dilakukan (sesi utama).
- **Berikutnya:** uji lintas app bersama sisi HC (0c).

### 2026-11-26 — Guard env test API: NODE_ENV=test + kredensial nyata dikosongkan (Oatse/Claude)
- **Dikerjakan:** checklist "Guard env test API". Preload `db-guard-preload.ts` (+ `TEST_SECRET_KEYS`), `bunfig.toml` root, `app.ts` `defaultAuthAdmin` (diekspor, cek `NODE_ENV`), test `test-env-guard.test.ts`: (1) proses test ber-`NODE_ENV=test`, kredensial kosong, email = log, Auth Admin = UNCONFIGURED; (2) Auth Admin tetap UNCONFIGURED walau target Supabase ber-service-role; (3) subprocess `bun --env-file=<env palsu di tmp> test` tanpa `NODE_ENV=test` (env proses tidak diwarisi; SMTP `smtp.invalid`, service role palsu) tetap lulus. Uji negatif manual: file yang sama dijalankan dari folder tanpa bunfig → gagal (SMTP terbaca), membuktikan guard dari preload.
- **Keputusan:** kutipan pengguna 17:2x WIB "Kita pasang di develop (Recommended)" via supervisor-15 (usul Mat).
- **Verifikasi:** typecheck ✔ · biome ✔ (1 warning lama) · boundaries ✔ (649 modul) · shared 490 · api 1627 (+3) · web 574 ✔; `bun test packages/shared` dari root (root bunfig) 490 ✔ — perilaku shared tidak berubah; web memakai vitest (tidak membaca bunfig).
- **Masalah / catatan:** 5 file integration memakai `defaultAuthAdmin` (tanpa authAdmin palsu): `employee/homebase`, `employee/field-changes`, `health`, `employee/manager-account`, `iam/me` — kini selalu UNCONFIGURED di test. Sebelumnya `defaultAuthAdmin` tidak memeriksa `NODE_ENV`, jadi bila `.env` berisi `SUPABASE_SERVICE_ROLE_KEY`, kelima file ini memegang client Auth Admin asli (dipakai hanya bila alurnya memanggil aksi akun).

### 2026-11-24 — Dashboard & Absen tanpa sidebar desktop (Oatse)
- **Dikerjakan:** kutipan pengguna 2026-11-24 lewat supervisor-36 ("Hilangkan sidebar yg muncul dihalaman dasboard…"; Absen ikut). Properti `sidebar?: false` di `NavGroup`, diset di grup `dashboard` & `absen`; `app-layout.tsx` hanya merender `<aside>` bila `current.sidebar !== false`. Checklist "Dashboard & Absen tanpa sidebar desktop".
- **Keputusan:** –
- **Verifikasi:** typecheck ✔ · `bunx biome ci .` ✔ (1 peringatan lama) · boundaries ✔ (601 modul) · web **453** ✔ (+3: `auth-routing` `/` tanpa "Menu samping", `employee-absen-home` 404 karyawan tanpa sidebar, `navigation` hanya dashboard & absen). Dua test render dibuktikan gagal tanpa perubahan layout. Screenshot dev lokal (Zen headless): `QA/2026-11-24-sidebar-dashboard-absen/` (01 dashboard HR, 02a `/absen` karyawan, 02b 404 karyawan, 03 pembanding `/personal`).
- **Masalah / catatan:** `/absen` dirender `mobileShell` di luar `AppLayout`, jadi sejak awal tanpa sidebar web. Sidebar grup Absen hanya muncul di halaman web yang jatuh ke grup itu (fallback `groups[0]`). Profil/Notifikasi karyawan tetap grup "Akun Saya" bersidebar.
- **Commit:** `7e14277` (kode + test) setelah pengguna menyetujui screenshot ("oke nice", lewat supervisor-36); di-push ke `HRIS/Oatse/Linux-Windows`.
- **Berikutnya:** ikut gelombang rilis berikutnya (RELEASE §2 #110).

### 2026-10-19 — Sidebar Master Data bab → sub + header tetap (Oatse)
- **Dikerjakan:** Administrasi › Master Data jadi induk berlipat Organisasi/Kepegawaian/Arsip & Disiplin; tata letak aplikasi tinggi layar dikunci, hanya isi yang di-scroll (checklist "Perbaikan tampilan umum").
- **Keputusan:** –
- **Verifikasi:** typecheck ✔ 3 workspace · `bunx biome ci .` ✔ (1 warning lama `employee-print.test.ts`) · boundaries ✔ (473 modul) · test shared **250** · api **813** · web **294** + 5 dilewati (`--maxWorkers=4`; suite 12 worker: 5 gagal acak karena batas waktu, termasuk Backlog flaky lama); navigasi + halaman admin 100, layout/routing 45.
- **Masalah / catatan:** penyebab header ikut ter-scroll hanya di lokal belum dipastikan (tata letak baru tidak bergantung pada `sticky`). QA visual Playwright lokal 11/11 (`docs/qa/runs/2026-10-19-ui-ux-lokal.md`).
- **Berikutnya:** izin commit.


### 2026-10-16 — Staging pindah ke team Vercel Pro "Arthasia Akselerasi" (Oatse)
- **Dikerjakan (izin pemilik projek "ya"):** login akun `oatse2458@arthasia.com` di CLI (device flow, config terpisah; OTP tidak dibagikan) → transfer `hris-staging-api` & `hris-staging-web` (REST transfer-request: akun lama membuat, akun baru menerima) → cek env/cron/domain/proteksi → `gh secret set` `VERCEL_ORG_ID` & `VERCEL_TOKEN` (stdin) → `Deploy staging` (workflow_dispatch) → verifikasi.
- **Keputusan:** FND-D1 (akun Vercel produksi & staging = team Pro "Arthasia Akselerasi"; menjawab OD-4 bagian Vercel, mengubah D-036 (1)).
- **Verifikasi:** id project tetap; env api 14/14, web 4/4; 6 cron; domain tetap; SSO hanya preview; Deploy #38841245033 ✔ (3 job); deployment production terbaru oleh akun baru READY; health 200, web 200, cron 401; smoke Playwright ✔ (ulang setelah timeout cold start).
- **Masalah / catatan:** percobaan pertama menerima transfer 404 (variabel shell kosong di lingkungan agen) → permintaan pertama tertunda dibiarkan kedaluwarsa, diulang lewat skrip Python. Cadangan nilai env tidak bisa (env *sensitive*) — tidak dibutuhkan karena env ikut transfer. Token deploy pernah tertulis di chat → rotasi.
- **Berikutnya:** cabut token lama akun `oatse`; project produksi saat OD-4 Supabase siap. Token deploy yang pernah tertulis di chat: pemilik projek memutuskan **tidak dirotasi** (2026-10-16).

### 2026-10-15 — Panduan pindah deployment ke akun Vercel Pro (Oatse)
- **Dikerjakan (permintaan pemilik projek):** `pindah-akun-vercel.md` — inventaris 2 project staging (id, root, region, proteksi), 18 env api + 4 env web (nama saja), 6 cron `vercel.json` (+ 3 cron TM belum terdaftar), 5 secret GitHub, URL Supabase Auth; jalur A transfer project (fitur Vercel transfer-request) vs B buat baru; verifikasi (`vercel crons ls`, health, 401 cron, email, storage); rollback; peluang setelah Pro.
- **Keputusan:** belum — pemilik projek memilih jalur (A/B), tujuan akun (staging/produksi, terkait OD-4), dan domain sendiri.
- **Verifikasi:** rujukan D-016/D-029/D-030/D-036 & RELEASE §6 dicek; batas cron Hobby vs Pro **belum diverifikasi** dari halaman harga (ditandai di dokumen). MCP Vercel tidak punya akses scope `oatses-projects` (403) sehingga pengaturan project dibaca dari D-036 & workflow, bukan dashboard.
- **Masalah / catatan:** —
- **Berikutnya:** jalankan saat pemilik projek siap (setiap langkah tulis ditanya).

### 2026-10-13 — Perapihan dokumen instruksi: induk → folder per fitur (Oatse)
- **Dikerjakan (grill 3 putaran, rencana disetujui pemilik projek):** PROGRESS 271 KB → **induk 10 KB** (status per fitur + PIC + branch, fokus, blocker, OD, backlog, log ringkas); checklist per fase → `docs/features/<fitur>/README.md` (12 fitur, kode prefix FND/IAM/ORG/EMP/IMP/ONB/ARS/DSB/TM/KTR/PAY/HRD); `docs/design/*` → `features/*/design.md` (`git mv`); log sesi lama → `archive/log-2026-09.md`, `archive/log-2026-10.md` (utuh); §1–§2 lama + antrean #1–#49 → `archive/progress-fokus-2026-10-13.md`; PLAN §8–§9 (53 KB) → `decisions.md` utuh + indeks satu baris di PLAN §8; CODEMAP §6 + pohon file per modul → `docs/codemap/<modul>.md` + `database.md`; baru `RELEASE.md` (jalur D-043, antrean aktif, saklar `FEATURES` per jalur, riwayat rilis, Rilis 1, wajib pra-produksi) & `docs/README.md` (peta baca).
- **Keputusan (pemilik projek):** nomor `D-001`–`D-073`/`OD-1`–`OD-15` dibekukan; keputusan baru berprefix fitur (`TM-D1`, `TM-OD1`, lintas `X-D1`) di README fitur; rekan tim (Mat) hanya menulis folder fiturnya, induk diperbarui saat merge ke develop; QA tetap di `docs/qa/` (ditautkan dari README fitur). Aturan ditulis di PROMPT §1, §2, §8 "Aturan untuk rekan tim", §12, §13; CLAUDE.md; skill `hris-workflow`, `hris-qa-docs`, `hris-db-schema`.
- **Verifikasi:** script tautan + anchor (slug GitHub) **669 tautan, 0 rusak** (di luar `archive/`, yang sengaja tidak diubah) · script pembanding isi: setiap baris PROGRESS/PLAN/CODEMAP/desain lama ada di lokasi baru, kecuali judul bagian, kalimat pengantar, aturan lama & templat log yang sengaja diganti (diperiksa satu per satu) · biome ✔ · typecheck ✔ · `db:check` ✔ · `db:migrate` "Already in sync" · test shared 200 · api 676 · web 253 ✔.
- **Masalah / catatan:** script perbaikan rujukan sempat mengubah komentar di migrasi `20261005083543_add_document_types_and_versions/migration.sql` → **dikembalikan** (aturan emas #11; komentar lama `design/arsip-karyawan.md` di file migrasi itu dibiarkan). Rujukan bagian lama di `archive/` (mis. "PROGRESS §2") sengaja tidak diubah. Komentar path desain di 13 file kode/skema diperbarui (komentar saja).
- **Berikutnya:** commit + push (izin), Mat pull develop sebelum lanjut; ukur ulang setelah beberapa sesi apakah README fitur besar (import 13 KB, TM 12 KB) perlu diringkas.
