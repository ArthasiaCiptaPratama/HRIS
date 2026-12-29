# Rancangan Skema & API — Penilaian Kinerja (PK)

> **Status: RANCANGAN REVISI 2 — lolos review Oatse (2026-12-10); T1 (skema + migrasi lokal `20261210092249_pk_appraisals`) dikerjakan, T2 belum.** Tambahan review: N1 (§2.2, §2.3, §18), PK-OD20/23/26 → PK-D13–D15 (§17.1), backlog T2a N2–N5 (§19.1).
> **Revisi 2 (2026-12-10):** menjawab review Oatse atas revisi 1 (commit `480c861f`, CRUD HR saja). Cakupan kini **alur lengkap** sesuai jawaban pemilik projek Q1–Q4 ([PK-D8…PK-D12](README.md#keputusan)).
> **Basis yang tetap berlaku:** PK-D2 (templat G12/G3 di kode), PK-D3 (rumus & predikat), PK-D5 (data karyawan, templat dari grade sebagai petunjuk), PK-D6 (penilai/superior bawaan dari atasan), periode semester dari PK-D4.
> **Batasan rilis:** migrasi PK masuk staging **setelah 18 Des** (permintaan Oatse). Rilis 1 **web/PWA saja** (PK-D12).
> **Ditulis:** 2026-12-10 (Mat) · branch `HRIS/Mat/Mac`.

Rujukan pola yang ditiru (semua sudah dicek di kode `HRIS/Mat/Mac`, lihat [§16](#16-temuan-kode-yang-dipakai-ulang--alasan-tidak-memakai-modul-approval)): status + snapshot `discipline` (`apps/api/prisma/schema/discipline.prisma` model `WarningLetter`, `apps/api/src/modules/discipline/discipline.service.ts`), notifikasi `apps/api/src/modules/notification/index.ts:notify`, audit `apps/api/src/core/audit.ts:writeAudit`, PDF `apps/api/src/modules/discipline/warning-letter-pdf.ts:buildWarningLetterPdf`, Excel `packages/shared/src/xlsx.ts:buildWorkbook`, akses `apps/api/src/core/access/rules.ts`, kontrak `apps/api/src/core/contract.ts:assertExact/nullableRef`.

---

## 0. Peta review Oatse → bagian dokumen

| Poin review | Ringkas | Bagian |
|---|---|---|
| (1) | PK-OD2/3/8/9 dibalik; keputusan di README, `decisions.md`, PLAN §1.3 | [§1](#1-cakupan--keputusan), [§17](#17-keputusan-terbuka-pk-od) |
| (2) | State machine sendiri + tabel riwayat + nomor revisi + aturan PATCH/DELETE per status | [§2](#2-state-machine), [§3](#3-skema-prisma) |
| (3) | Tanpa modul approval; pakai ulang notify, writeAudit, pola snapshot | [§16](#16-temuan-kode-yang-dipakai-ulang--alasan-tidak-memakai-modul-approval) |
| (4) | Matriks akses berbasis snapshot penilai/superior, karyawan hanya DISETUJUI, 404 di luar cakupan | [§6](#6-akses-appraisalpolicyts) |
| (5) | Ganti penilai/superior oleh HR/SA, teraudit | [§7](#7-ganti-penilai--superior-reassign) |
| (6) | Data staging: grade kosong, atasan 34/62, draf massal | [§8](#8-realitas-data-staging) |
| (7) | PDF RDA-FRM-HMC-06, hanya DISETUJUI | [§10](#10-pdf-formulir-rda-frm-hmc-06) |
| (8) | Notifikasi per langkah | [§9](#9-notifikasi) |
| Kecil | filter status + antrean, rekap + Excel, test CHECK vs rumus, "periode belum dimulai" saat submit, saklar `appraisal=false` | [§5.2](#52-get-appraisals), [§11](#11-rekap--ekspor-excel), [§12](#12-logika-bersama-hrisshared), [§2.2](#22-tabel-transisi), [§15](#15-saklar-fitur--urutan-rilis) |

---

## 1. Cakupan & keputusan

Jawaban pemilik projek (lewat Oatse, 2026-12-10), dicatat sebagai keputusan di README:

| ID | Isi | Menggantikan |
|---|---|---|
| **PK-D8** | Penilaian kinerja **masuk cakupan** dengan alur lengkap (ratifikasi pemilik projek lewat Oatse, 2026-12-10). PLAN §1.3 & `docs/decisions.md` ditandai. | PK-D1 (prototipe menunggu ratifikasi), PK-OD1 |
| **PK-D9** (Q1) | HR membuat **draf per karyawan** (templat, penilai, superior) → **Penilai** (atasan langsung) mengisi skor + Catatan + Area Pengembangan lalu **mengajukan** → **Superior** menyetujui atau menolak (tolak = kembali ke Penilai). | PK-D4 bagian "tanpa draf, tanpa persetujuan"; PK-OD2, PK-OD8 |
| **PK-D10** (Q2) | Karyawan melihat **hasil final lengkap** (skor per kriteria, total, persen, predikat, Catatan, Area Pengembangan) **setelah disetujui Superior**, tanpa tanda terima. | PK-OD3 |
| **PK-D11** (Q3) | Setelah disetujui **terkunci**. Salah isi = HR/SA **buka ulang dengan alasan wajib** (diaudit) → kembali ke Penilai, nomor revisi +1, harus disetujui Superior lagi. | PK-D4 bagian "ubah langsung" |
| **PK-D12** (Q4) | **Rilis 1 web/PWA saja**; endpoint PK **tidak** masuk `APP_OPERATION_IDS`. Saklar `FEATURES.appraisal` menggantikan `appraisalPrototype`. | PK-D7 (dev-only, SA/HR saja, localStorage) |

Yang **tidak** berubah: templat di kode (PK-D2), rumus & batas predikat (PK-D3), periode semester + satu penilaian aktif per karyawan per periode (PK-D4 bagian periode), sumber data karyawan (PK-D5), penilai bawaan = atasan langsung dan superior = atasan penilai (PK-D6, kini hanya nilai bawaan yang bisa diganti HR).

---

## 2. State machine

### 2.1 Status

| Nilai enum (kode, Inggris) | Label tampilan (Indonesia) | Arti |
|---|---|---|
| `DRAFT` | **Draf** | Dibuat HR; hanya SA/HR yang melihat. Penilai/superior boleh kosong. |
| `AWAITING_APPRAISER` | **Menunggu Penilai** | "Draf siap" dikirim HR; Penilai mengisi skor & catatan (boleh simpan sebagian). |
| `AWAITING_SUPERIOR` | **Menunggu Superior** | Diajukan Penilai; skor lengkap, hasil dihitung server; isi terkunci. |
| `APPROVED` | **Disetujui** | Final, terkunci; terlihat oleh karyawan; PDF tersedia. |

Enum Prisma `AppraisalStatus` memakai nilai Inggris (gaya repo: `WarningLetterStatus`, `ApprovalStatus`); label Indonesia di `@hris/shared` (`APPRAISAL_STATUS_LABELS`). Tidak ada status "Ditolak": penolakan memindahkan rekaman kembali ke `AWAITING_APPRAISER` dan tercatat di riwayat (`appraisal_events`, aksi `REJECT`).

```
            send (HR/SA)            submit (Penilai)             approve (Superior)
  DRAFT ─────────────────▶ AWAITING_APPRAISER ─────────────▶ AWAITING_SUPERIOR ─────────────▶ APPROVED
                                   ▲  ▲                              │                            │
                                   │  └──────── reject (Superior, catatan wajib) ─┘               │
                                   └──────────── reopen (HR/SA, alasan wajib, revisi +1) ─────────┘
```

**DRAFT → AWAITING_APPRAISER** = "draf siap", dikirim oleh HR/SA lewat `POST /appraisals/:id/send`. Apakah HR boleh membuat langsung dalam status `AWAITING_APPRAISER` (satu langkah) → [PK-OD14](#17-keputusan-terbuka-pk-od); rekomendasi: POST selalu membuat `DRAFT`, opsi `sendNow: true` menjalankan `send` di transaksi yang sama (dua baris riwayat `CREATE` + `SEND_TO_APPRAISER`, prasyarat `send` tetap berlaku).

### 2.2 Tabel transisi

Semua transisi: satu transaksi = ubah status lewat **update bersyarat** `WHERE id = ? AND status = <dari> AND revision = <revisi> AND deleted_at IS NULL` (pola `discipline.repository.ts:updateIfStatus`) + baris `appraisal_events` + `writeAudit(…, tx)`. Notifikasi dikirim **setelah commit** dengan `.catch(() => {})` (pola `discipline.service.ts:notifyIssued`: kegagalan notifikasi tidak membatalkan aksi).

| # | Dari | Aksi (endpoint) | Aktor | Ke | Prasyarat (gagal → kode) | Efek samping |
|---|---|---|---|---|---|---|
| T0 | – | buat (`POST /appraisals`, `POST /appraisals/bulk-drafts`) | SA / HR_ADMIN dalam cakupan | `DRAFT`, revisi 1 | karyawan ada & terlihat (404); karyawan aktif (422); aktor ≠ karyawan (422); templat dikenal (400); tidak ada penilaian aktif karyawan itu di periode itu (409); bila penilai/superior diisi: aturan orang §2.4 (422) | event `CREATE`; audit `appraisal.appraisal.create` (massal: `appraisal.appraisal.bulk_create`); tanpa notifikasi |
| T1 | `DRAFT` | `POST /:id/send` | SA / HR_ADMIN | `AWAITING_APPRAISER` | penilai **dan** superior terisi (422 "Penilai dan superior wajib diisi"); aturan orang §2.4 (422) | event `SEND_TO_APPRAISER`; audit `…send`; **notifikasi Penilai** |
| T2 | `AWAITING_APPRAISER` | `POST /:id/submit` | **Penilai** (snapshot `appraiserId`) | `AWAITING_SUPERIOR` | semua kriteria templat bernilai (422, `details` = kode kriteria kosong); penilai & superior terisi (422); **periode sudah dimulai**: awal semester ≤ hari ini Asia/Jakarta (422 "Periode penilaian belum dimulai") | hitung `totalScore/percentage/rating` + `submittedAt`; event `SUBMIT` (+ `details.result`); audit `…submit` (nilai per kriteria); **notifikasi Superior** |
| T3 | `AWAITING_SUPERIOR` | `POST /:id/approve` | **Superior** (snapshot `superiorId`) | `APPROVED` | – (catatan opsional) | `approvedAt`; event `APPROVE` (+ `details.result`); audit `…approve`; **notifikasi karyawan + HR PT** |
| T4 | `AWAITING_SUPERIOR` | `POST /:id/reject` | **Superior** | `AWAITING_APPRAISER` | catatan wajib, 1–2000 karakter (400; [PK-OD20](#17-keputusan-terbuka-pk-od)) | hasil & `submittedAt` dikosongkan, **skor tetap** (Penilai memperbaiki); event `REJECT` + catatan; audit `…reject` (tanpa isi catatan); **notifikasi Penilai** |
| T5 | `APPROVED` | `POST /:id/reopen` | SA / HR_ADMIN dalam cakupan | `AWAITING_APPRAISER`, **revisi +1** | alasan wajib (400); aktor ≠ karyawan (422) | hasil, `submittedAt`, `approvedAt` dikosongkan, skor & catatan tetap; event `REOPEN` + alasan (revisi baru); audit `…reopen` dengan `reason`; **notifikasi Penilai + Superior** |
| T6 | `AWAITING_APPRAISER` / `AWAITING_SUPERIOR` ([PK-OD21](#17-keputusan-terbuka-pk-od)) | `POST /:id/reassign` | SA / HR_ADMIN dalam cakupan | status sama | alasan wajib (400); aturan orang §2.4 (422); penilai hanya bisa diganti di `AWAITING_APPRAISER` (422) | snapshot jabatan orang baru diambil ulang; event `REASSIGN_APPRAISER` / `REASSIGN_SUPERIOR`; audit `…reassign`; **notifikasi orang baru** |
| T7 | `DRAFT` (+ `AWAITING_APPRAISER` bila [PK-OD15](#17-keputusan-terbuka-pk-od) b) | `DELETE /:id` | SA / HR_ADMIN | (terhapus) | alasan wajib bila bukan `DRAFT` (400) | soft delete; event `DELETE`; audit `…delete`; bila sudah dikirim: notifikasi Penilai |
| – | `DRAFT` | `PATCH /:id` (data draf) | SA / HR_ADMIN | `DRAFT` | lihat §2.3 | audit `…update` |
| – | `AWAITING_APPRAISER` | `PATCH /:id` (skor & catatan) | Penilai | `AWAITING_APPRAISER` | lihat §2.3 | `updatedAt`; **tanpa** audit per simpan (isi kerja Penilai); nilai lengkap diaudit saat `submit` |

**Transisi tidak sah** (status sekarang tidak cocok dengan "Dari") → **422 `BUSINESS_RULE_VIOLATION`** dengan pesan status, mengikuti konvensi repo (`discipline.service.ts:issueLetter` "SP ini sudah terbit.", `revokeLetter`; `leave-exit.service.ts` "Hanya yang belum diproses…"). **Balapan** (status/revisi berubah di antara baca dan update bersyarat, `count = 0`) → **409 `CONFLICT`** "Penilaian ini baru saja berubah; muat ulang." (pola `leave-report.service.ts` "Laporan ini baru saja berubah."). Aktor yang **melihat** rekaman tetapi bukan pelaku aksi itu (mis. Penilai menekan approve) → **403**.

<a id="n1"></a>**Kunci baris untuk simpan Penilai (N1, review Oatse revisi 2).** Setiap `PATCH` skor/catatan oleh Penilai **mengunci baris induk lebih dulu** di transaksi yang sama dengan update bersyarat `UPDATE appraisals SET updated_at = now(), updated_by_account_id = ? WHERE id = ? AND status = 'AWAITING_APPRAISER' AND appraiser_id = <actor.employeeId> AND revision = ? AND deleted_at IS NULL`; `count = 0` → **409** "Penilaian ini baru saja berubah; muat ulang." Baru setelah itu baris `appraisal_scores` di-upsert/dihapus. `submit`, `reassign`, dan `DELETE` masing-masing **juga dimulai dengan update bersyaratnya sendiri** pada baris yang sama (tabel di atas). Alasannya: di Postgres READ COMMITTED, update kedua pada baris yang sama menunggu kunci baris sampai transaksi pertama commit, lalu menilai ulang `WHERE`-nya terhadap baris terbaru. Jadi PATCH yang datang setelah `submit` gagal di `status`, setelah ganti penilai gagal di `appraiser_id`, setelah hapus gagal di `deleted_at`; dan `submit` membaca skor hanya sesudah memegang kunci, sehingga tidak pernah melihat separuh PATCH. **Tidak perlu kolom baru:** `revision` tetap hanya naik saat `reopen`. Ganti superior saja di `AWAITING_APPRAISER` memang tidak membatalkan PATCH Penilai, dan PATCH setelah `reject` (status kembali `AWAITING_APPRAISER`) adalah suntingan sah, selama isiannya dibuat atas isi setelah penolakan ([dasar isian](#dasar-isian), 2026-12-28). Opsional untuk *lost update* dua tab Penilai yang sama: klien mengirim `expectedUpdatedAt`, dan predikat ditambah `AND updated_at = ?` (kolom yang sudah ada). Pola yang sama berlaku untuk PATCH draf HR vs `send`/`DELETE` (`status = 'DRAFT'`).

### 2.3 Aturan PATCH & DELETE per status

`PATCH /appraisals/:id` (body strict). Field di luar kolom yang boleh untuk (status, aktor) → **422** "Field ini tidak bisa diubah pada status <label>" (bukan 400, karena body sah secara bentuk); field yang tidak dikenal sama sekali → 400.

| Status | SA / HR_ADMIN dalam cakupan | Penilai | Superior | Karyawan |
|---|---|---|---|---|
| `DRAFT` | `templateCode`, `periodYear`, `periodSemester`, `appraiserId`, `superiorId` (null boleh) | 404 (tidak melihat) | 404 | 404 |
| `AWAITING_APPRAISER` | tidak ada (422); ganti orang lewat `/reassign` | `scores` (sebagian), `notes`, `developmentAreas` | 404 ([PK-OD18](#17-keputusan-terbuka-pk-od)) | 404 |
| `AWAITING_SUPERIOR` | tidak ada (422); ganti superior lewat `/reassign` | 422 (minta Superior menolak) | 422 (setujui/tolak saja) | 404 |
| `APPROVED` | tidak ada (422); `/reopen` | 422 | 422 | 404 untuk PATCH; baca saja |

- `employeeId` tidak pernah bisa diubah (field tak dikenal → 400); salah karyawan = hapus draf lalu buat baru.
- **Skor hanya ada sejak `AWAITING_APPRAISER`**: HR tidak mengirim skor. Karena itu mengganti `templateCode` di `DRAFT` aman (belum ada baris skor). `maxScore` & `templateRevision` diperbarui dari templat baru.
- `scores` dari Penilai = **perubahan sebagian**: `[{ criterionCode, score: 1–4 | null }]`; `null` menghapus nilai kriteria itu; kode harus milik templat penilaian (400); kode ganda dalam satu body (400).
- Periode boleh diubah di `DRAFT` (409 bila bentrok; rekaman sendiri tidak dihitung).
- Setiap PATCH dimulai dengan kunci baris bersyarat [N1](#n1) (Penilai: `status`, `appraiser_id`, `revision`, `deleted_at`); `count = 0` → 409.

`DELETE /appraisals/:id` (soft delete) — usulan: **`DRAFT` bebas, `AWAITING_APPRAISER` dengan alasan wajib**, `AWAITING_SUPERIOR`/`APPROVED` **422** ("Tolak dulu" / "Buka ulang dulu"). Opsi lain di [PK-OD15](#17-keputusan-terbuka-pk-od).

### 2.4 Aturan orang (penilai & superior)

Berlaku saat diisi di POST/PATCH draf, saat `send`, `submit`, dan `reassign` (semua 422 kecuali disebut):
1. Karyawan ada & terlihat aktor HR (404 bila tidak; untuk Penilai/Superior yang bukan HR, data orang tidak dicek terhadap cakupan HR).
2. Karyawan aktif.
   Saat `reassign`, butir 2 dan 3 hanya berlaku untuk orang yang **diganti**. Peran yang tidak diganti boleh masih bermasalah (`needsReassignment`); yang menolaknya hanya `send` dan `submit`, bukan `approve` (review Oatse T2a (1), OD-1 Mat).
3. Punya **akun aktif tertaut** (`iam/index.ts:getEmployeeAccountStates`, `isActive`). Wajib mulai `send`/`reassign`; di `DRAFT` hanya peringatan (`warnings` di respons), supaya HR bisa menyiapkan draf lebih dulu. Tanpa akun, Penilai/Superior tidak bisa login untuk bertindak (pola `approval.service.ts:decidingManager` "atasan tanpa akun aktif belum bisa memutuskan").
   Akun yang dibatasi "Tanpa akses karyawan Head Office" (IAM-D3) diperlakukan seperti tanpa akun aktif bila karyawan yang dinilai HO, karena rinciannya 404 baginya: `send`, `submit`, dan `reassign` (orang yang diganti) → 422 "Akun penilai/superior tidak punya akses ke karyawan ini."; `sendNow` massal → `SEND_BLOCKED`; draf tetap boleh, peringatannya memakai kode yang ada (`APPRAISER_NO_ACCOUNT`/`SUPERIOR_NO_ACCOUNT`). Penugasan lama tertandai `needsReassignment` di daftar, filter, dan rekap (2026-12-29).
4. Penilai ≠ karyawan yang dinilai; Superior ≠ karyawan yang dinilai (juga CHECK DB).
5. Penilai ≠ Superior (422, [PK-D22](README.md#pk-d22)). Penilai/superior bawaan yang ternyata HR pembuat tetap boleh; HR menunjuk dirinya sendiri ditolak ([PK-D23](README.md#pk-d23)).

---

## 3. Skema Prisma

File baru `apps/api/prisma/schema/appraisal.prisma`; `"appraisal"` ditambahkan ke `schemas` di `_base.prisma` (setelah `"discipline"`). **Satu migrasi** `<YYYYMMDDHHMMSS>_pk_appraisals` memuat semuanya (revisi 1 belum pernah dikoding, jadi tidak ada migrasi lama yang perlu diubah).

### 3.1 Enum

```prisma
// PK-D4: periode = semester. S1 = Januari s/d Juni, S2 = Juli s/d Desember.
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

// PK-D9/PK-D11 (baru di revisi 2). Label: Draf, Menunggu Penilai, Menunggu Superior, Disetujui.
enum AppraisalStatus {
  DRAFT
  AWAITING_APPRAISER
  AWAITING_SUPERIOR
  APPROVED
  @@schema("appraisal")
}

// Riwayat keputusan (baru di revisi 2).
enum AppraisalEventAction {
  CREATE
  SEND_TO_APPRAISER
  SUBMIT
  APPROVE
  REJECT
  REOPEN
  REASSIGN_APPRAISER
  REASSIGN_SUPERIOR
  DELETE
  @@schema("appraisal")
}
```

Periode tetap enum `S1/S2` (alasan sama dengan revisi 1: himpunan tetap, tipe aman di Prisma & Zod, sama dengan prototipe).

### 3.2 `appraisal.appraisals` (model `Appraisal`)

Kolom bertanda **baru**/**berubah** dibanding revisi 1.

| Field (kolom) | Tipe Prisma / @db | Null | Default | Catatan |
|---|---|---|---|---|
| `id` | `String @db.Uuid` | – | `uuid()` | PK |
| `employeeId` (`employee_id`) | `String @db.Uuid` | tidak | – | FK `Employee` (`"AppraisalEmployee"`), `Restrict`; tidak bisa diubah |
| `companyId` (`company_id`) | `String @db.Uuid` | tidak | – | FK `Company`, `Restrict`. Snapshot PT karyawan saat dibuat (pola `WarningLetter.companyId`) → PK-OD5 |
| **`status`** (`status`) | `AppraisalStatus` | tidak | `DRAFT` | **baru** |
| **`revision`** (`revision`) | `Int @db.SmallInt` | tidak | `1` | **baru**; +1 tiap `reopen`; CHECK ≥ 1 |
| `templateCode` (`template_code`) | `String @db.VarChar(10)` | tidak | – | `G12`/`G3` |
| `templateRevision` (`template_revision`) | `String @db.VarChar(40)` | tidak | – | `RDA-FRM-HMC-06 Rev 00` |
| `periodYear` (`period_year`) | `Int @db.SmallInt` | tidak | – | CHECK 2000–2100 |
| `periodSemester` (`period_semester`) | `AppraisalSemester` | tidak | – | |
| `appraiserId` (`appraiser_id`) | `String? @db.Uuid` | ya | – | FK `Employee` (`"AppraisalAppraiser"`), `Restrict`. Null hanya di `DRAFT` (CHECK) |
| `superiorId` (`superior_id`) | `String? @db.Uuid` | ya | – | FK `Employee` (`"AppraisalSuperior"`), `Restrict`. Null hanya di `DRAFT` (CHECK) |
| `employeePositionName` / `employeeGradeName?` / `employeeDepartmentName` | `VarChar(100)` | grade ya | – | snapshot saat dibuat, beku |
| `appraiserPositionName` / `superiorPositionName` | `String? @db.VarChar(100)` | ya | – | snapshot; diambil ulang saat orangnya diganti (PATCH draf / reassign) |
| `maxScore` (`max_score`) | `Int @db.SmallInt` | tidak | – | dari templat saat dibuat/ganti templat |
| `totalScore` (`total_score`) | `Int? @db.SmallInt` | **ya** | – | **berubah**: terisi hanya di `AWAITING_SUPERIOR`/`APPROVED` |
| `percentage` (`percentage`) | `Decimal? @db.Decimal(5, 2)` | **ya** | – | **berubah**: idem |
| `rating` (`rating`) | `AppraisalRating?` | **ya** | – | **berubah**: idem |
| `notes` (`notes`) | `String @db.Text` | tidak | `""` | Catatan (Penilai), ≤ 4000 di Zod |
| `developmentAreas` (`development_areas`) | `String @db.Text` | tidak | `""` | Area Pengembangan (Penilai), ≤ 4000 |
| **`submittedAt`** (`submitted_at`) | `DateTime? @db.Timestamptz(6)` | ya | – | **baru**; terisi iff `AWAITING_SUPERIOR`/`APPROVED` |
| **`approvedAt`** (`approved_at`) | `DateTime? @db.Timestamptz(6)` | ya | – | **baru**; terisi iff `APPROVED` (tanggal di PDF) |
| `createdByAccountId` / `updatedByAccountId` | `String @db.Uuid` | tidak | – | tanpa FK (iam bukan modul inti) |
| `createdAt` / `updatedAt` | `Timestamptz(6)` | tidak | `now()` / `@updatedAt` | |
| `deletedAt` / `deletedByAccountId` | `Timestamptz(6)?` / `Uuid?` | ya | – | soft delete, CHECK berpasangan |

Relasi: `employee`, `appraiser?`, `superior?` (tiga relasi bernama ke `Employee`), `company`, `scores AppraisalScore[]`, `events AppraisalEvent[]`.

**Index** (Prisma):
- `@@index([appraiserId, status])` — antrean "perlu saya nilai" + FK `Restrict`.
- `@@index([superiorId, status])` — antrean "perlu saya setujui" + FK.
- `@@index([companyId, periodYear, periodSemester, status])` — daftar & rekap HR per PT per periode.
- `@@index([employeeId, status])` — "penilaian saya" + FK (index unik parsial hanya baris aktif).
- `@@index([periodYear, periodSemester])` — daftar SA lintas PT.

Hasil (`totalScore/percentage/rating`) **disimpan** karena filter predikat & urut persen di daftar berhalaman harus di SQL; selalu dihitung server dari `appraisal_scores` di transaksi `submit` (usulan revisi 1 "calon PK-D8" kini dicatat sebagai bagian rancangan ini; nomor PK-D8 dipakai ratifikasi cakupan).

### 3.3 `appraisal.appraisal_scores` (model `AppraisalScore`)

| Field (kolom) | Tipe | Null | Catatan |
|---|---|---|---|
| `id` | `Uuid` | – | PK |
| `appraisalId` (`appraisal_id`) | `Uuid` | tidak | FK `Appraisal`, `Cascade` |
| `criterionCode` (`criterion_code`) | `VarChar(30)` | tidak | kode kriteria templat |
| `score` | `SmallInt` | tidak | CHECK 1–4 |
| `createdAt` / `updatedAt` | `Timestamptz(6)` | tidak | |

`@@unique([appraisalId, criterionCode])`. **Representasi skor belum lengkap = baris tidak ada** (bukan `score` null): Penilai menyimpan sebagian (upsert per kriteria, `null` = hapus baris). Kelengkapan (semua kriteria templat ada) **tidak bisa** dijaga CHECK lintas tabel → dicek service di transaksi `submit` (dengan `SELECT … FOR UPDATE` baris induk lewat update bersyarat) + test. Baris skor tetap saat `reject`/`reopen`.

### 3.4 `appraisal.appraisal_events` (model `AppraisalEvent`, **baru**)

Riwayat keputusan, **append-only** (repository hanya punya `create` & `list`).

| Field (kolom) | Tipe | Null | Catatan |
|---|---|---|---|
| `id` | `Uuid` | – | PK |
| `appraisalId` (`appraisal_id`) | `Uuid` | tidak | FK `Appraisal`, `Cascade` |
| `revision` | `SmallInt` | tidak | revisi penilaian saat aksi (REOPEN = revisi baru) |
| `action` | `AppraisalEventAction` | tidak | |
| `fromStatus` (`from_status`) | `AppraisalStatus?` | ya | null untuk `CREATE` |
| `toStatus` (`to_status`) | `AppraisalStatus?` | ya | null untuk `DELETE` |
| `actorAccountId` (`actor_account_id`) | `Uuid` | tidak | tanpa FK |
| `actorEmployeeId` (`actor_employee_id`) | `Uuid?` | ya | tanpa FK; `actor.employeeId` saat aksi (null untuk akun tanpa karyawan, mis. SA Utama) |
| `note` | `Text?` | ya | wajib untuk `REJECT`, `REOPEN`, `REASSIGN_*`, dan `DELETE` dari selain `DRAFT` (CHECK); ≤ 2000 di Zod |
| `details` | `Json?` | ya | divalidasi Zod: `REASSIGN_*` → `{ fromEmployeeId, toEmployeeId }`; `SUBMIT`/`APPROVE` → `{ result: { scores: {kode: nilai}, totalScore, maxScore, percentage, rating } }` (jejak hasil per revisi; teks bebas tidak disalin) |
| `createdAt` | `Timestamptz(6)` | tidak | `now()` |

`@@index([appraisalId, createdAt])`.

Kenapa tabel sendiri, bukan hanya `audit_logs`: riwayat ditampilkan ke Penilai/Superior (catatan penolakan, alasan buka ulang) dengan aturan akses penilaian; `audit_logs` dibaca lebih luas dan tidak menyimpan isi catatan (§14).

### 3.5 SQL mentah (ditambahkan ke file hasil `--create-only`, berkomentar)

```sql
-- PK-D2: skala formulir 1–4.
ALTER TABLE "appraisal"."appraisal_scores"
  ADD CONSTRAINT "appraisal_scores_score_check" CHECK ("score" BETWEEN 1 AND 4);

ALTER TABLE "appraisal"."appraisals"
  ADD CONSTRAINT "appraisals_max_score_check" CHECK ("max_score" > 0 AND "max_score" % 4 = 0),
  -- PK-D9: hasil terisi TEPAT di AWAITING_SUPERIOR/APPROVED, lengkap atau kosong bersama;
  -- PK-D3: total antara jumlah kriteria × 1 dan maks; persen = rumus @hris/shared `percentage()`.
  ADD CONSTRAINT "appraisals_result_check" CHECK (
    (("status" IN ('AWAITING_SUPERIOR', 'APPROVED')) = ("total_score" IS NOT NULL))
    AND (("total_score" IS NULL) = ("percentage" IS NULL))
    AND (("total_score" IS NULL) = ("rating" IS NULL))
    AND ("total_score" IS NULL OR (
      "total_score" BETWEEN "max_score" / 4 AND "max_score"
      AND "percentage" * 100 = ("total_score" * 20000 + "max_score") / (2 * "max_score")
    ))
  ),
  -- Review (6): penilai & superior wajib sejak dikirim.
  ADD CONSTRAINT "appraisals_people_check" CHECK (
    "status" = 'DRAFT' OR ("appraiser_id" IS NOT NULL AND "superior_id" IS NOT NULL)
  ),
  -- §2.4 butir 4.
  ADD CONSTRAINT "appraisals_distinct_people_check" CHECK (
    "appraiser_id" IS DISTINCT FROM "employee_id" AND "superior_id" IS DISTINCT FROM "employee_id"
  ),
  -- §2.4 butir 5, PK-OD25 rekomendasi (a) (dipasang di T1; null di DRAFT tetap boleh).
  ADD CONSTRAINT "appraisals_appraiser_superior_check" CHECK (
    "appraiser_id" IS NULL OR "superior_id" IS NULL OR "appraiser_id" <> "superior_id"
  ),
  ADD CONSTRAINT "appraisals_status_dates_check" CHECK (
    (("status" IN ('AWAITING_SUPERIOR', 'APPROVED')) = ("submitted_at" IS NOT NULL))
    AND (("status" = 'APPROVED') = ("approved_at" IS NOT NULL))
  ),
  ADD CONSTRAINT "appraisals_revision_check" CHECK ("revision" >= 1),
  ADD CONSTRAINT "appraisals_period_year_check" CHECK ("period_year" BETWEEN 2000 AND 2100),
  ADD CONSTRAINT "appraisals_deleted_check" CHECK (("deleted_at" IS NULL) = ("deleted_by_account_id" IS NULL));

-- Catatan wajib untuk keputusan yang mengembalikan/mengubah alur.
ALTER TABLE "appraisal"."appraisal_events"
  ADD CONSTRAINT "appraisal_events_note_check" CHECK (
    ("action" NOT IN ('REJECT', 'REOPEN', 'REASSIGN_APPRAISER', 'REASSIGN_SUPERIOR')
      AND NOT ("action" = 'DELETE' AND "from_status" IS DISTINCT FROM 'DRAFT'))
    OR ("note" IS NOT NULL AND length(btrim("note")) > 0)
  ),
  ADD CONSTRAINT "appraisal_events_revision_check" CHECK ("revision" >= 1);

-- PK-D4: satu penilaian AKTIF per karyawan per periode; baris terhapus (soft delete) tidak dihitung.
-- Prisma tidak mendukung index unik parsial (preseden: asset_assignments, data_change_requests, payroll).
CREATE UNIQUE INDEX "appraisals_employee_period_active_key"
  ON "appraisal"."appraisals" ("employee_id", "period_year", "period_semester")
  WHERE "deleted_at" IS NULL;
```

Pembagian integer Postgres pada bilangan positif = floor, sama dengan `Math.floor` di `scoring.ts:percentage`. Kecocokan CHECK dengan rumus shared diuji untuk **semua kombinasi** (§12).

### 3.6 Field relasi di modul inti (hanya ini yang berubah di luar `appraisal.prisma`)

`employee.prisma`, model `Employee`: `appraisals` (`"AppraisalEmployee"`), `appraisalsAsAppraiser` (`"AppraisalAppraiser"`), `appraisalsAsSuperior` (`"AppraisalSuperior"`). `organization.prisma`, model `Company`: `appraisals Appraisal[]`. Grade/Department/Position tidak diberi relasi (snapshot nama).

### 3.7 Migrasi

- Satu migrasi `<YYYYMMDDHHMMSS>_pk_appraisals` (gaya `20261204073114_tm_d79_leave_drafts`); timestamp dibuat saat T1.
- Isi: `CREATE SCHEMA "appraisal"`, `CREATE TYPE` ×4, `CREATE TABLE` ×3, FK, index, index unik parsial, CHECK §3.5.
- **Hanya menambah**: tanpa `ALTER`/`DROP`/`UPDATE` tabel yang ada, tanpa data diisi/dihapus. Portabel (D-023): tanpa extension, tanpa rujukan `auth`/`storage`. Skema `appraisal` tidak ditambahkan ke *Exposed schemas* Supabase.

---

## 4. Aturan snapshot

| Data | Saat dibuat | Sesudahnya |
|---|---|---|
| `companyId`, jabatan/grade/divisi karyawan | dari data karyawan saat ini | **beku** |
| `appraiserId` + `appraiserPositionName` | input HR atau bawaan (`employee.managerId`) | berubah hanya lewat PATCH `DRAFT` atau `reassign`; jabatan diambil ulang saat itu |
| `superiorId` + `superiorPositionName` | input HR atau bawaan (atasan dari penilai) | idem |
| `templateRevision`, `maxScore` | revisi terkini templat | diganti hanya bila `templateCode` diubah di `DRAFT` |
| `totalScore`, `percentage`, `rating` | null | dihitung saat `submit`, dikosongkan saat `reject`/`reopen` |

**Penilai/Superior = snapshot di baris, bukan `managerId` karyawan saat ini.** Perubahan atasan di data karyawan **tidak** memindah penilaian yang berjalan (beda dengan `approval.service.ts:reassignPendingManagerSteps` yang otomatis memindah); HR memindah secara sadar lewat `reassign` (§7). Nama orang tidak di-snapshot, dibaca lewat `employee/index.ts:getEmployeeBriefs`.

<a id="versi-konfirmasi"></a>**Versi saat konfirmasi (`expectedUpdatedAt`, 2026-12-28).** Keputusan berlaku atas isi yang dilihat pengguna, bukan isi terbaru. Klien mengirim `updatedAt` dari detail yang sedang ditampilkan sebagai `expectedUpdatedAt` (ISO 8601, presisi milidetik, bentuk sama dengan PATCH): **wajib** di `approve` dan `reject` (tidak dikirim → 400), opsional di `send`, `submit`, `reopen`, `reassign`, `DELETE`, dan `PATCH`. Berbeda dengan baris → **409** `APPRAISAL_STALE`, tanpa perubahan apa pun; `updated_at` juga ada di `WHERE` update bersyarat, jadi perubahan di antara baca dan tulis tetap 409. Urutan pada aksi alur: akses (404/403) → versi (409) → status (422). Contoh yang dicegah: Superior membuka dialog setujui untuk pengajuan A, di tab lain A ditolak, dinilai ulang, dan diajukan sebagai B; konfirmasi lama tidak menyetujui B. Superior yang konfirmasinya basi saat penilaian sedang di `AWAITING_APPRAISER` mendapat 404 (PK-D17).

---

## 5. Endpoint

Base `/api/v1`. Modul `apps/api/src/modules/appraisal/` (`appraisal.routes.ts`, `appraisal.contract.ts`, `appraisal.policy.ts`, `appraisal.service.ts`, `appraisal-flow.service.ts`, `appraisal-recap.service.ts`, `appraisal-pdf.ts`, `appraisal.repository.ts`, `index.ts`), didaftarkan di `apps/api/src/app.ts` (`registerAppraisalRoutes(app, { protect })`). Semua rute `@hono/zod-openapi`; respons error tercantum di OpenAPI; skema bernama dikunci `assertExact`. **Tidak ada** entri di `core/openapi.ts:APP_OPERATION_IDS` (PK-D12).

Error umum: **400** `VALIDATION_ERROR` (body/query/param tidak sah, field tak dikenal) · **401** `UNAUTHENTICATED` · **403** `FORBIDDEN` (role tidak punya jalur sama sekali, atau melihat rekaman tetapi bukan pelaku aksi) · **404** `NOT_FOUND` (tidak ada, terhapus, **atau di luar cakupan aktor**, pola `discipline.service.ts:loadVisible`) · **409** `CONFLICT` (duplikat periode; versi basi/balapan; dibedakan lewat `details[0].reason`, lihat di bawah) · **422** `BUSINESS_RULE_VIOLATION` (transisi tidak sah, aturan bisnis).

Dua jenis 409 (konstanta di `@hris/shared`, pola `details[0].reason` seperti modul cuti):

| `details` | Arti | Muncul di |
|---|---|---|
| `[{ "reason": "APPRAISAL_STALE" }]` | penilaian berubah sejak dibaca; muat ulang ([versi saat konfirmasi](#versi-konfirmasi)) | PATCH, semua aksi alur, reassign, DELETE |
| `[{ "reason": "APPRAISAL_PERIOD_EXISTS" }]` | karyawan sudah punya penilaian aktif di periode itu; ganti periode | `POST /appraisals`, PATCH draf |

```json
{ "error": { "code": "CONFLICT", "message": "Penilaian ini baru saja berubah. Muat ulang.",
  "details": [ { "reason": "APPRAISAL_STALE" } ], "requestId": "…" } }
```

Bentuk `AppraisalDetail` (dipakai semua respons satu rekaman):
```json
{ "id": "…", "status": "AWAITING_APPRAISER", "revision": 1,
  "employee": { "id": "…", "fullName": "Karyawan Uji __test", "employeeNumber": "T-001" },
  "companyId": "…", "templateCode": "G12", "templateRevision": "RDA-FRM-HMC-06 Rev 00",
  "periodYear": 2026, "periodSemester": "S2",
  "employeePositionName": "Operator", "employeeGradeName": null, "employeeDepartmentName": "Produksi",
  "appraiser": { "id": "…", "fullName": "Penilai Uji __test", "positionName": "Foreman", "isActive": true, "hasActiveAccount": true },
  "superior": { "…": "…" },
  "maxScore": 44, "totalScore": null, "percentage": null, "rating": null,
  "scores": [ { "criterionCode": "KNOWLEDGE", "score": 3 } ],
  "notes": "", "developmentAreas": "",
  "submittedAt": null, "approvedAt": null, "createdAt": "…", "updatedAt": "…",
  "can": { "edit": true, "send": false, "submit": false, "approve": false, "reject": false,
           "reopen": false, "reassign": false, "delete": false, "pdf": false } }
```
`appraiser`/`superior` memakai `nullableRef`. `can` dihitung server dari policy (pola `discipline.service.ts` `actions`), supaya web tidak menebak aturan. `percentage` dikirim sebagai number 2 desimal.

### 5.1 `GET /appraisal-templates`
Sama dengan revisi 1 (templat terkini: kode, label, revisi, maks, kriteria + uraian 4 tingkat, batas predikat). Boleh untuk **semua role yang login** (isi formulir publik internal; Penilai butuh uraian tingkat). Error: 401.

### 5.2 `GET /appraisals`
Query: `page` (≥1), `pageSize` (1–100, bawaan 20), `scope` (`hr` · `appraiser` · `superior` · `self`), `status` (satu atau lebih, dipisah koma), `companyId?`, `employeeId?`, `periodYear?`, `periodSemester?`, `templateCode?`, `rating?`, `q?` (nama/NIP ≤ 100), `needsReassignment?` (`true`, hanya `scope=hr`, [PK-OD22](#17-keputusan-terbuka-pk-od)), `sort?` (`period:desc` bawaan · `period:asc` · `employeeName:asc|desc` · `percentage:asc|desc` · `updatedAt:desc`).

Rekomendasi bentuk antrean ([PK-OD16](#17-keputusan-terbuka-pk-od)): satu endpoint dengan `scope`.

| `scope` | Siapa | Baris | Antrean |
|---|---|---|---|
| `hr` (bawaan SA/HR_ADMIN) | SA semua PT; HR_ADMIN `companyId IN actor.companyIds` + `hiddenFilter(actor, "employeeId")` | semua status | – |
| `appraiser` | siapa pun dengan `actor.employeeId` | `appraiserId = actor.employeeId`, status `AWAITING_APPRAISER`/`AWAITING_SUPERIOR`/`APPROVED` | "Perlu saya nilai" = `scope=appraiser&status=AWAITING_APPRAISER` |
| `superior` | idem | `superiorId = actor.employeeId`, status `AWAITING_SUPERIOR`/`APPROVED` | "Perlu saya setujui" = `scope=superior&status=AWAITING_SUPERIOR` |
| `self` (bawaan role lain) | idem | `employeeId = actor.employeeId`, status `APPROVED` | – |

`scope=hr` oleh role lain → 403; `scope` non-hr tanpa `actor.employeeId` → daftar kosong. Filter `companyId` di luar cakupan → daftar kosong (bukan 403), sama dengan daftar lain.

Ditambah **`GET /appraisals/my-tasks`** → `{ "data": { "toAppraise": 3, "toApprove": 1 } }` untuk lencana menu (dua `count` pada index §3.2). Error: 401.

Respons daftar: `{ data: AppraisalListItem[], meta: { page, pageSize, total } }`; item = `AppraisalDetail` tanpa `scores`, `notes`, `developmentAreas`, `can`. Error: 400, 401, 403.

### 5.3 `GET /appraisals/:id`
200 `{ data: AppraisalDetail }`. Error: 400 (id bukan uuid), 401, 404 (termasuk di luar cakupan/status tidak terlihat untuk aktor itu, §6).

### 5.4 `POST /appraisals` (HR, satu draf)
Body strict: `{ employeeId, templateCode, periodYear, periodSemester, appraiserId?: uuid|null, superiorId?: uuid|null, sendNow?: boolean }`. Tanpa skor. Bila `appraiserId`/`superiorId` **tidak dikirim**, server mengisi bawaan (PK-D6: atasan langsung yang aktif; superior = atasan penilai), boleh hasil null. `null` eksplisit = kosongkan.
Respons **201** `{ data: AppraisalDetail, warnings: [{ code: "APPRAISER_NO_ACCOUNT" | "SUPERIOR_MISSING" | … }] }`.
Error: 400; 401; 403 (role; HR_ADMIN & karyawan di PT lain); 404 (karyawan/penilai/superior tidak ada atau tersembunyi); 409 (sudah ada penilaian aktif di periode itu: cek awal + tangkap `P2002` index parsial); 422 (karyawan nonaktif, aktor menilai diri sendiri, aturan orang §2.4; bila `sendNow` juga prasyarat T1).

### 5.5 `POST /appraisals/bulk-drafts` (HR, per PT per periode)
Body strict:
```json
{ "companyId": "uuid", "periodYear": 2026, "periodSemester": "S2", "templateCode": "G12",
  "employeeIds": ["uuid", "…"],
  "overrides": [ { "employeeId": "uuid", "templateCode": "G3", "appraiserId": "uuid|null", "superiorId": "uuid|null" } ],
  "sendNow": false }
```
- `employeeIds` tidak dikirim = **semua karyawan aktif** PT itu yang terlihat aktor; dikirim = yang dipilih. Batas keduanya, juga `overrides`: **200** karyawan per permintaan (`APPRAISAL_BULK_MAX`), di atasnya **422** (N5).
- `templateCode` wajib = bawaan untuk semua (grade kosong di staging, §8); `overrides` per karyawan opsional. Penilai/superior bawaan per PK-D6.
- **Idempoten**: karyawan yang sudah punya penilaian aktif di periode itu **dilewati** (`EXISTS`), tidak error; menjalankan ulang hanya membuat yang belum ada. `appraisalId` pada `EXISTS` hanya dikirim bila aktor boleh melihat penilaian itu (`canViewAppraisal`); mis. karyawan pindah dari PT A ke PT B: HR PT B hanya menerima `EXISTS` tanpa id.
- Satu transaksi per karyawan (kegagalan satu tidak membatalkan yang lain); `P2002` balapan = `EXISTS`.

Respons **200**:
```json
{ "data": { "created": 41, "skipped": 3,
  "results": [ { "employeeId": "…", "outcome": "CREATED", "appraisalId": "…", "warnings": ["APPRAISER_MISSING"] },
               { "employeeId": "…", "outcome": "EXISTS", "appraisalId": "…" },
               { "employeeId": "…", "outcome": "INACTIVE" },
               { "employeeId": "…", "outcome": "NOT_IN_COMPANY" } ] } }
```
`outcome`: `CREATED` · `EXISTS` · `INACTIVE` · `NOT_IN_COMPANY` (bukan karyawan PT itu / tersembunyi IAM-D3) · `SELF` (aktor sendiri) · `SEND_BLOCKED` (dibuat sebagai draf, `sendNow` gagal prasyarat). Hanya id + kode, tanpa nama (UI memetakan nama sendiri).
Error: 400 (body); 401; 403 (role, lihat [PK-OD13](#17-keputusan-terbuka-pk-od)); 404 (PT tidak ada/di luar cakupan); 422 (> 200 karyawan). Audit: satu baris `appraisal.appraisal.bulk_create` (`after`: PT, periode, templat, jumlah per outcome, id yang dibuat) + event `CREATE` per penilaian.

### 5.6 `PATCH /appraisals/:id`
Body strict, field per §2.3: `templateCode?`, `periodYear?`, `periodSemester?`, `appraiserId?`, `superiorId?` (HR di `DRAFT`); `scores?`, `notes?`, `developmentAreas?` (Penilai di `AWAITING_APPRAISER`); `expectedUpdatedAt?`, `expectedRevision?` (integer), `baseUpdatedAt?` (ISO). Respons 200 `{ data: AppraisalDetail, warnings }`. Error: 400, 401, 403 (melihat tetapi bukan pengubah yang sah), 404, 409 (periode bentrok, balapan), 422 (field tidak boleh pada status ini, aturan orang).

<a id="dasar-isian"></a>**Dasar isian Penilai (`expectedRevision` + `baseUpdatedAt`, 2026-12-28).** Setiap simpan otomatis mengirim `revision` dan `updatedAt` dari isi yang sedang disunting, supaya isian tab lama tidak masuk ke putaran berikutnya. Tidak cocok → **409** `APPRAISAL_STALE`, tanpa perubahan apa pun:
- `expectedRevision` ≠ `revision` baris: dibuka ulang (`reopen` menaikkan revisi). `revision` juga ada di `WHERE` update bersyarat, jadi tetap atomik.
- ada event `REJECT` atau `REASSIGN_APPRAISER` dengan `created_at` > `baseUpdatedAt`: diajukan lalu ditolak, atau penilai diganti A→B→A. Keduanya tidak menaikkan `revision` (PK-D11), jadi dicari di riwayat setelah baris terkunci, di transaksi yang sama.

Autosave paralel dan ganti superior tidak mengubah keduanya, jadi tetap 200. Keduanya opsional; `expectedUpdatedAt` di PATCH tetap ada untuk klien yang ingin menolak perubahan apa pun.

### 5.7 `POST /appraisals/:id/send` — T1
Body `{ "expectedUpdatedAt"?: ISO }`. 200 `AppraisalDetail`. Error: 401, 403, 404, 409 (balapan), 422 (bukan `DRAFT`; penilai/superior kosong; aturan orang §2.4).

### 5.8 `POST /appraisals/:id/submit` — T2 (Penilai)
Body `{ "expectedUpdatedAt"?: ISO }`. Server: kunci baris (update bersyarat), cek kelengkapan skor terhadap templat **revisi rekaman**, cek periode sudah dimulai, hitung `computeResult`, simpan. 200 `AppraisalDetail`. Error: 401; 403 (bukan Penilai, mis. HR yang melihat); 404; 409; 422 (bukan `AWAITING_APPRAISER`; kriteria kosong, `details: [{ criterionCode }]`; penilai/superior kosong; **periode belum dimulai**).

### 5.9 `POST /appraisals/:id/approve` — T3 (Superior)
Body `{ "expectedUpdatedAt": ISO, "note"?: string ≤ 2000 }`. 200. Error: 400 (`expectedUpdatedAt` tidak dikirim), 401, 403 (bukan Superior), 404, 409, 422 (bukan `AWAITING_SUPERIOR`).

### 5.10 `POST /appraisals/:id/reject` — T4 (Superior)
Body `{ "expectedUpdatedAt": ISO, "note": string 1–2000 }` (keduanya wajib, [PK-OD20](#17-keputusan-terbuka-pk-od)). 200. Error: 400 (catatan kosong, `expectedUpdatedAt` tidak dikirim), 401, 403, 404, 409, 422.

### 5.11 `POST /appraisals/:id/reopen` — T5 (HR/SA)
Body `{ "reason": string 1–2000, "expectedUpdatedAt"?: ISO }`. 200 (status `AWAITING_APPRAISER`, `revision` +1). Error: 400, 401, 403 (role; HR_ADMIN membuka penilaian dirinya sendiri), 404, 409, 422 (bukan `APPROVED`).
Penilai/Superior lama yang kini nonaktif: buka ulang tetap boleh; respons membawa `warnings` dan baris muncul di filter `needsReassignment` (§7).

### 5.12 `POST /appraisals/:id/reassign` — T6 (HR/SA)
Body `{ "appraiserId"?: uuid, "superiorId"?: uuid, "reason": string 1–2000, "expectedUpdatedAt"?: ISO }` (minimal satu orang). 200. Error: 400; 401; 403; 404 (rekaman/orang baru tidak ada/tersembunyi); 409; 422 (status tidak mengizinkan, penilai diganti di `AWAITING_SUPERIOR`, aturan orang §2.4, orang baru = orang lama).

### 5.13 `DELETE /appraisals/:id`
Body opsional `{ "reason"?: string, "expectedUpdatedAt"?: ISO }` (wajib di luar `DRAFT`). Soft delete; periode bisa diisi lagi (index parsial). 200 `{ data: { id } }`. Error: 400, 401, 403, 404 (termasuk sudah terhapus), 409, 422 (status tidak boleh dihapus, PK-OD15).

### 5.14 `GET /appraisals/:id/events`
200 `{ data: [ { id, revision, action, fromStatus, toStatus, actor: { accountId, employeeId, fullName|null }, note, details, createdAt } ] }`, urut waktu naik. Akses: siapa pun yang boleh **melihat** rekaman itu kecuali karyawan (§6); `details.result` hanya untuk SA/HR. Error: 400, 401, 404.

### 5.15 `GET /appraisals/:id/pdf`
200 `{ data: { fileName, contentBase64 } }` (bentuk sama dengan `discipline.schema.ts:fileSchema`). Hanya status `APPROVED` (422 untuk status lain). Akses: SA/HR dalam cakupan, Penilai, Superior, karyawan pemilik. Error: 400, 401, 404, 422. Detail §10.

### 5.16 `GET /appraisal-recaps` & `GET /appraisal-recaps/export`
Query wajib `companyId`, `periodYear`, `periodSemester`. Detail §11. Error: 400, 401, 403 (role), 404 (PT di luar cakupan).

---

## 6. Akses (`appraisal.policy.ts`)

Fungsi murni, data target dari pemanggil (PROMPT §4), memakai `core/access/rules.ts` (`hasRole`, `isInCompanyScope`, `isHiddenEmployee`, `hiddenFilter`):

```ts
type AppraisalTarget = { companyId: string; employeeId: string; appraiserId: string | null;
                         superiorId: string | null; status: AppraisalStatus };
/** SA atau HR_ADMIN dengan PT dalam cakupan (IAM-D3). PK-OD12: tanpa grant. */
export function isAppraisalHr(actor: Actor, t: Pick<AppraisalTarget, "companyId" | "employeeId">): boolean;
/** actor.employeeId !== null && === t.appraiserId (role apa pun). */
export function isAppraiser(actor: Actor, t: AppraisalTarget): boolean;
export function isSuperior(actor: Actor, t: AppraisalTarget): boolean;
export function canViewAppraisal(actor: Actor, t: AppraisalTarget): boolean;    // false → 404
export function appraisalActions(actor: Actor, t: AppraisalTarget): AppraisalActions; // isi `can`
export function appraisalListScope(actor: Actor, scope: AppraisalScope): AppraisalListWhere | null;
```

**Dasar:** Penilai = akun yang `actor.employeeId` (akun → karyawan lewat `iam.accounts.employee_id`, dimuat di `Actor` setiap request, `rules.ts:Actor.employeeId`) **sama dengan snapshot** `appraiserId`; Superior = sama dengan `superiorId`. **Bukan** `isInTeam`/`managerId` sekarang, dan **bukan** role MANAGER: akun HR_ADMIN, EMPLOYEE ber-`isSupervisor`, atau MANAGER sama-sama bisa menjadi Penilai/Superior; MANAGER yang bukan Penilai/Superior **tidak melihat** penilaian bawahannya. Penilai/Superior lintas PT tetap boleh (seperti MANAGER lintas PT, D-040). Begitu diganti (reassign), orang lama kehilangan akses (404).

### 6.1 Matriks lihat/aksi per status

"lihat" = GET detail/events/daftar; "–" = 404 (tidak terlihat).

| Aktor \ status | `DRAFT` | `AWAITING_APPRAISER` | `AWAITING_SUPERIOR` | `APPROVED` |
|---|---|---|---|---|
| SUPER_ADMIN | lihat, ubah, kirim, hapus | lihat, ganti orang, hapus (PK-OD15) | lihat, ganti superior | lihat, PDF, buka ulang |
| HR_ADMIN, PT dalam cakupan & karyawan tidak tersembunyi | sama dengan SA | sama dengan SA | sama dengan SA | sama dengan SA |
| HR_ADMIN, PT lain / karyawan HO tersembunyi | – | – | – | – |
| HR_ADMIN yang menjadi **karyawan yang dinilai** | – (tidak bisa membuat/mengelola penilaian sendiri, 422 saat buat) | – | – | lihat, PDF (sebagai karyawan) |
| **Penilai** (snapshot) | – | lihat, isi skor/catatan, ajukan | lihat (baca saja) | lihat, PDF |
| **Superior** (snapshot) | – | – ([PK-OD18](#17-keputusan-terbuka-pk-od)) | lihat, setujui, tolak | lihat, PDF |
| **Karyawan** pemilik | – | – | – | lihat (tanpa events), PDF |
| MANAGER / supervisor yang **bukan** Penilai/Superior | – | – | – | – |
| HR_PERSONNEL ([PK-OD19](#17-keputusan-terbuka-pk-od)) | – | – | – | – |
| Penilai/Superior **lama** setelah diganti | – | – | – | – |

Satu orang bisa memegang beberapa peran (mis. HR_ADMIN yang juga Penilai); hak = gabungan, kecuali tidak pernah boleh bertindak atas penilaian **dirinya sendiri** sebagai HR/Penilai/Superior. Karyawan yang dibuka ulang (revisi > 1, status bukan `APPROVED`) tidak melihat apa pun sampai disetujui lagi (PK-D15, dulu [PK-OD26](#17-keputusan-terbuka-pk-od)).

### 6.2 Matriks test (TDD, `appraisal.policy.test.ts`, satu baris = satu kasus)

| # | Aktor | Status | Aksi | Hasil |
|---|---|---|---|---|
| 1 | SA | semua | lihat | boleh |
| 2 | SA | `DRAFT` | ubah/kirim/hapus | boleh |
| 3 | SA | `APPROVED` | buka ulang | boleh |
| 4 | SA | `AWAITING_SUPERIOR` | setujui (bukan Superior) | 403 |
| 5 | HR_ADMIN PT A | `DRAFT` PT A | ubah/kirim | boleh |
| 6 | HR_ADMIN PT A | apa pun PT B | lihat/aksi | 404 |
| 7 | HR_ADMIN PT A, dibatasi HO | penilaian karyawan HO PT A | lihat | 404 |
| 8 | HR_ADMIN PT A, dibatasi HO | daftar `scope=hr` | – | karyawan HO tidak muncul |
| 9 | HR_ADMIN `companyIds` kosong | daftar `scope=hr` | – | kosong / 403 sesuai pola daftar lain |
| 10 | HR_ADMIN PT A | `AWAITING_APPRAISER` | PATCH skor | 403 |
| 11 | HR_ADMIN PT A | `AWAITING_APPRAISER` | submit | 403 |
| 12 | HR_ADMIN PT A | buat untuk dirinya sendiri | buat | 422 |
| 13 | Penilai (role EMPLOYEE) | `DRAFT` | lihat | 404 |
| 14 | Penilai | `AWAITING_APPRAISER` | lihat, PATCH skor/catatan, submit | boleh |
| 15 | Penilai | `AWAITING_APPRAISER` | PATCH `templateCode` | 422 |
| 16 | Penilai | `AWAITING_SUPERIOR` | lihat | boleh; PATCH 422; setujui 403 |
| 17 | Penilai | `APPROVED` | lihat, PDF | boleh |
| 18 | Penilai lama setelah reassign | `AWAITING_APPRAISER` | lihat | 404 |
| 19 | Penilai di PT lain dari karyawan | `AWAITING_APPRAISER` | lihat, submit | boleh (snapshot, bukan cakupan PT) |
| 20 | Superior | `AWAITING_APPRAISER` | lihat | 404 (rekomendasi PK-OD18 a) |
| 21 | Superior | `AWAITING_SUPERIOR` | setujui/tolak | boleh |
| 22 | Superior | `AWAITING_SUPERIOR` | PATCH skor | 422 |
| 23 | Superior | `APPROVED` | buka ulang | 403 |
| 24 | Karyawan pemilik | `DRAFT`/`AWAITING_*` | lihat | 404 |
| 25 | Karyawan pemilik | `APPROVED` | lihat, PDF | boleh; events 404 |
| 26 | Karyawan pemilik | `APPROVED` lalu dibuka ulang | lihat | 404 sampai disetujui lagi |
| 27 | MANAGER, atasan langsung karyawan, bukan Penilai/Superior | semua | lihat/daftar | 404 / tidak muncul |
| 28 | MANAGER yang adalah Penilai | `AWAITING_APPRAISER` | submit | boleh |
| 29 | Akun `isSupervisor` tanpa peran snapshot | semua | lihat | 404 |
| 30 | HR_PERSONNEL PT A | semua | lihat/aksi | 404 / `scope=hr` 403 |
| 31 | SA Utama tanpa `employeeId` | `scope=appraiser` | daftar | kosong |
| 32 | role apa pun | `GET /appraisal-templates` | – | boleh |
| 33 | SA / HR_ADMIN PT A | rekap/ekspor PT A | – | boleh; PT B 404; role lain 403 |
| 34 | Penilai = karyawan yang dinilai | buat/kirim/reassign | – | 422 (+ CHECK DB) |

---

## 7. Ganti penilai / superior (reassign)

**Kapan:** atasan berubah, pindah, nonaktif, atau akun dinonaktifkan di tengah alur. Tidak otomatis (snapshot, §4): HR/SA memutuskan.

- `DRAFT`: cukup `PATCH` (`appraiserId`/`superiorId`), teraudit `…update`.
- `AWAITING_APPRAISER`: `POST /reassign` penilai dan/atau superior. **Skor sebagian yang sudah diisi Penilai lama tetap** (Penilai baru melihat & boleh mengubah); event mencatat siapa mengisi sebelumnya.
- `AWAITING_SUPERIOR`: hanya **superior**. Penilai tidak diganti di sini (isi sudah diajukan); bila Penilai harus diganti, Superior menolak dulu lalu HR reassign ([PK-OD21](#17-keputusan-terbuka-pk-od)).
- `APPROVED`: tidak (nama di PDF = yang menyetujui); buka ulang dulu.
- Efek: snapshot jabatan orang baru diambil ulang (`appraiserPositionName`/`superiorPositionName`); event `REASSIGN_*` dengan `details { fromEmployeeId, toEmployeeId }` + alasan; audit `appraisal.appraisal.reassign` (`before`/`after` id + `reason`); notifikasi ke **orang baru** (orang lama tidak dinotifikasi; aksesnya hilang).

**Penanda penilai/superior bermasalah** (usulan, [PK-OD22](#17-keputusan-terbuka-pk-od)): filter `needsReassignment=true` di `scope=hr` = status `AWAITING_*` dan (penilai yang sedang ditunggu **atau** superior) nonaktif atau tanpa akun aktif, dihitung saat query (`employee/index.ts` + `iam/index.ts:getEmployeeAccountStates`), tanpa kolom baru dan tanpa cron. Item daftar membawa `appraiser.isActive`/`hasActiveAccount` sehingga web menampilkan lencana "Perlu ganti penilai atau superior". Notifikasi ke HR saat karyawan dinonaktifkan = lanjutan (butuh kait di modul employee).

---

## 8. Realitas data staging

Kondisi staging (dari Oatse): **grade kosong untuk semua karyawan**, **atasan terisi 34 dari 62**.

- **Templat dipilih manual.** `templateFromGrade` (PK-D5) hanya **petunjuk** di UI; di server tidak ada pemilihan otomatis. Draf massal mewajibkan `templateCode` bawaan + override per karyawan (§5.5).
- **Penilai/superior bawaan bisa kosong.** Draf tetap dibuat dengan `warnings` (`APPRAISER_MISSING`, `SUPERIOR_MISSING`, `APPRAISER_NO_ACCOUNT`); HR menunjuk lewat PATCH draf. Penilai & superior **wajib saat `send`** (422, CHECK `appraisals_people_check`) dan saat `submit` (422).
- **Draf massal per PT per periode** (`POST /appraisals/bulk-drafts`), idempoten; web menampilkan tabel hasil per karyawan dan filter daftar "Draf tanpa penilai".
- Data uji staging/lokal bertanda `__test`, tanpa nama asli (D-042).

---

## 9. Notifikasi

Memakai `notification/index.ts:notify` apa adanya. **Tidak perlu enum atau migrasi**: `Notification.type` adalah `String @db.VarChar(50)` bebas (`notification.prisma`), tipe baru cukup string baru, seperti `"discipline.letter.issued"`. Penerima akun dari karyawan lewat `iam/index.ts:getEmployeeAccountStates` (hanya `isActive`, pola `discipline.service.ts:accountOf`); HR PT lewat `iam/index.ts:listCompanyHrRecipients(companyId, now, brief.isHeadOffice)` (pola `leave-notify.service.ts`). Dikirim setelah commit, `.catch(() => {})`. `dedupeKey = "appraisal-event:<eventId>"` (aman terhadap kirim ulang). **Tanpa `target`** (MOB-D6) supaya app HP memperlakukannya sebagai notifikasi biasa (PK-D12).

**Isi tidak pernah memuat** skor, predikat, persen, nama karyawan yang dinilai, catatan penolakan, atau alasan buka ulang; hanya periode (mis. "Juli–Desember 2026") dan ajakan membuka aplikasi.

| Tipe (`type`) | Pemicu | Penerima | Kanal (usulan, [PK-OD23](#17-keputusan-terbuka-pk-od)) | Judul / isi |
|---|---|---|---|---|
| `appraisal.to_appraise` | T1 send (dan T0 dengan `sendNow`) | Penilai | in-app + email | "Ada penilaian kinerja untuk Anda isi" / "Periode {periode}. Buka Akselerasi Arthasia untuk mengisinya." |
| `appraisal.to_approve` | T2 submit | Superior | in-app + email | "Ada penilaian kinerja menunggu persetujuan Anda" / "Periode {periode}. Buka Akselerasi Arthasia untuk menyetujui atau mengembalikannya." |
| `appraisal.returned` | T4 reject | Penilai | in-app + email | "Penilaian kinerja dikembalikan untuk diperbaiki" / "Lihat catatan Superior di Akselerasi Arthasia." |
| `appraisal.result_ready` | T3 approve | Karyawan | in-app + email | "Hasil penilaian kinerja Anda sudah tersedia" / "Periode {periode}. Buka Akselerasi Arthasia untuk melihatnya." |
| `appraisal.approved` | T3 approve | HR_ADMIN PT (sesuai HO) | in-app saja | "Penilaian kinerja disetujui" / "Periode {periode}. Lihat rekap di Penilaian Kinerja." |
| `appraisal.reopened` | T5 reopen | Penilai + Superior | in-app + email | "Penilaian kinerja dibuka ulang" / "Penilaian periode {periode} perlu dinilai dan disetujui ulang." |
| `appraisal.assigned` | T6 reassign | orang baru (penilai/superior) | in-app + email | sama dengan `to_appraise`/`to_approve` sesuai peran dan status |
| `appraisal.cancelled` | T7 hapus dari `AWAITING_APPRAISER` | Penilai | in-app | "Penilaian kinerja dibatalkan HR" |

Tautan (`link`): `/personal/penilaian-kinerja/<id>` untuk HR; untuk Penilai/Superior/karyawan rute portal sesuai [PK-OD17](#17-keputusan-terbuka-pk-od).

**Catatan push:** `notify` mengirim **push FCM otomatis** ke perangkat terdaftar bila push dikonfigurasi (`notification.service.ts:notify` → `pushToAccount`, tanpa saringan tipe), dan `GET /notifications` ada di `APP_OPERATION_IDS`. Jadi notifikasi PK **akan tampil di app HP** sebagai notifikasi biasa (app menerima `targetType` tak dikenal dengan aman: `pushTargetRoute` mengembalikan null, test `Arthasia-Mobile/test/features/notification/push_test.dart`). Mematikan push untuk PK butuh opsi baru `push?: false` di `NotifyInput` (perubahan kecil modul notification). **Diputuskan PK-D14 (PK-OD23):** semua notifikasi PK dikirim dengan `push: false`, jadi tidak pernah sampai ke app HP (Rilis 1 web/PWA saja); kanal lain sesuai tabel di atas (T2b).

---

**Yang dibangun (T2b, 2026-12-29, `appraisal-notify.service.ts`):**
- Tautan: HR `/personal/penilaian-kinerja/<id>`; Penilai, Superior, dan karyawan `/absen/penilaian/<id>`. Bila penerima belum atau tidak lagi boleh membuka rinciannya, tautannya ke antrean (`/absen/penilaian?antrean=nilai|setujui`): Superior saat buka ulang atau ditunjuk di Menunggu Penilai (PK-D17), dan Penilai setelah penilaian dihapus.
- Superior yang ditunjuk saat Menunggu Penilai: judul "Anda ditunjuk sebagai Superior penilaian kinerja" (belum ada yang bisa disetujui).
- `sendNow` massal: satu notifikasi per Penilai per permintaan ("Ada N penilaian kinerja untuk Anda isi", tautan antrean); hanya satu penilaian = sama dengan kirim satuan. Draf massal tanpa `sendNow` tidak mengirim apa pun.
- `appraisal.approved` tidak dikirim ke HR yang dibatasi HO bila karyawannya HO, dan tidak ke HR yang penilaiannya sendiri. Penilai/Superior ber-akun HR yang dibatasi juga tidak diberi tahu tentang karyawan HO (rinciannya 404 baginya).
- PK-D14 di app HP: selain `push: false`, permintaan ber-header `X-App-Version` (hanya dikirim app HP) tidak memuat tipe `appraisal.*` di `GET /notifications` (daftar, total, belum dibaca), dan `read-all`-nya tidak menandai baris itu. Aturannya awalan tipe khusus web di modul notification; web/PWA tidak berubah.
- `sendNow` massal: karyawan HO yang tidak bisa dibuka Penilai disaring sebelum jumlah, tautan, dan `dedupeKey` dihitung.

---

## 10. PDF formulir RDA-FRM-HMC-06

Pola `discipline/warning-letter-pdf.ts`: **`pdf-lib`** (`apps/api/package.json`, `pdf-lib 1.17.1`), `StandardFonts` + `safe()` (WinAnsi), logo `core/brand-logo.ts:BRAND_LOGO_PNG_BASE64`, A4; **dibuat saat diminta, tidak disimpan** di storage; rute mengembalikan JSON `{ fileName, contentBase64 }` (`discipline.routes.ts` `GET …/warning-letters/{id}/pdf` → `discipline.service.ts:letterPdf`). Berkas baru `apps/api/src/modules/appraisal/appraisal-pdf.ts:buildAppraisalPdf(input: AppraisalPdfInput): Promise<Uint8Array>` (fungsi murni, input sudah berupa teks; `formatIndonesianDate` boleh dipindah ke util bersama atau diduplikasi kecil).

**Hanya `APPROVED`** (422 untuk status lain; tidak ada PDF draf, beda dengan SP). Tata letak mengikuti formulir kertas (dicocokkan dengan scan formulir saat T2b):
1. **Kepala:** logo + nama PT (snapshot `companyId` → `organization/index.ts:getMasterLookup`), judul formulir, **No. dokumen `RDA-FRM-HMC-06 Rev 00`** (dari `templateRevision`), label templat ("Grade 1&2" / "Grade 3").
2. **Tabel identitas:** Nama, NIP, Jabatan, Grade, Divisi (snapshot), Periode (mis. "Juli s/d Desember 2026"), Penilai + jabatan (snapshot), Superior + jabatan (snapshot).
3. **Tabel kriteria:** No, Kriteria, 4 kolom uraian tingkat 1–4 dari templat, **tingkat terpilih ditandai** (sel diarsir + tanda), kolom Nilai.
4. **Hasil:** Total / Maks, Persen (2 desimal, koma), **Predikat** + tabel batas predikat templat dengan baris terpilih ditandai.
5. **Catatan** dan **Area Pengembangan** (teks dibungkus, `wrap()`).
6. **Tanda tangan:** kolom Karyawan, Penilai, Superior dengan nama + jabatan snapshot; keterangan "Disetujui secara elektronik pada {approvedAt}"; bila `revision > 1`: "Revisi ke-{n}".
- Nama berkas: `PK-<NIP>-<tahun><S1|S2>.pdf` (karakter non-alfanumerik diganti `-`, pola `letterPdf`). Tidak diaudit (baca), sama dengan PDF SP.

---

**Yang dibangun (T2b, 2026-12-29):** A4 tegak, kepala tabel diulang di halaman berikutnya, teks bebas dibungkus dan boleh melewati halaman. Karakter di luar WinAnsi (emoji, aksara lain) menjadi "?". Penilai/Superior HO yang tersembunyi dari HR pengunduh tertulis "(tidak ditampilkan)", sama dengan `null` di detail. **Belum dicocokkan dengan scan formulir kertas** (belum tersedia).

---

## 11. Rekap & ekspor Excel

**`GET /appraisal-recaps?companyId&periodYear&periodSemester`** (SA; HR_ADMIN PT dalam cakupan; karyawan HO tersembunyi tidak dihitung). Respons:
```json
{ "data": { "companyId": "…", "periodYear": 2026, "periodSemester": "S2",
  "activeEmployees": 62, "notCreated": 18,
  "byStatus": { "DRAFT": 20, "AWAITING_APPRAISER": 12, "AWAITING_SUPERIOR": 5, "APPROVED": 7 },
  "byRating": { "POOR": 0, "AVERAGE": 2, "GOOD": 4, "EXCELLENT": 1 },
  "averagePercentage": 71.43,
  "byTemplate": [ { "templateCode": "G12", "approved": 6, "averagePercentage": 70.1 } ],
  "needsReassignment": 2 } }
```
Rata-rata `null` bila belum ada yang disetujui; `byTemplate` selalu memuat semua templat. Yang dikecualikan sama dengan `GET /appraisals?scope=hr`: karyawan HO tersembunyi **dan penilaian milik aktor sendiri** (T2b; sebelumnya policy menghitung milik sendiri, sehingga nilai yang belum disetujui bisa terbaca lewat ekspor). Berlaku juga untuk `activeEmployees` dan `notCreated`. `notCreated` memeriksa penilaian aktif di PT mana pun (PK-D4), sedangkan `byStatus` memakai PT snapshot, jadi keduanya tidak harus berjumlah `activeEmployees`.
`byRating` dan rata-rata hanya dari `APPROVED` (rata-rata dari kolom `percentage`, dibulatkan 2 desimal setengah-naik di service). `notCreated` = karyawan aktif PT tanpa penilaian aktif periode itu (bahan draf massal).

**`GET /appraisal-recaps/export?…`** → 200 `{ data: { fileName: "rekap-penilaian-kinerja-<PT>-<2026S2>.xlsx", contentBase64 } }`. Memakai **`@hris/shared` `buildWorkbook`** (`packages/shared/src/xlsx.ts`, penulis xlsx minimal di atas `fflate`, tanpa pustaka Excel tambahan), pola `employee-export.service.ts` & `report.service.ts` (sheet ber-`title` = tata letak laporan, format `percent`/`int`). Sheet **Ringkasan** (angka di atas) + **Detail** (satu baris per penilaian: NIP, Nama, Jabatan, Divisi, Templat, Status, Penilai, Superior, Total, Maks, Persen, Predikat, Disetujui pada, Revisi). **Catatan & Area Pengembangan tidak diekspor** (teks bebas, [PK-OD27](#17-keputusan-terbuka-pk-od)). Semua angka rekap dan baris ekspor dibaca dari satu snapshot DB (`readSnapshot`, satu koneksi); workbook dibuat setelah transaksinya selesai. Audit `appraisal.recap.export` (`after`: PT, periode, jumlah baris), pola `employee.export`. Kolom persen ditulis sebagai angka ("Persen (%)", mis. 55,77), bukan format `percent`, karena format itu hanya menampilkan 1 desimal. Sel teks berupa `inlineStr`, jadi tidak pernah dibaca Excel sebagai rumus. Di atas 10.000 baris → 422.

Siapa: SA dan HR_ADMIN dalam cakupan saja; MANAGER/Superior tidak ([PK-OD24](#17-keputusan-terbuka-pk-od)).

---

## 12. Logika bersama (`@hris/shared`)

- Pindah dari `apps/web/src/features/appraisal/` ke `packages/shared/src/appraisal/`: `templates.ts`, `scoring.ts` (`maxScore`, `missingCriteria`, `totalScore`, `percentage`, `rating`, `computeResult`, `templateFromGrade`, `periodLabel`, `currentPeriod`, **baru** `periodStartDate`), **baru** `status.ts` (`APPRAISAL_STATUS_LABELS`, `APPRAISAL_EVENT_LABELS`, tabel transisi sebagai data untuk test & UI), `schemas.ts` (`appraisalCreateInputSchema`, `appraisalBulkDraftInputSchema`, `appraisalUpdateInputSchema`, `appraisalScorePatchSchema`, `appraisalDecisionNoteSchema`, `appraisalReassignInputSchema`, `appraisalListQuerySchema`, `appraisalRecapQuerySchema`). Diekspor dari `packages/shared/src/index.ts`.
- `Predikat` → `AppraisalRating` (`POOR…`) + `APPRAISAL_RATING_LABELS` (Poor/Average/Good/Excellent sesuai formulir).
- **Server sumber kebenaran:** klien tidak pernah mengirim total/maks/persen/predikat/revisi/status (body strict → 400).
- **Rumus persen** (PK-D3): `hundredths = floor((total × 20000 + max) / (2 × max))`, tanpa float; 33/44 = 75,00; 29/52 = 55,77.
- **Test CHECK vs rumus untuk SEMUA kombinasi** (review, kecil): integration test di Postgres lokal (`bun run test:api`) — untuk **setiap templat** (G12: total 11…44; G3: 13…52) tulis baris `AWAITING_SUPERIOR` dengan `percentage = percentage(total, max)` dari shared → harus diterima; lalu dengan `±0,01` → harus ditolak `23514` (check_violation). Ditambah: total di luar `[max/4, max]` ditolak; hasil terisi di `DRAFT` ditolak; hasil kosong di `APPROVED` ditolak. Templat baru di registri shared otomatis ikut (loop dari registri).

---

## 13. Data prototipe di localStorage

Tidak dimigrasikan (PK-OD4, rekomendasi a). Saat fitur sungguhan masuk: `storage.ts`, kunci `hris.appraisalPrototype.v1`, dan saklar `appraisalPrototype` dihapus; rute `/personal/penilaian-kinerja` tetap.

---

## 14. Audit log

`core/audit.ts:writeAudit(entry, tx)` di transaksi yang sama. Tanda tangan: `{ actorAccountId, action, entityType, entityId?, before?, after?, reason?, requestId?, ip? }`; `action` berformat `<modul>.<entitas>.<aksi>` (komentar `AuditEntry.action`; contoh repo `discipline.letter.issue`, `employee.export`). `entityType: "appraisal"`, `entityId` = id penilaian.

| Aksi | `action` | Isi |
|---|---|---|
| Buat | `appraisal.appraisal.create` | `after`: karyawan, PT, templat+revisi, periode, penilai, superior, `status` |
| Buat massal | `appraisal.appraisal.bulk_create` | `after`: PT, periode, templat, jumlah per outcome, id yang dibuat |
| Ubah draf | `appraisal.appraisal.update` | `before`/`after` field yang berubah |
| Kirim | `appraisal.appraisal.send` | `after`: `status`, penilai, superior |
| Ajukan | `appraisal.appraisal.submit` | `after`: `scores` (kode → nilai), total, maks, persen, predikat, `revision`, `notesChanged`/`developmentAreasChanged` |
| Setujui | `appraisal.appraisal.approve` | `after`: `status`, `revision`, hasil |
| Tolak | `appraisal.appraisal.reject` | `after`: `status`, `revision`; isi catatan **tidak** (ada di `appraisal_events`) |
| Buka ulang | `appraisal.appraisal.reopen` | `before`: revisi & hasil lama; `after`: revisi baru; **`reason`** = alasan |
| Ganti orang | `appraisal.appraisal.reassign` | `before`/`after`: id penilai/superior; `reason` |
| Hapus | `appraisal.appraisal.delete` | `before`: ringkasan; `reason` bila ada |
| Ekspor | `appraisal.recap.export` | `after`: PT, periode, jumlah baris |

Ringkasan `bulk_create` ditulis setelah semua draf commit dan tidak punya mekanisme pemulihan sendiri: bila hilang, tiap draf tetap punya event `CREATE` dan audit `appraisal.appraisal.create` dari transaksi yang sama.

Teks bebas `notes`/`developmentAreas` tidak ditulis isinya ke audit (hanya `…Changed: true`). Tidak ada nilai PK di log aplikasi atau pesan error.

---

## 15. Saklar fitur & urutan rilis

- `FEATURES.appraisalPrototype` diganti **`FEATURES.appraisal`** di `apps/web/src/app/feature-flags.ts` (PK-D12). Saat `false`: menu & rute PK (HR dan portal) tidak ada.
- **Jalur rilis (`HRIS-rilis`): `appraisal = false`** sampai Oatse merilis.
- **Develop (usulan):** `true` setelah T3 digabung (konvensi D-043 di komentar file itu: "develop selalu `true`"); sebelum T3 selesai tetap tanpa menu.
- **Tidak masuk `APP_OPERATION_IDS`** (`apps/api/src/core/openapi.ts`, PK-D12); test kontrak memastikan tidak ada `operationId` app untuk path `/appraisal*`.
- API tidak dipengaruhi saklar (policy menjaga). **Urutan staging setelah 18 Des tetap: `db:deploy` migrasi → deploy API → saklar web `appraisal = true`.** Saklar sebelum migrasi = 503 `SCHEMA_OUTDATED` (`core/schema-drift.ts`).

---

## 16. Temuan kode yang dipakai ulang & alasan tidak memakai modul approval

**Dipakai ulang (dicek di kode):**
- **Notifikasi:** `notification/index.ts:notify(input: NotifyInput)` — `recipients: {accountId,email}[]`, `type` string bebas (`VarChar(50)`, tanpa enum/migrasi), `title`, `body?`, `link?`, `target?`, `dedupeKey?`, `email: boolean`; tidak pernah melempar; email lewat `email_outbox`; push FCM otomatis bila dikonfigurasi.
- **Audit:** `core/audit.ts:writeAudit(entry: AuditEntry, client = getPrisma())`, redaksi nama field sebagai jaring pengaman.
- **Snapshot & status:** `WarningLetter` (`companyId` snapshot "PT karyawan saat draft dibuat", `managerEmployeeId` snapshot atasan, status `DRAFT → ISSUED`, `repo.updateIfStatus`), `loadVisible` (404) / `loadWritable` (403).
- **Konvensi error:** status salah → `BusinessRuleError` 422 (`discipline.service.ts` issue/revoke/delete draft, `leave-exit.service.ts`); balapan update bersyarat → `ConflictError` 409 (`leave-report.service.ts`).
- **PDF:** `warning-letter-pdf.ts` (`pdf-lib`, tidak disimpan, JSON base64).
- **Excel:** `@hris/shared` `buildWorkbook` (`fflate`), dipakai `employee-export.service.ts`, `report.service.ts`.

**Modul approval (`apps/api/src/modules/approval/`) tidak dipakai.** Klaim Oatse dicek:
1. *"TIERED selalu menambah langkah HR paralel"* — **benar.** `approval.service.ts` (createRequest, mode `TIERED`) membuat langkah `MANAGER` per tingkat **lalu selalu `{ kind: "HR" }`**; tanpa tingkat tersisa → satu langkah HR saja. Mode `PARALLEL` juga menambah HR. Hanya `SINGLE` tanpa HR, tetapi `SINGLE` memakai `managerEmployeeId` atasan yang **dipindah otomatis** saat atasan karyawan berubah (`reassignPendingManagerSteps`, "Audit PM T4"), bertentangan dengan snapshot Penilai/Superior (review poin 4), dan `listActionable` memberi SA/HR jalur *override* keputusan.
2. *"Subjek baru bisa muncul di antrean app HP"* — **sebagian.** Hitungan antrean app `GET /time/queue` (`attendance/time-notify.service.ts:queueFor`) memakai daftar subjek tetap (`QUEUE_SUBJECTS`), jadi subjek baru tidak otomatis terhitung; app punya fallback `$unknown` untuk `ApprovalSubjectType` (`Arthasia-Mobile/lib/api/generated/models/approval_subject_type.dart`). Tetapi `GET /approvals/{id}`, `POST /approvals/{id}/decision` dan `POST /approvals/decisions` **ada di `APP_OPERATION_IDS`**, sehingga keputusan PK bisa diambil dari app lewat jalur generik, dan subjek baru butuh nilai enum `ApprovalSubjectType` = migrasi di skema `approval` milik modul lain.
3. Tambahan: approval = **satu keputusan** atas pengajuan karyawan; PK butuh tahap "isi" oleh Penilai, tolak = kembali ke pengisi (bukan final `REJECTED`), dan buka ulang dengan revisi. Modelnya berbeda, jadi state machine sendiri lebih kecil dan lebih jelas.

---

## 17. Keputusan terbuka (PK-OD)

### 17.1 Ditutup (revisi 2 dan review Oatse atas revisi 2)

| ID | Pertanyaan | Jawaban |
|---|---|---|
| PK-OD1 | Ratifikasi PK-D1 (buka PLAN §1.3) | **Terjawab → PK-D8** (ratifikasi pemilik projek lewat Oatse, 2026-12-10) |
| PK-OD2 | Akses MANAGER untuk tim | **Terjawab → PK-D9** + review (4): hanya sebagai Penilai/Superior snapshot; MANAGER lain tidak melihat |
| PK-OD3 | Karyawan melihat hasil sendiri | **Terjawab → PK-D10**: setelah DISETUJUI, lengkap, tanpa tanda terima |
| PK-OD8 | Draf & alur persetujuan | **Terjawab → PK-D9, PK-D11**: sekarang, state machine §2 |
| PK-OD9 | Cetak PDF | **Terjawab → review (7)**: sekarang, hanya DISETUJUI (§10) |
| PK-OD20 | Tolak wajib catatan? | **Terjawab → PK-D13** (Oatse, 2026-12-10): a) wajib; CHECK `appraisal_events_note_check` (dipasang di T1) + 400 di API |
| PK-OD23 | Kanal notifikasi | **Terjawab → PK-D14** (Oatse, 2026-12-10): notifikasi PK dikirim dengan `push: false` (opsi baru di `NotifyInput`, T2b), tidak pernah sampai ke app HP; tanpa dampak skema |
| PK-OD26 | Karyawan selama dibuka ulang | **Terjawab → PK-D15** (Oatse, 2026-12-10): a) tidak melihat sampai disetujui lagi, tanpa notifikasi; tanpa dampak skema |
| PK-OD25 | Penilai = Superior boleh? | **Terjawab → PK-D22, PK-D23** (Oatse, 2026-12-29): wajib beda (422 + CHECK) |
| PK-OD10 | HR mana yang mengelola draf, ganti orang, buka ulang | **Terjawab → PK-D21** (Mat, 2026-12-28): SA & HR_ADMIN dalam cakupan PT |
| PK-OD13 | Siapa yang menjalankan draf massal | **Terjawab → PK-D21** (Mat, 2026-12-28): SA + HR_ADMIN dalam cakupan PT |
| PK-OD14 | HR membuat langsung "Menunggu Penilai"? | **Terjawab → PK-D18** (Mat, 2026-12-28): DRAF + opsi `sendNow` |
| PK-OD15 | `DELETE` di status apa | **Terjawab → PK-D19** (Mat, 2026-12-28): Draf; Menunggu Penilai dengan alasan |
| PK-OD17 | Letak UI | **Terjawab → PK-D16** (Mat, 2026-12-28): Penilai/Superior di portal (kartu "Perlu tindakan"), hasil di Profil › "Penilaian Kinerja Saya", HR di Personal Management |
| PK-OD18 | Superior melihat skor saat Menunggu Penilai? | **Terjawab → PK-D17** (Mat, 2026-12-28): hanya setelah diajukan |
| PK-OD19 | Akses HR_PERSONNEL | **Terjawab → PK-D21** (Mat, 2026-12-28): tidak ada |
| PK-OD21 | Ganti orang di status apa | **Terjawab → PK-D20** (Mat, 2026-12-28): penilai: Menunggu Penilai; superior: Menunggu Penilai/Superior |

### 17.2 Masih terbuka (diperbarui)

| ID | Pertanyaan | Opsi | Rekomendasi |
|---|---|---|---|
| PK-OD4 | Data prototipe localStorage | a) tidak dimigrasi · b) impor satu kali | **a** |
| PK-OD5 | `companyId` snapshot vs PT karyawan sekarang | a) snapshot (pola SP) · b) selalu PT sekarang | **a** |
| PK-OD6 | Model periode | a) semester saja · b) rentang bebas | **a** |
| PK-OD7 | Penilai/superior aktif? (wajib-saat-kirim/ajukan sudah diputus review (6)) | a) boleh nonaktif · b) aktif + akun aktif saat kirim/ajukan/reassign (422) | **b** (§2.4) |
| PK-OD11 | Aturan 422 tambahan | karyawan nonaktif (buat) · menilai diri sendiri · periode belum dimulai (**saat submit**, bukan saat draf) | ketiganya **ya** sesuai §2.2 |
| PK-OD12 | HR_ADMIN tanpa grant vs grant baru `employee.appraisal.write` | a) tanpa grant · b) grant baru (enum `Permission` = migrasi) | **a**; b bisa menyusul |

### 17.3 Baru

| ID | Pertanyaan | Opsi | Rekomendasi |
|---|---|---|---|
| PK-OD16 | Bentuk API antrean | a) `GET /appraisals?scope=…&status=…` + `GET /appraisals/my-tasks` (hitungan) · b) endpoint antrean terpisah `/appraisals/queue/appraise` & `/approve` | **a** (satu kontrak daftar, filter sama) |
| PK-OD22 | Tandai penilai/superior nonaktif | a) filter `needsReassignment` + lencana, dihitung saat query · b) a + notifikasi HR saat karyawan dinonaktifkan · c) tidak ada | **a** sekarang, b lanjutan |
| PK-OD24 | Rekap untuk MANAGER/Superior | a) SA/HR saja · b) Superior melihat rekap yang ia setujui | **a** |
| PK-OD27 | Ekspor Excel memuat Catatan & Area Pengembangan? | a) tidak · b) ya | **a** (teks bebas bisa sensitif; dibaca di detail/PDF) |

---

## 18. Rencana test

Data uji bertanda `__test`, tanpa nama asli (D-042); test membersihkan datanya sendiri. API test hanya lewat `bun run test:api` (NODE_ENV test, tanpa SMTP sungguhan).

| Jenis | Lokasi | Isi |
|---|---|---|
| Policy (TDD, dulu) | `apps/api/src/modules/appraisal/__tests__/appraisal.policy.test.ts` | matriks §6.2 **per status** sebagai tabel; `appraisalActions` (`can`) untuk tiap (aktor × status) |
| Transisi (TDD) | `…/__tests__/appraisal-flow.service.test.ts` | semua transisi sah §2.2 (status, revisi, hasil diisi/dikosongkan, event + audit dalam tx); **semua transisi tidak sah** → 422 (tabel lengkap status × aksi); balapan update bersyarat → 409; **balapan N1** (dua transaksi paralel, integration di Postgres lokal): PATCH skor vs `submit`, PATCH vs `reassign` penilai, PATCH vs `DELETE` → yang kalah 409 dan tidak ada baris skor yang berubah setelah status/penilai berganti; `submit` tidak pernah menghitung skor separuh PATCH; `expectedUpdatedAt` basi → 409; aturan PATCH per status §2.3 (field terlarang → 422); submit: kriteria kurang, periode belum dimulai, penilai kosong → 422; reject tanpa catatan → 400 |
| Event | idem + integration | baris `appraisal_events` per aksi (aksi, from/to, revisi, aktor, catatan); CHECK catatan wajib (insert langsung tanpa catatan → `23514`); `GET /events` per aktor (karyawan 404, `details.result` hanya HR) |
| Notifikasi | `…/__tests__/appraisal-notify.test.ts` | `notify` di-stub: penerima & `type` per transisi §9, `email` sesuai kanal, **body tidak memuat** skor/predikat/persen/nama/catatan (assert regex), gagal notify tidak menggagalkan aksi |
| PDF | `…/__tests__/appraisal-pdf.test.ts` + integration | `buildAppraisalPdf` menghasilkan PDF sah (header `%PDF`), teks kunci ada; endpoint: `APPROVED` 200, status lain 422, di luar cakupan 404, karyawan pemilik 200 |
| Rekap & ekspor | integration | hitungan per status/predikat, rata-rata, `notCreated`, cakupan HO; ekspor xlsx terbaca (`unzipSync`), tanpa kolom Catatan; audit `appraisal.recap.export` |
| Draf massal | integration | idempoten (jalankan 2× → kedua kali semua `EXISTS`), `INACTIVE`/`NOT_IN_COMPANY`/`SELF`, warnings penilai kosong, `sendNow` + prasyarat, balapan P2002 → `EXISTS` |
| Shared | `packages/shared/tests/appraisal.test.ts` | batas predikat, rumus persen, kelengkapan, `periodStartDate`, skema input (strict, skor 0/5/2.5, field hasil dari klien), tabel transisi |
| CHECK vs rumus | `apps/api/tests/integration/appraisal/appraisal-checks.test.ts` | T1: semua CHECK §3.5 + index unik parsial dengan contoh (skor 0/5, hasil per status, persen benar/±0,01 beberapa kombinasi, orang, tanggal, revisi, catatan event). T2a menambah **semua kombinasi** §12 untuk setiap templat dari `@hris/shared` |
| Integration endpoint | `apps/api/tests/integration/appraisal/appraisals.test.ts` | per endpoint: 200/201, 400, 401, 403, 404, 409, 422; daftar `scope` & antrean, paginasi ≤ 100, `my-tasks` |
| Migrasi | lokal | `bun run db:migrate` (`--create-only` + SQL §3.5), `bun run db:check` tanpa diff, `prisma migrate status` up to date |
| Kontrak | `core/__tests__/openapi.test.ts` | skema bernama muncul; `assertExact` lolos; **tidak ada** path `/appraisal*` di `APP_OPERATION_IDS` |
| Web | `apps/web/tests/appraisal-*.test.tsx` | halaman HR (daftar, draf, draf massal, kirim, reassign, buka ulang), antrean Penilai/Superior, hasil karyawan; tombol mengikuti `can`; 409/422 tampil sebagai pesan; saklar `appraisal` mati = rute tidak ada |

Gate: typecheck, `biome ci`, boundaries, shared/api/web test.

---

## 19. Urutan kerja setelah disetujui

1. **T1 — db-worker:** `appraisal.prisma` (4 enum, 3 tabel), `_base.prisma` schemas, relasi balik §3.6, satu migrasi `<ts>_pk_appraisals` + SQL §3.5 di DB **lokal**; `db:check`; `docs/codemap/` database.
2. **T2a — backend-worker (inti):** `packages/shared/src/appraisal/` (pindahan + `status.ts` + skema); modul `appraisal`: policy (TDD dulu), repository, CRUD + state machine (§2), draf massal, events, audit, daftar + antrean + `my-tasks`; `app.ts`; test policy/flow/integration/CHECK.
3. **T2b — backend-worker (pelengkap):** notifikasi §9, PDF §10, rekap + ekspor §11; test masing-masing.
4. **T3 — ui-worker:**
   - **T3a HR:** Personal Management › Pengelolaan Karyawan › Penilaian Kinerja: daftar + filter status/periode/"perlu ganti penilai", draf satu & massal per PT per periode, kirim, reassign, buka ulang, hapus, riwayat, rekap + unduh Excel, PDF.
   - **T3b Penilai/Superior:** antrean "Perlu saya nilai" / "Perlu saya setujui" + form isi/setujui/tolak; letaknya per [PK-OD17](#17-keputusan-terbuka-pk-od) (usulan: portal, kartu "Perlu Tindakan").
   - **T3c Karyawan:** "Penilaian Kinerja Saya" di portal (hasil `APPROVED` + PDF).
   - Saklar `appraisalPrototype` → `appraisal`; hapus `storage.ts`; test web; README + log PK.
5. **Staging lewat Oatse, setelah 18 Des:** merge ke develop → antrean `docs/RELEASE.md` §2 → rilis: `bun run db:deploy` (1 migrasi aditif) → deploy API → cek `GET /appraisal-templates` di staging → saklar web `appraisal = true` di jalur rilis → rilis web. Tanpa env baru, tanpa cron, tanpa grant pasca-rilis.

### 19.1 Backlog T2a (review Oatse atas revisi 2)

Bukan perubahan rancangan; dikerjakan di T2a.
- **N1** kunci baris saat simpan Penilai: sudah masuk [§2.2](#n1), §2.3 dan §18.
- **N2** `needsReassignment` dihitung di SQL (bukan saring di memori setelah halaman diambil), supaya `meta.total` paginasi benar.
- **N3** HR yang melakukan reassign tidak bisa menunjuk dirinya sendiri sebagai Superior (422), atau minimal tercatat jelas di audit.
- **N4** karyawan yang dinilai menjadi nonaktif di tengah alur: penilaian tetap berjalan, dengan lencana di daftar HR.
- **N5** draf massal ≤ 200 karyawan per permintaan, atau diproses bertahap (batas waktu serverless); batas di §5.5 sudah 200.
