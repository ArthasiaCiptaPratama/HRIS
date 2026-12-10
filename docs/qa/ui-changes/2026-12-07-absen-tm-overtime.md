# Audit & perbaikan UI lembur di /absen (HP 390 px) — 2026-12-07
- **Agen:** ui-unslop · **Section:** tm-overtime · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** TM-D27 (pengajuan lembur karyawan), TM-D17 (SPL), TM-D6 (lembur & upah grade)

Pass global atas permintaan pengguna ("cek full /absen"). Perilaku, data, API, validasi, dan akses tidak berubah: hanya teks dan tampilan. Acuan gaya: `2026-12-07-absen-mobile-audit.md`.

## Bug dari screenshot HP (/absen/lembur, form "Ajukan lembur")
| # | Elemen | Sebelum | Sesudah | Status |
|---|---|---|---|---|
| 1 | Field Tanggal kerja / Mulai lebih awal / Selesai lebih lambat | Grid 3 kolom; label "Selesai lebih lambat" pecah 2 baris sehingga input turun dan tidak sejajar; input 36 px | Tanggal kerja lebar penuh; dua jam di grid 2 kolom, tiap kolom `flex-col justify-between` sehingga input tetap sejajar walau label pecah. Semua input 48 px | ✔ |
| 2 | Intro | "Jam setelah jadwal pulang tidak otomatis dihitung lembur. Ajukan di sini; HR menetapkan jam yang diakui lalu menyetujui. Hari kerja: isi jam mulai lebih awal dan/atau selesai lebih lambat. Hari libur: isi keduanya." (12 px) | Intro 14 px: "Pulang lewat jadwal tidak otomatis lembur. HR menetapkan jam yang diakui." + petunjuk di bawah jam: "Isi salah satu jam; hari libur isi keduanya." | ✔ |
| 3 | Tombol "Kirim pengajuan" nonaktif | `bg-brand` + `opacity-50`, pucat dan tidak terbaca di sinar matahari | Nonaktif: outline 2 px + teks `muted-foreground`, opacity penuh; aktif tetap teal brand. Tinggi 48 px. Syarat aktif tidak berubah | ✔ |

## Temuan audit per layar
| Layar | Elemen / teks lama | Baru | Status |
|---|---|---|---|
| /absen/lembur | Judul "Ajukan lembur" 14 px dengan ikon Plus (bukan tombol) | 16 px tanpa ikon | ✔ |
| /absen/lembur | "Pengajuan saya (30 hari)" | "Pengajuan 30 hari terakhir", 16 px | ✔ |
| /absen/lembur | Kosong "Belum ada pengajuan lembur": ilustrasi py-14 melayang | Kotak berbingkai `py-6` (pola absen-mobile) | ✔ |
| /absen/lembur | Tombol "Batalkan" 32 px | 48 px | ✔ |
| /absen/lembur | Baris pengajuan: absen, rentang diajukan, dan diakui dalam satu baris 12 px | — | ⏳ terbaca dan membungkus; mengubah susunan `ClaimRow` juga mengubah tab admin "Pengajuan karyawan" |
| /absen/lembur-spl, /time/lembur | Deskripsi halaman 3 kalimat panjang | "Lembur dijalani atas perintah lembur (SPL). Usulan dihitung dari absen di dalam rentang SPL dikurangi telat & istirahat lebih, diakui bila ≥ 60 menit, dibulatkan ke atas per 30 menit, lalu disetujui Atasan dan HR." (aturan sama) | ✔ |
| /absen/lembur-spl, /time/lembur | Tab di baris `flex-wrap` tanpa `min-w-0`: banyak tab bisa mendorong lebar di 390 px | `Tabs` `min-w-0 max-w-full`; daftar tab menggulir sendiri (sudah bawaan `TabsList`) | ✔ |
| /absen/lembur-spl, /time/lembur tab Perintah lembur | Intro 4 kalimat (aturan isi jam diulang) | "Lembur hanya dihitung bila ada perintah lembur sebelum dijalani. Lembur tanpa perintah: HR membuat perintah susulan selama periode belum ditutup." Aturan isi jam dipindah ke bawah field jam di dialog | ✔ |
| Dialog Perintah lembur | Label "Selesai lebih lambat (opsional)" pecah di HP, input tidak sejajar | Kolom `flex-col justify-between`; petunjuk "Isi salah satu jam; hari libur (OFF) isi keduanya." | ✔ |
| /time/lembur tab Pengajuan karyawan | Intro dengan "—" dan 2 kalimat panjang | "Pulang lewat jadwal tidak otomatis lembur. Setelah HR menetapkan jam yang diakui dan menyetujui, pengajuan menjadi perintah lembur susulan dan lembur hari itu dihitung ulang." | ✔ |
| Dialog Putuskan pengajuan | Deskripsi dengan "→"; kolom jam bisa tidak sejajar | "Tetapkan jam yang diakui (boleh beda dari pengajuan). Bila disetujui, absen di dalam rentang ini dihitung lembur."; kolom sejajar | ✔ |
| /absen/lembur-spl | Tabel lembur & perintah lembur menggulir horizontal di dalam kartu; tombol ikon Setujui/Detail/Ubah/Batalkan 32 px | Keputusan pengguna 2026-12-08: kartu per baris (tanggal + jenis hari, absen, diusulkan, rupiah bila berhak, status / Atasan-HRD; SPL: tanggal, jam mulai/selesai, alasan). Tombol berteks 48 px ("Setujui", "Detail", "Ubah", "Batalkan"; nama aksesibel SPL tetap). Mode kartu dipilih dari rute `pathname.startsWith("/absen")` (pola leave-page/roster-changes-page). /time/lembur tetap tabel | ✔ (2026-12-08) |
| /absen/lembur-spl | Input bulan & pemilih perusahaan 36 px | 48 px hanya di /absen (rute yang sama); admin tetap 36 px. Tombol "Perintah lembur" di /absen 48 px lebar penuh | ✔ (2026-12-08) |
| /time/upah-grade | Tabel & dialog upah grade | — | ✔ sudah bersih, tidak diubah (bukan layar /absen) |

**Ringkas:** bug 1–3 semua ✔. Audit: 14 temuan; 13 ✔ (12 diperbaiki, 1 sudah bersih), 1 ⏳ (`ClaimRow`, alasan di barisnya). Pass lanjutan 2026-12-08 menutup tampilan kartu & kontrol 48 px di /absen/lembur-spl.

## File
- `apps/web/src/features/time-management/components/overtime-claims.tsx` (form /absen/lembur hanya di `MyOvertimeClaims`; `ClaimRow` & `DecideDialog` juga di /time/lembur)
- `apps/web/src/features/time-management/components/overtime-orders.tsx` (juga /time/lembur)
- `apps/web/src/features/time-management/pages/overtime-pages.tsx` (`OvertimePage` dipakai /time/lembur dan /absen/lembur-spl)
- `apps/web/src/features/time-management/pages/overtime-claim-page.tsx`: tidak diubah

## Verifikasi
- `bun run typecheck`: lulus (shared, web, api)
- `bunx biome check` 3 file: lulus
- `cd apps/web && bunx vitest run tests/overtime-claims.test.tsx tests/overtime.test.tsx`: 10/10 lulus dengan `--retry=3`. Tanpa retry 2–4 test gagal karena waktu tunggu `findBy` (beban mesin ±400–575 dari agen paralel); yang dicari teks yang tidak diubah (alasan pengajuan, judul "Lembur")
- Test tidak diubah: label "Mulai lebih awal", "Selesai lebih lambat", "Selesai lebih lambat (opsional)", "Alasan", tombol "Kirim pengajuan" tetap.
- Browser: belum dicek di browser (login otomatis butuh sesi lewat service role; tidak dipakai di pass ini).
- 2026-12-08 (kartu /absen/lembur-spl): `bunx biome check` 2 file lulus; `bunx vitest run tests/overtime-claims.test.tsx tests/overtime.test.tsx` 10/10 lulus tanpa retry. Test yang ada memakai /time/lembur (tabel); mode kartu belum punya test sendiri. Typecheck dijalankan supervisor. Belum dicek di browser.
- Screenshot: tidak ada.

## Catatan / belum dikerjakan
- Lihat baris ⏳. Usulan komponen bersama: varian `Button` nonaktif "outline" (dipakai juga di tombol absen) agar tidak perlu `disabled:*` per pemakaian; `EmptyState size="sm"`.
