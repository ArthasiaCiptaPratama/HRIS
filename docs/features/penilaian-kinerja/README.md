# Penilaian Kinerja

> **Kode prefix:** `PK` · **PIC:** Mat · **Branch:** `HRIS/Mat/Mac` · **Saklar `FEATURES`:** `appraisal` (= `import.meta.env.DEV`)
> **Status:** halaman HR (T3a) memakai API sungguhan di `HRIS/Mat/Mac` (2026-12-28; prototipe localStorage dihapus). **Fitur penuh masuk cakupan (PK-D8, 2026-12-10)**; rancangan skema/API revisi 2 ([rancangan-skema-api.md](rancangan-skema-api.md)) lolos review Oatse (2026-12-10). **T1 selesai di DB lokal:** skema `appraisal` + migrasi `20261210092249_pk_appraisals` (belum di staging; masuk setelah 18 Des lewat Oatse). **T2a (API inti)** di `HRIS/Mat/Mac`; route `/api/v1/appraisals` tanpa saklar API. **T3b (antrean Penilai/Superior di portal)** 2026-12-28. **T3c (hasil karyawan di portal)** 2026-12-29. **T2b sisi API dan sisi web** 2026-12-29. Sisa T2b: mencocokkan tata letak PDF dengan scan formulir kertas. Tidak tampil di staging/produksi.

Penilaian kinerja karyawan berdasarkan dua formulir kertas ACP (RDA-FRM-HMC-06 Rev 00: Grade 1&2 dan Grade 3). Menu: Personal Management › Pengelolaan Karyawan › **Penilaian Kinerja** (`/personal/penilaian-kinerja`), terlihat SUPER_ADMIN & HR_ADMIN (`access.manageEmployees`).

Dokumen fitur ini: **README** (status, checklist, keputusan) · [log.md](log.md). Induk: [PROGRESS](../../PROGRESS.md) (diperbarui oleh yang menggabungkan ke develop).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda.

### Prototipe web (riwayat; diganti halaman API di T3a, kode penyimpanan peramban dihapus)
- [x] Templat G12 (11 kriteria, maks 44) dan G3 (13 kriteria, maks 52) di kode, disalin dari formulir (`apps/web/src/features/appraisal/templates.ts`)
- [x] Hitung total, persen (2 desimal setengah-naik, bilangan bulat), predikat dari total, kelengkapan, templat dari grade, periode, duplikat (`scoring.ts`)
- [x] Penyimpanan localStorage `hris.appraisalPrototype.v1`, divalidasi Zod saat dibaca (`storage.ts`)
- [x] Daftar (karyawan, periode, templat, total/maks, persen, predikat, cari nama), tambah/ubah, hapus dengan dialog konfirmasi
- [x] Pilih karyawan dari data HRIS (API karyawan yang sudah ada); Jabatan, Grade, Divisi terisi otomatis dan baca-saja
- [x] Penilai = atasan langsung, Superior = atasan penilai (otomatis; bisa diganti lewat daftar karyawan)
- [x] Saklar dev-only: saat mati, menu dan rute tidak ada sama sekali (bukan "Segera")
- [x] Test web: `tests/appraisal-scoring.test.ts`, `tests/appraisal-page.test.tsx`

### Rancangan fitur penuh
- [x] Rancangan skema/API revisi 1 (CRUD HR) untuk review Oatse (480c861f)
- [x] Rancangan revisi 2 sesuai review Oatse (1)–(8) + poin kecil: state machine, riwayat & revisi, akses berbasis snapshot, reassign, draf massal, notifikasi, PDF, rekap & Excel
- [x] Ratifikasi cakupan dicatat: PK-D8 di sini, `docs/decisions.md`, PLAN §1.3
- [x] Review Oatse atas revisi 2 (2026-12-10): semua poin ditutup; PK-OD20/23/26 → PK-D13–D15; tambahan N1 (kunci baris simpan Penilai, rancangan §2.2) + backlog T2a N2–N5
- [ ] Jawaban PK-OD lain yang masih terbuka (tabel di bawah); sementara dipakai rekomendasinya

### Pekerjaan setelah rancangan disetujui (urutan [rancangan §19](rancangan-skema-api.md#19-urutan-kerja-setelah-disetujui))
- [x] T1 skema `appraisal` (4 enum, `appraisals`, `appraisal_scores`, `appraisal_events`) + satu migrasi aditif `20261210092249_pk_appraisals` di DB lokal + test CHECK `apps/api/tests/integration/appraisal/appraisal-checks.test.ts`
- [~] T2a shared + API inti: policy (TDD), CRUD draf, draf massal per PT per periode, state machine (kirim, ajukan, setujui, tolak, buka ulang, ganti penilai/superior, hapus), riwayat, antrean
  - [x] N1 kunci baris bersyarat di setiap PATCH Penilai/HR + test balapan (PATCH vs submit/reassign/delete) — [rancangan §2.2](rancangan-skema-api.md#n1). semua sungguhan di Postgres (`appraisals.test.ts`): vs submit 2026-12-14; vs reassign penilai dan vs DELETE 2026-12-28
  - [x] N2 `needsReassignment` dihitung di SQL supaya total paginasi benar (`appraisal.repository.ts` `list`; test total + halaman 2026-12-28)
  - [x] N3 HR yang reassign tidak bisa menunjuk dirinya sebagai Superior (422), atau minimal teraudit; diperluas di backlog (4)
  - [x] N4 karyawan yang dinonaktifkan di tengah alur tetap berjalan, dengan lencana di daftar HR (API: `employeeInactive`; tampilan lencana = T3a)
  - [x] N5 draf massal ≤ 200 per permintaan (`APPRAISAL_BULK_MAX`, 422 di atasnya)
  - [x] Sapuan semua kombinasi persen vs `@hris/shared` di `appraisal-checks.test.ts` (§12) — review Oatse T1 (3)
  - [x] Review Oatse T1 (1): calon onboarding & karyawan nonaktif ditolak 422 sebagai karyawan/penilai/superior (buat, draf massal, PATCH, ganti orang); skrip `seed-qa-tahap-g`, `seed-dashboard-demo`, `import-org-local` menghapus appraisal sebelum karyawan (FK RESTRICT); test `appraisal-people.test.ts`
  - [x] Review Oatse T1 (2): rating = pita predikat per templat dijaga service (dihitung `computeResult` saat SUBMIT) + sapuan semua total di `appraisal-flow.service.test.ts`
  - [x] Review Oatse T1 (4): develop `cd821627` (ONB W3) di-merge ke `HRIS/Mat/Mac`
  - [x] Review Oatse T2a (1) (2026-12-14): reassign hanya mewajibkan orang yang **diganti** aktif + berakun (`appraisal.service.ts` `reassign`); sebelumnya penilaian di AWAITING_SUPERIOR dengan penilai & superior nonaktif macet permanen. Peran yang tidak diganti tetap ditandai `needsReassignment`, dan SUBMIT tetap 422 sampai semuanya siap (OD-1 Mat: hanya orang yang diganti)
  - [x] Review Oatse T2a (2) (2026-12-14): `apps/api/tests/integration/appraisal/appraisals.test.ts` lewat HTTP: karyawan tidak melihat draf/dibuka ulang (daftar + detail), MANAGER bukan penilai/HR PT lain/HR_PERSONNEL 404, cakupan daftar + `my-tasks`, reassign tidak macet, dan **balapan sungguhan di Postgres** PATCH skor vs submit (urutan dipaksa lewat kunci baris; PATCH 409, skor tidak berubah). Balapan PATCH vs reassign/DELETE menyusul 2026-12-28 (N1)
  - [ ] Backlog T2b dari review Oatse T2a (boleh menyusul):
    - [x] (3) `updateIfCurrent` ikut mencocokkan `updatedAt`: ganti superior membatalkan PATCH penilai dan 2 autosave paralel saling 409. **Selesai 2026-12-28:** simpan Penilai (`AWAITING_APPRAISER`) mencocokkan `updatedAt` hanya bila `expectedUpdatedAt` dikirim; transisi, reassign, dan PATCH draf HR tetap mencocokkannya (superior/susunan orang tidak ada di syarat lain)
    - [x] (4) N3 konsisten: HR tidak boleh menunjuk dirinya sebagai penilai/superior juga lewat create, PATCH DRAFT, dan override draf massal (422; reassign kini juga untuk penilai). **Selesai 2026-12-28.** Penilai/superior **bawaan** dari struktur atasan yang kebetulan HR pelaksana tetap diterima (dikonfirmasi Oatse 2026-12-29, PK-D23)
    - [x] (5) Draf massal: error selain P2002 di tengah menghentikan sisanya, tetapi yang sudah commit tetap tercatat di audit `bulk_create` (`incomplete: true`) dan Penilainya diberi tahu; respons tetap error, diulang = EXISTS. **Selesai 2026-12-29**
    - [ ] Pembatasan HO akun Penilai/Superior yang diubah tepat di sela cek kesiapan dan simpan bisa lolos; sesudahnya tetap ditandai `needsReassignment`
    - [ ] Form Penilai belum memberi tahu sejak awal bila Superior tidak siap (baru terlihat dari 422 saat Ajukan)
    - [ ] (6) `listPeople` cakupan HR membaca DISTINCT seluruh penilaian di tiap permintaan; awasi saat data besar
    - [x] (7) `note` berisi spasi saja dinormalkan ke `null`
    - [x] Review ulang Oatse (2026-12-14, minor): komentar `appraisal.service.ts` reassign menyebut approve ikut menolak, padahal hanya SUBMIT/SEND
    - [x] Selaraskan `rancangan-skema-api.md` §2.4 dengan OD-1: reassign hanya mewajibkan orang yang diganti siap
    - [x] Test reassign: pengganti aktif tetapi tanpa akun aktif → 422
    - [x] Isian lama Penilai setelah diganti A→B→A → 409 `APPRAISAL_STALE` (event `REASSIGN_APPRAISER` sesudah `baseUpdatedAt`); ganti Superior tetap tidak membuat basi. **Selesai 2026-12-29**
    - [x] `lockWaiters()` di test balapan disaring per sesi (pid transaksi yang diuji), supaya tidak flaky bila ada sesi lain menunggu kunci
  - [x] Review silang 2026-12-28: `expectedUpdatedAt` di aksi alur (wajib approve/reject), `EXISTS` massal tidak membocorkan id lintas PT, alasan 409 `APPRAISAL_STALE` / `APPRAISAL_PERIOD_EXISTS`. API dan web selesai (web: versi di semua dialog, isian bertahan saat sesi berakhir, cache per akun). Putaran kedua: isian tab lama setelah buka ulang/tolak → 409 (`expectedRevision` + `baseUpdatedAt`), konfirmasi Ajukan diulang bila isi berubah
- [~] T2b notifikasi per langkah, PDF RDA-FRM-HMC-06 (hanya DISETUJUI), rekap per PT per periode + ekspor Excel
  - [x] Sisi API, 2026-12-29: notifikasi (in-app + email sesuai tabel, tanpa push), `GET /appraisals/:id/pdf`, `GET /appraisal-recaps`, `GET /appraisal-recaps/export`
  - [x] Sisi web, 2026-12-29: tombol "Unduh PDF" (HR, Penilai, Superior, karyawan; mengikuti `can.pdf`), layar rekap `/personal/penilaian-kinerja/rekap` + "Unduh Excel", tombol "Buka" untuk notifikasi Penilaian Kinerja di daftar notifikasi portal
  - [x] Review silang T2b sisi API, 2026-12-29: notifikasi PK tidak dimuat di app HP, Penilai/Superior yang akunnya dibatasi HO ditolak untuk karyawan HO, hitungan notifikasi massal disaring, rekap satu snapshot, periode dan templat di audit `bulk_create`
  - [ ] Cocokkan tata letak PDF dengan scan formulir kertas (scan belum tersedia)
- [x] T3a web HR (Personal Management › Pengelolaan Karyawan › Penilaian Kinerja), 2026-12-28: daftar (cari, status, tahun, semester, templat, predikat, "perlu ganti penilai atau superior", urut, paginasi, cakupan PT), draf satu & massal, kirim, ubah draf, ganti penilai/superior, buka ulang, hapus, detail + riwayat; tombol mengikuti `can`. Rekap/Excel dan PDF dikerjakan di T2b
- [x] T3b antrean Penilai/Superior di portal (PK-D16), 2026-12-28: kartu "Perlu tindakan" di Beranda, antrean `/absen/penilaian`, form nilai Penilai dengan simpan otomatis + Ajukan, setujui/tolak Superior, alasan penolakan untuk Penilai
- [x] T3c hasil milik karyawan di portal (PK-D10, D15, D16), 2026-12-29: Portal › Profil › "Penilaian Kinerja Saya" (`scope=self`, hanya Disetujui, semua role), rincian memakai halaman portal yang sama; selama dibuka ulang hilang dari daftar dan rinciannya tidak bisa dibuka (tidak ditampilkan dari cache)
- [x] Saklar `appraisal` menggantikan `appraisalPrototype` (2026-12-28, `import.meta.env.DEV`)
- [ ] Rilis: jalur rilis tetap `false` sampai Oatse merilis (setelah 18 Des: db:deploy → API → saklar)

### Backlog (di luar rilis 1)
- [-] ~~Penyimpanan DB/API, akses MANAGER & karyawan, draf & persetujuan, cetak PDF~~ → masuk cakupan (PK-D8–PK-D11), lihat daftar di atas
- [ ] Endpoint PK di app mobile (`APP_OPERATION_IDS`) — bukan rilis 1 (PK-D12)
- [ ] Notifikasi ke HR saat penilai/superior dinonaktifkan (PK-OD22 b)
- [ ] CRUD templat dan grade 4 ke atas

## Keputusan

Prefix `PK-D1`, `PK-D2`, … Ratifikasi cakupan (PK-D8) dicatat juga di `docs/decisions.md` dan PLAN §1.3 atas permintaan Oatse (2026-12-10); indeks PLAN §8 diperbarui saat digabung ke develop. Keputusan lama tidak dihapus; yang tergantikan ditandai `(usang → PK-Dn)`.

| ID | Keputusan | Alasan / sumber |
|---|---|---|
| PK-D1 | *(usang → PK-D8)* Penilaian kinerja dibuka sebagai **prototipe** atas permintaan pengguna (PLAN §1.3 mencatatnya di luar cakupan v1). **Status: menunggu ratifikasi pemilik projek lewat Oatse** sebelum menjadi fitur sungguhan. | Permintaan pengguna |
| PK-D2 | **Templat di kode** (bukan tabel), disalin apa adanya dari formulir; tiap penilaian menyimpan `templateCode` (`G12`/`G3`) dan `templateRevision` (`RDA-FRM-HMC-06 Rev 00`). Skala 1–4, tanpa bobot. G12 = kriteria 1–9 + K3L + 5R; G3 = 1–9 + Skala Prioritas + Kepemimpinan + K3L + 5R. | Dua formulir kertas ACP |
| PK-D3 | **Rumus:** total = jumlah nilai; maks = jumlah kriteria × 4; persen = total ÷ maks × 100, dibulatkan 2 desimal setengah-naik dengan bilangan bulat (G12 33/44 = 75,00%; G3 29/52 = 55,77%). **Predikat dari TOTAL** memakai batas formulir (tidak proporsional): G12 11–20 Poor, 21–29 Average, 30–37 Good, 38–44 Excellent; G3 13–24 Poor, 25–35 Average, 36–44 Good, 45–52 Excellent. Disimpan hanya nilai per kriteria; hasil dihitung ulang saat ditampilkan. *(Rancangan revisi 2 §3.2 mengusulkan hasil disimpan, dihitung server saat diajukan; dicatat sebagai keputusan bila disetujui Oatse.)* | Formulir; keputusan pengguna |
| PK-D4 | *(usang → PK-D9, PK-D11 untuk bagian "tanpa draf, tanpa persetujuan" dan ubah langsung; periode semester + satu penilaian aktif per karyawan per periode tetap berlaku)* **Periode = semester** (Januari s/d Juni atau Juli s/d Desember) + tahun. Satu penilaian per karyawan per periode; duplikat ditolak di UI dan mengubah rekaman yang sama tidak dihitung duplikat. Simpan hanya bila semua kriteria bernilai (tanpa draf, tanpa persetujuan). | Keputusan pengguna |
| PK-D5 | **Karyawan dari data HRIS** (API karyawan yang ada). Jabatan = `position`, Grade = `grade`, Divisi = `department`, baca-saja. **Templat dari grade:** angka pertama pada nama grade, 1/2 → G12, 3 → G3; selain itu atau tanpa grade dipilih manual; boleh diganti. | Keputusan pengguna |
| PK-D6 | *(dilengkapi PK-D9: kini nilai bawaan saat HR membuat draf; Penilai/Superior di penilaian = snapshot, diganti HR lewat reassign)* **Penilai** otomatis = atasan langsung (`manager`), **Superior** = atasan penilai; jabatan keduanya dibaca dari `GET /employees/:id` (tanpa API baru). Keduanya bisa diganti lewat daftar karyawan. Catatan dan Area Pengembangan berupa teks bebas. | Keputusan pengguna |
| PK-D7 | *(usang → PK-D8, PK-D12: saklar `appraisal`, akses per peran Penilai/Superior/karyawan, data di DB)* **Saklar dev-only** `FEATURES.appraisalPrototype = import.meta.env.DEV` (Vite menjadikannya `false` di build produksi); saat mati, menu dan rute tidak terdaftar. **Akses SA & HR_ADMIN** (`access.manageEmployees`). Data hanya di peramban (localStorage), tanpa data pribadi nyata di kode/test/dok (D-042). | Keputusan pengguna |
| <a id="pk-d8"></a>PK-D8 | **Ratifikasi cakupan:** penilaian kinerja **masuk cakupan** sebagai fitur sungguhan dengan alur lengkap (keluar dari backlog PLAN §1.3). Dicatat di PLAN §1.3 dan `docs/decisions.md`. Menjawab PK-OD1. | Ratifikasi pemilik projek lewat Oatse, 2026-12-10 |
| <a id="pk-d9"></a>PK-D9 | **Alur (Q1):** HR membuat **draf per karyawan** (templat, penilai, superior) → **Penilai** (atasan langsung) mengisi skor + Catatan + Area Pengembangan lalu **mengajukan** → **Superior** menyetujui atau menolak; ditolak kembali ke Penilai. Menjawab PK-OD2 dan PK-OD8. Rincian: [rancangan §2](rancangan-skema-api.md#2-state-machine). | Jawaban pemilik projek Q1 lewat Oatse, 2026-12-10 |
| <a id="pk-d10"></a>PK-D10 | **Hasil untuk karyawan (Q2):** karyawan melihat hasil final lengkap (skor per kriteria, total, persen, predikat, Catatan, Area Pengembangan) **setelah disetujui Superior**, tanpa tanda terima. Menjawab PK-OD3. | Jawaban pemilik projek Q2 lewat Oatse, 2026-12-10 |
| <a id="pk-d11"></a>PK-D11 | **Terkunci & buka ulang (Q3):** setelah disetujui terkunci; salah isi = **HR/SA buka ulang dengan alasan wajib** (diaudit), kembali ke Penilai dengan nomor revisi +1 dan harus disetujui Superior lagi. | Jawaban pemilik projek Q3 lewat Oatse, 2026-12-10 |
| <a id="pk-d12"></a>PK-D12 | **Kanal (Q4):** Rilis 1 **web/PWA saja**; endpoint PK tidak masuk `APP_OPERATION_IDS`. Saklar `FEATURES.appraisal` menggantikan `appraisalPrototype`; jalur rilis `false` sampai Oatse merilis. | Jawaban pemilik projek Q4 lewat Oatse, 2026-12-10 |
| <a id="pk-d13"></a>PK-D13 | **Tolak wajib catatan:** Superior yang menolak wajib menulis catatan (1–2000 karakter); dijaga API (400) dan CHECK `appraisal_events_note_check`. Menjawab PK-OD20 (a). | Oatse, 2026-12-10 |
| <a id="pk-d14"></a>PK-D14 | **Notifikasi tanpa push:** semua notifikasi PK dikirim dengan `push: false` (opsi baru di `NotifyInput`, T2b), jadi tidak pernah sampai ke app HP; Rilis 1 web/PWA saja (PK-D12). Menjawab PK-OD23. | Oatse, 2026-12-10 |
| <a id="pk-d15"></a>PK-D15 | **Karyawan selama dibuka ulang:** tidak melihat hasil apa pun sampai disetujui lagi, tanpa notifikasi. Menjawab PK-OD26 (a). | Oatse, 2026-12-10 |
| <a id="pk-d16"></a>PK-D16 | **Letak UI:** Penilai/Superior bekerja di portal karyawan lewat kartu "Perlu tindakan"; hasil karyawan di Portal › Profil › "Penilaian Kinerja Saya"; halaman HR tetap di Personal Management. Menjawab PK-OD17. | Mat, 2026-12-28 |
| <a id="pk-d17"></a>PK-D17 | **Superior melihat skor hanya setelah diajukan.** Menjawab PK-OD18. | Mat, 2026-12-28 |
| <a id="pk-d18"></a>PK-D18 | **HR boleh membuat draf lalu langsung mengirim** (`sendNow`). Menjawab PK-OD14. | Mat, 2026-12-28 |
| <a id="pk-d19"></a>PK-D19 | **Hapus** hanya untuk Draf, dan Menunggu Penilai dengan alasan. Menjawab PK-OD15. | Mat, 2026-12-28 |
| <a id="pk-d20"></a>PK-D20 | **Ganti orang:** Penilai saat Menunggu Penilai; Superior juga saat Menunggu Superior. Menjawab PK-OD21. | Mat, 2026-12-28 |
| <a id="pk-d21"></a>PK-D21 | **Pengelola:** SUPER_ADMIN dan HR_ADMIN dalam cakupan PT-nya (termasuk draf massal); HR_PERSONNEL tanpa akses. Menjawab PK-OD10, PK-OD13, PK-OD19. | Mat, 2026-12-28 |
| <a id="pk-d22"></a>PK-D22 | **Penilai ≠ Superior:** keduanya wajib orang berbeda (422 di API, CHECK `appraisals_appraiser_superior_check`). Menjawab PK-OD25 (a). | Oatse, 2026-12-29 |
| <a id="pk-d23"></a>PK-D23 | **HR sebagai penilai/superior:** bila penilai/superior **bawaan** dari struktur atasan ternyata HR yang membuat penilaiannya, tetap boleh, asal PK-D22 terpenuhi dan bukan menilai diri sendiri. HR yang menunjuk dirinya sendiri secara manual tetap ditolak (422). Sesuai kode sekarang (`appraisalSelfAssignViolation`). | Oatse, 2026-12-29 |

## Keputusan terbuka

Rincian opsi & rekomendasi: [rancangan §17](rancangan-skema-api.md#17-keputusan-terbuka-pk-od). Tidak diputuskan sendiri; menunggu Oatse / pemilik projek.

**Terjawab:** PK-OD1 → PK-D8 · PK-OD2 → PK-D9 · PK-OD3 → PK-D10 · PK-OD8 → PK-D9, PK-D11 · PK-OD9 → review Oatse (7), PDF hanya DISETUJUI · PK-OD20 → PK-D13 · PK-OD23 → PK-D14 · PK-OD26 → PK-D15 · PK-OD17 → PK-D16 · PK-OD18 → PK-D17 · PK-OD14 → PK-D18 · PK-OD15 → PK-D19 · PK-OD21 → PK-D20 · PK-OD10, 13, 19 → PK-D21 · PK-OD25 → PK-D22 (dan PK-D23).

| ID | Pertanyaan | Rekomendasi |
|---|---|---|
| PK-OD4 | Data prototipe localStorage dimigrasi? | tidak |
| PK-OD5 | `companyId` snapshot vs PT sekarang | snapshot |
| PK-OD6 | Model periode | semester saja |
| PK-OD7 | Penilai/superior harus aktif + punya akun aktif saat kirim/ajukan/ganti | ya (422) |
| PK-OD11 | 422: karyawan nonaktif, menilai diri sendiri, periode belum dimulai (saat ajukan) | ya |
| PK-OD12 | HR_ADMIN tanpa grant vs grant baru | tanpa grant |
| PK-OD16 | Bentuk API antrean | `GET /appraisals?scope=…` + `GET /appraisals/my-tasks` |
| PK-OD22 | Tandai penilai/superior nonaktif | filter + lencana, dihitung saat query |
| PK-OD24 | Rekap untuk MANAGER/Superior | tidak, SA/HR saja |
| PK-OD27 | Ekspor Excel memuat Catatan/Area Pengembangan? | tidak |
