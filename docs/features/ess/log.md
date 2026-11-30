# Log — ESS Portal Karyawan

Entri terbaru di **atas**. Format satu entri (salin):

```
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** ESS-Dn / PAY-Dn baru, ESS-ODn / PAY-ODn terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-11-30 — ESS-OD1, PAY-OD1, PAY-OD4 dijawab pengguna (Oatse)
- **Keputusan:** KUTIPAN PENGGUNA 15:5x WIB lewat supervisor-17: ESS-OD1 "Ya, sesuai tafsiran (Recommended)" → ESS-D11;
  PAY-OD1 "Tahan unduhan PDF (Recommended)" → PAY-D11; PAY-OD4 "Ikut periode + HR unduhkan (Recommended)" → PAY-D12.
  Tersisa ESS-OD4/PAY-OD3 (retensi, OD-11). Rencana E0 menunggu pilihan nav A/B.
- **Verifikasi:** cek tautan relatif + anchor.

### 2026-11-30 — OD teknis terjawab (Oatse)
- **Dikerjakan:** keputusan dicatat di README ESS & payroll, PLAN §8, PROGRESS; rujukan OD di design/codemap/research
  diganti ID keputusan; PROGRESS Fokus & baris iam: gel. 43 ✔ staging (bukan lagi "sedang dirilis").
- **Keputusan:** persetujuan supervisor-17 atas nama pengguna ±15:4x WIB — ESS-OD2 → ESS-D8 (empat saklar),
  ESS-OD3 → ESS-D9 (`ess-attachments`), ESS-OD5 → ESS-D10 (`PARALLEL`), PAY-OD2 → PAY-D9 (PDF saat unduh),
  PAY-OD5 → PAY-D10 (baris diri sendiri ditolak). Tetap terbuka: ESS-OD1, PAY-OD1, PAY-OD4 (ke pengguna); ESS-OD4,
  PAY-OD3 (retensi, bersama OD-11). Docs pertama: `5b2518a` (CI 46376970034 ✔).
- **Verifikasi:** cek tautan relatif + anchor (lihat laporan).
- **Berikutnya:** rencana E0 + mockup nav (KUTIPAN PENGGUNA 15:2x "lanjut E0 setelah docs selesai").

### 2026-11-30 — Rencana ESS + Slip Gaji (dokumen saja) (Oatse)
- **Dikerjakan:** sesi HRIS dari handoff `.handoff/2026-11-30-1500-supervisor-ke-HRIS-rencana-ess-slip-gaji.md`
  (rencana docs disetujui supervisor-17 atas nama pengguna ±15:10 WIB). Orientasi (PROGRESS, PLAN §1/§4/§5.5/§7/§8,
  decisions, kartu `tm-cuti`, codemap approval/payroll, router `/absen`, `/ess`, saklar), baca template slip (isi sel +
  rumus), ringkas 4 riset agy, cek primer PP 36/2021 Pasal 53 + 79. Folder fitur baru `docs/features/ess/` (README,
  design, research, log); payroll README diperbarui (jalur impor); PLAN, PROMPT §3 #6, decisions (tanda D-011/D-012),
  PROGRESS, CODEMAP + `codemap/ess.md` (rencana) + `codemap/payroll.md` + `codemap/database.md`, `docs/README.md`.
- **Keputusan:** ESS-D1–D7 dan PAY-D1–D8 dari grill Q1–Q15 (pengguna, 30 Nov ±14:20–14:55 WIB lewat supervisor-17);
  PAY-D2 ditulis sebagai keputusan pengguna yang mengubah PROMPT §3 #6/D-011 (catatan supervisor 15:10). Terbuka:
  ESS-OD1–OD5, PAY-OD1–OD5.
- **Verifikasi:** dokumen saja — grep konsistensi ID + cek tautan relatif md (hasil di laporan sesi).
- **Masalah / catatan:** `pdf-lib` yang terpasang tidak bisa memberi sandi PDF → pustaka baru di E1. ERD dbml tidak
  diubah (hanya mencerminkan skema yang sudah dimigrasi).
- **Berikutnya:** jawaban OD (supervisor/pengguna) → rencana implementasi E0 + mockup susunan portal.
