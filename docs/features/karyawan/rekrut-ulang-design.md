# Desain rekrut ulang & pindah PT (P5) — EMP-D10, DISETUJUI (implementasi menunggu)

- **Status:** **disetujui** 2026-12-07 — KUTIPAN PENGGUNA 09:5x WIB (lewat supervisor-2d): "3. setuju semua rekomendasi." → R1–R7 = rekomendasi di §7 (R6 diputus bersama Mat). Implementasi B1/B2 **belum** dikerjakan: masuk Backlog; B1 menyentuh modul Mat dan dibicarakan dengannya dulu. Ditulis 2026-12-07 (Paket 3 audit PM).
- **Sumber:** audit PM T10 (`QA/2026-11-23-audit-personal-management/LAPORAN.md` §T10, §5 P5); jawaban pengguna 2026-12-07 09:28 WIB: gabungkan opsi a (SA aktifkan + pindah) dan c (nanti, dirancang benar) dengan prinsip
  > *One person can have multiple employment periods, but should have one persistent identity within the same identity domain.*

## 1. Masalah

NIK KTP (`employee_personal.ktp_number`), NIP, email kantor, dan email pribadi unik di seluruh sistem (`prisma/schema/employee.prisma:233-235`, `:379`). Mantan karyawan PT A yang direkrut PT B tidak bisa ditambahkan (409). HR PT B tidak bisa melihat data lamanya (di luar cakupan PT, D-040), jadi buntu tanpa SA. Sejak Paket 3, pesan 409 sudah menjelaskan jalannya (T10). Alurnya sendiri belum ada.

## 2. Keadaan sekarang (yang bisa dipakai ulang)

| Yang ada | Di mana | Catatan |
|---|---|---|
| Satu baris `employee.employees` = orang + kepegawaian saat ini (PT, NIP, tanggal masuk/keluar, status, jabatan) | `employee.prisma` `Employee` | identitas & periode kerja melebur |
| Aktifkan kembali karyawan nonaktif (HR dalam cakupan / SA) | `employee.service.ts` `reactivateEmployee` | tanggal masuk lama tetap; tidak ada periode baru |
| Riwayat jabatan mencatat mutasi PT (`from_company_id`/`to_company_id`) | `EmploymentHistory` | sudah ada jejak pindah PT |
| Riwayat perubahan field (EMP-D5) | `employee_field_changes` | ikut baris karyawan |
| FK `employee_id` di modul lain | attendance 32, employee 45, leave 11, approval 7, contract 7, asset 6, discipline 5, payroll 4, iam 3 (jumlah kemunculan di skema) | semua menunjuk baris karyawan |
| Akun login 1:1 karyawan (`iam.accounts.employee_id` unik) | `iam.prisma` | |

## 3. Domain identitas

Usulan: **seluruh PT di HRIS ini (grup Arthasia) = satu domain identitas.** Satu NIK KTP = satu orang di seluruh grup. Tidak ada NIK kembar walau orangnya nonaktif. Opsi b (NIK boleh kembar) ditolak karena melanggar prinsip pengguna.

## 4. Opsi

### Opsi A — Pisah tabel identitas orang (`employee.persons`) dari periode kerja (`employee.employees`)

- `persons`: NIK KTP (unik), nama, jenis kelamin, tempat/tanggal lahir, email pribadi (unik), data personal (KK, alamat, agama, NPWP, BPJS), keluarga, pendidikan, pelatihan, rekening.
- `employees` menjadi **periode kerja**: `person_id` (FK), PT, NIP (unik), email kantor, tanggal masuk/keluar, status, jabatan, atasan, lokasi, homebase. Rekrut ulang = baris `employees` baru dengan `person_id` yang sama.
- **Migrasi:** besar. Tabel personal/keluarga/pendidikan/pelatihan/rekening/dokumen pribadi pindah FK ke `persons`, dengan backfill 1 person per karyawan. Semua query yang membaca data pribadi lewat karyawan (detail, wizard onboarding, import, ekspor, laporan, data-change) ditulis ulang.
- **Keunikan:** NIK & email pribadi di `persons`, NIP & email kantor di `employees` (NIP lama tetap milik periode lama).
- **Cakupan PT:** alami. HR PT B melihat periode PT B + identitas orangnya. Periode PT A (absen, SP, slip, kontrak) tetap di luar cakupan.
- **Modul lain (Mat: TM/cuti/payroll):** FK tetap ke `employees` (= periode). Saldo cuti, roster, absen, dan slip otomatis terpisah per periode. Akun IAM perlu pindah ke `person_id` (satu login) atau "periode aktif".
- **Kelebihan:** paling sesuai prinsip; riwayat utuh dan terpisah per periode.
- **Kekurangan:** ukuran L–XL, menyentuh hampir semua jalur employee + IAM, berisiko untuk MVP Rilis 1.

### Opsi B — Baris karyawan tetap = orang, tambah tabel `employee.employment_periods`

- `employment_periods`: `employee_id`, PT, NIP (unik di tabel periode), tanggal masuk/keluar, alasan keluar, status kepegawaian awal. Kolom `employees.company_id/employee_number/join_date/end_date` = **periode berjalan** (turunan, seperti homebase EMP-D6).
- Rekrut ulang / pindah PT = **SA** menutup periode lama (bila masih terbuka) dan membuka periode baru di PT B (NIP baru, tanggal masuk baru), lalu karyawan aktif lagi. Identitas, data pribadi, dokumen, dan akun login dipakai ulang.
- **Migrasi:** kecil–sedang. Tabel baru + backfill 1 periode per karyawan; kolom lama tetap.
- **Keunikan:** NIK & email tetap unik global (sudah begitu). NIP unik di seluruh periode (NIP lama tidak dipakai ulang).
- **Cakupan PT:** perlu aturan baru. Data **per periode** (riwayat jabatan, SP, kontrak, absen, cuti, slip, aset) milik PT lama harus disaring menurut PT/tanggal periode supaya HR PT B tidak melihatnya. Data identitas/pribadi terlihat oleh HR PT B (memang dibutuhkan).
- **Modul lain (Mat):** FK tetap `employee_id`, tetapi baris lintas periode bercampur:
  - Cuti: saldo & akrual harus memakai tanggal masuk periode berjalan, dan saldo lama ditutup saat keluar.
  - Absen/roster: keanggotaan crew & roster berakhir saat keluar (sudah sebagian EMP-D8). Rekap per PT difilter tanggal periode.
  - Payroll: slip per PT, sudah ber-`company`/periode bulan.
  - Approval: request lama tetap milik PT lama.
- **Kelebihan:** sesuai prinsip (satu identitas = satu baris; banyak periode). Bisa dipotong bertahap. Tidak memindah data pribadi.
- **Kekurangan:** penyaringan "data per periode" harus diterapkan per modul. Bila terlewat, data PT lama bocor ke HR PT baru.

### Opsi C — Hanya SA aktifkan + ubah PT (tanpa tabel periode)

Pakai `reactivateEmployee` + ubah `company_id` oleh SA, dengan mutasi tercatat di `EmploymentHistory`. Paling kecil (S), tetapi tanggal masuk/NIP lama tertimpa dan periode tidak terlihat sebagai periode. Hanya cocok sebagai **jalan sementara** (dan memang itulah yang diarahkan pesan 409 T10 sekarang).

## 5. Rekomendasi

**Opsi B, bertahap:**
- **B0** (sekarang, sudah jalan): pesan 409 T10 mengarahkan ke SA; SA memakai Aktifkan kembali (+ ubah PT bila perlu) sebagai jalan sementara.
- **B1:**
  - Tabel `employment_periods` + backfill.
  - Aksi SA **Rekrut ulang / pindah PT**: tutup periode, buka periode baru, NIP baru, tanggal masuk baru, akun dipakai ulang, audit.
  - HR PT B dapat **mengajukan** rekrut ulang dari form tambah karyawan saat NIK bentrok. Ia tidak melihat data PT lama sebelum SA menyetujui.
- **B2:** penyaringan data per periode di modul yang menampilkan riwayat (employee riwayat/SP/kontrak/aset; TM/cuti/payroll dengan Mat).

Alasan: Opsi A paling bersih tetapi terlalu besar untuk MVP Rilis 1. Opsi B memenuhi prinsip "satu identitas, banyak periode" tanpa memindah data pribadi, dan tiap tahapnya bisa dirilis sendiri. Bila nanti grup memerlukan identitas lintas sistem, B bisa dinaikkan ke A (`persons` = baris karyawan sekarang).

## 6. Dampak ke modul Mat (TM, cuti, payroll)

| Modul | Dampak B1/B2 |
|---|---|
| leave | akrual/hak cuti dari `join_date` periode berjalan; saldo periode lama tidak terbawa (perlu keputusan); laporan cuti difilter periode |
| attendance | roster/crew/absen PT lama tidak tampil di PT baru (filter tanggal ≥ mulai periode); `NO_ROSTER` mengikuti crew PT baru |
| payroll | slip sudah per PT; pastikan tidak menampilkan slip PT lama ke HR PT baru |
| approval | request lama milik PT lama; antrean HR PT baru tidak melihatnya |

## 7. Pertanyaan (dijawab 2026-12-07: semua sesuai rekomendasi)

| # | Pertanyaan | Rekomendasi (= keputusan 2026-12-07) |
|---|---|---|
| R1 | Domain identitas = seluruh PT di HRIS (grup)? | Ya |
| R2 | Opsi A, B, atau C sebagai tujuan? | B bertahap (B0 sekarang) |
| R3 | Rekrut ulang: NIP baru per periode, atau NIP lama dipakai lagi? | NIP baru per PT; NIP lama tersimpan di periode lama |
| R4 | Siapa memicu? SA saja, atau HR PT baru mengajukan lalu SA menyetujui? | HR mengajukan, SA menyetujui |
| R5 | HR PT baru boleh melihat data periode lama (riwayat jabatan, SP, kontrak, absen)? | Tidak; hanya identitas + data pribadi. Periode lama hanya untuk SA |
| R6 | Saldo cuti & masa kerja saat rekrut ulang: mulai dari nol? | Mulai nol (keputusan bersama Mat) |
| R7 | Akun login lama dipakai lagi (satu orang, satu login)? | Ya, diaktifkan kembali |
