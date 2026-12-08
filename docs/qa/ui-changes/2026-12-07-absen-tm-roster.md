# Audit & perbaikan UI /absen/roster dan /absen/tukar-shift (HP 390 px) — 2026-12-07
- **Agen:** ui-unslop · **Section:** tm-roster (hanya layar /absen) · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** D-069 (perubahan/tukar shift), TM-D24 (perubahan roster oleh HR)

Pass global atas permintaan pengguna ("cek full /absen"). Perilaku, data, API, dan akses tidak berubah: hanya teks dan tampilan. Acuan gaya: `2026-12-07-absen-mobile-audit.md`.

## Temuan per layar
| Layar | Elemen / teks lama | Baru | Status |
|---|---|---|---|
| /absen/roster | Strip 7 hari, libur, warna (`roster-week.tsx`, `MobileRosterPage`) | — | ✔ sudah dipoles di a9fe824 (tracker absen-mobile); tidak diubah lagi |
| /absen/tukar-shift | Tombol "Ajukan perubahan" di `actions` PageHeader: PageHeader memakai `md:flex-row` (lebar layar), jadi di bingkai HP pada desktop judul dan tombol berdempet satu baris; di HP tombol 36 px | Di /absen tombol dipindah ke bawah judul, lebar penuh 48 px. /time/perubahan-roster (admin) tetap di header | ✔ |
| /absen/tukar-shift | Deskripsi "Ajukan ganti shift atau tukar dengan rekan. Tukar shift menunggu persetujuan rekan, lalu Atasan dan HR." | "Ganti shift atau tukar dengan rekan. Tukar perlu persetujuan rekan, lalu Atasan dan HR." (juga tampil di admin) | ✔ |
| /absen/tukar-shift | Tombol kartu Tolak / Setuju tukar / Setujui / Batalkan pengajuan `size="sm"` 32 px | Wadah < 448 px (`@container`): 48 px, berbagi lebar; wadah lebar (admin): tetap 32 px | ✔ |
| /absen/tukar-shift (tab Perubahan dari HR / Diajukan saya (HR)) dan /absen/approval | Tombol kartu perubahan roster (`roster-edit-list.tsx`) 32 px | Sama: 48 px di wadah sempit, 32 px di admin | ✔ |
| /absen/tukar-shift, dialog "Ajukan perubahan jadwal" | Label "Shift tujuan" / "Rekan" tidak terhubung ke pemilih | `htmlFor` + `id` (pembaca layar membacakan label) | ✔ |
| Dialog "Ajukan perubahan jadwal" | Tombol "Kirim" nonaktif hanya `opacity-50`, pucat di sinar matahari | Nonaktif: latar `muted` + teks `muted-foreground`, tanpa pudar | ✔ |
| Kartu pengajuan | Ikon panah antar kode shift tanpa arti bagi pembaca layar | Ikon tukar `aria-hidden`; panah ganti shift berlabel "menjadi" | ✔ |
| /absen/tukar-shift | Tab 32–40 px (TabsTrigger `h-10`), daftar tab bisa digeser bila HR/Atasan (5 tab) | — | ⏳ komponen bersama `ui/tabs`; karyawan biasa hanya 2 tab, tab menggeser di dalam daftar (bukan halaman) |
| /absen/tukar-shift | Tabel pratinjau 14 hari perubahan roster lebar | — | ⏳ menggeser di dalam kotaknya sendiri, halaman tidak scroll horizontal; dibiarkan |
| /absen/tukar-shift | Label tab "Diajukan saya (HR)" kaku | — | ⏳ hanya HR; istilah juga dipakai admin, tunggu keputusan |
| Semua /absen | `PageHeader` `md:flex-row` memakai lebar layar | Diakali per halaman (pathname `/absen`) | ⏳ usul perbaikan di komponen bersama (`@container` di PageHeader) |

**Ringkas:** 12 temuan; 8 ✔ (7 diperbaiki, 1 sudah dipoles), 4 ⏳ (alasan di tiap baris).

## File
- `apps/web/src/features/time-management/pages/roster-changes-page.tsx` (juga /time/perubahan-roster: admin hanya berubah teks deskripsi, label terhubung, tombol Kirim nonaktif)
- `apps/web/src/features/time-management/components/roster-edit-list.tsx` (juga /time/perubahan-roster dan /absen/approval; di wadah lebar ukuran tombol sama seperti sebelumnya)

## Verifikasi
- Lihat laporan agen (typecheck, biome, vitest roster-edit/template-assign/work-roster).
- Browser: belum dicek di browser.

## Catatan / belum dikerjakan
- Usulan komponen bersama: `PageHeader` dengan `@container` (mis. `@container` di pembungkus + `@2xl:flex-row`) agar layar /absen tidak perlu cek pathname; varian Button nonaktif yang tetap terbaca.
