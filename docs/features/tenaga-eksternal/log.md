# Log — Tenaga Eksternal

Terbaru di atas. Format: Dikerjakan · Keputusan · Verifikasi · Masalah/catatan.

### 2026-12-23 — Pindahkan tidak menerima tanggal setelah hari ini (Oatse)

- **Dikerjakan:** PT dan hak akses KTP berubah saat Pindahkan disimpan, jadi tanggal setelah hari ini (WIB) ditolak di skema bersama: API 400, form menampilkan pesan di isian tanggal.

### 2026-12-23 — Tahap 6–7: pintu lama ditutup dan uji akhir (Oatse)

- **Push:** develop `eca3eb6e`, CI `51288982574` hijau (API 2.384 ✔, 0 ✘). Dua test cuti yang gagal di DB lokal lulus di CI (DB kosong). Celah batas piksel lewat BMP ditutup di `7ff17be6`.
- **Dikerjakan:** semua jalan memberi karyawan status Outsourcing/Vendor ditolak di server ([design §6](design.md#6-pintu-lama)); pilihan statusnya hilang dari web, template import, seed, dan `seed-dashboard-demo.ts`; pesan onboarding tidak lagi menyuruh memakai jalan yang tertutup. Batas piksel dan batas tiga kali percobaan untuk berkas Drive. Perapian: kunci NIK satu perintah, antrean dihitung di DB, tabel pratinjau tidak dihitung ulang tiap pindah sel, pengambilan berkas mencoba lagi sendiri saat server sibuk.
- **Test lama yang maksudnya diubah:** `iam/external-no-access` "Ubah Status ke eksternal" (3 test → ditolak); `employee/import` "ONB-D13: impor … tetap menerima" dan "IAM-D6 impor yang mengubah status" (2 test → baris ditolak); `import-chart-holder` "IAM-D6: pemegang bagan ber-akun Super Admin" (kode isu); web `employee-status-actions` "pindah ke Vendor memperingatkan" (→ harus pilih status internal). Test gerbang akses IAM-D6 tidak berubah.
- **Verifikasi:** typecheck, lint, boundaries, `db:check`, build ✔; shared 675 ✔, web 975 ✔ (1 dilewati), API 2.375 ✔ dan 2 ✘ (cuti, lihat Tahap 4; CI di `4d6c64eb` hijau dan kode cuti tidak berubah). API dijalankan empat bagian bersamaan: 6 test yang menghitung data seluruh DB sempat gagal dan lulus saat berkasnya dijalankan sendiri.
- **File asli (DB lokal, hitungan saja, data sudah dihapus):** 12 baris → 11 dibuat, 1 ditahan, 1 peringatan, 1 vendor; import ulang 0 dibuat; NIK dikoreksi → 12 orang, 12 kontak darurat, 24 berkas antre (tidak diambil).
- **Belum diverifikasi:** Storage dan Google Drive sungguhan; jumlah karyawan eksternal di produksi.
- **Temuan (sudah ada sebelumnya, tidak diubah):** antrean lampiran import karyawan tidak punya batas piksel, batas percobaan, dan cek kepemilikan klaim seperti yang kini ada di antrean eksternal.

### 2026-12-23 — Tahap 5: berkas Drive dan detail baru (Oatse)

- **Dikerjakan:** antrean KTP/foto dari Google Drive (diambil otomatis setelah import, bisa dilanjutkan dari daftar), Ambil ulang, Ganti, Lihat; detail bergaya detail karyawan (EXT-D10) lewat `?tenaga=<id>`; tombol "Ubah kolom" di Pratinjau.
- **Diperbaiki:** sudut bawah dialog form bocor putih (`FormScreen`, dipakai semua form); kolom "Alamat Email" tampil kosong di Pemetaan mode eksternal.
- **Keputusan kecil:** pengolah berkas tetap di modul employee dan dibuka lewat `index.ts`, tidak dipindah ke `core/`.
- **Verifikasi:** API berkas 13 ✔ (dua pemroses, klaim kedaluwarsa, gagal ganti, izin), web `external-workers` 18 ✔. Detail karyawan sebelum/sesudah: 24 layar identik per piksel. Browser: 15 layar tanpa galat, Drive dan Storage palsu. Unggah dari browser ke Storage sungguhan belum diuji.

### 2026-12-23 — Tahap 4: layar web dan mode import (Oatse)

- **Dikerjakan:** daftar/detail/form eksternal pada rute lama, kartu mode di `/personal/import`, alur import eksternal di komponennya sendiri, jumlah sidebar & chip dari `/external-workers/counts` (kini bisa disaring PT). Tindak lanjut tinjauan supervisor: di pratinjau, "masih karyawan aktif" didahulukan dari "Aktifkan kembali"; jalur wizard ikut test balapan.
- **Keputusan kecil:** menu dan daftar eksternal tidak tampil untuk Manager (API memang menolaknya). Kolom "NIK" yang isinya tidak rapi dibaca sebagai No. KTP, bukan NIP.
- **Verifikasi:** web 966 ✔ (1 dilewati), shared 675 ✔, balapan NIK 18 ✔, izin + import 27 ✔, typecheck, Biome, boundaries ✔. Browser: 18 layar, 1440/977/390 px, tanpa galat halaman; API lokal, token uji, storage palsu, data sintetis yang sudah dibersihkan.
- **Masalah (di luar fitur ini, tidak diubah):** dua test cuti gagal di DB lokal, juga di `f4cf79b7`: `time-management/leave.test.ts` "jenis bawaan membawa keterangan & berkas…" (`documentRequiredAfterDays` izin duka `null`, seharusnya 0) dan `quick-report.test.ts` "hari ke-7: diputus otomatis…" (dapat `SAKIT`, seharusnya `CUTI_TAHUNAN`). Dugaan: master jenis cuti di DB lokal sudah berubah dari bawaan. Bila CI dengan DB bersih ikut gagal, selesaikan sebelum push.

### 2026-12-23 — Tahap 3: API, izin, kunci NIK (Oatse)

- **Dikerjakan:** modul `external-worker`, penjaga NIK di semua jalur karyawan, tiga rute baca masuk daftar izin HR Kepegawaian.
- **Verifikasi:** izin/aksi 16 ✔, import 11 ✔, balapan NIK 17 ✔ (kunci dimatikan → 5 jalur gagal, jadi test-nya menangkap balapan). Regresi API dijalankan per bagian: lulus kecuali 2 test cuti (`quick-report`, `leave`) yang juga gagal di `f4cf79b7` karena isi DB lokal.
- **Catatan:** daftar vendor terlihat oleh semua HR (nama perusahaan, bukan data orang), supaya tidak ada vendor dobel antar-PT.

### 2026-12-23 — Tahap 2: skema dan aturan import (Oatse)

- **Dikerjakan:** migrasi `20261223070454_external_workers` (lokal); shared `import/external.ts`.
- **Verifikasi:** shared 674 ✔, constraint 4 ✔, typecheck, boundaries, `db:check` ✔. File asli (hitungan saja): 12 baris, 1 ditahan (NIK sel angka), 1 peringatan, 1 vendor, 12 kontak darurat.
- **Catatan:** Storage lokal mengarah ke Supabase staging, jadi KTP/foto asli tidak diproses; berkas diuji dengan data sintetis dan storage tiruan.

### 2026-12-23 — Rencana dan dokumen (Oatse)

- **Dikerjakan:** README, design, log; penanda di IAM-D6 dan ONB-D13; indeks PLAN §8, PROGRESS, peta dokumen.
- **Keputusan:** EXT-D1–D9 (pengguna lewat dialog supervisor; rencana disetujui supervisor atas nama pengguna).
- **Verifikasi:** hanya dokumen; belum ada kode.
- **Catatan:** urutan kunci NIK berbeda dari serah-terima (design §3). DB lokal berisi 11 karyawan berkategori eksternal (dibuat 2026-11-25 s.d. 2026-12-22), dibiarkan apa adanya.
