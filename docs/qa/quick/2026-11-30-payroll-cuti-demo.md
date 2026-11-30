# Dokumentasi Cepat — Payroll + Cuti (demo statis) (2026-11-30)
- **Status:** DEMO · **Tanggal:** 2026-11-30 · **Commit:** f997d0f (berkas `rancangan/` belum di-commit) · **Pemilik:** Mat

## Apa ini
Paket HTML statis (view-only) yang menampilkan rancangan payroll P0, panduan UI, dan contoh layar: payroll SA, akses per peran, tampilan cuti yang dirapikan, serta cek cepat dan pengajuan cepat di HP. Untuk reviewer yang ingin melihat alur sebelum kode P1 dan QA formal. Fokus utama: **cuti**.

## Cara membuka
Buka `docs/features/payroll/rancangan/index.html` di browser (file://, offline). Tanpa login, tanpa saklar, tanpa API. Tiap halaman memuat spanduk "CONTOH — bukan aplikasi; tanpa input/CRUD; data fiktif"; tab berpindah lewat CSS `:target`.

## Layar
| Layar | Aturan yang dicontohkan | Yang perlu diperhatikan |
|---|---|---|
| `demo-cuti.html` — Pengajuan | Formulir contoh dengan satu kolom rentang tanggal (`DateRangePicker`); Alert amber "Saldo cuti tidak cukup…" (D-072 hutang cuti); Alert merah untuk galat pratinjau (tanggal bentrok); daftar pengajuan dengan `LeaveStatusBadge` (satu peta, label saja) | Amber = peringatan, merah = galat; persetujuan paralel Atasan + HR; mencerminkan UI cuti nyata (T5), bukan aplikasi sungguhan |
| `demo-cuti.html` — Detail (Sheet) | Detail pengajuan di Sheet sisi kanan (`DecisionSheet` / `RequestDetailSheet`); langkah persetujuan paralel Atasan + HR (`ApprovalSteps`); tombol footer Tolak / Ambil alih / Setujui | Detail baca-saja = Sheet |
| `demo-cuti.html` — Keputusan (Dialog) | Dialog "Tolak pengajuan" dengan alasan wajib (`DecisionNoteDialog`); Ambil alih juga wajib alasan; Setujui biasa langsung jalan tanpa Dialog | Tombol hanya tampilan |
| `demo-cuti.html` — Saldo Cuti | Tabel saldo per karyawan (Hak / Terpakai / Sisa) dengan pencarian + filter PT | Tabel biasa, bukan DataTable, karena `GET /leave-balances` belum punya paginasi server; angka contoh |
| `demo-cuti.html` — Di slip gaji | PAY-D5: cuti tanpa upah memotong prorata (`isPaid` di P5); PAY-D6: pencairan cuti saat keluar sebagai pendapatan di slip terakhir, status hak keluar menjadi dibayar saat slip terbit | Ilustrasi; angka bukan hasil hitung |
| `demo-app.html` | PAY-D7: cek cepat (slip terbaru, saldo cuti, status) + pengajuan cepat, lebar 390px | Admin payroll hanya di web |
| `demo-akses.html` | D-011, PLAN §5.5: SA penuh · HR `payroll.period.prepare` tanpa angka · EMPLOYEE slip sendiri · MANAGER tanpa menu payroll | Nominal gaji hanya SA |
| `demo-payroll.html` | PAY-D3, D4, D8: tarif, komponen, struktur gaji, periode, tinjau, kunci, terbit, slip | Struktur terpisah dari Upah Grade; tidak diperluas di tahap ini |
| `index.html` | Isi paket, alur per periode, batas modul, matriks akses, peta jalan P0–P7, yang masih terbuka | OD-1 dan OD-3 masih terbuka |
| `panduan-ui.html` | 10 aturan UI, ketidakkonsistenan, tindak lanjut Oatse | Acuan tampilan untuk P1 dan seterusnya |

## Data contoh
Fiktif: "PT Contoh Tambang", "Karyawan Contoh A/B/C", angka bulat palsu berlabel "Angka contoh — bukan tarif resmi dan bukan hasil perhitungan". Tidak ada nama, gaji, NIK, atau email asli.
Bukti visual (di luar repo): `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-11-30-payroll-rancangan/` (mode terang, `demo-app` 390px, `index` dan `demo-cuti` mode gelap).

## Batasan
Tidak nyata: bukan aplikasi sungguhan, tanpa input/CRUD, tanpa API; tampilan bisa sedikit berbeda dari aplikasi; angka bukan hasil hitung. Metode PPh 21 (OD-1) dan verifikator golden cases (OD-3) masih terbuka. Dokumen ini bukan laporan uji dan tidak menggantikan plan/case/run.

## Tautan
Rancangan: `docs/features/payroll/rancangan/index.html` · Desain: [design.md](../../features/payroll/design.md) · Keputusan: PAY-D1…D8 di [README payroll](../../features/payroll/README.md), D-011 · Plan/Cases: belum ada.
