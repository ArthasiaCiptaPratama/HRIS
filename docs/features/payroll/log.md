# Log — Payroll

Entri terbaru di **atas**. Format satu entri (salin):

```
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-11-30 — Demo HTML statis + dokumentasi cepat (Mat)
- **Dikerjakan:** T2: skill `hris-qa-docs` bertambah "Dokumentasi cepat" (jenis `quick/`, status DEMO/BELUM DIUJI) + padanan path bukti Mac. T3: paket HTML `rancangan/` (index, panduan-ui, demo-payroll, demo-akses, demo-cuti, demo-app, style.css), fokus cuti, slip tidak diperluas. T4: [dokumentasi cepat](../../qa/quick/2026-11-30-payroll-cuti-demo.md), baris "Cepat" di `docs/qa/README.md`, sub-item P0 HTML ditandai selesai.
- **Keputusan:** tidak ada yang baru.
- **Verifikasi:** `ls rancangan/` (7 berkas), tautan relatif dicek, commit acuan f997d0f (berkas belum di-commit); bukti visual di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-11-30-payroll-rancangan/`.
- **Masalah / catatan:** catatan codemap: folder baru `docs/qa/quick/` dan `docs/features/payroll/rancangan/` dicatat di `docs/CODEMAP.md` §1 saat merge ke develop (PROMPT §8). Demo bukan hasil uji.
- **Berikutnya:** izin Oatse/pemilik projek untuk P1; OD-1 dan OD-3.

### 2026-11-30 — P0 rancangan payroll (Mat)
- **Dikerjakan:** README diperbarui (header, paket P0–P7 menggantikan checklist Fase 8, PAY-D1–D8, PAY-OD1–OD2); [design.md](design.md) baru (alur, batas modul, sketsa data, akses, aturan hitung, peta layar, kerangka golden cases, urutan paket). Rancangan HTML `rancangan/` menyusul.
- **Keputusan:** PAY-D1–PAY-D8 baru (menunggu ratifikasi pemilik projek saat merge ke develop); OD-2 terjawab PAY-D1 (hanya ditandai di README ini); PAY-OD1, PAY-OD2 baru.
- **Verifikasi:** fungsi publik attendance/employee dicek ada di `index.ts`; fungsi hak keluar leave, jam lembur per periode, dan hari cuti tanpa upah ditandai usulan.
- **Masalah / catatan:** catatan codemap: belum ada kode, `docs/codemap/payroll.md` tidak diubah. `PROGRESS`, `PLAN`, `decisions.md` tidak disentuh (diperbarui saat merge ke develop).
- **Berikutnya:** T3 membuat visual/demo dari design.md; tunggu izin Oatse/pemilik projek untuk P1; minta OD-1, OD-3, daftar tunjangan tetap, pembagi harian ke HR/finance.

Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

