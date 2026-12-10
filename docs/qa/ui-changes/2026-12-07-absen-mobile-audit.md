# Audit & perbaikan UI /absen (HP 390 px) — 2026-12-07
- **Agen:** ui-unslop · **Section:** absen-mobile (+ bagian /absen/koreksi dari tm-period-calendar) · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** TM-D3 (rekam jejak Alpha & koreksi), D-071 (koreksi & surat pernyataan)

Pass global atas permintaan pengguna. Perilaku, data, API, dan akses tidak berubah: hanya teks dan tampilan.

## Bug dari screenshot HP (/absen/koreksi)
| # | Elemen | Sebelum | Sesudah | Status |
|---|---|---|---|---|
| 1 | Baris "Rincian semua bulan" | Tanggal, badge, catatan, tombol dalam satu baris flex-wrap; catatan terjepit di kolom sempit dan meluber; badge "Alpha — batas koreksi lewat" mengulang catatan "Batas koreksi lewat (…); tetap Alpha." | Tumpuk vertikal: tanggal + shift kiri, badge kanan; catatan di bawah lebar penuh; tombol Koreksi lebar penuh 48 px di wadah sempit. Badge memakai label kartu ringkasan ("Alpha permanen", "Alpha tutup periode", "Masih bisa dikoreksi", "Koreksi menunggu", "Dikoreksi", "Koreksi ditolak"); catatan jadi "Batas koreksi lewat (Kam, 03 Des)." | ✔ |
| 2 | Kartu "Hari Alpha & rekam jejak" | `lg:grid-cols-6` memakai lebar layar, jadi di bingkai HP pada layar lebar (dan layar ≥1024 px) kartu jadi 6 kolom sempit, label pecah per suku kata; angka tidak sejajar | Grid mengikuti lebar wadah (`@container`): 2 kolom di HP, 3 di ≥448 px, 6 di ≥768 px. Label 12 px `leading-tight`, kartu `flex-col justify-between` sehingga angka sejajar di bawah | ✔ |
| 3 | Tabel "Riwayat per bulan" | Butuh scroll horizontal; "Desember / 2026" pecah 2 baris; kolom "Ditolak" & "Total hari" terpotong | Bulan pendek "Des 2026" (nama tombol tetap "Desember 2026"); judul kolom "Bisa koreksi", "Total"; padding kolom rapat di wadah sempit; kolom Total disembunyikan bila wadah < 576 px (jumlah kolom lain); baris 48 px. Pas 390 px tanpa scroll | ✔ |
| 4 | Deskripsi halaman | Hari kerja tanpa absen langsung menjadi Alpha. Koreksi (lupa absen / absen ditolak) hanya bisa diajukan paling lambat 3 hari setelah tanggal kerja — setelah itu tetap Alpha dan wajib dibuatkan surat pernyataan. | Hari kerja tanpa absen menjadi Alpha. Ajukan koreksi paling lambat 3 hari setelahnya; lewat dari itu, buat surat pernyataan. (angka dari `CORRECTION_WINDOW_DAYS`) | ✔ |
| 5 | Kosong "Belum ada koreksi" / "Tidak ada catatan Alpha atau koreksi", tombol "Ajukan koreksi" | Ilustrasi kosong py-14 melayang tanpa bingkai, ruang kosong besar; tombol 36 px | Kotak kosong berbingkai `py-6`; tombol "Ajukan koreksi" 48 px di HP (36 px ≥640 px) | ✔ |

## Temuan audit per layar
| Layar | Elemen / teks lama | Baru | Status |
|---|---|---|---|
| /absen/koreksi | "Dihitung sejak Oktober 2026. Klik bulan untuk melihat rinciannya." | "Sejak Oktober 2026. Pilih bulan untuk melihat rinciannya." (HP tidak "klik") | ✔ |
| /absen/koreksi | Judul "Rincian Semua Bulan" (`capitalize` membuat Title Case) | "Rincian semua bulan" | ✔ |
| /absen/koreksi | Badge "Dikoreksi (disetujui)", "Alpha — tutup periode" (beda istilah dengan kartu) | Sama dengan label kartu | ✔ |
| /absen/koreksi | "Hari terakhir koreksi — ajukan hari ini." | "Hari terakhir koreksi, ajukan hari ini." | ✔ |
| /absen/kehadiran | Peringatan kuning 11 px: "Wajib absen datang & pulang. Hanya absen datang tanpa absen pulang s.d. pukul 24:00 dihitung Alpha. …" | 12 px: "Wajib absen pulang. Tanpa absen pulang s.d. pukul 24:00, hari ini Alpha. Pulang lewat jadwal bukan lembur kecuali disetujui HR." | ✔ |
| /absen/kehadiran | Keterangan bawah "Jam masuk/pulang mengikuti data kehadiran Anda hari ini." (tidak memberi informasi) | Dihapus; keterangan "sudah selesai" dan "masih tercatat Clock In tanggal …" tetap, 12 px | ✔ |
| /absen/kehadiran | Menu: ikon 9 warna berbeda (violet, amber, emerald, indigo, sky, rose, orange, teal, lime, slate) | Satu warna token `bg-brand-soft text-brand`; label 11 → 12 px | ✔ |
| /absen/kehadiran | Tautan "Lihat semua" 12 px, target ±16 px | 14 px, target 48 px | ✔ |
| /absen/kehadiran | Sub-label Inggris "Clock In" / "Clock Out" di bawah tombol Datang/Pulang, dan istilah "Clock In/Out" di seluruh /absen | Tetap "Clock In" / "Clock Out" | ✔ keputusan pengguna 2026-12-07: istilah dibiarkan (tidak diubah) |
| /absen/kehadiran | Tombol Datang (`bg-emerald-600`) dan Pulang (`bg-blue-600`) + `opacity-70` saat bukan langkah berikutnya: kontras teks putih rendah di sinar matahari | Bukan giliran: outline (`border-2` + latar kartu + teks `emerald-700`/`blue-700`); giliran: penuh berwarna. Tinggi 72 px, `disabled` & klik tidak berubah. Dialog selfie tidak diubah | ✔ keputusan pengguna |
| /absen/kehadiran | "Lembur & SPL" pecah 2 baris di tile menu | — | ⏳ label kecil, tidak meluber; dibiarkan |
| /absen/kehadiran | Nama "Rina Lestari (Demo Karya…" terpotong | — | ⏳ data demo panjang; `truncate` disengaja |
| /absen/roster | Strip 7 hari: "Hari ini" lebih lebar dari kotak, keluar bingkai di 390 px | Nama hari biasa; "Hari ini" jadi teks pembaca layar, hari ini tetap ditandai bingkai brand + `aria-current` | ✔ |
| /absen/roster | Nama libur terpotong "Cuti bersama Ke…" | Teks membungkus, nama libur utuh | ✔ |
| /absen/roster | Warna libur `text-red-600` / `text-amber-600` (amber kontras rendah) | `text-destructive` / `text-amber-700` | ✔ |
| /absen/riwayat | 4 kartu ringkas + kosong "Belum ada absen bulan ini" | — | ✔ sudah bersih, tidak diubah |
| /absen/notifikasi | Kosong "Belum ada notifikasi" | — | ✔ sudah bersih (file di section shell-system) |
| /absen/kalender | Deskripsi "Tanggal merah nasional dan cuti bersama sesuai SKB 3 Menteri. Cuti bersama pada hari kerja jadwal tanpa absen dihitung sebagai cuti."; 12 bulan bertumpuk ±9.600 px tinggi di HP; tombol tahun 32 px | Deskripsi "Cuti bersama di hari kerja tanpa absen dihitung cuti."; satu bulan (bulan ini) dengan tombol "Bulan sebelumnya"/"Bulan berikutnya" 48 px dan "Desember 2026" di tengah; Januari ← / Desember → pindah tahun lewat query tahun yang sama seperti tombol tahun admin (tanpa endpoint baru); tombol tahun disembunyikan di /absen; tanggal 40 px 14 px, daftar libur bulan itu 14 px; daftar libur setahun tetap. /time/kalender (admin) tetap 12 bulan, teks lama | ✔ keputusan pengguna |
| /absen/kalender (2026-12-08) | "Daftar libur 2026 (25 hari)" menampilkan setahun di bawah kalender satu bulan; daftar kecil di kartu bulan mengulang isinya | "Daftar libur Desember 2026 (n hari)" hanya bulan yang dipilih (ikut tombol bulan), "Tidak ada libur bulan ini." bila kosong; daftar kecil di kartu bulan dihapus di /absen. Admin /time/kalender tetap setahun | ✔ keputusan pengguna |
| /absen (Beranda portal), /absen/pengajuan, /absen/profil, /absen/slip | — | — | ⏳ section ess-portal, tidak diaudit mendalam di pass ini |
| /absen/cuti | — | — | ✔ sudah dipoles di 2026-12-07-tm-leave-teks-ringkas |
| Semua /absen | Breakpoint `sm:`/`lg:` memakai lebar layar, padahal /absen dirender di bingkai HP sempit di desktop (akar bug 2) | Diperbaiki untuk rekam jejak (`@container`) | ⏳ pola sama mungkin ada di layar lain (mis. jam mulai shift `sm:block` di strip 7 hari); usul audit per layar |

**Ringkas:** bug 1–5 semua ✔. Audit: 21 temuan; 17 ✔ (13 diperbaiki, 3 sudah bersih/sudah dipoles, 1 dibiarkan atas keputusan pengguna), 4 ⏳ (alasan di tiap baris).

## File
- `apps/web/src/features/time-management/components/attendance-record.tsx` (belum masuk section mana pun; juga dipakai tab Absensi di detail karyawan admin)
- `apps/web/src/features/time-management/pages/period-pages.tsx` (hanya `CorrectionsStatementsPage`/`MyCorrections`; halaman ini juga tampil di /time/pernyataan)
- `apps/web/src/features/time-management/pages/absen-page.tsx`
- `apps/web/src/features/time-management/pages/mobile-pages.tsx`
- `apps/web/src/features/time-management/components/roster-week.tsx`
- `apps/web/src/features/time-management/pages/calendar-settings-pages.tsx` (section tm-period-calendar; `HolidaysPage` dipakai /absen/kalender dan /time/kalender, mode HP dipilih dari `pathname` `/absen`)

## Verifikasi
- `bun run typecheck`: lulus (shared, api, web)
- `bunx biome ci .`: hanya temuan lama (`.mcp.json` format, `roster-edit.service.ts:584`)
- `cd apps/web && bunx vitest run tests/absen-install-banner.test.tsx tests/ess-portal.test.tsx tests/home-insights.test.tsx tests/punch-channel-note.test.tsx tests/work-roster.test.tsx tests/leave-location-photo.test.tsx tests/leave-report.test.tsx tests/period-close-warning.test.tsx tests/attendance-record.test.tsx tests/punch-window.test.tsx tests/ess-home-status.test.tsx`: 11 file, 91 lulus, 1 skip (test tidak diubah)
- Browser: ✔ lokal (DB lokal, akun karyawan.lokal), 390×844 dan 1280×800, `scrollWidth` = lebar layar di semua rute. Data rekam jejak pada layar koreksi "after" di-mock di Playwright (5 hari contoh) karena akun lokal tidak punya hari Alpha; screenshot "before" koreksi tanpa data.
- Screenshot: `~/Documents/HRIS/QA/2026-12-07-unslop-absen-mobile/before/` dan `.../after/`
- Lanjutan (keputusan pengguna: tombol outline, kalender satu bulan): `bun run typecheck` lulus; `bunx biome check` 2 file lulus; vitest 9 file (absen-install-banner, absen-standalone, employee-absen-home, ess-home-status, period-close-warning, punch-channel-note, punch-window, ess-portal, work-roster) 79 lulus, 1 skip, test tidak diubah (tidak ada test kalender). Browser: belum diverifikasi (login otomatis untuk screenshot tidak diizinkan di sesi ini).

## Catatan / belum dikerjakan
- Lihat baris ⏳. Usulan komponen bersama: `EmptyState` varian ringkas (`size="sm"`: py-6, ikon kecil) agar tidak perlu `className` per pemakaian.
