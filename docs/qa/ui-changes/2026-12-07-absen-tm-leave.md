# Audit & perbaikan UI /absen/cuti (HP 390 px) — 2026-12-07
- **Agen:** ui-unslop · **Section:** tm-leave · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** TM-D77 (pemilih dua langkah), TM-D86 (tombol 48 px di HP), TM-D94 (cuti bersama). Lanjutan dari [2026-12-07-tm-leave-teks-ringkas](2026-12-07-tm-leave-teks-ringkas.md) (teks sudah dipoles di sana; tidak dibongkar ulang).

Pass global /absen atas permintaan pengguna. Perilaku, data, API, dan akses tidak berubah: hanya tampilan.

## Temuan audit
| # | Layar | Elemen / sebelum | Sesudah | Status |
|---|---|---|---|---|
| 1 | /absen/cuti di layar ≥ 768 px (bingkai HP `max-w-md`) | Mode "desktop" dipilih dari lebar LAYAR (`matchMedia(min-width: 768px)`): di dalam bingkai HP sempit muncul tombol header "Saya tidak masuk"/"Ajukan" berdampingan, kartu besar awal hilang, dan pemilih jenis memakai mode dua kolom (`split`, kolom kiri 14rem) | `useIsDesktop` mengembalikan mode HP bila rute diawali `/absen`: kartu "Hari ini saya tidak masuk"/"Rencanakan cuti / izin", draf di atas, pemilih jenis per langkah — sama dengan HP asli. /time/cuti tetap mode desktop | ✔ |
| 2 | /absen/cuti kartu saldo | `sm:grid-cols-2` (lebar layar) membuat kartu saldo setengah lebar di bingkai HP pada layar ≥ 640 px | Grid ikut lebar wadah (`@container` + `@xl:grid-cols-2`, ≥ 576 px): satu kolom di bingkai HP, dua kolom di /time/cuti lebar | ✔ |
| 3 | Kosong "Belum ada pengajuan" | Ilustrasi kosong `py-14` melayang tanpa bingkai, ruang kosong besar di HP | Kotak berbingkai `rounded-xl border py-6` (pola sama dengan /absen/koreksi) | ✔ |
| 4 | Footer dialog: Saya tidak masuk, Lengkapi laporan, Rencanakan/Ajukan cuti, Ambil cuti bersama, Kirim bukti lokasi | Tombol footer 36 px di HP (Batal, Simpan draf, Kirim …) — di bawah target 48 px; tombol "Kirim" cuti bersama 32 px di ≥ 768 px padahal "Batal" 36 px | Semua tombol footer min 48 px di < 768 px (`max-md:[&_button]:min-h-12` di `DialogFooter`); ukuran khusus tombol Kirim cuti bersama dihapus agar sama dengan Batal | ✔ |
| 5 | Tombol utama nonaktif (Kirim ke Atasan & HR, Kirim laporan, Kirim, Kirim foto) | `disabled:opacity-50` di atas `bg-brand`: hijau pucat dengan teks putih, sulit dibaca di sinar matahari | Nonaktif = latar `bg-muted` + teks `text-muted-foreground`, opasitas penuh (terbaca, jelas tidak aktif). Klik/`disabled` tidak berubah | ✔ |
| 6 | Kolom Mulai/Selesai (`DateRangePicker`) | Dua kolom, label pendek "Mulai"/"Selesai" tidak pecah | — | ✔ sudah rapi, tidak diubah |
| 7 | Kartu pengajuan & laporan | Judul + lencana `flex-wrap`, tombol 48 px di HP, teks ≥ 12 px | — | ✔ sudah rapi, tidak diubah |
| 8 | /absen/cuti di layar ≥ 768 px | Kelas `md:min-h-8` / `md:text-xs` di kartu & tombol tetap mengikuti lebar layar, jadi di bingkai HP pada desktop tombol 32 px dan teks 12 px | — | ⏳ di desktop dipakai dengan mouse (bukan sentuh) dan tetap terbaca; mengganti semua ke container query adalah perubahan besar di 5 file |
| 9 | Isian tanggal (`DatePicker` di `components/ui`) | Tombol tanggal 36 px di HP | — | ⏳ komponen bersama; usul di section shared-components (`h-12 md:h-9` di HP) |
| 10 | Kartu awal nonaktif (`StartCard`, saat data laporan belum dimuat) | `disabled:opacity-50` | — | ⏳ hanya sesaat ketika memuat; dibiarkan |
| 11 | Admin /time/persetujuan-cuti, /time/saldo-cuti, /time/master-cuti | — | — | ⏳ bukan tampilan /absen, tidak diaudit di pass ini |

**Ringkas:** 11 temuan; 7 ✔ (5 diperbaiki, 2 sudah rapi), 4 ⏳ (alasan di tiap baris).

## Dampak ke admin /time/cuti
- Mode desktop tetap (rute bukan `/absen`). Kartu saldo tetap dua kolom bila wadah ≥ 576 px.
- Footer dialog di layar ≥ 768 px ukuran tetap; hanya tampilan tombol nonaktif yang berubah (abu-abu, bukan pucat).

## File
- `apps/web/src/features/time-management/pages/leave-page.tsx` (`useIsDesktop`, grid saldo, kosong, 4 footer dialog)
- `apps/web/src/features/time-management/components/leave-collective.tsx` (footer dialog cuti bersama)
- `apps/web/src/features/time-management/components/location-photo.tsx` (footer dialog Kirim bukti lokasi)

## Verifikasi
- `bun run typecheck`: lulus (shared, api, web)
- `bunx biome check apps/web/src/features/time-management/`: 57 file, bersih
- `cd apps/web && bunx vitest run tests/leave.test.tsx tests/leave-report.test.tsx tests/leave-drafts.test.tsx tests/leave-type-picker.test.tsx tests/leave-location-photo.test.tsx tests/leave-collective.test.tsx tests/ess-portal.test.tsx`: 7 file lulus (exit 0), test tidak diubah
- Browser: belum dicek di browser (login otomatis untuk screenshot tidak diizinkan di sesi ini).

## Catatan / usulan komponen bersama
- `Button` varian nonaktif: ganti `disabled:opacity-50` dengan latar `muted` + teks `muted-foreground` untuk tombol `brand`/`default`, supaya tidak perlu kelas per footer.
- `DialogFooter`: tombol min 48 px di HP (`max-md`) sebagai bawaan, lalu kelas di 6 footer cuti bisa dihapus.
