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

### 2026-12-10 — Prototipe Penilaian Kinerja web (Mat)
- **Dikerjakan:** semua item checklist "Prototipe web": `apps/web/src/features/appraisal/` (templat, scoring, storage, halaman, form), menu Personal Management › Pengelolaan Karyawan › Penilaian Kinerja, rute `/personal/penilaian-kinerja`, saklar `FEATURES.appraisalPrototype`. Tanpa perubahan `apps/api`, `packages/shared`, skema, atau migrasi.
- **Keputusan:** PK-D1 … PK-D7 (lihat README). PK-D1 menunggu ratifikasi pemilik projek lewat Oatse.
- **Verifikasi:** typecheck ✔ shared/api/web · `bunx biome ci apps/web` ✔ (431 file; `biome ci .` gagal karena perubahan `.mcp.json` yang belum di-commit + warning lama di `roster-edit.service.ts`, bukan dari tugas ini) · boundaries ✔ (722 modul) · test web 99 file, 877 lulus, 1 dilewati (termasuk 52 test appraisal) · browser: belum diverifikasi (tidak ada akun login lokal dan API tidak berjalan).
- **Masalah / catatan:** data hanya di localStorage peramban pembuatnya; tidak tampil di staging.
- **Berikutnya:** ratifikasi PK-D1, lalu backlog (DB/API, akses MANAGER/karyawan, draf & persetujuan, cetak PDF, CRUD templat).
