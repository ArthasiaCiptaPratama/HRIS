# Tenaga Eksternal (Vendor / Outsourcing)

> **Kode prefix:** `EXT` · **Fase:** 4 · **PIC:** Oatse · **Branch:** `HRIS/Oatse/Linux-Windows` (develop)
> **Status:** Selesai (tahap 1–7, 2026-12-23): develop `eca3eb6e`, CI `51288982574` hijau; belum staging.

HR memasukkan file Google Form tenaga vendor tanpa departemen, NIP, atau status kepegawaian, lalu melihat, mengoreksi,
dan menonaktifkannya. Data ini **hanya pendataan**: tanpa bagan, absensi, cuti, penilaian, payroll, atau akun.

Dokumen: [design.md](design.md) · [log.md](log.md). Induk: [PROGRESS](../../PROGRESS.md). Terkait:
[import-karyawan](../import-karyawan/README.md), [iam](../iam/README.md) (IAM-D6), [onboarding](../onboarding/README.md) (ONB-D13).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai.

- [x] 1. Dokumen fitur + penanda IAM-D6 / ONB-D13
- [x] 2. Skema (`vendors`, `external_workers`, `external_worker_files`) + aturan import shared
- [x] 3. API `external-worker`, izin, audit, kunci NIK dua arah
- [x] 4. Layar: daftar, detail, form, mode import
  - [x] Screenshot kartu mode, pratinjau, dan daftar disetujui pengguna (2026-12-23)
- [x] 5. Berkas Drive (KTP, foto) + detail bergaya detail karyawan (tambahan 2026-12-23, EXT-D10)
- [x] 6. Tutup pintu lama Vendor/Outsourcing di tabel karyawan ([design §6](design.md#6-pintu-lama))
- [x] 7. Uji akhir + uji file asli di DB lokal
- [ ] Saat rilis staging (wajib, belum pernah diuji): unggah KTP/foto dari browser ke Storage sungguhan, dan ambil berkas dari Google Drive sungguhan.
- [ ] Sebelum rilis: SELECT jumlah karyawan berkategori eksternal di setiap lingkungan. Staging 0 (2026-12-23, menurut supervisor); lokal 10 (dibiarkan); **produksi belum dicek**. Bila > 0 di sana, berhenti dan lapor.

Tahap 3–6 dirilis **bersama**, supaya data tidak tersebar di dua tempat.

## Keputusan

| ID | Keputusan |
|---|---|
| <a id="ext-d1"></a>EXT-D1 | **Satu halaman Import** `/personal/import`: kartu mode **Karyawan internal** / **Vendor / Outsourcing** di atas kotak unggah. Tombol Import dari daftar eksternal langsung memilih mode yang benar. Ganti mode setelah ada isian minta konfirmasi. (pengguna, 2026-12-23) |
| <a id="ext-d2"></a>EXT-D2 | **Master Vendor** supaya beda ejaan tidak menjadi dua vendor. Vendor baru dibuat saat Simpan setelah HR melihat "akan dibuat baru"; vendor mirip wajib dipilih HR, tidak pernah digabung otomatis. (pengguna + supervisor) |
| <a id="ext-d3"></a>EXT-D3 | **Tanpa departemen dan bagan**; hanya pendataan. (pengguna) |
| <a id="ext-d4"></a>EXT-D4 | **NIK bermasalah menahan baris itu saja**; bisa diketik ulang di Pratinjau. (pengguna) |
| <a id="ext-d5"></a>EXT-D5 | **Tabel terpisah** dari karyawan, dengan daftar, detail, dan ubah sendiri. Tabel di skema Postgres `employee`, modul API `external-worker`. (pengguna + supervisor) |
| <a id="ext-d6"></a>EXT-D6 | Wajib: **nama, NIK, perusahaan vendor, jabatan, tanggal masuk**; lainnya opsional. Outsourcing sementara memakai aturan yang sama. (pengguna) |
| <a id="ext-d7"></a>EXT-D7 | **Pintu lama ditutup**: Vendor/Outsourcing tidak bisa lagi dicatat sebagai karyawan, dan satu orang hanya aktif di satu tempat. Mengganti sebagian IAM-D6 (Ubah Status/impor ke eksternal) dan ONB-D13 ("dibuat lewat Tambah karyawan/impor"). Gerbang akses IAM-D6 tetap. (pengguna) |
| <a id="ext-d8"></a>EXT-D8 | Import hanya **CREATE / SKIP / HOLD**, tidak memperbarui data lama; koreksi lewat Ubah. Satu baris per orang, pindah vendor/PT lewat **Pindahkan** (tanggal + alasan, audit). (supervisor) |
| <a id="ext-d9"></a>EXT-D9 | Satu tabel berkas = antrean Drive sekaligus berkas akhir; tanpa `ImportJob`, `claim_token`, dan `source_sha256`. (supervisor) |
| <a id="ext-d10"></a>EXT-D10 | **Detail tenaga eksternal = detail karyawan dengan tab dan data seperlunya**: Kepegawaian · Data Pribadi · Dokumen (KTP), foto di header. Presentasi dipakai bersama, datanya tetap terpisah. (pengguna; rincian supervisor, 2026-12-23) |

## Terbuka

- **EXT-OD1** Retensi KTP orang nonaktif. Sampai diputuskan, tidak ada penghapusan otomatis.
- **EXT-OD3** Batasi pengambilan berkas ke folder Drive tertentu? Sekarang HR yang boleh import bisa mengambil file mana pun yang dibagikan ke akun HRIS asal tahu ID-nya, sama seperti import karyawan (D-060). Pembatasan butuh daftar folder di konfigurasi.
- **EXT-OD2** Aturan final Outsourcing menunggu contoh datanya.

## Bukan cakupan

Halaman kelola/gabung/ganti nama vendor, ekspor, laporan khusus, riwayat penugasan, versi dokumen, template Excel eksternal,
pemindahan otomatis internal ↔ eksternal, app mobile.
