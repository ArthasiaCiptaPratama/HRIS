# IAM — akun, role, grant, audit, notifikasi

> **Kode prefix:** `IAM` · **Fase:** 2 · **PIC:** Oatse · **Branch:** `HRIS/Oatse/Linux-Windows` (develop) · **Saklar `FEATURES`:** –
> **Status:** Review — fitur selesai & teruji di staging; role HR Kepegawaian IAM-D1 ✔ develop 2026-10-26, ✔ staging gel. 14 (2026-10-26); grant & cabut banyak sekaligus IAM-D2 ✔ staging gel. 40 + Tanpa akses karyawan HO IAM-D3 ✔ staging gel. 41 (2026-11-27); perbaikan dialog Atur PT ✔ staging gel. 42 (2026-11-30); email notifikasi di latar ✔ develop 2026-11-30, sedang dirilis gel. 43; sisa: captcha Turnstile ditunda, OD-5

Login Supabase Auth, role tetap satu akun satu role (D-028), grant berbatas waktu, Super Admin Utama, cakupan PT per akun (D-040), audit log, notifikasi in-app + email SMTP.

Dokumen fitur ini: **README** (status, checklist, keputusan) · [log.md](log.md). Induk: [PROGRESS](../../PROGRESS.md).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

### Fase 2 — IAM
- [x] Skema `iam`, `audit`, `notification` + migrasi — `20260928065300_add_iam_and_audit` + `20260928085157_add_notification` (notifications dengan `dedupe_key`, email_outbox)
- [x] `core/auth`: verifikasi JWT Supabase (JWKS) + verifier pengganti untuk test — `src/core/auth/` (ES256, cek iss/aud/role/sub) + `tests/helpers/auth.ts` (`testVerifier`, `createAuthFixture().loginAs`); 12 unit test. Token asli staging ✔ (uji E2E 2026-09-28: login `admin.arthasia@gmail.com` → `/me` 200, token dirusak 401)
- [x] `core/access`: muat role, grant (cek kedaluwarsa), tim; `requireRole`/`requireGrant` — role & grant aktif dimuat per request, `requireRole`/`requirePermission`, `isSelf`/`isInTeam` (tim = `manager_id` target, tanpa query); 20 test TDD
- [x] Test matriks akses (TDD) untuk aksi IAM — `iam.policy.test.ts` 60 baris (akun, undang, role, nonaktif, Utama, grant, audit); mutasi aturan HR terbukti tertangkap
- [x] `GET /me` — modul `iam` (routes/policy/service/repository/schema/index), 8 integration test (401 ×4, 200, last_login_at, pencabutan grant langsung berlaku, OpenAPI)
- [x] Kelola role HR_ADMIN/MANAGER; aturan Super Admin Utama (4 hak eksklusif, tidak boleh 0 SUPER_ADMIN) — `PATCH /accounts/:id/role`, serah-terima Utama (D-033), cek SUPER_ADMIN aktif ≥ 1, grant tak berlaku dicabut otomatis (D-034)
  - [x] Kelola akun: `GET /accounts`, `GET /accounts/:id`, `POST /accounts/invite`, `POST /accounts/:id/deactivate|reactivate` (ban Supabase satu transaksi) (tambahan 2026-09-28: baris matriks "Undang akun karyawan, nonaktifkan akun")
- [x] Grant: beri, cabut, kedaluwarsa, audit — `GET|POST /grants`, `POST /grants/:id/revoke`, kedaluwarsa dicek per request, audit, notifikasi diberikan/dicabut/akan kedaluwarsa (cron `grant-expiry`)
  - [x] **Grant & cabut banyak sekaligus (IAM-D2)** (tambahan 2026-11-26: permintaan pengguna, desain "Setuju dialog ini") — `POST /grants/batch` (akun × izin, `dryRun` pratinjau, hasil per kombinasi), `POST /grants/revoke-batch`, filter daftar `accountIds`/`permissions`; web: dialog 2 kolom + pratinjau + hasil per baris, centang + "Cabut terpilih"; test `grants-batch.test.ts` (API) + `grants-batch.test.tsx` (web) — ✔ develop 2026-11-27
    - [x] (tambahan 2026-11-30) Simpan grant tidak menunggu SMTP: email notifikasi dikirim di latar lewat `email_outbox` (backlog 27 Nov) — test `grants-email-background.test.ts`, `notification.test.ts`, `background.test.ts` ✔ develop 2026-11-30
- [x] **Tanpa akses karyawan Head Office (IAM-D3)** (tambahan 2026-11-27: permintaan pengguna) — penanda HO di master lokasi kerja + opsi akun HR (Atur PT); karyawan HO tersembunyi & tidak bisa diubah di semua jalur (404), tulis ke lokasi HO 422, tutup periode 403, notifikasi HR dikecualikan; test `head-office-restriction.test.ts` — ✔ develop 2026-11-27 (belum staging)
- [x] Audit log (core) + halaman audit untuk SUPER_ADMIN — tabel + `writeAudit()` + `GET /audit-logs` (SA, filter) ✔; halaman web `features/iam/pages/audit-logs-page.tsx` ✔ (dikonfirmasi audit 2026-09-30)
- [x] Notifikasi in-app + pengiriman email via SMTP (migrasi `notification` di staging ✔ 2026-09-29; audit 2026-09-30: kode, staging & uji SMTP selesai — akun pengirim produksi dilacak di item OD-5 di bawah) (lokal: dicatat ke log; staging/produksi: Google Workspace) + `email_outbox` — modul `notification` (notify, outbox + retry, endpoint), pemicu IAM, cron `grant-expiry` & `email-retry` (`CRON_SECRET`), 8 integration test dengan pengirim palsu ✔; pengirim SMTP (nodemailer) **teruji ke Gmail sungguhan** 2026-09-29 09:02 WIB (login STARTTLS ✔, 1 email `createSmtpSender` → `oatse2458@gmail.com` diterima `smtp.gmail.com`; App Password diisi pemilik projek di `.env` lokal)
  - [x] Test tidak pernah mengirim email sungguhan: `selectEmailSender()` di `app.ts` → `NODE_ENV=test` selalu pengirim log walau `SMTP_*` terisi (tambahan 2026-09-30: dari Backlog, `grants-audit.test.ts` timeout bila SMTP terisi) — 2 test APP, suite api 271 hijau dengan SMTP terisi
- [~] Keputusan OD-5 (akun pengirim Workspace + App Password) sebelum uji undangan — staging bisa uji undangan dengan akun D-032; akun final menunggu OD-5
- [x] Script `bootstrap-super-admin` dan `recover-primary-admin` — `bootstrap-super-admin` ✔ (jalan nyata 2026-09-28: Utama `admin.arthasia@gmail.com` di DB lokal **dan DB staging**, satu user Auth staging, idempoten teruji); `recover-primary-admin` ✔ (script + service teruji di DB kosong, dry-run ✔)
- [x] Helper test `tests/helpers/auth.ts` (`testVerifier`, `createAuthFixture().loginAs`) (tambahan 2026-09-28)
- [x] Uji login end-to-end: token asli Auth staging → `GET /me` lokal 200, token dirusak 401, logout mencabut sesi (tambahan 2026-09-28)
- [x] Web: halaman login, sesi, route guard per role, menu per role, manajemen akun & grant — login/lupa/callback/atur password, guard & menu per role, halaman Akun (undang, ubah role, nonaktif, serah-terima Utama), Grant, Audit log, Notifikasi, Profil; 17 test Vitest; build ✔; dicoba di browser oleh pemilik projek (2026-09-28) dan diuji Playwright login sungguhan 4 role di staging (UI 31/31, `docs/qa/runs/2026-09-29-staging.md`) (koreksi audit 2026-09-30)
  - [x] Seragamkan halaman Akun, Grant izin, Audit log, Profil, Notifikasi dengan gaya Personal Management: `PageHeader` (h1 + breadcrumb; Profil kini punya h1), `DataTable` + `TablePagination` (pilihan baris), `EmptyState`, `ListPanel`/`SearchField` bersama; logika/API/akses tidak berubah (tambahan 2026-09-30: permintaan pemilik projek) — web 72 test (+8 `admin-pages.test.tsx`), Playwright login sungguhan 31/31 (`docs/qa/runs/2026-09-30-seragam-admin.md`)
  - [x] **Tabel Administrasi: filter per kolom + aksi "Kelola" (IAM-D5)** (tambahan 2026-12-14: permintaan pengguna) — komponen bersama `components/table-filters.tsx` (ikon corong di header + tombol Filter + chip, nilai di URL) dan `components/row-actions-menu.tsx`; dipakai di Grant izin, Akun, Audit log, Penerimaan Karyawan Baru, Pengajuan Perubahan Data. Grant izin jadi **satu baris per akun** (`GET /grants/accounts`, email dari server — akun nonaktif/ganti role tidak lagi tampil sebagai potongan id) + dialog Kelola + konfirmasi cabut beralasan. Akun: kolom **Nama karyawan** (paling kiri; `employeeName` di `GET /accounts`, cari email atau nama). Tampilan HP 390px tanpa geser horizontal.
  - [x] Akun uji per role untuk verifikasi tampilan (DB lokal + Auth staging): `hr.arthasia@gmail.com` (HR_ADMIN ↔ Siti Rahmawati), `mgr.arthasia@gmail.com` (MANAGER ↔ Andi Wijaya), `emp.arthasia@gmail.com` (EMPLOYEE ↔ Rizky Ramadhan); password dipegang pemilik projek (tidak dicatat di repo) (tambahan 2026-09-28)
- [x] **Role HR Kepegawaian (IAM-D1)** (tambahan 2026-10-23: permintaan pemilik projek): enum `Role.HR_PERSONNEL` (migrasi `role_hr_personnel`), cakupan PT dari `account_companies`, employee policy lihat data kerja saja (detail tanpa kontak darurat/pendidikan/pelatihan/riwayat kerja/dokumen), Arsip & modul lain tertutup; web: menu Personal Management (aktif/tidak aktif/struktur), tab Kepegawaian + Riwayat, Atur PT, label role; test sweep seluruh endpoint OpenAPI (`tests/integration/iam/hr-personnel.test.ts`) — ✔ develop 2026-10-26 (merge `d3c1ebc`); belum staging (akun QA `hr.arthasia@gmail.com` diganti role setelah migrasi dirilis)
  - [ ] Captcha **Turnstile (Cloudflare)** di halaman login: widget + `captchaToken` pada login/reset, lalu aktifkan *Attack Protection → Captcha* di Supabase dengan *secret key* dari Cloudflare (tambahan 2026-09-28: sempat hendak diaktifkan di dashboard staging dengan secret buatan sendiri; ditunda karena akan memblokir semua login)
  - [ ] Ganti password Super Admin lewat halaman **Profil → Ganti password** (sudah tersedia) (tambahan 2026-09-28: password tertulis di percakapan) — dilakukan pemilik projek

## Keputusan

Isi lengkap di [decisions.md](../../decisions.md).

- [D-006](../../decisions.md#d-006) Akun dari undangan, tanpa self sign-up
- [D-007](../../decisions.md#d-007) Role tetap SA/HR/MGR/EMP (sebagian diganti D-028)
- [D-008](../../decisions.md#d-008) Role & grant dicek dari DB tiap request
- [D-009](../../decisions.md#d-009) Tim MANAGER = bawahan langsung
- [D-021](../../decisions.md#d-021) Notifikasi in-app + email tanpa data sensitif
- [D-024](../../decisions.md#d-024) Email lewat Resend (diganti D-025)
- [D-025](../../decisions.md#d-025) Email lewat SMTP Google Workspace
- [D-028](../../decisions.md#d-028) Satu akun satu role
- [D-031](../../decisions.md#d-031) Pengirim email sementara (diganti D-032)
- [D-032](../../decisions.md#d-032) Pengirim email staging admin.arthasia
- [D-033](../../decisions.md#d-033) Konfirmasi password serah-terima Utama
- [D-034](../../decisions.md#d-034) Aturan kelola akun
- [D-040](../../decisions.md#d-040) Akses per perusahaan (account_companies)

**Keputusan baru** (prefix `IAM-D1`, `IAM-D2`, …; tulis lengkap di sini, lalu daftarkan di indeks [PLAN §8](../../PLAN.md#8-keputusan-adr-ringkas) saat digabung ke develop):

| ID | Keputusan | Alasan / sumber |
|---|---|---|
| IAM-D1 | **Role kelima `HR_PERSONNEL` ("HR Kepegawaian")**, mengubah PLAN §4.1 (role tetap 4). Role ini hanya **melihat data kerja (kepegawaian)** karyawan di PT yang ditugaskan (`account_companies`, sama dengan HR_ADMIN; ikut dipertahankan saat ganti role HR_ADMIN ⇄ HR_PERSONNEL). Yang terlihat: Data Karyawan Aktif & Tidak Aktif, detail tab **Kepegawaian** + **Riwayat**, struktur organisasi. **Tanpa** data pribadi, rekening, dokumen, kontak darurat, pendidikan, pelatihan, riwayat kerja; izin sensitif **tidak bisa di-grant** ke role ini. **Tanpa aksi**: tambah, ubah, import, ubah status, pengaktifan, print. Modul lain **tertutup secara bawaan**: aset (termasuk lihat), Time Management, cuti, approval, SP, laporan, dashboard agregat/analitik, Administrasi, payroll. Layanan diri akun yang tertaut karyawan tetap ada (absen & cuti pribadi, aset & SP milik sendiri). | Pemilik projek 2026-10-23 ("lihat data pribadi hanya kepegawaian … asset hingga laporan tidak bisa"; "tidak boleh, cuman boleh data kepegawaian dia doang"; lihat saja). |
| IAM-D2 | **Grant & cabut banyak sekaligus.** SA memberi grant ke banyak akun × banyak izin dalam satu aksi (`POST /grants/batch`, maks. 50 akun × semua izin) dan mencabut banyak grant terpilih (`POST /grants/revoke-batch`, maks. 100). Validasi global (SA, masa berlaku di masa depan, semua akun/grant dikenal) gagal → 4xx tanpa menulis apa pun; tiap kombinasi dinilai sendiri: akun nonaktif / izin tidak sesuai role (aturan `canGrantTo` yang sama dengan grant tunggal) / sudah aktif → **dilewati, bukan error**; yang sah ditulis dalam **satu transaksi**, audit **per grant** dengan `batchId`, notifikasi **digabung per penerima** setelah commit. `dryRun: true` = pratinjau dengan aturan yang sama tanpa menulis. Cabut batch: grant yang sudah tidak aktif dilewati; alasan satu untuk semua. Endpoint tunggal tetap ada. | Pengguna 2026-11-26 17:4x WIB via supervisor: desain grant multi-select "Setuju dialog ini (Recommended)"; "Cabut terpilih" "Ikutkan sekarang (Recommended)". Mockup `QA/2026-11-26-ux-kontrak/grant-multi-mockup.png`. |
| IAM-D3 | **"Tanpa akses karyawan Head Office" per akun HR.** (1) Master **Lokasi kerja** punya penanda **Head Office** (`work_locations.is_head_office`, diatur SA; migrasi menandai "Kantor Head Office"). Karyawan HO = karyawan yang lokasi kerjanya **saat ini** berpenanda HO; lokasi kosong / lokasi lain = bukan HO. **Zona unit (ORG-D5) tidak dipakai** (tidak konsisten dengan lokasi). (2) Opsi akun `accounts.restrict_head_office` (dialog "Atur PT", SA) hanya untuk HR_ADMIN & HR_PERSONNEL; dimatikan otomatis bila role berganti. (3) Akun dibatasi **tidak bisa melihat maupun mengubah** karyawan HO di semua jalur — daftar/detail/ubah/ubah status/kontrak/dokumen/rekening/pribadi/import/export, absensi (lihat, koreksi, input manual, approval, export), cuti, lembur, laporan, dashboard, aset, SP, akun tertaut, pencarian/picker, dan penerima notifikasi/pengingat; akses per id → 404 seperti karyawan di luar PT (gagal-tertutup). Tidak bisa memindah/membuat karyawan ke lokasi HO (422). (4) Penerapan: `Actor.hiddenEmployeeIds` dimuat per request di iam `loadActor` (request & cron) → `isInCompanyScope(actor, { companyId, employeeId })` + penyaring `hiddenFilter` di query; pindah lokasi langsung berlaku. (5) Absensi/lembur/cuti historis mengikuti lokasi **saat ini**: karyawan HO yang pindah ke Site → riwayat HO-nya ikut terlihat; sebaliknya riwayat Site karyawan yang pindah ke HO ikut tersembunyi. (6) **Tutup periode absensi / tandai input payroll siap ditolak** untuk akun dibatasi (aksi itu mengubah status karyawan HO yang tidak terlihat); master pola/template roster per PT tetap boleh, penerapan ke karyawan/crew HO ditolak dan grid tanpa karyawan HO. (7) Master lokasi kerja tetap terlihat (nama lokasi), tetapi lokasi HO tidak muncul di pilihan lokasi akun dibatasi. Audit log tetap mencatat aksi akun dibatasi. | Pengguna 27 Nov ±10:2x WIB via supervisor-af: "Untuk admin site ini tidak bisa melihat data data karyawan HO begitu juga absensi"; "batasi buat HO sisanya dia bisa melihat semua karyawn baik yg lokasinya sudah diisi maupun belum"; "begitu juga dengan edit/ubah". Keputusan kecil A–D: persetujuan supervisor atas nama pengguna 27 Nov. |
| IAM-D4 | **Keluar hanya di perangkat ini.** Tombol Keluar / "Masuk dengan akun lain" (web) memanggil `supabase.auth.signOut({ scope: "local" })`: sesi di browser lain/HP tidak ikut dicabut (bawaan Supabase `global` mencabut semua). 401 dari API (akun dinonaktifkan/sesi tidak sah) juga keluar `local`; tiap perangkat keluar sendiri saat menerima 401. Ganti sandi (`updateUser`) tidak berubah. Sekaligus: tujuan `?next` setelah login yang tidak berhak untuk akun yang baru masuk → Beranda + toast, bukan "Akses ditolak". App Flutter sudah `local` (bawaan `gotrue` Dart). | KUTIPAN PENGGUNA 2026-12-01 10:5x WIB via supervisor-e6: "Hanya perangkat ini (Recommended)". |
| IAM-D5 | **Pola tabel Administrasi.** (1) Filter per kolom lewat ikon corong di header (popover) + satu tombol "Filter" di kanan kotak cari (semua filter, juga di HP) + chip filter aktif; nilai filter disimpan di URL (bisa dibagikan/dimuat ulang); filter rentang tanggal untuk tabel lain ditunda. (2) Kolom aksi = satu tombol "Kelola ▾" berisi aksi yang berlaku; aksi merusak dipisah garis & merah, konfirmasi tetap. (3) Grant izin ditampilkan per akun (jumlah izin + nama kelompok singkat, berlaku sampai terdekat, status), dikelola lewat dialog per akun. (4) Akun: kolom Nama karyawan paling kiri; pencarian mencocokkan email atau nama. Tabel lain belum dimigrasi (tanya dulu). | KUTIPAN PENGGUNA 2026-12-14 14:3x WIB via supervisor UI/UX Administrasi: "setuju. Silahkan anda buka juga lokalnya juga" (ikon corong + popover, kolom Izin = jumlah + kelompok, filter di URL, rentang tanggal ditunda); ±15:0x–15:1x: kolom Nama karyawan, "satu kolom Aksi isinya … Kelola", Penerimaan "rapihkan seperti ide saya sebelumnya", Nama karyawan "letakkan di bagian kiri". |

## Keputusan terbuka

- [OD-5](../../decisions.md#od-5) Akun pengirim email produksi
- [OD-10](../../decisions.md#d-028) Bentuk role akun (terjawab D-028)

OD baru: `IAM-OD1`, … (tulis di sini + ringkasan di [PROGRESS](../../PROGRESS.md#keputusan-terbuka)).

## Kode

Detail modul: [iam](../../codemap/iam.md) · [audit](../../codemap/audit.md) · [notification](../../codemap/notification.md).

## QA

- [plans/2026-09-30-seragam-admin.md](../../qa/plans/2026-09-30-seragam-admin.md)
- [runs/2026-09-30-seragam-admin.md](../../qa/runs/2026-09-30-seragam-admin.md)
- [cases/administrasi.md](../../qa/cases/administrasi.md)

Aturan & templat QA: skill `hris-qa-docs` ([docs/qa/README.md](../../qa/README.md)).
