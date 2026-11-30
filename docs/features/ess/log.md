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
