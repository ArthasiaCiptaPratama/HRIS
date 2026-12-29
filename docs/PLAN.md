# PLAN — HRIS Arthasia Cipta Pratama

> **Fungsi file ini:** menjelaskan **apa** yang dibangun dan **kenapa**: tujuan, ruang lingkup, arsitektur, stack, model akses, aturan bisnis kunci, keputusan, dan roadmap per fase.
> Jika file instruksi saling bertentangan, urutan prioritasnya adalah **PLAN > PROMPT > CODEMAP > PROGRESS**. Jika kode bertentangan dengan PLAN, salah satunya diperbaiki **secara sadar** dan dicatat di log PROGRESS. Perbedaan itu tidak boleh dibiarkan.

| Metadata      | Nilai                                                                      |
| ------------- | -------------------------------------------------------------------------- |
| Versi         | 1.1                                                                        |
| Tanggal       | 2026-09-25 (revisi 2026-09-28)                                             |
| Pemilik       | Oatse                                                                      |
| Repo          | https://github.com/ArthasiaCiptaPratama/HRIS.git                           |
| Branch kerja  | `HRIS/Oatse/Linux-Windows`                                                 |
| Dasar         | Sesi grill 2026-09-25 (keputusan D-001 s.d. D-022), revisi 2026-09-28 (D-023 s.d. D-034), 2026-09-29 (D-035 s.d. D-037), 2026-09-30 (D-038 s.d. D-042), 2026-10-01 (D-043 s.d. D-049), 2026-10-02 (D-050), 2026-10-05 (D-051 s.d. D-058); keputusan berprefix fitur sesudahnya di §8 (terbaru: ESS-D1–D11 + PAY-D1–D12, PAY-D21–D24, 2026-11-30), 2026-10-07 (D-059), 2026-10-08 (D-060, D-061), 2026-10-09 (D-062 s.d. D-064) |
| File terkait  | [CODEMAP](./CODEMAP.md) · [PROGRESS](./PROGRESS.md) · [PROMPT](./PROMPT.md) |

---

## 1. Tujuan & Ruang Lingkup

### 1.1 Tujuan
Membangun HRIS internal untuk **satu grup perusahaan tambang batu bara** (multi-entitas: ACP, PNR, RCE, RDA, AU, NMA, …; banyak site — D-039; awalnya ± < 200 karyawan) yang:
1. **Terpisah jelas per domain**. Setiap domain HR adalah modul dengan batas kode dan batas data yang tegas.
2. **Scalable** dalam dua arti:
   - **Horizontal:** backend stateless, bisa berjalan di banyak instance.
   - **Bisa diekstrak:** batas modul cukup disiplin sehingga modul tertentu bisa dipecah menjadi service sendiri nanti tanpa menulis ulang.
3. **Dibangun dan dirilis bertahap**, modul demi modul.
4. **Satu repository** (monorepo) supaya setup, development, dan deployment tetap sederhana.
5. **Siap untuk aplikasi mobile.** Absensi & pengajuan dari HP memakai **PWA** di web yang sama (D-067), yang diperluas menjadi **Portal Karyawan** (absen, pengajuan, slip gaji, profil — [ESS-D1](features/ess/README.md#ess-d1)); app Flutter `Arthasia-Mobile` (API yang sama) mengikuti per fase.

### 1.2 Modul (Ruang Lingkup v1)

| Modul          | Ringkasan                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `iam`          | Akun (terhubung ke Supabase Auth), role, Super Admin Utama, grant izin per akun.                      |
| `organization` | Perusahaan dalam grup (entitas, D-039), profil perusahaan, pengaturan sistem, departemen, jabatan, status kepegawaian, grade, lokasi kerja (geofence), hari libur. |
| `employee`     | Data induk karyawan, atasan langsung (`manager_id`), data sensitif, rekening, keluarga, pendidikan, pelatihan, dokumen, kontak darurat, riwayat, import CSV/Excel. |
| `attendance`   | Shift, **roster tambang** (pola siklus, crew, grid, import, tukar shift — D-069), absen PWA (geofence + selfie + waktu server), approval setiap hari absen (D-068), koreksi absensi, lembur, penutupan periode absensi + surat pernyataan (D-071). |
| `leave`        | Cuti tahunan (jatah Januari + prorata, sisa s.d. 31 Maret, hutang cuti — D-072, hold) dan izin/sakit (melahirkan, menikah, duka, sakit, dll.). |
| `approval`     | Mesin approval paralel yang dipakai attendance dan leave.                                             |
| `contract`     | Jenis kontrak, kontrak kerja, perpanjangan, terminasi, pengingat habis kontrak.                       |
| `payroll`      | **Slip gaji dari impor per periode** + kompensasi (jalur pertama, [PAY-D1](features/payroll/README.md#pay-d1)); lalu komponen & struktur gaji, periode, BPJS, PPh 21 (TER), lock (Fase 8). |
| `request` (rencana) | Pengajuan karyawan non-TM di Portal Karyawan: **reimbursement** multi-item + bukti, **form administrasi** ([ESS-D2/D4](features/ess/README.md#keputusan)). |
| `notification` | Notifikasi in-app dan email.                                                                          |
| `audit` (core) | Audit log untuk semua aksi sensitif.                                                                  |

### 1.3 Di Luar Ruang Lingkup v1 (Backlog)
- Aplikasi mobile **native** (projek terpisah; backend v1 sudah menyiapkan API-nya). Absensi dari HP v1 = PWA (D-067).
- MFA untuk akun SUPER_ADMIN/HR_ADMIN.
- Notifikasi WhatsApp.
- Pencocokan wajah otomatis (face recognition) pada selfie absensi.
- Approval berjenjang lebih dari satu atasan.
- Role builder dinamis (role/izin dibuat dari UI). **Ditolak** untuk v1; role dan izin didefinisikan di kode.
- ~~Penilaian kinerja~~, training, integrasi bank, pelaporan pajak otomatis ke DJP. *(Penilaian kinerja ditarik ke Rilis 1: [PK-D1](features/penilaian-kinerja/README.md#keputusan) diratifikasi pengguna 2026-12-10.)*
- **Pengajuan kasbon/pinjaman** karyawan ([ESS-D7](features/ess/README.md#ess-d7); sekarang hanya cicilan kasbon dari impor Kompensasi yang tampil), formulir 1721-A1, OCR/cek ganda struk reimbursement, batas reimbursement per grade.
- **Hitung payroll otomatis** (BPJS, PPh 21 TER, D-012) tetap Fase 8, ditunda sadar oleh [PAY-D1](features/payroll/README.md#pay-d1) (slip impor dulu).
- ~~Rekrutmen~~ → dibuka atas permintaan pengguna 2026-11-24 sebagai modul `recruitment` (Talent Acquisition), dikerjakan setelah Paket 1 EMP-D8 di balik saklar ([REC-D5](features/recruitment/README.md#rec-d5)).
- ~~Penilaian kinerja~~ → dibuka dengan alur lengkap (draf HR → Penilai → Superior, hasil ke karyawan; Rilis 1 web/PWA saja), ratifikasi pemilik projek lewat Oatse, 2026-12-10 ([PK-D8](features/penilaian-kinerja/README.md#pk-d8)).

---

## 2. Tech Stack

| Lapisan                  | Teknologi                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| Bahasa                   | **TypeScript** (backend & frontend)                                                         |
| Runtime backend          | **Bun** (runtime, package manager, workspaces, test runner)                                  |
| Web framework            | **Hono** + **`@hono/zod-openapi`** (route + validasi + dokumen OpenAPI dari satu skema)      |
| Validasi                 | **Zod** (request, response, env, DTO bersama FE/BE)                                          |
| ORM                      | **Prisma 7**: generator `prisma-client` (`runtime = "bun"`), skema multi-file, multi-schema Postgres, driver adapter |
| Database                 | **PostgreSQL** (lokal: container Docker, versi major = project Supabase, saat ini diperkirakan 17; staging & produksi: Supabase project) |
| Auth                     | **Supabase Auth** (email + password, undangan, self sign-up nonaktif); development lokal memakai project **staging** |
| File storage             | **Supabase Storage** (bucket private + signed URL); development lokal memakai project **staging** |
| Frontend                 | **React + Vite + TypeScript**, SPA                                                           |
| UI                       | **Tailwind CSS** + **shadcn/ui**                                                             |
| Data & form (FE)         | **TanStack Query**, **TanStack Table**, **React Router**, **React Hook Form + Zod**          |
| Hosting                  | **Vercel**: project `web` (statis) dan `api` (Vercel Functions, Bun runtime)                |
| Tugas terjadwal          | **Vercel Cron Jobs**                                                                        |
| Email                    | **SMTP Google Workspace kantor** (`smtp.gmail.com`, D-025) untuk email aplikasi dan sebagai SMTP Supabase Auth (staging & produksi). Akun pengirim: OD-5 |
| Container                | **Docker**: hanya development lokal (PostgreSQL via `docker-compose.yml`) + `Dockerfile` api sebagai jalan keluar dari Vercel |
| Lint & format            | **Biome**                                                                                   |
| Batas modul              | **dependency-cruiser** (dicek di CI)                                                        |
| Test                     | **bun test** (api), **Vitest** + Testing Library (web), **Playwright** (E2E)                |
| CI                       | **GitHub Actions**                                                                          |

**Tidak dipakai:** Drizzle ORM (diganti Prisma), microservice terpisah per domain (diganti modular monolith), Docker di produksi, Supabase CLI lokal (diganti PostgreSQL lokal, D-023).

---

## 3. Arsitektur

### 3.1 Gambaran

```
     Browser (React SPA)                    Mobile app (nanti, repo terpisah)
            │                                            │
            │ HTTPS + Bearer JWT Supabase                │
            ▼                                            ▼
 ┌──────────────────────────────────────────────────────────────────┐
 │  apps/api — Bun + Hono (modular monolith) di Vercel Functions   │
 │                                                                  │
 │  core: verifikasi JWT · RBAC + grant · error · audit · storage   │
 │  ┌─────┐ ┌────────────┐ ┌────────┐ ┌──────────┐ ┌─────┐          │
 │  │ iam │ │organization│ │employee│ │attendance│ │leave│ ...      │
 │  └─────┘ └────────────┘ └────────┘ └──────────┘ └─────┘          │
 │  jobs: endpoint Vercel Cron                                      │
 └───────────────┬──────────────────────────────┬───────────────────┘
                 │ Prisma (transaction pooler)  │ Supabase Admin API
                 ▼                              ▼
 ┌──────────────────────────────────────────────────────────────────┐
 │ Supabase: PostgreSQL (1 skema per modul) · Auth · Storage        │
 └──────────────────────────────────────────────────────────────────┘
```

Diagram di atas menggambarkan staging & produksi. Di lokal, database diganti PostgreSQL di Docker, sedangkan Auth & Storage tetap ke Supabase staging (lihat §3.3, D-023).

- **Frontend login langsung ke Supabase Auth** lewat `supabase-js`, lalu mengirim access token sebagai `Authorization: Bearer <jwt>` ke API.
- **API memverifikasi JWT Supabase** (via JWKS), lalu memuat role & grant pengguna **dari database pada setiap request**. Role tidak disimpan di claim JWT, supaya pencabutan akses langsung berlaku.
- **API netral terhadap client:** REST berversi (`/api/v1`), token Bearer, dan tidak ada logika bisnis yang hanya ada di frontend.

### 3.2 Aturan Batas Modul
1. **Satu skema Postgres per modul:** `iam`, `organization`, `employee`, `attendance`, `leave`, `approval`, `contract`, `payroll`, `notification`, `audit`. Skema `public` tidak dipakai untuk data aplikasi.
2. **Modul inti** = `employee` dan `organization`. Modul lain **boleh** punya foreign key ke tabel modul inti.
3. Modul **non-inti tidak boleh saling FK**. Referensi disimpan sebagai UUID biasa.
4. **Membaca/menulis tabel milik modul lain dilarang**, termasuk lewat relasi Prisma (`include`) walaupun ada FK. FK hanya penjaga integritas, bukan jalan pintas query.
5. Modul lain hanya boleh meng-import **`modules/<modul>/index.ts`** (interface publik). Aturan ini ditegakkan oleh **dependency-cruiser** di CI.
6. Data yang harus "membeku" (mis. jabatan dan nominal di slip gaji) disimpan sebagai **snapshot** di modul yang membutuhkan.
7. **Prisma tidak pernah mengelola skema milik Supabase** (`auth`, `storage`, dll.). Referensi ke `auth.users` disimpan sebagai UUID (`auth_user_id`). **Tidak ada FK ke `auth.users`**, karena database lokal tidak punya skema `auth` (D-023); keterkaitan dijaga oleh API: user Supabase Auth **tidak pernah dihapus**, hanya dinonaktifkan (ban via Admin API), dan API menolak JWT yang tidak punya akun aktif di DB.
8. **Skema modul tidak pernah ditambahkan ke *Exposed schemas* Data API Supabase.** Data aplikasi hanya diakses lewat API kita, bukan lewat PostgREST/anon key.
9. **Migrasi harus bisa jalan di PostgreSQL polos** (lokal & CI) sekaligus di Supabase: tidak bergantung pada objek milik Supabase dan tidak memakai `CREATE EXTENSION` (`gen_random_uuid()` sudah bawaan Postgres).

### 3.3 Environment

| Environment    | Database/Auth/Storage              | Frontend & API                        | Dipicu oleh                         |
| -------------- | ---------------------------------- | ------------------------------------- | ----------------------------------- |
| **Lokal**      | DB: PostgreSQL (Docker, versi = Supabase). Auth & Storage: Supabase project **staging** | `bun run dev`                         | –                                   |
| **Staging**    | Supabase project **staging**       | Vercel project staging `hris-staging-web` & `hris-staging-api` (deployment *production* project staging, D-036) | Push ke `HRIS/debug/fe-be`          |
| **Produksi**   | Supabase project **produksi** (region `ap-southeast-1` Singapura) | Vercel **Production** | Merge ke `main`                     |

Catatan untuk development lokal (D-023):
- Database lokal hanya berisi skema aplikasi (tanpa skema `auth`/`storage`). Versi major PostgreSQL **disamakan dengan project Supabase** (dicek saat project dibuat di Fase 1) dan container memakai `TZ=UTC`.
- Login dan upload saat develop memakai Supabase **staging** (butuh internet). Akun di DB lokal menunjuk `auth_user_id` user staging. Setiap developer menjalankan `bootstrap:super-admin` ke DB lokal; script **mencari user Auth berdasarkan email dan membuatnya jika belum ada**, jadi aman dijalankan ulang ke DB mana pun.
- Satu Auth staging dipakai bersama oleh DB lokal semua developer dan DB staging. Supaya email tidak bentrok antar-environment, akun uji memakai **plus-addressing** milik developer dengan penanda environment, mis. `nama+dev-budi@gmail.com` (lokal) dan `nama+stg-budi@gmail.com` (staging). Alamat fiktif tidak dipakai karena email yang memantul bisa membuat Google membatasi akun pengirim.
- *Redirect URLs* Auth staging mengizinkan `http://localhost:5173` selain URL web staging (`https://hris-staging-web.vercel.app/**`), supaya link undangan & reset password bisa kembali ke web lokal.
- File dari development lokal disimpan di bucket staging dengan prefix `dev/<nama-developer>/` supaya tidak bercampur dengan data uji staging.
- Email **aplikasi** (notifikasi) di lokal tidak dikirim, hanya dicatat ke log (tanpa data sensitif), untuk menghemat kuota harian akun pengirim. Email **Auth** (undangan/reset) tetap dikirim sungguhan oleh Supabase staging lewat SMTP Google Workspace.
- Vercel Cron tidak berjalan di lokal. Job dipicu manual dengan memanggil `/api/cron/<job>` memakai header `Authorization: Bearer ${CRON_SECRET}`.
- Test integration memakai PostgreSQL lokal dan verifier auth pengganti, tanpa memanggil Supabase.

Catatan untuk Vercel:
- Runtime API memakai **transaction pooler** Supabase (port 6543). Migrasi memakai **koneksi direct/session** (port 5432).
- Region function diset ke **Singapura (`sin1`)**.
- Upload selfie dan dokumen dilakukan **langsung dari browser ke Supabase Storage** memakai signed upload URL dari API, jadi file tidak melewati function.
- Bun runtime di Vercel masih **Public Beta**. Kode api tidak boleh memakai API khusus Vercel di logika bisnis, dan `Dockerfile` api tetap dirawat supaya bisa pindah ke VPS.
- **Staging (D-036):** project `hris-staging-api` & `hris-staging-web` di team Vercel **Pro "Arthasia Akselerasi"** (FND-D1, pindah 2026-10-16 dari akun pribadi `oatse` Hobby), dideploy oleh GitHub Actions lewat Vercel CLI setelah migrasi. Api dibundel `bun build` (`hono` external) ke `apps/api/dist/index.js` sebelum diunggah; builder Vercel tidak mengompilasi TS per file.
- Paket Vercel **Hobby hanya untuk non-komersial**. Sebelum ada data karyawan sungguhan, projek harus berada di **akun/team milik kantor dengan paket berbayar** (lihat OD-4). ✔ Vercel sudah di team Pro kantor (FND-D1); ✔ Supabase produksi = `Arthasia Main Database`, organisasi `Work` paket Pro (FND-D2, 2026-12-28).

---

## 4. Model Akses

### 4.1 Role

| Role            | Ringkasan                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| **SUPER_ADMIN** | Akses **penuh**: akses sistem, kebijakan HR, dan operasional. Melihat & mengisi nominal gaji semua PT (HR_ADMIN hanya dengan grant terbatas: KTR-D13 upah THL, [PAY-D2](features/payroll/README.md#pay-d2) slip gaji). |
| ↳ **Utama**     | Penanda pada **tepat satu** akun SUPER_ADMIN. Punya 4 hak eksklusif (lihat 4.4).                      |
| **HR_ADMIN**    | Operator administrasi seluruh perusahaan. Data sensitif hanya dengan grant. Bisa dibatasi "Tanpa akses karyawan Head Office" ([IAM-D3](features/iam/README.md#keputusan)). |
| **HR_PERSONNEL** | "HR Kepegawaian" ([IAM-D1](features/iam/README.md#keputusan), 2026-10-23): hanya **melihat data kerja** karyawan di PT yang ditugaskan; tanpa data pribadi/rekening/dokumen (izin sensitif tidak bisa di-grant), tanpa aksi, modul lain tertutup. |
| **MANAGER**     | Pemilik operasional **tim sendiri** (bawahan langsung). Data sensitif tim hanya dengan grant.         |
| **EMPLOYEE**    | Karyawan biasa (tanpa hak administrasi).                                                             |

- **Satu akun tepat satu role** (D-028): staf HR ber-role `HR_ADMIN`, atasan ber-role `MANAGER`.
- **Hak layanan diri** (absen, ajukan cuti/koreksi/lembur, lihat slip & data sendiri, ubah data diri terbatas) melekat pada **akun yang terhubung ke data karyawan**, apa pun role-nya. Karena itu HR_ADMIN/MANAGER tetap bisa absen & cuti, sedangkan SUPER_ADMIN tanpa data karyawan tidak (tanda \* di §4.3).
- Role **tetap di kode**. SUPER_ADMIN hanya memberi/mencabut role, tidak membuat role baru.
- **Tim MANAGER** = karyawan yang `manager_id`-nya menunjuk ke dia (satu tingkat). `manager_id` menunjuk ke karyawan aktif mana pun — otomatis pemegang pos tepat di atasnya di bagan ([ORG-D9](features/organisasi/README.md#org-d9), menggantikan syarat lama "akun MANAGER/SUPER_ADMIN"). Atasan ber-akun role apa pun memutuskan langkah "Atasan" bawahan langsungnya; hak tim lain tetap MANAGER.
- Akun SUPER_ADMIN **boleh tanpa data karyawan** (tidak bisa absen, cuti, atau punya slip).

### 4.2 Grant Izin Per Akun
SUPER_ADMIN bisa memberi izin tambahan ke akun **HR_ADMIN** atau **MANAGER** dari daftar tetap berikut:

| Kode izin                        | Artinya                                                                          | Bisa diberikan ke     |
| -------------------------------- | -------------------------------------------------------------------------------- | --------------------- |
| `employee.personal.read`         | Lihat NIK KTP, NPWP, no. KK, tempat/tgl lahir, kota asal, alamat KTP & domisili, status nikah, agama, tanggungan (PTKP), nomor BPJS TK & Kesehatan (D-041), data keluarga | HR_ADMIN, MANAGER     |
| `employee.personal.write`        | Ubah data di atas                                                                | HR_ADMIN, MANAGER     |
| `employee.bank.read`             | Lihat nomor rekening                                                             | HR_ADMIN, MANAGER     |
| `employee.bank.write`            | Ubah nomor rekening                                                              | HR_ADMIN, MANAGER     |
| `employee.documents.read`        | Lihat dokumen karyawan                                                           | HR_ADMIN, MANAGER     |
| `employee.documents.write`       | Unggah/hapus dokumen karyawan                                                    | HR_ADMIN, MANAGER     |
| `contract.manage`                | Buat, perpanjang, terminasi kontrak (daftar akan habis tanpa grant, KTR-D11)       | HR_ADMIN              |
| `payroll.period.prepare`         | Menutup periode absensi & menandai input payroll siap (**tanpa** melihat nominal) | HR_ADMIN              |
| `payroll.payslip.manage` (rencana E1) | Kelola **slip gaji impor** di PT yang ditugaskan: buat periode, unduh tabel massal, unggah, pratinjau (lihat nominal), terbitkan, revisi ([PAY-D2](features/payroll/README.md#pay-d2)) | HR_ADMIN              |
| `employee.onboarding.review`     | Lihat data sensitif & dokumen calon/karyawan yang sedang onboarding, lalu setujui / minta revisi / batalkan (D-047) | HR_ADMIN              |
| `employee.changes.review`        | Setujui/tolak pengajuan perubahan data karyawan di PT yang ditugaskan; bagian sensitif tetap butuh grant lihat & ubah bagian itu (D-054, Arsip 1c) | HR_ADMIN              |
| `asset.manage`                   | Kelola aset per unit & pembagian APD di PT yang ditugaskan: tambah/ubah aset, serah-terima, pengembalian, tandai hilang, BAST, harga aset (ARS-D3) | HR_ADMIN              |
| `employee.discipline.read`       | Lihat surat peringatan karyawan di PT yang ditugaskan (aktif + riwayat; tanpa draft) termasuk scan `WARNING_LETTER` (ARS-D13/D14) | HR_ADMIN              |
| `employee.discipline.write`      | Buat, terbitkan & cabut surat peringatan, unggah scan, kelola jenis pelanggaran di PT yang ditugaskan (ARS-D10/D14) | HR_ADMIN              |
| `org.structure.manage`           | Ubah bagan organisasi lewat mode edit (pos, atasan, slot, jabatan baru, penempatan) dan zona HO/Site unit di PT yang ditugaskan; pos/unit korporat & Direksi tetap SA (ORG-D2/D3/D5) | HR_ADMIN              |

Sifat grant:
- **Cakupan:** untuk HR_ADMIN berlaku atas **semua karyawan**; untuk MANAGER hanya atas **timnya**.
- **Masa berlaku opsional.** Grant mati otomatis setelah lewat.
- **Alasan** disimpan (opsional diisi di UI).
- **Bisa dicabut kapan saja** dan langsung berlaku di request berikutnya.
- Pemberian, pencabutan, dan **setiap akses data sensitif** tercatat di audit log.
- **Data gaji pada dasarnya tidak bisa di-grant**; gaji milik SUPER_ADMIN. **Pengecualian yang diputus pengguna:** (1) KTR-D13: upah harian THL (Harian Lepas) boleh dilihat & diisi HR_ADMIN ber-grant `labor.cost.read` di PT yang ditugaskan; (2) [PAY-D2](features/payroll/README.md#pay-d2) (2026-11-30): nominal **slip gaji impor** boleh dilihat & dikelola HR_ADMIN ber-grant `payroll.payslip.manage` di PT yang ditugaskan. Struktur gaji & hitung payroll Fase 8 tetap hanya SUPER_ADMIN.

### 4.3 Matriks Akses

Keterangan: ✅ boleh · 👁 lihat saja · 🔑 butuh grant · ❌ tidak · "tim" = bawahan langsung · "sendiri" = data milik akun itu

**HR_PERSONNEL (IAM-D1)** tidak diberi kolom sendiri: sama dengan ❌ di seluruh matriks, **kecuali** 👁 data kerja karyawan (Data Karyawan Aktif & Tidak Aktif, detail tab Kepegawaian + Riwayat, struktur organisasi) di PT yang ditugaskan, plus hak layanan diri bila akunnya tertaut data karyawan. Daftar endpoint yang diizinkan diuji di `apps/api/tests/integration/iam/hr-personnel.test.ts`.

| Area / Aksi | SUPER_ADMIN | HR_ADMIN | MANAGER | EMPLOYEE |
|---|---|---|---|---|
| **Akun & sistem** | | | | |
| Kelola role SUPER_ADMIN & status Utama | hanya Utama | ❌ | ❌ | ❌ |
| Beri/cabut role HR_ADMIN & MANAGER, beri/cabut grant | ✅ | ❌ | ❌ | ❌ |
| Undang akun karyawan, nonaktifkan akun | ✅ | ✅ | ❌ | ❌ |
| Pengaturan sistem, profil perusahaan, audit log | ✅ | ❌ | ❌ | ❌ |
| Kelola perusahaan dalam grup & penugasan PT ke akun HR_ADMIN (D-039, D-040) | ✅ | ❌ | ❌ | ❌ |
| Direktori karyawan (struktur, pencarian) per perusahaan (D-040) | ✅ semua PT | 👁 PT ditugaskan | 👁 PT sendiri | 👁 PT sendiri |
| **Kebijakan (policy)** | | | | |
| Struktur organisasi: perusahaan, unit organisasi (direktorat/divisi/departemen/seksi, D-050), jabatan + level, status, grade, lokasi & geofence — tambah/ubah/arsip/hapus/gabungkan (D-049) | ✅ | 👁 (+ tambah baru lewat import, D-042) | 👁 | 👁 |
| Pos jabatan (atasan, atasan fungsional, slot), PT pemilik unit, sinkron atasan otomatis (D-051–D-053) | ✅ | 👁 | ❌ | ❌ |
| Bagan organisasi per PT (kanvas; kolom direktori; pemegang pos korporat terlihat lintas PT) (D-051) | ✅ semua PT | 👁 PT ditugaskan | 👁 PT sendiri | 👁 PT sendiri |
| Kalender libur | ✅ | 👁 | 👁 | 👁 |
| Template shift & jam kerja, toleransi telat | ✅ | ✅ PT ditugaskan (D-069) | 👁 | ❌ |
| Pola roster, crew & anggota, grid roster, import Excel roster (D-069) | ✅ | ✅ PT ditugaskan | 👁 tim | 👁 roster sendiri |
| Master Cuti per tahun (kuota) (D-072) | ✅ | 👁 | 👁 | 👁 |
| Jenis cuti/izin, kuota, akrual, carry-over | ✅ | 👁 | 👁 | 👁 |
| Aturan lembur | ✅ | 👁 | 👁 | 👁 |
| Definisi komponen gaji, tarif BPJS/PPh 21/PTKP | ✅ | ❌ | ❌ | ❌ |
| **Karyawan** | | | | |
| Direktori (nama, jabatan, departemen, email kantor) | ✅ | ✅ | 👁 | 👁 |
| Dashboard agregat karyawan (jumlah per kategori, lokasi, departemen, jabatan, tahun masuk, pendidikan; pivot bebas atur D-065; tanpa data per orang) | ✅ semua PT | ✅ PT ditugaskan (D-040) | ❌ (sapaan) | ❌ (sapaan) |
| Pivot dashboard dimensi pribadi (agama, status nikah, umur — jumlah saja, D-065) | ✅ | 🔑 `employee.personal.read` | ❌ | ❌ |
| Susunan widget Dashboard milik sendiri (D-065) | ✅ | ✅ | ❌ | ❌ |
| Data kerja (jabatan, tgl masuk, status, atasan, homebase/POH EMP-D6) | ✅ | ✅ | 👁 tim | 👁 sendiri |
| Riwayat perubahan data per field (EMP-D5): nilai pribadi/rekening hanya bagi yang boleh membaca bagian itu, lainnya "field diubah" | ✅ | ✅ (nilai sensitif 🔑) | 👁 tim (tanpa nilai sensitif) | 👁 sendiri |
| Tambah/ubah/nonaktifkan karyawan, tempatkan jabatan, isi `manager_id` | ✅ | ✅ | ❌ | ❌ |
| Data pribadi sensitif (NIK, NPWP, KK, alamat, PTKP) | ✅ | 🔑 | 🔑 tim | 👁 sendiri |
| Rekening bank | ✅ | 🔑 | 🔑 tim | 👁 sendiri |
| Dokumen karyawan | ✅ | 🔑 | 🔑 tim | ✅ sendiri |
| Ubah data diri sendiri: no. HP, alamat domisili, kontak darurat, foto | ✅ | ✅ | ✅ | ✅ |
| Import karyawan (CSV/Excel) (D-042) | ✅ | ✅ PT sendiri; kolom sensitif hanya dengan grant `*.write` | ❌ | ❌ |
| Penerimaan karyawan baru: import calon, kirim undangan, undang karyawan existing (D-045) | ✅ | ✅ PT sendiri | ❌ | ❌ |
| Review & keputusan data onboarding (D-045, D-047) | ✅ | 🔑 `employee.onboarding.review` (PT sendiri) | ❌ | ❌ |
| Setujui pengajuan perubahan data diri (D-054) | ✅ | 🔑 `employee.changes.review` (PT sendiri) + grant bagian sensitif | ❌ | ❌ (mengajukan untuk diri sendiri) |
| Lihat aset & pembagian APD (ARS-D3) | ✅ | ✅ PT sendiri (harga hanya ber-grant) | 👁 tim, tanpa harga | 👁 milik sendiri, tanpa harga |
| Kelola aset, serah-terima, pengembalian, APD, BAST (ARS-D3) | ✅ | 🔑 `asset.manage` (PT sendiri) | ❌ | ✅ konfirmasi terima milik sendiri |
| Ubah bagan organisasi: mode edit, pos, atasan, penempatan (ORG-D2) | ✅ | 🔑 `org.structure.manage` (PT sendiri; korporat & Direksi ❌) | 👁 | 👁 |
| Ubah zona HO/Site unit organisasi (ORG-D5) | ✅ | 🔑 `org.structure.manage` (unit PT sendiri; unit korporat ❌) | ❌ | ❌ |
| Lihat surat peringatan (aktif + riwayat; draft hanya penulis) (ARS-D13) | ✅ | 🔑 `employee.discipline.read`/`.write` (PT sendiri) | 👁 tim (tanpa alasan eskalasi & bukti) | 👁 milik sendiri |
| Buat, terbitkan, cabut SP; jenis pelanggaran (ARS-D10/D12) | ✅ (+ masa berlaku bawaan, ARS-D8) | 🔑 `employee.discipline.write` (PT sendiri) | ✅ "Sudah disampaikan" (tim) | ✅ "Sudah menerima" milik sendiri |
| Isi data pribadi, keluarga, rekening, pendidikan & dokumen **milik sendiri** saat onboarding (D-046) | – | – | – | ✅ hanya saat status mengisi / perlu revisi |
| Laporan (headcount & turnover, dokumen kedaluwarsa, kelengkapan data, SP aktif; ekspor Excel) (ARS-D16) | ✅ | ✅ PT ditugaskan (daftar per orang jenis sensitif butuh grant terkait) | ❌ | ❌ |
| **Kontrak** | | | | |
| Kelola kontrak (isi tahap, perpanjang, jadikan Karyawan Tetap, akhiri) | ✅ | 🔑 | ❌ | ❌ |
| Lihat daftar "Kontrak akan habis" & terima pengingat kontrak (KTR-D11) | ✅ | ✅ PT ditugaskan | ❌ (atasan langsung hanya menerima pengingat bawahannya) | ❌ |
| Lihat & isi upah harian THL, kolom rupiah rekap kehadiran & upah THL (KTR-D13) | ✅ | 🔑 `labor.cost.read` | ❌ | ❌ |
| Lihat hari hadir THL, tanda "Mendekati batas"/"Wajib diangkat PKWTT" & terima notifikasinya (KTR-D8) | ✅ | ✅ PT ditugaskan | ❌ (atasan langsung hanya menerima notifikasi bawahannya) | ❌ |
| Lihat kontrak sendiri | ✅ | ✅ | ✅ | ✅ |
| **Absensi** | | | | |
| Absen (clock-in/out) | ✅* | ✅ | ✅ | ✅ |
| Lihat absensi & foto selfie | ✅ semua | ✅ semua | 👁 tim | 👁 sendiri |
| Tugaskan shift/jadwal ke karyawan | ✅ | ✅ | ✅ tim | ❌ |
| Tandai "boleh absen di luar lokasi" | ✅ | ✅ | ❌ | ❌ |
| Keputusan hari absen (masuk + pulang) (D-068) | override | ✅ (paralel) | ✅ tim (paralel) | ❌ |
| Ajukan perubahan / tukar shift roster (D-069) | ✅* | ✅ | ✅ (sendiri & atas nama tim) | ✅ sendiri |
| Keputusan perubahan / tukar shift (D-069) | override | ✅ | ✅ tim | ✅ persetujuan rekan yang ditukar |
| Surat pernyataan absensi untuk hari ALPHA (D-071) | 👁 semua | 👁 | 👁 tim | ✅ buat sendiri |
| Ajukan koreksi absensi / lembur | ✅* | ✅ | ✅ | ✅ |
| Keputusan koreksi absensi | override | ✅ validasi administrasi | ✅ approval utama (tim) | ❌ |
| Keputusan lembur | override | ❌ | ✅ (tim) | ❌ |
| Tutup periode absensi | ✅ | 🔑 `payroll.period.prepare` | ❌ | ❌ |
| **Cuti & izin** | | | | |
| Ajukan / batalkan pengajuan sendiri | ✅* | ✅ | ✅ | ✅ |
| Lihat saldo | ✅ semua | ✅ semua | 👁 tim | 👁 sendiri |
| Keputusan cuti tahunan & izin | override | ✅ validasi administrasi | ✅ approval utama (tim) | ❌ |
| Penyesuaian saldo individual | ✅ | ✅ | ❌ | ❌ |
| **Payroll** | | | | |
| Nominal & struktur gaji per karyawan (kecuali upah harian THL, KTR-D13) | ✅ | ❌ | ❌ | ❌ |
| Hitung, review, lock payroll (Fase 8) | ✅ | ❌ | ❌ | ❌ |
| Slip gaji impor: buat periode, unggah tabel massal, pratinjau, terbitkan, revisi ([PAY-D1/D4](features/payroll/README.md#keputusan)) | ✅ | 🔑 `payroll.payslip.manage` (PT ditugaskan) | ❌ | ❌ |
| Lihat slip gaji karyawan lain | ✅ | 🔑 `payroll.payslip.manage` (PT ditugaskan) | ❌ | ❌ |
| Lihat & unduh slip gaji + kompensasi sendiri (PDF bersandi, diaudit; PAY-D5) | ✅* | ✅ | ✅ | ✅ |
| **Pengajuan Portal Karyawan (rencana, [ESS](features/ess/design.md#10-akses-tambahan-plan-43))** | | | | |
| Ajukan reimbursement & form administrasi sendiri | ✅* | ✅ | ✅ | ✅ |
| Keputusan reimbursement (Atasan → HR) & tandai Dibayar (ESS-D3) | override + Dibayar | ✅ langkah HR + Dibayar, PT ditugaskan | ✅ langkah Atasan (tim) | ❌ |
| Proses form administrasi: Selesai / Ditolak (ESS-D4; HR_PERSONNEL PT juga boleh) | ✅ | ✅ PT ditugaskan | ❌ | ❌ |

\* jika akun terhubung ke data karyawan.

**Cakupan perusahaan (D-040):** setiap baris "Karyawan", "Kontrak", "Absensi", dan "Cuti" untuk HR_ADMIN hanya berlaku atas karyawan di **perusahaan yang ditugaskan ke akunnya**; grant HR juga hanya berlaku di cakupan itu. SUPER_ADMIN atas semua perusahaan; MANAGER tetap atas timnya; EMPLOYEE atas dirinya.

### 4.4 Super Admin Utama
- **Tepat satu** akun SUPER_ADMIN berstatus Utama pada setiap saat.
- **Hak eksklusif Utama:** (1) memberi role SUPER_ADMIN, (2) mencabut role SUPER_ADMIN, (3) menyerahkan status Utama ke SUPER_ADMIN lain (wajib konfirmasi password; setelahnya ia menjadi SUPER_ADMIN biasa). (4) Akun Utama **tidak bisa** dinonaktifkan atau diubah oleh akun lain.
- SUPER_ADMIN non-Utama punya **semua hak lain**, termasuk melihat nominal gaji semua orang (termasuk gaji Utama).
- Akun Utama pertama dibuat lewat **script bootstrap** saat instalasi. Tidak ada halaman pendaftaran admin.
- **Pemulihan** jika akun Utama hilang total: script manual oleh developer di server yang memindahkan status Utama ke SUPER_ADMIN lain. Script tercatat di audit dan didokumentasikan di runbook. Tidak bisa dilakukan dari aplikasi.
- Sistem **menolak** aksi apa pun yang membuat jumlah SUPER_ADMIN aktif menjadi nol.
- Setiap perubahan role SUPER_ADMIN atau status Utama → audit log + notifikasi ke semua SUPER_ADMIN.

### 4.5 Aturan Umum Akses
1. **Tidak ada yang bisa memutuskan pengajuannya sendiri.**
2. Karyawan nonaktif (resign/PHK) **tidak bisa login**. Datanya tetap disimpan untuk arsip.
3. Semua aksi atas data sensitif dan payroll **tercatat di audit log**.
4. Data sensitif **tidak pernah** ditulis ke log aplikasi atau dikirim lewat email.

---

## 5. Aturan Bisnis Kunci

### 5.1 Akun Karyawan
1. HR_ADMIN/SUPER_ADMIN membuat data karyawan.
2. API (pakai service role key Supabase) mengirim **undangan email**.
3. Karyawan mengatur password sendiri.
4. `auth_user_id` terhubung ke data karyawan.

**Self sign-up dinonaktifkan.** Metode login v1: **email + password**.

### 5.2 Approval

| Jenis pengajuan               | Pihak yang memutuskan                            | Mode         |
| ----------------------------- | ------------------------------------------------ | ------------ |
| Cuti tahunan                  | MANAGER (approval utama) + HR_ADMIN (validasi administrasi) | **Paralel** |
| Izin (melahirkan, menikah, duka, sakit, dll.) | MANAGER + HR_ADMIN                | **Paralel**  |
| Koreksi absensi               | MANAGER + HR_ADMIN                               | **Paralel**  |
| **Hari absen** (masuk + pulang, D-068) | MANAGER + HR_ADMIN (persetujuan massal)  | **Paralel**  |
| **Perubahan / tukar shift roster** (D-069) | MANAGER + HR_ADMIN (rekan yang ditukar setuju lebih dulu) | **Paralel** |
| Lembur                        | MANAGER saja                                     | Tunggal      |

Aturan status (mode paralel):
- `PENDING`: kedua pihak bisa memutuskan kapan saja, urutan bebas.
- Keduanya setuju → `APPROVED`.
- **Salah satu menolak → langsung `REJECTED` final**, walaupun pihak lain sudah setuju.
- Karyawan bisa **membatalkan** selama belum final (`CANCELLED`). Setelah `APPROVED`, pembatalan harus lewat pengajuan pembatalan yang di-approve ulang.

Kasus khusus:

| Kasus                                         | Penentu                                                               |
| --------------------------------------------- | --------------------------------------------------------------------- |
| Pengaju adalah MANAGER                        | Atasannya (`manager_id`) + HR_ADMIN                                    |
| Pengaju adalah HR_ADMIN                       | Atasannya + HR_ADMIN **lain**; jika tidak ada HR_ADMIN lain → SUPER_ADMIN |
| Pengaju tidak punya atasan                    | Langkah atasan diambil SUPER_ADMIN                                     |
| Atasan berhalangan / tidak merespons          | Tidak ada auto-approve. HR_ADMIN/SUPER_ADMIN bisa **override** langkah atasan dengan alasan wajib (tercatat di audit) |

### 5.3 Cuti & Izin
- **Cuti** = cuti tahunan saja. Jenis lain adalah **izin**, yang jenis dan kuotanya diatur SUPER_ADMIN (termasuk apakah wajib lampiran dokumen, mis. surat dokter).
- Saldo cuti tahunan **di-hold** saat pengajuan dibuat, lalu dikembalikan jika ditolak atau dibatalkan, dan menjadi terpakai jika disetujui. ~~Saldo tidak boleh negatif.~~ **Hutang cuti diperbolehkan** dan dilunasi akhir Januari dari jatah baru (D-072). *(Per 2026-12-14: hutang cuti **baru** tidak boleh — cuti tahunan ditolak saat saldo kurang ([TM-D50](features/time-management/README.md#keputusan)); pelunasan hutang lama menunggu saldo tahun baru, import saldo = net hutang ([TM-D105](features/time-management/README.md#tm-d105)).)*
- Jatah diberikan **1 Januari** (karyawan baru: prorata 1 hari per bulan kerja penuh); ~~sisa tahun lalu hangus **31 Maret** (D-072)~~ → mulai saldo 2026 sisa **hangus 31 Desember** tahunnya, cuti lintas tahun memakai saldo tahun mulai ([TM-D9](features/time-management/README.md#keputusan)). *(Per 2026-12-08, mengganti TM-D9 untuk hangus: sisa tahun lalu dipakai lebih dulu s.d. **31 Maret** ([TM-D104](features/time-management/README.md#tm-d104), satu saklar kode [TM-D108](features/time-management/README.md#tm-d108)); karyawan baru diprorata langsung di tahun masuk ([TM-D103](features/time-management/README.md#tm-d103)); grant otomatis hanya bila env `LEAVE_DAILY_GRANT_ENABLED=true` ([TM-D102](features/time-management/README.md#keputusan)).)*
- Hari cuti dihitung dalam **hari kerja roster** (hari OFF roster, tanggal merah, dan cuti bersama tidak dihitung; cuti bersama yang jatuh pada hari kerja roster dan tidak masuk = 1 hari cuti) (D-072). *(Per 2026-12-14: cuti bersama diambil lewat pengajuan jenis `CUTI_BERSAMA` ([TM-D93/D94](features/time-management/README.md#keputusan)); hari tanpa pengajuan dipotong cron, tidak pernah dua kali ([TM-D97/D98](features/time-management/README.md#keputusan)).)*

### 5.4 Absensi
- Absen lewat **PWA** di HP (route `/absen` di web yang sama, D-067); aplikasi native nanti memakai API yang sama. **Wajib online.** Masuk & pulang sama-sama selfie + GPS.
- Absen mengikuti **roster** (D-069); absen di luar roster/radius **tetap tercatat dengan label + alasan wajib** (D-070). **Setiap hari absen disetujui MANAGER + HR** (D-068). Saat tutup periode, hari yang belum disetujui keduanya = **ALPHA** + surat pernyataan absensi (D-071). Desain: [time-management.md](features/time-management/design.md).
- **Verifikasi:** geofence GPS (radius per lokasi kerja, diatur SUPER_ADMIN) + **foto selfie** + **waktu server** (jam perangkat tidak pernah dipakai).
- Karyawan bertanda **"boleh absen di luar lokasi"** tidak dicek geofence, tapi koordinat tetap dicatat.
- **Selfie:** hanya **bukti visual** (tidak ada pencocokan wajah). Diambil dari kamera langsung (bukan galeri), dikompres di client (± 200 KB), disimpan di bucket **private**, diakses via signed URL. Yang bisa melihat: pemilik, MANAGER (tim), HR_ADMIN, SUPER_ADMIN. **Retensi 12 bulan**, lalu dihapus otomatis. Data absensinya tetap disimpan.

### 5.5 Payroll
**Jalur pertama — Slip Gaji impor ([PAY-D1–D8](features/payroll/README.md#keputusan), 2026-11-30; rancangan [ESS design §4](features/ess/design.md#4-slip-gaji-e1)):**
1. SA atau HR_ADMIN ber-grant `payroll.payslip.manage` (PT ditugaskan) membuat **periode** = bulan + PT + tanggal cut-off.
2. Sistem membuat **tabel massal** (semua karyawan aktif PT; sheet "Slip" 12 komponen template + sheet "Kompensasi" 5 komponen). Angka dihitung di luar sistem, diisi, diunggah; validasi **semua-atau-tidak**; total & THP dihitung sistem.
3. **Draf** (karyawan belum melihat) → pratinjau → **Terbitkan** (notifikasi "slip terbit", tanpa angka).
4. Salah angka → unggah ulang / ubah per karyawan → **Revisi n**; versi lama tetap tersimpan + audit + notifikasi. *(Mengubah aturan "lock tidak bisa diubah" di bawah — hanya untuk jalur impor.)*
5. Karyawan melihat rincian setelah login dan mengunduh **PDF bersandi tanggal lahir DDMMYYYY**; tidak dikirim email/WA; lihat & unduh diaudit.

**Jalur lanjutan — Payroll hitung (Fase 8, PIC Mat; D-012 ditunda sadar oleh PAY-D1; satu skema dengan jalur impor, [PAY-D24](features/payroll/README.md#pay-d24)). Semua rumus: [payroll/rumus.md](features/payroll/rumus.md):**
- **Nominal & struktur gaji** per karyawan hanya dilihat dan diisi SUPER_ADMIN.
- Alur per periode:
  1. HR_ADMIN dengan grant `payroll.period.prepare` (atau SUPER_ADMIN) **menutup periode absensi**: memastikan absensi, koreksi, izin, dan lembur sudah final.
  2. SUPER_ADMIN **menghitung**, **me-review**, lalu **me-lock** payroll.
  3. Setelah lock, **slip terbit** ke karyawan.
- Perhitungan otomatis: **BPJS** (Kesehatan; Ketenagakerjaan JHT, JP, JKK, JKM, porsi perusahaan & karyawan) dan **PPh 21 metode TER** (PP 58/2023), termasuk perhitungan ulang di masa pajak terakhir.
- **Tarif, batas upah, tabel TER, PTKP** disimpan di **tabel konfigurasi** yang diatur SUPER_ADMIN, **tidak di-hardcode**.
- Data yang dipakai perhitungan disimpan sebagai **snapshot**, sehingga slip lama tidak berubah.
- Payroll (jalur hitung) yang sudah di-lock **tidak bisa diubah**. Koreksi dilakukan lewat penyesuaian di periode berikutnya. (Jalur impor memakai revisi berversi, PAY-D4.)
- Perhitungan harus **deterministik**: data yang sama menghasilkan hasil yang sama sampai rupiah terakhir.
- Payroll **langsung dipakai tanpa periode paralel** dengan cara lama (**risiko diterima**, lihat §9). Karena itu **golden cases** yang diverifikasi pihak luar **wajib** sebelum payroll dipakai (OD-3).

### 5.6 Notifikasi
- **In-app + email.** Email **tidak pernah** berisi data sensitif (nominal gaji, NIK, dll.), hanya pemberitahuan dan link ke aplikasi.
- Pemicu: pengajuan baru (ke penentu), keputusan pengajuan (ke pengaju), kontrak habis ≤ 30 hari, slip terbit, grant diberikan/dicabut/akan kedaluwarsa, perubahan SUPER_ADMIN/Utama.
- Email undangan & reset password dikirim oleh Supabase Auth memakai **SMTP Google Workspace** yang sama (D-025), di staging maupun produksi. Sebelum akun pengirim tersedia (OD-5), undangan hanya bisa diuji dengan SMTP bawaan Supabase yang sangat terbatas.

### 5.7 Data Awal
- Development memakai **data dummy** khas Indonesia (script seed): nama, NIK/NPWP berformat valid tapi fiktif, alamat, struktur organisasi contoh.
- Fitur **import CSV/Excel** disediakan untuk data karyawan dan saldo cuti (untuk migrasi data asli nanti). Desain import karyawan: D-042 dan [docs/features/import-karyawan/design.md](features/import-karyawan/design.md).
- **File berisi data asli tidak pernah masuk repo** (disimpan di luar repo, mis. `/mnt/winD/WORK/Magang/DATA-ASLI/`). Test & template memakai file dummy berstruktur sama.

---

## 6. Alur Git

```
HRIS/Oatse/Linux-Windows ──PR──▶ HRIS/debug/database ──PR──▶ HRIS/debug/fe-be ──PR──▶ main
    (kerja harian)             (verifikasi migrasi DB,       (uji integrasi FE+BE,     (stabil,
                                di PostgreSQL lokal)          deploy staging)           produksi)
```

**Dua jalur kerja (D-043):**

```
DEVELOP  /mnt/winD/WORK/Magang/HRIS        HRIS/Oatse/Linux-Windows   commit & push bebas (CI jalan di setiap push HRIS/**)
            │  rilis mengambil develop sampai commit tertentu (git merge <commit>), SATU ARAH
            ▼
RILIS    /mnt/winD/WORK/Magang/HRIS-rilis  HRIS/Oatse/rilis           ──PR──▶ HRIS/debug/database ──PR──▶ HRIS/debug/fe-be ──▶ staging
                                           (git worktree)
```

- **Develop** = tempat kemajuan; tidak wajib PR, tidak pernah langsung ke `HRIS/debug/*`.
- **Rilis** = apa yang dipresentasikan/di-deploy ke staging; pemilik projek menentukan sampai fitur mana yang ditunjukkan.
- Rincian aturan: [PROMPT §8](./PROMPT.md#8-konvensi-git).

- Nama `Linux-Windows` merujuk ke device pengembang yang **dual boot** Linux & Windows. Repo harus berjalan identik di kedua OS.
- **Commit:** Conventional Commits **tanpa scope**, bahasa Indonesia. Contoh: `feat: tambah endpoint daftar karyawan`, `fix: saldo cuti tidak kembali saat dibatalkan`.
- **Approver:** PR ke branch debug disetujui pengembang sendiri; PR ke `main` di-review pembimbing/atasan.
- `main` diproteksi: tidak boleh push langsung. *(Penegakan otomatis oleh GitHub menunggu OD-9; sementara dijaga disiplin alur.)*
- Detail aturan ada di [PROMPT §8](./PROMPT.md).

---

## 7. Roadmap

Setiap fase harus memenuhi **kriteria selesai** sebelum fase berikutnya dimulai. Checklist detail ada di [PROGRESS](./PROGRESS.md). Setiap fase modul mencakup **backend + frontend + test** modul tersebut. Tidak ada tenggat waktu; yang mengikat adalah urutan dan kriteria selesai.

| Fase | Nama | Isi utama | Kriteria selesai |
|---|---|---|---|
| 0 | Instruksi Projek | PLAN, CODEMAP, PROGRESS, PROMPT, CLAUDE.md | Disetujui pemilik projek, di-commit ke branch kerja |
| 1 | Fondasi | Monorepo Bun, TS, Biome, dependency-cruiser, CI, PostgreSQL lokal (Docker) + Supabase project staging, kerangka `apps/api` (core) & `apps/web`, `packages/shared`, Prisma setup, 2 project Vercel staging (D-036) | `bun run dev` jalan di **Linux & Windows**; `/api/v1/health` OK di lokal & staging; CI hijau |
| 2 | IAM | Login Supabase di web, verifikasi JWT di api, role, Super Admin Utama + bootstrap, grant izin, audit log, undangan akun | Test matriks akses (bagian IAM) lulus; login → akses terproteksi → logout teruji |
| 3 | Organization | Profil perusahaan, pengaturan sistem, departemen, jabatan, level, lokasi + geofence, kalender libur | CRUD + policy + test; UI master data |
| 4 | Employee | Data karyawan, `manager_id`, data sensitif (grant), rekening, dokumen, kontak darurat, riwayat, undangan dari data karyawan, import CSV/Excel, seed dummy | Karyawan dibuat end-to-end dari UI; akses data sensitif sesuai matriks (teruji) |
| 5 | Attendance | Tahap A–D & F [time-management.md](features/time-management/design.md): approval, roster tambang (D-069), absen PWA (D-067, D-070), approval hari absen (D-068), koreksi, lembur, rekap, tutup periode + surat pernyataan (D-071), retensi selfie | Rekap bulanan akurat untuk skenario roster (termasuk shift malam), libur & cuti (teruji) |
| 6 | Leave | Tahap E: cuti tahunan (jatah Januari + prorata, sisa s.d. 31 Maret, hutang, hold — D-072), izin & sakit, approval paralel, integrasi roster | Skenario saldo (prorata, hangus, hutang, cuti bersama) & approve/tolak/batal benar (teruji) |
| — | **Rilis 1** | Fase 1–6 ke produksi | Setelah OD-5 terjawab (OD-4 ✔ FND-D1, FND-D2) |
| R | Rekrutmen (Talent Acquisition) | R0–R5 [recruitment/design §13](features/recruitment/design.md): lowongan, kandidat, alur tahap modular maju/mundur, form kustom + tautan kandidat bertoken, wawancara + Meet, diterima → Penerimaan, retensi PDP | Per fase: test policy + integration + matriks akses lulus; di balik `FEATURES.recruitment` (REC-D4/D5) |
| 7 | Contract | Jenis kontrak, kontrak, perpanjangan, terminasi, pengingat habis | Aturan 1 kontrak aktif per karyawan, overlap, perpanjangan teruji |
| — | **Rilis 2** | Kontrak ke produksi | – |
| E | Portal Karyawan (ESS) | E0 kerangka portal (susun ulang `/absen`, isi `/ess` → Profil, cuti di portal) · E1 Slip Gaji impor + Kompensasi · E2 Reimbursement · E3 Form Administrasi · E4 app Flutter per fase ([ESS-D6](features/ess/README.md#ess-d6)) | Per fase: test policy + integration + matriks akses lulus; mockup disetujui pengguna sebelum commit E0; di balik `FEATURES` sampai kata pengguna |
| 8 | Payroll | Konfigurasi tarif, komponen, struktur gaji, periode, BPJS, PPh 21 TER, lock; mengisi slip E1 dengan `source = CALCULATED` | Semua **golden cases** terverifikasi lulus; periode lock tidak bisa diubah |
| 9 | Hardening | E2E Playwright alur utama, review keamanan, performa, cron & retensi, runbook | Checklist keamanan lulus |
| — | **Rilis 3** | Payroll ke produksi | Setelah OD-1, OD-2, OD-3 terjawab dan fase 9 selesai |

---

## 8. Keputusan (ADR Ringkas)

Isi lengkap D-001–D-073 (alasan, rincian, riwayat penggantian): **[decisions.md](decisions.md)**. Tabel di bawah hanya indeks. Keputusan baru ditulis di README fitur dengan prefix (`TM-D1`, `ARS-D1`; lintas fitur `X-D1`) lalu ditambahkan ke indeks ini saat digabung ke develop ([PROMPT §12](PROMPT.md#12-mencatat-keputusan)).

| ID | Keputusan | Fitur |
|---|---|---|
| [D-001](decisions.md#d-001) | Modular monolith | lintas |
| [D-002](decisions.md#d-002) | Single company (diganti D-039) | lintas |
| [D-003](decisions.md#d-003) | Prisma 7 satu-satunya ORM | [FND](features/fondasi/README.md) |
| [D-004](decisions.md#d-004) | Satu skema Postgres per modul; lintas modul via index.ts | lintas |
| [D-005](decisions.md#d-005) | Supabase DB + Auth + Storage; modul iam | [FND](features/fondasi/README.md) |
| [D-006](decisions.md#d-006) | Akun dari undangan, tanpa self sign-up | [IAM](features/iam/README.md) |
| [D-007](decisions.md#d-007) | Role tetap SA/HR/MGR/EMP (sebagian diganti D-028; role kelima HR_PERSONNEL → IAM-D1) | [IAM](features/iam/README.md) |
| [D-008](decisions.md#d-008) | Role & grant dicek dari DB tiap request | [IAM](features/iam/README.md) |
| [D-009](decisions.md#d-009) | Tim MANAGER = bawahan langsung | [IAM](features/iam/README.md) |
| [D-010](decisions.md#d-010) | Approval paralel MANAGER + HR | [TM](features/time-management/README.md) |
| [D-011](decisions.md#d-011) | Gaji hanya SA; HR ber-grant tutup periode absensi | [PAY](features/payroll/README.md) |
| [D-012](decisions.md#d-012) | BPJS + PPh 21 TER otomatis, tarif dari tabel | [PAY](features/payroll/README.md) |
| [D-013](decisions.md#d-013) | Absensi geofence + selfie + waktu server | [TM](features/time-management/README.md) |
| [D-014](decisions.md#d-014) | TypeScript di seluruh kode | lintas |
| [D-015](decisions.md#d-015) | Stack frontend React + Vite | [FND](features/fondasi/README.md) |
| [D-016](decisions.md#d-016) | Vercel web & api; Docker lokal | [FND](features/fondasi/README.md) |
| [D-017](decisions.md#d-017) | Monorepo apps/web, apps/api, packages/shared | [FND](features/fondasi/README.md) |
| [D-018](decisions.md#d-018) | Strategi testing; TDD akses & payroll | lintas |
| [D-019](decisions.md#d-019) | Alur Git debug/database → debug/fe-be → main | [FND](features/fondasi/README.md) |
| [D-020](decisions.md#d-020) | Rilis bertahap (3 rilis) | lintas |
| [D-021](decisions.md#d-021) | Notifikasi in-app + email tanpa data sensitif | [IAM](features/iam/README.md) |
| [D-022](decisions.md#d-022) | Import CSV/Excel karyawan & saldo cuti | [IMP](features/import-karyawan/README.md) |
| [D-023](decisions.md#d-023) | PostgreSQL lokal di Docker | [FND](features/fondasi/README.md) |
| [D-024](decisions.md#d-024) | Email lewat Resend (diganti D-025) | [IAM](features/iam/README.md) |
| [D-025](decisions.md#d-025) | Email lewat SMTP Google Workspace | [IAM](features/iam/README.md) |
| [D-026](decisions.md#d-026) | ERD employee management jadi model data | [EMP](features/karyawan/README.md) |
| [D-027](decisions.md#d-027) | Target mingguan bertahap | lintas |
| [D-028](decisions.md#d-028) | Satu akun satu role | [IAM](features/iam/README.md) |
| [D-029](decisions.md#d-029) | Project Supabase staging | [FND](features/fondasi/README.md) |
| [D-030](decisions.md#d-030) | db:deploy otomatis dari GitHub Actions | [FND](features/fondasi/README.md) |
| [D-031](decisions.md#d-031) | Pengirim email sementara (diganti D-032) | [IAM](features/iam/README.md) |
| [D-032](decisions.md#d-032) | Pengirim email staging admin.arthasia | [IAM](features/iam/README.md) |
| [D-033](decisions.md#d-033) | Konfirmasi password serah-terima Utama | [IAM](features/iam/README.md) |
| [D-034](decisions.md#d-034) | Aturan kelola akun | [IAM](features/iam/README.md) |
| [D-035](decisions.md#d-035) | Personal Management web lebih awal | [EMP](features/karyawan/README.md) |
| [D-036](decisions.md#d-036) | Staging di Vercel | [FND](features/fondasi/README.md) |
| [D-037](decisions.md#d-037) | Foto profil pegawai | [EMP](features/karyawan/README.md) |
| [D-038](decisions.md#d-038) | Kategori & pengelompokan Data Karyawan Aktif (poin 1–2 diubah KTR-D2) | [EMP](features/karyawan/README.md) |
| [D-039](decisions.md#d-039) | Satu sistem, banyak entitas (multi-PT) | [ORG](features/organisasi/README.md) |
| [D-040](decisions.md#d-040) | Akses per perusahaan (account_companies) | [IAM](features/iam/README.md) |
| [D-041](decisions.md#d-041) | Kolom data karyawan tambahan | [EMP](features/karyawan/README.md) |
| [D-042](decisions.md#d-042) | Import karyawan CSV/Excel | [IMP](features/import-karyawan/README.md) |
| [D-043](decisions.md#d-043) | Dua jalur kerja develop & rilis | [FND](features/fondasi/README.md) |
| [D-044](decisions.md#d-044) | Nama aplikasi Akselerasi Arthasia | [FND](features/fondasi/README.md) |
| [D-045](decisions.md#d-045) | Onboarding karyawan baru | [ONB](features/onboarding/README.md) |
| [D-046](decisions.md#d-046) | Pengecualian OD-6 saat onboarding | [ONB](features/onboarding/README.md) |
| [D-047](decisions.md#d-047) | Grant employee.onboarding.review | [ONB](features/onboarding/README.md) |
| [D-048](decisions.md#d-048) | Login dengan nomor induk (NIP) | [ONB](features/onboarding/README.md) |
| [D-049](decisions.md#d-049) | Kelola 6 master data | [ORG](features/organisasi/README.md) |
| [D-050](decisions.md#d-050) | Unit organisasi berjenjang & level jabatan | [ORG](features/organisasi/README.md) |
| [D-051](decisions.md#d-051) | Bagan organisasi berbasis pos jabatan | [ORG](features/organisasi/README.md) |
| [D-052](decisions.md#d-052) | Unit organisasi milik PT | [ORG](features/organisasi/README.md) |
| [D-053](decisions.md#d-053) | ~~Atasan langsung otomatis dari pos~~ → diganti ORG-D9 | [ORG](features/organisasi/README.md) |
| [D-054](decisions.md#d-054) | Arsip karyawan & perubahan data milik sendiri | [ARS](features/arsip/README.md) |
| [D-055](decisions.md#d-055) | Dokumen karyawan bermasa berlaku | [ARS](features/arsip/README.md) |
| [D-056](decisions.md#d-056) | Aset karyawan (rencana) | [ARS](features/arsip/README.md) |
| [D-057](decisions.md#d-057) | Surat peringatan (rencana) | [ARS](features/arsip/README.md) |
| [D-058](decisions.md#d-058) | Ekspor, impor, cetak & laporan Arsip | [ARS](features/arsip/README.md) |
| [D-059](decisions.md#d-059) | Pendataan karyawan existing dari Google Form | [IMP](features/import-karyawan/README.md) |
| [D-060](decisions.md#d-060) | Lampiran Google Drive di Import | [IMP](features/import-karyawan/README.md) |
| [D-061](decisions.md#d-061) | Import Form versi 171 kolom | [IMP](features/import-karyawan/README.md) |
| [D-062](decisions.md#d-062) | Status kepegawaian bawaan & per baris di Import | [IMP](features/import-karyawan/README.md) |
| [D-063](decisions.md#d-063) | NIP boleh kosong | [IMP](features/import-karyawan/README.md) |
| [D-064](decisions.md#d-064) | Penyesuaian nilai Form saat Import | [IMP](features/import-karyawan/README.md) |
| [D-065](decisions.md#d-065) | Dashboard SA/HR yang bisa diatur | [DSB](features/dashboard/README.md) |
| [D-066](decisions.md#d-066) | Nama asli bagan organisasi di staging | [ORG](features/organisasi/README.md) |
| [D-067](decisions.md#d-067) | Absensi dari HP lewat PWA | [TM](features/time-management/README.md) |
| [D-068](decisions.md#d-068) | Setiap hari absen disetujui MANAGER + HR | [TM](features/time-management/README.md) |
| [D-069](decisions.md#d-069) | Roster tambang | [TM](features/time-management/README.md) |
| [D-070](decisions.md#d-070) | Validasi absen tidak memblokir | [TM](features/time-management/README.md) |
| [D-071](decisions.md#d-071) | Tutup periode → ALPHA + surat pernyataan | [TM](features/time-management/README.md) |
| [D-072](decisions.md#d-072) | Aturan cuti tahunan | [TM](features/time-management/README.md) |
| [D-073](decisions.md#d-073) | Approval per absen + cegah salah pencet + absen manual | [TM](features/time-management/README.md) |

### Keputusan baru (berprefix fitur)

| ID | Keputusan | Fitur |
|---|---|---|
| [ARS-D1](features/arsip/README.md#keputusan) | Aset per unit + APD berbasis jumlah (pembagian, tanpa stok) | [ARS](features/arsip/README.md) |
| [ARS-D2](features/arsip/README.md#keputusan) | BAST PDF otomatis + scan bertanda tangan + konfirmasi terima di Layanan Mandiri | [ARS](features/arsip/README.md) |
| [ARS-D3](features/arsip/README.md#keputusan) | Akses aset: SA + HR ber-grant `asset.manage`; MANAGER tim & karyawan sendiri lihat tanpa harga | [ARS](features/arsip/README.md) |
| [ARS-D4](features/arsip/README.md#keputusan) | Kode aset otomatis `<PT>-<KATEGORI>-<NNNN>`, boleh diganti; harga & tanggal beli opsional | [ARS](features/arsip/README.md) |
| [ARS-D5](features/arsip/README.md#keputusan) | Jatuh tempo pinjaman & masa ganti APD + cron harian `asset-daily` | [ARS](features/arsip/README.md) |
| [ARS-D6](features/arsip/README.md#keputusan) | Karyawan keluar: peringatan aset terbuka, tidak memblokir; daftar belum kembali + notifikasi | [ARS](features/arsip/README.md) |
| [ARS-D7](features/arsip/README.md#keputusan) | Surat SP = template sistem (PDF) + scan bertanda tangan sebagai dokumen `WARNING_LETTER` | [ARS](features/arsip/README.md) |
| [ARS-D8](features/arsip/README.md#keputusan) | Masa berlaku SP bawaan 6 bulan (diubah SA); cron menandai kedaluwarsa, riwayat tetap | [ARS](features/arsip/README.md) |
| [ARS-D9](features/arsip/README.md#keputusan) | Konfirmasi atasan "Sudah disampaikan" + karyawan "Sudah menerima"; SP berlaku sejak terbit | [ARS](features/arsip/README.md) |
| [ARS-D10](features/arsip/README.md#keputusan) | Pembuat SP: SA / HR ber-grant `employee.discipline.write`; saran tingkat, eskalasi beralasan, draft vs cabut | [ARS](features/arsip/README.md) |
| [ARS-D11](features/arsip/README.md#keputusan) | Nomor SP otomatis per PT per tahun, boleh manual (unik) | [ARS](features/arsip/README.md) |
| [ARS-D12](features/arsip/README.md#keputusan) | Jenis pelanggaran = master data; SP mangkir boleh menautkan hari ALPHA + surat pernyataan | [ARS](features/arsip/README.md) |
| [ARS-D13](features/arsip/README.md#keputusan) | Visibilitas SP per role + notifikasi in-app & email tanpa isi | [ARS](features/arsip/README.md) |
| [ARS-D14](features/arsip/README.md#keputusan) | Grant SP juga berlaku untuk dokumen jenis `WARNING_LETTER` (pola `BANK_BOOK`) | [ARS](features/arsip/README.md) |
| [ARS-D15](features/arsip/README.md#keputusan) | SP di modul terpisah `discipline` (bukan sub-domain `employee`) | [ARS](features/arsip/README.md) |
| [ARS-D16](features/arsip/README.md#keputusan) | Laporan gel. 3: batch 1 = 4 laporan inti; SA + HR PT; layar + Excel; periode & rinci (Dashboard tetap ringkasan) | [ARS](features/arsip/README.md) |
| [ARS-D17](features/arsip/README.md#keputusan) | Definisi 4 laporan batch 1 (headcount & turnover, dokumen kedaluwarsa, kelengkapan data, SP aktif) | [ARS](features/arsip/README.md) |
| [ARS-D18](features/arsip/README.md#keputusan) | Batasan laporan batch 1: unit/status saat ini, reaktivasi, dokumen wajib SITE belum dihitung | [ARS](features/arsip/README.md) |
| [ARS-D19](features/arsip/README.md#keputusan) | Tanggal kejadian SP wajib; draft lama tanpa tanggal tidak bisa terbit | [ARS](features/arsip/README.md) |
| [ARS-D20](features/arsip/README.md#keputusan) | Draft SP massal (1–50 karyawan, satu transaksi, tingkat ikut saran per karyawan) | [ARS](features/arsip/README.md) |
| [ARS-D21](features/arsip/README.md#keputusan) | Laporan batch 2: masa kerja + jubilee, demografi agregat, mutasi & promosi menurut level jabatan, ulang tahun tanggal-bulan, aset tanpa harga, pengajuan data (daftar ber-grant) | [ARS](features/arsip/README.md) |
| [TM-D1](features/time-management/README.md#keputusan) | Lokasi absen per karyawan: bebas lokasi / 1 lokasi khusus ber-geofence / bawaan (crew → lokasi kerja); diatur SA + HR PT | [TM](features/time-management/README.md) |
| [TM-D2](features/time-management/README.md#keputusan) | Notifikasi & pengingat TM: lonceng saja (tanpa email), sekali per kejadian, cron pengingat per shift | [TM](features/time-management/README.md) |
| [TM-D3](features/time-management/README.md#keputusan) | Alpha harian (mulai 1 Okt 2026) & batas koreksi 3 hari setelah tanggal kerja | [TM](features/time-management/README.md) |
| [TM-D4](features/time-management/README.md#keputusan) | Izin boleh melebihi jatah; kelebihannya memotong cuti tahunan | [TM](features/time-management/README.md) |
| [TM-D5](features/time-management/README.md#keputusan) | Keterangan & label berkas per jenis cuti/izin/sakit diatur SA di Master Cuti | [TM](features/time-management/README.md) |
| [TM-D6](features/time-management/README.md#keputusan) | Lembur: usulan otomatis dari absen vs jadwal shift, persetujuan, rekap; estimasi rupiah dari upah grade (menjawab OD-14) | [TM](features/time-management/README.md) |
| [TM-D7](features/time-management/README.md#keputusan) | Absen istirahat wajib per lokasi kerja, jatah istirahat per shift, sekali per hari | [TM](features/time-management/README.md) |
| [TM-D8](features/time-management/README.md#keputusan) | Template roster JT (Jetty & Loading): 3 shift, pola 6 kerja + libur | [TM](features/time-management/README.md) |
| [TM-D9](features/time-management/README.md#keputusan) | Cuti tahunan baru: sisa hangus 31 Desember tanpa uang, ajukan ulang, hak cuti karyawan keluar (mengubah sebagian D-072) | [TM](features/time-management/README.md) |
| [TM-D10](features/time-management/README.md#keputusan) | Kompensasi akhir (pesangon, UPMK, penggantian hak) & dashboard analitik | [TM](features/time-management/README.md) |
| [TM-D11](features/time-management/README.md#keputusan) | Data Absen Harian hanya hari yang punya absen; Alpha tanpa absen di Rekap & Tutup Periode › Alpha & pernyataan | [TM](features/time-management/README.md) |
| [TM-D12](features/time-management/README.md#keputusan) | Batas waktu Clock Out (dibuka 30 menit sebelum jam pulang, lebih awal = pulang darurat + alasan), jendela istirahat per shift, Clock In hari OFF lewat lembur hari libur | [TM](features/time-management/README.md) |
| [TM-D13](features/time-management/README.md#keputusan) | Absen per shift, bukan per tanggal kalender: tanggal kerja = tanggal roster, shift "mulai setelah tengah malam", jeda antarshift (fase A; mengubah sebagian D-069) | [TM](features/time-management/README.md) |
| [TM-D14](features/time-management/README.md#keputusan) | Jam 00.00/24.00 bawaannya milik tanggal roster; pilihan "malam setelah tanggal roster" hanya ditanyakan untuk shift dini hari, bertanggal nyata | [TM](features/time-management/README.md) |
| [TM-D15](features/time-management/README.md#keputusan) | Patokan Clock In = shift yang sedang berjalan (mengganti "shift terdekat" TM-D13) | [TM](features/time-management/README.md) |
| [TM-D16](features/time-management/README.md#keputusan) | Lupa Clock Out: tanpa auto Clock Out; batas per master shift (bawaan 30 menit) → tidak absen pulang; alarm lokal app + FCM cadangan +15 menit | [TM](features/time-management/README.md) |
| [TM-D17](features/time-management/README.md#keputusan) | Perintah lembur (SPL) Atasan/HR sebelum dijalani; lembur hanya di rentang SPL; hari OFF wajib SPL | [TM](features/time-management/README.md) |
| [TM-D18](features/time-management/README.md#keputusan) | 45 jam/minggu = patokan jadwal; lembur tetap per hari; selisih PP 35/2021 risiko diterima | [TM](features/time-management/README.md) |
| [TM-D19](features/time-management/README.md#keputusan) | Perintah lembur susulan: HR PT / SA, periode belum ditutup, bertanda Susulan, usulan lembur dihitung ulang | [TM](features/time-management/README.md) |
| [TM-D20](features/time-management/README.md#keputusan) | Zona waktu TM satu pengaturan global | [TM](features/time-management/README.md) |
| [TM-D21](features/time-management/README.md#keputusan) | Batas "hari ini" seluruh logika harian TM & cuti mengikuti zona pengaturan | [TM](features/time-management/README.md) |
| [TM-D22](features/time-management/README.md#keputusan) | Zona bawaan bila pengaturan kosong tetap `Asia/Makassar` (WITA) | [TM](features/time-management/README.md) |
| [TM-D23](features/time-management/README.md#keputusan) | Template roster buatan HR PT/SA (pola siklus, crew 1–8, geser antarcrew) + isi roster otomatis dengan pratinjau | [TM](features/time-management/README.md) |
| [TM-D24](features/time-management/README.md#keputusan) | Perubahan roster karyawan ber-crew wajib disetujui (pengajuan per karyawan, approval) | [TM](features/time-management/README.md) |
| [TM-D25](features/time-management/README.md#keputusan) | Alasan absen opsional untuk Akurasi GPS rendah & Clock In Lembur hari libur ber-SPL (mengubah TM-D12/D-070); label lain tetap wajib alasan | [TM](features/time-management/README.md) |
| [TM-D26](features/time-management/README.md#keputusan) | Wajib absen datang & pulang (bawaan menyala): hanya absen datang → Alpha; absen pulang bebas s.d. 24:00, tidak otomatis lembur; jatah pulang di luar kantor per bulan (Mat) |
| [TM-D27](features/time-management/README.md#keputusan) | Pengajuan lembur oleh karyawan untuk tanggal ber-absen; diputus HR PT (SA bila PT tanpa HR); antrean `overtimeClaims` + ringkasan harian (Mat) |
| [TM-D28](features/time-management/README.md#keputusan) | Roster (tampilan: Pola Kerja) = siklus kerja–libur (Office / lokal / non-lokal, time off `TO`); Jadwal = jam kerja (Mat) |
| [TM-D29](features/time-management/README.md#keputusan) | **DICABUT 2026-11-24.** Absen Mandiri (STAGING, sementara): crew berizin mengisi Clock In/Out sendiri dari HP, label `SELF_REPORT`/`GALLERY_PHOTO`, 2 approval (Mat) |
| [TM-D30](features/time-management/README.md#keputusan) | Akun EMPLOYEE tertaut berberanda di `/absen` (login/atur password/root); menu web Absen + Akun Saya; fitur karyawan dari beranda absen; role lain tidak berubah | [TM](features/time-management/README.md) |
| [ORG-D8](features/organisasi/README.md#org-d8) | Grade = Level (langkah cepat): level karyawan = level jabatan; kode HR asli (`hr_level_code`) sebagai penanda di detail & header; Master Data › Level baca saja; data Grade dibiarkan untuk TM | [ORG](features/organisasi/README.md) |
| [ORG-D9](features/organisasi/README.md#org-d9) | Atasan langsung = pemegang aktif pos tepat di atasnya apa pun role akunnya (menggantikan D-053); pos >1 pemegang → NIK terkecil; atasan role apa pun memutus langkah Atasan bawahan langsungnya (`isSupervisor`); atasan tanpa akun → snapshot tanpa atasan (HR/SA) | [ORG](features/organisasi/README.md) |
| [IMP-D5](features/import-karyawan/README.md#imp-d5) | Import ramah pengguna awam: persona staf HR tiap PT; paket A (teks, Pratinjau tanpa geser, pemetaan ringkas, template HRIS, master baru terlihat + tanda Mirip) → B (perbaiki di layar) → C (mode sederhana); kolom 🔒 tetap dilewati untuk akun tanpa izin | [IMP](features/import-karyawan/README.md) |
| [IMP-D6](features/import-karyawan/README.md#imp-d6) | Pratinjau import seperti spreadsheet: semua sel isian bisa diubah di layar (ubahan diterapkan ke raw, aturan server sama), grid TanStack + react-virtual, kolom penting + kolom error, 🔒 terkunci, validasi instan + pratinjau ulang 1 dtk | [IMP](features/import-karyawan/README.md) |
| [IMP-D4](features/import-karyawan/README.md#imp-d4) | Kolom Grade/Level import = kode level HR: peringatan per kode, isi level jabatan yang kosong bila sepakat, tanpa master Grade baru | [IMP](features/import-karyawan/README.md) |
| [ONB-D4](features/onboarding/README.md#onb-d4) | Wizard Pribadi + Alamat setara Form ACP: suku & gol. darah wajib, wilayah Kepmendagri (file statis), KK/kota asal/BPJS tidak ditanyakan; syarat setuju = irisan aturan lama & baru |
| [ONB-D5](features/onboarding/README.md#onb-d5) | Wizard Keluarga + Kontak darurat + Pendidikan setara Form ACP: keluarga bersyarat (ortu wajib, boleh almarhum), KD2 opsional, tahun masuk; syarat kirim lebih ketat, syarat setuju tetap lama |
| [ONB-D6](features/onboarding/README.md#onb-d6) | Paket UX wizard: gol. darah & bank dari daftar (nilai tersimpan tetap teks/pola lama), langkah dihitung 6 bagian, HP: tombol "n/6 ▾" + lembar daftar langkah pengganti kartu progres, nama wilayah dicocokkan longgar (kandidat tunggal) |
| [ONB-D7](features/onboarding/README.md#onb-d7) | Wizard W2: isi unggahan diperiksa server (magic-byte), gambar disimpan ulang tanpa EXIF, batas unggah per akun (429); SIM & sertifikasi di langkah Dokumen, buku rekening di Rekening; autosave server + salinan draf terenkripsi di perangkat | [ONB](features/onboarding/README.md) |
| [ONB-D8](features/onboarding/README.md#onb-d8) | Undang calon lewat email dari Penerimaan (NIP otomatis, dicoba ulang sekali saat bentrok) + calon wajib memeriksa data kerja di Ringkasan wizard sebelum Kirim (422) | [ONB](features/onboarding/README.md) |
| [ONB-D9](features/onboarding/README.md#onb-d9) | Tabel Penerimaan: sort Tanggal masuk & Undangan di server, mode pilih (hanya yang layak) + kirim ulang undangan massal (masuk antrean, maks. 100, hasil per orang), satu aturan kelayakan dari server | [ONB](features/onboarding/README.md) |
| [ONB-D10](features/onboarding/README.md#onb-d10) | (Diganti ONB-D13) Profil isian onboarding per kelompok status (INTERNAL / INTERNSHIP / EXTERNAL): langkah, field & dokumen wajib dari satu fungsi bersama; eksternal tanpa keluarga/rekening/pendidikan, dokumen KTP saja | [ONB](features/onboarding/README.md) |
| [ONB-D11](features/onboarding/README.md#onb-d11) | Link pendaftaran publik (1 PT + 1 status + jabatan bawaan, kuota, kedaluwarsa, tutup): calon daftar → undangan email = verifikasi, respons tanpa enumerasi, rate limit, purge 7 hari | [ONB](features/onboarding/README.md) |
| [ONB-D12](features/onboarding/README.md#onb-d12) | Pendaftar link: langkah Kepegawaian (jabatan, tanggal masuk), HR melengkapi data kerja saat Setujui, NIP kosong diusulkan otomatis saat Setujui | [ONB](features/onboarding/README.md) |
| [ONB-D13](features/onboarding/README.md#onb-d13) | Onboarding hanya untuk Internal & Magang; Outsourcing/Vendor ditolak di semua pintu dan dibuat lewat Tambah karyawan / Impor data karyawan (mengganti ONB-D10) | [ONB](features/onboarding/README.md) |
| [IAM-D6](features/iam/README.md) | Karyawan Outsourcing/Vendor tanpa akses aplikasi: ditolak di setiap permintaan (kecuali SUPER_ADMIN), di menu Akun, dan akunnya dinonaktifkan saat Ubah Status | [IAM](features/iam/README.md) |
| [EXT-D1–D10](features/tenaga-eksternal/README.md#keputusan) | Tenaga Vendor/Outsourcing dicatat di tabel sendiri (pendataan saja), diimpor lewat mode di halaman Import, dan tidak bisa lagi menjadi karyawan (mengganti sebagian IAM-D6 & ONB-D13) | [EXT](features/tenaga-eksternal/README.md) |
| [ONB-D3](features/onboarding/README.md#onb-d3) | Wizard menyimpan per baris (id), bukan ganti semua; mode lengkapi hanya menambah & mengisi kolom kosong; pelatihan bersertifikat tidak dihapus diam-diam; error per field & draf antar langkah | [ONB](features/onboarding/README.md) |
| [ONB-D2](features/onboarding/README.md#onb-d2) | Akun Karyawan/Manager wajib tertaut karyawan: undang pilih karyawan (Karyawan = Undang Karyawan Terdaftar), Tautkan ke karyawan + saran email, badge/filter Belum tertaut; login tidak diubah | [ONB](features/onboarding/README.md) |
| [ONB-D1](features/onboarding/README.md#onb-d1) | Ubah email / batalkan undangan akun belum pernah login: akun dilepas, user Auth buatan undangan di-ban + anonim (bersama tidak disentuh), antrean `EMAIL_MISMATCH` alih-alih SENT palsu | [ONB](features/onboarding/README.md) |
| [IMP-D3](features/import-karyawan/README.md#imp-d3) | Status keluar di file menonaktifkan karyawan yang cocok & masih aktif (aturan Nonaktifkan: pos dilepas, riwayat, akun diblokir); sudah nonaktif tidak diubah; tampil di Pratinjau | [IMP](features/import-karyawan/README.md) |
| [IMP-D2](features/import-karyawan/README.md#imp-d2) | Mode import "Isi yang kosong saja" (`FILL_EMPTY`): karyawan yang cocok hanya diisi field kosong, yang berisi dibiarkan (info di Pratinjau), tanpa master baru untuk field yang dibiarkan; email gratis → Email pribadi | [IMP](features/import-karyawan/README.md) |
| [IMP-D1](features/import-karyawan/README.md#imp-d1) | Import melengkapi pemegang bagan `ASLI-`: saran nama (tanpa gelar) / inisial di Pratinjau, HR memilih per baris (gabung atau baru, pilihan manual), NIP sementara diganti, pos & jabatan pos tetap | [IMP](features/import-karyawan/README.md) |
| [ORG-D1](features/organisasi/README.md#org-d1) | Level jabatan bernomor L7 Direktur Utama … L1B Helper, L0 Magang + warna bagan (mengubah D-050 (4)) | [ORG](features/organisasi/README.md) |
| [ORG-D2](features/organisasi/README.md#org-d2) | Mode edit bagan: draf + undo/redo, pratinjau dampak, batch satu transaksi, revisi 409, izin `org.structure.manage` per PT (korporat/Direksi SA), jabatan baru dari bagan (pengecualian D-049) | [ORG](features/organisasi/README.md) |
| [ORG-D4](features/organisasi/README.md#org-d4) | Penanda HO vs Site di bagan: chip & filter Semua/HO/Site; pos zona lain yang tersambung garis tampil redup (aturan nama "Site …" diganti ORG-D5) | [ORG](features/organisasi/README.md) |
| [ORG-D5](features/organisasi/README.md#org-d5) | Zona HO/Site resmi di unit: `departments.zone` (kosong = ikut induk, akar = HO), backfill dari nama "Site …"; diubah SA di Master Data, HR ber-izin `org.structure.manage` untuk unit PT-nya (`PUT /departments/{id}/zone`) | [ORG](features/organisasi/README.md) |
| [ORG-D6](features/organisasi/README.md#org-d6) | Mode edit bagan di layar < 1024 px / sentuh: ketuk kartu → toolbar, tanpa seret, bilah edit ikon di bawah layar; desktop tetap | [ORG](features/organisasi/README.md) |
| [ORG-D7](features/organisasi/README.md#org-d7) | Bagan organisasi terbuka penuh saat dibuka, ganti PT, dan ganti filter Semua/HO/Site; Buka semua/Ringkas tetap | [ORG](features/organisasi/README.md) |
| [ORG-D3](features/organisasi/README.md#org-d3) | ~~Jabatan rangkap~~ **dibatalkan 2026-11-10 (ralat pengguna)**: 1 pos utama + maks 5 pos rangkap PT sama; rangkap mengisi slot & jadi kandidat atasan D-053; profil "Pos rangkap" | [ORG](features/organisasi/README.md) |
| [IAM-D1](features/iam/README.md#keputusan) | Role kelima `HR_PERSONNEL` "HR Kepegawaian": lihat data kerja karyawan di PT yang ditugaskan saja (mengubah PLAN §4.1 "role tetap 4") | [IAM](features/iam/README.md) |
| [IAM-D2](features/iam/README.md#keputusan) | Grant & cabut banyak sekaligus (akun × izin, pratinjau `dryRun`, kombinasi tak sah dilewati, satu transaksi, audit per grant + `batchId`, notifikasi digabung) | [IAM](features/iam/README.md) |
| [IAM-D3](features/iam/README.md#keputusan) | Opsi akun HR "Tanpa akses karyawan Head Office": karyawan di lokasi kerja berpenanda HO (saat ini) tersembunyi & tidak bisa diubah di semua jalur (404 seperti di luar PT); tutup periode ditolak; diatur SA | [IAM](features/iam/README.md) |
| [DSB-D1](features/dashboard/README.md#keputusan) | Dashboard analitik SDM & biaya: aktif awal/akhir bulan, masuk/keluar per alasan, turnover 12 bulan, gender, masa kerja | [DSB](features/dashboard/README.md) |
| MOB-D1–MOB-D16 | App mobile Flutter (Android, paritas PWA, push FCM, versi minimum, branch BE `HRIS/mobile-app`) — **isi di repo `Arthasia-Mobile/docs/decisions.md`** (MOB-D13) | [MOB](features/mobile/README.md) |
| [FND-D1](features/fondasi/README.md#keputusan) | Akun Vercel produksi & staging = team Pro "Arthasia Akselerasi" (staging ditransfer 2026-10-16) | [FND](features/fondasi/README.md) |
| [FND-D2](features/fondasi/README.md#keputusan) | Supabase produksi = project `Arthasia Main Database` (Singapura, organisasi `Work` Pro); OD-4 terjawab | [FND](features/fondasi/README.md) |
| [EMP-D1](features/karyawan/README.md#keputusan) | Formulir Aplikasi dari template Word bertanda (docxtemplater) + PDF lewat Gotenberg/LibreOffice (layanan terpisah); tahap 1 template tersemat, tahap 2 halaman pengelolaan template; fitur lokal dulu | [EMP](features/karyawan/README.md) |
| [EMP-D2](features/karyawan/README.md#keputusan) | Tambah karyawan manual = form bertahap urutan Google Form, profil opsional disimpan sekali (satu transaksi), grant tulis per bagian | [EMP](features/karyawan/README.md) |
| [EMP-D3](features/karyawan/README.md#keputusan) | Print data = PDF dari template PDF HR "Formulir Data Karyawan" (pdf-lib, posisi tetap); Excel & Formulir Aplikasi Word (EMP-D1, Gotenberg) dihapus | [EMP](features/karyawan/README.md) |
| [EMP-D4](features/karyawan/README.md#keputusan) | HR ber-grant ubah data pribadi/keluarga/rekening karyawan lain langsung dari detail; data diri sendiri tetap lewat pengajuan; rekening berubah → karyawan diberi tahu | [EMP](features/karyawan/README.md) |
| [EMP-D5](features/karyawan/README.md#keputusan) | Riwayat perubahan data per field (lama → baru, siapa, kapan, sumber) di semua jalur ubah data, dalam transaksi yang sama; nilai sensitif tampil sesuai grant baca; audit log tetap tanpa nilai | [EMP](features/karyawan/README.md) |
| [EMP-D6](features/karyawan/README.md#keputusan) | Homebase = Point of Hire: master SA, riwayat berlaku per tanggal + no. SK, data kerja, diubah SA/HR; import, laporan, adapter payroll `getHomebasesOn` | [EMP](features/karyawan/README.md) |
| [EMP-D7](features/karyawan/README.md#keputusan) | Ekspor massal data karyawan aktif ke Excel (pilih karyawan maks 5.000 + kelompok kolom, cakupan PT) | [EMP](features/karyawan/README.md) |
| [EMP-D8](features/karyawan/README.md#keputusan) | Siklus hidup rapat: keluar tidak bertanggal masa depan, akun karyawan nonaktif tidak bisa aktif/akses, push device dilepas, langkah atasan PENDING ikut atasan karyawan | [EMP](features/karyawan/README.md) |
| [EMP-D9](features/karyawan/README.md#keputusan) | Antrean persetujuan bisa habis: absen tanpa label otomatis disetujui; tanpa atasan / atasan tanpa akun aktif = satu langkah HR | [EMP](features/karyawan/README.md) |
| [EMP-D10](features/karyawan/README.md#keputusan) | Rekrut ulang: satu orang = satu identitas tetap dalam satu domain identitas, boleh banyak periode kerja; opsi B bertahap (B0 pesan 409, B1/B2 backlog) — [desain](features/karyawan/rekrut-ulang-design.md) | [EMP](features/karyawan/README.md) |
| [EMP-D11](features/karyawan/README.md#keputusan) | Audit PM Paket 3: karyawan existing yang diundang dikunci ke wizard sampai lolos verifikasi NIP/tanggal lahir (maks 5, audit tanpa nilai, HR buka kunci); kartu Data belum lengkap + filter (cakupan PT, tanpa jadwal = NO_ROSTER); 409 karyawan nonaktif PT ini/lain tanpa id/nama | [EMP](features/karyawan/README.md) |
| [EMP-D12](features/karyawan/README.md#keputusan) | Magang tidak dihitung di Semua Karyawan Aktif, tampil di Data Arsip → Data Magang (mengubah D-038 untuk total aktif) | [EMP](features/karyawan/README.md) |
| [EMP-D13](features/karyawan/README.md#keputusan) | Magang dipisah penuh dari ekspor & impor karyawan aktif (`population`, Import/Ekspor Data Magang); mengganti catatan ekspor EMP-D12 | [EMP](features/karyawan/README.md) |
| [EMP-D16](features/karyawan/README.md#keputusan) | Batas unggah KTP 7 MB, jenis dokumen lain tetap 5 MB (ditegakkan API; bucket 7 MB) | [EMP](features/karyawan/README.md) |
| [EMP-D15](features/karyawan/README.md#keputusan) | Gambar unggahan & lampiran impor diolah di worker (event loop API tidak terblokir); worker gagal dimuat → diolah di thread utama, worker crash/macet → gambar ditolak | [EMP](features/karyawan/README.md) |
| [EMP-D14](features/karyawan/README.md#keputusan) | Ekspor karyawan dikelompokkan Head Office / Site (`locationGroups`, bawaan dua sheet terpisah) | [EMP](features/karyawan/README.md) |
| [HRD-D1](features/hardening/README.md#keputusan) | Lupa password akun SUPER_ADMIN/HR_ADMIN/HR_PERSONNEL hanya ke email akun, bukan email pribadi | [HRD](features/hardening/README.md) |
| [HRD-D2](features/hardening/README.md#keputusan) | Larangan ubah data diri sendiri lewat jalur HR berlaku untuk HR_ADMIN; SUPER_ADMIN dikecualikan | [HRD](features/hardening/README.md) |
| [HRD-D3](features/hardening/README.md#keputusan) | CSP web mulai Report-Only, enforce setelah dicek di staging | [HRD](features/hardening/README.md) |
| [REC-D1](features/recruitment/README.md#rec-d1) | Rekrutmen: tautan rapat Google Meet otomatis (service account + DWD) + `MeetingProvider` (Zoom nanti, manual selalu ada) | [REC](features/recruitment/README.md) |
| [REC-D2](features/recruitment/README.md#rec-d2) | Rekrutmen: HR_ADMIN + SA kelola; pewawancara hanya lamaran yang diwawancarai; tanpa role baru | [REC](features/recruitment/README.md) |
| [REC-D3](features/recruitment/README.md#rec-d3) | Rekrutmen: kandidat mengisi lewat tautan form bertoken tanpa login; lowongan publik = fase lanjut | [REC](features/recruitment/README.md) |
| [REC-D4](features/recruitment/README.md#rec-d4) | Grup headbar "Rekrutmen" di antara Waktu dan Administrasi, saklar `FEATURES.recruitment` | [REC](features/recruitment/README.md) |
| [REC-D5](features/recruitment/README.md#rec-d5) | Rekrutmen dibuka dari backlog v1; implementasi setelah Paket 1 EMP-D8 + rilis staging berikutnya | [REC](features/recruitment/README.md) |
| [REC-D6](features/recruitment/README.md#rec-d6) | Rekrutmen teknis: aturan transisi di kode + riwayat append-only + OCC; form JSON berversi + zod bersama; tanpa pustaka baru R0–R5 | [REC](features/recruitment/README.md) |
| [REC-D7](features/recruitment/README.md#rec-d7) | Rekrutmen tanpa scraping LinkedIn (URL sebagai tautan, CV, impor CSV, isi sendiri) | [REC](features/recruitment/README.md) |
| [REC-D8](features/recruitment/README.md#rec-d8) | Rekrutmen fase awal tanpa AI isi otomatis CV (UU PDP Pasal 56) | [REC](features/recruitment/README.md) |
| [REC-D9](features/recruitment/README.md#rec-d9) | Data pelamar ditolak/mundur dianonimkan 12 bulan setelah lowongan ditutup kecuali talent pool; persetujuan PDP di setiap form | [REC](features/recruitment/README.md) |
| [REC-D10](features/recruitment/README.md#rec-d10) | Rekrutmen → "Terima & kirim ke Penerimaan" (tanpa ketik ulang) + status/pintasan di papan; menu Penerimaan pindah ke Personalia › Pengelolaan Karyawan (alamat tetap) | [REC](features/recruitment/README.md) |
| [REC-D11](features/recruitment/README.md#rec-d11) | Rekrutmen: template alur (disalin per lowongan) + template form berversi; 3 + 6 template bawaan | [REC](features/recruitment/README.md) |
| [REC-D12](features/recruitment/README.md#rec-d12) | Rekrutmen: mundur ke tahap sebelumnya + "minta data tambahan" tanpa pindah tahap | [REC](features/recruitment/README.md) |
| [REC-D13](features/recruitment/README.md#rec-d13) | Rekrutmen: template global, dikelola SA + HR_ADMIN; bawaan sistem hanya disalin | [REC](features/recruitment/README.md) |
| [REC-D14](features/recruitment/README.md#rec-d14) | Rekrutmen: penawaran tanpa nominal gaji; penilaian lain terlihat setelah mengirim penilaian sendiri | [REC](features/recruitment/README.md) |
| [KTR-D1](features/kontrak/README.md#keputusan) | Tahap PKWT: PKWT 1 maks 2 thn, perpanjangan maks 2× @1 thn, total maks 4 thn; lalu PKWTT atau berakhir | [KTR](features/kontrak/README.md) |
| [KTR-D2](features/kontrak/README.md#keputusan) | Status kepegawaian 2 tingkat PKWT (1/2/3) · PKWTT (Percobaan/Permanen) · THL; mengubah D-038 poin 1–2 | [KTR](features/kontrak/README.md) |
| [KTR-D3](features/kontrak/README.md#keputusan) | Satu baris kontrak per tahap PKWT; tab Kepegawaian (tahap, sisa, masa kerja, total vs 4 thn, riwayat) + tab Riwayat | [KTR](features/kontrak/README.md) |
| [KTR-D4](features/kontrak/README.md#keputusan) | Durasi/tahap melebihi batas diblokir; jeda antar-tahap hanya peringatan | [KTR](features/kontrak/README.md) |
| [KTR-D5](features/kontrak/README.md#keputusan) | Pengingat kontrak habis H-30/H-7 + daftar 60 hari; lewat = tanda merah + pengingat harian, tanpa nonaktif otomatis | [KTR](features/kontrak/README.md) |
| [KTR-D6](features/kontrak/README.md#keputusan) | Masa percobaan PKWTT maks 3 bln; Lulus → Permanen (masa kerja sejak awal PKWTT) / Tidak lulus → Akhiri | [KTR](features/kontrak/README.md) |
| [KTR-D7](features/kontrak/README.md#keputusan) | PKWT → PKWTT langsung Permanen; masa kerja di perusahaan vs masa kerja PKWTT | [KTR](features/kontrak/README.md) |
| [KTR-D8](features/kontrak/README.md#keputusan) | THL: upah harian, rekap hadir × upah (bukan payroll), ≥21 hari 3 bln berturut → "Wajib diangkat PKWTT" | [KTR](features/kontrak/README.md) |
| [KTR-D9](features/kontrak/README.md#keputusan) | Audit kualitas data staging (Excel read-only) + kolom import mode "perbarui" | [KTR](features/kontrak/README.md) |
| [KTR-D10](features/kontrak/README.md#keputusan) | Urutan paket K1–K5 setelah simpan WIP R0; implementasi lewat Codex | [KTR](features/kontrak/README.md) |
| [KTR-D11](features/kontrak/README.md#keputusan) | Daftar "Kontrak akan habis" & pengingat terlihat SA + HR_ADMIN PT tanpa grant; `contract.manage` hanya untuk aksi (mengubah PLAN §4.3) | [KTR](features/kontrak/README.md) |
| [KTR-D12](features/kontrak/README.md#keputusan) | Koreksi data kontrak aktif tanpa pindah tahap (aksi tab Kepegawaian + import "Perbarui"); tahap beda lewat import = error | [KTR](features/kontrak/README.md) |
| [KTR-D13](features/kontrak/README.md#keputusan) | Upah harian THL & rupiah rekapnya: SA + HR_ADMIN ber-grant `labor.cost.read` (pengecualian "gaji tidak bisa di-grant", mengubah PLAN §4.2/§4.3) | [KTR](features/kontrak/README.md) |
| [KTR-D14](features/kontrak/README.md#keputusan) | Semua perubahan status (aksi kontrak, ubah kategori, nonaktifkan) di halaman Ubah Status; tombol profil = tautan ber-aksi + kembali; koreksi kecil tetap dialog; aturan KTR-D4 sama (mengubah jalur KTR-D4) | [KTR](features/kontrak/README.md) |
| [TM-D31](features/time-management/README.md#keputusan) | Export Excel data absen (Detail per crew & Flash), akses per PT | [TM](features/time-management/README.md) |
| [TM-D32](features/time-management/README.md#keputusan) | Absen sebagai aplikasi layar utama mandiri (mode standalone) | [TM](features/time-management/README.md) |
| [TM-D33](features/time-management/README.md#keputusan) | Data Absen Harian tampilan "Per karyawan" (switch lama/baru) | [TM](features/time-management/README.md) |
| [TM-D34](features/time-management/README.md#keputusan) | Export Detail absen: pilih karyawan, kelompok kolom & filter baris (mengubah sebagian TM-D31) | [TM](features/time-management/README.md) |
| [TM-D35](features/time-management/README.md#keputusan) | Shift site: 2 Shift 12 jam (07–19, 19–07) & 3 Shift 8 jam (07–15, 15–23, 23–07) per PT | [TM](features/time-management/README.md) |
| [TM-D36](features/time-management/README.md#keputusan) | Saran pola 2/3 shift per level & lokasi saat menyusun jadwal; menyimpang = peringatan | [TM](features/time-management/README.md) |
| [TM-D37](features/time-management/README.md#keputusan) | Jam kerja fleksibel HO: Telat/Pulang cepat tidak dihitung; saklar per PT (bawaan menyala) | [TM](features/time-management/README.md) |
| [TM-D38](features/time-management/README.md#keputusan) | Lapor cepat "Saya tidak masuk" (Paket A) | [TM](features/time-management/README.md) |
| [TM-D39](features/time-management/README.md#keputusan) | Lapor cepat paling lambat 7 hari setelah hari pertama, maks 7 hari per laporan, selama periode belum ditutup | [TM](features/time-management/README.md) |
| [TM-D40](features/time-management/README.md#keputusan) | Kuota lapor cepat 2 per bulan, diatur SA | [TM](features/time-management/README.md) |
| [TM-D41](features/time-management/README.md#keputusan) | Keputusan otomatis hari ke-7 (pengingat hari ke-5); Tutup Periode lebih awal menerapkan hasil yang sama | [TM](features/time-management/README.md) |
| [TM-D42](features/time-management/README.md#keputusan) | Jenis saat disetujui otomatis = jenis pilihan karyawan; tanpa jenis = cuti tahunan | [TM](features/time-management/README.md) |
| [TM-D43](features/time-management/README.md#keputusan) | Lapor cepat ditolak: penolak memilih potong cuti tahunan (bawaan) atau tanpa upah, alasan wajib, diaudit | [TM](features/time-management/README.md) |
| [TM-D44](features/time-management/README.md#keputusan) | Lonceng pengingat ke approver: maks 2/hari per pengajuan, jarak ≥ 1 jam, in-app + FCM | [TM](features/time-management/README.md) |
| [TM-D45](features/time-management/README.md#keputusan) | Notifikasi lapor cepat ke atasan rantai + HR PT, hanya tanggal (tanpa alasan/dokumen) | [TM](features/time-management/README.md) |
| [TM-D46](features/time-management/README.md#keputusan) | Approval berjenjang (Paket B) hanya untuk cuti, izin, lapor cepat | [TM](features/time-management/README.md) |
| [TM-D47](features/time-management/README.md#keputusan) | Tingkat atasan 1–3 per divisi/unit, diatur SA + HR ber-grant `org.structure.manage`; approver dari bagan | [TM](features/time-management/README.md) |
| [TM-D48](features/time-management/README.md#keputusan) | Tingkat atasan memutus berurutan 1→2→3, HR paralel; tingkat kosong dilewati, tanpa tingkat → HR saja | [TM](features/time-management/README.md) |
| [TM-D49](features/time-management/README.md#keputusan) | Paket A dan B dikerjakan paralel dengan kepemilikan file terpisah | [TM](features/time-management/README.md) |
| [TM-D50](features/time-management/README.md#keputusan) | Blokir cuti tahunan saat saldo habis (tanpa hutang baru; mengubah sebagian D-072) | [TM](features/time-management/README.md) |
| [TM-D51](features/time-management/README.md#keputusan) | Sumber tingkat 2–3 = rantai `managerId` (atasan dari atasan), mengikuti ORG-D9 | [TM](features/time-management/README.md) |
| [TM-D52](features/time-management/README.md#keputusan) | Jumlah tingkat melekat pada unit pengaju, mewarisi unit induk; bawaan 1 | [TM](features/time-management/README.md) |
| [TM-D53](features/time-management/README.md#keputusan) | Override SA/HR menutup semua tingkat atasan yang menunggu; alasan wajib, diaudit | [TM](features/time-management/README.md) |
| [TM-D54](features/time-management/README.md#keputusan) | Atasan berganti saat pengajuan berjenjang menunggu: approver tetap seperti saat dibuat | [TM](features/time-management/README.md) |
| [TM-D55](features/time-management/README.md#keputusan) | Lapor cepat ditolak bukan Alpha; dicatat cuti "Potong cuti" atau "Tanpa upah" | [TM](features/time-management/README.md) |
| [TM-D56](features/time-management/README.md#keputusan) | Approval lapor cepat dibuat saat jenis + alasan dilengkapi; hari ke-7 tanpa alasan disetujui otomatis | [TM](features/time-management/README.md) |
| [TM-D57](features/time-management/README.md#keputusan) | Operasi baru lapor cepat/berjenjang masuk `APP_OPERATION_IDS`; Oatse & tim mobile dikabari | [TM](features/time-management/README.md) |
| [TM-D58](features/time-management/README.md#keputusan) | Urutan kerja Paket A/B: DB + inti approval dulu, lalu rantai & lapor cepat, lalu web, lalu QA | [TM](features/time-management/README.md) |
| [TM-D59](features/time-management/README.md#keputusan) | Override HR pada rantai (melengkapi TM-D53) | [TM](features/time-management/README.md) |
| [TM-D60](features/time-management/README.md#keputusan) | Approver rantai yang akunnya nonaktif setelah pengajuan dibuat | [TM](features/time-management/README.md) |
| [TM-D61](features/time-management/README.md#keputusan) | Lapor cepat menarik Alpha harian `NO_ATTENDANCE` tanpa punch pada tanggalnya (pengecualian TM-D3) | [TM](features/time-management/README.md) |
| [TM-D62](features/time-management/README.md#keputusan) | Aturan rinci lapor cepat (kuota termasuk yang batal, batal hanya saat "Menunggu alasan", dll.) | [TM](features/time-management/README.md) |
| [TM-D63](features/time-management/README.md#keputusan) | Daftar pengajuan "semua" untuk approver rantai: tim + pengajuan yang ia approver rantainya | [TM](features/time-management/README.md) |
| [TM-D64](features/time-management/README.md#keputusan) | Label "Tanpa upah" untuk kelebihan hari lapor cepat | [TM](features/time-management/README.md) |
| [TM-D65](features/time-management/README.md#keputusan) | Lampiran wajib untuk semua jenis cuti/izin/sakit | [TM](features/time-management/README.md) |
| [TM-D66](features/time-management/README.md#keputusan) | Saklar per jenis cuti "Wajib foto lokasi" | [TM](features/time-management/README.md) |
| [TM-D67](features/time-management/README.md#keputusan) | Jenis baru "Izin keluar kota": tanpa kuota, memotong cuti tahunan, wajib foto lokasi | [TM](features/time-management/README.md) |
| [TM-D68](features/time-management/README.md#keputusan) | Foto lokasi sekali selama masa cuti, paling lambat hari terakhir; boleh diambil ulang | [TM](features/time-management/README.md) |
| [TM-D69](features/time-management/README.md#keputusan) | Foto lokasi tidak ada/terlambat = informasi saja (status, pengingat, HR diberi tahu H+1), tanpa dampak upah | [TM](features/time-management/README.md) |
| [TM-D70](features/time-management/README.md#keputusan) | Foto lokasi dari kamera langsung + GPS + jam server, tanpa galeri; bucket private `leave-location-photos` | [TM](features/time-management/README.md) |
| [TM-D71](features/time-management/README.md#keputusan) | Akses foto lokasi = lampiran cuti (pemilik, approver rantai, HR PT, SA), setiap buka diaudit | [TM](features/time-management/README.md) |
| [TM-D72](features/time-management/README.md#keputusan) | Retensi foto lokasi mengikuti retensi selfie absen | [TM](features/time-management/README.md) |
| [TM-D73](features/time-management/README.md#keputusan) | Peralihan aturan lampiran/foto lokasi: hanya pengajuan baru, saklar server | [TM](features/time-management/README.md) |
| [TM-D74](features/time-management/README.md#keputusan) | Keputusan otomatis hari ke-7 tanpa lampiran = Cuti tahunan *(diganti TM-D92)* | [TM](features/time-management/README.md) |
| [TM-D75](features/time-management/README.md#keputusan) | Semua 10 jenis bawaan wajib foto lokasi, termasuk Cuti tahunan | [TM](features/time-management/README.md) |
| [TM-D76](features/time-management/README.md#keputusan) | Aturan waktu foto lokasi tidak berubah | [TM](features/time-management/README.md) |
| [TM-D77](features/time-management/README.md#keputusan) | Pemilih jenis cuti dua langkah | [TM](features/time-management/README.md) |
| [TM-D78](features/time-management/README.md#keputusan) | Uji UI `/absen/cuti` sekali jalan oleh ui-worker, di luar repo | [TM](features/time-management/README.md) |
| [TM-D79](features/time-management/README.md#keputusan) | Draf pengajuan cuti + "Ajukan mirip ini" | [TM](features/time-management/README.md) |
| [TM-D80](features/time-management/README.md#keputusan) | Pengajuan hasil keputusan otomatis hari ke-7 tetap tanpa wajib foto lokasi | [TM](features/time-management/README.md) |
| [TM-D81](features/time-management/README.md#keputusan) | Isi draf di server (jenis, tanggal, alasan, lampiran; tanpa foto lokasi), autosave web | [TM](features/time-management/README.md) |
| [TM-D82](features/time-management/README.md#keputusan) | Masa berlaku draf = min(30 hari, mulai + 7 hari); kedaluwarsa = 404 | [TM](features/time-management/README.md) |
| [TM-D83](features/time-management/README.md#keputusan) | Tanpa tabel templat; hanya "Ajukan mirip ini" dari riwayat | [TM](features/time-management/README.md) |
| [TM-D84](features/time-management/README.md#keputusan) | Akses draf: pemilik + SA (SA tidak boleh mengirim) | [TM](features/time-management/README.md) |
| [TM-D85](features/time-management/README.md#keputusan) | Lapor cepat bentrok izin hari yang sama dicatat ⚠, tanpa uji ulang | [TM](features/time-management/README.md) |
| [TM-D86](features/time-management/README.md#keputusan) | Tombol kartu "Pengajuan saya" diperbesar | [TM](features/time-management/README.md) |
| [TM-D87](features/time-management/README.md#keputusan) | Jatah untuk karyawan yang dibuat setelah grant tahunan *(aturan jatah diganti TM-D103; rilis ditahan sampai saklar TM-D102)* | [TM](features/time-management/README.md) |
| [TM-D88](features/time-management/README.md#keputusan) | Grant melewati karyawan yang sudah di-import saldonya tahun itu | [TM](features/time-management/README.md) |
| [TM-D89](features/time-management/README.md#keputusan) | Cron `leave-daily` memanggil grant setiap hari | [TM](features/time-management/README.md) |
| [TM-D90](features/time-management/README.md#keputusan) | App mobile ditunda; `leaveLocationPhotoRequired` bawaan mati *(staging menyala sejak gel. 52, 2026-12-10)* | [TM](features/time-management/README.md) |
| [TM-D91](features/time-management/README.md#keputusan) | Risiko GRANT dobel dicatat *(diatasi TM-D100)* | [TM](features/time-management/README.md) |
| [TM-D92](features/time-management/README.md#keputusan) | Keputusan otomatis hari ke-7 kembali ke TM-D42 (mengganti TM-D74) | [TM](features/time-management/README.md) |
| [TM-D93](features/time-management/README.md#keputusan) | Hari CUTI BERSAMA bukan libur perusahaan; diambil lewat pengajuan | [TM](features/time-management/README.md) |
| [TM-D94](features/time-management/README.md#keputusan) | Jenis `CUTI_BERSAMA` "Cuti bersama" | [TM](features/time-management/README.md) |
| [TM-D95](features/time-management/README.md#keputusan) | Approval Cuti bersama seperti cuti biasa | [TM](features/time-management/README.md) |
| [TM-D96](features/time-management/README.md#keputusan) | Saldo boleh minus untuk Cuti bersama | [TM](features/time-management/README.md) |
| [TM-D97](features/time-management/README.md#keputusan) | Cron cuti bersama memotong hari tanpa pengajuan + label "tanpa pengajuan" | [TM](features/time-management/README.md) |
| [TM-D98](features/time-management/README.md#keputusan) | Cuti bersama tidak dipotong dua kali (cron vs pengajuan, entri pembalik) | [TM](features/time-management/README.md) |
| [TM-D99](features/time-management/README.md#keputusan) | Import saldo selisih 0 tetap mencatat penanda agar grant melewatinya | [TM](features/time-management/README.md) |
| [TM-D100](features/time-management/README.md#keputusan) | Grant dikunci per tahun (advisory lock + baca ulang dalam transaksi) | [TM](features/time-management/README.md) |
| [TM-D101](features/time-management/README.md#keputusan) | Path foto lokasi sekali pakai (dipakai baris lain → 422) | [TM](features/time-management/README.md) |
| [TM-D102](features/time-management/README.md#keputusan) | Saklar env `LEAVE_DAILY_GRANT_ENABLED` (bawaan mati) untuk grant otomatis | [TM](features/time-management/README.md) |
| [TM-D103](features/time-management/README.md#tm-d103) | Prorata & waktu pemberian jatah: prorata langsung di tahun masuk | [TM](features/time-management/README.md) |
| [TM-D104](features/time-management/README.md#tm-d104) | Sisa cuti tahun lalu bisa dipakai s.d. 31 Maret (mengganti hangus 31 Des TM-D9) | [TM](features/time-management/README.md) |
| [TM-D105](features/time-management/README.md#tm-d105) | Pelunasan hutang menunggu saldo tahun baru; import saldo = net hutang | [TM](features/time-management/README.md) |
| [TM-D106](features/time-management/README.md#tm-d106) | Cron cuti bersama memakai tanggal liburnya sebagai acuan | [TM](features/time-management/README.md) |
| [TM-D107](features/time-management/README.md#tm-d107) | Pembatalan potongan cron cuti bersama hanya oleh pengajuan kategori cuti tahunan | [TM](features/time-management/README.md) |
| [TM-D108](features/time-management/README.md#tm-d108) | TM-D104 = satu saklar kode `LEAVE_CARRY_UNTIL_MARCH` | [TM](features/time-management/README.md) |
| [TM-D109](features/time-management/README.md#tm-d109) | Tanpa pemberitahuan saldo cuti minus di tampilan karyawan (web); aturan saldo tidak berubah | [TM](features/time-management/README.md) |
| [TM-D110](features/time-management/README.md#tm-d110) | Perubahan crew oleh Super Admin langsung berlaku tanpa persetujuan (mengubah TM-D24, hanya jenis CREW) | [TM](features/time-management/README.md) |
| [ESS-D1](features/ess/README.md#ess-d1) | Satu Portal Karyawan: PWA `/absen` diperluas (Beranda/Absen/Pengajuan/Slip/Profil), isi `/ess` → Profil; app mengikuti; mockup sebelum commit (mengubah TM-D30, saklar `selfService`) | [ESS](features/ess/README.md) |
| [ESS-D2](features/ess/README.md#ess-d2) | "Pengajuan gaji" = Reimbursement multi-item, bukti wajib per item, total otomatis, tanpa batas nominal | [ESS](features/ess/README.md) |
| [ESS-D3](features/ess/README.md#ess-d3) | Reimbursement: Atasan → HR_ADMIN PT/SA via mesin approval, lalu tandai Dibayar; tanpa grant baru | [ESS](features/ess/README.md) |
| [ESS-D4](features/ess/README.md#ess-d4) | "Pengajuan lainnya" = Form Administrasi berjenis, langsung ke HR PT (HR_ADMIN/HR_PERSONNEL + SA), Selesai + dokumen / Ditolak (mengubah IAM-D1 untuk aksi ini) | [ESS](features/ess/README.md) |
| [ESS-D5](features/ess/README.md#ess-d5) | Cuti pindah ke portal saja; logika/API cuti tetap (kartu tm-cuti) | [ESS](features/ess/README.md) |
| [ESS-D6](features/ess/README.md#ess-d6) | Urutan E0–E3 web dulu, E4 app per fase; semua di balik `FEATURES` | [ESS](features/ess/README.md) |
| [ESS-D7](features/ess/README.md#ess-d7) | Pengajuan kasbon = backlog; hanya cicilan kasbon dari impor yang tampil | [ESS](features/ess/README.md) |
| [PAY-D1](features/payroll/README.md#pay-d1) | Slip gaji dari impor per periode; hitung otomatis D-012 ditunda sadar ke Fase 8 | [PAY](features/payroll/README.md) |
| [PAY-D2](features/payroll/README.md#pay-d2) | Akses slip: SA + HR_ADMIN ber-grant `payroll.payslip.manage` per PT (mengubah PROMPT §3 #6 / D-011 / PLAN §4.2) | [PAY](features/payroll/README.md) |
| [PAY-D3](features/payroll/README.md#pay-d3) | Komponen slip = 12 kolom tetap template pengguna | [PAY](features/payroll/README.md) |
| [PAY-D4](features/payroll/README.md#pay-d4) | Periode bulan + PT + cut-off; Draf → Terbit → Revisi n berversi (mengubah PLAN §5.5 lock untuk jalur impor) | [PAY](features/payroll/README.md) |
| [PAY-D5](features/payroll/README.md#pay-d5) | Lihat slip setelah login; PDF bersandi DDMMYYYY; tidak dikirim email/WA; lihat & unduh diaudit | [PAY](features/payroll/README.md) |
| [PAY-D6](features/payroll/README.md#pay-d6) | Kompensasi (lembur, THR, bonus, potongan absen, cicilan kasbon) = sheet kedua impor, total bersih sendiri, THP tetap | [PAY](features/payroll/README.md) |
| [PAY-D7](features/payroll/README.md#pay-d7) | File impor = tabel massal dari sistem; validasi semua-atau-tidak; total & THP dihitung sistem | [PAY](features/payroll/README.md) |
| [PAY-D8](features/payroll/README.md#pay-d8) | Template pengguna = tampilan slip (layar + PDF); kepala dibekukan saat terbit | [PAY](features/payroll/README.md) |
| [ESS-D8](features/ess/README.md#ess-d8) | Saklar portal: `essPortal`, `payslip`, `reimbursement`, `adminRequests`; `selfService` tetap untuk admin ubah data | [ESS](features/ess/README.md) |
| [ESS-D9](features/ess/README.md#ess-d9) | Bukti reimbursement & lampiran form di bucket private baru `ess-attachments` | [ESS](features/ess/README.md) |
| [ESS-D10](features/ess/README.md#ess-d10) | Reimbursement memakai approval `PARALLEL` yang ada + tanda "menunggu atasan" | [ESS](features/ess/README.md) |
| [PAY-D9](features/payroll/README.md#pay-d9) | PDF slip dibuat saat diunduh dari versi beku, tidak disimpan | [PAY](features/payroll/README.md) |
| [PAY-D10](features/payroll/README.md#pay-d10) | HR ber-grant slip tidak mengimpor/merevisi baris slip dirinya; SA yang mengisi | [PAY](features/payroll/README.md) |
| [ESS-D11](features/ess/README.md#ess-d11) | Form Administrasi sesuai tafsiran: jenis SA/HR, tanpa atasan, Selesai + dokumen / Ditolak; surat otomatis = lanjut | [ESS](features/ess/README.md) |
| [PAY-D11](features/payroll/README.md#pay-d11) | Tanggal lahir kosong → unduhan PDF slip ditahan, rincian layar tetap | [PAY](features/payroll/README.md) |
| [PAY-D12](features/payroll/README.md#pay-d12) | Periode slip: karyawan aktif kapan pun dalam bulan, PT saat cut-off; nonaktif → SA/HR unduhkan PDF | [PAY](features/payroll/README.md) |
| [PAY-D21](features/payroll/README.md#pay-d21) | Total bersih Kompensasi = Lembur + THR + Bonus − Potongan Absen − Cicilan Kasbon | [PAY](features/payroll/README.md) |
| [PAY-D22](features/payroll/README.md#pay-d22) | Info pendukung "hari tidak hadir" = Alpha saja | [PAY](features/payroll/README.md) |
| [PAY-D23](features/payroll/README.md#pay-d23) | Periode E1 & rentang info pendukung = bulan kalender; cut-off hanya tampilan | [PAY](features/payroll/README.md) |
| [PAY-D24](features/payroll/README.md#pay-d24) | Dua jalur (impor E1 / hitung Fase 8 Mat), satu skema `payroll`; PAY-D13–D20 dicadangkan untuk keputusan Mat | [PAY](features/payroll/README.md) |
| [PAY-D25](features/payroll/README.md#pay-d25) | PDF slip serah (SA/HR ber-grant) memuat NPWP/rekening utuh; layar admin tetap tersamar tanpa grant baca | [PAY](features/payroll/README.md) |
| [PAY-D26](features/payroll/README.md#pay-d26) | Batasan E1: PT tabel massal = PT karyawan saat ini (riwayat PT → Backlog) | [PAY](features/payroll/README.md) |
| [PK-D1](features/penilaian-kinerja/README.md#keputusan) | Penilaian kinerja dibuka sebagai prototipe; **diratifikasi pengguna 2026-12-10**: masuk Rilis 1 cakupan lengkap (rancangan & implementasi lanjutan di branch Mat) | [PK](features/penilaian-kinerja/README.md) |
| [PK-D2](features/penilaian-kinerja/README.md#keputusan) | Templat penilaian di kode (G12/G3, skala 1–4, tanpa bobot) dengan `templateCode` + `templateRevision` | [PK](features/penilaian-kinerja/README.md) |
| [PK-D3](features/penilaian-kinerja/README.md#keputusan) | Rumus total, persen (2 desimal), predikat dari total memakai batas formulir | [PK](features/penilaian-kinerja/README.md) |
| [PK-D4](features/penilaian-kinerja/README.md#keputusan) | Periode = semester + tahun; satu penilaian per karyawan per periode | [PK](features/penilaian-kinerja/README.md) |
| [PK-D5](features/penilaian-kinerja/README.md#keputusan) | Data karyawan dari HRIS (jabatan, grade, divisi baca-saja); templat dari grade | [PK](features/penilaian-kinerja/README.md) |
| [PK-D6](features/penilaian-kinerja/README.md#keputusan) | Penilai = atasan langsung, Superior = atasan penilai; bisa diganti | [PK](features/penilaian-kinerja/README.md) |
| [PK-D7](features/penilaian-kinerja/README.md#keputusan) | Saklar dev-only `FEATURES.appraisalPrototype`; prototipe menyimpan di localStorage, akses SA & HR_ADMIN | [PK](features/penilaian-kinerja/README.md) |
| [PK-D8](features/penilaian-kinerja/README.md#pk-d8) | Ratifikasi cakupan: penilaian kinerja jadi fitur sungguhan dengan alur lengkap (mengganti PK-D1, PK-D7) | [PK](features/penilaian-kinerja/README.md) |
| [PK-D9](features/penilaian-kinerja/README.md#pk-d9) | Alur: HR membuat draf → Penilai mengisi & mengajukan → Superior menyetujui/menolak | [PK](features/penilaian-kinerja/README.md) |
| [PK-D10](features/penilaian-kinerja/README.md#pk-d10) | Karyawan melihat hasil final lengkap setelah disetujui Superior, tanpa tanda terima | [PK](features/penilaian-kinerja/README.md) |
| [PK-D11](features/penilaian-kinerja/README.md#pk-d11) | Terkunci setelah disetujui; HR/SA buka ulang dengan alasan wajib, revisi +1 | [PK](features/penilaian-kinerja/README.md) |
| [PK-D12](features/penilaian-kinerja/README.md#pk-d12) | Rilis 1 web/PWA saja; saklar `FEATURES.appraisal`, rilis `false` | [PK](features/penilaian-kinerja/README.md) |
| [PK-D13](features/penilaian-kinerja/README.md#pk-d13) | Tolak wajib catatan (API 400 + CHECK) | [PK](features/penilaian-kinerja/README.md) |
| [PK-D14](features/penilaian-kinerja/README.md#pk-d14) | Notifikasi PK tanpa push | [PK](features/penilaian-kinerja/README.md) |
| [PK-D15](features/penilaian-kinerja/README.md#pk-d15) | Selama dibuka ulang karyawan tidak melihat hasil | [PK](features/penilaian-kinerja/README.md) |

## 9. Keputusan Terbuka

Daftar & status terkini: [PROGRESS — Keputusan terbuka](PROGRESS.md#keputusan-terbuka). Pertanyaan lengkap + rekomendasi OD-1–OD-15: [decisions.md](decisions.md#keputusan-terbuka-od-1od-15). OD baru ditulis di README fitur dengan prefix (`TM-OD1`).

## 10. Risiko & Mitigasi

| Risiko | Mitigasi |
|---|---|
| Batas modul bocor seiring waktu | dependency-cruiser di CI; review PR memeriksa import lintas modul. |
| Salah hitung payroll tanpa periode paralel | Golden cases terverifikasi pihak luar (OD-3), TDD, perhitungan deterministik, snapshot. |
| Hanya SUPER_ADMIN yang memegang gaji (tidak ada maker–checker) | Diterima untuk skala ini; semua aksi payroll diaudit; dianjurkan > 1 SUPER_ADMIN. |
| Bun runtime Vercel masih beta | Tanpa API khusus Vercel di logika bisnis; `Dockerfile` api siap untuk pindah host. |
| Batas koneksi database dari serverless | Transaction pooler Supabase + pool kecil per instance. |
| Development bergantung pada Supabase staging (D-023): internet, dan project Free di-pause setelah ± 7 hari tidak aktif | Staging dipakai rutin; jika ter-pause, pulihkan dari dashboard. Pertimbangkan staging di paket berbayar saat OD-4 diputuskan. Test otomatis tidak bergantung pada staging. |
| Batas kirim Google Workspace (± 2.000 email/hari per akun; cek ulang) terlampaui, atau akun pengirim dikunci Google | Email aplikasi lokal hanya ke log; tidak ada email massal; tidak mengirim ke alamat fiktif; `email_outbox` + cron `email-retry` menampung email gagal; pindah ke SMTP relay Workspace bila perlu. |
| Pelanggaran ToS Vercel Hobby untuk penggunaan komersial | Pindah ke team kantor berpaket berbayar sebelum data asli (OD-4). ✔ Selesai untuk Vercel 2026-10-16 (FND-D1). |
| Kebocoran data pribadi (UU No. 27/2022 PDP) | RBAC + grant, audit log, bucket private, email tanpa data sensitif, tidak log PII, retensi selfie. |
| Perbedaan Linux vs Windows (dual boot) | `.gitattributes` LF, script via Bun (bukan bash), verifikasi di kedua OS di Fase 1. |
| GPS palsu (fake GPS) | Diterima di v1 — PWA tidak bisa mendeteksi aplikasi pemalsu lokasi (D-067); mitigasi: selfie, label di luar radius/akurasi rendah, approval MANAGER + HR setiap hari (D-068); bisa diperketat di aplikasi native. |
| Beban approval harian (± 2 keputusan per karyawan per hari, D-068) | Persetujuan massal, filter "hanya yang berlabel", badge & ringkasan harian (bukan notifikasi per absen); batas waktu & pengingat OD-15. |
| Area site tanpa sinyal (absen wajib online) | Karyawan mengajukan koreksi absensi; bila tidak, ALPHA + surat pernyataan saat tutup periode (D-071). |
| Scope creep | Ide baru masuk Backlog PROGRESS, tidak dikerjakan di luar fase aktif. |
