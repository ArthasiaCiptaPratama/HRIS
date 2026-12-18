# Log — HC-Switch

Entri terbaru di **atas**. Format satu entri: `### YYYY-MM-DD — judul (PIC)` lalu **Dikerjakan / Keputusan / Verifikasi / Masalah / Berikutnya**.

### 2026-12-18 — Port ke HRIS/Mat/Mac
- **Dikerjakan:** `/pilih-aplikasi` menggantikan `/apps`, dengan poster merah HRIS dan hijau HC, penanda login sekali pakai, dan jalur langsung ke Absen.
- **Keputusan:** HCS-D9. Pemilih hanya aktif di DEV. Kartu HC memakai `VITE_HC_DEV_URL` dan serah-terima `devAs` untuk akun uji. HC mengarahkan pengguna tanpa sesi kembali ke pemilih HRIS.
- **Verifikasi:** 69 tes terfokus lulus. Build produksi tidak memuat rute pemilih. Di browser, akun `hr.lokal` masuk ke HC di tab yang sama dan HC tanpa sesi membuka login HRIS dengan tujuan pemilih.

### 2026-12-17 — Ukuran kartu seragam (HCS-D8)
- **Dikerjakan:** kartu tidak terpilih selalu 82% tinggi dan sempit, rata tengah; offset/tinggi per kartu dihapus. Tes app-picker 48/48, typecheck dan biome lulus, dicek di browser (HRIS 268×464 ↔ HC 128×380, tertukar sama persis).
- **Keputusan:** HCS-D8.

### 2026-12-16 — Kembali ke 2 kartu: HRIS merah, HC hijau (eksperimen lokal)
- **Dikerjakan:** (Mat: "saya mau 2 ajah") 12 kartu modul diganti 2 kartu aplikasi; `app-picker-modules.ts` dihapus, data baru `app-picker-apps.ts`; poster HRIS (merah) dan HC (hijau) tanpa nama modul; kartu tetap di tengah, selaras desktop dan 390 px (poster HRIS tidak keluar tepi kartu); tes diperbarui untuk 2 kartu.
- **Keputusan:** HCS-D5 dibatalkan, HCS-D6 direvisi, HCS-D7 (nama "Akselerasi Arthasia" untuk kedua aplikasi, nama HC belum final).
- **Masalah / catatan:** perilaku ronde 1-3 tidak berubah; belum boleh di-merge.

### 2026-12-16 — Revisi desain: deret kartu modul + 2 model poster (eksperimen lokal)
- **Dikerjakan:** (Mat: "kurang mirip" video) deret berubah dari 2 kartu menjadi 12 kartu modul bergelombang (stagger, riak per jarak, caption meredup, kursor titik, spine bertekstur); HCS-D5 (kartu modul per aplikasi), HCS-D6 awalnya 5 gaya poster lalu **dipangkas jadi 2 model** sesuai pilihan Mat: HRIS merah (logo + teks melengkung + grid bar), HC hijau (pixel-art + daftar kata), dengan zona aman header/footer. Perilaku ronde 1–3 (penanda login baru, `safeNext`, aturan drag/pointer, keyboard, wheel, a11y, ESS skip) tidak berubah.
- **Keputusan:** HCS-D5, HCS-D6 (revisi).
- **Verifikasi:** lihat laporan agen; screenshot QA `r3-*` (desktop dan 390 px).

### 2026-12-16 — Perbaikan ronde 3 (eksperimen lokal)
- **Dikerjakan:** `lastUserId` di `auth-provider` direset saat sesi berakhir (A → keluar → form B tetap menampilkan pemilih); selama percobaan form berjalan, `peekFreshLogin` tidak menerima id mana pun dan redirect ditunda sampai hasil `signInWithPassword` (id diikat, gagal → dibersihkan; sesi tab lain dengan id berbeda tidak memicu pemilih; pergantian akun menghapus penanda → langsung ke tujuan); drag hanya `button === 0` untuk semua tipe pointer (stylus tombol samping tidak). Tes ditambah di `app-picker.test.tsx` (46 tes).

### 2026-12-16 — Perbaikan ronde 2 + QA ulang (eksperimen lokal)
- **Dikerjakan:** tinggi dek dipindah ke `div` pembungkus (bug kartu pendek di load segar desktop); penanda login-baru: form hanya di memori dan diikat user id setelah sukses, dev switcher di `sessionStorage` terikat user id, dibersihkan saat logout/ganti akun/sesi berakhir/onboarding/standalone; `safeNext` dekode + `matchPath` (tolak `/login`, `/pilih-aplikasi` termasuk terenkode); drag hanya pointer utama, `pointerId` dicocokkan, batal saat keluar/`buttons=0`; tes login form × layar × StrictMode, remount, multi-pointer.
- **Keputusan:** tidak ada keputusan baru (HCS-D1..D4 tetap).
- **Verifikasi:** typecheck, biome ci, boundaries lolos; tes pemilih 42 lolos; `test:web` penuh 953 lolos, 2 timeout beban di `personal-management` (lolos saat dijalankan sendiri). QA browser lokal (API 3101, web 5181): kartu 480/506 px pada load segar desktop/390 px, login baru → pemilih, ganti akun, `/login` saat sesi aktif tanpa pemilih, drag mouse, ESS → `/absen`; proses dimatikan.
- **Masalah / catatan:** HC login sendiri; tidak cek hak akses HC; belum boleh di-merge.
- **Berikutnya:** menunggu keputusan pemilik.

### 2026-12-16 — Perbaikan ronde 1 hasil review (eksperimen lokal)
- **Dikerjakan:** penanda login-baru sekali pakai (bukan `location.state`); ESS/absen-home dan portal HP melewati pemilih; `safeNext` di-parse terhadap origin tetap (tolak backslash, `//`, karakter kontrol, `/login`, `/pilih-aplikasi`); Enter/Space mengikuti tombol fokus, panah memindahkan fokus; drag dengan pointer capture, klik susulan hanya di dek; wheel dinormalisasi `deltaMode`; `VITE_HC_WEB_URL` hanya http(s).
- **Verifikasi:** tes pemilih 26 lolos; `test:web` penuh 934 lolos, 5 timeout beban (lolos saat dijalankan ulang per file).
- **Masalah / catatan:** ditemukan kemudian: penanda bisa tertinggal, `safeNext` belum menangani bentuk terenkode, drag belum mencocokkan pointer (ditutup di ronde 2).

### 2026-12-16 — Pemilih aplikasi HRIS/HC, HCS-D1..D4 (eksperimen lokal)
- **Dikerjakan:** halaman `/pilih-aplikasi`, redirect pasca-login, env `VITE_HC_WEB_URL`, tes.
- **Keputusan:** HCS-D1..D4 (lihat README).
- **Masalah / catatan:** HC meminta login sendiri.
