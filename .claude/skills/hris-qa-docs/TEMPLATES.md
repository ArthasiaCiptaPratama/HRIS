# Templat QA

## plans/<tanggal>-<target>.md
```md
# Rencana Uji — <target> (<tanggal>)
- **Ruang lingkup:** item checklist fitur (`docs/features/<fitur>/README.md`): ...
- **Aturan yang diuji:** PLAN §4.3 baris ..., §5.x ...
- **Di luar lingkup:** ... (alasan)
- **Lingkungan:** lokal (PostgreSQL 17 Docker) / staging (Supabase + Vercel Preview)
- **Data uji:** seed dummy / factory test (penanda RUN)
- **Kriteria lulus:** semua P1 & P2 LULUS; tidak ada bug P1 terbuka
- **Suite:** cases/<modul>.md (TC-... s.d. TC-...)
```

## cases/<modul>.md
```md
# Kasus Uji — <modul>

| ID | Prioritas | Aturan | Role/grant | Prasyarat | Langkah | Hasil diharapkan | Otomasi |
|---|---|---|---|---|---|---|---|
| TC-EMP-001 | P1 | PLAN §4.3 data pribadi | HR_ADMIN tanpa grant | Karyawan A ada | GET /employees/A | 200, tanpa field `personal` | tests/integration/employee/detail.test.ts |
| TC-EMP-002 | P2 | ERD: nomor karyawan unik | HR_ADMIN | Nomor X terpakai | Buat karyawan nomor X | 409 CONFLICT | tests/integration/employee/create.test.ts |
```

## runs/<tanggal>-<target>.md
```md
# Hasil Uji — <target> (<tanggal>)
- **Commit:** <sha> · **Branch:** ... · **Env:** ... · **Bun/PG:** ...
- **Perintah & ringkasan:** `bun run test` → shared 10 ✔, api N ✔, web N ✔ (tempel ringkasan asli)

| ID | Hasil | Bukti / catatan |
|---|---|---|
| TC-EMP-001 | LULUS | test hijau |
| TC-EMP-002 | GAGAL | BUG-003 |
| TC-EMP-010 | BELUM | menunggu Fase 2 (login) |

**Kesimpulan:** lulus/tidak terhadap kriteria plan. **Bug terbuka:** ...
```

## bugs/BUG-NNN-<slug>.md
```md
# BUG-NNN: <judul singkat>
- **Prioritas:** P1/P2/P3 · **Status:** TERBUKA/DIPERBAIKI (commit ...) · **Case:** TC-...
- **Langkah reproduksi:** 1. ... 2. ...
- **Diharapkan:** ... · **Terjadi:** ...
- **Akar masalah:** ... · **Test pencegah:** path test yang gagal sebelum perbaikan
```

## quick/<tanggal>-<target>.md (tambahan 2026-11-30, Mat)
```md
# Dokumentasi Cepat — <judul> (<tanggal>)
- **Status:** DEMO / BELUM DIUJI · **Tanggal:** <tanggal> · **Commit:** <sha> · **Pemilik:** <nama>

## Apa ini
2–3 kalimat: apa yang ditampilkan dan untuk siapa.

## Cara membuka
Path/URL, akun uji, saklar yang perlu diaktifkan.

## Layar
| Layar | Aturan yang dicontohkan | Yang perlu diperhatikan |
|---|---|---|
| ... | PLAN §... | ... |

## Data contoh
Fiktif (diberi label di layar). Tidak ada data asli.

## Batasan
Tidak nyata: tanpa input/CRUD, tanpa API, angka bukan hasil hitung sungguhan.

## Tautan
Rancangan: `docs/features/<fitur>/rancangan/...` · Plan: ... · Cases: ... · Keputusan: ...
```

Contoh singkat (fitur netral):
```md
# Dokumentasi Cepat — Daftar Pengumuman (2026-11-30)
- **Status:** DEMO · **Tanggal:** 2026-11-30 · **Commit:** abc1234 · **Pemilik:** Tim QA

## Apa ini
Halaman HTML statis yang menampilkan daftar pengumuman dan satu pengumuman terbuka. Untuk reviewer yang ingin melihat alur sebelum QA formal.

## Cara membuka
Buka `docs/features/pengumuman/rancangan/index.html` di browser. Tanpa login.

| Layar | Aturan yang dicontohkan | Yang perlu diperhatikan |
|---|---|---|
| Daftar | Urut terbaru di atas | Label "DATA FIKTIF" tampil di pojok |

## Data contoh
Tiga pengumuman fiktif (Pengumuman A–C).

## Batasan
Tanpa input/CRUD, tanpa API; tombol hanya tampilan.

## Tautan
Plan: belum ada.
```

## Arsip Drive (fitur LEGIT → `hris-qa:<YYYY-MM-DD>-<target>/`)
```bash
RUN=<YYYY-MM-DD>-<target>                          # nama plan/run
QA=/mnt/winD/WORK/Magang/QA                        # bukti lokal
B=<scratchpad>/drive/$RUN && rm -rf "$B" && mkdir -p "$B/screenshots"
cp docs/qa/plans/$RUN.md "$B/plan.md"
cp docs/qa/runs/$RUN.md  "$B/run.md"
# cases.md: judul + paragraf otomasi + header tabel + HANYA baris case fitur (ID dari plan)
{ sed -n '1,/^|---/p' docs/qa/cases/<modul>.md; grep -E '^\| (TC-ADM-0(0[1-9]|10)|TC-EMP-05[45]) ' docs/qa/cases/*.md | cut -d: -f2-; } > "$B/cases.md"
# bug terkait (bila ada): mkdir -p "$B/bugs" && cp docs/qa/bugs/BUG-NNN-*.md "$B/bugs/"
for f in "$QA/$RUN"/*.png;         do cp "$f" "$B/screenshots/lokal-$(basename "$f")"; done
for f in "$QA/$RUN-staging"/*.png; do cp "$f" "$B/screenshots/staging-$(basename "$f")"; done   # bila ada
rclone sync "$B" "hris-qa:$RUN" --checksum        # SETELAH izin pemilik projek
rclone ls "hris-qa:$RUN"                           # cek: jumlah & nama file sesuai
```
Catat di `runs/$RUN.md` (baris "Arsip Drive: `hris-qa:$RUN` — N file, tanggal") dan `log.md` fitur; tambahkan tautan run/plan di bagian QA README fitur.

