# Log — ESS Portal Karyawan

Entri terbaru di **atas**. Format satu entri (salin):

```

### 2026-12-04 — Kalender tidak ikut termuat di Beranda portal; flake web lanjutan (Oatse)
- **Dikerjakan:** lanjutan serah-terima yang sama (§Lanjutan, persetujuan supervisor-3a). Uji 8 berkas dengan CPU
  dibatasi (`taskset -c 0,1`, `--maxWorkers=4`) → 9/9 run gagal: discipline:207 & assets (EMPLOYEE dialihkan ke
  `/absen`, "Memuat halaman…" > 15 dtk), payroll/flow:227, dan `beforeAll` data-changes (d36a975) habis 10 dtk.
  Akar: `payroll/format.ts` (dipakai Beranda portal) mengambil `MONTHS` dari `components/ui/calendar.tsx` → seluruh
  react-day-picker + barrel `react-day-picker/locale` (±200 locale) ikut termuat (muat dingin ±4,8 dtk tanpa beban).
  Helper tanggal pindah ke `lib/calendar-dates.ts`; kalender memakai `react-day-picker/locale/id`; test data-changes &
  payroll/flow memuat chunk lazy lewat top-level await (fase impor, tanpa batas waktu) menggantikan `beforeAll`.
- **Keputusan:** tidak ada baru.
- **Verifikasi:** muat dingin Beranda portal ±4,8 → ±0,9 dtk, halaman Slip ±7,7 → ±2,3 dtk; 8 berkas CPU dibatasi
  sesudah fix 1/20 run gagal (assets "Master Data › Aset & APD" di run 1 — halaman lazy lain ditunggu 1 dtk, di luar cakupan; tiga target 0/20); beban standar `--maxWorkers=4` 0/20; `tsc` web + `biome ci` ✔.
- **Berikutnya:** RELEASE #132 ikut gelombang berikut.

### 2026-12-04 — Flake test /ess data-changes ditutup (Oatse)
- **Dikerjakan:** serah-terima supervisor-3a (`.handoff/2026-12-04-1000-…-flake-ess-data-changes.md`). Akar masalah:
  sejak 88142bb `DataChangeDialog` lazy, klik "Ajukan perubahan" pertama memuat chunk dialog (FormScreen, DatePicker,
  FilePicker) > 1 dtk saat mesin sibuk, sedangkan `findByRole("dialog")` menunggu 1 dtk (CI rilis 47059666938, baris
  179). `ess-page.tsx`: chunk dialog dimuat di latar begitu data `/ess` siap (`loadDataChangeDialog`); test
  `data-changes` memuat modul dialog di `beforeAll` (tanpa menaikkan timeout).
- **Keputusan:** tidak ada baru.
- **Verifikasi:** sebelum fix 5/10 run gagal (8 berkas web, `--maxWorkers=4`, semua di baris 179); sesudah fix
  `data-changes` saja 0/20 gagal, 8 berkas dengan beban `data-changes` 0/20 gagal (1 run gagal di berkas lain: `discipline.test.tsx:207`, `payroll/flow.test.tsx:227` — flake terpisah, di luar cakupan); `tsc` web + `biome ci` ✔.
- **Berikutnya:** HRIS-rilis menarik commit ini di gelombang berikut (RELEASE #130).

### 2026-12-02 — ESS-Rapi R-B bagian berkas ESS (Oatse)
- **Dikerjakan:** rencana R-B disetujui supervisor-23 atas nama pengguna (catatan: info pengingat tidak hilang;
  FormScreen desktop = dialog tengah). `components/form-screen.tsx`, `components/file-picker.tsx`; `DatePicker` + `years`
  (kepala kalender pilihan bulan/tahun) & `ariaLabel`; form Ubah data (`change-dialog.tsx`) memakai ketiganya. Beranda
  portal ditulis ulang di `portal-home.tsx` (ESS-D16) dari hook TM yang sudah ada, tanpa menyentuh berkas TM.
- **Keputusan:** tidak ada baru. Antrean keputusan atasan = satu baris "n keputusan menunggu Anda" (tampil bila > 0).
- **Verifikasi:** typecheck, `biome ci`, boundaries ✔; test `ess-home-status` (baru), `ess-portal`, `employee-absen-home`,
  `data-changes`, `date-picker`, `date-range-picker` ✔; screenshot `QA/2026-12-01-ess-rapi/rb-*` (data uji lokal).
- **Masalah / catatan:** `data-changes` test pertama memuat `/ess` dingin > 5 dtk saat beberapa berkas jalan bersamaan
  (kalender ikut termuat) → batas tunggu 15 dtk seperti test portal lain.
- **Berikutnya:** bagian TM R-B setelah Mat konfirmasi.

### 2026-12-02 — ESS-Rapi R-A (Oatse)
- **Dikerjakan:** checklist ESS-Rapi › R-A (lanjutan sesi `hris-b1` yang mati karena reboot; isi tree diperiksa lalu
  diselesaikan). Tambahan sesi ini: `maskAccountNumber` jadi "••••" + 4 terakhir (sebelumnya titik sepanjang nilai asli);
  `/ess` untuk akun portal langsung ke layar bagian (`PORTAL_OLD_TABS`, tanpa tab → Data saya); label "Akun Saya (versi
  web)" dipertahankan; test `assets`/`data-changes`/`discipline`/`ess-portal` disesuaikan dengan Profil berbentuk daftar.
- **Keputusan:** tidak ada baru (ESS-D16–D23 dari pengguna 2026-12-01).
- **Verifikasi:** typecheck ✔ · `bunx biome ci .` ✔ (1 peringatan lama) · boundaries ✔ · shared 514 ✔ · web 644 ✔
  (1 skip) · api 1692/1693 — 1 gagal `time-management/require-checkout.test.ts` TM-D26 (bergantung tanggal: hari ini
  2 Des bentrok dengan hari `${bulan}-02` buatan test; berkas tidak diubah tugas ini). Screenshot Zen headless (bingkai
  390 px / 1366 px, DB lokal): `QA/2026-12-01-ess-rapi/ra-*` (9 png).
- **Masalah / catatan:** lokasi "Kantor Pusat Jakarta" di DB lokal berzona Asia/Makassar → Profil menulis "WITA" (S-9,
  data, bukan kode).
- **Berikutnya:** pengguna melihat screenshot → commit `feat:` + push develop → R-B.
### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** ESS-Dn / PAY-Dn baru, ESS-ODn / PAY-ODn terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-11-30 — E1 disesuaikan dengan rancangan payroll Mat (Oatse)
- **Dikerjakan:** rencana E1 disetujui (supervisor atas nama pengguna) lalu ditahan karena bentrok dengan rancangan
  payroll Mat; arah pengguna "Dua jalur, satu skema" → design §7.1 diganti ke tabel rancangan Mat; rumus dikumpulkan
  di [payroll/rumus.md](../payroll/rumus.md). E0 `a47cce6` CI 46383258085 ✔.
- **Keputusan:** PAY-D21–D24 (lihat [payroll/log](../payroll/log.md)).
- **Berikutnya:** E1a.

### 2026-11-30 — E0 Kerangka Portal Karyawan (web) (Oatse)
- **Dikerjakan:** rencana E0 disetujui (supervisor-17 atas nama pengguna); nav **B** dipilih pengguna (KUTIPAN 16:0x
  "B — lima tab biasa"). Saklar `essPortal`/`payslip`/`reimbursement`/`adminRequests`; rute portal di bawah `/absen`
  (Beranda, `kehadiran`, `pengajuan`, `slip`, `profil`) + `/ess` → `/absen/profil`; `MobileShell` bercabang saklar
  (`PortalBottomNav`, `TodayPanel`); halaman Beranda/Pengajuan/Slip/Profil di `features/ess/`. Tanpa API/migrasi;
  logika cuti/absen/koreksi/lembur tidak diubah (ESS-D5). Poin 5–6 rencananya Codex `sol-medium`, tetapi kuota Codex
  habis → dikerjakan Claude.
- **Verifikasi:** typecheck ✔ · biome ✔ (1 warning lama `roster-edit.service.ts`, bukan perubahan ini) · boundaries ✔
  · test penuh: shared 490 ✔ · api 1662 ✔ · web 602 ✔ (76 file; termasuk `ess-portal` + `ess-portal-off` 23,
  `employee-absen-home` 13, `discipline` disesuaikan: tautan `/ess?tab=sp` di portal → `/absen/profil?tab=sp`)
  · screenshot lokal (Zen headless, akun uji karyawan & manager, iframe 390 px + desktop):
  `/mnt/winD/WORK/Magang/QA/2026-11-30-ess-e0/` (8 png + 4 `-v2`).
- **Revisi dari pengguna (KUTIPAN 16:3x "Perbaiki 1–3 dulu, lalu commit"):** (1) saldo cuti Beranda vs tab Absen kini
  satu komponen `LeaveBalanceTile` (`home-insights.tsx`, kerangka saat memuat, bukan "—"); (2) "Pengajuan saya" di tab
  Pengajuan (`my-requests.tsx`: cuti, koreksi, lembur 30 hari, ubah data; terbaru dulu, status + tautan; endpoint yang
  ada, tanpa API baru); (3) teks kosong SP sudah ada ("Tidak ada surat peringatan") — tidak tampil di screenshot pertama
  karena tab Zen headless `hidden` membekukan animasi fade-in (bukan bug aplikasi); tab Profil dibungkus dua baris di
  portal sehingga "Data saya" selalu terlihat. Web 604 ✔.
- **Masalah / catatan:** tab Profil di HP bergeser horizontal → tab dari tautan (`?tab=sp`) kini digeser ke layar
  (`ess-page.tsx`); kartu saldo cuti selebar penuh sampai kartu slip ada (E1).
- **Berikutnya:** ✔ screenshot v2 disetujui pengguna (KUTIPAN 16:4x "Commit + push") → commit `feat: kerangka portal karyawan ess (ess-d1)` + push develop; WA Mat lewat supervisor (setelah konfirmasi pengguna); rencana E1.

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
