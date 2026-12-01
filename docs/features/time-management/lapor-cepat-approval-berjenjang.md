# Rancangan — Lapor cepat "Saya tidak masuk" & approval berjenjang (Tahap G)

> **Status:** rancangan 2026-11-30, **disetujui Mat 2026-11-30 sebagai dasar. Rencana kode Paket A/B disetujui 2026-11-30 (TM-D51–D58)**. Belum ada kode. Keputusan: [TM-D38–TM-D50](README.md#keputusan) (TM-D50 menunggu ratifikasi pemilik projek, D-072 tetap berlaku); pertanyaan terbuka: TM-OD1–TM-OD3 (README, "Keputusan terbuka").
> Sumber keputusan: Kata pengguna (Mat) 2026-11-30, brainstorm supervisor ronde 1–2.
> Semua bagian "Dampak ke modul" adalah **usulan teknis — diputuskan di readiness check paket**, bukan keputusan.
> Tanpa nominal rupiah di dokumen ini.

## 1. Ringkasan & non-goal

Dua paket, dibangun paralel dengan kepemilikan file terpisah:

| Paket | Isi | Pemilik file (usulan) |
|---|---|---|
| **A — Lapor cepat** | Tombol "Saya tidak masuk": karyawan melapor tanpa jenis, melengkapi alasan kemudian; hari berstatus "Menunggu alasan" (bukan Alpha); keputusan otomatis hari ke-7 | cuti (`leave`), absen (`attendance`), web TM |
| **B — Approval berjenjang** | Cuti, izin, dan lapor cepat disetujui atasan bertingkat (1–3 tingkat per divisi/unit) berurutan, HR paralel | `approval`, `organization`, pengaturan |

**Non-goal:**
- Absen, lembur, roster (`ATTENDANCE_*`, `OVERTIME`, `ROSTER_*`) tidak berubah (TM-D46).
- "Tanpa upah" hanya **data**; belum memotong gaji (menyuplai kolom "Potongan Absen" impor slip E1, [PAY-D6](../payroll/README.md), dan Fase 8 nanti).
- Larangan saldo habis (TM-D50) **belum aktif** — menunggu ratifikasi pemilik projek.
- Delegasi atasan sementara, preferensi notifikasi per akun, dan berjenjang untuk subjek lain: Backlog (bagian 10).

## 2. Alur lapor cepat

```
Karyawan tekan "Saya tidak masuk"  (≤ 7 hari setelah hari absen pertama, ≤ 7 hari per laporan, periode belum ditutup, kuota bulan ini)
        │   notifikasi: atasan berjenjang + HR PT (tanggal saja)
        ▼
  MENUNGGU ALASAN  ── hari bukan Alpha ──────────────┐
        │ karyawan melengkapi jenis + alasan + dokumen│
        ▼                                             │
   DILENGKAPI → pengajuan cuti/izin biasa             │
        ▼                                             │
  MENUNGGU KEPUTUSAN (approval berjenjang, HR paralel)│
     ├─ Disetujui → jenis pilihan karyawan            │
     ├─ Ditolak → penolak memilih konsekuensi:        │
     │      cuti tahunan (bawaan) | tanpa upah        │
     │      (alasan wajib; HR boleh mengubah, alasan wajib; diaudit)
     └─ hari ke-7 sejak laporan dibuat, belum ada alasan/keputusan
            → OTOMATIS disetujui + dipotong ◄─────────┘
Tutup Periode sebelum hari ke-7 → hasil otomatis yang sama diterapkan lebih awal
                                  (tampil di pratinjau tutup periode)
```

Pengingat hari ke-5. Jenis yang berlaku saat otomatis: pilihan karyawan (mis. sakit + surat dokter tidak memotong saldo); tanpa jenis dihitung cuti tahunan (TM-D42).

## 3. Aturan lapor cepat

| No | Aturan | TM-D |
|---|---|---|
| 1 | Laporan tanpa jenis; dilengkapi jenis (tahunan/sakit/izin) + alasan + dokumen, lalu menjadi pengajuan cuti biasa; selama menunggu alasan hari berstatus "Menunggu alasan", **bukan Alpha** | D38 |
| 2 | Lapor paling lambat 7 hari setelah hari absen pertama; satu laporan maks 7 hari; hanya selama periode absen belum ditutup | D39 |
| 3 | Kuota 2 laporan per bulan, bisa diatur SA | D40 |
| 4 | Keputusan otomatis: jendela 7 hari dihitung dari laporan dibuat; pengingat hari ke-5; hari ke-7 tanpa alasan/keputusan → disetujui + dipotong; Tutup Periode lebih awal → hasil sama diterapkan lebih awal dan tampil di pratinjau tutup | D41 |
| 5 | Jenis saat otomatis = pilihan karyawan; tanpa jenis = cuti tahunan | D42 |
| 6 | Ditolak: penolak memilih konsekuensi cuti tahunan (bawaan) atau tanpa upah; alasan wajib; HR boleh mengubah (alasan wajib); diaudit. "Tanpa upah" = data saja | D43 |
| 7 | **Lonceng (pengingat ke approver).** Per pengajuan maks 2 per hari, jarak minimal 1 jam; hanya setelah alasan diisi; ke approver yang sedang menunggu (termasuk HR bila langkah HR menunggu); in-app + FCM | D44 |
| 8 | Notifikasi saat laporan: atasan dalam rantai + HR PT, in-app + FCM, hanya tanggal (tanpa alasan/dokumen pribadi); preferensi per akun menyusul setelah Oatse setuju (Backlog) | D45 |
| 9 | Laporan ditolak: hari itu BUKAN Alpha; dicatat sebagai cuti berlabel "Potong cuti" atau "Tanpa upah" sesuai konsekuensi (TM-D43) | D55 |
| 10 | Approval dibuat hanya saat laporan dilengkapi jenis + alasan (approver belum bisa memutus sebelumnya); hari ke-7 tanpa alasan: approval dibuat lalu disetujui otomatis (`approval.auto_approve`) | D56 |
| 11 | Penarikan Alpha harian saat lapor: hanya Alpha `NO_ATTENDANCE` tanpa punch; tanggal dengan punch/status lain/surat/koreksi aktif/approval ATTENDANCE_DAY menunggu ditolak; snapshot di audit | D61 |
| 12 | Aturan rinci: kuota tetap terhitung walau dibatalkan (bulan tanggal mulai); batal hanya saat "Menunggu alasan"; pengingat hari ke-5 sekali; konsekuensi tolak bawaan potong cuti, ubah oleh penolak ≤ 24 jam / HR PT / SA selama periode terbuka; rentang ≤ 7 hari kalender, mundur ≤ 7 hari; dokumen tak terpenuhi saat otomatis → cuti tahunan; lonceng 2/hari jarak 1 jam | D62 |

Hubungan dengan aturan lama: hari "Menunggu alasan" adalah pengecualian sebagian atas [TM-D3](README.md) / [D-071](../../decisions.md#d-071) (hari kerja tanpa absen langsung Alpha); TM-D2 (notifikasi in-app saja) diperluas dengan FCM untuk kejadian ini; TM-D9 (ajukan ulang ≤ 6 bulan, hari lewat yang disetujui menggantikan Alpha) tetap.

## 4. Approval berjenjang

Cakupan: subjek `LEAVE` dan `PERMIT` (termasuk lapor cepat) saja (TM-D46).

**Membangun rantai dari bagan:**
- Jumlah tingkat atasan per divisi/unit: **1–3**, diatur SA + HR ber-grant `org.structure.manage` ([ORG-D2](../organisasi/README.md)). Melekat pada unit pengaju; kosong = mewarisi unit induk terdekat; bawaan puncak 1 (TM-D52).
- Tingkat 1 = atasan langsung (pemegang pos tepat di atas; [ORG-D9](../organisasi/README.md)); tingkat 2 = atasan dari atasan; tingkat 3 = berikutnya. Semua mengikuti rantai `managerId` (menghormati override manual; TM-D51).
- "Ditugaskan ke" otomatis dari rantai, tanpa pilih manual (TM-D48).

**Urutan & lewati:**
- Tingkat atasan memutus **berurutan** 1 → 2 → 3; **HR memutus paralel** sejak awal.
- Tingkat kosong dilewati: tanpa atasan, atasan tanpa akun aktif, atau atasan = pengaju. Tanpa tingkat sama sekali → HR saja (EMP-D9).
- Pengaju tidak memutus pengajuannya sendiri; satu orang maksimal satu langkah; batasan [IAM-D3](../iam/README.md) berlaku.
- Keputusan otomatis hari ke-7 mencakup seluruh rantai.
- Satu tolak = ditolak final (seperti paralel sekarang); override SA/HR PT dengan alasan tetap, menutup semua tingkat atasan yang masih menunggu sekaligus (TM-D53). HR dalam lingkup yang langkah HR-nya menunggu memutus langkah HR itu saja, sebagai keputusan biasa (TM-D59).
- Atasan berganti saat menunggu: approver berjenjang tetap seperti saat dibuat, tidak dialihkan (TM-D54; EMP-D8 tetap untuk jalur lama). Bila akun approver nonaktif, langkah menunggu override SA (TM-D60).

**Contoh (tanpa nama sungguhan):**

| Pengaturan unit | Rantai pengaju X | Perilaku |
|---|---|---|
| 1 tingkat | Atasan langsung X + HR | Atasan dan HR memutus paralel (sama dengan sekarang) |
| 2 tingkat | Atasan X → atasan dari atasan X; HR paralel | Tingkat 2 baru bisa memutus setelah tingkat 1 setuju; HR bisa memutus kapan saja |
| 3 tingkat, atasan tingkat 2 tanpa akun aktif | Tingkat 1 → (lewati, celah tetap) → tingkat 3; HR paralel | Tingkat 2 dilewati karena atasannya tidak punya akun aktif; tingkat 3 menunggu tingkat 1 |
| 2 tingkat, X sendiri atasan tingkat 1 | Tingkat 1 dilewati (pengaju) → tingkat 2; HR paralel | X tidak memutus pengajuannya sendiri |

Pos kosong tidak menciptakan celah: `managerId` sudah melewati pos kosong, sehingga pos terisi berikutnya menjadi tingkat 2 (TM-D51).

Mengubah model akses (grant `org.structure.manage` memengaruhi siapa memutus) **tetap butuh yes eksplisit pengguna saat implementasi** (TM-D47).

## 5. Dampak ke modul — usulan teknis, diputuskan di readiness check paket

| Modul | Usulan |
|---|---|
| leave | Status pengajuan baru (mis. menunggu alasan) + kolom (waktu lapor, jenis tertunda, konsekuensi tolak, hitungan lonceng); lapor tanpa jenis; job `leave-daily` menjalankan keputusan otomatis hari ke-7 (+ pengingat hari ke-5); kuota bulanan dari pengaturan SA |
| attendance | Hari "Menunggu alasan" tidak menjadi Alpha. Saat ini cuti yang masih menunggu TIDAK dikecualikan dari Alpha, jadi perlu pengecualian baru di `markNoAttendanceAlpha` (`modules/attendance/alpha.service.ts`) dan `alphaCandidates` (`modules/attendance/period.service.ts`) (TM-D3); pratinjau Tutup Periode menampilkan hasil otomatis lebih awal; lewat `modules/attendance/leave-bridge.ts`/`index.ts` saja |
| approval | Mode berjenjang baru; jalur PARALLEL/SINGLE lama utuh; langkah atasan per tingkat dengan approver tersimpan per langkah; atasan berurutan + HR paralel (`createApprovalRequest`, `decideInTx`, `listActionable`, `toView`); Paket A memanggil approval **hanya via `modules/approval/index.ts`**; mode `SINGLE`/`PARALLEL` lama harus tetap kompatibel (dipakai subjek lain dan reimbursement ESS-D10) |
| organization | Pengaturan jumlah tingkat per unit/divisi; resolver rantai atasan (memakai ORG-D9) |
| notification | Notifikasi laporan, lonceng, pengingat; FCM sudah ada ([MOB-D6](../mobile/README.md)): `notify()` di `modules/notification/notification.service.ts` sudah mendorong ke semua perangkat akun lewat `apps/api/src/core/push.ts`, jadi tanpa kode push baru; dedupe; preferensi per akun = Backlog (modul notifikasi milik fondasi) |
| kontrak aplikasi | `/approvals/*`, `/time/queue`, `/leave-requests*` ada di `APP_OPERATION_IDS` (`apps/api/src/core/openapi.ts`); perubahan bentuk = ubah peta + kabari tim mobile. Operasi baru (mis. lapor cepat, lonceng) = operationId baru |
| portal ESS | Halaman cuti dipasang di tab Pengajuan ([ESS-D5](../ess/README.md): "logika cuti tidak diubah") — Paket A/B mengubah logika; koordinasi dengan Oatse |

Skema/migrasi: perubahan skema `leave` dan pengaturan, bila disetujui, dikerjakan lewat jalur skema proyek (bukan bagian dokumen ini).

## 6. UI

Mengikuti UI yang sudah ada di aplikasi (komponen bersama, tanpa input tanggal native). Demo: [demo cuti](rancangan/demo-cuti.html). Yang dipakai ulang (path di bawah `apps/web/src/`):

- `PageHeader` (`components/page-header.tsx`) untuk judul halaman.
- `Sheet` (`components/ui/sheet.tsx`) untuk detail baca-saja; `Dialog` (`components/ui/dialog.tsx`) untuk input dan keputusan, catatan wajib untuk Tolak dan ambil-alih/override (pola `DecisionNoteDialog`, `features/time-management/pages/leave-admin-pages.tsx`).
- `Alert` (`components/ui/alert.tsx`): bawaan/amber untuk peringatan, `destructive` untuk galat.
- `DateRangePicker` (`components/ui/date-range-picker.tsx`), tanpa input tanggal native.
- `LeaveStatusBadge` / `LEAVE_STATUS_VARIANT` (`features/time-management/components/leave-status.tsx`). Status baru (mis. "Menunggu alasan") memperluas peta tunggal ini, bukan peta baru.
- `ApprovalSteps` (`features/time-management/components/display.tsx`) dan `RequestCard` (`features/time-management/pages/leave-page.tsx`).
- Shell HP `/absen`: `MobileShell` (`features/time-management/pages/absen-page.tsx`). Saklar `essPortal` (bawaan `true`; `portalOn()` di `features/ess/portal.ts`): portal = 5 tab (Beranda · Absen · Pengajuan · Slip · Profil); `/absen` = `PortalHomePage` (`features/ess/pages/portal-home.tsx`, kartu `TodayPanel` berisi Clock In/Out), `AbsenHome` pindah ke `/absen/kehadiran`; portal mati = `AbsenHome` di `/absen`. Halaman cuti tetap `/absen/cuti` = `LeavePage` (`leave-page.tsx`, sama dengan `/time/cuti`), dibuka dari tab Pengajuan. Tombol "Saya tidak masuk" dipasang di `LeavePage` saja; file portal ESS (milik Oatse) tidak diubah.

Layar baru:

- **Web Cuti + `/absen`:** tombol "Saya tidak masuk"; banner peringatan (sisa kuota laporan, jendela 7 hari, **saldo habis** — informatif selama TM-D50 belum diratifikasi); daftar "Menunggu alasan" untuk atasan/HR; tombol lonceng.
- **Persetujuan Cuti:** `ApprovalSteps` multi-tingkat (urutan tingkat 1–3 + langkah HR paralel, tingkat dilewati ditandai).
- **Pengaturan jumlah tingkat per unit** (SA + HR ber-`org.structure.manage`).

## 7. Akses

Deny-by-default; policy di modul pemilik, tidak di route.

| Aksi | Siapa |
|---|---|
| Lapor / lengkapi laporan | Karyawan sendiri (akun tertaut) |
| Lihat daftar "Menunggu alasan" | Atasan dalam rantai, HR PT, SA |
| Memutus langkah tingkat atasan | Atasan pada tingkat giliran; satu orang satu langkah; bukan pengaju |
| Memutus langkah HR / mengubah konsekuensi tolak | HR PT, SA (override beralasan) |
| Batalkan laporan | Pemilik, hanya selama "Menunggu alasan" |
| Ubah konsekuensi tolak | Penolak ≤ 24 jam; HR PT/SA kapan saja; periode terbuka (alasan wajib, diaudit) |
| Lonceng | Pemilik pengajuan cuti/izin yang menunggu, setelah alasan diisi |
| Daftar "semua" pengajuan | Sesuai TM-D63: MANAGER = tim + pengajuan rantainya; peran lain dengan data karyawan = hanya pengajuan rantainya |
| Mengatur kuota laporan | SA |
| Mengatur tingkat per unit | SA + HR ber-`org.structure.manage` |

Audit: laporan, pelengkapan, keputusan, konsekuensi tolak (dan perubahannya), keputusan otomatis sistem (`approval.auto_approve`), lonceng.

## 8. Risiko

| Risiko | Penanganan |
|---|---|
| TM-D50 mengubah [D-072](../../decisions.md#d-072) (hutang cuti boleh), keputusan pemilik projek | **Menunggu ratifikasi pemilik projek — belum diimplementasikan; D-072 tetap berlaku.** Tidak dikerjakan sebelum ratifikasi; dampak ke TM-D4 (izin melebihi jatah) perlu ditinjau |
| Persetujuan otomatis hari ke-7 memotong cuti orang yang benar-benar sakit | Pengingat hari ke-5 + lonceng; jenis pilihan karyawan dihormati; HR bisa mengubah; diaudit |
| Mesin approval + kontrak aplikasi dipakai bersama | Perubahan bersifat tambahan; jalur `SINGLE`/`PARALLEL` lama utuh; kabari Oatse & tim mobile; setiap push butuh yes pengguna (TM-D49) |
| Bentrok dengan Alpha harian & Tutup Periode | Uji khusus `attendance-daily` dan pratinjau tutup; jendela 7 hari vs periode (TM-D39/D41) |
| Tumpang tindih ESS (ESS-D5 / ESS-D10) | Koordinasi lewat Oatse sebelum merge |
| Dasar tertulis potongan (cuti tahunan/tanpa upah) | TM-OD2: konfirmasi HR (PKB/peraturan perusahaan) sebelum potongan berdampak ke gaji |
| Model akses berubah (tingkat per unit) | Yes eksplisit pengguna saat implementasi (TM-D47) |

## 9. Rencana tes

- **Unit:** rantai atasan dari bagan (1/2/3 tingkat, lewati, pengaju = atasan), aturan jendela 7 hari/kuota/lonceng, pemilihan jenis saat otomatis, konsekuensi tolak.
- **Integrasi:** lapor → lengkapi → approval berjenjang → hasil; hari ke-5/ke-7 (`leave-daily`); Tutup Periode lebih awal; hari bukan Alpha; HR paralel; penolakan + ubah konsekuensi + audit; kompatibilitas approval lama (absen, lembur, roster, reimbursement); akses deny-by-default.
- **Web:** tombol & banner, daftar "Menunggu alasan", `ApprovalSteps` multi-tingkat, pengaturan tingkat.
- Dokumen QA singkat menyusul lewat skill `hris-qa-docs` setelah fitur jadi.

## 10. Backlog

- Override HR eksplisit (flag ambil alih di body keputusan) agar HR dapat menutup langkah HR + semua tingkat sekaligus — mengubah semantik kontrak mobile (TM-D59).
- Delegasi atasan sementara (cuti/dinas atasan).
- Preferensi notifikasi per akun — **setelah Oatse setuju** (modul notifikasi milik fondasi); sampai itu bawaan berlaku.
- Menerapkan berjenjang ke subjek lain (absen, lembur, roster, reimbursement).
