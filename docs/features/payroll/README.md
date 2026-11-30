# Payroll

> **Kode prefix:** `PAY` · **Fase:** 8 · **PIC:** Mat · **Branch:** `HRIS/Mat/Mac` · **Saklar `FEATURES`:** usulan `payroll` (belum ada)
> **Status:** Berjalan — P0 rancangan (kode P1 menunggu izin Oatse/pemilik projek)

Komponen & struktur gaji, BPJS, PPh 21 TER, periode hitung → tinjau → kunci → terbit, slip gaji. Nominal gaji hanya SUPER_ADMIN.

Dokumen fitur ini: **README** (status, checklist, keputusan) · [design.md](design.md) (rancangan P0, sumber kebenaran) · [log.md](log.md) · rancangan HTML: [rancangan/index.html](rancangan/index.html). Induk: [PROGRESS](../../PROGRESS.md).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

### Paket P0–P7 (menggantikan checklist Fase 8 lama, 2026-11-30)
- [~] **P0 — Rancangan + panduan UI + demo statis**
  - [x] [design.md](design.md) (Markdown) ditulis; rancangan HTML/demo statis di [rancangan/](rancangan/index.html) (7 berkas, fokus cuti; lihat dokumentasi cepat QA)
  - [ ] Keputusan OD-1 (metode pajak) dan OD-3 (verifikator); OD-2 terjawab PAY-D1
- [ ] **P1 — Fondasi** (menunggu izin Oatse/pemilik projek, PAY-D2)
  - [ ] Skema + migrasi lokal
  - [ ] Konfigurasi tarif BPJS, TER, PTKP; CRUD tarif/komponen/struktur gaji per karyawan
  - [ ] Policy deny-by-default + audit
  - [ ] Test 200/400/401/403
  - [ ] Layar web di balik saklar `payroll`
- [ ] **P2 — Mesin hitung (TDD)**
  - [ ] BPJS, lembur, potongan prorata
  - [ ] PPh 21 TER + hitung ulang masa pajak terakhir (setelah OD-1)
  - [ ] Golden cases disusun & diverifikasi pihak luar (setelah OD-3)
- [ ] **P3 — Periode:** hitung → tinjau → kunci → terbit; snapshot; notifikasi tanpa nominal
- [ ] **P4 — Slip:** web, PDF server (pdf-lib), `/absen/slip`
- [ ] **P5 — Integrasi TM/cuti:** periode tertutup, lembur, Alpha, cuti tanpa upah (kolom `isPaid` di `leave_types`, migrasi leave jalur penuh), hak keluar → slip terakhir
- [ ] **P6 — App HP:** Arthasia-Mobile `HRIS/Mat/IOS`, cek cepat + pengajuan cepat, koordinasi Oatse
- [ ] **P7 — THR**

## Keputusan

Isi lengkap di [decisions.md](../../decisions.md).

- [D-011](../../decisions.md#d-011) Gaji hanya SA; HR ber-grant tutup periode absensi
- [D-012](../../decisions.md#d-012) BPJS + PPh 21 TER otomatis, tarif dari tabel

**Keputusan baru** (prefix `PAY-D1`, `PAY-D2`, …; tulis lengkap di sini, lalu daftarkan di indeks [PLAN §8](../../PLAN.md#8-keputusan-adr-ringkas) saat digabung ke develop):

| ID | Keputusan | Alasan / sumber |
|---|---|---|
| PAY-D1 | THR dihitung sistem sebagai payroll run khusus, termasuk prorata < 12 bulan (menjawab OD-2). | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D2 | PIC Mat; kode P1 dimulai setelah izin Oatse/pemilik projek (fitur di luar MVP dibekukan sejak 2026-11-03). | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D3 | Struktur gaji payroll terpisah dari Upah Grade (TM-D6, halaman Upah Grade). Nominal hanya SA (D-011). Upah Grade tetap untuk estimasi/dashboard. THL di luar payroll (KTR-D8). | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D4 | Lembur di slip = jam setara lembur disetujui dari TM (pengali TM-D6 sudah diterapkan TM) × 1/173 upah sebulan (upah = pokok + tunjangan tetap; daftar tunjangan tetap diminta dari HR). | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D5 | Alpha dan izin/cuti tanpa upah memotong prorata; jenis lain dibayar penuh. Sakit berkepanjangan → Backlog. Penanda `isPaid` (bawaan true) di `leave_types` pada P5. | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D6 | Hak cuti karyawan keluar dibayar lewat slip terakhir; status hak keluar menjadi dibayar otomatis saat slip terbit; layar hak keluar tetap seperti sekarang (rupiah: SA/HR ber-`labor.cost.read`). Slip orang lain hanya SA; setiap karyawan melihat slipnya sendiri. | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D7 | Slip di web + HP + PDF server-side (pdf-lib, seperti `employee-form-pdf.ts`). PDF tanpa password tahap 1, unduh lewat endpoint ber-auth + audit, email tanpa nominal. App HP = cek cepat (slip terbaru, saldo cuti, status pengajuan) + pengajuan cepat (cuti/izin/sakit); admin payroll hanya di web. | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |
| PAY-D8 | Periode payroll = tanggal mulai + akhir, bawaan satu bulan kalender per PT (cut-off bisa ditambah tanpa migrasi). | Kata pengguna (Mat) 2026-11-30, brainstorm supervisor |

Catatan: semua PAY-D di atas diratifikasi pemilik projek saat digabung ke develop.

## Keputusan terbuka

- [OD-1](../../decisions.md#od-1) Metode PPh 21 (gross / gross-up / net). Rencana: jadikan pengaturan per PT setelah HR/finance menjawab. **Tetap terbuka.**
- ~~[OD-2](../../decisions.md#od-2) THR dihitung sistem?~~ **Terjawab: PAY-D1** (hanya ditandai di README ini; `decisions.md` diperbarui saat merge ke develop).
- [OD-3](../../decisions.md#od-3) Verifikator golden cases payroll. **Tetap terbuka.**
- **PAY-OD1** Cut-off periode payroll (bukan bulan kalender)? Ditunda pengguna; bawaan bulan kalender (PAY-D8).
- **PAY-OD2** Pembagi potongan harian (mis. 21/22/25 hari kerja, atau 30 hari kalender)? Menunggu HR.

OD baru: `PAY-OD1`, … (tulis di sini + ringkasan di [PROGRESS](../../PROGRESS.md#keputusan-terbuka)).

## Kode

Detail modul: [payroll](../../codemap/payroll.md). Belum ada kode payroll.

## QA

Dokumentasi cepat (DEMO, bukan laporan uji): [qa/quick/2026-11-30-payroll-cuti-demo.md](../../qa/quick/2026-11-30-payroll-cuti-demo.md).

Aturan & templat QA: skill `hris-qa-docs` ([docs/qa/README.md](../../qa/README.md)).
