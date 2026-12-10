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
