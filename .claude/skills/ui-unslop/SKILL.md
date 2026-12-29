---
name: ui-unslop
description: Peta UI HRIS per section fitur untuk pemolesan "unslop". Dipakai agen ui-unslop (otomatis setelah ui-worker, atau dipanggil per section) supaya hanya membaca file milik satu fitur, bukan menjelajah seluruh web. Use when polishing/unslopping HRIS web UI, choosing which files belong to a feature's screens, or running a global UI pass per section ("unslop section tm-leave", "poles UI fitur X").
---

# UI unslop per section (HRIS web)

Setiap section = satu fitur (atau kelompok layar) di `apps/web/src/`. File section berisi rute, catatan desain, daftar file UI, dan test terkait. Tidak sampai level tombol: detail visual diputuskan agen `ui-unslop` dengan skill `unslop`.

## Cara pakai
1. **Setelah ui-worker (otomatis, oleh supervisor):** cocokkan file UI yang diubah ui-worker dengan section di bawah. Brief `ui-unslop` berisi path UI handoff + section yang cocok + `Files:` = file yang diubah (bukan seluruh section).
2. **Pass global per section (atas permintaan pengguna):** `Files:` = seluruh daftar file di section itu. Satu section per worker; jangan jalankan dua section yang berbagi file secara bersamaan. `shared-components` selalu sendirian dan diikuti `bun run test:web` penuh.
3. Agen hanya membaca file section yang diberikan (+ kartu fitur bila disebut). Komponen bersama di `apps/web/src/components/` hanya diubah lewat section `shared-components`.
4. Section bisa basi: bila ada file UI baru di sebuah fitur, tambahkan ke section-nya (ui-worker atau ui-unslop menyebutkannya di laporan; supervisor memperbarui file section).

## Daftar section
| Section | Isi | File |
|---|---|---|
| [auth](sections/auth.md) | Login, lupa password, atur password | 6 |
| [onboarding](sections/onboarding.md) | Wizard & review onboarding | 4 |
| [absen-mobile](sections/absen-mobile.md) | Aplikasi absen web HP (beranda, riwayat, roster) | 8 |
| [ess-portal](sections/ess-portal.md) | Portal karyawan, pengajuan, ubah data, slip | 12 |
| [dashboard](sections/dashboard.md) | Dashboard & widget analitik | 9 |
| [employee-directory](sections/employee-directory.md) | Data karyawan, status, kontrak, tambah | 27 |
| [employee-import](sections/employee-import.md) | Impor karyawan | 11 |
| [org-structure](sections/org-structure.md) | Struktur organisasi, master data, geofence | 11 |
| [archive-assets-discipline](sections/archive-assets-discipline.md) | Arsip, aset/APD, surat peringatan, dokumen | 17 |
| [iam](sections/iam.md) | Akun, grant, audit, profil | 5 |
| [reports](sections/reports.md) | Laporan HR (tab & grafik) | 12 |
| [payroll](sections/payroll.md) | Slip gaji admin | 6 |
| [tm-attendance](sections/tm-attendance.md) | Absensi harian, lokasi absen | 13 |
| [tm-roster](sections/tm-roster.md) | Roster, pola kerja, tukar shift | 10 |
| [tm-overtime](sections/tm-overtime.md) | Lembur & SPL | 4 |
| [tm-leave](sections/tm-leave.md) | Cuti, izin, sakit, cuti bersama | 7 |
| [tm-period-calendar](sections/tm-period-calendar.md) | Pernyataan, rekap periode, kalender, pengaturan | 3 |
| [shell-system](sections/shell-system.md) | Notifikasi, galat/maintenance, switcher dev | 9 |
| [shared-components](sections/shared-components.md) | Komponen bersama & kerangka (`components/`, `app/`) | lihat file |

Dibuat 2026-12-07 dari `apps/web/src/features/*` dan `router.tsx` (semua `.tsx` fitur tercakup). `leave-status.tsx` muncul di tm-leave dan tm-period-calendar.
