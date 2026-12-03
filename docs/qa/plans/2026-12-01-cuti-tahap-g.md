# Rencana Uji — Cuti Tahap G: lapor cepat & approval berjenjang (2026-12-01)

- **Ruang lingkup:** checklist Tahap G di `docs/features/time-management/README.md` (Paket A lapor cepat, Paket B approval berjenjang) + regresi alur cuti yang sudah ada (pengajuan, persetujuan, saldo).
- **Aturan yang diuji:** TM-D38–D49, TM-D51–D63 (lihat README TM bagian Keputusan); D-072 (hutang cuti tetap boleh); IAM-D3 (HR terbatas tidak melihat karyawan HO).
- **Di luar lingkup:** TM-D50 (blokir cuti saat saldo habis — menunggu ratifikasi); preferensi notifikasi per akun; app HP; staging (migrasi belum dirilis).
- **Lingkungan:** lokal — PostgreSQL Docker `hris` (localhost:5432) + Supabase Auth lokal (127.0.0.1:54321); API `localhost:3000`, web `localhost:5173`. Cek `bun run db:which` dulu: harus "local" dan "Supabase LOKAL".
- **Status kode:** backend Paket A dan B sudah di-commit (`7b3983e`, `8fdbb42`, `774b9ec`); web W-A/W-B, target notifikasi `LEAVE_REPORT`, dan seed lokal `db:seed:qa-tahap-g` selesai tetapi belum di-commit dan belum dicek di browser. Status uji: **BELUM DIUJI**. Langkah UI per role ada di `plans/2026-12-01-cuti-role-*.md`; API (Swagger `/api/v1/doc`) hanya sebagai cadangan.
- **Data uji:** `bun run --cwd apps/api db:seed:time -- --demo --accounts` (sudah) + `db:seed:qa` lalu `db:seed:acceptance` (skenario Rina/Budi/Joko). Semua nama fiktif.
- **Akun (switcher akun di panel DB dev, atau login biasa; password lokal sama untuk semua `@arthasia.test`):**

  | Akun | Role | Peran di skenario |
  |---|---|---|
  | `karyawan.lokal@arthasia.test` | EMPLOYEE | Rina — pengaju; atasan = Budi |
  | `manager.lokal@arthasia.test` | MANAGER | Budi — approver tingkat 1 |
  | `hr.lokal@arthasia.test` | HR_ADMIN | HR PT — langkah HR, override, ubah konsekuensi |
  | `superadmin.lokal@arthasia.test` | SA | override penuh (perlu ditautkan di DB lokal dulu) |

  Untuk tingkat 2–3 perlu atasan dari Budi di bagan (`managerId` Budi diisi) dan unit Rina diatur `approvalLevels = 2`.
- **Kriteria lulus:** semua P1 & P2 LULUS; tidak ada bug P1 terbuka; ledger saldo cocok dengan hasil tiap kasus.
- **Suite:** `cases/time-management.md` TC-TM-074 s.d. TC-TM-099.
- **Bukti:** screenshot/rekaman di `/Users/jessicaputrivirdianti/Documents/HRIS/QA/2026-12-01-cuti-tahap-g/` (di luar repo).

## Urutan uji yang disarankan

1. **Regresi cuti biasa (Web):** TC-TM-074 – 078.
2. **Approval berjenjang (API + Web baca):** TC-TM-079 – 085.
3. **Lapor cepat (API):** TC-TM-086 – 095.
4. **Konsekuensi tolak & lonceng (API):** TC-TM-096 – 099.
5. Catat hasil di `runs/2026-12-01-cuti-tahap-g.md` (status per kasus: LULUS / GAGAL / BELUM) + bug di `bugs/`.
