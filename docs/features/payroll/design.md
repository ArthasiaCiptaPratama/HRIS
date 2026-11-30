# Rancangan Payroll (P0)

> **Status (2026-11-30, setelah merge develop):** usulan Fase 8 hitung, bukan keputusan. Untuk E1 (slip impor, PIC Oatse) berlaku PAY-D1–D12 di README. ID di dokumen ini: PAY-U1–U8, PAY-UOD1 (dulu PAY-D1–D8, PAY-OD2).
> Sumber kebenaran untuk visual/demo HTML (`rancangan/`, dibuat T3). Keputusan: [README](README.md) (PAY-U1–U8). Status: **rancangan**, belum ada kode. Tidak ada angka gaji, tarif, atau data orang di dokumen ini. Tanda **(usulan)** = belum ada di kode.
> Rujukan: [PLAN §4.2/§4.3/§5.5/§5.6](../../PLAN.md) · [codemap payroll](../../codemap/payroll.md) · D-011, D-012.

## 1. Ringkasan & non-goal

Payroll menghitung gaji bulanan per karyawan per PT: komponen tetap, lembur, potongan prorata, BPJS, PPh 21 TER, lalu menerbitkan slip. Deterministik dan tersnapshot; periode yang dikunci tidak berubah (koreksi lewat penyesuaian periode berikutnya).

**Non-goal (P0–P7):**
- THL tidak masuk payroll (KTR-D8, upah harian tetap rekap perkiraan).
- Tidak mengubah Upah Grade (TM-D6); itu tetap untuk estimasi/dashboard.
- Tidak ada transfer bank / file bank, e-SPT/bukti potong, atau pinjaman/kasbon.
- Sakit berkepanjangan (persentase upah) → Backlog.
- Admin payroll tidak ada di app HP.

## 2. Alur per periode per PT

| # | Langkah | Pelaku | Hasil |
|---|---|---|---|
| 0 | Master/konfigurasi: tarif BPJS, tabel TER, PTKP, batas upah, komponen gaji, struktur gaji karyawan | SA | Konfigurasi berlaku per tanggal |
| 1 | Buat periode (tanggal mulai + akhir, bawaan satu bulan kalender, PAY-U8) | SA | `DRAFT` |
| 2 | Tutup periode absensi + tandai input siap | HR (`payroll.period.prepare`) atau SA | Absensi, koreksi, izin, lembur final |
| 3 | Hitung (membuat `payroll_run` + snapshot input) | SA | `CALCULATED` |
| 4 | Tinjau: daftar slip, anomali, hitung ulang bila input berubah sebelum kunci | SA | Disetujui untuk kunci |
| 5 | Kunci (konfirmasi ketik periode) | SA | `LOCKED`, tidak bisa diubah |
| 6 | Terbit: slip tampil ke karyawan; notifikasi tanpa nominal; hak keluar → dibayar otomatis (PAY-U6) | SA | `PUBLISHED` |

THR berjalan sebagai payroll run khusus (PAY-U1) dengan alur 3–6 yang sama, tanpa komponen bulanan.

## 3. Batas modul

Payroll membaca modul lain **hanya lewat `index.ts` publik** (aturan emas #3; tanpa query lintas skema, tanpa FK lintas modul).

| Input | Fungsi publik | Status |
|---|---|---|
| Status periode absensi tertutup | `isDateClosed` (`apps/api/src/modules/attendance/index.ts`) | Ada |
| Hari Alpha | `alphaDaysForEvidence` (attendance) | Ada |
| Dasar upah keluar (cuti) | `exitWageBasis` (attendance) | Ada |
| Izin lihat rupiah | `canSeeLaborCost` (attendance) | Ada |
| Upah per grade (estimasi) | `monthlyWagesOfGrades` (attendance) | Ada (hanya referensi, bukan dasar slip, PAY-U3) |
| Sinkron lembur harian | `syncOvertimeForDay` (attendance) | Ada (milik TM) |
| Homebase per tanggal | `getHomebasesOn` (`apps/api/src/modules/employee/index.ts`, EMP-D6) | Ada |
| Data karyawan/PT | `getEmployeeBriefs` (employee) | Ada |
| Jam setara lembur disetujui per karyawan per periode (pengali TM-D6 sudah diterapkan TM) | fungsi baru di attendance | **Usulan** |
| Hari cuti/izin tanpa upah per karyawan per periode (butuh `isPaid` di `leave_types`) | fungsi baru di leave | **Usulan** |
| Hak keluar: baca (`computeExit`/`listExitSettlements`) dan tandai dibayar (`markExitSettlementPaid`) | fungsi publik baru di leave membungkus `leave-exit.service.ts` (kini tidak diekspor) | **Usulan** |

Payroll tidak mengulang aturan pengali lembur TM-D6; ia menerima jam setara dan menerapkan 1/173 upah sebulan.

## 4. Sketsa data

**Sketsa**, bukan skema final: skema diputuskan di P1 oleh db-worker (jalur penuh `hris-db-schema`). Dasar: [codemap payroll](../../codemap/payroll.md). Skema Postgres `payroll`.

| Tabel | Isi penting | Catatan |
|---|---|---|
| `tax_ter_rates`, `ptkp_values`, `bpjs_rates` | Konfigurasi berlaku per tanggal | Dari codemap; batas upah BPJS & tingkat risiko JKK per PT ikut di konfigurasi |
| `salary_components` | `code`, `name`, `type` (earning/deduction), `is_fixed`, `is_taxable`, rumus | Dari codemap; penanda tunjangan tetap untuk dasar lembur (PAY-U4) |
| `employee_salary_structures`, `employee_salary_items` | Struktur per karyawan berlaku per tanggal + nominal komponen | Dari codemap; nominal hanya SA (digantikan PAY-D2 develop untuk E1) |
| `payroll_periods` | `company_id`, **`period_start`**, **`period_end`**, `status` (`DRAFT`/`CALCULATED`/`LOCKED`/`PUBLISHED`), jenis (`REGULAR`/`THR`) | Tambahan: rentang tanggal (PAY-U8) menggantikan `period` bulan tunggal |
| `payroll_runs` | Eksekusi hitung + snapshot input | Tambahan: versi run, `calculated_at`, tanda tangan/hash input untuk determinisme |
| `payslips`, `payslip_items` | Hasil per karyawan + rincian komponen, BPJS, PPh 21 | Tambahan snapshot: `employee_ref`, nama/PT/homebase saat itu, status kerja, jumlah hari kerja/hadir/Alpha/tanpa upah, jam setara lembur, versi tarif dipakai |
| tautan hak keluar | `payslips.exit_settlement_ref` (id teks, tanpa FK lintas skema) + `payslip_items` bertipe `LEAVE_ENCASHMENT` | Mengikat slip terakhir ke hak keluar di leave (PAY-U6) |
| `leave_types.is_paid` | Bawaan `true` | **Migrasi di skema leave** (P5, jalur penuh), bukan di payroll |

## 5. Akses

Deny-by-default; API yang menyaring nominal (bukan UI). Setiap aksi sensitif tercatat di audit **tanpa nominal mentah**.

| Aksi | SA | HR (`payroll.period.prepare`) | MANAGER | EMPLOYEE |
|---|---|---|---|---|
| Kelola tarif BPJS/TER/PTKP, komponen | Ya | Tidak | Tidak | Tidak |
| Lihat/isi struktur gaji karyawan | Ya | Tidak | Tidak | Tidak |
| Buat periode, hitung, tinjau, kunci, terbit | Ya | Tidak | Tidak | Tidak |
| Tutup periode absensi + tandai siap | Ya | Ya (grant) | Tidak | Tidak |
| Lihat status tahap periode (siap/belum, tanpa angka) | Ya | Ya | Tidak | Tidak |
| Lihat slip semua karyawan | Ya | Tidak | Tidak | Tidak |
| Lihat/unduh slip sendiri | Ya* | Ya | Ya | Ya |
| Layar hak keluar (rupiah) | Ya | Hanya ber-`labor.cost.read` | Tidak | Tidak |

\* bila akun terhubung ke data karyawan. Cakupan PT (D-040) berlaku. Notifikasi/email slip terbit tanpa nominal (PLAN §5.6).

## 6. Aturan hitung (tanpa angka)

Semua tarif, batas, tabel dari konfigurasi berlaku per tanggal (D-012); tidak di-hardcode.

- **BPJS Kesehatan:** porsi perusahaan + karyawan, dasar upah dibatasi batas atas dari konfigurasi.
- **BPJS Ketenagakerjaan:** JHT, JP (batas upah sendiri dari konfigurasi), JKK (tingkat risiko per PT), JKM; porsi perusahaan & karyawan.
- **PPh 21 TER (PP 58/2023):** masa Januari–November memakai tarif efektif bulanan menurut kategori PTKP (A/B/C); **masa pajak terakhir (Desember atau bulan keluar) dihitung ulang** setahun dan selisihnya jadi koreksi. Metode gross/gross-up/net mengikuti OD-1 (pengaturan per PT setelah terjawab).
- **Lembur:** jam setara disetujui dari TM × 1/173 × upah sebulan (pokok + tunjangan tetap) (PAY-U4).
- **Potongan prorata:** Alpha dan cuti/izin tanpa upah = upah sebulan × hari terpotong ÷ pembagi harian (PAY-UOD1); jenis lain dibayar penuh (PAY-U5). Karyawan masuk/keluar di tengah periode: prorata hari kerja.
- **Cuti keluar:** hak cuti dibayar di slip terakhir mengikuti dasar `exitWageBasis` (PAY-U6).
- **THR:** payroll run khusus, prorata bila masa kerja < 12 bulan (PAY-U1).
- **Pembulatan & determinisme:** satu aturan pembulatan rupiah yang didokumentasikan, diterapkan di titik yang sama; input sama → hasil sama sampai rupiah terakhir; hitung dari snapshot, bukan data hidup.

## 7. Peta layar

| Peran | Layar | Isi |
|---|---|---|
| SA (web) | Tarif & konfigurasi | BPJS, TER, PTKP berlaku per tanggal |
| SA | Komponen gaji | Daftar komponen, tetap/tidak, kena pajak |
| SA | Struktur gaji | Tab "Gaji" di detail karyawan; nominal tersamar (klik untuk lihat), riwayat berlaku per tanggal |
| SA | Periode (4 langkah) | Siapkan → Hitung → Tinjau → Kunci/Terbit; tinjau menampilkan tabel slip + **anomali** (mis. selisih besar vs bulan lalu, komponen kosong, karyawan tanpa struktur) |
| SA | Kunci | Dialog konfirmasi "Ketik {periode}" seperti Tutup Periode (`apps/web/src/features/time-management/pages/period-pages.tsx`) |
| SA | Terbit | Ringkasan jumlah slip + notifikasi tanpa nominal |
| HR | Tahap periode | Status siap/belum per tahap, **tanpa angka** |
| Karyawan | Slip saya | Daftar periode + detail + unduh PDF (web, `/absen/slip`) |
| HP | Cek cepat | Slip terbaru, saldo cuti, status pengajuan |
| HP | Pengajuan cepat | Cuti, izin, sakit |

**Tiga bentuk slip, satu sumber data:** kartu web, PDF A4, kartu HP. **PDF adalah sumber kebenaran** tata letak dan angka; kartu web/HP menampilkan data yang sama (dari snapshot slip). PDF dibuat server (pdf-lib, seperti `employee-form-pdf.ts`), tanpa password tahap 1 (digantikan PAY-D5/D9 develop untuk E1), diunduh lewat endpoint ber-auth + audit (PAY-U7).

## 8. Kerangka golden cases

Kategori saja; angka dan pemeriksa menyusul setelah OD-3. Tanpa nama/data nyata.

| # | Kategori |
|---|---|
| G1 | Karyawan normal (satu bulan penuh) |
| G2 | Di atas batas upah BPJS |
| G3 | TER kategori A |
| G4 | TER kategori B |
| G5 | TER kategori C |
| G6 | Masuk di tengah bulan |
| G7 | Keluar di tengah bulan |
| G8 | Keluar + pencairan cuti |
| G9 | Alpha |
| G10 | Cuti tanpa upah |
| G11 | Lembur hari kerja |
| G12 | Lembur hari libur |
| G13 | THR masa kerja < 12 bulan |
| G14 | Hitung ulang masa pajak terakhir (Desember) |

Hasil harus diverifikasi pihak luar sebelum payroll dipakai (PLAN §5.5).

## 9. Ketergantungan & urutan

| Paket | Bergantung pada |
|---|---|
| P0 | – |
| P1 | Izin Oatse/pemilik projek (PAY-U2); db-worker untuk skema |
| P2 | P1; OD-1 untuk PPh 21; OD-3 untuk golden cases; daftar tunjangan tetap; PAY-UOD1 |
| P3 | P2 |
| P4 | P3 |
| P5 | P3; migrasi leave (`isPaid`) + fungsi publik usulan §3 |
| P6 | P4; koordinasi Oatse (Arthasia-Mobile `HRIS/Mat/IOS`) |
| P7 | P3 (run khusus), PAY-U1 |

**Bahan dari HR/finance:** OD-1 (metode PPh 21), OD-3 (verifikator golden cases), daftar tunjangan tetap (dasar lembur), pembagi potongan harian (PAY-UOD1); opsional PAY-OD1 (cut-off; terjawab PAY-D4 develop).

**Catatan codemap:** belum ada kode, jadi `docs/codemap/payroll.md` belum diubah; diperbarui saat P1.
