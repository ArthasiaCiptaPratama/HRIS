# PROMPT — Protokol Kerja HRIS

> **Fungsi file ini:** menjelaskan **bagaimana bekerja** di projek ini: protokol setiap sesi, aturan emas, konvensi kode/API/DB/Git, Definition of Done, dan **template prompt siap salin**.
> Berlaku untuk **AI agent** (Claude Code, dll.) dan **developer manusia**. Ikuti aturan di sini apa adanya. Jika ada aturan yang menghalangi pekerjaan, **tanyakan dulu** sebelum melanggarnya.

---

## 1. Urutan Membaca di Awal Sesi

Dokumen disusun **induk → anak** (peta lengkap: [docs/README.md](README.md)). Baca seperlunya:

1. **`docs/PROMPT.md`** (file ini), terutama §3 Aturan Emas.
2. **`docs/PROGRESS.md`** (induk): status per fitur, fokus, blocker, keputusan terbuka.
3. **`docs/features/<fitur>/README.md`** fitur yang akan dikerjakan: checklist, keputusan fitur, sisa pekerjaan, tautan QA & kode. `design.md` fitur hanya bila menyentuh desainnya.
4. **`docs/PLAN.md`**: bagian yang relevan (model akses §4 dan aturan bisnis §5 hampir selalu relevan). Isi lengkap keputusan lama: `docs/decisions.md`.
5. **`docs/CODEMAP.md`** → **`docs/codemap/<modul>.md`** modul yang akan disentuh.
6. Kode yang benar-benar akan diubah.

Jangan membaca seluruh repo atau seluruh dokumen tanpa tujuan. Log lama (`docs/archive/`) hanya dibuka bila perlu menelusuri sejarah.

**Cek jalur dulu (D-043):** jalankan `git branch --show-current` / `git worktree list`. Folder `HRIS` = **develop** (kemajuan), folder `HRIS-rilis` = **rilis** (yang tampil di staging/presentasi). Isi kode, dokumen, dan saklar `FEATURES` kedua folder **sengaja berbeda** — jangan menganggapnya sebagai selisih yang harus diperbaiki. Status masing-masing jalur ada di **`docs/RELEASE.md`**, termasuk **tabel "Antrean push / rilis"** (§2): daftar commit develop yang belum di-push/dirilis beserta migrasi & kebutuhan data staging. Jangan push atau merge ke rilis tanpa izin pemilik projek; setelah setiap langkah, perbarui kolom Status di tabel itu.

---

## 2. Protokol Sesi

Rincian operasional (kapan bertanya, status per poin, pengisian PROGRESS, format laporan) ada di skill **`.claude/skills/hris-workflow/`**, yang wajib dipakai untuk setiap tugas.

| Langkah | Yang dilakukan |
|---|---|
| **1. Orientasi** | Baca sesuai §1. Sebutkan fitur & fase, item checklist (README fitur) yang akan dikerjakan, dan keputusan terbuka yang relevan. |
| **2. Rencana** | Tulis rencana singkat: poin kerja, file yang akan dibuat/diubah, test, aksi keluar, dan risiko. **Selalu tunggu persetujuan** sebelum mulai (kecuali pertanyaan/penjelasan dan pemeriksaan read-only). |
| **3. Kerjakan** | Satu poin dalam satu waktu; setelah tiap poin: cek relevan, perbarui checklist di **README fitur**, status singkat, lanjut. Langkah baru → sub-item checklist fitur "(tambahan YYYY-MM-DD)". Test dulu untuk policy & payroll (TDD). Ikuti konvensi §4–§9. **Setiap aksi keluar** (commit, push, PR, deploy, tulis ke layanan luar) ditanyakan tepat sebelum dijalankan; `main` hanya atas permintaan eksplisit. |
| **4. Verifikasi** | Jalankan `bun run typecheck`, `bun run lint`, `bun run check:boundaries`, dan test yang relevan. Laporkan hasil apa adanya, termasuk yang gagal. |
| **5. Catat** | Perbarui **README fitur** (status, checklist, keputusan berprefix) + **`log.md` fitur** (satu entri), **`codemap/<modul>.md`** (file/tabel baru), **RELEASE** bila ada commit/push/rilis. **Induk** (PROGRESS: baris fitur, fokus, log ringkas satu baris; indeks PLAN §8) diperbarui oleh yang menggabungkan ke develop — di branch develop itu sendiri: langsung. Tutup dengan laporan akhir format `hris-workflow`. |

Sesi tidak dianggap selesai sebelum langkah 5 dilakukan.

---

## 3. Aturan Emas

1. **Kerjakan fase/fitur aktif saja.** Ide di luar cakupan masuk Backlog di PROGRESS.
2. **Jangan memutuskan keputusan terbuka (OD) sendiri.** Kalau tugas bergantung pada OD, berhenti dan tanyakan.
3. **Batas modul mutlak:** modul lain hanya boleh di-import lewat `modules/<modul>/index.ts`. Tidak ada query ke tabel modul lain, termasuk lewat `include` Prisma.
4. **FK lintas modul hanya ke modul inti** (`employee`, `organization`).
5. **Setiap endpoint punya cek akses eksplisit** di `<modul>.policy.ts`. Default-nya **tolak**. UI yang menyembunyikan tombol bukan pengganti cek di API.
6. **Nominal gaji hanya untuk SUPER_ADMIN**, kecuali pengecualian yang diputus pengguna: HR_ADMIN ber-grant `labor.cost.read` untuk upah harian THL (KTR-D13) dan ber-grant `payroll.payslip.manage` untuk slip gaji impor ([PAY-D2](features/payroll/README.md#pay-d2)), masing-masing hanya di PT yang ditugaskan; karyawan melihat slipnya sendiri. Tidak ada endpoint, log, email, notifikasi, atau respons lain yang membocorkannya ke pihak lain.
7. **Data sensitif** (NIK, NPWP, KK, rekening, alamat, gaji, selfie, dokumen) **tidak pernah** ditulis ke log, pesan error, atau email.
8. **Semua input divalidasi dengan Zod** di batas sistem: body, query, params, env, file import, dan respons pihak luar.
9. **Waktu absensi selalu dari server.** Jam perangkat tidak pernah dipercaya.
10. **Tarif pajak/BPJS tidak pernah di-hardcode.** Selalu dari tabel konfigurasi.
11. **Migrasi yang sudah di-merge tidak pernah diedit.** Perubahan skema = migrasi baru.
12. **Prisma tidak pernah menyentuh skema milik Supabase** (`auth`, `storage`, dll.).
13. **Rahasia tidak pernah di-commit.** Hanya `.env.example` tanpa nilai. `SUPABASE_SERVICE_ROLE_KEY` tidak pernah ada di kode frontend.
14. **Aksi sensitif menulis audit log**: perubahan role/grant, akses & perubahan data sensitif, keputusan approval & override, semua aksi payroll.
15. **Jangan klaim selesai tanpa verifikasi.** Sebutkan perintah yang dijalankan dan hasilnya.
16. **Dokumen instruksi ikut diperbarui** di commit yang sama dengan perubahan kodenya (README/log fitur, `codemap/`).

---

## 4. Konvensi Kode (TypeScript)

- **TypeScript strict** (`"strict": true`). Hindari `any`; gunakan `unknown` + validasi Zod.
- **ESM** di semua workspace.
- **Penamaan:**
  - file `kebab-case` atau `<modul>.<peran>.ts`
  - variabel/fungsi `camelCase`
  - tipe/kelas/komponen React `PascalCase`
  - konstanta `UPPER_SNAKE_CASE`
- **Bahasa kode:** identifier, nama tabel/kolom, dan pesan log dalam **bahasa Inggris**. Teks yang tampil ke pengguna dalam **bahasa Indonesia**.
- **Tipe dari Zod:** `type X = z.infer<typeof xSchema>`. Jangan menulis tipe yang sama dua kali.
- **Error:** lempar turunan `AppError` (mis. `NotFoundError`, `ForbiddenError`, `ConflictError`, `BusinessRuleError`), jangan `throw new Error("...")` mentah di logika bisnis.
- **Uang:** jangan pernah memakai `number` JS untuk nominal. Pakai `Prisma.Decimal` untuk perhitungan dan tulis aturan pembulatan secara eksplisit.
- **Tanggal & waktu:** simpan `timestamptz` UTC. Logika bisnis harian Time Management & cuti (telat, hari kerja, roster, periode) memakai zona dari pengaturan TM (`time_settings.timezone`, bawaan `Asia/Makassar`; helper `settingsToday()`, TM-D21/D22); modul lain memakai `Asia/Jakarta`. Kolom tanggal murni (tanggal cuti, hari libur) memakai tipe `date`.
- **Komentar** hanya untuk menjelaskan *kenapa*, bukan *apa*. Aturan bisnis yang tidak jelas dari kode diberi rujukan ke PLAN (mis. `// PLAN §5.2: satu penolakan = REJECTED final`).
- **Format & lint:** Biome. Jangan menonaktifkan aturan tanpa komentar alasan.

### Layer dalam modul
| File | Boleh | Tidak boleh |
|---|---|---|
| `routes` | Definisi route OpenAPI, validasi, panggil policy & service, bentuk respons | Query Prisma, logika bisnis |
| `policy` | Keputusan akses murni: (aktor, aksi, target) → boolean/alasan | Query DB langsung (data target diberikan oleh pemanggil) |
| `service` | Aturan bisnis, transaksi, memanggil repository & `index.ts` modul lain, audit | Mengakses `Context` Hono, query Prisma langsung |
| `repository` | Query Prisma ke tabel modul sendiri | Aturan bisnis, akses tabel modul lain |
| `index.ts` | Mengekspor fungsi service yang boleh dipakai modul lain + tipe publik | Mengekspor repository atau detail internal |

---

## 5. Konvensi API

- **Base path:** `/api/v1`. Resource berupa **kata benda jamak kebab-case**: `/leave-requests`, `/work-locations`.
- **Aksi non-CRUD** memakai sub-resource kata kerja: `POST /leave-requests/:id/cancel`, `POST /approvals/:id/decide`.
- **Method:** `GET` baca · `POST` buat/aksi · `PATCH` ubah sebagian · `DELETE` hapus (soft delete bila data punya nilai arsip).
- **JSON field:** `camelCase`.
- **Envelope sukses:**
  ```json
  { "data": { ... }, "meta": { "page": 1, "pageSize": 20, "total": 134 } }
  ```
  `meta` hanya ada pada daftar berpaginasi.
- **Envelope error:**
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Pesan untuk pengguna", "details": [ ... ], "requestId": "..." } }
  ```
- **Status code & kode error:**

| HTTP | `code` | Kapan |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Input tidak lolos Zod |
| 401 | `UNAUTHENTICATED` | Token tidak ada/tidak valid/kedaluwarsa |
| 403 | `FORBIDDEN` | Login, tapi tidak berhak (role/grant/tim) |
| 404 | `NOT_FOUND` | Data tidak ada **atau** tidak boleh diketahui keberadaannya |
| 409 | `CONFLICT` | Duplikat / bentrok status (mis. kontrak overlap) |
| 422 | `BUSINESS_RULE_VIOLATION` | Melanggar aturan bisnis (mis. saldo cuti tidak cukup) |
| 500 | `INTERNAL_ERROR` | Tidak terduga (detail hanya di log server) |

- **Paginasi:** `?page=1&pageSize=20` (maks 100). **Filter:** query param bernama jelas (`?departmentId=&status=`). **Urutan:** `?sort=joinDate:desc`. **Pencarian:** `?q=`.
- **OpenAPI:** setiap route didefinisikan dengan `@hono/zod-openapi` (termasuk respons error), supaya dokumen di `/api/v1/openapi.json` selalu lengkap untuk tim mobile.
- **Kontrak bertipe untuk app mobile (MOB-D7/MOB-D17):** body & respons 200 setiap rute memakai skema Zod nyata, **bukan** `z.record(z.string(), z.unknown())` / `dataEnvelope(z.unknown())`. Skema respons diberi nama (`.openapi("Nama")`) di `<file>.contract.ts` dan dikunci ke tipe service: `assertExact<z.infer<typeof skema>, TipeService>(true)` (`core/contract.ts`; `Jsonify<T>` bila ada Date/Decimal). Field nullable yang merujuk skema bernama memakai `nullableRef(skema)`, bukan `.nullable()`. Header `X-App-Version` (426) & `Idempotency-Key` (punch) lihat `features/mobile`. **`operationId`** (= nama method klien Dart) dibuat otomatis di `core/openapi.ts` (`getAttendanceDaysById`); endpoint yang dipakai app diberi nama di `APP_OPERATION_IDS` — **mengganti path/method endpoint app berarti memperbarui peta itu** (test `core/__tests__/openapi.test.ts` gagal bila tertinggal).
- **Respons disaring sesuai akses:** field sensitif dihilangkan dari respons (bukan hanya disembunyikan di UI) bila aktor tidak berhak.
- **Header:** `Authorization: Bearer <jwt Supabase>`, `X-Request-Id` (dibuat server bila tidak dikirim, dikembalikan di respons).

---

## 6. Konvensi Database & Prisma

- **Satu file `.prisma` per modul** di `apps/api/prisma/schema/`. Setiap model diberi `@@schema("<modul>")`.
- **Model** `PascalCase` tunggal → **tabel** `snake_case` jamak via `@@map`. **Field** `camelCase` → **kolom** `snake_case` via `@map`.
- **Primary key:** `id String @id @default(uuid()) @db.Uuid`.
- **Kolom wajib:** `createdAt`, `updatedAt`. Tambahkan `deletedAt` hanya untuk data yang di-soft delete.
- **Uang:** `Decimal @db.Decimal(15, 2)`. **Koordinat:** `Decimal @db.Decimal(9, 6)`.
- **Enum:** enum Prisma untuk himpunan tetap (status, role). Himpunan yang diatur SUPER_ADMIN (jenis izin, komponen gaji) disimpan di **tabel**, bukan enum.
- **Relasi lintas modul:** FK hanya ke `employee`/`organization` (PLAN §3.2). Di luar itu simpan UUID tanpa relasi.
- **Migrasi:**
  - lokal: `bun run db:migrate` (`prisma migrate dev --name <deskripsi_snake_case>`)
  - staging/produksi: `bun run db:deploy`
  - migrasi di-commit bersama perubahan skemanya
  - migrasi yang sudah di-merge **tidak pernah diedit**
- **SQL mentah** (mis. index khusus, constraint yang tidak didukung Prisma) ditambahkan ke file migrasi hasil `--create-only` dan diberi komentar alasan. SQL mentah tidak boleh merujuk skema milik Supabase (`auth`, `storage`), karena migrasi juga harus jalan di PostgreSQL lokal (D-023).
- **Transaksi:** perubahan yang harus atomik (approval final + potong saldo, lock payroll) memakai `prisma.$transaction`.
- **Seed** hanya berisi data dummy. Data asli tidak pernah masuk seed atau repo. Email di seed memakai plus-addressing milik developer (PLAN §3.3), bukan alamat fiktif yang bisa menerima email.
- **Portabilitas (D-023):** migrasi harus lulus di PostgreSQL polos dan di Supabase. Jangan memakai `CREATE EXTENSION` atau objek milik Supabase. Skema modul tidak pernah ditambahkan ke *Exposed schemas* Data API Supabase.

---

## 7. Konvensi Frontend

- Satu folder per modul di `src/features/<modul>/` berisi `pages/`, `components/`, `api.ts` (hook TanStack Query), dan `schemas.ts`.
- **Server state** lewat TanStack Query, bukan `useState` + `useEffect` fetch manual.
- **Form:** React Hook Form + `zodResolver`, memakai skema dari `@hris/shared` bila sama dengan API.
- **Tabel:** komponen `DataTable` bersama (TanStack Table) dengan paginasi server-side.
- **Akses di UI:** menu dan tombol disembunyikan memakai `lib/access.ts`, tapi **API tetap sumber kebenaran**. Tangani 403 dengan pesan yang jelas.
- **Teks UI** bahasa Indonesia. Format tanggal `dd MMM yyyy`, zona `Asia/Jakarta`, uang `Rp 1.234.567`.
- **Selfie:** ambil dari kamera (`getUserMedia`), kompres di client, upload ke signed URL. Input file dari galeri tidak disediakan.
- Komponen shadcn/ui di `components/ui/` boleh disesuaikan, tapi perubahan besar dicatat.

---

## 8. Konvensi Git

### Branch & alur (D-043: dua jalur)
```
HRIS/Oatse/Linux-Windows (develop) ──merge s.d. commit──▶ HRIS/Oatse/rilis ──PR──▶ HRIS/debug/database ──PR──▶ HRIS/debug/fe-be ──PR──▶ main
   folder /HRIS                         (satu arah)        folder /HRIS-rilis
```
| Branch | Fungsi | Syarat PR masuk |
|---|---|---|
| `HRIS/Oatse/Linux-Windows` | **Develop**: kerja harian, commit & push bebas | – (tidak di-PR langsung ke `HRIS/debug/*`) |
| `HRIS/Oatse/rilis` *(sebelum 2026-10-05: `HRIS/Oatse/rilis-import`)* | **Rilis**: isi yang dipresentasikan & di-deploy; git worktree `/mnt/winD/WORK/Magang/HRIS-rilis` | Hanya menerima merge dari develop (atau perbaikan presentasi yang lalu dibawa balik ke develop) |
| `HRIS/<nama>/…` (rekan tim, mis. `HRIS/Mat/…`) | Kerja harian rekan tim | – |
| `HRIS/mobile-app` | **BE untuk app mobile** (fitur bersama, MOB-D16); git worktree `/mnt/winD/WORK/Magang/HRIS-mobile`, DB lokal `hris_mobile`. Menerima merge dari develop; digabung ke develop per tahap | Verifikasi penuh hijau di worktree |
| `HRIS/debug/database` | Verifikasi migrasi di PostgreSQL **lokal** & CI | `db:reset` + `db:migrate` bersih di lokal, seed jalan, CI (migrasi dari DB kosong + test integration) hijau |
| `HRIS/debug/fe-be` | Uji integrasi FE+BE di **staging** (Vercel project staging, D-036 + Supabase staging) | CI hijau, `db:deploy` ke staging sukses, uji manual alur yang berubah |
| `main` | Stabil / produksi | CI hijau, review pembimbing/atasan |

- Branch kerja **tidak boleh** diberi sub-branch `HRIS/Oatse/Linux-Windows/...`, karena Git menolak nama yang sekaligus branch dan "folder". Jika butuh branch sementara, gunakan nama sejajar, mis. `HRIS/Oatse/eksperimen-x`.
- Jangan force-push ke `HRIS/debug/*` atau `main`.

### Develop & rilis (D-043)
- **Develop** di-commit **per fitur dan berurutan** (satu fitur = satu/beberapa commit yang berdampingan), supaya rilis bisa berhenti di commit mana pun.
- **Menyiapkan presentasi/rilis** (di folder `HRIS-rilis`):
  1. `git merge <commit develop terakhir yang mau ditunjukkan>` (bukan cherry-pick).
  2. Atur saklar `apps/web/src/app/feature-flags.ts` sesuai materi; menu yang belum mau ditunjukkan = `false` (tampil "Segera").
  3. Verifikasi penuh (typecheck, lint, boundaries, test, build) dengan DB lokal rilis (`hris_release`).
  4. Commit → PR ke `HRIS/debug/database` → PR ke `HRIS/debug/fe-be` → `Deploy staging` → uji staging.
  5. Catat isi rilis di `docs/RELEASE.md` (§4 Riwayat rilis staging, §3 saklar) dan status staging di induk PROGRESS.
- **Satu arah:** develop tidak pernah me-merge rilis, **kecuali** untuk membawa balik perbaikan yang terpaksa dibuat di rilis — lakukan segera setelah rilis.
- **Migrasi selalu dibuat di develop.** Rilis hanya membawa migrasi develop sesuai urutan timestamp-nya. Jangan membuat migrasi kedua yang isinya mirip di rilis.
- Fitur yang mengubah skema/API tidak bisa disembunyikan saklar `FEATURES`; untuk menahannya, jangan merge commit-nya ke rilis.

### Aturan untuk rekan tim
- Kerja di branch sendiri `HRIS/<nama>/<topik>`; **dilarang push langsung** ke `HRIS/debug/*` dan `main` (push ke `HRIS/debug/fe-be` langsung men-deploy staging).
- Masuk ke rilis/`HRIS/debug/*` hanya lewat **PR dengan CI hijau**; dependency baru ikut ditambahkan di `package.json` + `bun.lock` pada PR yang sama.
- Format commit sama dengan di bawah (tanpa scope, bahasa Indonesia, huruf kecil).
- **Dokumen (2026-10-13):** rekan tim hanya menulis **folder fiturnya sendiri** (`docs/features/<fitur>/`: README status + checklist + keputusan berprefix, `design.md`, `log.md`; mis. Mat: `time-management/`, `dashboard/`). File induk — `PROGRESS.md`, indeks `PLAN.md` §8, `CODEMAP.md` + `docs/codemap/`, `RELEASE.md`, `decisions.md` — **tidak diubah di branch rekan tim**; semuanya diperbarui oleh yang menggabungkan branch itu ke develop. Sebelum mulai kerja: `git pull` / merge develop terbaru ke branch sendiri.
- **Nomor keputusan:** selalu berprefix fitur (`TM-D4`, `TM-OD2`), tidak pernah `D-074` dst. — supaya tidak bentrok dengan branch lain (pelajaran 2026-10-13: D-066 & OD-12 terpakai ganda, 264 rujukan harus diganti saat merge).
- Pelajaran 2026-09-30: commit `feat(web): redesign dashboard …` di-push langsung ke `HRIS/debug/fe-be` → CI & deploy web staging gagal (dependency `echarts`/`motion` tidak ada, endpoint `/dashboard` belum ada, error TypeScript), lalu diperbaiki di jalur rilis.

### Commit
- **Conventional Commits tanpa scope**, deskripsi **bahasa Indonesia**, huruf kecil, tanpa titik di akhir:
  - `feat: tambah endpoint daftar karyawan`
  - `fix: saldo cuti tidak kembali saat dibatalkan`
  - `refactor: pisahkan kalkulasi bpjs dari service payroll`
  - `test: tambah golden case pph21 k/2`
  - `docs: perbarui codemap modul attendance`
  - `chore: perbarui dependensi prisma`
- Tipe yang dipakai: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `perf`, `build`, `ci`.
- Satu commit = satu perubahan logis. Perubahan skema + migrasi + kode yang memakainya boleh dalam satu commit.

### Checklist PR
- [ ] Item checklist PROGRESS yang dikerjakan disebutkan
- [ ] Typecheck, lint, boundaries, test hijau
- [ ] Tidak ada import lintas modul selain `index.ts`
- [ ] Endpoint baru punya policy + test akses
- [ ] Tidak ada data sensitif di log/respons yang tidak berhak
- [ ] Migrasi baru (jika ada) sudah dicoba di PostgreSQL lokal
- [ ] PROGRESS, CODEMAP (dan PLAN bila perlu) diperbarui

---

## 9. Cross-Platform (Dual Boot Linux & Windows)

- `.gitattributes` memaksa **LF** (`* text=auto eol=lf`). Jangan mengubah line ending secara manual.
- **Semua script ditulis sebagai script Bun/TypeScript** atau perintah `bun` di `package.json`. Tidak ada bash/PowerShell khusus satu OS.
- Path di kode memakai `node:path` (`path.join`), bukan string dengan `/` atau `\` yang di-hardcode.
- Hindari nama file yang hanya berbeda huruf besar/kecil (Windows tidak case-sensitive).
- Docker (untuk PostgreSQL lokal): Docker Engine di Linux, Docker Desktop (WSL2) di Windows.
- Setiap perubahan pada tooling (script, config build) diverifikasi di **kedua OS** sebelum masuk `HRIS/debug/*`.

---

## 10. Testing

| Jenis | Lokasi | Wajib untuk |
|---|---|---|
| Unit api (`bun test`) | `modules/<modul>/__tests__/` | Setiap service & policy |
| Integration api (`bun test`) | `apps/api/tests/integration/` | Setiap endpoint: sukses, validasi, dan akses ditolak |
| Unit web (Vitest) | `apps/web/tests/` | Form penting, guard route, komponen bersama |
| E2E (Playwright) | `e2e/` | Alur utama (Fase 9). Berjalan di lokal (API + PostgreSQL lokal) dengan login sungguhan ke Supabase staging memakai akun uji khusus |

- **TDD wajib** untuk policy (matriks akses PLAN §4.3) dan kalkulasi payroll.
- **Matriks akses dites sebagai tabel:** satu baris = `(role, grant, aksi, target) → boleh/tidak`.
- **Golden cases payroll:** kasus yang diverifikasi pihak luar (OD-3), hasil harus sama sampai rupiah terakhir.
- **Setiap perbaikan bug disertai test** yang gagal sebelum perbaikan.
- Auth di test memakai verifier pengganti (`loginAs(role, grants)`), tidak memanggil Supabase Auth.
- Test integration berjalan terhadap PostgreSQL lokal (di CI: service container Postgres versi yang sama) dan membersihkan datanya sendiri. Storage dan Admin API Supabase diganti stub di test.

---

## 11. Definition of Done

Sebuah item checklist dianggap **selesai** jika:
1. Kode mengikuti konvensi §4–§9.
2. Test sesuai §10 ditulis dan **lulus**.
3. `typecheck`, `lint`, `check:boundaries` hijau.
4. Endpoint baru tercantum di OpenAPI dengan skema request/respons/error.
5. Cek akses sesuai PLAN §4 dan dites.
6. Aksi sensitif menulis audit log.
7. UI terkait (jika bagian dari item) bisa dipakai end-to-end di lokal.
8. PROGRESS dan CODEMAP diperbarui.

Sebuah **fase** selesai jika semua itemnya selesai **dan** kriteria selesai fase di PLAN §7 terpenuhi.

---

## 12. Mencatat Keputusan

- **Nomor lama dibekukan:** `D-001`–`D-073` dan `OD-1`–`OD-15` (isi lengkap `docs/decisions.md`, indeks PLAN §8). Tetap dirujuk kode & dokumen; tidak ada nomor `D-074` dst.
- **Keputusan baru** → README fitur pemiliknya, bagian *Keputusan*, dengan ID **`<KODE>-D<n>`** (kode di [docs/README.md](README.md#fitur--kode-prefix-keputusan); `n` urut per fitur) + entri di `log.md` fitur. Keputusan lintas fitur (arsitektur, model akses, konvensi) → `X-D<n>`, ditulis di PLAN §8 bagian "Keputusan baru" dan bagian PLAN yang terdampak.
- **Keputusan terbuka baru** → README fitur sebagai **`<KODE>-OD<n>`**; ringkasan satu baris di tabel *Keputusan terbuka* PROGRESS saat digabung ke develop.
- **OD terjawab** → tulis keputusannya (`<KODE>-D<n>`) di README fitur, tandai OD `(terjawab → <ID>)` di README/`decisions.md`, ubah status di PROGRESS.
- **Indeks PLAN §8** mendapat satu baris per keputusan baru saat digabung ke develop.
- Mengubah keputusan lama: jangan menghapus baris lama. Tandai `(diganti oleh <ID baru>)` di `decisions.md` dan indeks.

---

## 13. Template Prompt

Salin dan isi bagian dalam `<...>`.

### 13.1 Mulai sesi
```
Mulai sesi kerja HRIS. Ikuti protokol docs/PROMPT.md §1–§2:
baca PROMPT, PROGRESS (induk), README fitur yang relevan, lalu bagian PLAN dan codemap modul yang relevan.
Laporkan: fitur & fase aktif, item checklist berikutnya, OD yang relevan,
lalu usulkan rencana kerja sesi ini. Jangan menulis kode sebelum rencana saya setujui.
```

### 13.2 Kerjakan item checklist
```
Kerjakan item checklist fitur <fitur> (docs/features/<fitur>/README.md): "<teks item>".
Ikuti PROMPT §3 (aturan emas) dan §11 (Definition of Done).
Tulis rencana singkat dulu (file yang diubah, test, risiko), lalu kerjakan.
Akhiri dengan hasil verifikasi dan pembaruan README + log fitur dan codemap modul.
```

### 13.3 Buat modul baru
```
Buat kerangka modul "<modul>" sesuai CODEMAP §4 dan docs/codemap/<modul>.md:
file prisma/schema/<modul>.prisma dengan @@schema("<modul>"), index.ts, routes, service,
repository, policy, schema, dan __tests__. Patuhi batas modul (PLAN §3.2).
Tulis test policy dulu berdasarkan matriks PLAN §4.3 untuk modul ini.
```

### 13.4 Tambah endpoint
```
Tambah endpoint <METHOD> /api/v1/<path> di modul <modul>.
Tujuan: <apa yang dilakukan>. Siapa yang boleh: <role/grant/tim sesuai PLAN §4.3>.
Wajib: skema Zod + OpenAPI, policy + test akses (boleh & ditolak), test integration,
audit log jika sensitif, pembaruan CODEMAP §5 dan docs/codemap/<modul>.md.
```

### 13.5 Perbaiki bug
```
Bug: <deskripsi>. Langkah reproduksi: <langkah>. Diharapkan: <hasil benar>. Terjadi: <hasil salah>.
Tulis test yang gagal karena bug ini dulu, cari akar masalahnya (bukan gejalanya),
perbaiki, pastikan test lulus, lalu catat di log.md fitur.
```

### 13.6 Review kode
```
Review perubahan di branch ini terhadap <branch tujuan>. Periksa terutama:
batas modul (hanya import index.ts), cek akses per endpoint, kebocoran data sensitif
(log/respons/email), validasi Zod, migrasi, dan kesesuaian dengan PLAN.
Urutkan temuan dari yang paling berbahaya.
```

### 13.7 Ambil keputusan
```
Saya perlu memutuskan <topik / OD-x>. Jelaskan opsi-opsinya dengan tabel perbandingan,
dampaknya ke PLAN/README fitur/codemap, dan rekomendasimu. Setelah saya memilih,
catat sesuai PROMPT §12.
```

### 13.8 Akhiri sesi
```
Akhiri sesi. Perbarui README fitur (status, checklist, keputusan berprefix), log.md fitur,
codemap modul, RELEASE bila ada commit/push, dan induk PROGRESS bila di develop.
Tampilkan ringkasan: yang selesai, hasil verifikasi, dan langkah berikutnya.
Usulkan pesan commit (Conventional Commits tanpa scope, bahasa Indonesia).
```
