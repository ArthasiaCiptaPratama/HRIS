# Teks cuti lebih ringkas — 2026-12-07
- **Agen:** ui-unslop · **Section:** tm-leave · **Commit/branch:** belum di-commit (HRIS/Mat/Mac)
- **Keputusan terkait:** TM-D65/D75 (lampiran & foto tetap disebut), TM-D77 (pemilih dua langkah tetap), TM-D79/D81 (draf), TM-D86 (tombol 48 px di HP), TM-D94 (cuti bersama)

## Layar yang berubah
| Layar / rute | Apa yang berubah | Alasan |
|---|---|---|
| `/time/cuti`, `/absen/cuti` beranda | Deskripsi halaman, petunjuk kartu awal dan kartu saldo dipendekkan; "ditahan" → "menunggu"; judul bagian berbobot 500 | Teks panjang dan berulang |
| Dialog Ajukan (form) | Kotak jenis disatukan: nama, keterangan, chip syarat, aturan batas hari, dan tombol "Ganti jenis" dalam satu kotak; baris "Berkas: … — wajib dilampirkan" yang dobel dihapus; nama berkas pindah ke bawah isian Lampiran; pesan pratinjau/galat dipendekkan | Syarat yang sama tampil 3 kali |
| Dialog Saya tidak masuk | Kotak kuning kuota (angka "2" patah baris) diganti panel abu-abu dua baris; deskripsi dan petunjuk jenis dipendekkan | Bukan peringatan, dan tata letak rusak |
| Dialog Saya tidak masuk: pilihan jenis | Mode ringkas `CompactTypePicker plain`: hanya nama jenis (tanpa keterangan & chip syarat); keterangan & syarat tetap di Lengkapi laporan dan form Ajukan | Pilihan pengguna: jenis di sini hanya draf, daftar jadi pendek |
| Dialog Lengkapi laporan | Baris berkas dobel dihapus, nama berkas di bawah isian Lampiran, deskripsi hanya rentang + hari | Pengulangan |
| Pemilih jenis ("Sebelum mulai") | Butir foto lokasi dipendekkan (batas waktu tetap); "Tidak ada yang perlu disiapkan"; heading berbobot 500 | Kalimat terlalu panjang |
| Foto lokasi (form & dialog Kirim bukti lokasi) | Catatan "sebelum masa cuti" jadi label "Foto lokasi" + satu baris; tombol kamera/ambil ulang/hapus min 48 px di HP | Konsisten dengan isian lain, target sentuh |
| Draf, banner & dialog cuti bersama | Deskripsi dipendekkan; "Disimpan …" huruf besar | Ringkas |
| Admin: Persetujuan, Saldo, Master Cuti | Deskripsi halaman & dialog dipendekkan; kolom "Kategori" → "Jenis", "HRD" → "HR"; "Dokumen wajib" → "Lampiran wajib" dengan petunjuk "0 = selalu, kosong = opsional" di bawah isiannya | Istilah konsisten dengan sisi karyawan |

## Teks (sebelum → sesudah)
| Lokasi | Sebelum | Sesudah |
|---|---|---|
| Deskripsi halaman cuti | Hanya hari kerja jadwal yang dihitung. Cuti tahunan memotong saldo; izin dan sakit tidak. Persetujuan oleh Atasan dan HR. | Dihitung per hari kerja, disetujui Atasan dan HR |
| Kartu "Hari ini saya tidak masuk" | Lapor sekarang, lengkapi alasan & berkas nanti (maks 7 hari). | Lapor sekarang, lengkapi alasan nanti |
| Kartu "Rencanakan cuti / izin" | Pilih jenis, tanggal, dan kirim ke Atasan & HR. | Pilih jenis dan tanggal |
| Kartu saldo | Hangus 31 Des 2026 — sisa tidak dibawa ke tahun berikutnya. | Hangus 31 Des 2026, sisa tidak dibawa |
| Kartu saldo | Jatah 12 · terpakai 0 · ditahan 0 | Jatah 12 · terpakai 0 · menunggu 0 |
| Saldo minus | Hutang cuti — dilunasi dari jatah tahun berikutnya. | Hutang, dipotong dari jatah tahun depan |
| Form: aturan izin | Jatah 3 hari per pengajuan; kelebihannya memotong cuti tahunan. | Lebih dari 3 hari memotong cuti tahunan |
| Form: berkas | Berkas: Undangan pernikahan — wajib dilampirkan (+ label "Lampiran — Undangan …") | Label "Lampiran * wajib", nama berkas di bawah isian |
| Form: pratinjau | 1 hari kerja terhitung: 08 | 1 hari kerja (tgl 08) |
| Form: izin melebihi jatah | 2 hari Izin menikah + 1 hari memotong cuti tahunan (saldo 2026) karena melebihi jatah 3 hari. | 1 hari memotong cuti tahunan (saldo 2026), melebihi jatah 3 hari |
| Form: saldo kurang | … dibutuhkan 3 hari. Kurangi jumlah hari atau pilih jenis lain. | … butuh 3 hari. Kurangi hari atau pilih jenis lain. |
| Form: saldo hangus | … Cuti tahunan untuk tanggal ini tidak dapat diajukan. | … Pilih tanggal lain. |
| Foto lokasi (sebelum masa cuti) | Jenis ini memakai foto lokasi. Ambil fotonya pada hari cuti lewat tombol "Kirim bukti lokasi" di pengajuan Anda. | Foto lokasi / Ambil fotonya pada hari cuti lewat "Kirim bukti lokasi" di kartu pengajuan. |
| Sebelum mulai: foto | Foto lokasi dengan kamera, diambil saat cuti berlangsung, sekali, paling lambat tanggal selesai. Kami ingatkan di hari pertama & terakhir. | Foto lokasi dengan kamera saat cuti berlangsung, paling lambat hari terakhir. |
| Saya tidak masuk: kuota | Sisa kuota … 2 dari 2. Laporan yang dibatalkan tetap dihitung. Boleh mulai 7 hari ke belakang sampai hari mendatang, maksimal 7 hari kalender. | Sisa kuota lapor cepat bulan ini: 2 dari 2 / Mulai paling awal 7 hari lalu, maksimal 7 hari kalender. Laporan yang dibatalkan tetap dihitung. |
| Kartu laporan | Lengkapi alasan sebelum …; lewat dari itu laporan diputuskan otomatis. | Lengkapi alasan sebelum …, setelah itu diputuskan otomatis |
| Tombol lonceng | Maksimal 2 kali per hari, jarak 1 jam. | Maks 2 kali sehari, jeda 1 jam |
| Dialog Kirim bukti lokasi | … Foto diambil dari kamera langsung bersama lokasi GPS; boleh diambil ulang sampai hari terakhir (yang terbaru dipakai). | … Bisa diambil ulang sampai hari terakhir cuti. |
| Dialog cuti bersama | Jenis: Cuti bersama. Cukup pilih tanggal, lalu kirim. / Memotong saldo cuti tahunan (boleh minus). Tanpa lampiran & foto. Disetujui Atasan & HR. | Tanpa alasan, lampiran, atau foto / Memotong saldo cuti tahunan, boleh sampai minus. |
| Simpan sebagai draf? | Isian Anda bisa dilanjutkan nanti dari daftar draf. Foto lokasi tidak ikut disimpan. | Lanjutkan nanti dari Draf saya. Foto lokasi tidak ikut disimpan. |
| Persetujuan (admin) | Setiap pengajuan disetujui Atasan dan HR. Lampiran (mis. surat dokter) dapat dibuka dari kartu pengajuan. | Setiap pengajuan disetujui Atasan dan HR |
| Saldo Cuti (admin) | Saldo per tahun jatah; sisa hangus 31 Desember dan tidak dibawa … Saldo minus = hutang yang dilunasi akhir Januari. | Sisa hangus 31 Desember. Saldo minus adalah hutang, dilunasi akhir Januari. |
| Master Cuti › jenis (admin) | Wajib/opsional mengikuti "Dokumen wajib bila > hari" (0 = selalu wajib). Kosongkan kolom itu agar lampiran tetap opsional. | Label "Lampiran wajib bila > hari", petunjuk "0 = selalu, kosong = opsional" |

Teks yang diuji test (mis. "Sisa kuota lapor cepat bulan ini", "maksimal 7 hari kalender", "Ambil fotonya pada hari cuti", "Yang perlu disiapkan", "Semua hari memotong cuti tahunan", pesan 422 foto lokasi & cuti bersama) sengaja dipertahankan.

## File
- `apps/web/src/features/time-management/pages/leave-page.tsx`
- `apps/web/src/features/time-management/pages/leave-admin-pages.tsx`
- `apps/web/src/features/time-management/components/leave-type-picker.tsx`
- `apps/web/src/features/time-management/components/location-photo.tsx`
- `apps/web/src/features/time-management/components/leave-collective.tsx`
- `apps/web/src/features/time-management/components/leave-drafts.tsx`
- (pilihan jenis ringkas: prop `plain` di `CompactTypePicker`/`TypeRow`, dipakai `ReportDialog`)
- `leave-status.tsx` tidak diubah (sudah bersih).

## Verifikasi
- `bun run typecheck`: lulus (shared, api, web)
- `bunx biome ci .`: hanya temuan lama (`.mcp.json` format, `roster-edit.service.ts:584`)
- `cd apps/web && bunx vitest run tests/leave.test.tsx tests/leave-report.test.tsx tests/leave-drafts.test.tsx tests/leave-type-picker.test.tsx tests/leave-location-photo.test.tsx tests/leave-collective.test.tsx`: 6 file, 75 test lulus
- Browser: ✔ sisi karyawan (beranda, pemilih jenis, Sebelum mulai, form, draf, Saya tidak masuk) di 390×844 dan 1280×800, DB lokal, data `e2e__test` dibuat dan dihapus. Halaman admin: belum diverifikasi di browser (hanya vitest).
- Screenshot sebelum/sesudah: `~/Documents/HRIS/QA/2026-12-07-unslop-tm-leave/`

## Catatan / belum dikerjakan
- Chip "Berkas: …" di kotak jenis dan nama berkas di bawah isian Lampiran masih sama isinya (sengaja: ringkasan vs tempat unggah).
