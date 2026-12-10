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
