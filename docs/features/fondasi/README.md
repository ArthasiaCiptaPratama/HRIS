# Fondasi

> **Kode prefix:** `FND` · **Fase:** 0–1 · **PIC:** Oatse (+ Mat: tukar DB lokal ⇄ Supabase) · **Branch:** `HRIS/Oatse/Linux-Windows` (develop) · **Saklar `FEATURES`:** –
> **Status:** Selesai (pemilik projek 2026-10-12); sisa: uji `bun run dev` di Windows, OD-9, OD-12

Monorepo Bun, Prisma 7 multi-skema, CI GitHub Actions, staging Supabase + Vercel (D-029, D-030, D-036), jalur develop/rilis (D-043), tooling lokal (Docker Postgres, `db:use`), skill projek.

Dokumen fitur ini: **README** (status, checklist, keputusan) · [log.md](log.md) · [pindah-akun-vercel.md](pindah-akun-vercel.md) (panduan pindah deployment ke akun Vercel Pro) · [env-produksi.md](env-produksi.md) (nama env/rahasia produksi) · [runbook-produksi.md](runbook-produksi.md) (deploy pertama, mundur, backup, pemulihan). Induk: [PROGRESS](../../PROGRESS.md).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

### Fase 0 — Instruksi Projek
- [x] Sesi grill keputusan (D-001 s.d. D-022)
- [x] `docs/PLAN.md`
- [x] `docs/CODEMAP.md`
- [x] `docs/PROGRESS.md`
- [x] `docs/PROMPT.md`
- [x] `CLAUDE.md` + tautan di `README.md`
- [x] Review & persetujuan pemilik projek (pemilik projek meminta mulai Fase 1, 2026-09-28)
- [x] Branch `HRIS/Oatse/Linux-Windows` dibuat, di-commit & di-push

### Fase 1 — Fondasi
- [x] Root: Bun workspaces, `tsconfig.base.json`, Biome, `.editorconfig`, `.gitattributes` (LF), `.gitignore`, `.env.example`
- [~] Branch `HRIS/debug/database` dan `HRIS/debug/fe-be` dibuat dari `main` ✔; proteksi `main` ditolak GitHub (paket Free, repo private) → **OD-9**
- [x] PostgreSQL lokal: `docker-compose.yml` (image Postgres, versi = Supabase) + script `db:up`/`db:down`
- [x] Supabase project **staging** (D-029: `HRIS Project`, ref `iwgzuwcxsxnbjibhbqgh`, org `Work` Free): self sign-up nonaktif ✔, *Redirect URLs* `http://localhost:5173/**` ✔, Data API tidak mengekspos skema modul ✔ (dikonfirmasi pemilik projek); region **ap-northeast-2 (Seoul)**, diterima untuk staging (D-029; produksi wajib Singapura); pooler `aws-0-ap-northeast-2.pooler.supabase.com` (session 5432 & transaction 6543 teruji); bucket private menyusul saat Fase 4/5 butuh; `SUPABASE_URL`/`VITE_SUPABASE_URL` = `https://iwgzuwcxsxnbjibhbqgh.supabase.co`
- [x] Cocokkan versi major PostgreSQL di `docker-compose.yml` dengan project staging — Supabase 17.6, lokal & CI 17 (dicek via MCP 2026-09-28)
- [x] Custom SMTP Supabase staging (D-025) — `admin.arthasia@gmail.com` (D-032; akun final produksi tetap OD-5): login & kirim langsung ✔; SMTP di dashboard Supabase diisi pemilik projek & dimuat ulang 07:57 UTC, lalu undangan lewat Supabase Auth `POST /invite` **200** 2026-09-28 07:58 UTC ✔ (koreksi audit 2026-09-30: catatan lama "uji lewat Supabase Auth belum" sudah basi)
- [x] `packages/shared` (roles, permissions, enums)
- [x] `apps/api`: Hono + `@hono/zod-openapi`, `env.ts`, `core/` (errors, response, logger, request-id, db), `/api/v1/health`, `/openapi.json`, `/docs`
- [x] Prisma 7: `prisma.config.ts`, skema multi-file, multi-schema, driver adapter, migrasi awal (buat semua skema)
- [x] `apps/web`: Vite + React + TS, Tailwind, shadcn/ui, React Router, TanStack Query, layout kosong
- [x] dependency-cruiser + aturan batas modul
- [x] Test: `bun test` (api) & Vitest (web) dengan contoh test
- [x] GitHub Actions: typecheck, lint, boundaries, migrasi dari DB kosong + test (service container Postgres), build — run #36375129344 hijau (commit `1815b3c`)
- [x] Keputusan OD-7 ✔ (D-030), lalu `db:deploy` migrasi awal ke staging — workflow `Deploy staging` run #36385730691 sukses (2 migrasi, `db:check` tanpa selisih), diverifikasi via MCP
- [x] Vercel: project `api` (Bun runtime, region `sin1`) dan `web`; ~~preview~~ staging untuk `HRIS/debug/fe-be` (D-036) — `hris-staging-api` & `hris-staging-web` (semula akun `oatse` Hobby; sejak 2026-10-16 team Pro "Arthasia Akselerasi", FND-D1), deploy otomatis `Deploy staging` #36531510460 ✔, health/CORS/cron teruji live 2026-09-29
  - [x] Job `vercel` di `deploy-staging.yml`: Vercel CLI `pull/build/deploy --prebuilt --prod` setelah migrasi + secret `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_API/WEB` (tambahan 2026-09-29: repo private milik organisasi tidak bisa dihubungkan ke Vercel Hobby, D-036)
  - [x] Api dibundel sendiri untuk Vercel: `bun build src/index.ts --external hono` → `dist/index.js` + `outputDirectory: dist` (tambahan 2026-09-29: kompilasi per file oleh `@vercel/node` tidak cocok dengan monorepo paket sumber TS — (1) memilih `src/app.ts` tanpa default export sebagai entry, (2) tidak membaca `extends` tsconfig sehingga strict mati, (3) import `./x.ts` & `exports` `@hris/shared` tetap `.ts` setelah dikompilasi → `ResolveMessage` di deploy #36529746512, (4) tambalan `exports` `.js` membuat `packages/shared` tidak ikut (`BuildMessage`, deploy #36530682448). Tambalan PR #11/#12 dikembalikan; bundel diuji dari **clone bersih** + simulasi function terisolasi: health 200 ke DB staging, 401, 404, OpenAPI 200)
  - [x] Proteksi Vercel Authentication hanya untuk preview (tambahan 2026-09-29: default project baru melindungi URL `*.vercel.app` production sehingga web tidak bisa memanggil api)
  - [x] Isi data staging: seed dummy (5 departemen, 12 jabatan, 5 status, 5 grade, 2 lokasi, 21 karyawan) + akun uji HR/MGR/EMP ke DB staging, diverifikasi via MCP (tambahan 2026-09-29: D-036 poin 4)
  - [x] Pindah deployment staging ke akun/team Vercel **Pro** "Arthasia Akselerasi" (tambahan 2026-10-15: permintaan pemilik projek) — ✔ 2026-10-16 transfer project (id, env, cron, domain tetap), secret `VERCEL_ORG_ID`/`VERCEL_TOKEN` diganti, `Deploy staging` #38841245033 ✔, smoke ✔ — [pindah-akun-vercel.md](pindah-akun-vercel.md) (FND-D1)
- [x] `Dockerfile` api (build lokal berhasil)
- [x] Verifikasi `bun install && bun run dev` di **Linux**
- [ ] Verifikasi `bun install && bun run dev` di **Windows**
  - [~] Uji Windows parsial (branch `HRIS/mat/windows`, 2026-10-09): `typecheck`/`biome ci`/`boundaries`/`test:shared`/`test:web` ✔; **`bun run test:api` crash segfault Bun 1.4.2 di Windows** (terjadi juga tanpa perubahan apa pun — bug Bun, bukan kode) → perlu dituntaskan. Checkout baru: `bun run db:generate` dulu
- [x] Tukar DB lokal ⇄ Supabase lewat perintah: `bun run db:use local|supabase` + `db:which`, profil `LOCAL_*`/`SUPABASE_*` di `.env` (gitignored = aman-merge), penanda `dbHost` saat start, jaring pengaman destruktif + skill `hris-db-switch` (tambahan 2026-10-09: permintaan pemilik projek; branch `HRIS/mat/windows`, belum masuk antrean rilis)
- [x] README "Mulai cepat" (install, env, db, dev) (tambahan 2026-09-28)
- [x] MCP Supabase di `.mcp.json` (project `iwgzuwcxsxnbjibhbqgh`) terautentikasi + skill resmi `supabase` & `supabase-postgres-best-practices` (tambahan 2026-09-28)
- [x] Skill projek: `hris-workflow`, `hris-db-schema`, `hris-flow-testing`, `hris-e2e-playwright`, `hris-qa-docs` (tambahan 2026-09-28)
  - [x] Arsip QA ke Google Drive: `hris-qa-docs` menambah aturan & templat — hanya fitur LEGIT (P1/P2 LULUS lokal + staging, tanpa bug P1/P2 terbuka), satu folder `<tanggal>-<target>/` (plan, cases fitur saja, run, bugs, screenshots), `.md` apa adanya, `rclone sync` ke remote `hris-qa:` (rclone 1.75.1 via pacman); uji coba `2026-09-30-seragam-admin` 36 file (tambahan 2026-09-30: permintaan pemilik projek)
- [x] Aturan dua jalur develop & rilis (D-043): PLAN §6/§8, PROMPT §1/§8 (+ aturan rekan tim), PROGRESS §2, CODEMAP, skill `hris-workflow` (tambahan 2026-10-01: permintaan pemilik projek setelah audit — isi develop & rilis sempat dikira selisih)
  - [x] Ganti nama branch `HRIS/Oatse/rilis-import` → `HRIS/Oatse/rilis` + sesuaikan worktree ✔ 2026-10-05 (branch lama dibiarkan di GitHub) (setelah presentasi 2026-10-02; butuh izin push)
  - [x] Bawa balik dashboard SA/HR dari rilis ke develop (D-043 poin 4) + satukan migrasi: `20260930090116` lokal dihapus (digantikan `20260930102336` rilis), multi-PT dipindah ke `20261001100000` (+ `import_jobs.company_id`); dashboard kini per cakupan PT (D-040); commit lokal `9faaa8b`, `4441206` (2026-10-01)
- [x] Nama aplikasi tampil **Akselerasi Arthasia** (D-044) di develop & rilis (tambahan 2026-10-01: permintaan pemilik projek)
- [x] Workflow `.github/workflows/deploy-staging.yml` (D-030) + secret repo `STAGING_DIRECT_URL` (session pooler `aws-0-ap-northeast-2`, port 5432) (tambahan 2026-09-28: host direct Supabase hanya IPv6)
- [x] Perbaikan advisor staging: RLS `public._prisma_migrations` (ERROR → INFO disengaja) & index `departments.parent_id` (tambahan 2026-09-28)
- [x] Uji SMTP langsung (Gmail) & undangan Supabase Auth; user uji dibersihkan dari Auth staging (tambahan 2026-09-28)

- [x] **Perbaikan tampilan umum** (tambahan 2026-10-19: temuan pemilik projek poin 2 & 5) — ✔ staging rilis gel. 9
  - [x] Sidebar Administrasi › Master Data jadi bab → sub (Organisasi · Kepegawaian · Arsip & Disiplin, bisa dibuka-tutup seperti Personal Management); sub "Segera" untuk fitur bersaklar mati
  - [x] Header & sidebar tetap, hanya isi (`<main>`) yang di-scroll: tinggi layar dikunci (`h-dvh`), tidak lagi bergantung `position: sticky`; gulir ke atas saat pindah halaman memakai `<main>`
  - [x] QA visual Playwright lokal (Q-01, Q-02 di `docs/qa/runs/2026-10-19-ui-ux-lokal.md`); akar masalah "hanya terjadi di lokal" belum dipastikan (tata letak baru tidak bergantung padanya)
- [x] **Dashboard & Absen tanpa sidebar desktop** (tambahan 2026-11-24: permintaan pengguna, lewat supervisor). Grup nav 1 halaman diberi `sidebar: false` di `NAV_GROUPS` (`apps/web/src/app/navigation.ts`), dan `<aside>` di `app-layout.tsx` tidak dirender. Isi melebar (tetap `max-w-[1400px]`). Drawer HP, top nav, dan grup lain tidak berubah. `/absen` sendiri adalah shell HP (di luar kerangka web), jadi yang hilang adalah sidebar grup Absen di halaman web karyawan yang jatuh ke grup itu (mis. 404). Test +3. Screenshot `QA/2026-11-24-sidebar-dashboard-absen/` disetujui pengguna ("oke nice"). ✔ develop 2026-11-24 (`7e14277`).

- [x] **Guard env test API** (tambahan 2026-11-26: laporan Mat WA 16:14; kutipan pengguna 17:2x WIB "Kita pasang di develop") — `bun test` apps/api tanpa `NODE_ENV=test` (mis. `bun --env-file=../../.env test`) tidak lagi memakai SMTP Gmail/Supabase Admin/Storage/Drive/FCM asli: preload `apps/api/tests/helpers/db-guard-preload.ts` memaksa `NODE_ENV=test` + mengosongkan kredensial (SMTP_*, EMAIL_FROM, service role, `LOCAL_SUPABASE_SERVICE_ROLE_KEY`, Google/FCM JSON); `bunfig.toml` root memakai preload yang sama (`bun test apps/api/...` dari root); `defaultAuthAdmin` gagal-tertutup di `NODE_ENV=test`; test `src/core/__tests__/test-env-guard.test.ts` (subprocess dengan env palsu sementara)

- [x] **DEV-only: pindah app lokal HRIS ⇄ HC Service** (tambahan 2026-12-17: tugas 0c-H, keputusan Mat "HRIS boleh diubah minimal & khusus dev"). Kontrak: app asal membuka app tujuan dengan `?devAs=<email akun uji>` (hanya `@arthasia.test`, tak pernah token); app tujuan konfirmasi lalu membuat sesinya sendiri lewat `/api/v1/dev/test-session` miliknya. Web: tombol **Buka HC** di panel "DB (dev)" (`features/system/components/dev-app-switch.tsx`, tab baru `noopener`, `VITE_HC_DEV_URL` bawaan `http://localhost:5180`, `devAs` hanya bila tab memakai akun uji); `?devAs=` ditangkap `lib/dev-as.ts` dari `lib/supabase.ts` sebelum router mengalihkan, disimpan `hris.dev.pendingDevAs` di sessionStorage, parameter dihapus (`history.replaceState`); kartu "Masuk sebagai <nama>?" (tampil walau panel terlipat; ditolak bila DB/Auth bukan lokal atau bukan akun uji aktif; dilewati bila tab sudah memakai akun itu) memakai sesi akun uji per tab yang sudah ada (`startTestSession`). API: `GET /api/v1/dev/test-accounts` + field opsional `fullName` (nama karyawan tertaut / null; guard development + loopback + DB/Auth lokal tidak berubah). HC API memanggil endpoint itu dari proses lokal (peer loopback) → tanpa CORS baru; `supabase/config.toml` tidak diubah. Build produksi: panel lazy `import.meta.env.DEV`, `captureDevAs` hanya dipanggil di DEV. Test web `tests/dev-app-switch.test.tsx` (17, termasuk regresi review Codex: email non-uji tak dikirim, path `//`, devAs tak valid membatalkan permintaan lama), test api `dev-accounts.test.ts` (+`fullName`).
  - [x] Perbaikan review (tambahan 2026-12-17): (a) route `/api/v1/dev/*` ditolak 403 lewat tunnel/proxy (header penerus atau Host bukan lokal), karena tunnel di laptop dev tampak loopback; web lokal memanggil API langsung tanpa proxy Vite, jadi `bun run dev` tidak terdampak; pemanggil lokal lain jangan meneruskan header penerus; (b) API dev mati/menolak → pesan "Daftar akun uji tidak bisa dibaca", bukan "bukan akun uji aktif"; (c) `VITE_HC_DEV_URL` salah isi → alamat bawaan, variabel ditambahkan ke `.env.example`; (d) `/api/v1/dev/*` menolak 403 bila `Origin` bukan lokal atau `null` (situs lain di browser dev bisa mengirim POST sederhana ke localhost, mis. memindah DB; celah lama); port lokal mana pun dan permintaan tanpa Origin tetap diterima

- [~] **Fondasi produksi, bahan lokal** (tambahan 2026-12-28: KUTIPAN PENGGUNA 11:06 WIB "Atur saja fondasinya …", lewat supervisor). Tanpa tulis ke layanan luar.
  - [x] Daftar nama env dan rahasia produksi
  - [x] Runbook deploy pertama, mundur, backup, dan pemulihan (usulan untuk OD-8)
  - [x] Skrip pemeriksaan `check:production` (baca saja) + penjaga start api `EXPECTED_PROJECT_REF`
  - [x] Pengaman target pada `bootstrap:super-admin` dan `storage:setup`
  - [x] Workflow `deploy-production.yml` (manual, hanya `main`, saklar mati); belum pernah dijalankan di GitHub
  - [ ] Aksi keluar (Supabase, Vercel, GitHub, `main`), satu izin per aksi

## Keputusan

Isi lengkap di [decisions.md](../../decisions.md).

- [D-003](../../decisions.md#d-003) Prisma 7 satu-satunya ORM
- [D-005](../../decisions.md#d-005) Supabase DB + Auth + Storage; modul iam
- [D-015](../../decisions.md#d-015) Stack frontend React + Vite
- [D-016](../../decisions.md#d-016) Vercel web & api; Docker lokal
- [D-017](../../decisions.md#d-017) Monorepo apps/web, apps/api, packages/shared
- [D-019](../../decisions.md#d-019) Alur Git debug/database → debug/fe-be → main
- [D-023](../../decisions.md#d-023) PostgreSQL lokal di Docker
- [D-029](../../decisions.md#d-029) Project Supabase staging
- [D-030](../../decisions.md#d-030) db:deploy otomatis dari GitHub Actions
- [D-036](../../decisions.md#d-036) Staging di Vercel
- [D-043](../../decisions.md#d-043) Dua jalur kerja develop & rilis
- [D-044](../../decisions.md#d-044) Nama aplikasi Akselerasi Arthasia

**Keputusan baru** (prefix `FND-D1`, `FND-D2`, …; tulis lengkap di sini, lalu daftarkan di indeks [PLAN §8](../../PLAN.md#8-keputusan-adr-ringkas) saat digabung ke develop):

| ID | Keputusan | Alasan / sumber |
|---|---|---|
| FND-D1 | **Akun Vercel = team Pro "Arthasia Akselerasi"** (`team_xDA1pGujNeVtv8qdSzzYoTqJ`, owner `oatse2458@arthasia.com`) untuk **produksi** dan staging (mengubah D-036 (1): staging tidak lagi di akun pribadi Hobby `oatse`). Staging = project `hris-staging-api/web` yang ditransfer (id tetap); produksi = project terpisah di team yang sama saat OD-4 (Supabase produksi) siap. Deploy tetap GitHub Actions + Vercel CLI (migrasi sebelum deploy, D-030/D-036). Menjawab OD-4 bagian Vercel. | Pemilik projek 2026-10-15/16 ("untuk produksi", transfer) |
| FND-D2 | **Supabase produksi = project `Arthasia Main Database`** (ref `olhoflvrweegmygbeezg`, Singapura, organisasi `Work` paket Pro). Staging tetap `HRIS Project`. Menjawab OD-4 bagian Supabase dan menegaskan D-029 (ralat). Ini penunjukan tempat, **bukan izin menulis**: setiap aksi ke project itu tetap butuh izin tersendiri ([runbook](runbook-produksi.md)). | Pemilik projek 2026-12-28 ("Supabase produksi kita pakai workspace nya yg Main Database Arthasia") |

## Keputusan terbuka

- [OD-7](../../decisions.md#d-030) Cara db:deploy & env (terjawab D-030)
- [OD-9](../../decisions.md#od-9) Proteksi main butuh GitHub Team
- [OD-12](../../decisions.md#od-12) Repo GitHub ternyata public

OD baru: `FND-OD1`, … (tulis di sini + ringkasan di [PROGRESS](../../PROGRESS.md#keputusan-terbuka)).

## QA

- [plans/2026-09-29-staging.md](../../qa/plans/2026-09-29-staging.md)
- [runs/2026-09-29-staging.md](../../qa/runs/2026-09-29-staging.md)
- [runs/2026-10-08-staging-gel2.md](../../qa/runs/2026-10-08-staging-gel2.md)
- [cases/staging.md](../../qa/cases/staging.md)
- [bugs/BUG-001-hydratefallback-warning.md](../../qa/bugs/BUG-001-hydratefallback-warning.md)

Aturan & templat QA: skill `hris-qa-docs` ([docs/qa/README.md](../../qa/README.md)).
