# Aplikasi mobile (Flutter)

> **Kode prefix:** `MOB` · **Fase:** – (di luar PLAN §7; backlog "Aplikasi mobile") · **PIC:** Oatse · **Branch BE:** `HRIS/mobile-app` (folder `/mnt/winD/WORK/Magang/HRIS-mobile`, DB `hris_mobile`, MOB-D16; tahap 1 terlanjur di develop) · **Repo app:** `/mnt/winD/WORK/Magang/Arthasia-Mobile` → `ArthasiaCiptaPratama/Arthasia-Mobile` (private, belum dibuat; MOB-D8) · **Saklar `FEATURES`:** –
> **Status:** Berjalan — (per 2026-12-14) staging gel. 54 = develop `019e5074`; kontrak OpenAPI staging 417 operasi (aditif dibanding snapshot app 369); app **M6 Rilis v1 berjalan, tertahan sejak 18 Nov** (APK 1.0.0+1 staging dipakai 2 orang; absen nyata 16 Des lewat PWA); dampak gel. 44–54 ke app lihat §Titik lanjut — status app: `Arthasia-Mobile/docs/PROGRESS.md`

Aplikasi Flutter untuk **karyawan** (layanan mandiri: absen, roster, cuti/izin, koreksi, approval atasan, notifikasi, profil & pengajuan data, aset, SP, dokumen) di **repo & folder terpisah**, memakai API HRIS yang sama (`/api/v1`). **Dokumen ini hanya sisi BE** (kesiapan BE, checklist celah BE, status). **Keputusan `MOB-D*`, roadmap app (M0–M6), dan dokumen app ada di repo app** — `Arthasia-Mobile/docs/decisions.md` adalah sumber kebenaran keputusan (MOB-D13); tabel di bawah hanya indeks.

Dokumen fitur ini: **README** (status BE, checklist, indeks keputusan) · [log.md](log.md). Induk: [PROGRESS](../../PROGRESS.md). Terkait: [PLAN §1/§2](../../PLAN.md) (native = backlog, API sama), [D-017](../../decisions.md) (zod-openapi = kontrak API untuk mobile), [D-067](../../decisions.md) (absen lewat PWA; Flutter berarti meninjau ulang), [time-management](../time-management/README.md).

## Analisis kesiapan BE (2026-10-21, read-only)

**Kesimpulan: siap dengan celah.** BE bisa melayani app native hari ini; celah terbesar = kontrak OpenAPI Time Management & Leave belum bertipe (codegen Dart tidak berguna untuk layar utama), lalu fitur khas native (push, cek versi, integritas perangkat).

**Sudah siap**
- Auth: `Authorization: Bearer <JWT Supabase>` saja (`core/auth/middleware.ts`, verifikasi JWKS); tanpa cookie/CSRF; CORS hanya allowlist origin (klien native tanpa `Origin` tidak terdampak). Login di klien: NIP → email login `resolveLoginEmail` (`packages/shared/src/login.ts`, env `LOGIN_EMAIL_DOMAIN`) → Supabase Auth (Flutter: `supabase_flutter`, refresh token oleh SDK).
- Kontrak: semua rute di `/api/v1` lewat zod-openapi; spec `GET /api/v1/openapi.json` (OpenAPI 3.1), UI `GET /api/v1/docs`. Envelope `{data}` / `{data, meta}`; galat `{error:{code,message,details?,requestId}}`, pesan bahasa Indonesia.
- Endpoint karyawan lengkap (PWA `/absen/*` memakai endpoint yang sama, tidak ada yang khusus PWA):
  - Absen: `GET /attendance/me/today`, `POST /attendance/precheck`, `POST /attendance/selfie-upload` (signed upload URL Supabase Storage, ≤ 1 MB jpeg/webp), `POST /attendance/punch`, `POST /attendance/punches/{id}/cancel`, `GET /attendance/me/history`. Jam = jam server; geofence & label dihitung server.
  - Koreksi/Alpha: `/attendance/record/me`, `/attendance/statements*`, `/attendance/corrections*`.
  - Roster: `GET /roster`, `/roster-changes*` (tukar shift), `GET /holidays`.
  - Cuti: `GET /leave-types`, `GET /leave/me`, `POST /leave/preview`, `POST /leave/attachment-upload`, `/leave-requests*`.
  - Approval atasan: `GET /time/queue`, inbox per modul (`scope=inbox`), `POST /approvals/{id}/decision`, `POST /approvals/decisions`.
  - Notifikasi: `GET /notifications`, `POST /notifications/{id}/read`, `POST /notifications/read-all`.
  - Profil & pengajuan: `GET /me`, `GET /self/employee-data`, `/data-changes*`, `POST /self/documents/upload-url`.
  - Aset: `GET /self/assets` + konfirmasi; SP: `GET /self/warning-letters` + konfirmasi + PDF; dokumen: `GET /employees/{id}/documents/{documentId}/url`.
- Saklar `FEATURES` hanya di web; API tidak dibatasi saklar (TM selalu terdaftar, dijaga role/policy).

**Celah (urut prioritas; diputuskan di MOB-D7: wajib v1 = P0 OpenAPI, P1 push/anti-kecurangan/versi, idempotency punch)**
1. **P0** — Rute Time Management & Leave memakai body `z.record(string, unknown)` + respons `dataEnvelope(z.unknown())` (±35 rute: `attendance-day`, `period`, `roster`, `location-setting`, `time-notify`, `leave.routes.ts`); skema Zod aslinya sudah ada di `packages/shared/src/time-management.ts` → sambungkan ke OpenAPI.
2. **P0** — Set password (undangan) & reset hanya lewat web `${APP_URL}/auth/callback`; tidak ada deep link ke app. Pilih: tetap di browser, atau `redirectTo` / deep link per klien.
3. **P1** — Push notification: tabel token perangkat + endpoint daftar/hapus, kirim FCM dari layanan notifikasi & cron pengingat; tautan notifikasi masih path web (`/absen/cuti`, …) → perlu target terstruktur.
4. **P1** — Anti-kecurangan absen: flag mock location, ID/ikatan perangkat, versi app di punch (D-067 menerima risiko fake GPS untuk PWA, "bisa diperketat di app native").
5. **P1** — Cek versi / paksa update (`X-App-Version` + galat khusus, atau endpoint versi minimum).
6. **P2** — Rate limit (punch, precheck, upload URL, keputusan) & idempotency punch (retry OUT setelah respons hilang bisa galat).
7. **P2** — Paginasi daftar TM tidak seragam (`/leave-requests`, `/attendance/days`, `/attendance/corrections`, `/roster-changes` tanpa `meta`).
8. **P3** — Saklar/kill switch modul di sisi server bila rilis mobile perlu dipisah dari web.

**Lingkungan build (Windows, dicek 2026-10-21):** Flutter 3.38.9 (scoop, `C:\Users\ASUS\scoop\apps\flutter`) ✔ · Android Studio 2025.3.3 (`D:\Program Files\Android\Android Studio`, JDK `jbr`) ✔ · **Android SDK ✘** (tercatat `C:\Users\ASUS\AppData\Local\Android\Sdk` tetapi folder tidak ada) → pasang lewat SDK Manager (Platform 35/36, Build-Tools, Platform-Tools, Command-line Tools) lalu `flutter doctor --android-licenses`. Linux: tidak ada flutter/adb. C: ter-mount read-only di Linux.

## Titik lanjut (2026-12-14) — baca ini dulu saat disuruh "lanjut"

- **Staging:** gel. 54 (2026-12-11) = develop `019e5074` (rinci `HRIS-rilis/docs/RELEASE.md` §4). Spec staging **417 operasi** vs snapshot app **369**: dari 48 operasi yang dipakai app tidak ada yang hilang, semua perubahan aditif, enum Dart punya `$unknown` (belum diuji di HP). App perlu snapshot spec baru → rinci di Hasil serah-terima `.handoff/2026-12-14-0945-supervisor-ke-Arthasia-Mobile-audit-docs.md`.
- **App:** M6 Rilis v1 berjalan, tertahan sejak 18 Nov (APK 1.0.0+1 flavor staging, 2 pengguna); absen nyata mulai 16 Des lewat PWA `/absen`.
- **Dampak tinggi ke app (belum ditangani di app):**
  1. Foto lokasi cuti: setelan TM `leaveLocationPhotoRequired` **menyala di staging** sejak gel. 52 K4 (2026-12-10 14:32, KUTIPAN PENGGUNA "Nyalakan sekarang"; bawaan kode mati, TM-D90). Pengajuan/laporan cuti tanpa foto lokasi dari app → 422 `LOCATION_PHOTO_REQUIRED`.
  2. EMP-D11 kunci verifikasi identitas: env staging `ONBOARDING_IDENTITY_LOCK=off` sejak gel. 52; bila dinyalakan lagi setelah 16 Des (K6, kata pengguna), karyawan existing yang belum verifikasi kena **403** di semua endpoint termasuk absen app sampai lolos verifikasi di wizard web.
- **Rincian perubahan perilaku per keputusan:** checklist "Catatan perubahan perilaku endpoint … gel. 44–54" di bawah.
- **Sisa BE M6:** isi env `MOBILE_MIN_VERSION` + `MOBILE_APK_URL` di staging (tulis env Vercel = kata pengguna); backlog BE lama di bawah tetap.

### Titik lanjut lama (2026-11-03, disimpan untuk riwayat)


**Sisi BE M4/M5 selesai** (develop & `HRIS/mobile-app` = `1dd69ed`, CI ✔; detail di checklist & [log](log.md) 2026-11-02–03):
- `Idempotency-Key` opsional di `POST /leave-requests`, `/attendance/corrections`, `/attendance/statements` (MOB-D22) + migrasi `20261102080000_app_create_idempotency`; lampiran pernyataan ≤ 5 MB.
- Skema bernama `LeaveRequestType` untuk `LeaveRequest.type`.
- M5d pemilih karyawan SPL: `operationId` `listEmployees` (`GET /employees`, MANAGER = bawahan langsung), sub-objek `EmployeeListRef`/`EmployeeListStatus`/`EmployeeListCompany`.
- Enum bernama untuk klien Dart (`LeaveLedgerKind`, `HolidayKind`, `AttendancePunchKind`, …) + test kontrak penjaga di `core/__tests__/openapi.test.ts`: enum generik inline & enum query tanpa nama ditolak; body app tanpa field nullable-wajib.
- Jam SPL `startTime`/`endTime` boleh tidak dikirim (= null, MOB-D18).

**Staging** (`HRIS-rilis`, rinci di `HRIS-rilis/docs/RELEASE.md`): gel. 18 (TM tampil, audit keamanan A–D, Idempotency-Key; 51 migrasi) → gel. 18.1 (menu Lembur web disembunyikan, API lembur/SPL tetap aktif untuk app) → gel. 19 (SPL satu jam, `listEmployees`, enum bernama; tanpa migrasi) → **gel. 20** 2026-11-04 (langkah approval batal → `CANCELLED` + backfill 8 langkah/4 pengajuan, log `push sent`, operasi verifikasi Alpha app; 53 migrasi, Deploy #41789249030). Saklar staging: `timeManagement` true; `tmOvertime`/`tmRecap`/`tmGradeWages` false.

**Backlog BE (belum dikerjakan):** (2026-11-04 selesai: langkah approval batal → `CANCELLED`, log `push sent` — lihat checklist)
- Roster uji di staging: karyawan uji Rizky (PT ACP) belum punya roster November → SPL hari kerja di staging jatuh ke aturan hari libur (422). Perlu roster uji (lewat web/API staging, kata pengguna) sebelum uji SPL hari kerja di staging.
- `bun test` lokal memakai DB dev (lihat checklist).
- Notifikasi `attendance.alpha_verified` (hasil SICK/PERMIT/DUTY) menyebut "paling lambat <tgl>" walau batas koreksi sudah lewat (temuan app 2026-11-04, prioritas rendah).

**TM-D25 (2026-11-04):** alasan absen opsional untuk Akurasi GPS rendah & Lembur hari libur ber-SPL — kontrak tetap; app mengikuti `precheck.reasonRequired` (jangan memaksa alasan di sisi app).

**App 2026-11-04:** tab verifikasi Alpha atasan/HR ✔ (develop app `d5d41d2`, uji HP dev ✔) memakai `listAlphaVerifications`/`verifyAlpha`.

**Keputusan:** MOB-OD1 terjawab (kutipan pengguna 2026-11-03 16:59 WIB, via supervisor) — APK rilis didistribusikan lewat **Google Drive** (tautan), tanpa Play Store, selaras MOB-D4; dicatat juga di `Arthasia-Mobile/docs/decisions.md`.

**Berikutnya — BE M6 (rilis v1):**
1. Isi env `MOBILE_MIN_VERSION` + `MOBILE_APK_URL` (= tautan unduh Google Drive, MOB-OD1) di staging (`hris-staging-api`) — header `X-App-Version` → 426 `APP_UPDATE_REQUIRED` sudah ada (tahap 1). Menulis env Vercel butuh kata pengguna.
2. Profil / ganti password dari app: cek kebutuhan layar app; bila butuh endpoint baru (MOB-D5: set/lupa password tetap di browser), rencanakan dulu.
3. Kerjakan backlog di atas sesuai prioritas pengguna.

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

- [x] Analisis kesiapan BE + cek lingkungan build (2026-10-21)
- [x] Sesi grill: cakupan v1 app, peran, nasib PWA `/absen` (D-067), celah wajib v1, repo, codegen, push, anti-fake-GPS, password → MOB-D1–D12 (2026-10-21)
- [x] Rencana perbaikan celah BE disetujui (2026-10-21; urutan MOB-D10)
- [x] **Tahap 1 — BE non-TM** (`HRIS/Oatse/Linux-Windows`) — commit `f99f0c9` 2026-10-21, belum push
  - [x] Versi minimum: header `X-App-Version` → 426 `APP_UPDATE_REQUIRED` + URL unduh APK (MOB-D7 #4) — `core/app-version.ts`, env `MOBILE_MIN_VERSION`/`MOBILE_APK_URL`, test 8 kasus (2026-10-21)
  - [x] Push FCM sisi notifikasi: tabel token perangkat, `POST/DELETE /me/devices`, pengirim FCM HTTP v1 (no-op tanpa kredensial), kolom target terstruktur di notifikasi (MOB-D6) — migrasi `20261021045348_push_devices_and_notification_target`, `core/push.ts` + `core/google-auth.ts`, env `FCM_SERVICE_ACCOUNT_JSON`; uji kirim sungguhan menunggu project Firebase (2026-10-21)
    - [~] Project Firebase non-produksi (tambahan 2026-10-22: serah-terima sesi BE mobile `2026-10-22-1320`) — project **`arthasia-akselerasi-stg`** ("Arthasia Akselerasi Staging", akun admin.arthasia@gmail.com, paket Spark, tanpa Analytics/Gemini), app Android `com.arthasia.akselerasi.dev` & `.stg`, FCM API (V1) aktif; `google-services.json` & kunci service account `firebase-adminsdk-fbsvc@…` di luar repo (`/mnt/winD/WORK/Magang/.secrets/firebase/`); `FCM_SERVICE_ACCOUNT_JSON` terisi di `.env` lokal HRIS & HRIS-mobile; uji BE: token OAuth 200, kirim ke token palsu 400 `INVALID_ARGUMENT` ✔. Env Vercel `hris-staging-api` ✔ (Secret, Production, berlaku mulai rilis gel. 13). Uji ke HP 2026-10-28 (M5a, API lokal): push latar belakang & foreground masuk ✔; sisa: app dalam keadaan mati (ditunda, HyperOS). Data uji/seed lokal dijalankan tanpa FCM kecuali uji push disengaja (log 2026-10-28). Produksi = project terpisah, ikut OD-4
- [x] **Tahap 1 — Repo app** `Arthasia-Mobile` — scaffold, jalan di HP, dokumen & skill (2026-10-21); sisa (commit awal, repo GitHub, CI, SDK Windows) dilacak di `Arthasia-Mobile/docs/phases/m0-fondasi.md`
- [x] **Tahap 2 — Gabung branch Mat** (`HRIS/Mat/Mac`, 11 commit s.d. `d7a09a0`, dua merge) ke develop (MOB-D10) — urutan migrasi diuji di salinan DB, `directory.ts` lewat interface publik, verifikasi penuh ✔ (2026-10-21)
- [x] Branch `HRIS/mobile-app` + worktree `HRIS-mobile` + DB `hris_mobile` (MOB-D16): `db:deploy` 39 migrasi, verifikasi penuh ✔ (2026-10-21)
- [x] **Tahap 3 — BE TM** (di `HRIS/mobile-app`, 2026-10-21; belum digabung ke develop)
  - [x] OpenAPI TM & Leave bertipe (MOB-D7 #1): **semua 87 operasi** *(jumlah per 2026-10-21; sejak merge cuti `68ef1e1` 2026-12-10 leave bertambah 10 operasi: `/leave-drafts` ×5 dan foto lokasi ×5)* (attendance-day 9, leave 21, roster 22, period 12, overtime/lokasi/notify 10, kalender & approval sudah bertipe). Skema respons di `*.contract.ts` per file rute, dikunci ke tipe service dengan `assertExact` (`core/contract.ts`) → typecheck gagal bila kontrak tertinggal; nullable ke skema bernama lewat `nullableRef` (MOB-D17)
  - [x] Punch: kanal `APP`/`PWA` (dari header `X-App-Version`), versi app, label `MOCK_LOCATION` dari `isMock` tanpa wajib alasan (MOB-D3) — migrasi `20261021092441_punch_channel_version_idempotency`; web menampilkan kanal/versi di Data Absen Harian (`PunchChannelNote`)
  - [x] Idempotency punch `Idempotency-Key` (MOB-D7 #5): kunci sama → hari yang sudah tercatat (200), kunci milik orang lain 409, format salah 400; balapan dua permintaan ditangani lewat indeks unik
  - [x] Notifikasi TM mengisi target terstruktur (MOB-D6): `TM_NOTIFICATION_TARGETS` di shared (ATTENDANCE_TODAY/DATE/DAY, CORRECTION, LEAVE_REQUEST, OVERTIME, APPROVAL_QUEUE)
  - [x] Spike codegen di app (MOB-D9): `swagger_parser` + `build_runner --force-jit` berhasil untuk 35 pola path app; ditemukan & diperbaiki bentuk nullable `allOf` yang membuat generator stack overflow (`AttendanceToday.openDay` sempat kehilangan `null`)
- [x] **`operationId` untuk codegen app** (M1, 2026-10-21): otomatis untuk semua 255 operasi + 41 nama app (`APP_OPERATION_IDS`) di `core/openapi.ts`, tanpa mengubah file rute TM; test keunikan & keberadaan path
- [ ] **Tahap 4 — App v1** → dilacak di repo app (`Arthasia-Mobile/docs/PROGRESS.md`, fase M1–M6); di sini hanya kebutuhan BE baru yang muncul
  - [x] Kontrak OpenAPI untuk M2 Absen (tambahan 2026-10-22: serah-terima sesi app `2026-10-22-1110`) — header `Idempotency-Key` dideklarasikan di `createPunch` (opsi `headers` di helper `route` `attendance-day.routes.ts`, validasi tetap `idempotencyKeyOf`); tanggal input (query/body/komponen khusus input) = `string` + pola `YYYY-MM-DD` tanpa `format: date` lewat `withInputDates` di `core/openapi.ts` (MOB-D19), respons tetap `format: date`; test kontrak di `core/__tests__/openapi.test.ts`
  - [x] Gabung develop `9796376` (TM-D13 fase A–D + IAM-D1 Mat) ke `HRIS/mobile-app` (tambahan 2026-10-26: serah-terima `2026-10-26-0938`) — fast-forward, `hris_mobile` +3 migrasi (`role_hr_personnel`, `shift_starts_next_day`, `alpha_verification`). **Kontrak berubah untuk app:** `Shift.startsNextDay` (wajib) dan pengaturan TM `minRestHours` belum ada di staging gel. 13 → app **jangan regenerate klien** dari spec develop sebelum gel. 14 di staging
  - [x] Kebutuhan BE M3 Jadwal (tambahan 2026-10-26, serah-terima yang sama poin 4–10): `Me.employeeCompanyId` (nullable; sumber `companyId` untuk `/roster`, `/shifts`, `/crews`); `operationId` `getEmployeeRoster`/`listShifts`/`listCrews`; item `EmployeeRosterDay` bernama; enum `RosterChange.status`, `RosterGrid.holidays[].kind`, `days[].source`; `EmployeeImportMasterData` (tidak lagi menimpa `MasterData`); perubahan/tukar shift pada hari absen disetujui / periode tertutup → 422 saat diajukan & saat disetujui, batas "hari ini" dari zona pengaturan TM. Test kontrak `core/__tests__/openapi.test.ts` + integrasi `iam/me-employee-name`, `time-management/roster`
  - [x] Skema `TodayOvertimeOrder` untuk `AttendanceToday.overtimeOrder` (tambahan 2026-10-26: temuan app, inline bentrok dengan `OvertimeOrder` milik `/overtime-orders`); test kontrak `openapi.test.ts`
  - [x] Keputusan perubahan jadwal oleh HR dari app (TM-D24, M5a) (tambahan 2026-10-28: rencana disetujui supervisor atas nama pengguna) — gabung develop `37c52a8` (`0ac4c08`), lalu `4733a26`: `operationId` `listRosterEdits` (`GET /roster-edits?scope=inbox`) & `getRosterEdit` (`GET /roster-edits/{id}`; pemutus, pengaju, HR PT, SA; lainnya 404); `RosterEdit` + `crew` (`RosterEditCrew`), `shifts` (`RosterEditShift`, menit), `submittedBy`, `backdated` (`RosterEditBackdated`, hanya detail) — K4a tetap memakai `preview`; target notifikasi `ROSTER_EDIT` (`TM_NOTIFICATION_TARGETS`); notifikasi `attendance.roster_edit_new` (link `/absen/approval`) ke pemutus regular, satu per penerima per batch (1 → `ROSTER_EDIT`, lebih → `APPROVAL_QUEUE`); keputusan lewat `POST /approvals/{id}/decision` yang sudah ada. Spec untuk codegen: `.handoff/openapi-mobile-4733a26.json`. Test `roster-edit-app.test.ts` 6 pass; CI ✔. Uji HP M5a (data demo lokal, sudah dibersihkan): U5/U8/U9/U10/U11 + push foreground lulus; push saat app mati ditunda (HyperOS); uji ulang 2026-10-29: app mati ✔
  - [x] Gabung develop `d609d2b` (perbaikan inbox & antrean SA kosong, temuan sesi ini) → `d0b1909` (tambahan 2026-10-28)
  - [x] Gabung develop `96b026d` (HR yang sudah memutus satu langkah tidak lagi ditawari override langkah lain — temuan uji M5a) (tambahan 2026-10-28) — `bc4b9f3` 2026-10-29 (CI ✔); uji ulang HP 4/4 ✔ (U7, getToken, U9 app mati, batch APPROVAL_QUEUE); `HRIS/mobile-app` di-FF ke develop 2026-10-29
  - [-] Notifikasi hasil keputusan ke HR pengaju (tambahan 2026-10-28, **ditunda**: butuh hook "setelah keputusan final" di approval.service; handler berjalan di transaksi keputusan bertimeout 5 dtk, FCM di sana memperpanjangnya) — juga di checklist TM-D24
  - [x] Retry aman pengajuan dari app (MOB-D22, nomor dicatat di repo app; tambahan 2026-11-02: serah-terima supervisor `2026-11-02-1425`, langkah 3) — header `Idempotency-Key` opsional di `POST /leave-requests`, `/attendance/corrections`, `/attendance/statements` mengikuti pola punch MOB-D7: kunci sama dari pemilik sama → record yang sudah ada (200), milik orang lain 409, format salah 400, dua permintaan bersamaan → indeks unik / cek bentrok lalu replay; tanpa header perilaku lama (409). Migrasi `20261102080000_app_create_idempotency` (kolom `idempotency_key` nullable unik di 3 tabel). Helper bersama `core/idempotency.ts` (punch ikut memakainya). **Risiko (sama dengan punch):** isi body tidak dibandingkan — kunci sama dengan isi berbeda tetap mengembalikan record pertama; app wajib membuat kunci baru per tindakan. `createStatement` kini menolak lampiran > 5 MB (`STATEMENT_ATTACHMENT_MAX_BYTES`, pesan sama dengan cuti). Test integration `leave.test.ts` (+ balapan), `period.test.ts`, kontrak `openapi.test.ts`
  - [x] Skema bernama `LeaveRequestType` untuk `LeaveRequest.type` (tambahan 2026-11-02: temuan app M4a, butir 5 serah-terima yang sama) — sebelumnya objek inline yang dinamai `Type` oleh swagger_parser dan bentrok dengan enum inline `Type` (pelatihan karyawan) → `Type.fromJson(String)` crash di `/leave/me`, `/leave-requests*`; `category` jadi enum `ANNUAL/PERMIT/SICK`; bentuk JSON tidak berubah. Cek bentrok lain (swagger_parser app dijalankan pada spec baru, operasi sesuai `include_paths` app): tidak ada lagi nama yang dipakai bersama oleh enum dan objek inline; enum `Kind` berbeda isi diberi nomor oleh generator (`Kind2`…), tidak crash
  - [x] Pemilih karyawan untuk SPL atasan (M5d) (tambahan 2026-11-03: rencana diputus supervisor atas nama pengguna, opsi a) — `operationId` `listEmployees` untuk `GET /employees` yang sudah ada (MANAGER → bawahan langsung saja, D-009/D-035; otorisasi SPL tetap di `PUT /overtime-orders` → `canOrderOvertime`). Sub-objek `EmployeeListItem` jadi skema bernama `EmployeeListRef`/`EmployeeListStatus`/`EmployeeListCompany` (sebelumnya kelas Dart bernomor `Company12`, `Position11`, …); default query `active` = string `"true"` (sebelumnya boolean pada enum string). JSON respons tidak berubah. Test kontrak `core/__tests__/openapi.test.ts`
  - [x] Enum bernama untuk klien app (tambahan 2026-11-03: temuan app M5d, disetujui supervisor atas nama pengguna) — spec `f5ffc98` membuat swagger_parser 1.45 merujuk enum yang tidak dibuat (`Kind4` di `LeaveMe.ledger[]`, `Category2` & `Active` di `listEmployees`) → app gagal kompilasi. Skema bernama baru: `LeaveLedgerKind`, `HolidayKind`, `AttendancePunchKind` (body punch/precheck), `ApprovalStepKind`, `ApprovalStatus` (juga item bulk), `LeaveTypeCategory` (juga body jenis cuti), `LeaveRequestScope`/`LeaveRequestStatus`, `AttendanceDayScope`/`AttendanceDayStatusFilter`/`AttendanceDayLabeledOnly`, `AttendanceCorrectionScope`, `RosterChangeScope`, `RosterEditScope`, `OvertimeScope`, `NotificationUnreadOnly`, `EmploymentCategory`, `EmploymentCategoryGroup`, `EmployeeActiveFilter`, `EmployeeMissingNumberFilter`, `EmployeeSort`. Nama yang sudah dipakai app dipertahankan; JSON respons tetap. Test kontrak baru menolak enum generik inline & enum query tanpa nama
  - [x] Body app tanpa key null (MOB-D18) (tambahan 2026-11-03: temuan app M5d, disetujui supervisor atas nama pengguna) — `PUT /overtime-orders` dengan satu jam saja dari app ditolak 400 karena `startTime`/`endTime` `nullable()` (key wajib). Kini `nullish()` → `null` (`packages/shared/src/overtime.ts`); sapu body operasi app lain: tidak ada field nullable-wajib lain. Test integrasi `overtime-order.test.ts` (key tidak dikirim) + test kontrak `openapi.test.ts` (body app tanpa field nullable wajib)
  - [x] Backlog: langkah approval pada pengajuan yang dibatalkan tetap `PENDING` (sama di PWA) (tambahan 2026-11-03, catatan supervisor) — 2026-11-04 (serah-terima `2026-11-04-1317`): inbox & keputusan sudah menolak pengajuan batal; yang tertinggal status langkah. Enum langkah + `CANCELLED` (migrasi ADD VALUE + backfill), `cancelApprovalRequest` menutup langkah menunggu untuk semua subjek; kontrak `steps[].decision` + `CANCELLED` (app: enum `Decision2` punya `$unknown`, APK lama aman; label "Dibatalkan" saat regenerate); web "Dibatalkan". Test `leave.test.ts`
  - [x] Backlog: log info "push sent" di `pushToAccount` supaya push yang berhasil terlihat saat diagnosis (tambahan 2026-11-03, temuan uji M4a) — 2026-11-04: `{accountId, type, sent, devices}` tanpa token/isi; test `notification.test.ts`
  - [x] Operasi app untuk tab verifikasi Alpha atasan/HR (MVP app) (tambahan 2026-11-04: KUTIPAN PENGGUNA ±13:45 WIB via supervisor "1. A saja…") — tanpa logika baru (TM-D13 `period.routes.ts`): `operationId` `listAlphaVerifications` (`GET /attendance/alpha-verifications`, `scope` inbox/all) & `verifyAlpha` (`POST /attendance/alpha-verifications/{id}`); skema bernama `AlphaVerificationScope`, `AlphaVerificationState`, `AlphaVerificationOutcome`, body `AlphaVerificationInput` (validasi tetap skema shared). Spec `.handoff/openapi-mobile-fd221c5.json`. App: tab verifikasi Alpha ✔ develop app `d5d41d2` (uji HP dev ✔); BE ✔ staging gel. 20
  - [ ] Backlog: notifikasi `attendance.alpha_verified` (SICK/PERMIT/DUTY) menyebut "paling lambat <tgl>" walau batas koreksi sudah lewat (tambahan 2026-11-04, temuan app, rendah)
  - [ ] Backlog: roster uji November untuk karyawan uji Rizky di staging (SPL hari kerja di staging kini jatuh ke aturan hari libur) (tambahan 2026-11-03)
  - [ ] Backlog: `bun test` lokal memakai DB dev yang sama (`--env-file=../../.env` → `hris_mobile`; `db-guard-preload` hanya menolak DB non-lokal) → test membuat data & notifikasi untuk akun asli; usul DB test terpisah seperti CI (tambahan 2026-10-28)
  - [x] Catatan perubahan perilaku endpoint yang dipakai app, staging gel. 34–43 (tambahan 2026-11-30: permintaan supervisor-77; tanpa perubahan kontrak OpenAPI, sisi app dicatat di `Arthasia-Mobile`)
    - ORG-D9 (develop 2026-11-17, staging paling lambat gel. 36): atasan langsung ditentukan dari data karyawan/bagan, apa pun role akunnya; akun EMPLOYEE yang punya bawahan langsung boleh memutus langkah atasan. `GET /me` → `isSupervisor` (bukan hanya role MANAGER) untuk menampilkan menu atasan.
    - EMP-D8 (gel. 36): request dari akun yang karyawannya nonaktif/resign ditolak **401** (`scopeRequestActor`), akun itu tidak bisa diaktifkan lagi (422), dan perangkat push dilepas saat akun dinonaktifkan → app sebaiknya memperlakukan 401 ini sebagai sesi berakhir.
    - EMP-D9 (gel. 36): absen tanpa label otomatis disetujui (tidak masuk antrean persetujuan); karyawan tanpa atasan / atasan tanpa akun aktif → satu langkah HR. Inbox persetujuan absen di app jadi lebih sedikit.
    - TM-D29 Absen Mandiri dicabut (gel. 37): fitur ini hanya di web `/absen`, bukan operasi app; tidak berdampak ke app.
    - IAM-D3 (gel. 41): akun HR berpenanda "Tanpa akses karyawan Head Office" tidak melihat karyawan berlokasi HO di daftar karyawan, detail, absensi, cuti, inbox persetujuan, laporan, dan notifikasi (`Actor.hiddenEmployeeIds`). Karyawan & atasan biasa tidak terdampak. Celah terbuka (backlog PROGRESS 2026-11-27): HR dibatasi yang juga atasan langsung karyawan HO tetap menerima notifikasi atasan tapi tidak bisa memutus.
    - Gel. 43 (✔ staging 2026-11-30, Deploy #46369982897): email notifikasi dikirim di latar; push FCM tetap seperti sebelumnya, respons aksi yang memicu notifikasi lebih cepat.
  - [x] Catatan perubahan perilaku endpoint yang dipakai app, staging gel. 44–54 (tambahan 2026-12-14: audit docs develop, permintaan supervisor; kontrak aditif, rinci diff spec di serah-terima Arthasia 2026-12-14-0945 §Hasil)
    - IAM-D4 (`6accf40`): keluar hanya mencabut sesi di perangkat ini; tidak mengubah kontrak.
    - TM-D47 approval berjenjang + TM-D38 lapor cepat (`7b3983e`, `774b9ec`, `d11e790`): kontrak aditif (8 `operationId` baru, `Approval.mode`, `steps[].level`, target notifikasi `LEAVE_REPORT`, status "Menunggu alasan"). Lapor cepat belum ada di app.
    - TM-D50 (`e3b258f`): pengajuan cuti tahunan ditolak 422 bila saldo kurang (tidak ada hutang baru).
    - TM-D65: lampiran wajib per jenis cuti (Master Cuti).
    - TM-D66/TM-D75 foto lokasi: operasi baru `/leave/location-photo-upload` + `/leave-requests|leave-reports/{id}/location-photo`, field `locationPhoto` di pengajuan/laporan, `LeaveType.requiresLocationPhoto`; setelan `leaveLocationPhotoRequired` **menyala di staging** sejak 2026-12-10 14:32 → tanpa foto 422 `LOCATION_PHOTO_REQUIRED`; foto yang sama dipakai dua kali ditolak.
    - TM-D67 Izin keluar kota; TM-D93/D94 Cuti bersama lewat pengajuan (jenis `CUTI_BERSAMA`, 422 `LEAVE_NOT_COLLECTIVE_DAY` di luar tanggal cuti bersama); draf pengajuan `/leave-drafts` ×5.
    - TM-D103/D104 (merge `68ef1e1`): prorata di tahun masuk, sisa cuti tahun lalu berlaku s.d. 31 Maret; `LeaveMe.carryUntil` kini selalu terisi (tidak lagi nullable).
    - EMP-D11 (gel. 52): kunci verifikasi identitas → 403 di app bila `ONBOARDING_IDENTITY_LOCK` dinyalakan lagi setelah 16 Des (staging sekarang `off`).
    - EMP-D12 (gel. 54): query `excludeInternship` opsional (bawaan tidak berubah); magang masih muncul di pemilih karyawan SPL.
    - ONB-D8 (gel. 53): tidak berdampak (app tidak memanggil `/onboarding/me`).
- [ ] Penyesuaian induk saat digabung ke develop: D-067, PLAN §1/§10, indeks PLAN §8

## Keputusan (indeks — isi lengkap di repo app)

Sumber kebenaran: **`Arthasia-Mobile/docs/decisions.md`** (MOB-D13). Keputusan baru ditulis di sana; bila mengubah BE, item kerjanya ditambahkan ke checklist di atas. Saat digabung ke develop, daftarkan di indeks [PLAN §8](../../PLAN.md#8-keputusan-adr-ringkas).

| ID | Ringkas | Dampak ke BE |
|---|---|---|
| MOB-D1 | v1 = paritas PWA `/absen` + approval MANAGER/HR; Arsip v1.1 | Endpoint yang ada |
| MOB-D2 | Android saja; PWA `/absen` tetap hidup (meninjau D-067) | Penyesuaian D-067/PLAN saat merge |
| MOB-D3 | Lokasi palsu → label `MOCK_LOCATION`, tidak blokir; kanal + versi dicatat | Tahap 3 |
| MOB-D4 | Distribusi APK sideload | Versi minimum (tahap 1 ✔) |
| MOB-D5 | Set/lupa password di browser | Tidak ada |
| MOB-D6 | Push FCM v1 + target terstruktur | Tahap 1 ✔ + target TM (tahap 3) |
| MOB-D7 | 5 celah BE wajib v1 | Tahap 1 & 3 |
| MOB-D8 | Identitas app & repo | — |
| MOB-D9 | Snapshot OpenAPI + `swagger_parser` | OpenAPI bertipe (tahap 3) |
| MOB-D10 | Urutan kerja BE & koordinasi branch Mat | Tahap 2–3 |
| MOB-D11–D12 | Flavor & stack app | — |
| MOB-D13 | Dokumen app dipisah; keputusan di repo app | Dokumen ini |
| MOB-D14–D15 | Skill & branch app; roadmap M0–M6 + CI ringan | — |
| MOB-D16 | Branch BE `HRIS/mobile-app` + worktree `HRIS-mobile` + DB `hris_mobile` | Tempat kerja tahap 3 |
| MOB-D17 | Kontrak respons OpenAPI dikunci ke tipe service (`assertExact`), nullable ref lewat `nullableRef`, rute TM baru wajib ikut pola ini | Semua rute TM/Leave |
| MOB-D18 | JSON permintaan tanpa `null` untuk field opsional (`include_if_null: false` di app) | Tidak ada (keputusan app) |
| MOB-D19 | Tanggal murni pada input di OpenAPI = `string` + pola (tanpa `format: date`) supaya klien Dart mengirim `YYYY-MM-DD`; respons tetap `format: date` | `withInputDates` (`core/openapi.ts`), berlaku otomatis untuk semua rute |
| MOB-D20–D21 | Keputusan sisi app (lihat repo app) | — |
| MOB-D22 | `Idempotency-Key` untuk tiga POST pengajuan, perilaku = punch MOB-D7 | ✔ (gel. 18) |
| MOB-D23 | Akses layar Persetujuan = paritas PWA `tmAccess` (diperbarui MOB-D30) | Tidak ada |
| MOB-D24 | APK v1 lewat Google Drive, tanpa Play Store (menjawab MOB-OD1) | `MOBILE_APK_URL` (M6) |
| MOB-D25 | Fokus MVP, testing minimum sejak 2026-11-03 | Tidak ada |
| MOB-D26 | APK penguji awal (M6) = flavor `staging` (menjawab MOB-OD3) | Staging |
| MOB-D27 | Penguji awal UAT M6 = Tim HRIS, Mentor, HR, atasan/Direktur (menjawab MOB-OD2) | Akun staging per penguji |
| MOB-D28 | Tab verifikasi Alpha atasan/HR masuk MVP app | `listAlphaVerifications`/`verifyAlpha` ✔ |
| MOB-D29 | Refine UI minimal sebelum M6 (presentasi 16 Nov) | Tidak ada |
| MOB-D30 | Atasan di app = MANAGER atau akun dengan bawahan langsung aktif (`Me.isSupervisor`, ORG-D9) | `Me.isSupervisor` ✔ |
| MOB-D31 | Proyek iOS di branch `HRIS/Mat/IOS` (meninjau MOB-D2) | Tidak ada |
| MOB-OD1 | Hosting APK rilis → **Google Drive** (tautan), tanpa Play Store (pengguna 2026-11-03) | `MOBILE_APK_URL` = tautan Drive (M6) |
