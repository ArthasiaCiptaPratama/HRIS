# Audit UI notifikasi di /absen (HP 390 px) — 2026-12-07
- **Agen:** ui-unslop · **Section:** shell-system (audit), absen-mobile (perbaikan) · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** —

Pass atas permintaan pengguna "cek full untuk /absen". Hasil: **dua file notifikasi di section ini tidak dirender di /absen**, jadi tidak ada kode yang diubah. Temuan di layar notifikasi /absen ada di file section absen-mobile dan diserahkan ke supervisor.

## Peta render
| File (section shell-system) | Dipakai di | Tampil di /absen? |
|---|---|---|
| `features/notification/pages/notifications-page.tsx` | `/notifikasi` di dalam `AppLayout` (admin) | Tidak |
| `features/notification/components/notification-bell.tsx` | Header `app/layout/app-layout.tsx` (admin) | Tidak |

`/absen/notifikasi` merender `MobileNotificationsPage` di `features/time-management/pages/mobile-pages.tsx`; ikon lonceng /absen ada di header `features/time-management/pages/absen-page.tsx` (keduanya section absen-mobile).

## Temuan audit
| Layar | Elemen | Usulan | Status |
|---|---|---|---|
| /absen/notifikasi | Tombol "Tandai dibaca" per item `size="icon-xs"` (±24 px), di bawah target sentuh 48 px (`mobile-pages.tsx` ±560) | Tombol 48 px (`size-12`, margin negatif agar kartu tidak membesar) | ✔ absen-mobile |
| /absen/notifikasi | Waktu `text-[11px]` (aturan teks ≥ 12 px) | `text-xs` | ✔ absen-mobile |
| /absen/notifikasi | Tombol "Tandai semua dibaca" `size="sm"` (±32 px) | Tinggi 48 px (`h-12`) | ✔ absen-mobile |
| /absen/notifikasi | Tidak ada keadaan galat: bila query gagal tampil "Belum ada notifikasi" (menyesatkan) | `EmptyState` "Gagal memuat notifikasi" + `errorMessage`, seperti halaman admin (tanpa panggilan API baru) | ✔ absen-mobile |
| /absen (header) | Ikon lonceng `size="icon-sm"` (±32 px), tanpa jumlah belum dibaca (`absen-page.tsx` ±228, ±237) | Target 48 px (`size-12` + `-my-2`, tinggi header tetap) | ✔ absen-mobile |
| /absen (header) | Lencana jumlah belum dibaca di lonceng | Butuh query baru | ⏳ keputusan pengguna |
| /absen (header) | Tombol "Kembali" 32 px; subjudul "Attendance Online System" 11 px | 48 px (`-my-2`, tinggi header tetap); `text-xs` | ✔ absen-mobile (temuan tambahan) |
| /absen/riwayat (dan layar lain yang memakai pemilih bulan) | Tombol "Bulan sebelumnya/berikutnya" 32 px; label ringkasan (Disetujui, Menunggu, ...) 10 px | 48 px; `text-xs` | ✔ absen-mobile (temuan tambahan) |
| /absen (alur Clock In/Out) | Tombol "Tutup" 32 px | 48 px | ✔ absen-mobile (temuan tambahan) |
| /absen (beranda, tab bawah) | Teks 10–11 px: label tombol absen, tab bawah, lencana, info lokasi/tanggal | — | ⏳ bisa memecah label tab/tombol di 390 px; perlu cek browser dulu |
| /notifikasi (admin) | Daftar, kosong, galat, kerangka muat | — | ✔ sudah bersih, tidak diubah (di luar /absen) |
| Lonceng admin | Popover 5 item, kosong, "Lihat semua" | — | ✔ sudah bersih, tidak diubah (di luar /absen) |

**Ringkas:** 12 temuan; 10 ✔ (5 awal + 3 tambahan diperbaiki, 2 sudah bersih), 2 ⏳ (lencana belum dibaca: keputusan pengguna; teks 10–11 px sisa: perlu cek browser).

## File
- `apps/web/src/features/time-management/pages/mobile-pages.tsx` (MobileNotificationsPage, MonthSwitcher, ringkasan riwayat)
- `apps/web/src/features/time-management/pages/absen-page.tsx` (header: lonceng, kembali, subjudul; tombol Tutup alur absen)

## Verifikasi
- `bun run typecheck`: lulus (shared, web, api).
- `bunx biome check` dua file: lulus (1 file dirapikan format).
- vitest section absen-mobile (5 file): lulus. Saat mesin sangat sibuk (load ±300, agen paralel) work-roster dan ess-portal "nav 5 tab" sempat timeout; diulang dengan `--testTimeout` lebih panjang / sendiri: semua lulus.
- Browser: belum dicek di browser.

## Catatan / belum dikerjakan
- Lencana jumlah belum dibaca di lonceng /absen: menunggu keputusan pengguna (butuh query baru).
- Teks 10–11 px di beranda/tab bawah: perlu cek browser 390 px sebelum dinaikkan.
