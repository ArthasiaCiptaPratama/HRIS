# HC-Switch — pemilih aplikasi HRIS / HC Service

**Status: port terintegrasi di worktree `HRIS/Mat/Mac`, khusus DEV (HCS-D9).**

## Tujuan
Setelah login berhasil di DEV, pengguna melihat halaman `/pilih-aplikasi` untuk memilih **HRIS** atau **HC Service**. Tampilan: deretan kartu "punggung buku"; kartu aktif melebar dan berwarna (HRIS merah, HC Service hijau), kartu lain menyempit, gelap, dengan nama vertikal. Caption: nama, "→ 01/02", deskripsi satu baris, tombol "Masuk ke …".

## Keputusan
- **HCS-D1:** yang bisa dipilih tepat 2 aplikasi: HRIS dan HC Service; deret berisi 2 kartu saja.
- **HCS-D2:** halaman khusus setelah login (bukan tombol di header). Aturan kapan pemilih muncul ada di bawah.
- **HCS-D3:** memilih HC membuka HC Service di tab yang sama (serah-terima akun mengikuti HCS-D9). Memilih HRIS lanjut ke tujuan `?next` semula atau `/`.
- **HCS-D5 (DIBATALKAN):** deret 12 kartu modul dibatalkan; kembali ke 2 kartu (HCS-D1). Data modul (`app-picker-modules.ts`) dihapus.
- **HCS-D6 (direvisi):** 2 poster. Kartu 01 HRIS: poster **merah** (logo Arthasia, dua lingkaran digambar, teks melengkung berputar "AKSELERASI ARTHASIA ● ENERGY FOR THE FUTURE ● HRIS ●", grid bar berdenyut, header "01 · HRIS", footer). Kartu 02 HC Service: poster **hijau** pixel-art (grid atas & bawah, daftar fitur HC di tengah, header "02 · HC Service", footer); grid dijaga di luar zona header/footer. Animasi CSS/SVG saja, hanya kartu aktif; `prefers-reduced-motion` → statis, tanpa riak/kursor kustom. Spine non-aktif diberi rona redup warna aplikasinya. Mekanik slider (drag, panah, wheel, riak, caption meredup, kursor titik) tetap.
- **HCS-D7:** kedua aplikasi bernama **"Akselerasi Arthasia"**; label pembeda "HRIS" / "HC Service". Nama HC belum final: ganti di satu konstanta per aplikasi, `PICKER_APPS` di `apps/web/src/features/auth/components/app-picker-apps.ts`. Label kartu `Akselerasi Arthasia — {label}`, caption `→ 0N · {label}`, tombol "Masuk ke {label}".
- **HCS-D8:** ukuran kartu seragam. Kartu terpilih selalu lebar penuh dan tinggi 100%; kartu yang tidak terpilih selalu sempit dengan tinggi 82% dan rata tengah, apa pun aplikasinya. Riak/stagger vertikal per kartu dihapus supaya jelas mana yang dipilih.
- **HCS-D4:** tanpa migrasi, tanpa perubahan API/DB/Prisma/skema shared. Hanya web. Nama menu "Personal Management" dan "Time Management" tidak diubah.

- **HCS-D9 (2026-12-18):** rute dan redirect pemilih hanya aktif saat `import.meta.env.DEV`. Di luar DEV, login langsung ke tujuan HRIS dan rute pemilih tidak terdaftar. Kartu HC membuka `hcDevUrl(email)` dengan `?devAs=` untuk akun uji `@arthasia.test`. Email diambil dari sesi uji tab, dengan email sesi aktif sebagai cadangan. Untuk akun lain, tombol HC nonaktif dengan label “Hanya akun uji di mode lokal”. Tombol “Buka HC” di panel DB dev tetap tersedia.

## Kapan pemilih muncul
- Hanya setelah **login berhasil dari form** di tab ini, atau masuk sebagai akun uji melalui panel DEV atau konfirmasi serah-terima `devAs`.
- Penanda (`features/auth/fresh-login.ts`) **terikat user id sesi** dan **sekali pakai**:
  - Form login: di memori modul saja (tidak selamat dari reload). Dipasang sebelum `signInWithPassword` (sesi bisa tiba lebih dulu dari hasil promise), diikat ke user id saat sukses, dihapus bila gagal.
  - Dev switcher: `sessionStorage` berisi user id sesi dev (perlu bertahan melewati reload penuh).
  - Dihapus saat pemilih tampil, saat logout / ganti akun / sesi berakhir, dan di jalur onboarding dan standalone.
- Sesi yang sudah aktif lalu membuka `/login` langsung ke tujuan (tanpa pemilih). Reload halaman HRIS mana pun tidak memunculkannya.
- Pengguna yang sudah login boleh membuka `/pilih-aplikasi` langsung (tampil tanpa melewati apa pun). Tanpa sesi → guard login; setelah login, tujuan `/pilih-aplikasi` ditolak sehingga HRIS berakhir di `/`.
- **Dilewati** (langsung ke `/absen`): akun beranda absen (`tmAccess.absenHome`, #102), portal HP (ESS-D18: layar sempit + akun bertaut karyawan, atasan/HR) → `/absen`; aplikasi layar utama (standalone) tetap `/absen`.

## Aturan tujuan HRIS di DEV (`safeNext`)
- Hanya path internal, di-parse terhadap origin tetap; ditolak: `//`, origin lain, backslash, karakter kontrol (juga hasil dekode).
- Pathname didekode lalu dicocokkan seperti React Router (`matchPath`, huruf besar/kecil dan garis miring penutup diabaikan): **`/login` dan `/pilih-aplikasi` ditolak** termasuk bentuk terenkode (`/%6Cogin`, `/pilih%2Daplikasi`). Tujuan ditolak → `/` (atau `/absen` saat standalone). Query dan hash tujuan valid dipertahankan.

## Tampilan deret
Kartu tinggi berdampingan dengan celah kecil, rata tengah; kartu aktif setinggi dek dan kartu lain setinggi 82%; kartu aktif ±2,5x lebar spine. Spine: tekstur teks samar (nama modul vertikal, daftar fitur, nomor, panah). Caption di bawah (nama modul, "→ 00X · aplikasi") meredup saat bergerak. Titik putih kecil mengikuti pointer di atas deret (hanya `pointer: fine`, bukan sentuh). Mobile 390 px: tetap deret horizontal (swipe), lebih sedikit spine terlihat. Lebar kartu aktif dianimasikan lewat `width` (satu-satunya selain transform/opacity).

## Kontrol
- Klik spine (mengaktifkan) atau klik kartu aktif / tombol "Masuk ke …" (membuka).
- Panah ← → melompat per kartu (memindahkan pilihan dan fokus); Enter/Space mengikuti tombol yang fokus (di kartu aktif membuka aplikasi).
- Drag/swipe: hanya pointer utama (mouse tombol kiri), `pointerId` dicocokkan, pointer capture setelah geser 40 px, klik susulan setelah geser diblokir hanya di dalam dek; dibatalkan saat pointer keluar sebelum capture atau mouse bergerak tanpa tombol ditekan.
- Wheel dengan jeda 500 ms, `deltaMode` baris/halaman dinormalisasi ke piksel.
- Transisi CSS, mati pada `prefers-reduced-motion`. Tinggi dek di `div` pembungkus (`60svh`), bukan di `<fieldset>` (persen tinggi di fieldset tidak terhitung pada load pertama di Chrome).

## Env
`VITE_HC_DEV_URL` (opsional) dipakai bersama oleh pemilih dan tombol “Buka HC”. Gunakan URL `http` atau `https`. Jika kosong, basis URL adalah `http://localhost:5180`. Contoh ada di `.env.example`.

Untuk memeriksa build non-DEV dari mesin yang memakai `NODE_ENV=development` di `.env`, jalankan `NODE_ENV=production bun run --filter @hris/web build`.

## Batasan
- HC Service menggunakan HRIS sebagai pintu masuk dan tidak punya halaman login sendiri. Untuk akun uji, HC membuat sesi lokal otomatis melalui `devAs`.
- Serah-terima lokal memerlukan DB dan Auth lokal. SSO di luar DEV belum tersedia melalui pemilih ini.

## Hasil QA prototipe sebelum port
Login baru → pemilih; kartu tinggi benar pada load segar di 1280x800 dan 390x844; ganti kartu lewat klik, panah, drag mouse, wheel; HRIS → dashboard; HC → `localhost:5180` di tab yang sama; sesi aktif membuka `/login` → tanpa pemilih; reload `/pilih-aplikasi` tidak memicu ulang; ganti akun → pemilih untuk akun baru; ESS → `/absen` tanpa pemilih; nama menu tidak berubah. Tes web: 49 tes pemilih lolos. Revisi desain modul (ronde 4): screenshot desktop dan 390 px untuk kartu HRIS (merah) dan HC (hijau) di folder QA lokal.

## Berkas
`apps/web/src/features/auth/`: `pages/app-picker-page.tsx`, `components/app-picker-deck.tsx`, `fresh-login.ts`, redirect + `safeNext` di `pages/login-page.tsx`, pembersihan di `auth-provider.tsx` dan `components/guards.tsx`; rute di `app/router.tsx`; dev switcher di `features/system/components/dev-account-switcher.tsx`; serah-terima dan env di `features/system/components/dev-app-switch.tsx` + `.env.example`; tes `tests/app-picker.test.tsx`.
