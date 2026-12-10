# Data wilayah (wizard onboarding, W1a)

- **Sumber:** repo [cahyadsn/wilayah](https://github.com/cahyadsn/wilayah) berkas `db/wilayah.sql`, commit
  `d68e8d5516f969d1905d0b2940f20034becb0db7` (diambil 2026-12-07). Lisensi MIT: `LICENSE-cahyadsn-wilayah`.
- **Dasar hukum:** Keputusan Menteri Dalam Negeri **No 300.2.2-2430 Tahun 2025** (menurut README `db/` repo itu;
  kepala berkas SQL masih menulis 300.2.2-2138).
- **Isi:** 38 provinsi · 514 kabupaten/kota · 7.285 kecamatan · 83.762 kelurahan/desa (91.599 baris).
- **Format** (folder `kemendagri-2025-2430/`, dibangun `apps/web/scripts/build-wilayah.ts`):
  `provinsi.json` `[[kode, nama]]` · `kab/<kode provinsi>.json` `[[kode, nama]]` ·
  `kec/<kode kab/kota>.json` `[[kode, nama, [[kode, nama]]]]` (kecamatan + kel/desa).
- **Pemakaian:** `src/features/onboarding/wilayah-fields.tsx` memuat per tingkat saat dibutuhkan (tidak masuk
  bundle JS, cache sesi). Yang disimpan di DB adalah **nama** wilayah (kolom teks `ktp_*`/`domicile_*`); kode
  wilayah menyusul (D-061 expand-only).
- **Memperbarui:** unduh `db/wilayah.sql` versi baru → `bun scripts/build-wilayah.ts <file>` (ubah `WILAYAH_VERSION`
  di skrip dan `VERSION` di `wilayah-fields.tsx` bila Kepmendagri berganti, supaya cache browser lama tidak dipakai).
