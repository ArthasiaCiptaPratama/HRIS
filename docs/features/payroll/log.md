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

### 2026-11-30 — Rekonsiliasi payroll setelah merge develop (Mat)
- **Dikerjakan:** README mengikuti develop (PIC Oatse, E1 slip impor, PAY-D1–D12, PAY-OD1–OD5); keputusan Mat lama diberi ID baru PAY-U1–U8 dan PAY-UOD1 sebagai usulan Fase 8 hitung (bagian "Usulan Fase 8 hitung" di README); design.md diberi catatan status dan ID diganti.
- **Keputusan:** pilihan pengguna P(a): develop sumber kebenaran payroll; usulan Mat yang bertentangan ditandai "digantikan", tidak dihapus.
- **Verifikasi:** grep penanda konflik (awal baris `<<<<<<<`, `=======`, `>>>>>>>`) di README.md dan log.md: tidak ada.
- **Masalah / catatan:** rujukan PAY-D Mat di `rancangan/*` dan dokumentasi cepat QA diperbaiki di tugas berikutnya.
- **Berikutnya:** kabari Oatse.

### 2026-11-30 — PAY-OD1/OD4 dijawab pengguna (Oatse)
- **Keputusan:** PAY-D11 (tanggal lahir kosong → unduhan PDF ditahan), PAY-D12 (aktif kapan pun dalam bulan, PT saat
  cut-off; nonaktif → SA/HR unduhkan PDF) — KUTIPAN PENGGUNA 15:5x WIB lewat supervisor-17. Sisa PAY-OD3 (retensi).
- **Verifikasi:** dokumen saja.

### 2026-11-30 — PAY-OD2/OD5 terjawab (Oatse)
- **Keputusan:** PAY-D9 (PDF dibuat saat unduh dari versi beku, tidak disimpan), PAY-D10 (HR ber-grant tidak
  mengimpor/merevisi baris slip dirinya; SA yang mengisi) — persetujuan supervisor-17 atas nama pengguna ±15:4x WIB.
  Sisa: PAY-OD1, PAY-OD4 (ke pengguna), PAY-OD3 (retensi, OD-11).
- **Verifikasi:** dokumen saja.

### 2026-11-30 — Jalur Slip Gaji impor direncanakan (Oatse)
- **Dikerjakan:** README diperbarui: jalur pertama = Slip Gaji impor per periode (E1 portal [ESS](../ess/README.md)),
  Fase 8 hitung = lanjutan; checklist E1 baru; item Fase 8 "Slip gaji (lihat & unduh)" dialihkan ke E1. Rancangan di
  [ESS design §4](../ess/design.md#4-slip-gaji-e1). Tanpa kode.
- **Keputusan:** PAY-D1–D8 (grill pengguna Q1–Q5, Q9, Q15, 2026-11-30 lewat supervisor-17). D-012 ditunda sadar;
  D-011/PROMPT §3 #6 diubah sebagian (PAY-D2); PLAN §5.5 lock → revisi berversi untuk jalur impor (PAY-D4).
  Terbuka: PAY-OD1–OD5.
- **Verifikasi:** dokumen saja (cek tautan & ID, lihat log ESS).
- **Berikutnya:** jawaban PAY-OD1–OD5 → rencana implementasi E1 setelah E0.

### 2026-11-30 — Demo HTML statis + dokumentasi cepat (Mat)
- **Dikerjakan:** T2: skill `hris-qa-docs` bertambah "Dokumentasi cepat" (jenis `quick/`, status DEMO/BELUM DIUJI) + padanan path bukti Mac. T3: paket HTML `rancangan/` (index, panduan-ui, demo-payroll, demo-akses, demo-cuti, demo-app, style.css), fokus cuti, slip tidak diperluas. T4: [dokumentasi cepat](../../qa/quick/2026-11-30-payroll-cuti-demo.md), baris "Cepat" di `docs/qa/README.md`, sub-item P0 HTML ditandai selesai.
- **Keputusan:** tidak ada yang baru.
- **Verifikasi:** `ls rancangan/` (7 berkas), tautan relatif dicek, commit acuan f997d0f (berkas belum di-commit); bukti visual di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-11-30-payroll-rancangan/`.
- **Masalah / catatan:** catatan codemap: folder baru `docs/qa/quick/` dan `docs/features/payroll/rancangan/` dicatat di `docs/CODEMAP.md` §1 saat merge ke develop (PROMPT §8). Demo bukan hasil uji.
- **Berikutnya:** izin Oatse/pemilik projek untuk P1; OD-1 dan OD-3.

### 2026-11-30 — P0 rancangan payroll (Mat)
- **Dikerjakan:** README diperbarui (header, paket P0–P7 menggantikan checklist Fase 8, PAY-D1–D8, PAY-OD1–OD2; ID kini PAY-U1–U8/PAY-UOD1, lihat entri rekonsiliasi); [design.md](design.md) baru (alur, batas modul, sketsa data, akses, aturan hitung, peta layar, kerangka golden cases, urutan paket). Rancangan HTML `rancangan/` menyusul.
- **Keputusan:** PAY-D1–PAY-D8 baru (ID kini PAY-U1–U8, lihat entri rekonsiliasi) (menunggu ratifikasi pemilik projek saat merge ke develop); OD-2 terjawab PAY-D1 (hanya ditandai di README ini); PAY-OD1, PAY-OD2 baru.
- **Verifikasi:** fungsi publik attendance/employee dicek ada di `index.ts`; fungsi hak keluar leave, jam lembur per periode, dan hari cuti tanpa upah ditandai usulan.
- **Masalah / catatan:** catatan codemap: belum ada kode, `docs/codemap/payroll.md` tidak diubah. `PROGRESS`, `PLAN`, `decisions.md` tidak disentuh (diperbarui saat merge ke develop).
- **Berikutnya:** T3 membuat visual/demo dari design.md; tunggu izin Oatse/pemilik projek untuk P1; minta OD-1, OD-3, daftar tunjangan tetap, pembagi harian ke HR/finance.

Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

