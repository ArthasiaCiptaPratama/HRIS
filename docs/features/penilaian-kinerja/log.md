# Log — Penilaian Kinerja (prototipe)

Entri terbaru di **atas**. Format satu entri (salin):

```
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-12-14 — T2a: review Oatse (1) reassign tidak macet + (2) test integration HTTP & balapan (Mat)
- **Sumber:** review Oatse atas T2a (`9f8135f2` + `76196d11`): tanpa blocker; dua hal wajib sebelum merge ke develop, (3)–(7) boleh menyusul di T2b.
- **Dikerjakan:** merge develop `ffbaaea4` (docs sinkron staging gel. 52–54; konflik 4 file diambil versi develop, termasuk `overview.internship` EMP-D12). (1) `reassign` di `appraisal.service.ts` hanya memanggil `requireReadyPeople` untuk peran yang diganti; peran lain tetap tampil sebagai `needsReassignment` dan SUBMIT tetap menolak (422) selama belum siap. (2) Test baru `apps/api/tests/integration/appraisal/appraisals.test.ts` (6 test lewat `createApp` + `testVerifier`): karyawan tidak melihat draf maupun penilaian yang dibuka ulang di daftar & detail; MANAGER bukan penilai, HR PT lain, HR_PERSONNEL → 404 (HR_PERSONNEL `scope=hr` 403); cakupan `scope=appraiser|superior` + `my-tasks`; dua skenario reassign (kasus Oatse di AWAITING_SUPERIOR, dan AWAITING_APPRAISER ganti penilai dulu lalu superior); balapan sungguhan PATCH skor vs submit (transaksi lain memegang `FOR UPDATE`, submit lalu PATCH antre, lalu dilepas → submit 200, PATCH 409, skor tetap). Backlog T2b (3)–(7) dicatat di README.
- **Keputusan:** OD-1 dijawab Mat (2026-12-14): saat reassign, hanya orang yang diganti yang wajib aktif + berakun.
- **Verifikasi (DB Docker lokal, `.env` 127.0.0.1):** `appraisals.test.ts` 6/6 lulus 3× berturut-turut · kedua test reassign **gagal** dengan kode lama (stash) dan lulus dengan perbaikan · test appraisal unit + integration + openapi 182/182 · typecheck api ✔ · biome ✔ · boundaries ✔ (740 modul). Suite API/web penuh belum dijalankan.
- **Masalah / catatan:** skor maksimal per kriteria = 4 (bukan 5). Pool Prisma 5 koneksi cukup untuk test balapan (pemegang kunci + 2 transaksi + polling `pg_stat_activity`).
- **Berikutnya:** Oatse merge ke develop; T2b (notifikasi, PDF, rekap) + backlog (3)–(7).

### 2026-12-11 — T2a: API inti + tindak lanjut review Oatse atas T1 (Mat)
- **Dikerjakan:** commit 9f8135f2 (modul `apps/api/src/modules/appraisal`: policy, CRUD draf, draf massal, state machine, riwayat, audit; skor/templat/kontrak pindah ke `@hris/shared`). Merge develop `cd821627` (ONB W3; migrasi `20261210065611_employee_onboarding_work_check` diterapkan di DB lokal). Review Oatse T1: (1) `assertAssignable` di `appraisal.service.ts` menolak calon (lewat `getCandidateEmployeeIds` baru di `employee/directory.service.ts`) & nonaktif → 422 di buat/draf massal/PATCH/ganti orang; id tak dikenal tetap 404; untuk karyawan yang dinilai, cek nonaktif tetap sesudah cek akses PT. Tiga skrip seed menghapus appraisal (employee/appraiser/superior) sebelum karyawan. (2) sapuan rating vs pita per templat di test alur. (3) sudah ada di T2a. Test alur PK: kolom `reason` audit tidak lagi dianggap bocor; test CHECK diberi batas 30 detik.
- **Keputusan:** tidak ada keputusan baru. Calon tidak pernah tercatat di appraisal, jadi `onboarding.repository.deleteEmployee` (purge calon batal) tidak perlu diubah.
- **Verifikasi (DB Docker lokal lewat override inline profil `LOCAL_*`; `.env` aktif = staging, tidak diubah):** migrasi W3 diterapkan (`prisma migrate deploy`, guard lokal ✔) · `bun run typecheck` ✔ shared/api/web · biome ✔ · boundaries ✔ (738 modul; sebelumnya gagal karena `appraisal.repository.ts` mengimpor tipe dari policy, kini tipe cakupan ditulis ulang di repository) · test unit PK + openapi + `onboarding.test.ts` 195/195 ✔ · integrasi appraisal (`appraisal-checks`, `appraisal-people` baru) 12/12 ✔ · test web cuti 19/19 ✔. Suite API & web lengkap belum dijalankan (Mac sangat lambat, load ~50; sempat ada timeout yang lulus saat diulang).
- **Masalah / catatan:** N1–N5 belum diverifikasi satu per satu terhadap kode, jadi T2a tetap `[~]`. Postgres Homebrew di Mac Mat ikut listen `localhost:5432` (::1), jadi test lokal memakai 127.0.0.1.
- **Berikutnya:** cek N1–N5, lalu T2b.

### 2026-12-10 — T1: skema `appraisal` + migrasi lokal, review Oatse revisi 2 (Mat)
- **Dikerjakan:** checklist README "T1". `apps/api/prisma/schema/appraisal.prisma` (4 enum, `Appraisal`, `AppraisalScore`, `AppraisalEvent` sesuai rancangan §3), `"appraisal"` di `_base.prisma`, relasi balik di `Employee` (3) dan `Company` (1). Migrasi aditif `20261210092249_pk_appraisals` (`--create-only` + SQL mentah §3.5: 12 CHECK + index unik parsial satu penilaian aktif per karyawan per periode). Test `apps/api/tests/integration/appraisal/appraisal-checks.test.ts` (7 test, data `__test-<RUN>`, bersih sendiri). Rancangan: N1 kunci baris simpan Penilai (§2.2, §2.3, §18), PK-OD20/23/26 ditutup (§17.1), backlog T2a N2–N5 (§19.1). README: keputusan, checklist, OD.
- **Keputusan:** PK-D13 (tolak wajib catatan, PK-OD20), PK-D14 (notifikasi PK `push: false`, PK-OD23), PK-D15 (karyawan tidak melihat selama dibuka ulang, PK-OD26); oleh Oatse, 2026-12-10. Bergantung OD, pakai rekomendasi: PK-OD25 (a) CHECK `appraisals_appraiser_superior_check`; PK-OD5 (a) `company_id` snapshot; PK-OD6 (a) enum semester; PK-OD15 (b) lewat CHECK catatan event (DELETE dari selain DRAFT wajib catatan).
- **Verifikasi (DB lokal localhost:5432, override inline + `db:which` sebelum tiap perintah DB):** `db:migrate --create-only --name pk_appraisals` ✔ · `db:migrate` ✔ diterapkan · `db:generate` ✔ · `db:migrate` ulang "Already in sync" ✔ · `db:check` "No difference detected" ✔ · `bun run typecheck` ✔ shared/api/web · `bunx biome ci apps docs` ✔ (888 file) · `check:boundaries` ✔ (726 modul) · test CHECK baru 7/7 lulus (60 expect) · `bun run test:api` penuh: 2009 lulus, 7 gagal dari 2016 (157 file); ketujuhnya timeout 5000 ms di test time-management/leave/import-attachment, dan 5 file itu lulus semua saat dijalankan ulang terpisah (59/59), jadi bukan dari perubahan ini.
- **Masalah / catatan:** `leave.prisma` di HEAD tidak lolos `prisma format` (perataan spasi); dibiarkan, bukan milik tugas ini. `docs/codemap/` (database.md, `hris.dbml`, modul appraisal) belum diperbarui, diserahkan ke yang menggabungkan ke develop. Migrasi ke staging hanya setelah 18 Des lewat Oatse.
- **Berikutnya:** T2a (shared + API inti, termasuk N1 dan sapuan semua kombinasi persen di `appraisal-checks.test.ts`).

### 2026-12-10 — Rancangan revisi 2: alur lengkap sesuai review Oatse (Mat)
- **Dikerjakan:** [rancangan-skema-api.md](rancangan-skema-api.md) direvisi penuh (status RANCANGAN REVISI 2) menjawab review Oatse (1)–(8) + poin kecil: state machine `DRAFT → AWAITING_APPRAISER → AWAITING_SUPERIOR → APPROVED` (tolak → Penilai, buka ulang → Penilai dengan revisi +1), tabel transisi & aturan PATCH/DELETE per status, kolom `status`/`revision`/`submitted_at`/`approved_at`, hasil nullable sampai diajukan (CHECK), tabel riwayat `appraisal_events`, index antrean, satu migrasi aditif; 16 endpoint (draf massal, kirim, ajukan, setujui, tolak, buka ulang, ganti orang, riwayat, PDF, rekap + Excel); matriks akses berbasis snapshot penilai/superior; notifikasi per langkah tanpa isi; alasan tidak memakai modul approval. Checklist & backlog README diperbarui. Ratifikasi cakupan dicatat di `docs/decisions.md` (satu entri) dan PLAN §1.3 atas permintaan Oatse.
- **Keputusan:** PK-D8 (ratifikasi cakupan), PK-D9 (alur Q1), PK-D10 (hasil karyawan Q2), PK-D11 (terkunci & buka ulang Q3), PK-D12 (web/PWA saja Q4). PK-D1, PK-D4, PK-D7 ditandai usang; PK-D6 dilengkapi. PK-OD1/2/3/8/9 terjawab; PK-OD13…PK-OD27 baru (belum diputuskan).
- **Verifikasi:** dokumentasi saja; rujukan kode dicek di `HRIS/Mat/Mac` (480c861f): `notification/index.ts:notify` (tipe string, tanpa migrasi), `core/audit.ts:writeAudit`, `warning-letter-pdf.ts` (pdf-lib, tidak disimpan), `@hris/shared` `buildWorkbook`, `approval.service.ts` (TIERED selalu + langkah HR: benar), `attendance/time-notify.service.ts:queueFor` (antrean app per subjek tetap), `core/openapi.ts:APP_OPERATION_IDS`. Tidak ada perintah DB.
- **Masalah / catatan:** `notify` mengirim push FCM otomatis bila dikonfigurasi, jadi notifikasi PK tetap tampil di app HP sebagai notifikasi biasa (PK-OD23). Migrasi PK baru boleh masuk staging setelah 18 Des.
- **Berikutnya:** review Oatse atas revisi 2 + jawaban PK-OD; setelah disetujui T1 → T2a → T2b → T3.

### 2026-12-10 — Rancangan skema/API untuk review Oatse (Mat)
- **Dikerjakan:** dokumen [rancangan-skema-api.md](rancangan-skema-api.md) (status RANCANGAN): skema `appraisal` (`appraisals`, `appraisal_scores`, enum `AppraisalSemester`/`AppraisalRating`, CHECK + index unik parsial), aturan snapshot, 6 endpoint `/appraisal-templates` & `/appraisals`, policy + matriks test, logika bersama ke `@hris/shared`, audit, saklar `appraisal`, rencana test, urutan T1–T3. Atas permintaan Oatse: "kirim rencana skema/API dulu, review dari kami, baru koding". Tanpa kode, skema, atau migrasi.
- **Keputusan:** belum ada; diusulkan PK-OD1…PK-OD12 (PK-OD1 = ratifikasi PK-D1) dan calon PK-D8 (hasil total/persen/predikat disimpan, dihitung server).
- **Verifikasi:** dokumentasi saja; nama file/simbol dirujuk dari kode `HRIS/Mat/Mac` (7d37a719). Tidak ada perintah DB.
- **Masalah / catatan:** migrasi PK baru boleh masuk staging setelah 18 Des.
- **Berikutnya:** review Oatse + jawaban PK-OD; setelah disetujui T1 (skema & migrasi lokal) → T2 (shared + API) → T3 (web).

### 2026-12-10 — Prototipe Penilaian Kinerja web (Mat)
- **Dikerjakan:** semua item checklist "Prototipe web": `apps/web/src/features/appraisal/` (templat, scoring, storage, halaman, form), menu Personal Management › Pengelolaan Karyawan › Penilaian Kinerja, rute `/personal/penilaian-kinerja`, saklar `FEATURES.appraisalPrototype`. Tanpa perubahan `apps/api`, `packages/shared`, skema, atau migrasi.
- **Keputusan:** PK-D1 … PK-D7 (lihat README). PK-D1 menunggu ratifikasi pemilik projek lewat Oatse.
- **Verifikasi:** typecheck ✔ shared/api/web · `bunx biome ci apps/web` ✔ (431 file; `biome ci .` gagal karena perubahan `.mcp.json` yang belum di-commit + warning lama di `roster-edit.service.ts`, bukan dari tugas ini) · boundaries ✔ (722 modul) · test web 99 file, 877 lulus, 1 dilewati (termasuk 52 test appraisal) · browser: belum diverifikasi (tidak ada akun login lokal dan API tidak berjalan).
- **Masalah / catatan:** data hanya di localStorage peramban pembuatnya; tidak tampil di staging.
- **Berikutnya:** ratifikasi PK-D1, lalu backlog (DB/API, akses MANAGER/karyawan, draf & persetujuan, cetak PDF, CRUD templat).
