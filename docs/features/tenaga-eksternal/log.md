# Log — Tenaga Eksternal

Terbaru di atas. Format: Dikerjakan · Keputusan · Verifikasi · Masalah/catatan.

### 2026-12-23 — Tahap 2: skema dan aturan import (Oatse)

- **Dikerjakan:** migrasi `20261223070454_external_workers` (lokal); shared `import/external.ts`.
- **Verifikasi:** shared 674 ✔, constraint 4 ✔, typecheck, boundaries, `db:check` ✔. File asli (hitungan saja): 12 baris, 1 ditahan (NIK sel angka), 1 peringatan, 1 vendor, 12 kontak darurat.
- **Catatan:** Storage lokal mengarah ke Supabase staging, jadi KTP/foto asli tidak diproses; berkas diuji dengan data sintetis dan storage tiruan.

### 2026-12-23 — Rencana dan dokumen (Oatse)

- **Dikerjakan:** README, design, log; penanda di IAM-D6 dan ONB-D13; indeks PLAN §8, PROGRESS, peta dokumen.
- **Keputusan:** EXT-D1–D9 (pengguna lewat dialog supervisor; rencana disetujui supervisor atas nama pengguna).
- **Verifikasi:** hanya dokumen; belum ada kode.
- **Catatan:** urutan kunci NIK berbeda dari serah-terima (design §3). DB lokal berisi 10 karyawan berkategori eksternal, dibiarkan apa adanya.
