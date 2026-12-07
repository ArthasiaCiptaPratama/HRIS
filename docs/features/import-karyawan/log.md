# Log — Import data karyawan

### 2026-12-04 — Perbaikan IMP-D7: penyaring Sudah/Belum & profil lama tidak mematikan data pasangan (Oatse)
- **Dikerjakan:** temuan saat cek "kolom dikenali" staging gel. 50. (1) "Sudah Memiliki Anak?" dijawab Sudah/Belum (bukan Ya/Tidak) → tidak dikenali penyaring → tanpa profil tersimpan Pemetaan muncul lagi; penyaring kini dua pilihan umum (ya/tidak, yes/no, sudah/belum, ada/tidak ada, punya/tidak punya), tetap hanya ekspor Form + judul "?". (2) Profil Form Kandidat staging (24 Nov, sebelum IMP-D7) menandai Pekerjaan/Alamat Kerja/Tempat Lahir 2/Tanggal Lahir 2 "diabaikan" → data pasangan terbuang diam-diam; kini "diabaikan" di profil tidak menimpa kolom yang dikenali kelompok Form (`ColumnSuggestion.formGroup`, pola D-060). "Diabaikan" manual pada kolom di luar kelompok tetap dihormati.
- **Keputusan:** bagian IMP-D7 (persetujuan supervisor atas nama pengguna).
- **Verifikasi:** test regresi shared memakai kunci profil staging (tanpa data) + isi Sudah/Belum; file asli lokal (tidak di-commit): kedua Form 0 kolom meragukan tanpa profil, Kandidat dengan profil staging 163/167 terpetakan. Hasil cek lengkap di RELEASE §2 #136.
- **Masalah / catatan:** fixture awal IMP-D7 memakai isi palsu Ya/Tidak untuk semua penyaring sehingga bug (1) lolos test.
- **Berikutnya:** rilis susulan (butuh kata pengguna); usulan isi ulang data pasangan staging dengan mode "Isi yang kosong saja".

### 2026-12-04 — Ekspor Form ACP otomatis melewati Pemetaan (IMP-D7)
- **Dikerjakan:** deteksi ekspor Form di posisi Timestamp mana pun; metadata pertanyaan filter/email/Timestamp tak ditandai kuning; kolom kembar hanya bersaing dengan field yang belum dikenali sebagai kelompok/keluarga/lampiran; alias alamat domisili/KTP memakai sinonim kamus biasa; `spouseGender` tersimpan pada anggota pasangan; nama keluarga numerik dan teks keluarga/kontak darurat yang hanya berisi nol dianggap kosong; profil menandai kolom yang telah dikonfirmasi; panel Pemetaan memungkinkan memilih baris judul.
- **Keputusan:** IMP-D7 mengganti butir D-061 “Jenis Kelamin 2 = Anak 1” menjadi gender pasangan.
- Profil tersimpan tidak mengubah kolom metadata Form. Email Address/Alamat email dipetakan sebagai sumber fallback untuk Email pribadi; fallback valid dipakai hanya saat Email Pribadi kosong, dan fallback duplikat atau sudah digunakan dikosongkan dengan peringatan.
- Pratinjau menandai email fallback dengan gaya muted dan hint sumber. Pengeditan manual mengalahkan fallback; mode Isi yang kosong saja tetap menjaga email yang sudah ada.
- **Verifikasi:** shared typecheck + 560 test ✔; web 4 file terkait + 54 test dan typecheck alias sementara ✔; API integrasi `employee/import.test.ts` pada PostgreSQL lokal 50 test dan typecheck alias sementara ✔; boundaries ✔; Biome seluruh repo ✔ (47 peringatan); `git diff --check` ✔.

### 2026-12-04 — Lindungi nomor identitas dan rekening saat import (Oatse, via Codex luna-high)
- **Dikerjakan:** shared `bank-account.ts` memusatkan alias dan panjang rekening; `normalizeImportRow` memperingatkan sel identitas/rekening numerik dan panjang rekening tak biasa; form bank menampilkan hint; template publik berformat Teks dan kini memiliki No. KK.
- **Keputusan:** aturan panjang hanya peringatan; bank tak dikenal tidak diperiksa. Sumber panjang rekening dicatat sebagai indikasi media dan data staging, belum dikonfirmasi resmi.
- **Sumber panjang rekening:** media (Bisnis.com 2022-01-23, Metro TV) + pola data staging 2026-12-04; belum dikonfirmasi resmi bank/HR (persetujuan supervisor atas nama pengguna, 2026-12-04).
- **Verifikasi (tree utama):** `bun run typecheck` ✔ · `bunx biome ci .` ✔ · `check:boundaries` ✔ · shared 551 ✔ · web 21 berkas/156 test ✔ (import-template, employee-import, import-*, data-changes, payroll, onboarding, employee-create) · API contract/import 138 ✔.
- **Berikutnya:** RELEASE #133 kandidat gel. 49.

Entri terbaru di **atas**. Format satu entri (salin):

```
### 2026-11-24 — Mode import selalu tampil (IMP-D5 diperbarui) (Oatse)
- **Dikerjakan:** KUTIPAN PENGGUNA 2026-11-24 "fix problem select mode is hidden in first look, change to always show up" (via supervisor-36). `import-page.tsx`: hapus state `modeOpen`, tombol "· Ubah" + chevron, dan lipatan; 3 `ChoiceCard` selalu tampil di bawah judul kecil "Mode import" (radiogroup berlabel), tetap di atas kotak unggah. `import-guide.tsx` tidak menyebut "Ubah" (tidak diubah).
- **Keputusan:** IMP-D5 poin (5) diperbarui: mode tidak lagi dilipat (membalik pangkas "sekali lihat" 2026-11-19 untuk mode saja).
- **Verifikasi:** typecheck ✔ · `bunx biome ci .` ✔ (1 peringatan lama) · boundaries ✔ · web 65 file / **453** ✔ (`employee-import`: kartu tampil tanpa klik, tanpa tombol Ubah, tetap tampil setelah memilih). Screenshot dev lokal akun HR `QA/2026-11-24-sidebar-dashboard-absen/04-import-mode-unggah-hr.png`.
- **Masalah / catatan:** —
- **Commit:** `957a686` (kode + test), disetujui supervisor-79 atas nama pengguna setelah memeriksa screenshot 04; di-push ke `HRIS/Oatse/Linux-Windows`.
- **Berikutnya:** ikut rilis staging berikutnya (RELEASE §2 #111).

### 2026-11-19 — Perbaikan uji staging gel. 34: lompat ke sel & hitungan Lengkapi data (IMP-D6) (Oatse)
- **Dikerjakan:** `sheet/sheet-grid.tsx`: virtualizer kolom memakai `paddingStart` = lebar kolom beku (posisi kolom & gulir dalam koordinat yang sama) → lompat dari "Perlu diperbaiki" ke kolom kanan (mis. No. HP) kini benar-benar memperlihatkan sel; sebelumnya meleset sebesar lebar kolom Nama. `complete-step.tsx`: selama pratinjau dihitung ulang, hitungan PT/Status langsung ikut pilihan bawaan; setelah pratinjau kembali, hasil server dipakai.
- **Keputusan:** —
- **Verifikasi:** typecheck ✔; biome ✔ (1 warning lama); web 65 file / 450 test ✔ (baru `import-sheet-jump` 1 + langkah tunggu di test PT; keduanya gagal tanpa perbaikan). Zen headless 977 px lokal: lompat ke No. HP → sel di tepi kanan terlihat; ke PT → tepat di kanan kolom beku (`paket-b/977-lompat-no-hp-sesudah.png`).
- **Masalah / catatan:** "kolom tanpa judul" yang terlihat supervisor = kolom yang separuhnya tertutup kolom beku (judulnya ikut tertutup), sama seperti Excel. Temuan 2 tidak terulang di lokal (pratinjau cepat); penyebabnya jeda pratinjau ulang di staging.
- **Berikutnya:** ikut rilis staging gelombang berikutnya (butuh kata pengguna).

### 2026-11-19 — Paket B2: pilih blok di grid Pratinjau (IMP-D6) (Oatse)
- **Dikerjakan:** `sheet/sheet-grid.tsx`: `anchor` blok (Shift+panah, Shift+klik, seret), salin blok TSV, tempel ke blok (satu nilai mengisi blok), Delete blok, Esc, `aria-selected` pada sel blok, penanda `bg-brand-soft`.
- **Keputusan:** —
- **Verifikasi:** typecheck ✔; biome ✔ (1 warning lama); web test ✔ (employee-import 25, baru 2 test B2); uji visual 1440 px `paket-b/1440-b2-blok.png`.
- **Masalah / catatan:** uji tempel sungguhan oleh pengguna lulus (14:57 WIB) untuk B1; tempel ke blok dari Excel belum diuji pengguna.
- **Berikutnya:** paket C (wizard/riwayat) setelah uji dengan staf HR; rilis staging sesuai antrean.

### 2026-11-19 — Paket B3 API: audit sel yang diubah (IMP-D6) (Oatse)
- **Dikerjakan:** API `employee-import.schema.ts` `editedCells` opsional di commit; `employee-import.service.ts` `summarizeEditedCells` → audit `employee.import.completed`; test integration (audit tanpa nilai, isian tak dikenal 400, regresi HR tanpa izin). Dikerjakan di worktree terpisah supaya API dev tidak restart selama pengguna menguji tempel, lalu di-cherry-pick (`57ab6f3`).
- **Keputusan:** — (IMP-D6 butir 1: audit tanpa nilai)
- **Verifikasi:** typecheck ✔; biome ✔ (1 warning lama); API 1.434 test ✔ (import + openapi 63). Uji tempel sungguhan dari Excel oleh pengguna ✔ (14:57 WIB).
- **Masalah / catatan:** OpenAPI `EmployeeImportCommit` bertambah field opsional `editedCells` → kabar Mat ditunda (supervisor).
- **Berikutnya:** B2 pilih blok.

### 2026-11-19 — Paket B: cari, editedCells (web), grid tanpa celah (IMP-D6) (Oatse)
- **Dikerjakan:** kotak cari nama/NIP (`preview-step.tsx`); web mengirim `editedCells` saat Simpan (`api.ts`, `import-page.tsx`; API membuangnya sampai B3-API digabung); grid mengisi lebar kotak (`stretchColumns`) & tinggi mengikuti isi dengan batas sisa layar, tebal scrollbar diukur; kotak "Perlu diperbaiki" maks 5 baris (KUTIPAN PENGGUNA "otomatis fill gada gap" via supervisor). API audit `editedCells` dikerjakan di worktree `HRIS-b3` (commit lokal `25da3ed`, integration 63 ✔) dan ditahan supaya API dev tidak restart selama pengguna menguji tempel.
- **Keputusan:** —
- **Verifikasi:** typecheck ✔; biome ✔ (1 warning lama); web 63→64 file test ✔ (baru `import-sheet-grid` 3). Uji visual 977/1440/1630 px × 3/13/2.000 baris (`paket-b/`): lebar penuh tanpa celah, tinggi pas isi (selisih 0 px), 2.000 baris dibatasi sisa layar & bisa digulir sampai baris 2.000.
- **Masalah / catatan:** `f6260c7` sempat masuk dengan 1 error lint test, diperbaiki `7bde3ca`. Temuan lama: tombol Simpan berlabel "Simpan 0 lampiran" saat tidak ada baris siap (dinonaktifkan; label membingungkan) — usulkan "Simpan" saja.
- **Susulan:** tombol "Tampilkan kolom lain" pindah ke toolbar atas; keterangan "Baris N · Nama" diganti pesan error sel terpilih saja; rincian non-error ke tooltip sel Hasil (jawaban dialog pengguna via supervisor). Web 446 ✔.
- **Berikutnya:** gabung B3-API setelah uji tempel; B2.

### 2026-11-19 — Paket B: spike B0 + B1 Pratinjau seperti spreadsheet (IMP-D6) (Oatse)
- **Dikerjakan:** spike B0 (TanStack Table + Virtual, 2.000×40) → GO. B1: shared `import/edits.ts` (`applyCellEdits`, `editedCellList`); web `import/sheet/` (`sheet-grid.tsx` grid tervirtualisasi: kolom beku, kunci per slot, overscan 6, `scrollPaddingStart` kolom beku, editor teks & dropdown, keyboard, tempel TSV, undo, ARIA grid + `aria-activedescendant`; `clipboard.ts` `parseClipboardGrid`; `preview-sheet.tsx` kolom penting + error + "Kolom lain", PT/Status/Struktur Organisasi per baris, validasi instan, keterangan baris aktif), `preview-step.tsx` (tabel lama diganti grid, kotak Perlu diperbaiki → lompat ke sel), `import-page.tsx` (`edits` + cap waktu sel, pratinjau ulang 1 dtk, `beforeunload`, unduh baris memakai ubahan), `template/build-template.ts` `FIXED_CHOICES`; dependensi `@tanstack/react-virtual` 3.14.25 (tepat).
- **Keputusan:** IMP-D6.
- **Verifikasi:** typecheck ✔; biome ✔ (1 warning lama); boundaries ✔; shared 408 test ✔ (baru `import-edits` 4); web 63 file / 441 test ✔ (employee-import 20, baru `import-sheet-clipboard` 3). Uji visual Zen headless akun HR tanpa izin data pribadi 977 + 1440 px `QA/2026-11-19-import-ux/paket-b/`: PT "PNR" & No. HP salah dibetulkan di sel → pratinjau server 12 siap · 1 perlu diperbaiki; kolom 🔒 terkunci & disamarkan. Temuan visual diperbaiki: sel PT tidak bisa diubah bila hanya satu PT.
- **Masalah / catatan:** tempel sungguhan dari Excel belum diuji di peramban (event sintetis Firefox kosong; clipboard pengguna tidak dipakai) — menunggu dicoba pengguna. Kontrak API belum berubah (audit `editedCells` = B3).
- **Berikutnya:** uji tempel oleh pengguna; B2 pilih blok; B3 audit `editedCells` + cari.

### 2026-11-19 — Pangkas paket A "sekali lihat" (IMP-D5) (Oatse)
- **Dikerjakan:** web `features/employee/import/`: `import-page.tsx` (mode dilipat, template tautan, 🔒 di Rincian, Pemetaan dilewati otomatis + `goMapping`, Selesai satu baris, dialog Simpan/lampiran pendek), `mapping-step.tsx` (`mappingHasIdentity`/`mappingReviewColumns` diekspor), `complete-step.tsx` (kartu wajib bernomor + `DoneLine` ✔, Mirip paling atas), `unit-matching.tsx` (hanya yang perlu dipilih/diubah di layar + "Lihat semua (N)"), `preview-step.tsx` (ringkasan satu baris, `issueShort` + tooltip), `attachments-panel.tsx` (satu baris progres + Rincian), `import-guide.tsx` (hanya langkah aktif terbuka), `info-tip.tsx` baru, `labels.ts` `issueShort`. Sesi hris-14 terputus restart 12:00; dilanjutkan dari working tree.
- **Keputusan:** IMP-D5 butir (7) "sekali lihat" + Pemetaan dilewati otomatis.
- **Verifikasi:** typecheck ✔; biome ✔ (1 warning lama `roster-edit.service.ts`); boundaries ✔; web 62 file / 434 test ✔ (employee-import 16, import-attachments 5). Uji visual Zen headless akun HR Admin 977 px + 1440 px (iframe) `QA/2026-11-19-import-ux/sesudah-pangkas/`; temuan uji visual diperbaiki: unit dari profil tersimpan ikut tampil, nilai dobel "PKWT [PKWT ▾]". Susulan (tinjauan supervisor): stepper 4 langkah sejak Unggah, "Pemetaan kolom" hanya disisipkan bila langkahnya tampil (test + screenshot `977-01-unggah`).
- **Masalah / catatan:** Selesai & panel lampiran belum diverifikasi visual (tidak menulis DB lokal); DB lokal tanpa job `qa-ux*`.
- **Berikutnya:** paket B spike B0 (TanStack Table + react-virtual).

### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-11-19 — Import ramah pengguna awam: analisis + paket A (IMP-D5) (Oatse + worker Codex)
- **Dikerjakan:** analisis alur (screenshot lokal `QA/2026-11-19-import-ux/01–07`, bukti staging: 5 import semuanya oleh Super Admin, 0 oleh HR; 20/121 baris error, ±60% masalah error = salah format NPWP/No. HP/email) → 6 jawaban pengguna → paket A: pesan error sehari-hari (`row.ts`, `labels.ts`), Pratinjau tanpa geser (`preview-step.tsx`), pemetaan ringkas (`mapping-step.tsx`, Codex), template HRIS (`template/build-template.ts`, Codex), Unggah mode di atas + catatan 🔒 + tombol template (`import-page.tsx`), daftar master baru + tanda mirip (`complete-step.tsx`, shared `findSimilarMaster`), panduan, teks dialog/toast/pesan file (`parse-file.ts`, `attachments-panel.tsx`).
- **Keputusan:** IMP-D5 (README).
- **Verifikasi:** lihat entri commit (test import shared/web, typecheck, biome, boundaries; uji visual lokal).
- **Masalah / catatan:** alasan lampiran Drive per item (`reason`) berasal dari API — belum ditinjau (paket A tanpa ubah API). Konfirmasi baru untuk "Ganti file"/"Simpan" tidak ditambahkan (butuh sketsa).
- **Tambahan (jawaban pengguna 11:23 WIB):** satu tautan pemegang bagan di atas tabel; dialog "Ganti file?" & "Simpan N karyawan?" (judul ikut lampiran bila tanpa karyawan); teks kartu/panel/alasan lampiran (`open-attachments.tsx`, `attachments-panel.tsx`, api `employee-import-attachments.service.ts` teks saja); bilah tombol Pratinjau bisa turun baris. Verifikasi: web import 45 ✔, api `import-attachments` 8 ✔, shared 138 ✔, typecheck/boundaries ✔. Catatan uji: tab headless di latar menahan animasi (judul halaman `animate-fade-up` kosong, dialog tertutup tetap terlihat) — perilaku browser untuk tab tersembunyi, bukan bug paket A. Data uji lokal: karyawan dummy QA-UX-01/02 + 2 job lampiran gagal (kartu "belum selesai" di akun HR lokal) — dibersihkan setelah ada kata pengguna.
- **Berikutnya:** rencana paket B versi spreadsheet (arahan pengguna 11:30 WIB).

### 2026-11-16 — Kolom Grade/Level = kode level HR (IMP-D4) (Oatse)
- **Dikerjakan:** `employee-import.service.ts` — diff kode HR (`hrLevelCode`), tanpa master Grade (cek arsip & nama baru dihapus), peringatan `HR_LEVEL_*` di Pratinjau (`levelVotes`, `knownPosition`), simpan `hrLevelCode` + `fillEmptyPositionLevels`; shared label "Level (kode HR)" + pesan isu; web teks "Lengkapi data" tanpa grade.
- **Keputusan:** IMP-D4 (README).
- **Verifikasi:** `import.test.ts` 44/44 (+1 ORG-D8: peringatan per kode, penanda tersimpan, level jabatan kosong terisi, bentrok tidak diisi, ber-level tidak diubah; 2 test lama disesuaikan); web `employee-import.test.tsx` ✔.
- **Masalah / catatan:** —
- **Berikutnya:** commit bersama ORG-D8.

### 2026-11-13 — Status keluar di file menonaktifkan karyawan yang sudah ada (IMP-D3) (Oatse)
- **Dikerjakan:** `employee-import.service.ts`: `EXIT_EXISTING_IGNORED` diganti `plan.deactivate` (aktif, berizin, bukan akun sendiri, tanggal ≥ tanggal masuk); simpan = `updateEmployee` nonaktif + lepas pos + `syncPostManagers`, riwayat DEACTIVATED, `deactivateAccountOfEmployee`, audit deactivate; baris dengan `deactivate` tidak jadi SKIP; pratinjau `rows[].deactivate`. Shared: pesan `EXIT_ALREADY_INACTIVE` / `EXIT_OWN_ACCOUNT` / `EXIT_FORBIDDEN`. Web: "Akan dinonaktifkan: <alasan> per <tanggal>" di Keterangan Pratinjau.
- **Keputusan:** IMP-D3 (mengubah design.md §6 butir 4).
- **Verifikasi:** test import api 43 ✔ (+3: UPSERT & FILL_EMPTY aktif → nonaktif + riwayat + akun + audit, sudah nonaktif tidak berubah; tanggal sebelum masuk → error, CREATE_ONLY dilewati); web import 15 ✔ (baris "Akan dinonaktifkan").
- **Masalah / catatan:** tanpa migrasi. Smoke browser tidak dilakukan (hanya satu baris teks di Pratinjau; dicakup test web).

### 2026-11-13 — Mode import "Isi yang kosong saja" (IMP-D2) (Oatse)
- **Dikerjakan:** handoff supervisor 14:21 (keputusan pengguna 14:20). Migrasi `20261113073214_add_import_mode_fill_empty` (enum `ImportMode` + `FILL_EMPTY`). API `employee-import.service.ts`: `diff` memisah `changes` (field kosong → diisi) dan `kept` (sudah berisi & beda → dibiarkan) bila `fillEmpty`; status nikah turunan PTKP ikut dibiarkan bila PTKP dibiarkan; baris yang jabatannya sudah terisi tidak ikut `resolveUnits` (tanpa unit baru); simpan: data pribadi per kunci yang masih kosong, bank per field; pratinjau `rows[].kept`. Shared `detect.ts`: kolom email berisi email gratis tanpa kata kantor → Email pribadi. Web: kartu "Isi yang kosong saja" (tengah, bawaan tetap "Tambah + perbarui"), Pratinjau "Diisi:" + "Dibiarkan (sudah berisi, beda):", mode di ringkasan Pengaturan.
- **Keputusan:** IMP-D2.
- **Verifikasi:** test import api 40 ✔ (+1 FILL_EMPTY: isi kosong, kept, tanpa master baru, baris baru, EMP-D5 IMPORT), employee integration 243 ✔, shared 375 ✔ (+3 deteksi email), web import 15 ✔ (+1); smoke pratinjau ke DB lokal (Rizky, tanpa simpan): UPSERT 6 field berubah + unit baru, FILL_EMPTY diisi Email pribadi & PTKP, dibiarkan HP/jabatan/kota asal/status nikah, tanpa unit baru.
- **Masalah / catatan:** ada migrasi → rilis staging perlu `db:deploy`; Mat perlu dikabari (migrasi baru di develop).
- **Berikutnya:** rilis staging (sesi HRIS-rilis), lalu import pelengkapan data staging dengan mode ini.

Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

### 2026-11-10 — IMP-D1 ke staging (Oatse)
- **Dikerjakan:** IMP-D1 dirilis ke staging gel. 23 (develop `a95d62d`, oleh `hris-rilis-0d`); contoh nama di README, komentar `chart-holder.ts`, dan test diganti nama fiktif (`a95d62d`).
- **Keputusan:** —
- **Verifikasi:** `Deploy staging` #42796846160 ✔ (`openapi.json` memuat `chartHolderChoices`); CI develop #42793861373 ✔.
- **Masalah / catatan:** belum ada import file data asli di staging.
- **Berikutnya:** import file data asli di staging memakai IMP-D1 setelah file dari pengguna tersedia.

### 2026-11-10 — Import melengkapi pemegang bagan ASLI- (IMP-D1) (Oatse)
- **Dikerjakan:** shared `import/chart-holder.ts` (kunci nama tanpa gelar/tanda baca, saran inisial, `NAME_TITLES`), pesan issue; API: `chartHolderChoices` di body, `rows[].chartHolder` & `chartHolders` di pratinjau, gabung = UPDATE (NIP diganti/dikosongkan, jabatan pos dipertahankan, CREATE_ONLY tetap boleh), audit `employee.import.chart_holder_merged`, stempel hash pratinjau memuat target; web: pemilih "Gabungkan dengan pemegang bagan…" per baris (saran nama/inisial + pemegang lain PT sama) & blok "Pemegang bagan yang belum dilengkapi".
- **Keputusan:** IMP-D1 (menutup catatan risiko D-066).
- **Verifikasi:** typecheck ✔, biome ✔, boundaries ✔; shared import-chart-holder 11 · integration import 50 (baru 3) · web employee-import 13 ✔.
- **Masalah / catatan:** nama dengan susunan kata berbeda (mis. nama panggilan) tetap perlu dipilih manual.
- **Berikutnya:** rilis staging gelombang berikutnya (setelah `hris-rilis-0d`).

