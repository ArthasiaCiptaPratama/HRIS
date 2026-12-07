# Catatan perubahan UI

Satu file per tugas UI: `YYYY-MM-DD-<section>-<ringkas>.md` (section dari `.claude/skills/ui-unslop/SKILL.md`). Ditulis oleh `ui-worker` (fitur/tampilan baru) dan `ui-unslop` (pemolesan), ikut commit yang sama dengan perubahan kodenya. Screenshot tetap di luar repo (`~/Documents/HRIS/QA/<tanggal>-...`), file ini hanya merujuk path-nya.

## Templat
```md
# <Judul singkat> — <tanggal>
- **Agen:** ui-worker | ui-unslop · **Section:** <section> · **Commit/branch:** <sha atau "belum di-commit">
- **Keputusan terkait:** TM-D… (bila ada)

## Layar yang berubah
| Layar / rute | Apa yang berubah | Alasan |
|---|---|---|

## Teks (sebelum → sesudah)
| Lokasi | Sebelum | Sesudah |
|---|---|---|

## File
- `apps/web/src/...`

## Verifikasi
- typecheck / biome / vitest (perintah + hasil)
- Browser: ✔ / belum diverifikasi
- Screenshot sebelum/sesudah: `~/Documents/HRIS/QA/<folder>/`

## Catatan / belum dikerjakan
```

## Indeks
| Tanggal | Section | File | Agen |
|---|---|---|---|
| 2026-12-07 | tm-leave | [2026-12-07-tm-leave-teks-ringkas.md](2026-12-07-tm-leave-teks-ringkas.md) | ui-unslop |
| 2026-12-07 | absen-mobile | [2026-12-07-absen-mobile-audit.md](2026-12-07-absen-mobile-audit.md) | ui-unslop |
