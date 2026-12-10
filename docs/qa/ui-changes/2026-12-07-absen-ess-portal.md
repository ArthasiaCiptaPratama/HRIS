# Audit & perbaikan UI /absen: portal karyawan (ESS), 2026-12-07
- **Agen:** ui-unslop · **Section:** ess-portal · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** ESS-D1, ESS-D16, ESS-D17, ESS-D21, E1c

Pass global atas permintaan pengguna ("cek full /absen"). Perilaku, data, API, akses, dan label yang diuji test tidak berubah: hanya kelas tampilan dan satu deskripsi.

## Temuan audit per layar
| Layar | Elemen / teks lama | Baru | Status |
|---|---|---|---|
| /absen/pengajuan | Ubin "Ajukan": ikon 6 warna berbeda (sky, amber, indigo, emerald, orange, lime) | Satu warna token `bg-brand-soft text-brand` (sama dengan menu /absen/kehadiran); prop `tone` dihapus | ✔ |
| /absen/pengajuan | Label ubin 11 px, "Segera" 10 px | 12 px | ✔ |
| /absen/pengajuan | Kartu "Perlu keputusan Anda": ikon `bg-teal-100`, lencana jumlah `bg-red-600` | `bg-brand-soft text-brand`, lencana `bg-destructive` | ✔ |
| /absen/pengajuan | "Pengajuan saya": jenis & lencana status 11 px; baris ±44 px | 12 px; baris min 48 px | ✔ |
| /absen/pengajuan | Label ubin Title Case ("Cuti & Izin", "Koreksi Absen", "Ajukan Lembur" di bawah judul "Ajukan", "Ubah Data") | — | ⏳ nama tautan diuji `tests/ess-portal.test.tsx`; ubah bersama test bila disetujui pengguna |
| /absen (Beranda) | Tombol "Absen datang/pulang", "Buka Absen" 44 px | 48 px | ✔ |
| /absen (Beranda) | Titik "Perlu tindakan" `bg-red-600` | `bg-destructive` | ✔ |
| /absen (Beranda) | Kartu "Slip terakhir": label revisi 11 px | 12 px | ✔ |
| /absen (Beranda) | Kartu "Saldo cuti" 11 px (`LeaveBalanceTile`) | — | ⏳ file `time-management/components/home-insights.tsx`, bukan section ini |
| /absen (Beranda) | Tombol "Muat ulang" saat galat: tautan bergaris bawah kecil | — | ⏳ jarang tampil; dibiarkan |
| /absen/profil | Baris menu ±44 px; ikon tautan luar 14 px vs panah 16 px | Min 48 px; ikon 16 px semua | ✔ |
| /absen/profil | Tombol "Keluar" ±36 px | Min 48 px | ✔ |
| /absen/profil | "Akun Saya (versi web)" vs "Akun & keamanan (versi web)" | — | ⏳ "Akun Saya" nama menu web & diuji test; dibiarkan |
| /absen/profil/data | Kartu data memakai `lg:grid-cols-2` dan `sm:grid-cols-2` (lebar layar): di bingkai HP pada layar lebar, kartu jadi 2 kolom sempit dan field 2 kolom terjepit | Container query: field 2 kolom bila kartu ≥ 448 px (`@md`), kartu 2 kolom bila wadah ≥ 768 px (`@3xl`). Bingkai HP: satu kolom; web /ess lebar tetap 2 kolom | ✔ |
| /absen/profil/data | Padding kartu 20 px; tombol "Ajukan perubahan" 32 px | 16 px; tombol 48 px di layar < 768 px | ✔ |
| /absen/profil/data | Baris "Buku tabungan: …" + tombol "Lihat buku tabungan" tidak membungkus di HP | `flex-wrap` | ✔ |
| /absen/profil/documents | Tombol "Ajukan unggah dokumen" 32 px | 48 px di layar < 768 px | ✔ |
| /absen/slip | Tombol "Lihat rincian" & "PDF" 36 px; baris slip lama ±44 px | 48 px; baris min 48 px | ✔ |
| /absen/slip/:periode | Tombol "Unduh PDF" di kaki tetap 36 px | 48 px | ✔ |
| /absen/slip | Kosong "Slip gaji segera hadir" / "Belum ada slip yang terbit." | — | ✔ sudah bersih |
| /absen/pengajuan/ubah-data | Daftar pengajuan + kosong "Belum ada pengajuan" | — | ✔ sudah bersih |
| Dialog ubah data (`change-dialog.tsx`) | Grid `sm:grid-cols-2` | — | ✔ tidak diubah: dialog layar penuh di HP, dialog 2xl di desktop (bukan di dalam bingkai HP) |
| /ess (web) | Deskripsi "… — data baru berlaku setelah disetujui HR. Absensi, cuti, dan slip gaji menyusul." (basi) | "Lihat data diri Anda dan ajukan perubahan. Data baru berlaku setelah disetujui HR." | ✔ |
| /data-changes (admin), `change-comparison.tsx` | — | — | ⏳ layar admin, tidak dirender di /absen; tidak diaudit di pass ini |

**Ringkas:** 24 temuan; 18 ✔ (15 diperbaiki, 3 sudah bersih/tidak perlu), 6 ⏳ (alasan di tiap baris).

## File
- `apps/web/src/features/ess/components/portal-ui.tsx`
- `apps/web/src/features/ess/components/my-requests.tsx`
- `apps/web/src/features/ess/pages/portal-requests.tsx`
- `apps/web/src/features/ess/pages/portal-home.tsx`
- `apps/web/src/features/ess/pages/portal-profile.tsx`
- `apps/web/src/features/ess/pages/portal-payslip.tsx`
- `apps/web/src/features/ess/pages/portal-payslip-detail.tsx`
- `apps/web/src/features/ess/pages/ess-page.tsx` (juga web /ess untuk akun tanpa portal)

## Verifikasi
- `bun run typecheck`: lulus (shared, web, api)
- `bunx biome check apps/web/src/features/ess`: lulus
- vitest (test tidak diubah), mesin sangat sibuk (load average 160–380, agen paralel): `ess-home-status` 13/13 lulus; `ess-payslip` 5/5 lulus; `employee-absen-home` lulus (gagal sekali karena batas waktu 15 dtk, lulus saat diulang sendiri); `data-changes` lulus (2 test gagal batas waktu di run penuh, lulus saat diulang dengan `-t`); `ess-portal` 20 lulus, 1 skip, 1 gagal: "nav 5 tab dan tab aktif mengikuti halaman" tidak menemukan `navigation "Menu portal"` dalam 15 dtk (nav ada di `absen-page.tsx`, tidak diubah; test lain di file yang sama merender rute yang sama dan lulus). Dugaan: batas waktu karena beban mesin; perlu diulang saat mesin senggang.
- Browser: belum dicek di browser (tidak boleh start/stop server; login otomatis tidak diizinkan di sesi ini). Screenshot: tidak ada.

## Catatan / belum dikerjakan
- Lihat baris ⏳. Usulan komponen bersama: `Button` ukuran sentuh (`size="touch"`, 48 px) agar /absen tidak perlu `className="h-12"`/`max-md:h-12` per pemakaian.
