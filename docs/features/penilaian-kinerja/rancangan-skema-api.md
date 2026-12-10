# Rancangan Skema & API — Penilaian Kinerja (PK)

> **Status: RANCANGAN — menunggu review Oatse, belum dikoding.** Tidak ada kode, skema, atau migrasi yang dibuat dari dokumen ini sebelum disetujui.
> **Basis:** keputusan prototipe [PK-D1…PK-D7](README.md#keputusan) (templat G12/G3, rumus, periode semester, karyawan dari HRIS, penilai/superior, saklar, akses SA & HR_ADMIN).
> **Batasan rilis:** migrasi PK masuk staging **setelah 18 Des** (permintaan Oatse). PK-D1 (membuka PLAN §1.3) **belum diratifikasi** pemilik projek → [PK-OD1](#9-keputusan-terbuka-pk-od).
> **Ditulis:** 2026-12-10 (Mat) · branch `HRIS/Mat/Mac`.

Rujukan pola yang ditiru: modul `discipline` (`apps/api/prisma/schema/discipline.prisma`, `apps/api/src/modules/discipline/`), akses `apps/api/src/core/access/rules.ts`, audit `apps/api/src/core/audit.ts:writeAudit`, kontrak `apps/api/src/core/contract.ts:assertExact/nullableRef`.

---

## 1. Skema Prisma

File baru `apps/api/prisma/schema/appraisal.prisma`; `"appraisal"` ditambahkan ke `schemas` di `_base.prisma` (setelah `"discipline"`).

### 1.1 Enum

```prisma
// PK-D4: periode = semester. S1 = Januari s/d Juni, S2 = Juli s/d Desember (sama dengan prototipe `Semester`).
enum AppraisalSemester {
  S1
  S2
  @@schema("appraisal")
}

// PK-D3: predikat dari TOTAL memakai batas formulir.
enum AppraisalRating {
  POOR
  AVERAGE
  GOOD
  EXCELLENT
  @@schema("appraisal")
}
```

**Periode: enum `S1/S2`, bukan smallint 1/2 atau `H1/H2`.** Alasan: himpunan tetap → enum Prisma (PROMPT §6); tipe aman di Prisma client & Zod tanpa CHECK tambahan; nilainya sama dengan prototipe (`Semester = "S1" | "S2"`, `SEMESTER_LABELS`) sehingga kode shared pindah tanpa pemetaan. Konsekuensi: kolom bernama `periodSemester`, bukan `periodHalf`.

### 1.2 `appraisal.appraisals` (model `Appraisal`)

| Field (kolom) | Tipe Prisma / @db | Null | Default | Catatan |
|---|---|---|---|---|
| `id` (`id`) | `String @db.Uuid` | – | `uuid()` | PK |
| `employeeId` (`employee_id`) | `String @db.Uuid` | tidak | – | FK `Employee`, `onDelete: Restrict` |
| `companyId` (`company_id`) | `String @db.Uuid` | tidak | – | FK `Company`, `Restrict`. **Snapshot PT karyawan saat dibuat** (cakupan HR), seperti `WarningLetter.companyId` → [PK-OD5](#9-keputusan-terbuka-pk-od) |
| `templateCode` (`template_code`) | `String @db.VarChar(10)` | tidak | – | `G12`/`G3` (PK-D2). VarChar, bukan enum: templat di kode, kode baru tidak butuh migrasi |
| `templateRevision` (`template_revision`) | `String @db.VarChar(40)` | tidak | – | `RDA-FRM-HMC-06 Rev 00` |
| `periodYear` (`period_year`) | `Int @db.SmallInt` | tidak | – | CHECK 2000–2100 |
| `periodSemester` (`period_semester`) | `AppraisalSemester` | tidak | – | |
| `appraiserId` (`appraiser_id`) | `String? @db.Uuid` | ya | – | FK `Employee` (`"AppraisalAppraiser"`), `Restrict` → [PK-OD7](#9-keputusan-terbuka-pk-od) |
| `superiorId` (`superior_id`) | `String? @db.Uuid` | ya | – | FK `Employee` (`"AppraisalSuperior"`), `Restrict` |
| `employeePositionName` (`employee_position_name`) | `String @db.VarChar(100)` | tidak | – | snapshot `Position.name` |
| `employeeGradeName` (`employee_grade_name`) | `String? @db.VarChar(100)` | ya | – | snapshot `Grade.name` (karyawan bisa tanpa grade) |
| `employeeDepartmentName` (`employee_department_name`) | `String @db.VarChar(100)` | tidak | – | snapshot "Divisi" = `Department.name` dari `Position.departmentId` (PK-D5) |
| `appraiserPositionName` (`appraiser_position_name`) | `String? @db.VarChar(100)` | ya | – | snapshot; null bila tanpa penilai |
| `superiorPositionName` (`superior_position_name`) | `String? @db.VarChar(100)` | ya | – | snapshot |
| `totalScore` (`total_score`) | `Int @db.SmallInt` | tidak | – | dihitung server |
| `maxScore` (`max_score`) | `Int @db.SmallInt` | tidak | – | dihitung server (jumlah kriteria × 4) |
| `percentage` (`percentage`) | `Decimal @db.Decimal(5, 2)` | tidak | – | dihitung server, rumus §5 |
| `rating` (`rating`) | `AppraisalRating` | tidak | – | dihitung server |
| `notes` (`notes`) | `String @db.Text` | tidak | `""` | Catatan (teks bebas, PK-D6); batas 4000 karakter di Zod |
| `developmentAreas` (`development_areas`) | `String @db.Text` | tidak | `""` | Area Pengembangan; batas 4000 di Zod |
| `createdByAccountId` (`created_by_account_id`) | `String @db.Uuid` | tidak | – | `iam.accounts.id` **tanpa FK** (iam bukan modul inti) |
| `updatedByAccountId` (`updated_by_account_id`) | `String @db.Uuid` | tidak | – | sama; diisi saat create = pembuat |
| `createdAt` (`created_at`) | `DateTime @db.Timestamptz(6)` | tidak | `now()` | |
| `updatedAt` (`updated_at`) | `DateTime @db.Timestamptz(6)` | tidak | `@updatedAt` | |
| `deletedAt` (`deleted_at`) | `DateTime? @db.Timestamptz(6)` | ya | – | soft delete |
| `deletedByAccountId` (`deleted_by_account_id`) | `String? @db.Uuid` | ya | – | tanpa FK; CHECK berpasangan dengan `deleted_at` |

Relasi: `employee Employee @relation("AppraisalEmployee", …)`, `appraiser Employee? @relation("AppraisalAppraiser", …)`, `superior Employee? @relation("AppraisalSuperior", …)`, `company Company @relation(…)`, `scores AppraisalScore[]`. Nama relasi wajib karena tiga FK ke `Employee`.

Index (Prisma):
- `@@index([companyId, periodYear, periodSemester])` — daftar HR per PT + filter periode (jalur utama).
- `@@index([employeeId])` — FK `Restrict` + riwayat per karyawan (index unik parsial hanya mencakup baris aktif).
- `@@index([appraiserId])`, `@@index([superiorId])` — FK `Restrict` (Postgres tidak membuat index FK otomatis) + jalur MANAGER nanti bila PK-OD2 dibuka.
- `@@index([periodYear, periodSemester])` — daftar SUPER_ADMIN lintas PT per periode.

Kenapa `totalScore/maxScore/percentage/rating` disimpan (PK-D3 prototipe: "hasil dihitung ulang saat ditampilkan"): filter `rating` & urut `percentage` di daftar berhalaman harus di SQL. Nilainya **selalu** dihitung server dari `appraisal_scores` di transaksi yang sama, dan batas predikat terkunci oleh `templateRevision`, jadi tidak bisa menyimpang. Ini perubahan kecil atas PK-D3 → dicatat sebagai PK-D8 bila disetujui.

### 1.3 `appraisal.appraisal_scores` (model `AppraisalScore`)

| Field (kolom) | Tipe Prisma / @db | Null | Default | Catatan |
|---|---|---|---|---|
| `id` | `String @db.Uuid` | – | `uuid()` | PK |
| `appraisalId` (`appraisal_id`) | `String @db.Uuid` | tidak | – | FK `Appraisal`, `onDelete: Cascade` |
| `criterionCode` (`criterion_code`) | `String @db.VarChar(30)` | tidak | – | mis. `KNOWLEDGE`, `PRIORITY_SCALE`, `FIVE_R` |
| `score` (`score`) | `Int @db.SmallInt` | tidak | – | CHECK 1–4 |
| `createdAt` / `updatedAt` | `DateTime @db.Timestamptz(6)` | tidak | `now()` / `@updatedAt` | |

`@@unique([appraisalId, criterionCode])` (juga melayani FK). Tanpa `deletedAt`: ikut induknya.

### 1.4 SQL mentah (ditambahkan ke file hasil `--create-only`, berkomentar)

```sql
-- PK-D2: skala formulir 1–4.
ALTER TABLE "appraisal"."appraisal_scores"
  ADD CONSTRAINT "appraisal_scores_score_check" CHECK ("score" BETWEEN 1 AND 4);

-- PK-D3: hasil konsisten. Maks = kelipatan 4; total antara (jumlah kriteria × 1) dan maks;
-- persen = rumus bilangan bulat setengah-naik yang sama dengan @hris/shared `percentage()`.
ALTER TABLE "appraisal"."appraisals"
  ADD CONSTRAINT "appraisals_scores_check" CHECK (
    "max_score" > 0 AND "max_score" % 4 = 0
    AND "total_score" BETWEEN "max_score" / 4 AND "max_score"
    AND "percentage" * 100 = ("total_score" * 20000 + "max_score") / (2 * "max_score")
  ),
  ADD CONSTRAINT "appraisals_period_year_check" CHECK ("period_year" BETWEEN 2000 AND 2100),
  ADD CONSTRAINT "appraisals_deleted_check" CHECK (("deleted_at" IS NULL) = ("deleted_by_account_id" IS NULL));

-- PK-D4: satu penilaian AKTIF per karyawan per periode; baris terhapus (soft delete) tidak dihitung.
-- Prisma tidak mendukung index unik parsial (preseden: asset_assignments, data_change_requests, payroll).
CREATE UNIQUE INDEX "appraisals_employee_period_active_key"
  ON "appraisal"."appraisals" ("employee_id", "period_year", "period_semester")
  WHERE "deleted_at" IS NULL;
```

Pembagian integer Postgres pada bilangan positif = floor, sama dengan `Math.floor` di `scoring.ts:percentage`.

### 1.5 Field relasi di modul inti (hanya ini yang berubah di luar `appraisal.prisma`)

`employee.prisma`, model `Employee` (di dekat `warningLetters`):
```prisma
  appraisals            Appraisal[] @relation("AppraisalEmployee")
  appraisalsAsAppraiser Appraisal[] @relation("AppraisalAppraiser")
  appraisalsAsSuperior  Appraisal[] @relation("AppraisalSuperior")
```
`organization.prisma`, model `Company` (di dekat `warningLetters`):
```prisma
  appraisals        Appraisal[]
```
Grade/Department/Position **tidak** diberi relasi (nama disalin sebagai snapshot).

### 1.6 Migrasi

- Nama usulan: `<YYYYMMDDHHMMSS>_pk_appraisals` (gaya repo: `20261204073114_tm_d79_leave_drafts`, `20261202030253_payroll_e1d_salary_scheme`); timestamp dibuat saat T1.
- Isi: `CREATE SCHEMA "appraisal"`, `CREATE TYPE` ×2, `CREATE TABLE` ×2, FK, `CREATE INDEX`/`CREATE UNIQUE INDEX`, `ADD CONSTRAINT CHECK`.
- **Sifat:** hanya menambah. Tidak ada `ALTER`/`DROP`/`UPDATE` pada tabel yang ada (relasi balik Prisma tidak menambah kolom di `employees`/`companies`), tidak ada data dihapus atau diisi.
- **Portabel (D-023):** tanpa `CREATE EXTENSION`, tanpa rujukan `auth`/`storage`; jalan di PostgreSQL polos & Supabase.
- Skema `appraisal` **tidak** ditambahkan ke *Exposed schemas* Data API Supabase.

---

## 2. Aturan snapshot

| Data | Saat POST | Saat PATCH |
|---|---|---|
| `companyId` | dari PT karyawan saat ini | **beku** |
| `employeePositionName`, `employeeGradeName`, `employeeDepartmentName` | dari data karyawan saat ini | **beku** (karyawan tidak bisa diganti) |
| `appraiserPositionName` | dari jabatan penilai saat ini | diambil ulang **hanya bila `appraiserId` berubah** |
| `superiorPositionName` | dari jabatan superior saat ini | diambil ulang **hanya bila `superiorId` berubah** |
| `templateRevision` | revisi terkini templat | tetap; diganti ke revisi terkini hanya bila `templateCode` berubah |
| `totalScore`, `maxScore`, `percentage`, `rating` | dihitung server | **selalu dihitung ulang** dari nilai hasil PATCH |

Nama karyawan/penilai/superior **tidak** di-snapshot; dibaca langsung (`employee/index.ts:getEmployeeBriefs`). Nama master dari `organization/index.ts:getMasterLookup`.

---

## 3. Endpoint

Base `/api/v1`. Modul baru `apps/api/src/modules/appraisal/` (`appraisal.routes.ts`, `appraisal.contract.ts`, `appraisal.policy.ts`, `appraisal.service.ts`, `appraisal.repository.ts`, `index.ts`), didaftarkan di `apps/api/src/app.ts` (`registerAppraisalRoutes(app, { protect })`, seperti discipline). Semua rute `@hono/zod-openapi`; respons error tercantum di OpenAPI.

Skema bernama di `appraisal.contract.ts` (input dari `@hris/shared`, `.extend({}).openapi(...)` seperti `contract.contract.ts`): `AppraisalTemplate`, `AppraisalCriterion`, `AppraisalBand`, `AppraisalListQuery`, `AppraisalListItem`, `AppraisalDetail`, `AppraisalPerson`, `CreateAppraisal`, `UpdateAppraisal`. Dikunci `assertExact<z.infer<typeof appraisalDetailSchema>, Jsonify<service.AppraisalDetail>>(true)`; `appraiser`/`superior` memakai `nullableRef(appraisalPersonSchema)`. Tidak dipakai app mobile → tidak masuk `APP_OPERATION_IDS`.

Error umum semua endpoint: **401** `UNAUTHENTICATED` (tanpa/kedaluwarsa token) · **403** `FORBIDDEN` (role bukan SA/HR_ADMIN, dicek sebelum data dibaca).

### 3.1 `GET /appraisal-templates`
Tanpa query. Respons 200:
```json
{ "data": [ { "code": "G12", "label": "Grade 1&2", "revision": "RDA-FRM-HMC-06 Rev 00", "maxScore": 44,
  "criteria": [ { "code": "KNOWLEDGE", "title": "PENGETAHUAN", "descriptors": ["…", "…", "…", "…"] } ],
  "bands": [ { "rating": "POOR", "min": 11, "max": 20 }, { "rating": "AVERAGE", "min": 21, "max": 29 },
             { "rating": "GOOD", "min": 30, "max": 37 }, { "rating": "EXCELLENT", "min": 38, "max": 44 } ] },
  { "code": "G3", "…": "…" } ] }
```
Hanya revisi terkini. Isi sama persis dengan `@hris/shared` (web boleh membaca dari shared langsung; endpoint ini untuk klien lain & OpenAPI).

### 3.2 `GET /appraisals`
Query (`AppraisalListQuery`): `page` (≥1, bawaan 1), `pageSize` (1–100, bawaan 20), `companyId?` (uuid), `employeeId?` (uuid), `periodYear?` (int), `periodSemester?` (`S1|S2`), `templateCode?` (`G12|G3`), `rating?` (`POOR|AVERAGE|GOOD|EXCELLENT`), `q?` (nama/NIP karyawan, ≤100 karakter), `sort?` (`period:desc` bawaan · `period:asc` · `employeeName:asc|desc` · `percentage:asc|desc` · `updatedAt:desc`).

Cakupan: SA semua; HR_ADMIN `companyId IN actor.companyIds` + `hiddenFilter(actor, "employeeId")` (IAM-D3). `companyId` di luar cakupan → daftar kosong (bukan 403), sama dengan filter daftar lain. Baris `deleted_at` terisi tidak tampil. `q` & sort nama: id karyawan dicari lewat `employee/index.ts` (tanpa join lintas modul).

Respons 200:
```json
{ "data": [ { "id": "…", "employee": { "id": "…", "fullName": "Karyawan Uji __test", "employeeNumber": "T-001" },
  "companyId": "…", "templateCode": "G12", "templateRevision": "RDA-FRM-HMC-06 Rev 00",
  "periodYear": 2026, "periodSemester": "S2",
  "employeePositionName": "Operator", "employeeGradeName": "Grade 1", "employeeDepartmentName": "Produksi",
  "totalScore": 33, "maxScore": 44, "percentage": 75, "rating": "GOOD", "updatedAt": "2026-12-20T03:00:00.000Z" } ],
  "meta": { "page": 1, "pageSize": 20, "total": 1 } }
```
`percentage` dikirim sebagai **number** 2 desimal (`Decimal.toNumber()`; aman untuk ≤ 100,00). Error: 400 (query tidak valid, `pageSize` > 100), 401, 403.

### 3.3 `GET /appraisals/:id`
Respons 200 `AppraisalDetail` = item daftar + `appraiser`/`superior` (`{ id, fullName, positionName }` | null; `positionName` dari snapshot) + `scores: [{ criterionCode, score }]` (urutan kriteria templat) + `notes`, `developmentAreas`, `createdAt`.
Error: 400 (id bukan uuid), 401, 403 (role), **404** `NOT_FOUND`: tidak ada, terhapus, **atau di luar cakupan aktor** (PT lain / karyawan Head Office tersembunyi) — pola `discipline.service.ts:loadVisible` & PROMPT §5 (keberadaan tidak dibocorkan).

### 3.4 `POST /appraisals`
Body (`CreateAppraisal`, objek *strict*):
```json
{ "employeeId": "uuid", "templateCode": "G12", "periodYear": 2026, "periodSemester": "S2",
  "appraiserId": "uuid | null", "superiorId": "uuid | null",
  "scores": [ { "criterionCode": "KNOWLEDGE", "score": 3 }, "… 11 entri untuk G12 / 13 untuk G3" ],
  "notes": "", "developmentAreas": "" }
```
Respons **201** `{ "data": AppraisalDetail }`.

Error:
- **400** `VALIDATION_ERROR` (Zod + `superRefine` dengan templat dari shared): setiap kriteria templat **tepat satu kali**; tidak ada kriteria asing; `score` bilangan bulat 1–4; `templateCode` dikenal; `periodYear` 2000–2100; `periodSemester` S1/S2; field tak dikenal (mis. `totalScore`, `percentage`, `rating`, `templateRevision` dari klien) ditolak; `notes`/`developmentAreas` ≤ 4000. `details` berisi kode kriteria yang kurang/ganda/asing.
- **401**, **403** (role; atau HR_ADMIN dan karyawan di PT lain — pola `discipline.service.ts:writableEmployee`).
- **404** karyawan tidak ada atau tersembunyi IAM-D3 ("Karyawan tidak ditemukan."); penilai/superior tidak ada → 404 juga.
- **409** `CONFLICT`: sudah ada penilaian aktif karyawan ini di periode itu (cek awal + tangkap `P2002` dari index unik parsial).
- **422** `BUSINESS_RULE_VIOLATION` — **usulan, [PK-OD7/PK-OD11](#9-keputusan-terbuka-pk-od)**: karyawan nonaktif (seperti SP); penilai atau superior = karyawan yang dinilai; aktor menilai dirinya sendiri (`actor.employeeId === employeeId`, seperti SP); penilai/superior nonaktif; periode belum dimulai (awal semester > hari ini Asia/Jakarta).

### 3.5 `PATCH /appraisals/:id`
Body (`UpdateAppraisal`, strict, semua opsional): `templateCode`, `periodYear`, `periodSemester`, `appraiserId`, `superiorId`, `scores`, `notes`, `developmentAreas`.

**Aturan usulan:** `employeeId` **tidak bisa diubah** (field tak dikenal → 400); salah karyawan = hapus lalu buat baru (keduanya teraudit). Periode **boleh** diubah (409 bila bentrok; rekaman yang sama tidak dihitung duplikat, PK-D4). `scores` bila dikirim = **pengganti penuh** (semua kriteria templat tepat sekali). Bila `templateCode` berubah, `scores` **wajib** ikut (400 bila tidak). Hasil selalu dihitung ulang (§2).

Respons 200 `{ "data": AppraisalDetail }`. Error: 400, 401, 403 (role), 404 (tidak ada/terhapus/di luar cakupan — `loadVisible` dulu, lalu cek tulis), 409 (periode bentrok), 422 (aturan §3.4 yang berlaku untuk field yang diubah; karyawan nonaktif **tidak** menghalangi koreksi).

### 3.6 `DELETE /appraisals/:id`
Soft delete: isi `deletedAt` + `deletedByAccountId`; baris skor tetap. Setelah dihapus, periode itu bisa diisi lagi (index parsial). Respons **200** `{ "data": { "id": "…" } }`. Error: 400, 401, 403, 404 (termasuk sudah terhapus). Tidak ada endpoint pulihkan (backlog).

---

## 4. Akses (`appraisal.policy.ts`)

Fungsi murni, data target dari pemanggil (PROMPT §4), memakai `core/access/index.ts`:

```ts
/** PK-D7: SA & HR_ADMIN (setara canManageEmployees), tanpa grant baru. */
export function canUseAppraisals(actor: Actor): boolean;                // gerbang role → 403
/** SA semua; HR_ADMIN: isInCompanyScope (PT ditugaskan + IAM-D3 isHiddenEmployee). */
export function canAccessAppraisal(actor: Actor, target: { companyId: string; employeeId: string }): boolean;
/** Cakupan daftar: { kind: "all" } | { kind: "companies", companyIds } | null. */
export function appraisalListScope(actor: Actor): AppraisalListScope | null;
```

Untuk rekaman yang ada, `companyId` = snapshot di `appraisals`; untuk POST = PT karyawan saat ini. Baca & tulis memakai aturan yang sama (PK-OD10).

Matriks test (TDD, satu baris = satu kasus):

| # | Role | Grant / atribut | Aksi | Target | Hasil |
|---|---|---|---|---|---|
| 1 | SUPER_ADMIN | – | list/baca/buat/ubah/hapus | PT mana pun, termasuk karyawan HO | boleh |
| 2 | HR_ADMIN | ditugaskan PT A, tanpa grant | list/baca/buat/ubah/hapus | karyawan PT A | boleh |
| 3 | HR_ADMIN | ditugaskan PT A | baca/ubah/hapus | penilaian PT B | tolak (404) |
| 4 | HR_ADMIN | ditugaskan PT A | buat | karyawan PT B | tolak (403) |
| 5 | HR_ADMIN | PT A, "Tanpa akses karyawan Head Office" | baca/ubah/hapus | penilaian karyawan HO di PT A | tolak (404) |
| 6 | HR_ADMIN | PT A, dibatasi HO | buat | karyawan HO di PT A | tolak (404) |
| 7 | HR_ADMIN | PT A, dibatasi HO | list | PT A | karyawan HO tidak muncul |
| 8 | HR_ADMIN | `companyIds` kosong | list | – | tolak (403) |
| 9 | HR_ADMIN | PT A | baca | penilaian PT A yang karyawannya kini pindah ke PT B | boleh (snapshot, PK-OD5) |
| 10 | HR_PERSONNEL | PT A | semua aksi | karyawan PT A | tolak (403) |
| 11 | MANAGER | atasan langsung target | semua aksi | bawahan langsung | tolak (403) — PK-OD2 |
| 12 | EMPLOYEE | pemilik data | semua aksi | penilaian miliknya | tolak (403) — PK-OD3 |
| 13 | role apa pun non-SA/HR | `isSupervisor = true` | semua aksi | bawahan langsung | tolak (403) |
| 14 | SA / HR_ADMIN | – | `GET /appraisal-templates` | – | boleh; role lain 403 |

---

## 5. Logika bersama (`@hris/shared`)

- Pindah dari `apps/web/src/features/appraisal/` ke `packages/shared/src/appraisal/`: `templates.ts` (templat G12/G3, kode kriteria, batas predikat), `scoring.ts` (`maxScore`, `missingCriteria`, `totalScore`, `percentage`, `predikat` → `rating`, `computeResult`, `templateFromGrade`, `periodLabel`, `currentPeriod`), plus `schemas.ts` baru (`appraisalCreateInputSchema`, `appraisalUpdateInputSchema`, `appraisalListQuerySchema`); diekspor dari `packages/shared/src/index.ts`. Dipakai web & API. `storage.ts` dan `findDuplicate` tetap di web sampai prototipe dihapus.
- `Predikat` (`"Poor"…`) diganti `AppraisalRating` (`"POOR"…`) + `APPRAISAL_RATING_LABELS` untuk tampilan (label tetap Poor/Average/Good/Excellent sesuai formulir).
- **Server sumber kebenaran:** klien tidak mengirim total/maks/persen/predikat/revisi (body strict → 400). Service menghitung dengan `computeResult` dan menyimpan `percentage` sebagai `Prisma.Decimal(result.percent.toFixed(2))`.
- **Rumus persen persis prototipe** (PK-D3): `hundredths = floor((total × 20000 + max) / (2 × max))`, persen = `hundredths / 100` — bilangan bulat, setengah-naik, tanpa float. Contoh: 33/44 = 75,00; 29/52 = 55,77. CHECK di §1.4 memakai rumus yang sama.
- **Revisi templat:** perubahan isi formulir = revisi baru (`templateRevision` baru, atau kode baru bila kriteria berubah). Shared menyimpan registri per `(code, revision)`; baris lama tetap memakai revisinya untuk validasi PATCH & tampilan. `GET /appraisal-templates` dan POST hanya revisi terkini.

---

## 6. Data prototipe di localStorage

- **Usulan:** **tidak dimigrasikan** — data demo di peramban pembuatnya (`hris.appraisalPrototype.v1`), bukan data resmi. → [PK-OD4](#9-keputusan-terbuka-pk-od).
- Saat fitur sungguhan masuk: `storage.ts`, kunci localStorage, dan saklar `appraisalPrototype` **dihapus**; halaman & form memakai hook API. Rute & menu tetap (`/personal/penilaian-kinerja`). Kunci lama tidak dibersihkan otomatis (tidak berbahaya; opsional: hapus satu kali saat halaman dibuka).

---

## 7. Audit log

`core/audit.ts:writeAudit` di dalam transaksi yang sama (pola `discipline.service.ts:audit`), `entityType: "appraisal"`, `entityId` = id penilaian:

| Aksi | `action` | Isi `before`/`after` |
|---|---|---|
| Buat | `appraisal.appraisal.create` | `after`: `employeeId`, `companyId`, `templateCode`, `templateRevision`, `periodYear`, `periodSemester`, `appraiserId`, `superiorId`, `scores` (kode → nilai), `totalScore`, `maxScore`, `percentage`, `rating` |
| Ubah | `appraisal.appraisal.update` | `before`/`after` hanya field yang berubah (field yang sama + `scores` yang berubah) |
| Hapus | `appraisal.appraisal.delete` | `before`: ringkasan (`employeeId`, periode, `templateCode`, `totalScore`, `rating`) |

**Teks bebas `notes` & `developmentAreas` tidak ditulis isinya**, hanya `notesChanged: true` / `developmentAreasChanged: true`. Alasan: catatan penilaian bisa memuat hal kesehatan, disiplin, atau keluarga (PROMPT §3.7 semangatnya), dan audit dibaca lebih luas dari penilaian itu sendiri. Nilai angka per kriteria dicatat supaya sengketa nilai bisa ditelusuri. Tidak ada nilai PK di log aplikasi atau pesan error.

---

## 8. Saklar fitur

- `FEATURES.appraisalPrototype` (dev-only) **diganti** `FEATURES.appraisal` di `apps/web/src/app/feature-flags.ts`. Develop: `true`. Jalur rilis: `false` sampai migrasi PK terpasang di staging (setelah 18 Des).
- API **tidak** dipengaruhi saklar (policy tetap menjaga). Karena itu **urutan wajib: `db:deploy` migrasi → deploy API → baru saklar web `appraisal = true`.** Saklar menyala sebelum migrasi = 503 `SCHEMA_OUTDATED` (`core/schema-drift.ts`).
- Saat mati: menu & rute tidak ada (sama dengan PK-D7 sekarang), bukan "Segera".

---

## 9. Keputusan terbuka (PK-OD)

README belum punya PK-OD; penomoran mulai PK-OD1.

| ID | Pertanyaan | Opsi | Rekomendasi |
|---|---|---|---|
| PK-OD1 | Ratifikasi PK-D1: membuka PLAN §1.3 (penilaian kinerja di luar v1) | a) ratifikasi → fitur v1.x · b) tetap prototipe dev | **a**, oleh pemilik projek lewat Oatse; tanpa ini T1–T3 tidak dimulai |
| PK-OD2 | Akses MANAGER untuk tim langsung | a) tidak ada · b) baca hasil bawahan langsung · c) baca + isi sebagai penilai | **a** di rilis pertama; b sebagai lanjutan (index `appraiserId`/`superiorId` sudah siap) |
| PK-OD3 | Karyawan melihat hasil sendiri | a) tidak · b) lihat setelah "diserahkan" (butuh status) · c) lihat langsung | **a** sekarang; b bersama alur draf/persetujuan (PK-OD8) |
| PK-OD4 | Data prototipe localStorage | a) tidak dimigrasi · b) tombol impor satu kali | **a** (data demo) |
| PK-OD5 | `companyId` snapshot vs diturunkan dari karyawan | a) snapshot saat dibuat (pola SP) · b) selalu PT karyawan sekarang | **a**: riwayat tetap di PT tempat penilaian dibuat; HR PT baru tidak otomatis melihat penilaian lama |
| PK-OD6 | Model periode | a) semester saja (PK-D4) · b) rentang tanggal bebas | **a**; rentang bebas = migrasi baru bila dibutuhkan |
| PK-OD7 | Penilai/superior wajib? harus karyawan aktif? | a) opsional, boleh nonaktif · b) opsional, aktif saat dipilih (422) · c) wajib | **b**; ditambah penilai/superior ≠ karyawan yang dinilai (422) |
| PK-OD8 | Draf & alur persetujuan | a) backlog · b) sekarang (kolom `status`) | **a**; kolom `status` ditambah lewat migrasi baru nanti |
| PK-OD9 | Cetak PDF formulir | a) backlog · b) sekarang (pola `warning-letter-pdf.ts`) | **a** |
| PK-OD10 | Siapa yang boleh mengubah/menghapus setelah simpan | a) SA & HR_ADMIN mana pun dalam cakupan · b) hanya pembuat (+SA) | **a** (setara data karyawan; semua perubahan teraudit) |
| PK-OD11 | Aturan 422 tambahan | karyawan nonaktif · menilai diri sendiri · periode belum dimulai | ketiganya **ya** untuk POST; PATCH hanya aturan penilai/superior |
| PK-OD12 | HR_ADMIN tanpa grant vs grant baru (`employee.appraisal.write`) seperti SP | a) tanpa grant (PK-D7, `canManageEmployees`) · b) grant baru | **a** sesuai brief "tanpa grant baru"; b bisa ditambah kemudian (enum `Permission` = migrasi) |

---

## 10. Rencana test

Data uji bertanda `__test`, tanpa nama asli (D-042); test membersihkan datanya sendiri.

| Jenis | Lokasi | Isi |
|---|---|---|
| Policy (TDD) | `apps/api/src/modules/appraisal/__tests__/appraisal.policy.test.ts` | matriks §4 sebagai tabel |
| Shared scoring | `packages/shared/tests/appraisal.test.ts` (pindahan `apps/web/tests/appraisal-scoring.test.ts`) | batas tiap predikat G12/G3 (min/max tiap band), rumus persen (33/44 = 75,00; 29/52 = 55,77; kasus .005 setengah-naik), kelengkapan, `templateFromGrade`, skema input (ganda/asing/kurang/0/5/2.5/field hasil dari klien) |
| Service | `apps/api/src/modules/appraisal/__tests__/appraisal.service.test.ts` | snapshot beku vs diambil ulang (§2), hitung ulang di PATCH, revisi tetap, 409 dari P2002, aturan 422, audit tanpa teks bebas |
| Integration | `apps/api/tests/integration/appraisal/appraisals.test.ts` | per endpoint: 200/201, 400, 401, 403 (HR_PERSONNEL/MANAGER/EMPLOYEE), 404 (PT lain, HO tersembunyi, terhapus), 409 (duplikat; hapus lalu buat ulang = boleh); daftar: paginasi ≤100, filter, `q`, sort, cakupan HR |
| Migrasi | lokal | `bun run db:migrate` (`--create-only`, tambah SQL §1.4, lalu terapkan) · `bun run db:check` tanpa diff · `prisma migrate status` "Database schema is up to date" · uji CHECK & index parsial lewat integration |
| Web | `apps/web/tests/appraisal-page.test.tsx` | hook API (mock), daftar, form, 409/422 tampil sebagai pesan, saklar `appraisal` mati = rute tidak ada |
| Kontrak | `core/__tests__/openapi.test.ts` (sudah ada) | skema bernama muncul, `assertExact` lolos typecheck |

Perintah API test hanya `bun run test:api` (NODE_ENV test). Gate: typecheck, `biome ci`, boundaries, shared/api/web test.

---

## 11. Urutan kerja setelah disetujui

1. **T1 — db-worker:** `appraisal.prisma`, `_base.prisma` schemas, relasi balik §1.5, migrasi `<ts>_pk_appraisals` + SQL §1.4 di DB **lokal**; `db:check`; `docs/codemap/` database.
2. **T2 — backend-worker:** `packages/shared/src/appraisal/` (pindahan + skema), modul `apps/api/src/modules/appraisal/` + `app.ts`, test policy/service/integration.
3. **T3 — ui-worker:** ganti `storage.ts` dengan hook API (`features/appraisal/api.ts`), import shared, saklar `appraisalPrototype` → `appraisal`, test web; README + log PK, PK-D8 (hasil disimpan) bila disetujui.
4. **Staging lewat Oatse, setelah 18 Des:** merge ke develop → antrean `docs/RELEASE.md` §2 → rilis: `bun run db:deploy` (1 migrasi aditif) → deploy API → cek `GET /appraisal-templates` di staging → saklar web `appraisal = true` di jalur rilis → rilis web. Tanpa env baru, tanpa cron, tanpa grant pasca-rilis.
