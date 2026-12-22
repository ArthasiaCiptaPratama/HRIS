# Desain — Onboarding Karyawan Baru (Penerimaan → Aktivasi → Lengkapi Data → Review → Login NIK)

> Keputusan: **D-045** (onboarding), **D-046** (pengecualian OD-6 saat onboarding), **D-047** (grant `employee.onboarding.review`), **D-048** (login dengan NIK) di [PLAN §8](../../PLAN.md#8-keputusan-adr-ringkas). Terkait: D-034 (aturan akun), D-037 (pola unggah Storage), D-039/D-040 (multi-PT & cakupan), D-042 (mesin import).
> Status: **AKTIF di staging 2026-10-12** (rilis gel. 5, saklar `onboarding` true; QA staging LEGIT `docs/qa/runs/2026-10-12-onboarding-e2e.md`; template email bermerek `docs/email-templates/`; UI/UX dirapikan 2026-10-12) · **bagian a, b, c1, c2 & d [done] lokal 2026-10-02** (d: pulihkan ≤ 30 hari, cron `onboarding-maintenance` hapus permanen & pengingat; tanpa migrasi) (c2: login NIK — `accounts.login_email`, login "NIK atau email", lupa password via API, script `auth:migrate-login-nik` dibuat tapi **belum dijalankan**; domain `.invalid` terverifikasi di Supabase Auth staging 2026-10-02) (c1: halaman review `/penerimaan/:id`, keputusan setujui/revisi/batalkan + notifikasi/email, revisi membatasi bagian di wizard, `/ess` placeholder) (b: wizard 7 langkah + draf, dokumen bucket `employee-documents`, kunci akses calon di API + route guard; karyawan existing tidak dikunci & hanya mengisi field kosong — D-046 rincian) (penerimaan & undangan; penyimpangan: template contoh berupa CSV `public/template/Template-calon-karyawan.csv`, pilihan atasan per batch belum ada di UI — API sudah menerima `managerId`); semua bagian selesai di develop (belum dirilis). Hasil grill pemilik projek 2026-10-01. Dikerjakan **setelah** Tahap 3 CRUD Master Data; menggantikan Tahap 5 ("undangan akun dari data karyawan"). Checklist: PROGRESS Fase 4 → "Onboarding karyawan".
> Dokumen ini tidak memuat data asli. Contoh nama/nomor fiktif.

## 1. Tujuan & prinsip

1. HR menerima calon karyawan dari portal pihak ke-3 (MagangHub, job portal) yang diekspor **CSV/Excel**, memilah yang lolos, lalu sistem mengundang mereka.
2. Calon **mengisi sendiri** data karyawannya (pribadi wajib, profesional sebagian opsional, dokumen), lalu **HR/SA memverifikasi**. Data resmi hanya masuk ke data karyawan aktif setelah disetujui.
3. Setelah disetujui, karyawan **login dengan Nomor Induk Karyawan (NIK internal) + password** yang dibuat saat aktivasi.
4. **Bukan modul rekrutmen** (PLAN §1.3 tetap): kandidat tidak lolos tidak pernah disimpan; file portal tidak disimpan (prinsip D-042, UU PDP).
5. Aturan akses PLAN §4 berlaku penuh: cakupan PT (D-040), audit, data sensitif tidak pernah ke log/email.

## 2. Alur besar

```
 HR / SA (Administrasi › Penerimaan Karyawan Baru)                 Calon                          Reviewer (SA / HR + grant)
 ──────────────────────────────────────────────────                ─────                          ──────────────────────────
 1 Unggah file portal (.xlsx/.csv) — diurai di browser
 2 Pemetaan kolom otomatis (@hris/shared/import)
 3 Pratinjau: CENTANG kandidat lolos (sisanya dibuang)
 4 Data kerja: default batch + ubah per baris,
   nomor induk otomatis 25.11.ACP.023
 5 KONFIRMASI UNDANGAN: daftar penerima (cek ulang),
   centang dilepas = disimpan "Belum diundang"
 6 Simpan (1 transaksi) → karyawan status onboarding
   + antrean undangan → dikirim bertahap ───────────────▶ 7 Email undangan (Supabase Auth)
                                                            8 /auth/callback → atur password
                                                            9 Login (email pribadi) → DIKUNCI ke /onboarding
                                                           10 Wizard 7 langkah, draf tersimpan
                                                           11 Kirim ─────────────────────────▶ 12 Review: lihat isian + dokumen
                                                                                                  ├ Minta revisi (catatan/bagian) ─▶ kembali ke 10
                                                                                                  ├ Batalkan (alasan) → akun nonaktif, hapus 30 hari
                                                                                                  └ Setujui (+ PTKP)
                                                           13 Email "Data diterima" ◀───────────┘
                                                              email login Supabase → alamat turunan NIK
                                                           14 Login dengan NIK + password → /ess ("Segera hadir")
```

## 3. Status onboarding

Kolom baru `employee.employees.onboarding_status` (enum `OnboardingStatus`). Karyawan yang sudah ada saat migrasi = `APPROVED`.

| Status | Arti | Calon boleh mengisi? | Tampil di Data Karyawan Aktif / dashboard / struktur / pilihan atasan |
|---|---|---|---|
| `NOT_INVITED` | Disimpan, undangan belum dikirim (centang dilepas di konfirmasi) | – | ✘ |
| `INVITED` | Undangan antre/terkirim, password belum dibuat | – | ✘ |
| `FILLING` | Password dibuat (aktivasi), sedang mengisi | ✔ | ✘ |
| `SUBMITTED` | Dikirim, menunggu review | ✘ (terkunci) | ✘ |
| `REVISION_REQUESTED` | Reviewer minta revisi | ✔ hanya bagian yang ditandai | ✘ |
| `APPROVED` | Disetujui → karyawan aktif penuh, login NIK | ✘ (OD-6 berlaku) | ✔ |
| `CANCELLED` | Penerimaan dibatalkan; akun nonaktif; dihapus permanen setelah 30 hari | ✘ | ✘ |

Karyawan **existing** yang diundang (§9) tetap `APPROVED` + penanda `completion_required = true` (hanya diminta melengkapi field wajib yang kosong); tetap tampil sebagai karyawan aktif.

Pendaftar lewat link publik memakai status yang sama (daftar = `INVITED`, §17.4).

Transisi yang sah: `NOT_INVITED → INVITED → FILLING → SUBMITTED → (REVISION_REQUESTED → SUBMITTED)* → APPROVED`; `CANCELLED` dari status mana pun sebelum `APPROVED`. Setiap transisi → `employment_histories`? **Tidak** — dicatat di tabel `onboarding_events` (§6) + audit; `employment_histories` hanya menerima `HIRED` saat `APPROVED` (tanggal efektif = `join_date`).

## 4. Penerimaan (sisi HR)

### 4.1 Langkah
| # | Langkah | Aturan |
|---|---|---|
| 1 | **Unggah** | `.xlsx`/`.csv` ≤ 5 MB, ≤ 500 baris; diurai di browser (`read-excel-file`/`papaparse`), file tidak dikirim/disimpan |
| 2 | **Pemetaan** | Mesin D-042 (`@hris/shared/import`): sheet, header, sinonim, tebakan isi. Field relevan: nama, email, no. HP, jenis kelamin, tempat/tgl lahir, alamat, pendidikan (jenjang, sekolah, jurusan, tahun), posisi dilamar (opsional, untuk default jabatan). Profil pemetaan diingat per susunan header (`import_mappings`) |
| 3 | **Pilih lolos** | Tabel dengan centang per baris (default tidak dicentang), pencarian & filter kolom. Hanya baris dicentang yang dikirim ke langkah berikut. Error per baris (email tidak valid, email sudah dipakai akun lain, duplikat email dalam file) ditampilkan; baris error tidak bisa dipilih sampai diperbaiki di tabel |
| 4 | **Data kerja** | Default batch: PT, status kepegawaian, jabatan, tanggal masuk, lokasi kerja, atasan (opsional), grade (opsional) → ubah per baris. **Semua dipilih dari master data yang ada** (tidak membuat master baru). PT dibatasi cakupan aktor (D-040). Nomor induk diusulkan otomatis (§4.2), bisa diubah per baris |
| 5 | **Konfirmasi undangan** | Daftar: nama, email tujuan, nomor induk, PT, status, jabatan, tanggal masuk; semua dicentang. Centang dilepas = disimpan `NOT_INVITED`. Peringatan kapasitas kirim (± 30/jam) |
| 6 | **Simpan & kirim** | `POST /onboarding-batches` — server **memvalidasi ulang** semua baris (Zod + normalizer bersama), cek cakupan PT, cek unik nomor induk & email, lalu satu transaksi: buat `onboarding_batches`, karyawan (`onboarding_status`), akun `iam` (role EMPLOYEE, tertaut karyawan, belum punya user Auth), antrean undangan. Audit per karyawan bersumber `onboarding` |
| 7 | **Progres** | Halaman batch menampilkan progres undangan (Antre / Terkirim / Gagal) dan memanggil `POST /onboarding-invitations/process` bertahap (§5) |

### 4.2 Nomor induk otomatis
- Format: **`DD.MM.KODE-PT.NNN`** — tanggal & bulan **join** (2 digit), kode perusahaan (`organization.companies.code`), nomor urut 3 digit (lebih bila > 999). Contoh: join 25 November di ACP, urut ke-23 → `25.11.ACP.023`.
- **Urut berjalan per PT, tidak pernah reset** (tahun tidak ada di nomor, jadi reset per tanggal akan bentrok). Urut berikutnya = angka terbesar segmen terakhir dari nomor induk karyawan PT tersebut (semua format, termasuk pola lama `9999.AAA.999`) + 1; batch memberi urut berurutan.
- Usulan dihitung di server saat pratinjau (`POST /onboarding-batches/preview`) dan **dikunci saat simpan** (dicek ulang di transaksi; bentrok → 409 dengan baris yang bentrok).
- HR boleh menimpa per baris; tetap unik global (`employee_number` unik).
- Pendaftar link publik tidak punya NIP sampai **Setujui**; saat itu diusulkan otomatis (§17.4, ONB-D12).

## 5. Undangan & antrean

- Tabel `onboarding_invitations`: `employee_id`, `account_id`, `email`, `status` (`QUEUED`, `SENT`, `FAILED`), `attempts`, `last_error_code` (kode, **tanpa** pesan mentah berisi email), `sent_at`, `expires_hint_at`.
- **Pengirim:** Supabase Admin `inviteUserByEmail(email, redirectTo=<web>/auth/callback)`; `auth_user_id` disimpan ke akun saat berhasil. User Auth yang sudah ada (environment lain, D-023) → tidak dikirim ulang, ditandai `SENT` + catatan.
- **Pemroses:** `POST /onboarding-invitations/process` (SA/HR, cakupan PT) mengambil ≤ 10 antrean tertua, mengirim, dan mengembalikan sisa. Halaman batch memanggilnya berkala selama terbuka. **Cadangan:** cron harian `onboarding-invitations` (Vercel Hobby: maks 1×/hari). Batas per jam dihitung dari `sent_at` 60 menit terakhir (`ONBOARDING_INVITES_PER_HOUR`, default 25 — di bawah limit Supabase).
- **Kirim ulang** (`POST /onboarding/:employeeId/resend-invitation`): untuk `INVITED` (tautan kedaluwarsa) dan `NOT_INVITED` (undang sekarang; satuan & massal). Untuk user Auth yang sudah ada tapi belum pernah login → `generateLink` tipe invite/recovery dikirim ulang.
- **Pengingat:** `INVITED` > 14 hari tanpa aktivasi → notifikasi ke HR/SA PT terkait (cron harian `onboarding-maintenance`), bukan pembatalan otomatis.
- **Aktivasi:** request pertama dengan JWT valid dari akun `INVITED` (setelah atur password) → status `FILLING` (`GET /me`).

## 6. Data (rencana skema)

| Tabel / kolom | Modul | Isi |
|---|---|---|
| `employees.onboarding_status` | employee | enum `OnboardingStatus` (§3), default `APPROVED` untuk data lama, wajib |
| `employees.completion_required` | employee | bool, default false — karyawan existing yang diminta melengkapi |
| `employees.personal_email` | employee | email pribadi (unik, nullable) — tujuan undangan, reset password, email notifikasi setelah login NIK |
| `employees.onboarding_batch_id` | employee | FK `onboarding_batches` (nullable) |
| `employee_personal.npwp_absent`, `bpjs_employment_absent`, `bpjs_health_absent` | employee | bool — "belum punya" (CHECK: nomor kosong bila true) |
| `onboarding_batches` | employee | `name`, `company_id` default, `actor_account_id`, jumlah dipilih/disimpan/diundang, `source_file_name`, `source_file_sha256` (file tidak disimpan) |
| `onboarding_invitations` | employee | §5 |
| `onboarding_reviews` | employee | `employee_id`, `decision` (`REVISION_REQUESTED`, `APPROVED`, `CANCELLED`), `reviewer_account_id`, `section_notes` jsonb (catatan per bagian — **tanpa** nilai data), `reason?`, `decided_at` |
| `onboarding_events` | employee | jejak transisi status: `employee_id`, `from`, `to`, `actor_account_id?`, `at` |
| `employee_documents` | employee | **[planned Fase 4, dibangun di sini]** `type` (enum: `KTP`, `KK`, `DIPLOMA`, `BANK_BOOK`, `NPWP`, `BPJS_EMPLOYMENT`, `BPJS_HEALTH`, `CERTIFICATE`, `CV`, `OTHER`), `storage_path`, `mime_type`, `size_bytes`, `uploaded_by`, `deleted_at?` |
| `work_experiences` | employee | riwayat kerja (opsional di form): `company_name`, `position`, `start_year`, `end_year?`, `description?` (menu Arsip "Riwayat Kerja" memakai tabel ini) |
| ~~`iam.accounts.login_identifier`~~ `iam.accounts.login_email` | iam | *(diganti 2026-10-02, rencana c2 disetujui)* email login Supabase saat ini bila berbeda dari `email` (alamat turunan NIK, unik, nullable); null = login email. `email` tetap alamat kontak akun (D-048) |

**Storage:** bucket private baru `employee-documents` (maks 7 MB sejak EMP-D16: KTP 7 MB, jenis lain 5 MB ditegakkan API, `application/pdf`, `image/jpeg`, `image/png`), path `<STORAGE_PATH_PREFIX>employees/<employee_id>/documents/<uuid>.<ext>`, dibuat lewat `bun run storage:setup` (pola D-037: signed upload URL → konfirmasi API → path disimpan; baca via signed URL 10 menit).

**Draf:** isian wizard disimpan langsung ke tabel resmi (`employee_personal`, `employee_bank_accounts`, `family_members`, `educations`, `trainings`, `work_experiences`, `employee_documents`) selama status `FILLING`/`REVISION_REQUESTED` — aman karena calon tidak tampil di mana pun sampai `APPROVED`, dan hanya pemilik + reviewer yang boleh membaca.

## 7. Form onboarding (calon)

Wizard 7 langkah, **draf tersimpan per langkah** (`PUT /onboarding/me/<bagian>`), boleh keluar & lanjut, **prefill** dari file portal (boleh dikoreksi), mobile-first. Tombol **Kirim** aktif hanya bila semua wajib lengkap; ringkasan menandai yang kurang.

| Langkah | Field | Wajib |
|---|---|---|
| 1 Pribadi | nama lengkap, jenis kelamin, tempat & tgl lahir, NIK KTP (16 digit), No. KK (16 digit), agama, status nikah, alamat KTP, alamat domisili, kota asal, no. HP, foto profil 3:4 | ✔ semua |
| | NPWP (15/16 digit), BPJS Ketenagakerjaan, BPJS Kesehatan | ✔ nomor **atau** centang "belum punya" |
| 2 Kontak darurat | nama, hubungan, no. HP | ✔ |
| 3 Keluarga | pasangan (bila status nikah = menikah): nama, tgl lahir, no. HP | ✔ bila menikah |
| | anak, orang tua | opsional |
| 4 Rekening | bank, no. rekening, nama pemilik | ✔ |
| 5 Profesional | pendidikan terakhir: jenjang, sekolah, jurusan, tahun lulus | ✔ |
| | pendidikan lain, pelatihan, riwayat kerja | opsional |
| 6 Dokumen | KTP, KK, ijazah terakhir, halaman depan buku rekening | ✔ |
| | kartu NPWP / BPJS | ✔ bila nomornya diisi |
| | sertifikat, CV | opsional |
| 7 Ringkasan & kirim | pernyataan kebenaran data (centang) | ✔ |

- **PTKP tidak diisi calon** — ditetapkan reviewer saat menyetujui.
- Langkah dan field wajib bergantung pada kelompok status kepegawaian (INTERNAL / INTERNSHIP / EXTERNAL) — §17.2, ONB-D10.
- Validasi format memakai normalizer bersama `@hris/shared` (sama dengan import): NIK/KK 16 digit, NPWP 15/16 digit, HP `08…`, tanggal lahir masuk akal.
- **Revisi:** hanya bagian yang diberi catatan yang bisa diubah; catatan reviewer tampil di atas bagian itu.
- Data milik calon tidak pernah masuk log; pesan error tidak memuat nilai.

## 8. Review (SA / HR + grant)

- Daftar: Administrasi › Penerimaan Karyawan Baru, tab per status (Belum diundang, Diundang, Mengisi data, Menunggu review, Perlu revisi, Selesai, Dibatalkan), filter PT/batch.
- Halaman review: semua bagian + pratinjau dokumen (signed URL), riwayat review sebelumnya. Membuka halaman review = audit `employee.onboarding.review.read` (akses data sensitif, §4.2).
- Keputusan (`POST /onboarding/:employeeId/decision`):

| Keputusan | Wajib | Efek |
|---|---|---|
| **Setujui** | PTKP; konfirmasi data kerja (boleh diubah reviewer) | `APPROVED`, `employment_histories` `HIRED`, email login Supabase → alamat turunan NIK (§10), `accounts.login_email` = alamat turunan (bila `LOGIN_EMAIL_DOMAIN` diisi), email + notifikasi "Data Anda diterima — login dengan NIK <nomor>" |
| **Minta revisi** | catatan ≥ 1 bagian | `REVISION_REQUESTED`, bagian bertanda terbuka, email + notifikasi berisi daftar **nama bagian** (tanpa nilai) |
| **Batalkan penerimaan** | alasan | `CANCELLED`, akun dinonaktifkan (ban Supabase, D-034), dijadwalkan hapus permanen 30 hari (§11) |

- Pendaftar link publik: HR melengkapi jabatan/lokasi/atasan di dialog Setujui, NIP otomatis — §17.4.
- Reviewer **tidak mengedit** isian calon (kecuali PTKP & data kerja) — jelas siapa yang mengisi. Tidak boleh me-review data miliknya sendiri (§4.5.1).
- Notifikasi ke reviewer saat calon mengirim: SA + HR ber-grant di PT terkait (in-app + email tanpa data sensitif).

## 9. Karyawan existing (pengganti Tahap 5)

- Aksi **Undang karyawan existing** di menu Penerimaan: pilih karyawan aktif tanpa akun (satuan/massal) → isi/konfirmasi email pribadi → konfirmasi undangan (sama dengan §4 langkah 5) → antrean (§5).
- Status tetap `APPROVED` + `completion_required = true`; setelah aktivasi hanya diminta melengkapi **field wajib yang masih kosong** (wizard yang sama, prefill data yang ada) → review yang sama → `completion_required = false`.
- Selama `completion_required`, akses dikunci ke wizard seperti calon (§12), tetapi tetap tampil sebagai karyawan aktif bagi HR.

## 10. Login dengan NIK (D-048)

- **Saat disetujui** (dan untuk karyawan existing saat penyelesaian di-approve): API (service role) mengganti email user Supabase ke **alamat turunan**: `lower(nomor_induk) + "@" + LOGIN_EMAIL_DOMAIN` (mis. `25.11.acp.023@stg.login.akselerasi.invalid`), `email_confirm: true` (tanpa email ke alamat itu). `LOGIN_EMAIL_DOMAIN` **per lingkungan** (`dev-<nama>.…` lokal, `stg.…` staging, produksi sendiri) karena Auth staging dipakai bersama DB lokal & staging (D-023). Domain `.invalid` (RFC 2606) tidak pernah bisa menerima email.
- **Halaman login:** satu kolom **"NIK atau email"**. Masukan berpola nomor induk → web mengubahnya ke alamat turunan (`VITE_LOGIN_EMAIL_DOMAIN`) → `signInWithPassword` langsung ke Supabase (password tidak melewati API, D-033; rate limit Supabase tetap per IP pengguna). Masukan berpola email → login email biasa (calon sebelum disetujui, dan akun tanpa data karyawan seperti Super Admin Utama).
- **Email pribadi tidak lagi bisa dipakai login** setelah disetujui (otomatis, karena email Auth sudah diganti). Pesan gagal login tetap generik.
- **Ubah nomor induk** oleh HR → alamat turunan ikut diperbarui dalam operasi yang sama (gagal update Auth → seluruh perubahan dibatalkan).
- **Lupa password** (`POST /auth/password-reset`, publik): masukan NIK atau email → API mencari akun → bila ada, `generateLink` tipe *recovery* untuk email Auth akun itu lalu **mengirim tautan ke `personal_email`** lewat SMTP aplikasi; respons **selalu sama** ("Bila akun terdaftar, tautan dikirim") — tidak ada enumerasi. Pembatas percobaan per masukan (tabel kecil `iam.password_reset_attempts`, mis. 3/jam).
- Berlaku untuk **semua akun yang tertaut karyawan `APPROVED`** (EMPLOYEE, MANAGER, HR_ADMIN, SA yang punya data karyawan). Akun tanpa data karyawan tetap email.
- **Migrasi akun existing:** akun yang sudah tertaut karyawan (termasuk akun uji `hr/mgr/emp.arthasia@gmail.com`) dipindah ke login NIK lewat script sekali jalan (`bun run auth:migrate-login-nik`, dry-run dulu, izin pemilik projek per lingkungan). Playwright/akun uji menyesuaikan.

## 11. Pembatalan & retensi

- `CANCELLED`: akun di-ban; HR/SA bisa **memulihkan** ke status sebelumnya dalam 30 hari (audit).
- Cron harian `onboarding-maintenance`: (1) hapus **permanen** calon `CANCELLED` > 30 hari — baris karyawan & anak (CASCADE), objek dokumen & foto di Storage, akun `iam`; user Supabase Auth dihapus? **Tidak** (PLAN §3.2.7: user Auth tidak pernah dihapus) → tetap di-ban, email Auth diganti alamat anonim `deleted-<uuid>@…invalid` supaya email pribadi bisa dipakai lagi; audit tanpa nilai tetap. (2) Pengingat undangan > 14 hari (§5). (3) Proses sisa antrean undangan.
- `APPROVED` mengikuti aturan karyawan biasa (tidak pernah dihapus, hanya nonaktif — PLAN §4.5).

## 12. Akses

| Aksi | SUPER_ADMIN | HR_ADMIN | MANAGER | EMPLOYEE / calon |
|---|---|---|---|---|
| Import calon, data kerja, konfirmasi & kirim/kirim ulang undangan | ✅ semua PT | ✅ PT ditugaskan (tanpa grant) | ❌ | ❌ |
| Undang karyawan existing | ✅ | ✅ PT ditugaskan | ❌ | ❌ |
| Lihat daftar penerimaan & status | ✅ | ✅ PT ditugaskan (tanpa data sensitif) | ❌ | ❌ |
| Review: lihat isian sensitif & dokumen calon, putuskan | ✅ | 🔑 `employee.onboarding.review` (PT ditugaskan) | ❌ | ❌ |
| Isi/ubah data sensitif & dokumen **miliknya** | – | – | – | ✅ hanya saat `FILLING` / `REVISION_REQUESTED` (D-046) |
| Endpoint lain selama onboarding | – | – | – | ❌ kecuali `/me`, `/onboarding/me/*`, `/notifications/*`, unggah foto & dokumen sendiri |

- Penguncian onboarding ditegakkan **di API** (middleware akses: aktor dengan karyawan `onboarding_status ≠ APPROVED` atau `completion_required` hanya boleh endpoint daftar putih) + UI (route guard → `/onboarding`).
- Setelah `APPROVED`: role EMPLOYEE diarahkan ke **`/ess`** ("Employee Self Service — segera hadir"; diisi setelah Time Management).
- Grant baru `employee.onboarding.review`: hanya untuk HR_ADMIN (MANAGER tidak), berlaku di cakupan PT (D-040), audit beri/cabut seperti grant lain.

## 13. API (modul `employee`, kecuali disebut lain)

| Endpoint | Siapa | Fungsi |
|---|---|---|
| `POST /onboarding-batches/preview` | SA/HR | Validasi baris terpilih + usulan nomor induk, tanpa menulis |
| `POST /onboarding-batches` | SA/HR | Simpan batch (1 transaksi) + antrean undangan |
| `GET /onboarding-batches`, `GET /onboarding-batches/:id` | SA/HR | Riwayat & progres batch |
| `POST /onboarding-invitations/process` | SA/HR | Proses ≤ 10 antrean (§5) |
| `POST /onboarding/invite-existing` | SA/HR | Undang karyawan existing (§9) |
| `GET /onboarding` | SA/HR | Daftar per status/PT/batch |
| `GET /onboarding/:employeeId` | SA, HR+grant | Detail review (audit baca sensitif) |
| `POST /onboarding/:employeeId/decision` | SA, HR+grant | Setujui / minta revisi / batalkan |
| `POST /onboarding/:employeeId/resend-invitation` | SA/HR | Kirim ulang / undang |
| `POST /onboarding/:employeeId/restore` | SA/HR | Pulihkan `CANCELLED` ≤ 30 hari |
| `GET /onboarding/me`, `PUT /onboarding/me/{personal,emergency,family,bank,professional}`, `POST /onboarding/me/documents/upload-url`, `POST /onboarding/me/documents`, `DELETE /onboarding/me/documents/:id`, `POST /onboarding/me/submit` | calon (diri sendiri) | Wizard |
| `POST /auth/password-reset` (modul `iam`) | publik | Lupa password NIK/email (§10) |
| `/api/cron/onboarding-maintenance` | cron | §5, §11 |

Semua dengan Zod + OpenAPI, policy eksplisit (`onboarding.policy` di modul employee), test akses (boleh & ditolak), audit untuk aksi sensitif.

## 14. Pengujian

- **Policy (TDD, tabel):** baris matriks §12 (role × grant × status onboarding × PT).
- **Shared:** generator nomor induk (urut per PT, pola lama `9999.AAA.999` ikut dihitung, > 999), turunan alamat login, validasi field wajib & "belum punya".
- **Integration:** preview/simpan batch (cakupan PT, duplikat email/nomor, transaksi), antrean (batas per jam, gagal → `FAILED`, kirim ulang) dengan stub Admin Auth, wizard (simpan draf, kirim hanya bila lengkap, terkunci setelah kirim, revisi hanya bagian bertanda), keputusan (approve → email Auth berubah lewat stub, histories `HIRED`; revisi; batal → ban), penguncian endpoint selama onboarding, password reset tanpa enumerasi, cron retensi menghapus data & objek.
- **Web (Vitest):** stepper penerimaan, konfirmasi undangan, wizard (validasi, draf, revisi), login "NIK atau email".
- **E2E (Playwright, staging/lokal):** HR import template portal dummy → pilih → konfirmasi → (email undangan diuji dengan akun plus-addressing pengembang) → calon mengisi → HR minta revisi → calon perbaiki → HR setujui → login NIK.
- **Data uji:** template portal **dummy** (`apps/web/public/template/Template-calon-karyawan.xlsx`), tidak pernah file asli.

## 15. Rencana pengerjaan (setelah Tahap 3 CRUD Master Data)

| Bagian | Isi | Bisa dirilis sendiri? |
|---|---|---|
| a. Penerimaan & undangan | skema status + batch + antrean, nomor induk, menu Penerimaan (unggah → pilih → data kerja → konfirmasi → progres), undang existing, kirim ulang | ✔ (calon berhenti di "Mengisi data") |
| b. Wizard & dokumen | `employee_documents` + bucket, `work_experiences`, kolom "belum punya", wizard 7 langkah, penguncian akses | ✔ |
| c. Review & login NIK | grant baru, halaman review, keputusan + email, login NIK + lupa password + script migrasi akun, halaman `/ess` kosong | ✔ |
| d. Retensi & pemeliharaan | cron `onboarding-maintenance`, pemulihan, pengingat | ✔ |

## 16. Risiko & catatan

| Risiko | Mitigasi |
|---|---|
| Limit email Supabase (± 30/jam) & Gmail (± 500/hari) | Antrean + batas per jam yang bisa diatur; naikkan limit di dashboard; produksi pakai Workspace (OD-5) |
| Vercel Hobby cron 1×/hari | Pemroses dipicu halaman HR; cron hanya cadangan; Vercel Pro (OD-4) memungkinkan cron rapat — ✔ staging kini di team Pro (FND-D1, 2026-10-16) |
| Calon tidak punya NPWP/BPJS | Centang "belum punya" (tercatat, ditindaklanjuti HR) |
| Pergantian email Auth gagal saat approve | Satu operasi: gagal Auth → approve dibatalkan & bisa diulang |
| Akun uji & Playwright memakai login email | Script migrasi + pembaruan helper uji di bagian c |
| Data sensitif calon yang batal | Hapus permanen 30 hari; file portal tidak disimpan |
| Template email Supabase (undangan/reset) belum bernama Akselerasi Arthasia | Diperbarui di dashboard Supabase (izin pemilik projek) sebelum bagian a dirilis |

## 17. Link publik & profil isian per kelompok (W4 — ONB-D10–D12, desain 2026-12-21)

> Status: **desain disetujui supervisor atas nama pengguna 2026-12-21 11:4x WIB**; W4a–W4b di develop, W4c selesai lokal (2026-12-21). Keputusan: [ONB-D10](README.md#onb-d10) (profil per kelompok), [ONB-D11](README.md#onb-d11) (link publik), [ONB-D12](README.md#onb-d12) (urutan terbalik & kepegawaian eksternal). OD: ONB-OD1 (jabatan bawaan di link) — ditutup 2026-12-21 (kata pengguna): calon memilih jabatan, jabatan link = isian awal, ONB-OD2 (captcha), ONB-OD3 ("kontrak kerja") — ditutup 2026-12-21 13:55 WIB (kata pengguna): kontrak kerja = tanggal berakhir kontrak. Sumber: serah-terima `.handoff/2026-12-21-1137-supervisor-ke-HRIS-onboarding-link-publik.md`.

### 17.1 Dua cara mengundang

| Cara | Siapa mengisi data kerja | Akun dibuat | Catatan |
|---|---|---|---|
| Undang lewat email / impor (§4, ONB-D8) | HR sebelum undangan | saat disimpan HR | tidak berubah |
| **Link publik** (baru) | PT + status dari link; calon mengisi tanggal masuk (+ akhir kontrak bila eksternal); HR melengkapi sisanya saat review | saat calon mendaftar lewat link | satu link = 1 PT + 1 status kepegawaian; status lain = link lain |

### 17.2 Profil isian per kelompok (ONB-D10)

Kelompok diturunkan dari status kepegawaian calon: `EmploymentStatus.category` → `CATEGORIES_BY_GROUP` (`packages/shared/src/employee.ts`). Status **tanpa kategori** → profil INTERNAL (paling lengkap). Satu fungsi bersama `onboardingProfile(category)` di `@hris/shared` mengembalikan langkah yang tampil, field wajib (kirim & setuju), dan dokumen wajib; dipakai `onboardingCompleteness`, API simpan bagian, wizard web, dan halaman review. Berlaku untuk **semua jalur** (impor, undang email, link, mode lengkapi karyawan existing).

| Profil | Langkah | Dokumen wajib |
|---|---|---|
| INTERNAL | seperti sekarang (Pribadi, Kontak darurat, Keluarga, Rekening, Profesional, Dokumen, Ringkasan) + Kepegawaian bila daftar lewat link | `REQUIRED_DOCUMENTS` sekarang |
| INTERNSHIP | sama persis dengan INTERNAL (profil terpisah supaya bisa berbeda nanti) | sama |
| EXTERNAL (Outsourcing, Vendor) | Pribadi → Kontak darurat → Kepegawaian → Dokumen → Ringkasan | KTP saja |

Field EXTERNAL (keputusan supervisor 2026-12-21 11:4x):
- **Pribadi:** nama lengkap, jenis kelamin, tempat & tanggal lahir, NIK KTP, alamat KTP (alamat, kel., kec., kota, prov.), alamat domisili (boleh "sama dengan KTP"), no. HP, foto profil 3:4 — semua wajib. **Tidak ditanyakan:** No. KK, agama, status nikah, kota asal, suku, gol. darah, NPWP, BPJS.
- **Kontak darurat:** nama, hubungan, no. HP (wajib). Alamat KD1 dan KD2 tidak ditanyakan.
- **Kepegawaian:** §17.4. **Dokumen:** KTP (SIM & sertifikasi tidak ditampilkan). **Ringkasan:** pernyataan kebenaran data.
- **Tidak ada:** Keluarga, Rekening bank, Profesional/pendidikan.

Aturan:
- API menolak simpan bagian yang tidak berlaku untuk profil calon (422 `SECTION_NOT_APPLICABLE`); kelengkapan kirim & setuju hanya menilai bagian profil.
- Penomoran langkah wizard menghitung langkah profil ("Langkah n dari 4" untuk eksternal; ONB-D6 butir 3).
- HR mengganti status saat Setujui **hanya dalam kelompok yang sama** (mis. Outsourcing → Vendor). Ganti ke kelompok lain → 422 di `work.employmentStatusId` ("batalkan lalu undang ulang dengan status yang benar"), karena isian profil kelompok lain tidak pernah diminta wizard dan tidak bisa dibuka lewat revisi (*diubah 2026-12-21 W4a, temuan /code-review; sebelumnya: dinilai dengan profil baru + Minta revisi*). Data yang sudah ada tidak dihapus.
- Server membuang diam-diam field Pribadi/kontak darurat yang tidak ditanyakan profil (klien lama, tab basi); salinan draf perangkat untuk bagian di luar profil dibuang setelah dipulihkan.

### 17.3 Link publik (ONB-D11)

**Data (migrasi aditif, W4b):**

| Tabel / kolom | Isi |
|---|---|
| `employee.onboarding_links` | `id`, `name` (label HR), `company_id`, `employment_status_id`, `position_id` (jabatan bawaan, ONB-OD1), `default_join_date?`, `max_registrations` (wajib, 1–500), `registration_count`, `expires_at` (wajib, ≤ 90 hari), `closed_at?`, `token_hash` (SHA-256, unik; token 32 byte acak base64url hanya tampil ke HR), `created_by`, timestamps |
| `employees.onboarding_link_id` | FK nullable → penanda "Daftar lewat link" |
| `employee.onboarding_link_hits` | `key_hash` (SHA-256 dari `view-ip:`/`register-ip:`/`register-link:`), `created_at` — rate limit rute publik (pola `iam.password_reset_attempts`), dibersihkan cron > 24 jam (*W4b: menggantikan rancangan `public_hits`*) |

**HR (Penerimaan › Link pendaftaran):** buat link (PT dalam cakupan aktor, status, jabatan bawaan, tanggal masuk bawaan opsional, batas pendaftar, kedaluwarsa) → salin URL `<web>/daftar/<token>`; daftar link (terpakai/batas, status Aktif/Penuh/Kedaluwarsa/Ditutup); **Tutup link** (tidak bisa dibuka lagi; buat link baru). Akses = aturan impor calon (§12: SA semua PT, HR_ADMIN PT ditugaskan). URL hanya tampil sekali saat dibuat (DB menyimpan hash token); bila hilang, HR menutup link dan membuat yang baru.

**Calon (halaman publik `/daftar/:token`, di luar `AppLayout`):**
1. `GET /api/v1/public/onboarding-links/{token}` → nama PT, label status, tanggal masuk bawaan; 410 bila ditutup/kedaluwarsa/penuh, 404 bila token tidak dikenal (pesan sama untuk calon).
2. Form: nama lengkap, email pribadi, no. HP, tanggal masuk (prefill bawaan link), centang persetujuan pemrosesan data + isian honeypot tersembunyi.
3. `POST /api/v1/public/onboarding-links/{token}/register` → transaksi dengan **kunci baris link** (`FOR UPDATE`): cek terbuka & kuota, buat karyawan `INVITED` (PT/status/jabatan dari link, NIP kosong, `onboarding_link_id`, tanpa batch penerimaan), antrean undangan (§5, `queued_by` = pembuat link), `registration_count + 1`; lalu dicoba kirim langsung seperti ONB-D8 butir 4 — akun `iam` EMPLOYEE dibuat saat undangan terkirim (jalur undangan yang sama, *W4b*). IP klien: `x-vercel-forwarded-for` → `x-real-ip` → elemen terakhir `x-forwarded-for` (elemen pertama bisa dipalsukan klien). Token di path disamarkan di log request.
4. Respons **selalu sama** (202 "Bila data benar, tautan aktivasi dikirim ke email Anda. Bisa tiba hingga 1 jam.") — termasuk bila email sudah dipakai akun/karyawan lain (tidak ada data dibuat, tidak ada email dikirim, kuota tidak terpakai; audit tanpa email). Tidak ada enumerasi email.
5. Email undangan → atur password di `/auth/callback` (= **verifikasi email**; akun belum bisa dipakai sebelum itu) → `FILLING` → wizard profil (§17.2).

**Password:** dibuat calon di halaman atur password setelah membuka tautan email, **tidak** di halaman publik — password tidak pernah lewat API (D-033), user Auth hanya dibuat untuk email yang dikirimi undangan resmi, dan verifikasi email sekaligus terjadi. (Menyimpang dari tulisan serah-terima "email + password saat daftar"; hasil akhirnya sama — lihat ONB-D11.)

**Pengaman:**

| Ancaman | Pengaman |
|---|---|
| Akun palsu / email orang lain | Akun aktif hanya lewat tautan di email (verifikasi); pendaftar yang tidak aktivasi dalam **7 hari sejak undangan terakhir terkirim** (undangan masih antre tidak dihitung) dihapus permanen oleh `onboarding-maintenance` (karyawan, akun `iam`, antrean; user Auth di-ban + email anonim seperti ONB-D1) dan kuota link dikembalikan |
| Banjir pendaftaran | Link hanya dibuat HR; batas pendaftar + kedaluwarsa wajib; tombol Tutup; honeypot terisi → respons sama, tidak ada data; tanggal masuk hari ini −30 s.d. +180 hari (juga tanggal bawaan link). **Rate limit (keputusan supervisor atas nama pengguna 2026-12-21, ralat tinjauan W4b — vendor, karyawan & magang bisa mendaftar dari satu wifi):** (a) pendaftaran **berhasil** tidak dihitung ke batas IP — batasnya kuota link (`max_registrations`); (b) **percobaan gagal/mencurigakan** (validasi 400, isian jebakan, email terpakai) dibatasi **10/jam per IP + link** → 429 hanya untuk link itu; (c) rem kasar **100 percobaan/jam per IP** (semua percobaan); (d) lihat info link **300/jam per IP** (token 32 byte, tebak token tidak realistis). Test: 25 sukses satu IP ke 3 link lolos; 11 gagal satu IP ke satu link → 429, link lain tetap bisa |
| Bot (captcha) | **Tanpa captcha di W4** (ONB-OD2); Cloudflare Turnstile ditambahkan bila ada spam nyata (butuh akun luar = kata pengguna) |
| Kuota email Supabase | Antrean `ONBOARDING_INVITES_PER_HOUR` (25) dipakai bersama; kelebihan tetap `QUEUED` dan dikirim bertahap (pesan "hingga 1 jam"); HR melihat antrean seperti biasa |
| Email / NIK ganda | Email: lihat respons sama (butir 4) + unik `personal_email`. NIK: dicek saat simpan Pribadi (409 pesan umum, ONB-D4) dan lagi saat Setujui |
| Data masuk tanpa diperiksa | Review HR tetap wajib (§8); calon tidak tampil di mana pun sebelum `APPROVED` |
| Kebocoran data | Body rute publik tidak dicatat di log; audit `employee.onboarding.self_register` hanya `{ linkId }`; IP disimpan sebagai hash di `public_hits` saja |
| Token bocor | Hanya hash di DB; link bisa ditutup kapan saja; kedaluwarsa wajib |

### 17.4 Urutan terbalik & kepegawaian (ONB-D12)

- **Status (§3) tidak berubah:** daftar = `INVITED`, atur password = `FILLING`, lalu `SUBMITTED` → review. Tidak ada status baru; pendaftar dibedakan oleh `onboarding_link_id`.
- **Langkah Kepegawaian** (hanya pendaftar link, semua profil): PT & status dari link (terkunci, tampil saja), **jabatan** (dipilih calon dengan pencarian dari jabatan aktif unit PT link atau unit tanpa PT, D-052; isian awal = jabatan awal link; ONB-OD1 ditutup 2026-12-21), **tanggal masuk** (wajib; awal dari form daftar), dan khusus EXTERNAL **tanggal berakhir kontrak** ("kontrak kerja", ONB-OD3 dikonfirmasi pengguna 2026-12-21; wajib, ≥ tanggal masuk; tanggal mulai kontrak = tanggal masuk), disimpan ke `employees.contract_end_date` (kolom yang sudah ada; tidak memakai tabel `contract.contracts` karena jenisnya hanya PKWT/Percobaan, KTR-D2). Bagian simpan baru `PUT /onboarding/me/employment`. Kartu "Data kerja (dari HR)" (ONB-D8) **tidak** tampil bagi pendaftar link — data kerjanya belum dari HR.
- **NIP (§4.2):** pendaftar link belum punya NIP. Saat **Setujui**, NIP kosong → diusulkan otomatis dengan pola §4.2 memakai tanggal masuk final, dikunci di transaksi yang sama (baris karyawan + kunci per PT; NIP berkode PT itu milik karyawan yang pindah PT ikut dihitung), bentrok dicoba ulang sekali (pola `onboarding-invite-retry.ts`, ONB-D8). HR tetap boleh mengisi NIP manual. Berlaku juga untuk calon lain yang NIP-nya kosong (menggantikan tolakan "Isi NIP sebelum menyetujui").
- **Review (§8):** halaman review menampilkan penanda "Daftar lewat link: <nama link>"; dialog Setujui menampilkan jabatan pilihan calon (catatan "Dipilih calon; jabatan awal link: …" bila berbeda; boleh diganti, opsi = jabatan PT calon, dengan pencarian), lokasi kerja, atasan, homebase, tanggal masuk & akhir kontrak dari calon (boleh dikoreksi). Vendor penyalur tidak dicatat (belum ada kolom; di luar cakupan).
- **Revisi:** "Kepegawaian" menjadi bagian yang bisa ditandai revisi.

### 17.5 API baru (ringkas)

| Endpoint | Siapa | Fungsi |
|---|---|---|
| `GET/POST /onboarding-links`, `POST /onboarding-links/{id}/close` | SA/HR (cakupan PT) | Daftar, buat (token tampil sekali), tutup |
| `GET /public/onboarding-links/{token}`, `POST …/{token}/register` | publik (tanpa `protect`) | §17.3 |
| `PUT /onboarding/me/employment` | calon | Langkah Kepegawaian |

Galat: 400 validasi, 403/404 cakupan, 409, 410 link tidak berlaku, 422 bagian tidak berlaku / aturan, 429.

### 17.6 Fase & pengujian

| Fase | Isi | Migrasi | Test |
|---|---|---|---|
| **W4a** Profil per kelompok | `onboardingProfile`, kelengkapan kirim/setuju per profil, 422 bagian tak berlaku, wizard melompati langkah, review per profil | – | shared: tabel profil × kategori (termasuk null) × stage; api: EXTERNAL kirim lengkap tanpa rekening/keluarga, simpan Rekening eksternal 422, ganti kelompok saat Setujui; web: langkah dilompati + penomoran |
| **W4b** Link publik | tabel link + `onboarding_link_id` + `public_hits`, CRUD link HR, rute publik, halaman `/daftar/:token`, purge 7 hari | ✔ aditif | api: akses HR (SA/HR PT/HR PT lain 404/Manager 403), 410 tutup/kedaluwarsa/penuh, kuota serentak (2 daftar paralel sisa 1 → 1 berhasil), respons sama untuk email terdaftar, honeypot, 429, body tidak di log, purge + kuota kembali; web: form, galat, 390 px |
| **W4c** Kepegawaian + review | langkah Kepegawaian, `contract_end_date`, NIP otomatis saat Setujui, penanda link di review | – | api: kontrak < tanggal masuk 422, Setujui tanpa NIP → NIP terisi, bentrok dicoba ulang sekali; web: langkah per profil, dialog Setujui |

Setiap fase: suite penuh + E2E lokal desktop & 390 px + /code-review high + reviewer supervisor, commit per fase. Email sungguhan & staging di luar cakupan sampai pengguna meminta.
