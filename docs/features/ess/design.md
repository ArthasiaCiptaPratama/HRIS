# Rancangan — ESS Portal Karyawan + Slip Gaji

> Status: **rencana** (2026-11-30), belum ada kode. Keputusan: [README](README.md#keputusan) (ESS-D1–D7) ·
> [payroll README](../payroll/README.md#keputusan) (PAY-D1–D8) · riset: [research.md](research.md) · log: [log.md](log.md).
> Bagian bertanda **(usulan)** adalah rancangan teknis pekerja, belum dikunci pengguna; bertanda **ESS-ODn/PAY-ODn**
> menunggu jawaban.

## 1. Tujuan & prinsip

Karyawan punya **satu tempat** untuk semua urusan dirinya sendiri, di HP: absen, pengajuan (cuti, koreksi, lembur,
reimbursement, form administrasi, ubah data), **slip gaji + kompensasi**, dan profil. HR/SA memproses dari web biasa.

Prinsip:
1. **Pakai yang sudah ada.** PWA `/absen` (D-067, TM-D30/TM-D32), halaman cuti/koreksi/lembur Mat (logika & API tetap,
   ESS-D5), `/ess` Layanan Mandiri (D-054), mesin approval, notifikasi (`notify` + `email_outbox`), audit, storage
   signed URL, pola grant per PT (D-040), pola import semua-atau-tidak (D-042, saldo cuti).
2. **Slip gaji dihitung di luar sistem dulu** (PAY-D1). Sistem menyimpan, memvalidasi, menerbitkan, dan menampilkan
   angka; **tidak** menghitung BPJS/PPh 21. Fase 8 hitung (D-012) tetap jalur lanjutan.
3. **Nominal gaji tetap tertutup**: hanya SA, pemegang grant `payroll.payslip.manage` untuk PT yang di-grant (PAY-D2),
   dan karyawan untuk slipnya sendiri. Tidak pernah di log, email, notifikasi, pesan error, atau URL.
4. **Ikut aturan repo:** modul per domain + skema Postgres sendiri (D-004), lintas modul via `index.ts`, policy murni +
   test dulu, kontrak OpenAPI bernama (MOB-D7/D17) supaya app Flutter bisa langsung membangun layar (E4), Zod di batas.
5. **Di balik saklar** `FEATURES` per fase (ESS-D8) sampai pengguna bilang rilis; commit yang membawa skema/API ditahan
   dari jalur rilis (PROMPT §8).

## 2. Istilah

| Istilah | Arti | Bukan |
|---|---|---|
| **Portal Karyawan** | PWA `/absen` yang diperluas: bottom nav Beranda · Absen · Pengajuan · Slip · Profil (ESS-D1) | Bukan menu admin web |
| **Pengajuan** | Apa pun yang diajukan karyawan untuk diputus/diproses orang lain: cuti, koreksi, lembur, reimbursement, form administrasi, ubah data | – |
| **Reimbursement** | Penggantian uang yang sudah dikeluarkan karyawan untuk PT, dengan bukti per item (ESS-D2). "Pengajuan gaji" di permintaan pengguna = ini | Bukan kasbon (pinjaman, ESS-D7) |
| **Item reimbursement** | Satu baris pengeluaran: tanggal, kategori, keterangan, nominal, bukti | – |
| **Form Administrasi** | Permintaan layanan administrasi ke HR (Surat Keterangan Kerja, permintaan dokumen, lainnya) (ESS-D4) | Bukan pengajuan ubah data (D-054) |
| **Periode slip** | Bulan + PT + tanggal cut-off; wadah satu kali impor slip (PAY-D4) | Bukan periode absensi (D-071) |
| **Slip** | Satu karyawan × satu periode; isi = 12 komponen template + kepala (PAY-D3) | – |
| **Versi slip** | Isi slip yang dibekukan. Terbit pertama = versi 1; perbaikan setelah terbit = **Revisi n** (versi n+1). Versi lama tetap tersimpan (PAY-D4) | – |
| **Kompensasi** | Lembur, THR, Bonus, Potongan Absen, Cicilan Kasbon per periode, dari sheet kedua file impor, dengan total bersih sendiri; **tidak** mengubah THP slip (PAY-D6) | Bukan komponen slip |
| **Tabel massal** | File Excel yang dibuat sistem berisi semua karyawan aktif PT (NIP + nama terisi) untuk diisi angka lalu diunggah (PAY-D7) | Bukan template tampilan slip |
| **Template slip** | Tampilan slip milik pengguna (`Template_Kosong_Slip_Gaji.xlsx`) yang ditiru di layar dan PDF (PAY-D8) | Bukan file impor |

## 3. Peran & alur besar

```
Karyawan (HP)                       Atasan langsung          HR_ADMIN PT / SA                  SA / HR ber-grant payslip
──────────────                      ───────────────          ────────────────                  ─────────────────────────
Portal › Pengajuan
  Cuti/Koreksi/Lembur  ───────────▶ alur yang ada (TM) ─────▶ alur yang ada (TM)
  Reimbursement (n item+bukti) ───▶ setuju / tolak ────────▶ setuju / tolak → tandai Dibayar
  Form Administrasi ──────────────────────────────────────▶ Selesai (dok. balasan) / Ditolak
  Ubah data (D-054) ──────────────────────────────────────▶ HR ber-grant `employee.changes.review`
Portal › Slip  ◀──────────────────── notifikasi "slip terbit" ◀───────────────────────────────── buat periode → unduh tabel
  lihat rincian + kompensasi                                                                     massal → unggah → validasi →
  unduh PDF bersandi                                                                             pratinjau → Terbitkan → (Revisi n)
```

## 4. Slip gaji (E1)

### 4.1 Isi slip = template pengguna (PAY-D3, PAY-D8)

Template `Template_Kosong_Slip_Gaji.xlsx` (1 sheet " Oktober 2026"), dibaca 2026-11-30:

| Bagian | Isi | Sumber di sistem |
|---|---|---|
| Kepala | CONFIDENTIAL · Payroll CutOff · ID/Name · Job Position · Organization · Grade / Level · PTKP · NPWP · Bank / Account Number | Cut-off = periode; NIP + nama, jabatan, unit/PT, grade/level, `employee_personal.ptkp_status` & `npwp_number`, `employee_bank_accounts` — **dibekukan ke versi slip saat terbit** (slip lama tidak berubah bila data karyawan berubah) |
| Earnings (kolom D) | Gaji Pokok · Tunjangan Tetap Fungsional · Tunjangan Tetap Makan & Transport | impor |
| Total Earnings | `=SUM(D11:D20)` | dihitung sistem |
| Deduction (kolom G) | BPJS Kesehatan (Employee) · BPJS Ketenagakerjaan Pension (Employee) · BPJS Ketenagakerjaan JHT (Employee) · PPh 21 | impor |
| Total Deduction | `=SUM(G11:G20)` (ditaruh di H21) | dihitung sistem |
| TAKE HOME PAY | `=D21-H21` | dihitung sistem |
| Benefits * (perusahaan) | BPJS TK JHT · JKK · JKM · Pension · BPJS Kesehatan (Company) | impor; **tidak** masuk THP |
| Catatan | "* the benefits that entitled for employee were not included in employee's take home pay" | teks tetap |

12 komponen = 3 earnings + 4 deductions + 5 benefits. Kode komponen tetap di kode (enum), bukan tabel konfigurasi —
sengaja, karena PAY-D3 mengunci kolom ke template. Komponen baru = perubahan kode + migrasi (lihat risiko §14).
Template memuat logo PT (`xl/media/image1.png`): logo diambil per PT dari profil perusahaan bila ada **(usulan)**.

### 4.2 Siklus periode & versi (PAY-D4)

```
            buat periode (bulan + PT + cut-off)
                      │
                      ▼
   ┌──────────────► DRAFT ◄───────────── unggah ulang (seluruh tabel, semua-atau-tidak)
   │       karyawan belum melihat; SA/HR ber-grant melihat pratinjau per karyawan
   │                  │ Terbitkan (konfirmasi; jumlah slip + total THP per PT, tanpa rincian per orang di dialog)
   │                  ▼
   │             PUBLISHED  ── notifikasi "Slip gaji <bulan> sudah terbit" ke tiap karyawan (tanpa angka)
   │                  │
   │   salah angka:   ├─ unggah ulang seluruh tabel  → hanya slip yang angkanya BERUBAH mendapat Revisi n
   │                  └─ ubah satu karyawan (form)    → slip itu mendapat Revisi n
   │                        versi lama tetap tersimpan + audit; notifikasi "Slip gaji <bulan> direvisi"
   └── hapus periode hanya saat DRAFT (tidak ada versi terbit)
```

- **Versi:** baris `payslips` append-only (`version`, `superseded_at`, §7.1); slip aktif = versi terbit terakhir. Karyawan melihat versi
  terbaru + daftar "Revisi n · tanggal · alasan" (alasan wajib saat revisi; tampil ke karyawan). Isi versi lama tetap
  bisa dibuka karyawan (transparansi) **(usulan)**.
- Periode = PT + `period_start`–`period_end` (E1: bulan kalender, PAY-D23) + jenis; satu periode `REGULAR` per bulan per PT; slip THR terpisah (`kind` `THR`) = fase lanjut.
- Status periode hanya `DRAFT` / `PUBLISHED`. Status Fase 8 (`CALCULATED`, `LOCKED`) milik jalur hitung (§13).

### 4.3 File impor = tabel massal dari sistem (PAY-D7, PAY-D6)

- **Unduh** dari halaman periode: `.xlsx` dibuat sistem, isi **semua karyawan aktif PT** pada periode itu (cakupan
  karyawan keluar/masuk di tengah periode: PAY-D12), kolom NIP + nama terisi dan terkunci.
  - Sheet **"Slip"**: NIP · Nama · 12 kolom komponen (urutan = template).
  - Sheet **"Kompensasi"**: NIP · Nama · Lembur · THR · Bonus · Potongan Absen · Cicilan Kasbon.
- **Unggah** → validasi **semua-atau-tidak** (pola D-042/saldo cuti): NIP dikenal **dan** ada di PT periode itu; angka
  ≥ 0; sel kosong = 0; angka maksimal 2 desimal; tidak ada NIP ganda; kolom/sheet sesuai. Satu kesalahan = seluruh file
  ditolak dengan daftar masalah per baris (**tanpa nilai rupiah** di pesan, PROMPT §3 #7 — sebut sel & jenis
  masalahnya saja).
- **Total & THP dihitung sistem** (Decimal, PROMPT §4), tidak dibaca dari file.
- Baris karyawan yang tidak ada di file = tetap tanpa slip (pratinjau menandai "belum ada angka"); semua 0 = slip
  tidak dibuat untuk orang itu **(usulan)**.
- Baris milik **pemegang grant sendiri** pada impor oleh HR: PAY-D10.
- Pembacaan Excel: web memakai `read-excel-file` (sudah terpasang) lalu mengirim JSON yang divalidasi Zod di API (pola
  import karyawan). Pembuatan `.xlsx` tabel massal: cek dulu pola ekspor Excel yang sudah dipakai TM-D31/laporan; **tanpa
  pustaka baru bila bisa**.

### 4.4 Kompensasi (PAY-D6)

- Tampil di tab Slip sebagai kartu terpisah "Kompensasi <bulan>": 5 komponen + **total bersih sendiri** (Lembur + THR +
  Bonus − Potongan Absen − Cicilan Kasbon) **(usulan rumus; tanda tiap komponen dikonfirmasi bersama PAY-D11–OD5)**.
- **Info pendukung otomatis tanpa rupiah:** jam lembur disetujui dan hari tidak hadir pada periode itu, diambil dari
  modul `attendance` lewat `index.ts` (bukan query tabelnya).
- THP slip **tidak** berubah. Kompensasi ikut terbit/revisi bersama slip (satu versi memuat keduanya).

### 4.5 Lihat & unduh (PAY-D5)

- Karyawan cukup login (tanpa PIN tambahan). Rincian tampil di layar seperti template.
- **PDF** dibuat dari versi slip, **bersandi tanggal lahir `DDMMYYYY`**; layar menjelaskan sandinya ("Sandi PDF = tanggal
  lahir Anda, contoh 17081990"). Fallback bila tanggal lahir kosong: PAY-D11.
- Slip **tidak** dikirim lewat email/WA; notifikasi hanya "slip terbit"/"slip direvisi".
- **Setiap lihat rincian dan unduh PDF diaudit** (`payroll.payslip.view`, `payroll.payslip.download`; aktor, slip,
  versi — tanpa nilai). Lihat oleh SA/HR ber-grant juga diaudit.
- **Pustaka PDF:** `pdf-lib` 1.17.1 yang terpasang **tidak mendukung enkripsi/sandi**. E1 butuh pustaka yang bisa
  (kandidat: `pdfkit` enkripsi bawaan, atau fork pdf-lib dengan enkripsi) — dipilih di rencana E1 setelah cek versi,
  lisensi, ukuran bundle, jalan di Bun/Vercel (**belum diverifikasi**, research §6). PDF dibuat saat diunduh, tidak disimpan:
  PAY-D9.

## 5. Reimbursement (E2)

### 5.1 Isian (ESS-D2)
- Kepala: **keperluan** (teks ≤ 200), PT = PT karyawan, total = jumlah item (dihitung sistem).
- Item tak terbatas (batas teknis usulan 50 item/pengajuan): **tanggal** (≤ hari ini), **kategori** (daftar dikelola SA/HR
  **(usulan)**: Transport, Makan, Akomodasi, Pembelian kebutuhan kantor, Medis, Lainnya), **keterangan**, **nominal**
  (> 0, Decimal), **bukti** foto/PDF **wajib per item** (ESS-D9).
- Belum ada batas nominal (ESS-D2).
- Simpan sebagai draf boleh **(usulan)**; kirim mengunci isi.

### 5.2 Mesin status

```
DRAFT ──kirim──▶ SUBMITTED (approval: Atasan + HR PT; ESS-D10) ──semua setuju──▶ APPROVED ──tandai Dibayar──▶ PAID
  │                 │  └─ satu tolak ─▶ REJECTED (alasan wajib; boleh ajukan ulang sebagai pengajuan baru)
  └─ hapus          └─ batal oleh pemilik selama belum ada keputusan ─▶ CANCELLED
```
- Transisi = aturan di kode + riwayat append-only (pola REC-D6). Tandai Dibayar: HR_ADMIN PT/SA, isi tanggal bayar +
  bukti transfer opsional; karyawan dapat notifikasi "Reimbursement dibayar" (tanpa nominal di notifikasi/email).
- Tanpa atasan (atasan kosong / tanpa akun aktif) → hanya langkah HR (EMP-D9).
- HR tidak memproses pengajuannya sendiri (PLAN §4.5 #1): langkah HR untuk pengajuan milik HR diputus HR lain di PT itu
  atau SA.

### 5.3 Siapa melihat nominal reimbursement
Nominal reimbursement **bukan gaji**: dilihat pemilik, atasan langsung (untuk memutus), HR_ADMIN PT, SA **(usulan;
sesuai Q14 "tanpa grant baru")**. Tidak ditulis ke log/email/notifikasi.

## 6. Form Administrasi (E3)

- **Jenis** (tabel, dikelola SA/HR (ESS-D11)): nama, deskripsi, lampiran wajib/opsional, aktif. Bawaan:
  Surat Keterangan Kerja, Permintaan Dokumen, Lainnya.
- Karyawan mengisi **jenis + keperluan** (≤ 500) + lampiran opsional → langsung ke **HR PT karyawan** (tanpa atasan,
  tanpa mesin approval — antrean HR biasa).
- Status: `SUBMITTED` → `IN_PROGRESS` (opsional, HR mengambil) → `DONE` (wajib unggah **dokumen balasan**) /
  `REJECTED` (alasan wajib); `CANCELLED` oleh pemilik selama belum diambil.
- Penangan: HR_ADMIN/HR_PERSONNEL PT karyawan + SA (ESS-D4). **Catatan:** HR_PERSONNEL saat ini "tanpa aksi" (IAM-D1);
  memberi HR_PERSONNEL hak memproses form administrasi = perubahan IAM-D1 yang disengaja pengguna (Q14) — dicatat di
  §13.
- Dokumen balasan bisa diunduh karyawan (signed URL); Surat Keterangan Kerja otomatis dari template = fase lanjut.

## 7. Model data (usulan; detail saat migrasi)

### 7.1 Skema `payroll` (E1) — satu skema dengan rancangan hitung Mat ([PAY-D24](../payroll/README.md#pay-d24))

Dua jalur, satu skema (keputusan pengguna 2026-11-30 17:0x): tabel E1 = bagian pertama sketsa data rancangan payroll Mat
(`origin/HRIS/Mat/Mac` `docs/features/payroll/design.md` §4). Jalur hitung Fase 8 nanti mengisi tabel yang sama.
Rumus: [payroll/rumus.md](../payroll/rumus.md).

| Tabel | Isi penting |
|---|---|
| `payroll_periods` | `company_id` (FK organization), **`period_start`**, **`period_end`** (E1 = bulan kalender, PAY-D23; PAY-D8 Mat), `cutoff_date` (tercetak "Payroll CutOff"; bawaan `period_end`), `kind` (`REGULAR`/`THR`), `source` (`IMPORT`/`CALCULATED`), `status` (`DRAFT`/`CALCULATED`/`LOCKED`/`PUBLISHED`; jalur impor hanya `DRAFT`→`PUBLISHED`), `published_at/by`; unik (`company_id`,`period_start`,`period_end`,`kind`) |
| `payroll_runs` | `kind` `IMPORT` (jejak unggah: aktor, jumlah baris, hasil; **tanpa nilai**, file tidak disimpan, pola D-042) / `CALCULATE` (snapshot input jalur hitung Mat) |
| `payslips` | periode × karyawan (`employee_id` FK employee), `header` jsonb (snapshot kepala saat terbit: NIP, nama, jabatan, unit/PT, grade, PTKP, NPWP, bank), `total_earnings`, `total_deductions`, `take_home_pay`, `compensation_net` (Decimal 15,2), **`version`** (1 = terbit pertama; jalur hitung selalu 1), `revision_reason?`, **`superseded_at?`**, `published_at`; baris lama tidak pernah diubah selain `superseded_at`; index unik parsial "satu slip aktif per (`period_id`,`employee_id`)" |
| `payslip_items` | `payslip_id`, `component_code` (teks, tanpa FK), `group` (`EARNING`/`DEDUCTION`/`BENEFIT`/`COMPENSATION`), `amount` Decimal(15,2). E1: 12 kode template + 5 kode kompensasi (katalog tetap di `packages/shared`); Fase 8 menambah kode dari `salary_components` tanpa ubah tabel |

Draf (sebelum terbit) = slip `version` 1 dengan `published_at` null, boleh ditimpa selama periode `DRAFT`; setelah
terbit, perubahan = baris baru `version` n+1 (Revisi n) dan baris lama diberi `superseded_at` (PAY-D4). Tabel
konfigurasi/struktur gaji (`bpjs_rates`, `salary_components`, `employee_salary_*`, …) milik jalur hitung (P1 Mat),
tidak dibuat di E1. Grant baru: nilai enum `Permission` `payroll.payslip.manage` (iam, migrasi hanya menambah).

### 7.2 Skema `request` (E2–E3) — modul baru (usulan nama; alternatif: `ess`)

| Tabel | Isi penting |
|---|---|
| `reimbursement_categories` | nama, aktif, urutan (dikelola SA/HR) |
| `reimbursements` | `employee_id` (FK), `company_id`, `purpose`, `status`, `total`, `approval_request_id?`, `paid_at?`, `paid_by?`, `payment_proof_path?`, `submitted_at`, timestamps |
| `reimbursement_items` | `reimbursement_id`, `expense_date`, `category_id`, `description`, `amount Decimal(15,2)`, `receipt_path`, `receipt_mime`, `receipt_size` |
| `reimbursement_events` | riwayat transisi append-only (status dari/ke, aktor, catatan) |
| `admin_request_types` | nama, deskripsi, `attachment_required`, aktif, `is_system` (bawaan tidak bisa dihapus) |
| `admin_requests` | `employee_id`, `company_id`, `type_id`, `purpose`, `attachment_path?`, `status`, `handled_by?`, `reply_document_path?`, `reject_reason?`, timestamps |

Approval: nilai enum `ApprovalSubjectType` baru `REIMBURSEMENT` (approval, migrasi hanya menambah); handler di modul
`request` dipanggil kembali saat final (pola leave/attendance, `afterCommit` untuk notifikasi).

### 7.3 ERD
`docs/erd/hris.dbml` hanya mencerminkan skema yang **sudah** dimigrasi (kepala file itu); tabel di atas ditambahkan ke
ERD bersama migrasinya di E1/E2/E3, bukan sekarang.

## 8. Susunan portal + mockup

Alamat: PWA tetap berakar di `/absen` (start_url & ikon layar utama tidak berubah). Pemetaan alamat (usulan, dikunci di
rencana E0 bersama mockup): `/absen` = Beranda · `/absen/kehadiran` = layar absen (sebelumnya index) · `/absen/pengajuan`
(+ `cuti`, `koreksi`, `lembur`, `reimburse`, `form`, `ubah-data`; alamat lama `/absen/cuti` dll. tetap dialihkan) ·
`/absen/slip` (+ `/:periode`) · `/absen/profil` (data diri, dokumen, aset, SP, akun). `/ess` → dialihkan ke
`/absen/profil`. Notifikasi push/in-app yang menunjuk `/absen/*` lama diperiksa saat E0.

```
┌─────────────────────────────┐   ┌─────────────────────────────┐   ┌─────────────────────────────┐
│ Halo, Andi         🔔  (●)  │   │ ‹ Pengajuan                 │   │ ‹ Slip Gaji                 │
│ Sen, 1 Des 2026             │   │                             │   │ ┌─────────────────────────┐ │
│ ┌─────────────────────────┐ │   │ ┌──────┐┌──────┐┌──────┐    │   │ │ November 2026  Revisi 1 │ │
│ │ Absen hari ini          │ │   │ │ Cuti ││Koreksi││Lembur│    │   │ │ Cut-off 25 Nov 2026     │ │
│ │ Shift 07–19 · Masuk 06:52│ │   │ └──────┘└──────┘└──────┘    │   │ │ Take Home Pay           │ │
│ │ [ Absen Pulang ]        │ │   │ ┌──────┐┌──────┐┌──────┐    │   │ │ Rp ••••••••  👁          │ │
│ └─────────────────────────┘ │   │ │Reimb.││ Form ││ Ubah │    │   │ │ [Lihat rincian] [PDF]   │ │
│ ┌───────────┐┌────────────┐ │   │ │      ││ Adm. ││ data │    │   │ └─────────────────────────┘ │
│ │Saldo cuti ││Slip terakhir│ │   │ └──────┘└──────┘└──────┘    │   │  Oktober 2026          ›   │
│ │ 9 hari    ││ Nov 2026  › │ │   │ Menunggu (2)                │   │  September 2026        ›   │
│ └───────────┘└────────────┘ │   │ • Reimburse "Dinas Jetty"   │   │ ─────────────────────────── │
│ Pengajuan menunggu (2)    › │   │   Rp 1.250.000 · Atasan ✓   │   │ Sandi PDF = tanggal lahir   │
│                             │   │ • Cuti 3–5 Des · HR …       │   │ Anda (DDMMYYYY)             │
├─────────────────────────────┤   ├─────────────────────────────┤   ├─────────────────────────────┤
│ 🏠    ⏱     📝    💰    👤  │   │ 🏠    ⏱     📝    💰    👤  │   │ 🏠    ⏱     📝    💰    👤  │
│Beranda Absen Pengajuan Slip Profil│ …                          │   │ …                           │
└─────────────────────────────┘   └─────────────────────────────┘   └─────────────────────────────┘

Reimbursement — form multi-item                     Rincian slip (meniru template)
┌─────────────────────────────┐                     ┌─────────────────────────────┐
│ Keperluan [Dinas Jetty Nov ]│                     │ CONFIDENTIAL                │
│ ┌ Item 1 ─────────────── ✕ ┐│                     │ Payroll CutOff 25 Nov 2026  │
│ │ 12 Nov · Transport       ││                     │ NIP / Nama karyawan         │
│ │ Travel Balikpapan–site   ││                     │ Jabatan · Unit · Grade L2   │
│ │ Rp 750.000   [📎 struk]  ││                     │ PTKP K/1 · NPWP •••• · Bank │
│ └──────────────────────────┘│                     │ Earnings        Deduction   │
│ ┌ Item 2 ─────────────── ✕ ┐│                     │ Gaji Pokok  ..  BPJS Kes .. │
│ │ 13 Nov · Makan … Rp 500rb││                     │ Tunj. Fungs ..  JP       .. │
│ └──────────────────────────┘│                     │ Tunj. M&T   ..  JHT      .. │
│ [+ Tambah item]             │                     │                 PPh 21   .. │
│ Total            Rp 1.250.000│                    │ Total ..        Total ..    │
│ [Simpan draf]  [Kirim]      │                     │ TAKE HOME PAY        ..     │
└─────────────────────────────┘                     │ Benefits* (perusahaan) …    │
                                                    │ Kompensasi Nov: Lembur ..   │
                                                    │  (12,5 jam lembur disetujui)│
                                                    └─────────────────────────────┘
```

Mockup ASCII = gambaran kasar; **mockup/screenshot sungguhan ditunjukkan ke pengguna sebelum commit E0** (ESS-D1).
THP tersembunyi (••••) dengan tombol mata **(usulan, mengikuti pola aplikasi slip)**.

**Web admin** (menu biasa, bukan portal): grup **Payroll › Slip Gaji** (daftar periode per PT, detail periode:
unduh tabel massal, unggah, pratinjau per karyawan, terbitkan, revisi, riwayat versi) — SA + HR ber-grant;
**Pengajuan › Reimbursement** dan **Pengajuan › Form Administrasi** (antrean HR PT, filter status, detail, aksi) +
Master: kategori reimbursement & jenis form administrasi. Letak grup menu dikunci bersama mockup E1/E2.

## 9. API (usulan; kontrak `*.contract.ts`, operasi app diberi `operationId` di `APP_OPERATION_IDS`)

**Payroll — admin** (`payroll.policy.ts`: SA atau HR ber-`payroll.payslip.manage` di PT periode)
- `GET/POST /payslip-periods` · `GET/DELETE /payslip-periods/{id}` (hapus hanya DRAFT)
- `GET /payslip-periods/{id}/template` (unduh tabel massal xlsx)
- `POST /payslip-periods/{id}/import/preview` · `POST /payslip-periods/{id}/import/commit` (semua-atau-tidak)
- `GET /payslip-periods/{id}/payslips` (pratinjau; nominal hanya untuk yang berhak)
- `POST /payslip-periods/{id}/publish` · `PUT /payslips/{id}` (ubah satu karyawan → draf atau Revisi n, `reason` wajib bila sudah terbit)
- `GET /payslips/{id}/versions`

**Payroll — karyawan** (diri sendiri; akun tertaut karyawan)
- `GET /payslips/me` (daftar periode terbit) · `GET /payslips/me/{periodId}` (rincian versi terbaru + kompensasi + info pendukung; audit view) · `GET /payslips/me/{periodId}/pdf` (PDF bersandi; audit download; tanpa cache publik)

**Request** (`request.policy.ts`)
- Karyawan: `GET/POST /reimbursements/me`, `PUT /reimbursements/{id}` (draf), `POST /reimbursements/{id}/{submit,cancel}`, `POST /reimbursements/receipt-upload` (signed upload) · `GET/POST /admin-requests/me`, `POST /admin-requests/{id}/cancel`
- HR/SA: `GET /reimbursements?status=&companyId=`, `POST /reimbursements/{id}/paid` · keputusan lewat `POST /approvals/{id}/decision` yang ada · `GET /admin-requests`, `POST /admin-requests/{id}/{take,done,reject}`
- Master: `GET/POST/PUT /reimbursement-categories`, `/admin-request-types`
- Beranda portal: `GET /me/portal-summary` **(usulan; atau dirakit web dari endpoint yang ada)**

## 10. Akses (tambahan PLAN §4.3)

| Aksi | SA | HR_ADMIN | HR_PERSONNEL | MANAGER | EMPLOYEE |
|---|---|---|---|---|---|
| Buat periode slip, unduh tabel, unggah, pratinjau, terbitkan, revisi | ✅ | 🔑 `payroll.payslip.manage` (PT di-grant; baris diri sendiri: PAY-D10) | ❌ | ❌ | ❌ |
| Lihat slip (nominal) karyawan lain | ✅ | 🔑 `payroll.payslip.manage` (PT di-grant) | ❌ | ❌ | ❌ |
| Lihat & unduh slip + kompensasi sendiri | ✅* | ✅* | ✅* | ✅* | ✅ |
| Ajukan reimbursement / form administrasi sendiri | ✅* | ✅* | ✅* | ✅* | ✅ |
| Putuskan langkah Atasan reimbursement | override | ❌ (kecuali atasan langsung) | ❌ | ✅ tim (atasan langsung role apa pun, ORG-D9) | ✅ bila atasan langsung |
| Putuskan langkah HR reimbursement, tandai Dibayar | ✅ | ✅ PT ditugaskan (bukan milik sendiri) | ❌ | ❌ | ❌ |
| Proses form administrasi (Selesai/Ditolak) | ✅ | ✅ PT ditugaskan (bukan milik sendiri) | ✅ PT ditugaskan (bukan milik sendiri) — mengubah IAM-D1 | ❌ | ❌ |
| Kelola kategori reimbursement & jenis form administrasi | ✅ | ✅ (ESS-D11) | ❌ | ❌ | ❌ |

\* akun tertaut karyawan. Cakupan PT mengikuti D-040 dan IAM-D3 (Tanpa akses karyawan HO berlaku juga di sini).
Matriks ini masuk test integration (TDD) per fase; daftar endpoint HR_PERSONNEL di `hr-personnel.test.ts` diperbarui di E3.

## 11. Struktur folder (usulan)

```
apps/api/src/modules/payroll/           payroll.{policy,service,repository,routes,contract}.ts, payslip-import.ts,
                                        payslip-template-xlsx.ts, payslip-pdf.ts, index.ts, __tests__/
apps/api/src/modules/request/           request.{policy,service,repository,routes,contract}.ts,
                                        reimbursement.service.ts, admin-request.service.ts, approval-handler.ts, index.ts
apps/api/prisma/schema/payroll.prisma   (mengisi file [planned])     request.prisma (baru, skema `request`)
packages/shared/src/payroll/            komponen slip (12 + 5), skema impor, label
packages/shared/src/request/            skema input reimbursement & form administrasi, label status
apps/web/src/features/ess/              portal: shell/bottom nav, beranda, pengajuan hub, slip, profil (isi /ess lama)
apps/web/src/features/payroll/          admin slip gaji (periode, impor, pratinjau, revisi)
apps/web/src/features/request/          admin antrean reimbursement & form administrasi + master
```
Halaman TM (absen, cuti, koreksi, lembur) tetap di `features/time-management/` dan **dipasang** ke portal (ESS-D5),
tidak dipindah file-nya — mengurangi bentrok dengan branch Mat.

## 12. Notifikasi, audit, saklar

- **Notifikasi** (in-app + push FCM + email lewat `email_outbox`; teks **tanpa nominal**): slip terbit, slip direvisi,
  reimbursement butuh keputusan (atasan/HR), disetujui/ditolak/dibayar, form administrasi selesai/ditolak.
- **Audit** (`audit_logs`, tanpa nilai rupiah/PII): `payroll.period.{create,delete,publish}`, `payroll.run.import`,
  `payroll.payslip.{revise,view,download}`, `iam.grant.*` (yang ada), `request.reimbursement.{submit,cancel,paid}`,
  `request.admin.{take,done,reject}`, master kategori/jenis.
- **Saklar** (ESS-D8): `essPortal`, `payslip`, `reimbursement`, `adminRequests`; develop `true`, rilis `false`.

## 13. Benturan dengan keputusan lama

| Keputusan lama | Isi | Diubah oleh | Akibat |
|---|---|---|---|
| [D-012](../../decisions.md#d-012) | BPJS + PPh 21 TER dihitung otomatis | PAY-D1 (Q1) | **Ditunda sadar, tidak dibatalkan.** Jalur pertama = impor angka hitungan luar; jalur hitung Fase 8 tetap rencana, OD-1/2/3 tetap terbuka untuknya |
| [PLAN §5.5](../../PLAN.md#55-payroll) | Hitung → review → lock → terbit; "payroll yang sudah di-lock tidak bisa diubah, koreksi di periode berikutnya" | PAY-D4 (Q4) | Jalur impor: terbit **boleh direvisi berversi** (versi lama disimpan + audit + notifikasi). Aturan lock tetap berlaku untuk jalur hitung Fase 8 |
| PROMPT §3 #6, [D-011](../../decisions.md#d-011), PLAN §4.1/§4.2 | Nominal gaji hanya SUPER_ADMIN; "gaji tidak pernah bisa di-grant" (pengecualian KTR-D13) | PAY-D2 (Q2) | Pengecualian kedua: pemegang `payroll.payslip.manage` melihat & mengisi slip PT yang di-grant. Tanpa grant, HR tetap tidak melihat nominal (D-011 inti tetap) |
| TM-D30 | EMPLOYEE tertaut berberanda di halaman absen; menu Lembur & Layanan Mandiri dari beranda absen | ESS-D1 | Beranda absen menjadi **Beranda portal**; layar absen pindah ke tab Absen; pengalihan `/` → `/absen` tetap |
| Saklar `selfService` / `/ess` (D-054) | Halaman Layanan Mandiri web + admin Pengajuan Perubahan Data | ESS-D1, ESS-D8 | Isi `/ess` pindah ke Profil portal; `/ess` dialihkan; halaman admin tetap di `selfService` |
| IAM-D1 | HR_PERSONNEL hanya melihat data kerja, tanpa aksi | ESS-D4 (Q14) | HR_PERSONNEL boleh memproses Form Administrasi PT-nya (aksi baru yang disengaja) |
| PLAN §1.2/§1.3 | Modul v1 tidak memuat reimbursement/form administrasi; kasbon tidak disebut | ESS-D2/D4/D7 | Modul `request` masuk cakupan (usulan); kasbon & hitung payroll di backlog |

## 14. Risiko

| Risiko | Mitigasi |
|---|---|
| Nominal gaji bocor (respons, log, notifikasi, cache, ekspor) | Respons disaring di API per aktor; test matriks per fase; notifikasi/email tanpa angka; PDF `Cache-Control: no-store`; tidak ada nominal di URL/pesan error; audit lihat/unduh |
| Salah unggah (PT/bulan keliru, kolom bergeser) | Tabel massal dibuat sistem (NIP terkunci, urutan kolom tetap); validasi semua-atau-tidak; pratinjau + ringkasan total per PT sebelum terbit; revisi berversi |
| Kepala slip berubah setelah terbit (pindah jabatan, ganti rekening) | Snapshot kepala ke versi slip saat terbit |
| NPWP & rekening penuh di slip = data sensitif | Tampil ke pemilik saja; di layar admin pratinjau ikut grant `employee.personal.read`/`bank.read` atau dimasking; PDF serah (SA/HR ber-grant) utuh, bersandi & diaudit — [PAY-D25](../payroll/README.md#pay-d25) |
| Sandi tanggal lahir mudah ditebak orang dekat | Diterima pengguna (Q5); PDF hanya bisa diunduh setelah login; audit unduh |
| Pustaka PDF baru (enkripsi) | Cek versi ≥ 2 minggu, lisensi, jalan di Bun + Vercel; uji buka PDF di HP Android/iOS & Acrobat |
| Kolom template berubah (komponen baru) | PAY-D3 = kolom tetap; perubahan = keputusan baru + migrasi; Fase 8 hitung memakai `salary_components` (tabel) |
| Halaman TM milik Mat dipindah ke portal | Tidak memindah file, hanya memasang rute; kabari Mat lewat supervisor sebelum E0 di-commit |
| App Flutter tertinggal | Kontrak OpenAPI bernama per fase; E4 per fase lewat sesi Arthasia-Mobile; app v1 prioritas |
| Bukti reimburse berisi data pribadi (struk medis) | Bucket private, signed URL pendek, tidak di log; retensi ESS-OD4 |
| Skema/API tidak bisa disembunyikan saklar | Commit E1+ tidak di-merge ke rilis sampai pengguna bilang rilis (PROMPT §8); dicatat di RELEASE |
