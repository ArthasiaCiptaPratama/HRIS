# Hasil Uji — Cuti, lokal (2026-12-07)
- **Commit:** `9687a75` · **Branch:** `HRIS/Mat/Mac` (working tree berisi perubahan `.claude/*`, `.mcp.json`, `CLAUDE.md` yang tidak terkait; tidak ada perubahan `apps/`/`packages/`) · **Env:** lokal (PostgreSQL 17.11, Supabase lokal 127.0.0.1:54321), API :3000, web :5173 · **Bun 1.4.2, Vitest 5.0.2, Playwright 1.55.0**
- **Plan:** [plans/2026-12-07-cuti-lokal.md](../plans/2026-12-07-cuti-lokal.md) · **Bukti:** `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-07-cuti/` (`hp/` 34 PNG, `desktop/` 35 PNG, `log/` keluaran mentah + `run2.ts`/`world2.ts`). Bukti lama `~/Documents/QA/2026-12-04-cuti/` hanya dirujuk.

## Perintah & ringkasan (run ini, bukan kutipan)
| Perintah | Hasil |
|---|---|
| API: `bun test` 10 file `tests/integration/time-management/leave*.test.ts`, `quick-report`, `tiered-quick-report-schema` + `src/modules/leave/__tests__` | ✔ 189 pass / 0 fail, 15 file, 32,19 dtk (`log/api-suite.txt`) |
| API: `src/core/__tests__/openapi.test.ts` | ✔ 19 pass / 0 fail |
| Web: `vitest run` leave, leave-drafts, leave-type-picker, leave-collective, leave-location-photo, leave-report | ✔ 6 file, 75 test lulus (`log/web-suite.txt`) |
| `bun run typecheck` | ✔ shared, api, web exit 0 |
| `bun run check:boundaries` | ✔ 709 modul, 4642 dependensi, tanpa pelanggaran |
| Playwright `run2.ts hp` (setelah 2 perbaikan skrip) | ✔ 21 langkah, 0 GAGAL (`log/out-hp.txt`) |
| Playwright `run2.ts desktop` | ✔ 20 dari 21 langkah; 1 GAGAL = pemeriksaan skrip (TC-TM-157 desktop, lihat catatan) (`log/out-desktop.txt`) |

Angka sesi utama di commit yang sama, **bukan run saya** (rujukan): api 1878/0, web 770/0, shared 536/0, biome hanya `.mcp.json` dan `roster-edit:584`.

Perbaikan skrip uji (bukan bug produk): urutan hapus `leave_reports` sebelum `leave_requests` di `world2.ts` (run pertama gagal membersihkan, dibereskan manual, lihat Pembersihan); selektor desktop (`/time/cuti`, tombol "Ajukan", "Saya tidak masuk"); pemilih tab "Jenis cuti/izin/sakit" untuk TC-TM-125; Cuti bersama ada di langkah 2 kelompok "Cuti tahunan".

## Hasil per kasus
Tanda: LULUS = dijalankan di 9687a75 pada run ini. "Suite" = test otomatis (di atas). "HP/D" = browser HP/desktop.

| ID | Hasil | Bukti / catatan |
|---|---|---|
| TC-TM-114 | LULUS | API pada dev server: PUT lalu GET foto lokasi, `isMock=true` (belum ada test otomatis; kasus API saja) |
| TC-TM-122 | LULUS | Suite + API langsung rekan: 422 `LOCATION_PHOTO_REQUIRED`, pesan "Cuti tahunan wajib foto lokasi selama masa cuti…" |
| TC-TM-123 | LULUS | Suite + HP/D: cuti tahunan jauh hari tanpa foto terkirim 200 (`hp/08`, `hp/09`). Pengingat hari pertama: suite |
| TC-TM-124 | LULUS | Suite |
| TC-TM-125 | LULUS | HP/D sebagai **HR_ADMIN** (bukan SA; akun SA tidak bisa dibuat lewat script dev): tab "Jenis cuti/izin/sakit" 10 badge "Wajib foto lokasi" (`hp/23`). Jenis Cuti bersama tidak berbadge (sesuai TM-D75). Data lokal juga punya jenis `TA_BA150A` (lihat Temuan) |
| TC-TM-126 | LULUS | Suite |
| TC-TM-127 | LULUS | HP/D: urutan Cuti tahunan, Sakit, Izin (`hp/01`); tanpa hari libur tidak ada "Cuti bersama" di pemilih |
| TC-TM-128 | LULUS | HP/D: "Cuti tahunan" langsung ke "Sebelum mulai" (`hp/04`); suite web |
| TC-TM-129 | LULUS | HP/D: kolom cari tampil pada Izin (9 jenis); batas ≤6 jenis: suite web |
| TC-TM-130 | LULUS | HP/D: "Terakhir dipakai" tampil (`hp/19`); batas 3 dan butir foto: suite web |
| TC-TM-131 | LULUS | HP/D: pilih Sakit hari ini, tautan "Pakai Lapor cepat" membuka dialog "Saya tidak masuk" (`hp/21`) |
| TC-TM-132 | LULUS | HP/D: `Idempotency-Key` ada di POST `/leave-requests`; retry kunci sama: suite web |
| TC-TM-133 | LULUS | HP/D: simpan draf, ubah isi, PUT autosave ≥1 (`hp/10`) |
| TC-TM-134 | LULUS | HP/D: konfirmasi 3 tombol; Buang → 0 kartu; Ya, simpan → 1/10 (`hp/14`, `hp/15`) |
| TC-TM-135 | LULUS | HP/D: muat ulang, Lanjutkan (alasan terbawa), Kirim, kartu draf hilang (`hp/11..13`) |
| TC-TM-136 | LULUS (suite); browser BELUM | Di browser tombol Kirim nonaktif (lampiran belum dipilih), jadi galat 422 hasil injeksi tidak tercapai; dialog tetap terbuka dan tidak ada POST `/leave-requests` (`hp/16`) |
| TC-TM-137 | LULUS (suite+API) | API langsung 422 `LEAVE_DRAFT_INCOMPLETE` fields leaveTypeId/startDate/endDate. Teks "Draf belum lengkap: …" di UI belum teramati |
| TC-TM-138 | LULUS sebagian | HP/D: kartu draf tanggal lewat menampilkan "Tanggal sudah lewat, pilih ulang." (`hp/17`). Jenis nonaktif: BELUM (tidak mengubah Master Cuti) |
| TC-TM-139 | LULUS | Suite |
| TC-TM-140 | LULUS | Suite |
| TC-TM-141 | LULUS | Suite |
| TC-TM-142 | LULUS | Suite + API; aksi SA tidak diuji di browser |
| TC-TM-143 | LULUS | Suite + API (rekan submit draf 404; kasus SA 403 hanya di suite) |
| TC-TM-144 | LULUS | Suite + API langsung: rekan GET/PUT/DELETE/submit draf dan GET pengajuan 404; tanpa login 401; draf utuh |
| TC-TM-145 | LULUS | `openapi.test.ts` 19/0 |
| TC-TM-146 | LULUS | HP/D: alasan terisi, lampiran 0, foto kosong, "Sebelumnya N hari" (`hp/18`) |
| TC-TM-147 | LULUS | Diuji ulang HP dan desktop (pemilih, draf, foto lokasi, Ajukan mirip ini, akses draf, tanpa scroll horizontal halaman maupun dialog). Perbaikan dari run 2026-12-04: lapor cepat memakai karyawan lain sehingga tidak 409 |
| TC-TM-148 | LULUS | Suite (preflight `app.test.ts` tidak dijalankan ulang) + browser lintas-origin: semua POST/PUT draf, pengajuan, laporan 200 di HP dan desktop |
| TC-TM-149 | LULUS | HP: "Batalkan pengajuan", "Ajukan mirip ini", "Ingatkan approver", "Ambil ulang foto lokasi" semuanya 48 px (`hp/22`). Desktop 32 px (`md:min-h-8`, sesuai desain) |
| TC-TM-150..155 | LULUS | Suite `leave-collective-request.test.ts`; TC-TM-151 juga API langsung: 422 `LEAVE_NOT_COLLECTIVE_DAY`, tanggal terdaftar, pesan "Cuti bersama hanya untuk hari cuti bersama di kalender; 2026-12-12 bukan cuti bersama." |
| TC-TM-156 | LULUS | HP/D (hari libur uji +3 hari): banner "Cuti bersama … Kam, 10 Des. Tidak masuk? Ajukan"; dialog tanpa alasan/lampiran/foto; body POST tepat `endDate,leaveTypeId,startDate` + `Idempotency-Key`; banner hilang setelah kirim (`hp/32..34`) |
| TC-TM-157 | LULUS (HP); desktop sebagian | HP: Cuti bersama tampil di langkah 2 kelompok "Cuti tahunan" dan membuka dialog "Ajukan cuti bersama" dengan dua tanggal uji (`hp/26`, `hp/27`); tanpa hari libur tidak tampil. Desktop: kartu "Cuti bersama" tampil di panel kanan (`desktop/26`); klik lanjutan di desktop tidak diulang (skrip gagal memeriksa teks terpotong). 422 hari biasa: API (lihat TC-TM-151) |
| TC-TM-158 | LULUS | HP/D (hari ini = hari libur uji): info "otomatis"; Lengkapi memuat alasan baku `Cuti bersama: <nama>` dan bisa diubah; tanpa kolom lampiran (`hp/28..31`) |
| TC-TM-159 | BELUM | Butuh potongan cron pada tanggal lampau; `chargeCollectiveLeave` memotong semua karyawan terjadwal, bukan hanya akun uji, dan tidak boleh dijalankan di DB lokal bersama. Otomatis: TC-TM-154. Langkah manual di bawah |
| TC-TM-160 | LULUS | Suite `leave-grant-late.test.ts` (1 test gabungan, lulus) |
| TC-TM-161 | LULUS sebagian | Suite: karyawan dengan ADJUST `Import saldo {tahun}:` tidak dapat GRANT. ADJUST manual tanpa prefiks tetap dapat GRANT: tidak ada test (celah) |
| TC-TM-162 | LULUS sebagian | Suite: panggilan berulang `grantAnnual` tanpa GRANT ganda, `grantedAt` tetap. Jalur `runLeaveDaily` → `grantAnnual` tidak diuji (celah) |

## Langkah manual TC-TM-159 (BELUM)
1. Di DB lokal pribadi (bukan data bersama), buat PT uji dengan satu karyawan terjadwal kerja tanpa absen pada tanggal H (kemarin) dan hari libur COLLECTIVE_LEAVE di H.
2. `GET /api/cron/leave-daily` dengan `Authorization: Bearer $CRON_SECRET` (hanya di DB yang boleh dipotong), atau panggil `chargeCollectiveLeave('H')`.
3. Login HR_ADMIN/Atasan, buka rekap/hari absensi karyawan itu pada H: chip "Cuti bersama tanpa pengajuan" tampil (`ATTENDANCE_LABEL_TEXT`). Hapus data uji dan hari libur.

## Pengaman & pembersihan
- Tidak ada pemanggilan `/api/cron/*`. Hari libur uji ada ±2 menit per run (Fase B): 2026-12-07 dan 2026-12-10, nama `__test …`, dihapus di `finally`. Natal 2026-12-24 (asli) tidak tersentuh.
- Snapshot sebelum → sesudah (`world2.ts snap`): `leave_ledger` kind COLLECTIVE 0 → 0; total baris 34 → 34; baris `__test` pada holidays/companies/employees/accounts 0; akun Auth `e2e__test` 0; saklar `leaveLocationPhotoRequired` kembali ke "tidak ada"; berkas cadangan saklar terhapus. Bukti ada di `log/out-hp.txt` dan `log/out-desktop.txt` baris "snap akhir".
- Run pertama gagal di `down` (urutan hapus FK); dibereskan manual dengan `world2.ts down` yang diperbaiki, lalu snapshot kembali sama (34, 0).

## Temuan di luar cakupan (bukan bug yang dilaporkan)
- DB lokal berisi jenis cuti aktif `TA_BA150A` ("BA150A", tanpa wajib foto) yang tidak bertanda `__test` dan tampil di pemilih "Izin berjenjang" (9 jenis). Kemungkinan sisa test lain; tidak dihapus.
- Master Cuti › "Kuota per tahun" 2026 menampilkan "Belum dibagikan" di DB lokal (grant 2026 belum jalan; `leave-daily` akan membagikannya sesuai TM-D89).
- Akun SA tidak dapat dibuat lewat `provisionAccount`; TC-TM-125 diuji sebagai HR_ADMIN.
- Tidak ada test untuk ADJUST manual (TC-TM-161) dan jalur `runLeaveDaily` → grant (TC-TM-162).

**Kesimpulan:** terhadap kriteria plan, semua P1/P2 LULUS atau LULUS sebagian dengan alasan tertulis; BELUM: TC-TM-159 (manual), browser TC-TM-136, UI TC-TM-137, jenis nonaktif TC-TM-138, desktop TC-TM-157 (lanjutan klik). Tidak ada bug baru. **Bug terbuka:** tidak ada.
