# Desain — Tenaga Eksternal

Keputusan: [README](README.md#keputusan).

## 1. Data (skema `employee`, migrasi hanya menambah)

- `vendors`: `name`, `normalized_name` UNIQUE (huruf besar, tanda baca dibuang, spasi dirapikan; PT/CV dipertahankan).
- `external_workers`: jenis, vendor, PT grup tempat bertugas, nama, NIK (UNIQUE, 16 digit), jabatan (teks), tanggal masuk,
  aktif, tanggal selesai + catatan, data pribadi/alamat/kontak darurat opsional. CHECK: NIK 16 digit; selesai ≥ masuk;
  nonaktif ⇒ tanggal selesai terisi.
- `external_worker_files`: UNIQUE(orang, jenis KTP/PHOTO), ID Drive, status `ImportAttachmentStatus`, alasan, klaim, path.
  Penyelesaian hanya berhasil bila status masih `PROCESSING` dan `claimed_at` sama dengan saat klaim (klaim ulang baru
  boleh setelah 5 menit, jadi nilainya pasti berbeda).

## 2. Hasil import per baris

| Kondisi | Hasil |
|---|---|
| 5 isian wajib sah, NIK belum terdaftar | CREATE |
| NIK + vendor + PT + jenis sama, aktif | SKIP; isi berbeda → sebut nama field saja |
| NIK terdaftar, vendor/PT/jenis berbeda atau nonaktif | HOLD → Pindahkan / Aktifkan kembali |
| NIK milik karyawan internal aktif | HOLD |
| NIK kosong, bukan 16 digit, atau sel bertipe angka | HOLD "ketik ulang NIK dari KTP" |
| NIK berulang: identik / bertentangan | baris pertama diproses, sisanya SKIP / seluruh kelompok HOLD |
| Isian wajib lain kosong/tidak sah | HOLD |

- Peringatan tanpa menahan: NIK tidak cocok dengan tanggal lahir/jenis kelamin; isian opsional tidak sah (dikosongkan).
- Pemilik NIK di luar cakupan → "NIK sudah terdaftar. Hubungi Super Admin.", tanpa nama/PT/vendor.
- Kode memakai ulang `ImportFieldKey` (`companyCode` = vendor, `positionName` = jabatan), tetapi nilai vendor tidak pernah
  masuk `parseCompanyCode` atau master PT/jabatan. Di layar, pesan, dan unduhan: "Perusahaan vendor" dan "Jabatan".
- Kolom "Nama" tepat di kiri "Hubungan" = kontak darurat, hanya di mode ini dan bila nama pekerja sudah terpetakan.
- Profil pemetaan tersimpan tidak dibaca/ditulis. Hasil per baris tidak disimpan (tertulis di layar).

## 3. Satu orang aktif di satu tempat

"Internal aktif" = `isActive && onboardingStatus = APPROVED`. Karyawan tanpa NIK tidak bisa dideteksi.

**Urutan kunci di semua jalur: baris orang (urut id) → NIK (`pg_advisory_xact_lock`, tanpa duplikat, urut).** Sesudah
terkunci, kedua tabel dibaca ulang dengan `tx` yang sama.

- Sisi internal memeriksa **setelah menulis, sebelum commit** (`assertNotActiveExternal`): tulis → kunci NIK → baca sisi
  eksternal; bentrok = 422 dan transaksi batal. Bukan 409, karena jalur Setujui onboarding menimpa pesan 409.
- Import internal mengunci baris karyawan sasaran dulu, baru semua NIK. Mengunci NIK dulu bisa deadlock dengan jalur ubah.
- Import eksternal hanya membuat baris baru, jadi cukup mengunci NIK.
- Ubah profil oleh HR dan persetujuan pengajuan data ikut mengunci baris karyawan; tanpa itu bisa balapan dengan
  Aktifkan kembali.

Penulis NIK internal: tambah, ubah oleh HR, import buat/perbarui, wizard, setujui pengajuan. Aktivasi: aktifkan kembali,
setujui onboarding. Eksternal: tambah, import, ubah NIK, aktifkan kembali.

## 4. Izin

| Aktor | Akses |
|---|---|
| SUPER_ADMIN | Semua |
| HR_ADMIN | PT dalam cakupan, semua endpoint |
| HR_PERSONNEL | Lihat data kerja di PT-nya; tanpa NIK, kontak, alamat, berkas, aksi |
| MANAGER / EMPLOYEE | Tidak ada |

- Tambah/import/ubah NIK: `employee.personal.write`. Tanpa `employee.personal.read`, data pribadi tidak dikirim dan
  pencarian NIK tidak diproses.
- KTP: `employee.documents.read/write`; tanpa write, orang tersimpan tanpa KTP dan ID Drive-nya tidak disimpan.
- IAM-D3 tidak berlaku (tanpa lokasi kerja). Audit isian sensitif hanya nama field. NIK, alamat, dan tautan Drive tidak
  masuk log atau pesan error.

## 5. Berkas

`POST /files/process` mengambil beberapa berkas per panggilan (±8 detik); layar mengulang sampai antrean habis. Izin dan
cakupan PT dihitung ulang di setiap panggilan, jadi tanpa izin dokumen hanya foto yang diambil. Unggahan HR membatalkan
klaim yang sedang berjalan. Membuka KTP diaudit; foto tampil di header lewat tautan 5 menit tanpa audit, sama seperti
foto karyawan.

Ganti berkas: unggah objek baru → simpan DB → hapus objek lama. Path `external/<id>/` di bucket yang ada.
`onboarding-maintenance` hanya menghapus path yang tercatat di baris calon, jadi tidak menyentuh prefix ini.

Gambar dari Drive dibatasi 25 MP (KTP) / 16 MP (foto) dari header sebelum didekode. Berkas yang tiga kali memutus
pemrosesnya menjadi gagal dan tidak dicoba lagi sampai HR menekan Ambil ulang.

## 6. Pintu lama

Semua ditolak di server dengan "Vendor/Outsourcing dicatat di Tenaga Kerja Eksternal, bukan sebagai karyawan."
(`EXTERNAL_NOT_EMPLOYEE_MESSAGE`):

| Pintu | Penjaga |
|---|---|
| Tambah karyawan, Ubah Status | `assertRefs` |
| Aktifkan kembali, termasuk dengan status lama yang tidak dikirim | `reactivateEmployee` |
| Import karyawan: kolom, status bawaan, pilihan per baris | isu baris `STATUS_EXTERNAL`; status tujuan dibaca ulang saat simpan |
| Master Data: pasang kategori, ubah kategori status eksternal lama, jadikan tujuan gabung | `assertNotExternal` |
| Pilihan status di web dan template import | `GET /master-data` tidak memuatnya |
| Seed | status dan karyawan contoh eksternal dihapus dari seed |

Karyawan eksternal lama tetap terbaca dan bisa dipindah satu per satu ke status internal. Baris import dengan status
Vendor/Outsourcing ditolak juga untuk karyawan eksternal lama; kosongkan kolom statusnya untuk memperbarui data lain.
Kode yang menonaktifkan akun saat status menjadi eksternal dihapus karena jalannya sudah tidak ada; gerbang IAM-D6 tetap.
