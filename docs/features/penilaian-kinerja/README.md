# Penilaian Kinerja (prototipe)

> **Kode prefix:** `PK` · **PIC:** Mat · **Branch:** `HRIS/Mat/Mac` · **Saklar `FEATURES`:** `appraisalPrototype` (= `import.meta.env.DEV`)
> **Status:** prototipe (dev-only, localStorage). Belum ada skema, migrasi, atau API; tidak tampil di staging/produksi.

Halaman demo CRUD penilaian kinerja karyawan berdasarkan dua formulir kertas ACP (RDA-FRM-HMC-06 Rev 00: Grade 1&2 dan Grade 3). Menu: Personal Management › Pengelolaan Karyawan › **Penilaian Kinerja** (`/personal/penilaian-kinerja`), terlihat SUPER_ADMIN & HR_ADMIN (`access.manageEmployees`).

Dokumen fitur ini: **README** (status, checklist, keputusan) · [log.md](log.md). Induk: [PROGRESS](../../PROGRESS.md) (diperbarui oleh yang menggabungkan ke develop).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda.

### Prototipe web
- [x] Templat G12 (11 kriteria, maks 44) dan G3 (13 kriteria, maks 52) di kode, disalin dari formulir (`apps/web/src/features/appraisal/templates.ts`)
- [x] Hitung total, persen (2 desimal setengah-naik, bilangan bulat), predikat dari total, kelengkapan, templat dari grade, periode, duplikat (`scoring.ts`)
- [x] Penyimpanan localStorage `hris.appraisalPrototype.v1`, divalidasi Zod saat dibaca (`storage.ts`)
- [x] Daftar (karyawan, periode, templat, total/maks, persen, predikat, cari nama), tambah/ubah, hapus dengan dialog konfirmasi
- [x] Pilih karyawan dari data HRIS (API karyawan yang sudah ada); Jabatan, Grade, Divisi terisi otomatis dan baca-saja
- [x] Penilai = atasan langsung, Superior = atasan penilai (otomatis; bisa diganti lewat daftar karyawan)
- [x] Saklar dev-only: saat mati, menu dan rute tidak ada sama sekali (bukan "Segera")
- [x] Test web: `tests/appraisal-scoring.test.ts`, `tests/appraisal-page.test.tsx`

### Backlog (di luar prototipe)
- [ ] Penyimpanan DB/API dan tampil di staging (butuh skema, migrasi, endpoint, ratifikasi pemilik projek)
- [ ] Akses MANAGER dan karyawan (lihat penilaian tim / milik sendiri)
- [ ] Draf dan alur persetujuan
- [ ] Cetak PDF formulir penilaian
- [ ] CRUD templat dan grade 4 ke atas

## Keputusan

Prefix `PK-D1`, `PK-D2`, … Belum ada di `docs/decisions.md`; didaftarkan saat digabung ke develop bila disetujui.

| ID | Keputusan | Alasan / sumber |
|---|---|---|
| PK-D1 | Penilaian kinerja dibuka sebagai **prototipe** atas permintaan pengguna (PLAN §1.3 mencatatnya di luar cakupan v1). **Status: menunggu ratifikasi pemilik projek lewat Oatse** sebelum menjadi fitur sungguhan. | Permintaan pengguna |
| PK-D2 | **Templat di kode** (bukan tabel), disalin apa adanya dari formulir; tiap penilaian menyimpan `templateCode` (`G12`/`G3`) dan `templateRevision` (`RDA-FRM-HMC-06 Rev 00`). Skala 1–4, tanpa bobot. G12 = kriteria 1–9 + K3L + 5R; G3 = 1–9 + Skala Prioritas + Kepemimpinan + K3L + 5R. | Dua formulir kertas ACP |
| PK-D3 | **Rumus:** total = jumlah nilai; maks = jumlah kriteria × 4; persen = total ÷ maks × 100, dibulatkan 2 desimal setengah-naik dengan bilangan bulat (G12 33/44 = 75,00%; G3 29/52 = 55,77%). **Predikat dari TOTAL** memakai batas formulir (tidak proporsional): G12 11–20 Poor, 21–29 Average, 30–37 Good, 38–44 Excellent; G3 13–24 Poor, 25–35 Average, 36–44 Good, 45–52 Excellent. Disimpan hanya nilai per kriteria; hasil dihitung ulang saat ditampilkan. | Formulir; keputusan pengguna |
| PK-D4 | **Periode = semester** (Januari s/d Juni atau Juli s/d Desember) + tahun. Satu penilaian per karyawan per periode; duplikat ditolak di UI dan mengubah rekaman yang sama tidak dihitung duplikat. Simpan hanya bila semua kriteria bernilai (tanpa draf, tanpa persetujuan). | Keputusan pengguna |
| PK-D5 | **Karyawan dari data HRIS** (API karyawan yang ada). Jabatan = `position`, Grade = `grade`, Divisi = `department`, baca-saja. **Templat dari grade:** angka pertama pada nama grade, 1/2 → G12, 3 → G3; selain itu atau tanpa grade dipilih manual; boleh diganti. | Keputusan pengguna |
| PK-D6 | **Penilai** otomatis = atasan langsung (`manager`), **Superior** = atasan penilai; jabatan keduanya dibaca dari `GET /employees/:id` (tanpa API baru). Keduanya bisa diganti lewat daftar karyawan. Catatan dan Area Pengembangan berupa teks bebas. | Keputusan pengguna |
| PK-D7 | **Saklar dev-only** `FEATURES.appraisalPrototype = import.meta.env.DEV` (Vite menjadikannya `false` di build produksi); saat mati, menu dan rute tidak terdaftar. **Akses SA & HR_ADMIN** (`access.manageEmployees`). Data hanya di peramban (localStorage), tanpa data pribadi nyata di kode/test/dok (D-042). | Keputusan pengguna |
