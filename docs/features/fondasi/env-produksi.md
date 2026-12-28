# Env dan rahasia produksi (nama saja)

> Repo ini **publik** (OD-12): jangan pernah menulis nilai di sini. Diturunkan dari `apps/api/src/env.ts`, `apps/api/src/modules/employee/identity-check.ts`, `apps/web/src/lib/env.ts`, dan workflow deploy (2026-12-28). Arti tiap env: [CODEMAP §8](../../CODEMAP.md). Dipakai bersama [runbook-produksi.md](runbook-produksi.md).

**Baru** = wajib dibuat baru, tidak boleh sama dengan staging/demo. **Secret** = simpan sebagai *Secret* (nama lama: Sensitive) di Vercel; nilainya tidak bisa dibaca ulang, jadi `check:production` melaporkannya "ada, nilai tidak terbaca". Yang lain **jangan** Secret, karena nilainya diperiksa sebelum deploy.

## Vercel project api (produksi)

| Nama | Wajib | Baru? | Cara membuat |
|---|---|---|---|
| `DATABASE_URL` (Secret) | ya | **baru** | Supabase produksi › Connect › *Transaction pooler*, port 6543, **tanpa parameter** (`?…`), setelah password DB diganti |
| `EXPECTED_PROJECT_REF` | ya | **baru** | `olhoflvrweegmygbeezg`. Api menolak start bila `DATABASE_URL` atau `SUPABASE_URL` milik project lain, dan menyambung hanya lewat TLS terverifikasi |
| `SUPABASE_URL` | ya | **baru** | URL project produksi |
| `SUPABASE_SERVICE_ROLE_KEY` (Secret) | ya | **baru** | Supabase produksi › Project Settings › API Keys, buat kunci secret baru |
| `CRON_SECRET` (Secret) | ya | **baru** | `openssl rand -hex 32` |
| `CORS_ORIGINS` | ya | **baru** | Origin web produksi (https), tanpa garis miring di akhir |
| `APP_URL` | ya | **baru** | URL web produksi; origin-nya harus ada di `CORS_ORIGINS` |
| `SMTP_HOST`, `SMTP_PORT` | ya | boleh sama | SMTP Google Workspace (D-025) |
| `SMTP_USER`, `EMAIL_FROM` | ya | **baru** | Akun pengirim produksi, menunggu **OD-5** |
| `SMTP_PASS` (Secret) | ya | **baru** | App Password akun pengirim itu |
| `LOGIN_EMAIL_DOMAIN` | ya | **baru** | Domain `.invalid` khusus produksi, tanpa awalan `stg.`/`dev-` (D-048) |
| `ONBOARDING_IDENTITY_LOCK` | opsional | keputusan pengguna | Kosong = kunci menyala. **Jangan diubah tanpa kata pengguna** |
| `ONBOARDING_INVITES_PER_HOUR` | opsional | boleh sama | Kosong = 25 |
| `LEAVE_DAILY_GRANT_ENABLED` | opsional | — | Biarkan kosong (mati) sampai saldo cuti awal diimpor (TM-D102) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` (Secret) | opsional | **baru** | Kunci service account Google baru, folder dibagikan sebagai Viewer. Kosong = lampiran Drive di Import tidak diproses |
| `FCM_SERVICE_ACCOUNT_JSON` (Secret) | opsional | **baru** | Kunci service account Firebase baru. Kosong = tanpa push |
| `MOBILE_MIN_VERSION`, `MOBILE_APK_URL` | opsional | boleh sama | Hanya bila app mobile diarahkan ke produksi |
| `LOG_LEVEL` | opsional | boleh sama | Jangan dibuat = `info`. Ada tetapi kosong membuat api gagal start |

**Tidak boleh ada:** `STORAGE_PATH_PREFIX` berisi, `HRIS_ALLOW_REMOTE_DB`, dan semua `LOCAL_*`. `NODE_ENV` tidak perlu diisi (bawaan `production`). `DIRECT_URL` tidak dipakai API; cukup di GitHub.

## Vercel project web (produksi)

Semua `VITE_*` ikut ke browser, jadi **bukan rahasia** dan **jangan** Secret: build di runner membutuhkan nilainya.

| Nama | Wajib | Baru? | Cara membuat |
|---|---|---|---|
| `VITE_API_BASE_URL` | ya | **baru** | URL api produksi + `/api/v1` |
| `VITE_SUPABASE_URL` | ya | **baru** | Sama dengan `SUPABASE_URL` |
| `VITE_SUPABASE_ANON_KEY` | ya | **baru** | *Publishable key* (`sb_publishable_…`) project produksi. Kunci secret di sini akan terbit ke publik |
| `VITE_LOGIN_EMAIL_DOMAIN` | ya | **baru** | Sama persis dengan `LOGIN_EMAIL_DOMAIN` |

`VITE_HC_DEV_URL` hanya untuk develop; jangan diisi.

## GitHub (environment `production`)

Environment dibuat dan dibatasi **sebelum** secret diisi (runbook §0). Jangan pernah menyimpan `PROD_*` sebagai *repository secret*: branch mana pun bisa membacanya.

| Nama | Jenis | Wajib | Baru? | Cara membuat |
|---|---|---|---|---|
| `PROD_DIRECT_URL` | secret | ya | **baru** | Supabase produksi › Connect › *Session pooler*, port **5432**, tanpa parameter (runner tanpa IPv6) |
| `PROD_VERCEL_TOKEN` | secret | ya | **baru** | Token Vercel baru, cakupan hanya team produksi, dengan masa berlaku |
| `PROD_VERCEL_ORG_ID` | secret | ya | boleh sama | ID team Vercel |
| `PROD_VERCEL_PROJECT_ID_API`, `PROD_VERCEL_PROJECT_ID_WEB` | secret | ya | **baru** | ID dua project produksi; workflow menolak bila sama dengan project staging |
| `PRODUCTION_DEPLOY_ENABLED` | **variabel repo** | ya | **baru** | `true` hanya selama jendela deploy; tidak ada/selain `true` = mati |

Secret staging (`VERCEL_PROJECT_ID_API`, `VERCEL_PROJECT_ID_WEB`) hanya dibaca sebagai pembanding.

## Supabase produksi (dashboard, bukan env)

*Enforce SSL on incoming connections* menyala (Database Settings › SSL Configuration) · SMTP Auth dengan akun pengirim yang sama · pendaftaran mandiri mati · Redirect URL = domain web produksi · OTP paling lama 1 jam · *leaked password protection* menyala · *Exposed schemas* hanya `public` dan `graphql_public` · kunci S3 khusus cadangan Storage (runbook §5).
