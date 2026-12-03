# Log — Time Management — absensi, roster, cuti, approval

Entri terbaru di **atas**. Format satu entri (salin):

```
### 2026-12-01 — Tahap G web, target LEAVE_REPORT, seed QA lokal (Mat)
- **Dikerjakan:** (1) `LEAVE_REPORT` di `TM_NOTIFICATION_TARGETS` (aditif; `leave.report_new` + pengingat hari ke-5 ke karyawan; notifikasi pengajuan tetap `LEAVE_REQUEST`; tanpa migrasi). (2) Web W-A: lapor cepat "Saya tidak masuk" (Dialog, kartu, Lengkapi, Batalkan), lonceng "Ingatkan approver", tab "Menunggu alasan", pilihan konsekuensi tolak + "Ubah konsekuensi", kuota di Pengaturan; peta status tunggal diperluas; `/absen/cuti` ikut tanpa mengubah file ESS. (3) Web W-B: `ApprovalSteps` berjenjang (label per tingkat, nama approver, "Menunggu tingkat N"), kolom "Tingkat approval" di Master Data › Unit; skema web + `mode`/`level`/`approverName` + `quickReportsPerMonth`. (4) Seed QA lokal `db:seed:qa-tahap-g` (data bertanda QA-TG, `--reset` hanya baris bertanda) + rencana uji per role diperbarui ke langkah UI dan akun `qa-tg.*`.
- **Keputusan:** — (TM-D57: kontrak aditif).
- **Verifikasi:** typecheck/biome/boundaries lulus per worker; test terarah web: leave-report 16/16, approval-steps + org-unit-approval-levels 22/22 (W-B), leave 14/14; seed dijalankan 4× di DB lokal (idempoten; reset → 0 baris QA-TG; baris lain tak berubah); `test:shared` 500/0. Full `test:web`/`test:api` gabungan: (diisi setelah dijalankan — sebelumnya gagal karena beban mesin 150–400, bukan karena kode). Cek browser: (belum).
- **Masalah / catatan:** header `Idempotency-Key` belum dikirim web (klien API belum mendukung header khusus; opsional di backend; kirim ganda dicegah status pending). `StepBadge` di tabel masih menampilkan langkah atasan pertama saja. `scripts/seed-qa-acceptance.ts` bermasalah (jabatan dicari per nama yang tidak ada; reset menghapus baris tak bertanda; memakai SMTP/FCM asli) — jangan dijalankan sampai diperbaiki. Colima dinyalakan untuk DB lokal; ikut menyalakan container proyek lain (dimatikan pengguna sendiri).
- **Berikutnya:** pengecekan gabungan + cek browser (akun `qa-tg.*`), commit per tugas, /kirim-oatse (kontrak aditif + 2 migrasi untuk antrean RELEASE), push.

### YYYY-MM-DD — <judul singkat> (<PIC>)
- **Dikerjakan:** … (rujuk item checklist README)
- **Keputusan:** <PREFIX>-Dn baru / OD terjawab
- **Verifikasi:** perintah + hasil nyata
- **Masalah / catatan:** …
- **Berikutnya:** …
```

### 2026-12-03 — TM-D50 blokir cuti saat saldo habis + TM-D64 (Mat)
- **Dikerjakan:** backend tolak 422 bila potongan cuti tahunan melebihi saldo tersedia (pengajuan baru & ajukan ulang; cek setelah validasi pengajuan asal agar milik orang lain tetap 404); lapor cepat/keputusan otomatis/konsekuensi tolak memotong sebatas saldo, sisanya tanpa upah; web: `shortfallDays` di pratinjau, Alert merah + tombol Kirim nonaktif, teks "saldo boleh minus" dihapus.
- **Keputusan:** TM-D50 aktif (ratifikasi pemilik projek via Oatse 2026-12-01; D-072 diberi catatan); TM-D64 baru; TM-OD1 terjawab.
- **Verifikasi:** `bun run test:api` per file leave/leave-balance-block/quick-report 47/0; web leave + leave-report 24/0; typecheck & biome bersih (lihat run gabungan berikutnya).
- **Masalah / catatan:** dialog lengkapi lapor cepat belum menampilkan info hari tanpa upah (server sudah mencatat). Catatan codemap: `docs/codemap/leave.md` perlu baris TM-D50 saat merge ke develop.

### 2026-12-01 — Perbaikan test digest approval (lambat karena volume data lokal) (Mat)
- **Dikerjakan:** `runApprovalDigest(now, { accountIds? })` di `attendance/time-notify.service.ts` menerima filter akun opsional (aditif; cron di `app.ts` tetap tanpa filter, perilaku sama). `time-notify.test.ts` ("koreksi: atasan diberi tahu…") dan `require-checkout.test.ts` (antrean pengajuan lembur) memanggil digest hanya untuk akun ujinya; asersi lama (termasuk dedupe per tanggal) tetap. Kasus baru: atasan yang punya antrean tetapi di luar filter tidak menerima ringkasan.
- **Keputusan:** — (batas waktu test tidak dinaikkan).
- **Verifikasi:** sebelum (beban 1 menit 2,5–3,6): `time-notify.test.ts` sendiri 4/1 + 1 error (timeout 5000 ms), 7,7 s; langkah `runApprovalDigest()` ×2 = 5333 ms (38 akun pemutus × ~70 ms; langkah lain ≤ 146 ms). Sesudah (beban ~6): `time-notify.test.ts` 5/0 dalam 2,7 s, `require-checkout.test.ts` 9/0 dalam 5,4 s, gabungan dua file 14/0. `bun run typecheck` ✔, `bunx biome ci .` 0 galat (1 peringatan lama di `roster-edit.service.ts`), `bun run check:boundaries` ✔, `bun run test:shared` 500/0. `bun run test:api` (DB lokal, `db:which` sebelumnya): 1759 lulus / 0 gagal (135 file, 202 s; beban 1 menit ~5 di awal, ~3 di akhir).
- **Masalah / catatan:** akar masalah bukan kode A1/B2 (jalur digest/`queueFor`/`listApproverAccounts`/`listActionable` tidak berubah sejak sebelum 7b3983e) melainkan volume data lokal: digest berulang atas SEMUA akun pemutus di DB, berurutan, 8 query per akun. DB lokal berisi 38 akun pemutus yang semuanya dibuat 2026-12-01: 29 akun fixture test bocor (`auth-*@example.test`, total 41 akun fixture bocor dari ±8 run yang terputus sekitar 09.00–10.00 WIB) + 9 akun seed QA-TG. 41 akun fixture bocor itu (beserta 7 grant, 55 audit, 2708 notifikasi terkait) belum dihapus — menunggu konfirmasi langsung pengguna. Higiene: sebelum perbaikan, test ini mengirim notifikasi `attendance.approval_digest` sungguhan ke setiap akun pemutus di DB (termasuk akun seed QA-TG) dan tidak membersihkannya.
- **Berikutnya:** backlog — `queueFor` per akun dibatch (satu `listRequests` untuk semua subjek lalu dipilah di memori) atau digest dengan konkurensi terbatas, agar cron tetap ringan saat jumlah pemutus bertambah.

### 2026-12-01 — A1: backend lapor cepat & cuti/izin berjenjang (Mat)
- **Dikerjakan:** README Tahap G Paket A (backend). Endpoint baru (masuk `APP_OPERATION_IDS`, TM-D57): `createLeaveReport`, `getMyLeaveReports`, `listLeaveReports`, `getLeaveReport`, `completeLeaveReport`, `cancelLeaveReport`, `nudgeLeaveRequest`, `setLeaveRejectConsequence`. Pengajuan cuti/izin baru memakai mode TIERED + rantai B2; notifikasi ke approver giliran + HR; daftar "semua" dan detail untuk approver rantai (TM-D63). Hook attendance tanpa siklus (`attendance/leave-report-hooks.ts`): hari "Menunggu alasan" dikecualikan dari Alpha harian & kandidat Tutup Periode; Tutup Periode menerapkan hasil hari ke-7 lebih awal + pratinjau. Penarikan Alpha harian saat lapor (TM-D61, snapshot di audit). `leave-daily`: pengingat hari ke-5 dan keputusan otomatis hari ke-7 (idempoten). Konsekuensi tolak (bawaan potong cuti tahunan, ubah per TM-D62) + label hari `LEAVE_ANNUAL_CUT`/`LEAVE_UNPAID`; ledger: potong = USE, tanpa upah = tanpa entri, ubah = pembalikan; D-072 tetap. Setelan `quickReportsPerMonth` (bawaan 2). Ekspor approval tambahan `chainSubjectsOf`, `rejecterOf`.
- **Keputusan:** TM-D61, TM-D62, TM-D63.
- **Verifikasi:** `bun run typecheck` ✔, `bunx biome ci .` 0 galat, `bun run check:boundaries` ✔, `bun run test:shared` 500/0. `bun run test:api` (DB lokal) run #1: 1753 lulus / 6 gagal (135 file) — keenamnya dari A1, sudah diperbaiki (`nullableRef` untuk `rejectConsequence`; test tutup periode memakai bulan lampau; 4 test `tiered-approval.test.ts` disesuaikan dengan helper `parallelPermit()` karena cuti kini TIERED). Run #2 tidak dipakai (beban mesin ~110). Run #3: (diisi setelah dijalankan).
- **Masalah / catatan:** ekspektasi test lama yang berubah: `supervisor-approval.test.ts:205` (403 → 200 berisi subjek rantai, TM-D63) dan `tiered-approval.test.ts` (B1). Tindak lanjut: target notifikasi `LEAVE_REPORT` belum ada di `TM_NOTIFICATION_TARGETS` (keputusan kontrak mobile kecil); jendela 24 jam penolak dihitung dari `decidedAt` (override SA dihitung sebagai penolak). Percobaan awal menjalankan test memuat `.env` ke shell; diganti runner yang hanya memetakan nilai `LOCAL_*` (tidak ada nilai yang dicetak).
- **Berikutnya:** run #3 `test:api`, lalu W-A (web lapor cepat) dan W-B paralel.

### 2026-12-01 — B2: rantai atasan & tingkat approval per unit (Mat)
- **Dikerjakan:** README Tahap G (B2, TM-D47). `PUT /api/v1/departments/{id}/approval-levels` (`{approvalLevels: 1|2|3|null}`; SA, HR_ADMIN ber-grant `org.structure.manage` untuk unit PT-nya, unit tanpa PT hanya SA; audit `organization.department.approval_levels_update`); daftar unit + `approvalLevels`/`effectiveApprovalLevels`/`canEditApprovalLevels`; `getEffectiveApprovalLevels` (unit = departemen jabatan, kosong = warisi induk terdekat, bawaan 1); `resolveApprovalChain` di `employee/index.ts` (rantai `managerId`, override dihormati, pos kosong bukan celah TM-D51, lewati tanpa akun aktif/pengaju/duplikat dengan celah tetap); helper murni `unitApprovalLevels`/`buildApprovalChain` di shared.
- **Keputusan:** — (TM-D47/D48/D51/D52).
- **Verifikasi:** `bun run typecheck`/`bunx biome ci .`/`bun run check:boundaries` ✔ untuk file B2; `bun run test:shared` 500/0 (10 test baru); `bun run test:api` gabungan run #1: test B2 (14 integrasi `approval-levels.test.ts` + 8 baris policy) lulus. Run akhir: lihat entri A1.
- **Masalah / catatan:** typecheck sempat lambat karena beberapa `tsc` berjalan bersamaan (bukan ledakan tipe).
- **Berikutnya:** W-B (UI tingkat per unit + `ApprovalSteps` multi-tingkat).

### 2026-11-30 — B1: inti approval berjenjang (Mat)
- **Dikerjakan:** README Tahap G "Inti approval (B1)". `modules/approval/*`: `createApprovalRequest` menerima `mode: "TIERED"` + `chain` (tingkat 1–3 naik ketat, approver berbeda, bukan pengaju → `BusinessRuleError`; approver tanpa akun aktif disaring, celah tingkat dipertahankan; rantai kosong → SINGLE HR, EMP-D9); `stepRight` per langkah: tingkat atasan hanya regular untuk approver snapshot pada tingkat terendah yang menunggu, SA/HR PT override; HR tetap; `canViewApproval` + prefilter `listActionable` menyertakan approver rantai (lihat kapan saja, antrean hanya saat giliran); `pendingManagerStep` mengecualikan TIERED (tanpa reassign, TM-D54); urutan langkah [kind, level]; view tambahan `mode`, `steps[].level`, `steps[].approverName` (null untuk HR/mode lama/karyawan HO tersembunyi IAM-D3); audit `levels` untuk TIERED; `afterCommitQueue()`, `autoApproveRequest(..., afterCommit?)` dan `autoApprove()`; ekspor `pendingApprovers`, `isChainApprover`, `chainApproverSubjects`, `configureApproval` (DI nama approver, di-wire di `apps/api/src/app.ts`). Shared: `approvalModeSchema` + `TIERED`, helper `approvalStepLabel`. Codemap `approval.md` diperbarui (baris `approval_steps` tidak basi lagi). `APP_OPERATION_IDS` tidak berubah.
- **Keputusan:** — (mengikuti TM-D46–D60). Catatan perilaku: override SA pada TIERED juga menutup langkah HR yang masih menunggu (semantik override SA yang sudah ada, sama dengan PARALLEL).
- **Verifikasi:** `bun run typecheck` ✔, `bunx biome ci .` 0 galat, `bun run check:boundaries` ✔ (662 modul), `bun run test:shared` 490/0, `bun run test:api` (DB lokal, `db:which` sebelumnya) run 1: 1701 lulus/1 gagal (timeout 5000 ms "sweep OpenAPI" hr-personnel, file pertama — flaky, bukan dari B1), rerun penuh 1702/0. Test baru: `approval.policy.test.ts` (+16 TIERED), `approval.view.test.ts`, `tests/integration/time-management/tiered-approval.test.ts`.
- **Masalah / catatan:** tindak lanjut A1 (`leave.service.ts`: mode TIERED + rantai B2, notifikasi lewat `pendingApprovers`, cakupan daftar/detail lewat `chainApproverSubjects`/`isChainApprover`), W-B (`display.tsx`: `key={step.kind}` → per tingkat, `approvalStepLabel`; skema zod web + `level`/`approverName`/`mode`). TM-D57: field kontrak tambahan dikabarkan ke Oatse/tim mobile sebelum push.
- **Berikutnya:** B2 (rantai atasan + tingkat per unit) dan A1 (lapor cepat backend) paralel.

### 2026-11-30 — Migrasi lokal Tahap G: approval berjenjang & lapor cepat (Mat)
- **Dikerjakan:** D1 (README Tahap G). Migrasi `20261130090000_tm_d47_tiered_approval`: `ApprovalMode` + `TIERED`; `approval_steps.level` (SMALLINT, bawaan 0, CHECK 0–3) + `approver_employee_id?`; unik `(request_id, kind)` → `(request_id, kind, level)`; index `(approver_employee_id, decision)`; `departments.approval_levels?` (CHECK kosong/1–3); tanpa backfill. Migrasi `20261130090100_tm_d38_leave_quick_reports`: enum `LeaveReportStatus`, `LeaveRejectConsequence`; tabel `leave_reports` (CHECK rentang tanggal & 1–7 hari; `leave_request_id` & `idempotency_key` unik; FK RESTRICT), `leave_request_nudges` (FK CASCADE); `leave_requests.reject_consequence*` nullable; `LeaveRequestStatus` tidak berubah (kontrak aplikasi aman). Skema `approval/organization/leave.prisma`, client Prisma, test baru `tests/integration/time-management/tiered-quick-report-schema.test.ts`, codemap approval/leave/organization/database, `docs/erd/hris.dbml`.
- **Keputusan:** TM-D59 (override HR tetap seperti sekarang; flag ambil alih → Backlog), TM-D60 (approver rantai nonaktif: tidak dilepas, SA override).
- **Verifikasi:** hanya DB lokal (pembungkus menolak selain localhost:5432/hris; `bun run db:which` tepat sebelum tiap langkah; tanpa reset). `prisma validate` ✔, `db:generate` ✔, `db:check` "No difference detected", `migrate status` bersih, `bun run typecheck` ✔, `bunx biome ci .` 0 galat (1 peringatan lama `roster-edit.service.ts:584`), `bun run check:boundaries` ✔, `bun run test:api` 1670 lulus / 0 gagal (130 file).
- **Masalah / catatan:** `prisma migrate dev` gagal di mode non-interaktif → SQL dibuat dengan `prisma migrate diff`, folder bertimestamp, CHECK ditambah manual, diterapkan dengan guard lokal && `migrate deploy`. Staging nanti wajib membawa migrasi B lalu A berurutan (antrean RELEASE, Oatse). Baris `approval_steps` di `docs/codemap/approval.md` masih basi (`assignee_id`) → diperbaiki di B1.
- **Berikutnya:** B1 (inti approval berjenjang), lalu B2 + A1 paralel.

### 2026-11-30 — Rencana kode Tahap G disetujui (Mat)
- **Dikerjakan:** docs saja, tanpa kode/DB. README: TM-D51–TM-D58 setelah TM-D50; checklist Tahap G "(menunggu rencana kode)" jadi "(rencana kode disetujui 2026-11-30)" (tetap `[ ]`, catatan yes eksplisit pengaturan per unit dipertahankan); sub-item Paket B "Inti approval (B1)" ditambah, item "Mesin approval" diubah jadi "Rantai atasan dari bagan (B2)" agar tidak dobel. Dokumen rancangan: baris tabel bagian 5 notification (FCM sudah ada, MOB-D6), attendance (cuti menunggu belum dikecualikan dari Alpha; perlu pengecualian di `markNoAttendanceAlpha` dan `alphaCandidates`) dan approval (mode berjenjang baru); rujukan TM-D51–D54 di bagian 4; kalimat model akses (yes eksplisit tetap); baris TM-D55/D56 di bagian 3; bullet shell HP `/absen` bagian 6 diganti; header status.
- **Keputusan:** TM-D51–TM-D58.
- **Verifikasi:** lihat laporan perintah di bawah (grep sisa "menunggu rencana kode"/"belum disetujui", hitung TM-D51–58, `bunx biome ci .`).
- **Berikutnya:** D1 (dua migrasi lokal, masing-masing butuh yes pengguna), lalu B1.

### 2026-11-30 — Rancangan Tahap G: lapor cepat & approval berjenjang (Mat)
- **Dikerjakan:** hanya dokumen. README: blok "Tahap G — Lapor cepat & approval berjenjang (rancangan 2026-11-30)" di Fase 6 (P0 `[x]`, sisanya `[ ]` menunggu rencana kode), TM-D38–TM-D50, TM-OD1–TM-OD3. Baru: `lapor-cepat-approval-berjenjang.md` (alur, aturan, rantai atasan, dampak modul sebagai usulan, UI, akses, risiko, rencana tes, backlog).
- **Keputusan:** TM-D38–TM-D49 baru (sumber: Kata pengguna (Mat) 2026-11-30, brainstorm supervisor ronde 1–2). **TM-D50 (blokir semua cuti saat saldo habis) = MENUNGGU RATIFIKASI pemilik projek, belum aktif; D-072 tetap berlaku.** Pengecualian sebagian atas TM-D3/D-071 (hari "Menunggu alasan" bukan Alpha); TM-D2 diperluas FCM. Terbuka: TM-OD1 (lapor cepat saat saldo nol), TM-OD2 (dasar tertulis potongan, HR/PKB), TM-OD3 (hubungan dengan OD-15).
- **Verifikasi:** `bunx biome ci .` dan cek tautan relatif (lihat laporan supervisor). Cek R3 2026-11-30: grep `panduan-ui|panduan UI payroll|payroll/rancangan|PAY-U` di README dan dokumen rancangan = 0 hasil; `bunx biome ci .` 0 galat (1 peringatan lama `roster-edit.service.ts:584`); tautan `rancangan/demo-cuti.html` ada (R2 selesai). Tanpa kode, tanpa DB, tanpa perubahan `decisions.md`.
- **Masalah / catatan:** catatan codemap: tidak ada perubahan kode, jadi `docs/codemap/*` tidak diubah; saat implementasi akan menyentuh `approval.md`, `leave.md`, `attendance.md`, `organization.md`/`notification.md`. Konflik dengan ESS-D5/ESS-D10 (mesin approval & logika cuti bersama) perlu dikoordinasikan dengan Oatse. Tindak lanjut pemilik projek: ratifikasi TM-D50 (mengubah D-072); `docs/decisions.md` belum diberi catatan.
- **Persetujuan & perubahan susulan (2026-11-30):** Mat menyetujui dokumen TM-D38–D50 sebagai dasar; rencana kode Paket A/B belum disetujui. Usulan payroll Mat dihapus, jadi folder payroll kembali sama dengan develop 8d1c451. Demo cuti pindah ke `docs/features/time-management/rancangan/demo-cuti.html`, disamakan dengan aplikasi; dokumen quick-nya `docs/qa/quick/2026-11-30-cuti-demo.md`. Bagian 6 dokumen rancangan sekarang mengikuti komponen aplikasi yang sudah ada.
- **Berikutnya:** rencana kode Paket A/B, readiness check per paket, ratifikasi TM-D50 oleh pemilik projek, dan kabari Oatse.

### 2026-11-30 — Rapikan UI cuti sesuai panduan UI payroll P0 (Mat)
- **Dikerjakan:** sub-item README web Cuti "(tambahan 2026-11-30: rapikan UI cuti sesuai panduan UI payroll P0)". `leave-page.tsx`: dua input tanggal native diganti `DateRangePicker` bersama (aturan "mulai paling cepat besok" untuk pengajuan ulang tetap lewat `startTooEarly`, pemilih tidak punya `min`); peringatan pratinjau memakai `Alert` (potong cuti tahunan: `Alert` bawaan + warna amber lokal; galat: `Alert destructive`); `RequestDetailSheet` baru. `leave-admin-pages.tsx`: detail pengajuan dari Dialog menjadi Sheet (`RequestCard` + `ApprovalSteps` + `LeaveStatusBadge`), tombol Tolak/Setujui di footer panel; Tolak dan Setujui-ambil-alih membuka Dialog catatan (`DecisionNoteDialog`), Setujui biasa langsung memanggil API seperti semula; badge status di baris tabel; header tabel disamakan (`bg-muted/40`). `components/leave-status.tsx` baru: satu peta status pengajuan + status hak keluar. Docs: README baris Saldo/Pengajuan diperjelas (TM-D9: saldo 2026 hangus 31 Des; 31 Maret hanya saldo sebelum 2026), kartu `tm-cuti.md` + INDEX.
- **Keputusan:** — (tanpa keputusan baru; tanpa perubahan API, skema, akses, atau `components/**`). Tabel Saldo Cuti tetap tabel biasa: `GET /leave-balances` belum berhalaman/urut di server seperti yang diminta `DataTable`.
- **Verifikasi:** `bun run typecheck`, `bunx biome ci .`, `bun run check:boundaries`, `bun run --cwd apps/web test leave` (7 lulus; sebelumnya 6; 1 test diubah untuk pemilih tanggal, 1 baru untuk panel & Dialog keputusan, muat awal halaman dipanaskan di `beforeAll`). Cek browser dilewati (port web terpakai; tanpa DB lokal); muat di HP diperiksa dari kelas saja.
- **Masalah / catatan:** catatan codemap: (branch rekan tim, `docs/codemap/leave.md` tidak diubah) web baru `components/leave-status.tsx`: `LEAVE_STATUS_VARIANT`, `LeaveStatusBadge`, `LEAVE_EXIT_STATUS_VARIANT`, `LeaveExitStatusBadge`; `leave-page.tsx`: `RequestDetailSheet` (+ re-export `LeaveStatusBadge`); `leave-admin-pages.tsx`: `DecisionSheet`, `DecisionNoteDialog` menggantikan `DecisionCard`. Tindak lanjut Oatse: varian `warning` untuk `components/ui/alert.tsx`; `DateRangePicker` belum punya `min`.
- **Berikutnya:** cek di browser (tanggal, panel, Tolak/Setujui, tampilan HP); komponen bersama (pemilih tanggal bermin, badge status) menunggu persetujuan Oatse.

### 2026-11-25 — TM-D34: export Detail pilih karyawan, kelompok kolom & filter baris (API + web) (Mat)
- **Dikerjakan:** item README Tahap F "(tambahan 2026-11-25) Export Detail: pilih karyawan, kelompok kolom & filter baris (TM-D34)". API: body DETAIL diperluas kompatibel (`employeeIds`/`q`/`columnGroups`/`statuses`/`labeledOnly`), 9 kelompok kolom, 7 kelompok status, pengaman ukuran. Web: dialog Detail dirancang ulang mengikuti "Ekspor data karyawan" (rentang tanggal; Karyawan 3 radio; Kelompok kolom dua kolom dengan Identitas terkunci; Filter baris; Batal / Unduh Excel). Pilih karyawan: pencarian + `GET /attendance/people` (24/halaman, `LoadMoreSentinel`), pilihan bertahan antar pencarian, chip, "N karyawan dipilih (maksimal 500)", "Kosongkan". Mode filter halaman: snapshot filter saat dialog dibuka, `q` selalu dikirim, status halaman → satu kelompok status (OPEN/PENDING → Menunggu), tab Butuh keputusan → Menunggu dengan catatan. Body bawaan tidak mengirim `columnGroups`/`statuses`/`labeledOnly`. FLASH tidak berubah.
- **Keputusan:** TM-D34 — Q1-B (3 mode karyawan), Q2-A (kelompok kolom; Identitas termasuk Jabatan & Divisi), Q3-A (filter baris), P1-A (Alasan tidak dipotong; pengaman ukuran 4 MiB → 422). Status: Menunggu, Disetujui, Ditolak, Alpha, Cuti/izin/sakit, OFF/Time off, Tanpa absen. `labeledOnly` = sel Label tidak kosong (sedikit lebih luas dari filter halaman). File bawaan = Detail lama + 2 kolom (Jabatan, Divisi), dibuktikan tes sidik jari.
- **Verifikasi:** ukuran 20.000 baris base64: bawaan 2,27 MB, semua kelompok tanpa alasan 3,05 MB, terburuk (alasan 2 × 500 karakter) 13,14 MB → 422. Backend: shared 13, unit 31, export integration 21, time-management integration 233, seluruh API 1.527 + 2 timeout lama `hr-personnel` (lulus bila dijalankan sendiri). Web: `attendance-export.test.tsx` 16 lulus (5 baru: bawaan, kolom & filter, tanpa status, karyawan tertentu, filter halaman); `bun run typecheck`, `bunx biome ci .`, `bun run check:boundaries` lulus; suite web penuh dan `bun run --cwd apps/web build` lihat laporan pekerja. Login dan tampilan di browser nyata belum diverifikasi.
- **Masalah / catatan:** tab "Butuh keputusan" tidak bisa direproduksi persis (jadi Menunggu semua). Hitungan karyawan di mode filter halaman hanya saat ada pencarian (dari `/attendance/people`, yang pernah absen). Pesan 422 server (cakupan, ukuran, baris) ditampilkan apa adanya.
- **catatan codemap:** (branch rekan tim, `docs/codemap/` tidak diubah) shared `attendance-export.ts`: `ATTENDANCE_EXPORT_MAX_EMPLOYEES`, `ATTENDANCE_EXPORT_EMPLOYEE_MODES`, `attendanceExportEmployeeMode`, `ATTENDANCE_EXPORT_IDENTITY_COLUMNS`, `ATTENDANCE_EXPORT_COLUMN_GROUPS`/`_DEFAULT_COLUMN_GROUPS`/`_COLUMN_GROUP_INFO`, `ATTENDANCE_EXPORT_STATUSES`/`_LABELS`/`_DESCRIPTIONS`, `ATTENDANCE_EXPORT_MAX_BASE64_BYTES`, `ATTENDANCE_EXPORT_TOO_LARGE`. API attendance: `attendance-export.service.ts` `detailColumns`/`DETAIL_COLUMNS`, `assertExportSize`, `statusBucket`, `lateEarly`, `reasonText`, `pickedEmployees`; repository `exportDays` (+istirahat & alasan), `exportDayOwners`. Web time-management: baru `components/attendance-export-sections.tsx` (`EmployeeSection`, `ColumnGroupsSection`, `RowFilterSection`, `pageStatuses`, `pageFilterSummary`, `PageFilters`), `components/attendance-export-people-picker.tsx` (`AttendanceExportPeoplePicker`); `attendance-export-dialog.tsx` (prop `pageFilters`, `toBody` dengan `DetailExtras`); `api.ts` `useAttendancePeople(params, {enabled})`; `attendance-days-page.tsx` meneruskan `pageFilters`; test `attendance-export.test.tsx`.
- **Berikutnya:** cek di browser dengan login (tiga mode, kolom, filter, unduhan).

### 2026-11-25 — TM-D33: nama karyawan di kartu "Per karyawan" tidak terpotong (Mat)
- **Dikerjakan:** laporan pengguna (nama panjang terpotong "…"). `components/attendance-people-view.tsx`: nama, baris jabatan · divisi, dan nama PT dari `truncate` → `line-clamp-2 break-words` + `title` (teks lengkap saat hover). Kartu bernama panjang sedikit lebih tinggi.
- **Keputusan:** —
- **Verifikasi:** `bun run typecheck` ✔ · `bunx biome ci .` ✔ (1 peringatan lama) · `apps/web/tests/attendance-people.test.tsx` 9 lulus (1 test baru: nama panjang `line-clamp-2` + `title`) · suite web penuh 71 file / 503 test lulus.
- **Masalah / catatan:** catatan codemap: tidak ada simbol baru.
- **Berikutnya:** —

### 2026-11-25 — TM-D33: Data Absen Harian tampilan "Per karyawan" (API + web) (Mat)
- **Dikerjakan:** item README Tahap D "(tambahan 2026-11-25) Data Absen Harian tampilan per karyawan + switch lama/baru (TM-D33)". API: `GET /attendance/people` (kartu karyawan yang pernah absen, cari `q`, berhalaman). Web: switch "Per hari (lama) | Per karyawan (baru)" (localStorage `tm.absenHarian.view.<userId>`, bawaan lama), kartu per karyawan (hover/fokus naik, `motion-reduce`), dialog riwayat bergaya detail hari (terbaru dulu, jendela 14 hari saat digulir, berhenti setelah `firstWorkDate`, hanya hari ber-punch), detail hari dipindah ke komponen bersama.
- **Keputusan:** TM-D33 (tabel Keputusan README; Q4-A dikoreksi: switch tampilan di halaman, bukan endpoint web saja).
- **Verifikasi:** API (laporan pekerja backend): policy 17, integration `attendance-people.test.ts` 10 (62 expect), time-management integration 225/0, seluruh API 1.520/0, ±110–340 ms per halaman pada 1.000 karyawan × 90 hari (data sintetis lokal, sudah dihapus). Web: `bun run typecheck`, `bunx biome ci .` (exit 0; 1 peringatan lama di `roster-edit.service.ts`), `bun run check:boundaries` lulus; `attendance-people.test.tsx` 8 + `attendance-days-search.test.tsx` lulus. Login dan tampilan di browser nyata belum diverifikasi.
- **Masalah / catatan:** per `employeeId` API tidak menyaring Alpha tanpa punch, web menyaring hari tanpa punch IN/OUT. Tiap jendela riwayat memanggil `markNoAttendanceAlpha` untuk karyawan itu (perilaku lama; dibatasi 2026-10-01 s.d. hari ini, tidak bergantung jendela). HR PT lama bisa melihat kartu karyawan yang pindah PT, tetapi riwayatnya 403 (dialog memberi pesan jelas). Foto kartu hanya foto profil Personnel Management (`canViewEmployee`), selain itu inisial.
- **catatan codemap:** (branch rekan tim, `docs/codemap/` tidak diubah) API modul attendance: baru `attendance-people.service.ts`, `attendance-people.contract.ts`; rute di `attendance-day.routes.ts`; `configureAttendancePeople` di `attendance.routes.ts`; repository `peopleWithPunches`/`daysForPeople`; policy `canListAttendancePeople`; `directory.ts` `photoUrlsOf`. Modul employee: `getEmployeePhotoUrls` (`employee/index.ts`, `directory.service.ts`) + `findPhotoTargets` (`directory.repository.ts`). Web time-management: baru `components/attendance-day-detail.tsx` (`DayDetailBody`, `PunchPanel`, `BreakLine`, `ManualDialog`, dipindah dari `attendance-days-page.tsx`), `components/attendance-people-view.tsx`, `components/attendance-person-dialog.tsx`, `components/load-more-sentinel.tsx`; `api.ts` `useAttendancePeople`, `useAttendanceHistory`, `hasInOutPunch`, `attendancePersonSchema`; test `attendance-people.test.tsx`.
- **Berikutnya:** cek di browser dengan login (switch, kartu, dialog gulir).

### 2026-11-24 — TM-D32: Absen sebagai aplikasi layar utama mandiri (Mat)
- **Dikerjakan:** item README Tahap C "(tambahan 2026-11-24) Absen sebagai aplikasi layar utama mandiri (TM-D32)". Hook `lib/standalone.ts`; `RequireAuth` mengalihkan non-`/absen` ke `/absen` hanya saat standalone; `StandaloneNoEmployee` di `Denied`; `safeNext(next, standalone)`; tautan web (`MenuTile` non-`/absen`, "Akun Saya (versi web)", "Buka HRIS versi web") dibuka di browser HP; `install-banner.tsx` di beranda `/absen` (prompt `beforeinstallprompt` ditangkap lebih awal di `lib/standalone.ts`, diimpor `guards.tsx`, jadi tombol Android tetap muncul walau event datang sebelum chunk `/absen` dimuat); banner "Lengkapi data" (`/onboarding`, `home-insights.tsx`) juga dibuka di browser HP saat standalone; `index.html` memuat manifest + tag iOS/Android (penyuntikan runtime `usePwaInstall` dihapus, SW tetap); manifest `name` "Akselerasi Arthasia"/`short_name` "Akselerasi"; ikon 192/512/180/maskable-512 baru dari `logo-arthasia-ori.png` (latar putih, `sips`).
- **Keputusan:** TM-D32 (lihat tabel Keputusan README).
- **Verifikasi:** `bun run typecheck`, `bunx biome ci .`, `bun run check:boundaries` lulus; `absen-standalone.test.tsx` 11 + `absen-install-banner.test.tsx` 8 lulus; `bun run --cwd apps/web build` memuat semua tag dan ikon di `dist`. Cek browser dan HP nyata: lihat laporan pekerjaan; instal Android/iOS, intent Chrome, dan `window.open` iOS belum diverifikasi di perangkat.
- **Masalah / catatan:** iOS tidak punya cara pasti keluar dari aplikasi layar utama ke Safari; tombol "Buka web di browser" bisa terbuka di dalam aplikasi, jadi ada petunjuk + "Salin tautan". Daftar tautan di bawah `/absen/*` yang menuju luar `/absen`: `/ess`, `/profil`, `/` (mobile-pages), `/onboarding` (banner Lengkapi data) — semua lewat `webLinkClick`; notifikasi HP tidak merender tautan `link`, tugas "Perlu ditindaklanjuti" memakai `ABSEN_TASK_LINKS` (semua `/absen/*`).
- **catatan codemap:** (branch rekan tim, `docs/codemap/` tidak diubah) modul web `time-management`/auth: `lib/standalone.ts` (baru; juga `getInstallPrompt`/`takeInstallPrompt`/`subscribeInstallPrompt`), `home-insights.tsx` (`CompleteDataBanner` pakai `webLinkClick`), `time-management/components/install-banner.tsx` (baru), `guards.tsx` (`RequireAuth` pengalihan standalone, `StandaloneNoEmployee`), `login-page.tsx` `safeNext(next, standalone)`, `absen-page.tsx` (`usePwaInstall` hanya daftar SW; `MenuTile` web-link), `mobile-pages.tsx` (tautan web).
- **Berikutnya:** uji di HP nyata (Android Chrome & iPhone Safari).

### 2026-11-24 — TM-D31: jadwal & crew export dibatasi PT cakupan (temuan review Oatse) (Mat)
- **Dikerjakan:** `attendance-export.service.ts` `detailRows`: keanggotaan crew di luar `scope.companyIds` dibuang sebelum `crewOf`/sheet/nama; baris roster dibuang bila `shift.companyId` di luar cakupan, atau (tanpa shift) crew `crewId`-nya di luar cakupan, atau (tanpa shift & crew) keanggotaan crew pada tanggal itu (dari data tanpa filter) milik PT di luar cakupan; selain itu tetap (termasuk karyawan tanpa keanggotaan). `scope.companyIds === null` (SA semua PT) tidak difilter. `roster.repository.ts` `rosterDaysForExport` kini juga memilih `crewId` dan `shift.companyId`. Kebocoran: karyawan pindah PT di tengah rentang -> admin PT baru melihat kode shift dan nama crew PT lama.
- **Keputusan:** tidak ada keputusan baru; `canExportAttendance` dan akses tidak berubah.
- **Verifikasi:** test integrasi baru "karyawan pindah PT di tengah rentang" (DETAIL HR PT B, FLASH HR PT B, SA semua PT) gagal dengan kode shift PT A bocor sebelum perbaikan, lulus sesudahnya; `attendance-export.test.ts` 13 lulus; `tests/integration/time-management/` + `attendance/__tests__/` 328 lulus / 0 gagal; typecheck, `biome ci`, `check:boundaries` lulus.
- **Masalah / catatan:** pengamatan (tanpa perubahan perilaku): HR PT LAMA untuk karyawan yang sudah pindah melihat hari absen PT lama (difilter snapshot `days.companyId`, nama via `employeesByIds`), tetapi tidak melihat baris roster-saja karyawan itu (daftar karyawan roster = PT saat ini), jadi bukan kebocoran sejenis.
- **catatan codemap:** (branch rekan tim, `docs/codemap/` tidak diubah) `roster.repository.ts` `rosterDaysForExport` kini mengembalikan `crewId` dan `shift.companyId`; `attendance-export.service.ts` `detailRows` menyaring roster & keanggotaan per `scope.companyIds`.
- **Berikutnya:** tidak ada.

### 2026-11-24 — TM-D31: dialog export memakai kalender untuk Dari/Sampai (Mat)
- **Dikerjakan:** kolom tanggal native `<input type="date">` di dialog Export Excel & Flash diganti pemilih rentang berkalender (nama hari tampil, header Sen–Min, pekan mulai Senin, bahasa Indonesia). Komponen baru `ui/calendar.tsx` + `ui/date-range-picker.tsx`; dependensi baru `react-day-picker` 9.14.0 (pin tepat). Batas 92 hari: hari di luar batas nonaktif; validasi RHF + `attendanceExportInputSchema` dan body permintaan tidak berubah (tanggal tetap string `YYYY-MM-DD`).
- **Keputusan:** tidak ada keputusan baru; aturan TM-D31 tidak berubah (hanya cara memilih tanggal).
- **Verifikasi:** `bun run typecheck`, `bunx biome ci .`, `bun run check:boundaries`, `bun run --cwd apps/web test attendance-export date-range-picker` (16 lulus; 11 + 5). Tes web: `Date` dibekukan 24 Nov 2026.
- **Masalah / catatan:** halaman lain masih memakai `type="date"` (di luar cakupan). `pages/attendance-days-page.tsx` memuat dialog export secara lazy (`lazy` + `Suspense`) agar react-day-picker hanya dimuat saat dialog dibuka; tanpa itu render pertama halaman melambat dan `attendance-days-search.test.tsx` gagal.
- **catatan codemap:** (branch rekan tim, `docs/codemap/` tidak diubah) tambah `components/ui/calendar.tsx` dan `components/ui/date-range-picker.tsx` ke peta web, dan dependensi `react-day-picker` 9.14.0 di `apps/web/package.json`.
- **Berikutnya:** pakai `DateRangePicker` di halaman lain bila diminta.

### 2026-11-24 — TM-D31: sheet Flash tambah kolom Jabatan & Divisi (Mat)
- **Dikerjakan:** Flash kini 7 kolom: Nama, Jabatan, Divisi, Tanggal, Clock In, Clock Out, Status (urutan baris tetap Tanggal lalu Nama). Jabatan & Divisi = penempatan SAAT INI; Divisi = unit `DIVISION` terdekat di atas/sama dengan unit jabatan (D-050, penjaga siklus); tanpa divisi tampil "—". Helper baca-saja `positionPlacementByEmployee` di `attendance/directory.ts` (satu `getEmployeeBriefs` + satu `getMasterLookup`); `DirectoryEmployee` tidak diubah.
- **Keputusan:** TM-D31 diperbarui atas permintaan pengguna (sebelumnya Flash dikunci 5 kolom).
- **Verifikasi:** typecheck ✔, `biome ci` ✔ (1 warning lama), `check:boundaries` ✔; integrasi `attendance-export.test.ts` + unit ekspor 35 lulus / 0 gagal (DB lokal); shared 9 lulus; web `attendance-export.test.tsx` 11 lulus.
- **Masalah / catatan:** **Catatan codemap (untuk yang menggabungkan ke develop; `docs/codemap/` tidak diubah di branch ini, PROMPT §8):** `attendance/directory.ts` bertambah `positionPlacementByEmployee`; `flashSheet` memakainya. Tidak ada perubahan `packages/shared`/web.

### 2026-11-24 — TM-D31: Export Excel data absen per crew & Flash (API + web)
- **Dikerjakan:** checklist Tahap F "Export Excel data absen per crew, rentang tanggal & Flash (TM-D31)" → `[x]`.
  - **API:** `POST /attendance/days/export` (DETAIL per crew / FLASH 5 kolom), policy `canExportAttendance` (SA / HR PT / MANAGER bawahan langsung), audit `attendance.export`, batas 92 hari / 20.000 baris (terukur 20.000 baris: DETAIL 1,73 MB base64 dalam 6,2 dtk lokal, FLASH 0,58 MB dalam 2,6 dtk), sel tautan `link` di `xlsx.ts` (keluaran lama identik byte), definisi sheet Ringkasan vs rekap bulanan lihat baris TM-D31, crew terhapus → sheet "… (dihapus)".
  - **Web:** halaman Data Absen Harian punya dua tombol, "Export Excel" (dialog Dari–Sampai, Semua crew / pilih crew, "Sertakan karyawan tanpa crew", info maks. 92 hari) dan "Flash" (hanya Dari–Sampai). Form React Hook Form + `zodResolver` yang memakai `attendanceExportInputSchema` bersama; unduh lewat mutasi `useExportAttendanceDays` (tanpa cache) → `downloadBytes`. `PT` dikirim dari bilah atas bila dipilih; tanpa PT terpilih, pilih crew tertentu dinonaktifkan dengan petunjuk. `includeNoCrew` selalu dikirim eksplisit (bawaan centang untuk Semua crew, tidak untuk crew tertentu). Akses UI `tmAccess.exportDays` (SA, HR, MANAGER ber-karyawan); API tetap penentu. Error 400/422 menampilkan pesan server, 403 pesan "tidak berhak".
- **Keputusan:** TM-D31 (lihat tabel keputusan README).
- **Verifikasi:** backend: shared 417 lulus, policy 17, unit service 8, integrasi 10 (83 assertion), TM/attendance/employee-export/report 330 lulus, API penuh 1.469 lulus / 0 gagal. Web: typecheck ✔ · `biome ci` ✔ (hanya peringatan lama `roster-edit.service.ts:577`) · `check:boundaries` ✔ (599 modul) · `attendance-export.test.tsx` 11 lulus · suite web penuh 65 file / 459 test lulus (sesi utama 2026-11-24; timeout ~500 dtk sebelumnya = beban mesin). Ulang verifikasi sesi utama: shared 417 lulus · API penuh 1.468 lulus / 1 gagal (`hr-personnel` sweep timeout 5000 ms yang sudah dikenal; file itu sendirian 6/6 lulus dua kali). **Cek browser belum diverifikasi** (tidak ada server/DB lokal berseed yang aman dipakai; hanya Vitest).
- **Masalah / catatan:** **Catatan codemap (untuk yang menggabungkan ke develop; `docs/codemap/` tidak diubah di branch ini, PROMPT §8):** berkas baru `packages/shared/src/attendance-export.ts`, `apps/api/src/modules/attendance/attendance-export.service.ts`, `attendance-export.contract.ts`, `apps/web/src/features/time-management/components/attendance-export-dialog.tsx`; fungsi repo baru `attendance.repository.ts` `exportDays`, `roster.repository.ts` `rosterDaysForExport` / `crewMembershipsForExport` / `crewsForExport`, `directory.ts` `employeesInCompanies`; web: `api.ts` `useExportAttendanceDays`, `access.ts` `exportDays`.
- **Berikutnya:** waktu fungsi Vercel pada 20.000 baris belum diverifikasi di staging; `directory.teamIds` diam-diam dibatasi 5.000 (lama, belum diperbaiki); peringatan biome `roster-edit.service.ts:577` (lama); cek browser Export Excel & Flash.

### 2026-11-04 — TM-D25: alasan absen opsional untuk Akurasi GPS rendah & Lembur hari libur ber-SPL (Oatse, `HRIS/mobile-app`)
- **Dikerjakan:** permintaan supervisor (kutipan pengguna 17:05 WIB "Opsional untuk 2 kasus (Recommended)"). `LABELS_WITHOUT_REASON` = `MOCK_LOCATION` + `LOW_ACCURACY` → `needsReason` (precheck `reasonRequired` & penolakan punch) ikut. Lembur hari libur ber-SPL: SPL hari OFF selalu berjam mulai+selesai dan `applyOrder` membuang `OUTSIDE_ROSTER` → sudah tanpa wajib alasan; `OUTSIDE_ROSTER`/`NO_ROSTER` di kasus lain tidak dilonggarkan. Web: tombol "Clock In lembur ber-SPL" (sebelumnya "· wajib alasan"), komentar & contoh placeholder.
- **Keputusan:** TM-D25 (mengubah TM-D12, D-070).
- **Verifikasi:** typecheck ✔ · biome ✔ (1 peringatan lama `roster-edit.service.ts:577`) · boundaries ✔ 549 modul · shared 346 · api `attendance` + `punch-window` + `overtime-order` 31 pass (DB `hris_mobile`) · web `overtime.test` 7.
- **Masalah / catatan:** kontrak tidak berubah (`reasonRequired` sudah ada); app cukup mengikuti `reasonRequired` dari precheck.
- **Berikutnya:** rilis staging + kabari Mat (butuh kata pengguna).

### 2026-10-29 — Approval: notifikasi semua handler setelah commit (Oatse, `fix/approval-after-commit`)
- **Dikerjakan:** checklist TM-D24 "(tambahan 2026-10-29: temuan sesudah perbaikan review)". Audit 7 handler: 5 mengirim notifikasi di dalam transaksi keputusan → `event.afterCommit` (`overtime.service.ts`, `roster-change.service.ts`, `period.service.ts`, `attendance.service.ts`, `leave/leave.service.ts`); `ROSTER_CHANGE` juga membaca hari terkunci (`lockedEmployeesOn(..., tx)`) & kode shift (`shiftsByIds(..., tx)`) lewat `tx`. `ATTENDANCE_DAY` bersih, `ROSTER_EDIT` sudah (`a21f9f6`).
- **Keputusan:** tidak ada — perbaikan bug, isi/penerima notifikasi tidak berubah.
- **Verifikasi:** test rollback baru (koreksi di `time-notify.test.ts`, tolak cuti di `leave.test.ts`, ubah shift di `roster.test.ts`): `writeAudit` dipaksa gagal sekali setelah handler → 500, data tetap, tanpa notifikasi; ulang → sekali. Ketiganya gagal di kode lama. Gate: lihat laporan commit.
- **Masalah / catatan:** lembur & punch tidak diberi test rollback tersendiri (pola sama; test notifikasinya tetap lulus).
- **Berikutnya:** kabari Mat (file TM miliknya berubah).

### 2026-10-29 — TM-D24: perbaikan catatan review (transaksi keputusan, anggota crew atomik) + notifikasi hasil ke HR pengaju (Oatse, `fix/roster-edit-tx`)
- **Dikerjakan:** checklist TM-D24 "(tambahan 2026-10-29) perbaikan bug" dan "notifikasi hasil keputusan ke HR pengaju". Approval: event handler membawa `afterCommit(task)` → `decide()` menjalankannya setelah commit (gagal diabaikan); `withTransaction` approval timeout 30 dtk. Handler `ROSTER_EDIT`: semua baca/tulis lewat `tx` (parameter `tx` opsional di `findSetting`/`readTimeSettings`/`settingsToday`, `listShifts`, `lockingDays`, `closedMonths`, `LockedDayCheck`/`lockedDayKeys`; `regenerateCrew` + `afterCommit`). `requestCrewMembers` ditulis ulang: satu `withTransaction` (anggota baru + `regenerateCrew` + `insertEdits`), notifikasi/audit setelah commit; `createEdits` dipecah `insertEdits` + `announceEdits`; `assertCrewEmployees` & `crewDtoById` diekspor dari `roster.service.ts`; query baru `employeesInOtherCrewsFrom`.
- **Keputusan:** tidak ada keputusan produk baru — perubahan cakupan "keluar"/"pindah" adalah **perbaikan bug** agar sesuai TM-D24 (pengeluaran/pemindahan anggota ber-crew selalu lewat approval).
- **Verifikasi:** 3 test baru di `roster-edit.test.ts` (gagal di tengah → rollback total lewat `spyOn(createRosterEdit)`; anggota mulai setelah tanggal efektif → pengajuan keluar/pindah; keputusan final → `roster_edit_decided` disetujui/ditolak, keputusan gagal (crew diarsipkan, 422) → tanpa notifikasi & tetap PENDING) — ketiganya gagal di kode lama, lulus di kode baru. Gate: typecheck ✔ · biome ✔ (1 warning lama) · boundaries ✔ · shared 346 · api 1026 · web 331.
- **Masalah / catatan:** `directory.employeesByIds` (modul employee) tetap di luar `tx` (aturan batas modul; data master baca-saja). Handler subjek lain (cuti, koreksi, lembur, tukar shift) belum dicek apakah mengirim notifikasi di dalam transaksi — sekarang bisa memakai `afterCommit`.
- **Berikutnya:** kabari Mat (supervisor, konfirmasi pengguna) karena `roster-edit.service.ts` berubah; sesi app cek penanganan type `attendance.roster_edit_decided` (target `ROSTER_EDIT`); ikut rilis berikutnya.

### 2026-10-28 — TM-D24: keputusan perubahan jadwal oleh HR dari app mobile (Oatse, HRIS/mobile-app)
- **Dikerjakan:** merge develop `37c52a8` ke `HRIS/mobile-app` (tanpa konflik). Checklist TM-D24 "(tambahan 2026-10-28) BE untuk app": `roster-edit-app.service.ts` (data tambahan, akses detail, notifikasi pengajuan baru); `roster-edit.service.ts` hanya disentuh di 4 titik (DTO extends, `toDtos`, `createEdits` → notifikasi sesudah commit, `getRosterEdit`); kontrak `RosterEditCrew`/`RosterEditShift`/`RosterEditBackdated`; route `GET /roster-edits/{id}`; target `ROSTER_EDIT`; operationId app `listRosterEdits`, `getRosterEdit`. Tanggapan kontrak app K1–K6 disetujui supervisor (K4a pakai `preview`; tanpa notifikasi override).
- **Keputusan:** tidak ada keputusan TM baru; notifikasi hasil ke HR pengaju ditunda (checklist).
- **Verifikasi:** `roster-edit-app.test.ts` 6 pass (akses detail, data tambahan, keputusan dari sisi app 400/403/200/409, notifikasi per penerima & batch, hari mundur); penutup lihat laporan commit.
- **Masalah / catatan:** (1) **temuan di luar cakupan:** `listActionable` untuk SUPER_ADMIN memakai `OR: [{}]`, yang di Prisma tidak cocok dengan baris apa pun (dicek: 33 PENDING → 0) → inbox & `/time/queue` SA selalu kosong untuk semua subjek, termasuk langkah atasan karyawan tanpa atasan. Belum diperbaiki (modul approval bersama). (2) Notifikasi pengajuan baru ikut terkirim ke akun HR/SA asli di DB lokal saat test lain (roster-edit, template) membuat pengajuan; test baru membersihkan miliknya sendiri.
- **Berikutnya:** app regenerate klien; gabung ke develop lewat rencana merge; perbaiki temuan SA bila disetujui.

Log sebelum 2026-10-13 ada di [archive/log-2026-09.md](../../archive/log-2026-09.md) dan [archive/log-2026-10.md](../../archive/log-2026-10.md) (cari judul atau D-xxx fitur ini).

### 2026-10-28 — Perbaikan: HR yang sudah memutus langkah HR masih ditawari override langkah atasan (Oatse)
- **Dikerjakan:** temuan uji HP M5a (lewat supervisor): `toView` hanya menerapkan pemisahan tugas ke `canDecide`, sehingga `canOverride` tetap `true` dan item masuk inbox (`listActionable` + `includeOverride`), padahal `decideInTx` menolak 403 "Langkah lain harus diputuskan orang yang berbeda". Kini satu helper `decidedAnyStep` dipakai `toView` (`canDecide` & `canOverride`) dan `decideInTx`. `myRight` per langkah tidak diubah (web/app menyaring lewat `canDecide`/`canOverride`).
- **Keputusan:** — (perbaikan bug; aturan pemisahan tugas sudah ada; persetujuan supervisor atas nama pengguna).
- **Verifikasi:** test regresi `foundation.test.ts` merah dulu (`canOverride: true`) lalu hijau; typecheck ✔ · `biome ci` ⚠ 1 warning lama (kode Mat) · boundaries ✔ · test shared 346 · api 1017 · web 331 ✔.

### 2026-10-28 — Perbaikan: inbox approval & antrean `/time/queue` Super Admin selalu kosong (Oatse)
- **Dikerjakan:** temuan hris-mobile-4e (lewat supervisor): `listActionable` (modul approval) memasang `OR: [{}]` untuk SA → Prisma tidak mencocokkan baris mana pun (33 PENDING → 0), sehingga inbox semua subjek & `/time/queue` SA kosong, termasuk langkah atasan untuk karyawan tanpa atasan. Kini SA tanpa filter `OR` (tetap disaring `stepRight`). Pola `OR` lain dicek: `crewDaysOf` (`OR: keys` kosong → memang tidak ada) & `discipline.repository` (selalu berisi) aman.
- **Keputusan:** — (perbaikan bug; maksud kode "SA: semua"; persetujuan supervisor atas nama pengguna).
- **Verifikasi:** test regresi `foundation.test.ts` ("tanpa atasan → masuk antrean SA lintas subjek") merah dulu (`Received: 0`) lalu hijau; typecheck ✔ · `biome ci` ⚠ 1 warning lama (kode Mat) · boundaries ✔ · test shared 346 · api 1016 · web 331 ✔.

### 2026-10-28 — Gabung `HRIS/Mat/Mac` (TM-D24 tahap 2–4, isi mundur) ke develop + konfirmasi isi mundur (Oatse)
- **Dikerjakan:** tinjauan `edb90f8`, `3a6fd23`, `33386e5` (entri Mat di bawah) → merge **fast-forward** `58c9ef5 → 9c94f5d`, tanpa migrasi baru. Kontrak berubah aditif (`RosterCellsResult`/`RosterImportCommit` + `submitted`, `PUT /crews/{id}/members` → `CrewMembersResult`, `RosterTemplateAssignPlan.newAlphaDays`) — hanya dipakai web; app Flutter & `HRIS/mobile-app` tidak terdampak.
- **Keputusan:** perilaku isi mundur TM-D24 (`33386e5`: hari kerja lampau tanpa absen → Alpha baru yang perlu diverifikasi atasan) **dipertahankan** — pengguna 16:22 WIB: "Setuju: keep Mat's behaviour as it is" (dicatat di sumber TM-D24, README).
- **Verifikasi:** worktree `9c94f5d` + DB lokal baru: typecheck ✔ · `biome ci` ⚠ 1 warning lama (kode Mat) · boundaries ✔ · test shared 346 · api 1015 · web 331 ✔; push, CI 40662692953 ✔.
- **Masalah / catatan (Mat dikabari 16:21; masuk Backlog PROGRESS):** handler `ROSTER_EDIT` memakai beberapa query di luar transaksi & notifikasi terkirim sebelum commit (aman di pool 5, timeout tx approval bawaan 5 dtk — pantau crew besar di staging); `requestCrewMembers` tidak atomik (bagian langsung tersimpan sebelum pengajuan dibuat; anggota masa depan yang dihapus dari daftar keluar tanpa approval).
- **Berikutnya:** rilis berikutnya membawa TM-D20–D24.

### 2026-10-28 — Gabung `HRIS/Mat/Mac` (TM-D23, TM-D24 tahap 1) ke develop + test susulan TM-D19 tahan tanggal merah (Oatse)
- **Dikerjakan:** tinjauan 5 commit Mat (`43eaad9`…`3dd3861`; entri Mat di bawah) → merge **fast-forward** `cc12428 → 3dd3861` (Mat sudah memuat develop `cc12428`), tanpa konflik. Test `overtime-order.test.ts`: `yesterday` → `retroDate` = hari terakhir (kemarin s.d. 7 hari lalu) yang bukan tanggal merah (`holidaysBetween`) — sebelumnya gagal 660 ≠ 120 bila kemarin libur di DB lokal (laporan Mat 28 Okt).
- **Keputusan:** — (merge & perbaikan test: persetujuan supervisor atas nama pengguna 28 Okt).
- **Verifikasi (tinjauan, worktree `3dd3861` + DB lokal baru):** `db:deploy` 50 migrasi, `db:check` tanpa drift; typecheck ✔ · `biome ci` ⚠ 1 warning `useOptionalChain` (`roster-edit.service.ts:212`, kode Mat, dibiarkan) · boundaries ✔ · test shared 346 · api 1011 · web 331 ✔. Test susulan: libur uji sementara 27 Okt di DB lokal → versi lama 7 lulus/1 gagal (`Expected 120, Received 660`), versi baru 8/8 ✔; baris libur dihapus lagi.
- **Masalah / catatan:** migrasi `roster_templates` & `roster_edit_requests` aditif (staging +2 saat rilis). `submitted_by_account_id` NULL → perilaku approval lama identik. ROSTER_EDIT belum bisa diputus dari app Flutter & tanpa push → Backlog PROGRESS.
- **Berikutnya:** TM-D24 tahap 2–4 (Mat); rilis berikutnya membawa TM-D20–D24.

### 2026-10-27 — Batas hari roster, periode & cuti ikut zona pengaturan TM-D20–D22 (Oatse)
- **Dikerjakan:** temuan uji M3 staging (staging WITA karena `time_settings` kosong) → sub-item "(tambahan 2026-10-27)" di checklist zona waktu. Helper `settingsToday(now)` di `calendar.service.ts` (diekspor `index.ts`) menggantikan `todayIso` (roster.service), `todayJakarta` (period.service, leave.service); `regenerateCrew(from?)` mulai dari hari ini zona pengaturan; `assertClosable` jadi async.
- **Keputusan:** TM-D20 (zona global), TM-D21 (cuti ikut zona pengaturan), TM-D22 (bawaan WITA, PROMPT §4 diperjelas) — diputuskan supervisor atas nama pengguna 27 Okt; bisa diubah pengguna.
- **Verifikasi:** `tests/integration/time-management/timezone.test.ts` (4 test, `setSystemTime` 00:30 WITA, zona dipaksa WITA lalu dikembalikan) merah dulu (koreksi 422, pratinjau 422, horizon kurang 1 hari) lalu hijau; typecheck ✔ · `biome ci` ✔ · boundaries ✔ · test shared 340 · api 996 · web 327 ✔.
- **Masalah / catatan:** file milik Mat (TM, `82a5dce`); Mat/Mac belum memuat develop → dikabari lewat kabar gabungan. Staging tetap campur WIB/WITA sampai rilis berikutnya; zona staging diisi eksplisit di tugas rilis.
- **Berikutnya:** rilis; isi zona staging.

### 2026-10-26 — Perintah lembur susulan TM-D19 (Oatse)
- **Dikerjakan:** SPL untuk tanggal lampau / hari yang sudah Clock Out hanya HR PT & SA, periode belum ditutup (`isDateClosed`), kolom `retroactive` (migrasi `20261026070605_overtime_order_retroactive`), usulan lembur dihitung ulang (`syncOvertime`) saat SPL disimpan/dibatalkan; web badge Susulan + tanggal lampau untuk HR/SA.
- **Keputusan:** TM-D19 (Q1 opsi B, pengguna lewat supervisor).
- **Verifikasi:** `overtime-order.test.ts` 8/8 (baru: atasan 422, HR susulan 200 + usulan 120 menit, batal → usulan hilang, periode tertutup 422); verifikasi penuh di laporan commit.
- **Berikutnya:** draf kabar Mat (seluruh BE selesai).

### 2026-10-26 — Pengingat pulang hari OFF ber-SPL (Oatse)
- **Dikerjakan:** `runAttendanceReminders` juga membaca perintah lembur di tanggal tanpa shift roster (hari OFF): sudah Clock In, belum Clock Out, ≥ 15 menit setelah akhir SPL, sebelum batas absen pulang → `attendance.reminder_out` (dedupe sama).
- **Keputusan:** — (pelaksanaan TM-D16/TM-D17; Q2 opsi A disetujui supervisor atas nama pengguna)
- **Verifikasi:** `time-notify.test.ts` 5/5 (baru: hari OFF ber-SPL); verifikasi penuh di laporan commit.
- **Berikutnya:** Q1 SPL susulan menunggu keputusan pengguna.

### 2026-10-26 — Grill shift + TM-D14–TM-D18: patokan Clock In, lupa Clock Out, perintah lembur (Oatse)
- **Dikerjakan:** grill pemilik projek (serah-terima `HRIS-rilis` `2026-10-26-1000-…-grill-shift-lupa-clockout.md`); gabung `HRIS/Mat/Mac` `8d3fd76` (TM-D13 fase B–D, migrasi `alpha_verification`) → develop `9796376` (di-push); implementasi TM-D14 (form shift dini hari + `scheduleLabel`), TM-D15 (`planCheckIn` shift berjalan), TM-D16 (bawaan batas 30 menit, pengingat +15 menit, cron 5 menit), TM-D17 (perintah lembur/SPL: tabel, rute, policy, Clock In/Out, hari OFF, klem lembur, tab web), TM-D18 (dokumen). Migrasi `20261026041053_overtime_orders`.
- **Keputusan:** TM-D14–TM-D18 (TM-D14 direvisi pengguna: centang tetap, ditanyakan hanya untuk shift dini hari).
- **Verifikasi:** typecheck ✔ · biome ✔ (665 file) · boundaries ✔ (532 modul) · test shared 339 · api 981 (baru: `__tests__/overtime-order.test.ts` 6, `integration/time-management/overtime-order.test.ts` 6, kasus TM-D15 di `shift-instance.test.ts`, TM-D16 di `time-notify.test.ts`, klem SPL di `overtime.test.ts`, hari OFF ber-SPL di `punch-window.test.ts`) · web (lihat laporan).
- **Masalah / catatan:** test lama disesuaikan dengan aturan baru (lembur tanpa SPL tidak dihitung; Lembur hari libur wajib SPL; `midnight.test.ts` memakai batas 240 menit eksplisit). Batasan: SPL tidak bisa dibuat susulan untuk tanggal lampau; pengingat FCM hari OFF ber-SPL belum ada. Alarm lokal = pekerjaan app.
- **Berikutnya:** commit + push (izin), serah-terima app (alarm lokal TM-D16 + tampilan SPL TM-D17), kabari Mat setelah seluruh BE selesai (arahan pengguna), rilis gel. 14.

### 2026-10-26 — Gabung `HRIS/Mat/Mac` (TM-D13 fase A, IAM-D1) ke develop (Oatse)
- **Dikerjakan:** merge `origin/HRIS/Mat/Mac` (`e76bd16` switcher akun uji dev, `92b8f5b` tombol muat ulang persetujuan, `1f66690` role HR Kepegawaian IAM-D1, `5df7538` absen per shift TM-D13 fase A) → develop `d3c1ebc`, tanpa konflik; induk: PLAN §4.1/§4.3 + indeks §8 (TM-D11–D13, IAM-D1), RELEASE antrean #62, PROGRESS.
- **Keputusan:** — (TM-D13 & IAM-D1 sudah diputuskan pemilik projek 2026-10-23)
- **Verifikasi:** `db:deploy` 2 migrasi (`20261023080413_role_hr_personnel`, `20261023084227_shift_starts_next_day`) · `db:check` tanpa selisih · typecheck ✔ · biome ✔ 653 file · boundaries ✔ 526 modul · test shared 335 · api 928 · web 323 (`--maxWorkers=4`); simulasi CI DB kosong `hris_ci`: 45 migrasi + api 928 lulus (DB dihapus lagi).
- **Masalah / catatan:** endpoint `/api/v1/dev/test-*` (login akun uji tanpa password) hanya terdaftar saat `NODE_ENV=development` dan ditolak di luar itu; web hanya `import.meta.env.DEV`. Branch Mat sebelumnya belum memuat develop `9b43cc8`.
- **Berikutnya:** push develop (izin) → Mat pull develop → rilis gel. 14 (2 migrasi) bila diminta, lalu ganti role akun QA HR di staging.

### 2026-10-21 — Gabung `HRIS/Mat/Mac` ke develop (Oatse)
- **Dikerjakan:** merge 9 commit Mat (lembur/istirahat/upah grade TM-D6–D8, aturan cuti TM-D9, dashboard DSB-D1, saklar per fitur TM). Konflik `attendance/directory.ts`: fungsi baru Mat (`activeGrades`, `activeLocations`, `exitedEmployees`, `exitStatusOf`, `analyticsEmployees`) dipindah dari query Prisma langsung ke interface publik — employee `listExitedEmployees`, `getEmployeeExitStatuses`, `listAnalyticsEmployees`, `EmployeeBrief.gradeId`; organization `listActiveGrades`, `listActiveWorkLocations`, `getEmploymentStatusCategories` (aturan emas #3). Bentuk fungsi `directory.ts` tetap, pemanggil tidak berubah.
- **Catatan untuk Mat:** merge develop ke branch sendiri sebelum lanjut; data karyawan/PT/lokasi untuk TM hanya lewat `employee/index.ts` & `organization/index.ts` (tambah fungsi di sana bila perlu); rute TM baru wajib skema bertipe untuk app mobile (MOB-D10, `features/mobile`).

### 2026-10-21 — Paket 2: aturan cuti TM-D9 (Mat, `HRIS/Mat/Mac`)
- **Dikerjakan ("lanjut", mode ultracode):** workflow pemetaan (4 pembaca + kritikus kelengkapan: 5 klaim keliru dikoreksi, 10 area terlewat) → 4 keputusan pemilik projek (tolak pengajuan ke tahun hangus; tanpa roster ÷21; tanpa prorata; disetujui setelah tutup periode → CUTI berlabel) → implementasi API (engine tahun mulai, tolak tahun hangus, ajukan ulang, pelepasan setelah hangus, pelunasan hutang nyata, urutan cron, hak cuti keluar `leave-exit.service.ts`, Alpha tidak lagi untuk cuti bersama, label `LEAVE_AFTER_CLOSE`) → agen web (form ajukan ulang, kartu saldo hangus 31 Des, tab Saldo Cuti › Karyawan keluar, badge pengajuan ulang) + reviewer → review adversarial 4 dimensi (20 temuan, **12 terkonfirmasi** setelah skeptis, semua diperbaiki: hak keluar tidak terhapus hangus 1 Jan & mengembalikan cuti setelah tanggal keluar, tidak bayar ganda setelah PAID, pembatalan berdasarkan status karyawan (bukan daftar terpotong), kunci advisory hangus vs pelepasan, cuti bersama setelah hangus diambil dari sisa hangus, kunci baris pengajuan ulang serentak, koreksi APPROVED tidak ditimpa cuti, rekam jejak Alpha tanpa hari yang jadi cuti, jendela cuti bersama 62 hari, snapshot grade).
- **Verifikasi (DB lokal):** migrasi `leave_resubmit_exit` hanya lokal · typecheck ✔ · lint ✔ · boundaries ✔ · shared **309** · api **859** (leave 20: 8 baru TM-D9) · web **305** (6 baru `leave.test.tsx`).
- **Masalah / catatan:** payroll belum ada → hak keluar = catatan HR (OPEN/PAID). Hutang yang muncul setelah pelunasan 31 Jan (mis. penyesuaian HR ke tahun lama) tetap manual. `vercel.json` belum memuat cron `leave-daily`/`attendance-daily` (antrean rilis).
- **Berikutnya:** uji di HP; Paket 3 dashboard (DSB-D1).

### 2026-10-21 — Gabung HRIS/Oatse/Linux-Windows, saklar per fitur, uji E2E lembur & istirahat (Mat, `HRIS/Mat/Mac`)
- **Dikerjakan:** merge `origin/HRIS/Oatse/Linux-Windows` (`8cda6b8`, 25 commit, tanpa konflik & tanpa migrasi baru); sub-saklar `tm*` per fitur Time Management + `tmOn()` di `feature-flags.ts` (induk `timeManagement` tetap); donut dashboard: angka tengah & persen mengikuti legenda yang dimatikan; HP: tombol Pulang saat masih istirahat langsung memberi pesan (tanpa membuka kamera); JT = **Jetty & Loading team** (bukan pelabuhan).
- **Uji E2E Playwright (lokal, akun demo, kamera & GPS palsu) 29/29 PASS:** SA upah grade (Rp41.618/jam), lokasi wajib istirahat, template JT; Rina Clock In → Mulai istirahat → Clock Out ditolak saat istirahat → Selesai → Clock Out; lembur hari OFF 9 j 30 m (18,5 jam setara, lewat 4 jam) → Budi setuju tanpa alasan ditolak, dengan alasan diterima → HR setuju → SA Rp769.942 per orang & di rekap; HR tanpa grant & atasan tanpa kolom rupiah, menu Upah Grade tersembunyi; donut 200 → 139 setelah satu legenda dimatikan. Bukti: screenshot di scratchpad sesi (folder QA `/mnt/winD/...` tidak ada di Mac).
- **Bug ditemukan & diperbaiki:** Clock In jauh sebelum shift lalu Clock Out sebelum shift mulai diusulkan "datang awal 8 j 41 m" → datang awal kini dibatasi jam pulang (dan pulang lewat dibatasi jam masuk); 2 unit test + langkah E2E B9.
- **Verifikasi:** typecheck ✔ · lint ✔ · boundaries ✔ (493 modul) · shared 300 · api 849 · web 299 (dengan batas tunggu longgar; laptop lambat).

### 2026-10-21 — Lembur, absen istirahat, upah grade & template JT, TM-D6–TM-D8 (Mat, `HRIS/Mat/Mac`)
- **Dikerjakan (grill pemilik projek 2026-10-20/21, "yessur run it"):** keputusan TM-D6–TM-D10 + DSB-D1 ditulis; OD-14 terjawab. Paket 1: mesin lembur murni (`packages/shared/src/overtime.ts`), `overtime.service.ts` (sinkron usulan saat Clock Out / keputusan absen / input manual / batal, label `BREAK_OVER`/`NO_BREAK_PUNCH`/`REGULAR_OT_SHORT`, handler & guard approval `OVERTIME`, daftar + rekap dengan rupiah sesuai hak), `roster-template.service.ts` (JT), route `overtime.routes.ts`; approval `registerApprovalGuard`; antrean menu `overtime`; web: halaman Lembur & Upah Grade, kartu lokasi wajib istirahat, field shift + dialog template, tombol istirahat HP, jam istirahat di Data Absen Harian.
- **Keputusan:** TM-D6 (lembur), TM-D7 (istirahat), TM-D8 (template JT), TM-D9 (cuti — rencana Paket 2), TM-D10 + DSB-D1 (kompensasi & dashboard — rencana Paket 3); OD-14 → TM-D6.
- **Verifikasi (Mac, DB lokal):** migrasi `overtime_break_wage` hanya ke Postgres lokal · typecheck ✔ · lint ✔ (1 warning lama) · boundaries ✔ (473 modul) · shared **276** (baru 30 di `overtime.test.ts`) · api **815** (baru 9 di `overtime.test.ts`) · web **301** lulus + 8 skipped (baru 6 di `overtime.test.tsx`; 8 test lama sempat timeout 5 dtk saat semua file paralel, lulus 65/65 saat diulang `--maxWorkers=2`) · build ✔.
- **Masalah / catatan:** migrasi belum diterapkan ke Supabase (jangan disentuh; ikut alur rilis). Rupiah memakai upah grade saat dibaca (bukan snapshot). Batas mingguan menghitung lembur rutin + tambahan (menunggu/disetujui) di luar tanggal merah. Karyawan tanpa crew memakai rumus pola 6 hari.
- **Berikutnya:** uji di HP (tombol istirahat); Paket 2 aturan cuti (TM-D9); Paket 3 dashboard (DSB-D1); izin commit + push.
### 2026-10-21 — Adapter `directory.ts` lewat interface publik + cron TM di `vercel.json` (Oatse)
- **Dikerjakan:** `attendance/directory.ts` jadi fasad tanpa Prisma (aturan emas #3): karyawan lewat `employee/index.ts` (`getEmployeeBriefs`, `listEmployeeBriefs` + filter baru `employeeNumbers`, fungsi baru `listActiveEmployeeJoinDates`), lokasi & PT lewat `organization/index.ts` (baru: `directory.service.ts` → `getWorkLocationBriefs`, `listGeofencedWorkLocations`, `companyExists`; query di `organization.repository.ts`). Bentuk `DirectoryEmployee`/`DirectoryLocation` tetap, ±50 pemanggil di attendance & leave tidak diubah. Cron `roster-extend` (00:15 WIB), `attendance-daily` (00:30), `leave-daily` (00:45), `attendance-reminders` (tiap 30 menit), `approval-digest` (07:00) di `apps/api/vercel.json` (Vercel Pro, FND-D1).
- **Keputusan:** —
- **Verifikasi:** typecheck ✔ · `biome ci` ✔ · boundaries ✔ (488 modul) · shared **268** · api **840** · web **290**, 0 gagal (DB lokal docker) · 11 cron di `vercel.json` = nama job di `app.ts`/`cron.ts`.
- **Masalah / catatan:** begitu `vercel.json` ini dirilis, cron TM jalan di staging walau saklar web `timeManagement` `false` (bisa memunculkan Alpha & notifikasi untuk karyawan staging) — putuskan ditahan/ikut saat persiapan rilis. `employeesByNumbers` kini dibatasi 5000 nomor per panggilan (batas `listEmployeeBriefs`). Mat perlu pull develop sebelum lanjut di `attendance/*`.
- **Berikutnya:** uji HP kamera/GPS; OD-13–OD-15; konfirmasi contoh prorata (D-072).

### 2026-10-20 — Paket UX: notifikasi, pengingat absen (TM-D2), antrean menu, beranda HP (Mat, `HRIS/Mat/Mac`)
- **Dikerjakan:** uji coba (smoke API 4 role: semua 4–106 ms, tanpa 5xx; temuan utama: modul absensi/cuti/approval tanpa notifikasi) → `time-notify.service.ts` (penerima via `iam`, `queueFor`, `runAttendanceReminders`, `runApprovalDigest`), `time-notify.routes.ts` (`GET /time/queue`), pemicu di keputusan absen/koreksi/cuti, pengajuan baru, penandaan Alpha; `iam.listApproverAccounts`; cron `attendance-reminders` & `approval-digest` (app.ts). Web: `queue-api.ts` + `queueKey` di menu (Data Absen Harian, Koreksi, Perubahan Roster, Persetujuan Cuti), badge tile Approval HP, `home-insights.tsx` (banner belum Clock In/waktunya Clock Out, banner Alpha bisa dikoreksi, kartu saldo cuti & status kemarin).
- **Keputusan:** TM-D2 (README).
- **Verifikasi:** test dijalankan ke DB lokal (server pengguna sedang mode Supabase, tidak diubah) · api **806** (baru: `time-notify.test.ts` 3) · web **293** (baru: `home-insights.test.tsx` 3; 8 dilewati saklar) · typecheck · lint (1 warning lama) · boundaries ✔. Uji tampilan Playwright ditunda (perlu mode Lokal).
- **Masalah / catatan:** cron `attendance-daily`, `attendance-reminders`, `approval-digest` belum di `vercel.json` (tambahkan saat rilis Time Management). Uji fixture "pengingat belum Clock In" memakai shift yang mulai 2 jam lalu — bisa meleset bila dijalankan sekitar tengah malam.
- **Berikutnya:** izin commit + push; uji tampilan di mode Lokal.

### 2026-10-19 — Keterangan & berkas per jenis izin (TM-D5) (Mat, `HRIS/Mat/Mac`)
- **Dikerjakan:** kolom `description` & `document_label` di `leave.leave_types` (migrasi `20261019071235_leave_type_description` + isian bawaan 9 jenis), DTO & simpan jenis, dialog Master Cuti (Keterangan, Berkas yang diperlukan), daftar jenis menampilkan keduanya, form pengajuan menampilkan keterangan + aturan berkas dan label lampiran sesuai jenis (teks lama "mis. surat dokter" dihapus).
- **Keputusan:** TM-D5 (README).
- **Verifikasi:** migrasi lokal saja · `db:check` ✔ · api **803** (baru: 1 test keterangan & berkas, SA ubah, lampiran tetap opsional) · shared 246 · web 75 (subset time-management/navigasi/riwayat) · boundaries ✔ · lint (1 warning lama).
- **Berikutnya:** izin commit + push.

### 2026-10-19 — Izin melebihi jatah memotong cuti tahunan (TM-D4) & Master Cuti bukan untuk karyawan (Mat, `HRIS/Mat/Mac`)
- **Dikerjakan:** `annualChargedDates` (cuti tahunan = semua hari; izin = kelebihan dari jatah), tahanan saldo untuk kelebihan izin, `annualDays` di pratinjau & DTO (dari buku besar HOLD), form web tidak lagi memblokir izin melebihi jatah (sakit tetap), label "X hari memotong cuti tahunan" di daftar & inbox. Master Cuti: `canViewLeaveYears` (SA/HR/MANAGER), `tmAccess.viewLeaveMaster`, menu & route dijaga.
- **Keputusan:** TM-D4 (README).
- **Verifikasi:** api **802** (baru: 2 izin melebihi jatah, 1 akses Master Cuti) · shared 246 · web navigasi + time-management 70 · lint (1 warning lama) · boundaries ✔.
- **Berikutnya:** izin commit + push.

### 2026-10-19 — Alpha harian & koreksi maks. 3 hari, TM-D3 (Mat, branch `HRIS/Mat/Mac`)
- **Dikerjakan:** checklist "Alpha harian & koreksi maks. 3 hari (TM-D3)". Keputusan pemilik projek: batas dari tanggal kerja; hari yang batasnya lewat saat aktif langsung permanen; batas berlaku untuk semua koreksi; rekam jejak di halaman Koreksi, detail karyawan, rekap. Juga hari ini: hari OPEN lama lewat batas ditutup saat aplikasi dibuka (tombol Clock In tidak lagi tertahan), tabel Data Absen Harian diringkas (16 → 7 kolom), lokasi pada input manual HR, nama lokasi pada label "Di lokasi lain".
- **Keputusan:** TM-D3 (README); D-071 ditandai "sebagian diubah oleh TM-D3".
- **Verifikasi (Mac, DB & Auth lokal):** test api **798** (baru: `alpha.test.ts` 4; `period.test.ts` disesuaikan — koreksi 2001 kini ditolak batas H+3, alur koreksi memakai tanggal baru-baru ini) · shared **246** · web: `attendance-record.test.tsx` 3 baru + detail karyawan lulus · typecheck · lint (1 warning lama) · boundaries ✔. Data lokal: karyawan demo (roster mulai 14 Okt) mendapat 4–5 Alpha; 16–18 Okt masih bisa dikoreksi.
- **Masalah / catatan:** judul test lama di `period.test.ts` berisi karakter rusak "â†’" (dari merge Windows) — dibiarkan. Penandaan memanggil `markNoAttendanceAlpha()` tanpa filter dari Data Absen Harian (ringan di lokal; produksi mengandalkan cron).
- **Berikutnya:** izin commit + push; pengingat absen harian (TM-D2) memakai aturan ini.

### 2026-10-15 — Lokasi absen per karyawan, TM-D1 (Mat, branch `HRIS/Mat/Mac`)
- **Dikerjakan:** checklist "Lokasi absen per karyawan (TM-D1)". Permintaan pemilik projek: lokasi absen tiap user bisa dipilih lewat UI, bukan diubah manual di DB. Pilihan pemilik projek: 1 lokasi per karyawan, ada opsi bebas lokasi (PLAN §5.4), diatur SA + HR PT. API: tabel `attendance.employee_location_settings` (migrasi `20261015064508_employee_location_setting`, hanya `CREATE TABLE`), `location-setting.{repository,service,routes}.ts`, `GET`/`PUT /attendance-locations`, policy `canManageAttendanceLocation`; `attendance.service` memakai `resolveAttendanceLocation` (masuk, pulang, `me/today` + `anywhere`/`locationSource`); `checkGeofence` dapat parameter `anywhere`. Web: halaman `/time/lokasi-absen` + menu Roster › Lokasi Absen; HP menampilkan "Bebas lokasi" di kepala, hasil pra-cek, cap foto & profil.
- **Keputusan:** TM-D1 (lihat README).
- **Verifikasi (Mac, DB & Auth lokal):** migrasi diterapkan ke Postgres lokal saja · `db:check` ✔ · typecheck ✔ · lint ✔ (1 warning lama) · boundaries ✔ (423 modul) · test shared **218** · api **728** (baru: 6 integration `location-setting.test.ts` + 1 unit geofence bebas lokasi; 46 test Time Management lama tetap lulus) · web **267** (baru: 4 di `attendance-locations.test.tsx`) — 0 gagal. Catatan: di laptop Intel ini beberapa test web lama sesekali gagal di batas tunggu `findBy` 1 detik (berganti-ganti tiap run); dengan batas 5 detik sementara (tidak di-commit) seluruhnya lulus.
- **Masalah / catatan:** daftar karyawan dibatasi 500 per PT (pakai pencarian untuk sisanya). Lokasi tanpa titik/radius tidak bisa dipilih sebagai lokasi khusus (422). Fungsi `roster.repository.crewOfEmployeeOn` kini tidak dipakai, tapi sengaja dibiarkan supaya file roster tidak berubah (aman-merge).
- **Berikutnya:** izin commit + push `HRIS/Mat/Mac`; uji di HP; daftarkan TM-D1 di indeks PLAN §8 saat digabung ke develop.

### 2026-10-13 — Gabung Time Management dari `HRIS/Mat/windows` ke develop (Oatse, merge `e31e934`)
- **Dikerjakan (rencana disetujui pemilik projek: "kerjakan dengan teliti"):** merge `origin/HRIS/Mat/windows` (`82a5dce`, `e8ebbb2`; basis `bfe9e50`, tertinggal 29 commit) ke develop tanpa commit dulu. Konflik: `dashboard-page.tsx` (digabung: sapaan nama karyawan BUG-004 + parameter `description` & widget pribadi Mat), PLAN §8/§9 & PROGRESS §1/§2/§6 (kedua sisi dipertahankan; butir §2 Mat soal dashboard yang sudah usang dibuang). **Nomor bentrok:** D-066 (bagan nama asli) & OD-12 (repo publik) sudah dipakai develop → keputusan Mat **D-066–D-072 → D-067–D-073**, **OD-12–OD-14 → OD-13–OD-15** (264 rujukan di kode/test/dokumen; hanya baris yang berasal dari Mat, dicek baris per baris terhadap HEAD; catatan asal nomor di PLAN D-067 & OD-13). OD-13–OD-15 ditambahkan ke §4.
- **Verifikasi:** `db:migrate` lokal (7 migrasi) → rerun "Already in sync" · `db:generate` ✔ · `db:check` ✔ · typecheck ✔ · `biome ci` ✔ (484 file; 1 warning lama `employee-print.test.ts:485`) · boundaries ✔ (395 modul) · test shared **200** · api **676** · web **253** — 0 gagal · build api & web ✔ · server lokal: 51 path baru di OpenAPI, semua memuat respons 401, tanpa token → 401 · Playwright lokal 4 role × dashboard + 12 halaman `/time/*` + `/absen` = **56/56** tanpa error konsol/5xx; halaman di luar hak role menampilkan "Akses ditolak" (bukti `/mnt/winD/WORK/Magang/QA/2026-10-13-merge-time-management/`).
- **Pull ulang (sesi sama):** commit Mat baru `1ed1471` (aplikasi HP mandiri `/absen/*`: riwayat, roster, cuti, koreksi, tukar shift, kalender, approval, notifikasi, profil; kalender libur bergaya kalender dinding; zona waktu dari pengaturan) dimasukkan ke merge yang sama (patch 3-way, `MERGE_HEAD` → `1ed1471`); 2 konflik komentar nomor keputusan + 1 rujukan D-066 → D-067. **Perbaikan bug** `calendar-settings-pages.tsx`: pembungkus pesan "Belum ada hari libur" memakai `xl:col-span-2` (breakpoint layar) di grid yang 2 kolomnya lewat container query `@[72rem]` → di layar 1280–~1500 px terbentuk kolom implisit dan 12 bulan terjepit 334 px satu kolom; diganti `@[72rem]:col-span-2` (diukur ulang 1280/1440/1920/390 px ✔). Verifikasi ulang: typecheck ✔ · biome ✔ (485 file, 1 warning lama) · boundaries ✔ (396 modul) · test shared 200 · api 676 · web 253 ✔ · build ✔ · `db:check` ✔ (tanpa migrasi baru) · Playwright 4 role **92/92** (tambah 9 halaman `/absen/*` di viewport HP; SA tanpa data karyawan → "Akses ditolak").
- **Pull ulang ke-2 (sesi sama):** `a77d848` (alasan absen boleh diisi walau tanpa label = opsional; tetap wajib bila berlabel — server masih menolak absen berlabel tanpa alasan, D-070; HP menampilkan menit telat & jadwal masuk) dimasukkan ke merge yang sama tanpa konflik (`MERGE_HEAD` → `a77d848`). Verifikasi ulang: typecheck ✔ · biome ✔ · boundaries ✔ · test 200/676/253 ✔ · build ✔ · Playwright 92/92 ✔.
- **Tinjauan aturan emas:** absen tanpa jam dari perangkat (waktu server, #9) ✔ · `selfiePath` wajib berawalan `attendance/<employeeId>/` ✔ · migrasi tanpa objek Supabase/`CREATE EXTENSION` ✔ · tidak ada log data sensitif di modul baru ✔ · **⚠ #3 batas modul:** `attendance/directory.ts` membaca tabel `employee`/`organization` langsung (adapter sementara, ditandai Mat) → Backlog.
- **Berikutnya:** izin commit merge + push develop; lalu tindak lanjut Backlog (adapter → `index.ts`, cron `vercel.json`), uji HP, dan jawaban OD-13–OD-15 sebelum rilis Time Management.

## 2026-10-21 (lanjutan) — template 13+1 & 5+2, akun & rencana uji
- **Dikerjakan:** `ROSTER_TEMPLATES` = JT, ROT_13_1, WEEK_5_2 (`roster-template.service.ts`, dialog "Pakai template" dengan pilihan template) — `c664054`.
- **Data & akun uji (lokal saja):** script `apps/api/scripts/seed-qa-time.ts` (`bun run db:seed:qa`, dijaga `guard-local-db`, idempoten): upah grade Staf, lokasi demo wajib istirahat, shift uji `QA` 08–17, karyawan Dimas (TMDEMO-LAP, tim Budi, roster 14 hari), karyawan keluar Sari (TMDEMO-EXIT, sisa cuti 9 hari), akun `hr.biaya@arthasia.test` & `lapangan.lokal@arthasia.test`. Dicek: dijalankan 2× (kedua kali "unchanged"), login kedua akun, `/dashboard/analytics` 200 (hr.biaya, ada laborCost & liability) · 403 (lapangan) · hr.lokal tanpa rupiah.
- **QA:** `docs/qa/cases/time-management.md` (TC-TM-001…027) + rencana `docs/qa/plans/2026-10-21-tm-paket-lokal.md`.
- **Berikutnya:** eksekusi rencana uji manual; izin push `HRIS/Mat/Mac`; cron `leave-daily`/`attendance-daily` ke `vercel.json`.

## 2026-10-21 (lanjutan) — merge develop, lapisan repository, OpenAPI bertipe
- **Merge:** `HRIS/Oatse/Linux-Windows` (`a3135d7`, fast-forward, tanpa konflik) → `HRIS/Mat/Mac`; migrasi `push_devices_and_notification_target` diterapkan ke DB lokal saja.
- **Temuan develop #3 (PROMPT §4):** `leave-exit.service.ts`, `leave-analytics.ts`, `overtime.service.ts`, `analytics-facts.ts` tidak lagi memanggil `getPrisma()` — query lewat `leave.repository.ts` / `overtime.repository.ts` baru. Masih memanggil langsung (bukan dari paket Mat, dicatat): `alpha.service`, `period.service`, `leave-bridge`, `time-notify.service`, `asset/report-data.service`.
- **MOB-D10:** rute baru Mat bertipe di OpenAPI — lembur, upah grade, lokasi istirahat, template roster, `GET /dashboard/analytics`, `/leave-exit-settlements*` (file sendiri `leave-exit.routes.ts`). Skema dicek sama dengan DTO service saat typecheck; test integrasi mem-parse respons sungguhan dan memastikan spec tanpa skema kosong.
- **Verifikasi:** typecheck ✔ · biome ✔ · boundaries ✔ (514 modul) · test shared 335 · api 882 · web 310 ✔ · smoke API lokal (hr.biaya) 5 endpoint ✔.


## 2026-10-22 — merge develop (kontrak OpenAPI TM, operationId app) — Mat

- Merge `HRIS/Oatse/Linux-Windows` (790557a) ke `HRIS/Mat/Mac`. Konflik: `overtime.routes.ts`, `leave.routes.ts`, `codemap/attendance.md`.
- Ikut konvensi develop (MOB-D7 #1/MOB-D17): `overtime.schema.ts` dihapus → `overtime.contract.ts` milik develop; `leave-exit.routes.ts` dihapus → rute `/leave-exit-settlements*` kembali ke `leave.routes.ts` (skema `leave.contract.ts`); `analytics.schema.ts` → `analytics.contract.ts` dengan `assertExact`.
- Temuan develop #5: `leave-exit.service.ts` sudah lewat `leave.repository.ts` (12722b1); recalculate/paid melempar 404, jadi `leaveExitSettlementResultSchema` (`.optional()`) dihapus — respons selalu `LeaveExitSettlement`. `formula` di kontrak jadi enum `OVERTIME_FORMULAS`.
- Path/method endpoint tidak berubah (APP_OPERATION_IDS aman).

## 2026-10-22 — TM-D12 batas waktu Clock Out, istirahat, & hari OFF — Mat

- Permintaan pemilik projek: absen pulang & istirahat mengikuti waktunya; absen datang bebas (telat tetap ditandai); hari OFF tidak boleh absen kecuali lembur hari libur.
- Jawaban grill: toleransi Clock Out 30 menit; jam mulai & selesai istirahat di shift, selesai istirahat bebas (aturan lembur/utang istirahat tetap); pulang darurat boleh dengan alasan.
- API: `breakWindow`, `checkOutOpensAt`, `CheckInPlan.offDay` (`attendance-engine.ts`); `openDayTimes` + penolakan Mulai istirahat di luar jendela & Clock In OFF tanpa `offDayOvertime` (`attendance.service.ts`); validasi jam istirahat di `validateShift`; pengaturan `checkOutEarlyMin`. Kontrak `AttendanceToday`/`AttendancePrecheck`/`Shift`/`TimeSettings` bertambah field (path/method/operationId tetap) — **kabari tim mobile**.
- Migrasi `20261022030522_shift_break_window` (dua kolom nullable, lokal saja). Seed QA: shift QA Mulai istirahat 12.00–13.00.
- Web: tombol Lembur hari libur, Pulang darurat + jam buka, tombol istirahat terkunci di luar jendela; form shift jam istirahat (jatah otomatis dari selisih); pengaturan TM "Clock Out dibuka".
- Test: `punch-window.test.ts` (API, 9), `punch-window.test.tsx` (web, 6), unit mesin absen.

## 2026-10-22 — UAT Rina, Joko (jetty), Atasan, HR — Mat

- Script `apps/api/scripts/seed-qa-acceptance.ts` (`bun run db:seed:acceptance`, lokal saja, dijaga guard + cek URL lokal):
  - Reset data Rina, Budi, Joko serta notifikasi & dashboard 5 akun.
  - Isi tanggal merah uji, shift UQA/UJT, dan riwayat absen lewat service asli (approval & lembur terbentuk), plus cuti menunggu.
  - Akun baru `jetty.lokal` (Joko Jetty, TMDEMO-JT, aturan JT) dengan password sama dengan akun uji lain (hash disalin di Auth lokal).
  - Membersihkan usulan lembur & approval yatim sisa test.
- Foto contoh `scripts/assets/qa-selfie.jpg` (siluet buatan sendiri).
- Hasil: [docs/qa/runs/2026-10-22-acceptance-rina.md](../../qa/runs/2026-10-22-acceptance-rina.md), 28/28 lulus. Sekuens manual HR & atasan: [plans/2026-10-22-acceptance-rina.md](../../qa/plans/2026-10-22-acceptance-rina.md).
- Temuan:
  - Cleanup `attendance.test.ts`/`mobile-punch.test.ts` meninggalkan lembur & approval yatim.
  - Pembulatan JT (+30 mnt dari kelebihan beberapa menit) perlu keputusan.
  - Label "Tanpa absen istirahat" di hari OFF.
- Upah grade lokal mengikuti kisaran umum industri tambang (di atas UMSP batubara Kalsel 2026 Rp3,77 jt):
  - Staf 5,7+1,5 jt, Staf Senior 8+2 jt, Supervisor 14+4 jt, Manajer 30+8 jt, Direktur 100+25 jt.
  - Jabatan demo disesuaikan: Rina Administrasi, Joko Checker Jetty, Dimas Helper Bor, Sari GA Staff, Budi Operations Manager (Manajer).
  - Ikut `db:seed:acceptance`.

## 2026-10-22 — Switcher akun uji per tab & tombol Muat ulang persetujuan — Mat

- **Switcher akun uji (dev saja)** di panel "DB · Lokal":
  - Sekali klik masuk sebagai akun `@arthasia.test` tanpa password, satu akun per tab.
  - Pengaman: hanya `NODE_ENV=development`, DB & Auth lokal, akun uji aktif.
  - Rincian: skill `hris-db-switch`.
  - Panel DB tidak lagi terpotong di tepi kanan.
- **Tombol Muat ulang** di halaman persetujuan: Lembur, Data Absen Harian, Persetujuan Cuti, dan Approval HP. Mengambil ulang antrean tanpa memuat ulang halaman (`components/refresh-button.tsx`).

## 2026-10-23 — TM-D13 Fase A: absen per shift — Mat

- Masalah dari pemilik projek: shift 3 roster tgl 27 (00:00–08:00) lalu shift 2 roster 28 (16:00–24:00) → absen jatuh ke tgl 28, tgl 27 Alpha.
  - Akar masalah: pencocokan Clock In memakai tanggal kalender, plus aturan sekali Clock In per tanggal kalender.
- Keputusan grill:
  - Shift 3 = malam setelah tanggal roster.
  - Tap-out ikut shift yang di-tap-in.
  - Jeda < 8 jam ditandai.
  - Alpha → notif + verifikasi atasan (Fase B).
- Kode:
  - Engine: `startsNextDay` di `shiftWindow`/`breakWindow`, `planCheckIn(…, taken)` memilih shift terdekat yang belum di-Clock In, `restShortfall`.
  - Service: `openDayTimes(…, locked)` memakai jadwal tersimpan; `checkedInAlready` per tanggal roster; `next` beranda per shift.
  - Kolom `shifts.starts_next_day`; label `SHORT_REST`; pengaturan `minRestHours`.
  - Web: master shift & pengaturan.
- Test:
  - `__tests__/shift-instance.test.ts` (engine, kasus 27→28, shift 3 dua malam, jendela tumpang tindih, jeda).
  - `tests/integration/time-management/shift-instance.test.ts` (service asli dengan jam terkontrol: tap-in 23:50, tap-out 08:05, tap-in 15:45 + SHORT_REST, tanpa Alpha, jadwal terkunci walau master diubah).
- Kontrak API berubah: `Shift.startsNextDay`, `TimeSettings.minRestHours`, label `SHORT_REST`. Path & operationId tetap. **Kabari tim mobile.**

## 2026-10-23 — TM-D13 Fase C: notifikasi perubahan jadwal — Mat

- Poin 12 "memperjelas mekanisme pertukaran shift agar karyawan mengetahui perubahan jadwalnya".
- `roster-notify.service.ts`:
  - Jadwal lama vs baru dibandingkan di `applyCells` (edit grid & import), `regenerateCrew` (pola/crew/anggota berubah) dan handler approval `ROSTER_CHANGE`.
  - Satu notifikasi per karyawan, hanya tanggal hari ini ke depan, isi "tanggal: lama → baru".
  - Tukar shift ditolak/dibatalkan → pengaju diberi tahu.
  - Cron `roster-extend` tidak mengirim notifikasi (`regenerateCrew(…, notify=false)`).
- Target notifikasi baru `ROSTER` (id = tanggal) dan `TodayView.roster[].changed` → titik "Jadwal berubah" di roster 7 hari. **Kabari tim mobile.**
- Test:
  - `roster-notify.test.ts`: edit HR → notifikasi; tanpa perubahan / tanggal lewat → tidak ada; cron perpanjangan → tidak ada.
  - `roster.test.ts`: tukar shift disetujui → pengaju & rekan diberi tahu.

## 2026-10-23 — TM-D13 Fase D: template 3 shift & jeda pola — Mat

- Poin 15 "meninjau pengaturan shift agar jadwal kerja dan absensi sesuai ketentuan operasional".
- Template baru `SHIFT_3X8`:
  - S1 08–16, S2 16–24, S3 24–08 (malam setelah tanggal roster); istirahat 60 mnt dibayar; tanpa lembur rutin.
  - Pola S1 S1 S2 S2 S3 S3 OFF OFF; 4 crew bergeser 2 hari → tiap shift selalu dijaga satu crew.
  - Jam shift diasumsikan (pertanyaan ke pemilik projek belum dijawab).
- `patternRestWarnings` di `@hris/shared`: jeda antarlangkah pola melingkar < `minRestHours` → peringatan langsung di form Pola dan `restWarnings` di hasil `POST /roster/templates` (kontrak bertambah; **kabari tim mobile**). Tidak menolak.
- Test: shared `overtime.test.ts` (2-2-2 aman, S2→S1 8 jam, malam→pagi 0 jam); API `overtime.test.ts` (template 3 shift).

## 2026-10-23 — TM-D13 Fase B: verifikasi Alpha oleh atasan — Mat

- Poin 16 "notifikasi dan verifikasi atasan apabila karyawan tidak masuk atau tidak melakukan absensi".
- Pilihan pemilik projek: notifikasi ke atasan + atasan memverifikasi; tutup periode ditolak bila belum (rekomendasi, "gas").
- Kode:
  - Migrasi `alpha_verification` (kolom `alpha_verification`, `alpha_verified_by`, `alpha_verified_at`, `alpha_verification_note` + enum).
  - `markNoAttendanceAlpha` menandai PENDING + notifikasi `attendance.alpha_verify` ke atasan.
  - `alpha.service`: `listAlphaVerifications`, `verifyAlpha` (audit `attendance.alpha.verify`, notifikasi karyawan), `pendingAlphaVerifications`.
  - `period.service`: pratinjau `unverifiedAlpha`, tutup periode 422.
  - Policy `canVerifyAlpha`/`canViewAlphaVerifications`.
  - Web: tab Alpha di Approval HP (`alpha-verification-list.tsx`) & peringatan di pratinjau tutup periode.
- **Beda dari usulan awal:** Izin/Sakit/Tugas luar tidak membuat pengajuan otomatis. Karyawan diminta mengajukan izin/sakit/koreksi (alur resmi diputus HR), karena modul cuti & koreksi belum punya pengajuan atas nama karyawan dan surat dokter/saldo harus tetap lewat alur cuti.
- Test:
  - API `alpha-verification.test.ts`: Alpha → PENDING + notif atasan; antrean atasan; karyawan 403; tutup periode 422; verifikasi Sakit + notif karyawan.
  - Web `alpha-verification.test.tsx`.
  - Browser lokal: Budi memverifikasi Alpha Dimas → tersimpan "Izin".
- Kontrak API baru: `GET/POST /attendance/alpha-verifications`, `AttendancePeriodPreview.unverifiedAlpha`. **Kabari tim mobile.**

## 2026-10-23 — TM-D13: kasus uji batas 00:00 — Mat

- Permintaan: "buatkan testing case untuk 00:00".
- QA TC-TM-050..058: Clock In shift 3 tepat 00:00, buka absen/toleransi, Clock Out shift 2 tepat 00:00, akhir bulan, Alpha shift 3 tidak lebih awal, jeda setelah 00:00, istirahat melewati 00:00, shift tanpa centang "mulai setelah tengah malam", zona WITA/WIT & tahun baru.
- Test: unit `src/modules/attendance/__tests__/midnight.test.ts` (22) + integrasi `tests/integration/time-management/midnight.test.ts` (5, DB lokal, 30 Apr–2 Mei 2027). Semua lulus; tidak ada perubahan kode produksi.

## 2026-10-23 — Rapikan test bocor & label istirahat hari OFF — Mat

- Dua temuan UAT 22 Okt, dipilih Mat ("lanjutkan time management").
- **Cleanup test:** helper baru `tests/helpers/attendance.ts` `deleteAttendanceData(employeeIds)` menghapus approval hari/absen/lembur, usulan lembur, lalu hari absen. Dipakai di 11 test integrasi (attendance, mobile-punch, alpha, location-setting, time-notify, leave, overtime, period, punch-window, shift-instance, midnight) + warning-letters.
  - Dicari per file: bocoran approval lembur PENDING berasal dari cleanup `shift-instance.test` (menghapus usulan lembur tanpa approval-nya; tersalin ke midnight). Approval absen CANCELLED tanpa absen dari `cancelOwnPunch` = jejak pembatalan, disengaja (bukan bocor).
- **Label istirahat:** `computeOvertimeDay` (@hris/shared) tidak memasang `NO_BREAK_PUNCH` di hari tanpa jadwal (OFF / tanpa roster), karena tidak ada jatah istirahat shift. Hari kerja bershift tetap seperti TM-D7. Test shared baru.
- Verifikasi Alpha Izin/Sakit/Tugas luar tetap dicatat + karyawan mengajukan sendiri (dikonfirmasi Mat).

## 2026-10-26 — Cari karyawan di Data Absen Harian — Mat

- Permintaan Mat: "Buatkan filter search juga di Data Absen Harian".
- API: `GET /attendance/days` menerima `q` (nama / NIK, sebagian, tidak peka huruf). Disaring di query **sebelum** batas 500 baris (tab Semua) dan di antrean (tab Perlu keputusan), tetap dalam cakupan aktor. Fasad `directory.employeeIdsMatching(q)` (karyawan aktif & tidak aktif).
- Web: kotak cari (`SearchField`, `useDeferredValue`) di bilah filter; pesan kosong khusus pencarian.
- Test: API `attendance.test.ts` (inbox & semua: NIK huruf kecil, nama lain, tidak ada); web `attendance-days-search.test.tsx`; browser lokal: "joko" → 21 hari Joko Jetty, "TMDEMO-EMP" → 17 hari Rina. QA TC-TM-059.
- Kontrak: parameter opsional baru `q` (tidak memecah klien lama).
- **Tanggal dirapikan** (permintaan Mat, screenshot "masih berantakan"): `listDays` mengurutkan tanggal kerja terbaru dulu di kedua tab (antrean sebelumnya acak karena diambil per approval); kolom Tanggal memakai `scheduleLabel` TM-D14 dari develop ("00.00–07.00 (mulai Kam, 15 Okt)") — versi `scheduleText` buatan sendiri dibuang saat merge develop `dccb1e7`.
- Data uji lokal hari ini: absen penuh roster Joko (JTM, 14 Okt–5 Nov) & Rina (JTMV2 tanpa centang "mulai setelah tengah malam", 28–29 Okt dilewati karena cuti menunggu). Cadangan absen lama di `~/Documents/QA/2026-10-26-{joko,rina}-roster/backup/`.

## 2026-10-27 — TM-D23 Fase 1–2: template roster buatan HR & isi roster dengan template — Mat

- Permintaan Mat: "untuk roster tolong adakan setup template dan auto template setup untuk karyawan"; pilihan: HR menyusun template sendiri, pilih banyak → bagi rata ke crew, perubahan hanya ke depan. Saat dikerjakan: "Buatkan automationnya di sini (Roster Bulanan), jadi tidak dengan kuas saja".
- Kode:
  - Shared `roster-template.ts`: `rosterTemplateDefInputSchema`, `rosterTemplateInstallInputSchema`, `rosterTemplateAssignInputSchema`, `rosterTemplatePreview` (kode crew per tanggal, cakupan per hari, jeda/bentrok via `patternRestWarnings`).
  - Prisma `RosterTemplate` + `RosterPattern.templateId` (migrasi `20261027063355_roster_templates`, hanya menambah; lokal).
  - `roster-template.service.ts`: CRUD template, `installCustomTemplate`, `previewTemplateAssignment`/`applyTemplateAssignment`; routes di `roster.routes.ts`; contract `roster.contract.ts` (assertExact).
  - Web: `components/roster-template-tab.tsx` (tab Template), `components/template-assign-dialog.tsx` (Roster Bulanan › Isi dengan template), `components/pattern-chips.tsx` (dipindah dari halaman pengaturan).
- **Bug lama diperbaiki** (`setCrewMembers`): saat karyawan dipindah ke crew lain, crew tujuan dibangkitkan lebih dulu → hari polanya dilewati karena tanggal masih terisi crew asal, lalu crew asal menghapus harinya → roster kosong mulai tanggal efektif. Urutan kini: crew asal dulu, crew tujuan terakhir. Ketahuan saat uji browser (Super Admin Lokal pindah dari Crew Demo).
- Test: API `roster-custom-template.test.ts` (7: buat/validasi/akses, pasang + geser crew, kunci pola setelah dipasang, bentrok shift dini hari tanpa centang, bagi rata 2/2/1 + pasang otomatis + manual dipertahankan/ditimpa, pindah crew tidak kosong, tanggal lampau & akses); shared `roster-template.test.ts` (5); web `template-assign.test.tsx`; browser lokal (HR: buat "Rotasi D-N", isi Dimas & Super Admin Lokal). QA TC-TM-060..064.
- Kontrak baru (web HR, bukan app HP): `/roster-custom-templates*`.

## 2026-10-27 — TM-D23: paksa tempel penuh & template cepat 5/6 hari kerja — Mat

- Mat mencoba Isi dengan template untuk Joko (akun hr.absensi, 15.16) — sel kuas tetap dipakai sehingga template "tidak menempel". Permintaan: "paksa tempel full, jadikan templatenya 5/6 hari kerja yang dapat di-loop hingga minggu-minggu ke depan; jika sudah ada roster untuk user tersebut, langsung tempel".
- Perubahan: pilihan `replaceManual` dihapus — sel non-pola (MANUAL / IMPORT / CHANGE) mulai tanggal efektif selalu ditimpa; hari terkunci (absen disetujui / periode tertutup) dilewati. Pratinjau menampilkan `replacedDays` & `lockedDays`. Builder: template cepat `weeklyWorkSteps` 5 / 6 hari kerja (mulai Senin).
- Test: API `roster-custom-template.test.ts` 8 (+ hari terkunci tidak ditimpa); shared 6; web `template-assign.test.tsx`. Browser lokal: "5 hari kerja QA" untuk Dimas → mulai 27 Okt QA Sen–Jum, OFF Sab–Min, berulang; 8 sel kuas lama tertimpa.

## 2026-10-27 — TM-D24 tahap 1: perubahan roster karyawan ber-crew lewat template wajib disetujui — Mat

- Permintaan Mat: "jika template dari user tersebut sudah termasuk pada crew, maka … perubahan diharuskan untuk konfirmasi, berlaku bagi atasan atau HR … karyawan juga dapat mengajukan perubahan … (development Oatse, ignore)". Pilihan: disetujui pihak lain dulu; berlaku untuk template, kuas, import, anggota crew. Nomor TM-D21/22 sudah dipakai Oatse → TM-D24.
- Desain: lihat TM-D24 (README). Approval module ditambah `submittedByAccountId` (aditif): akun pengaju = pengaju (tidak berhak di langkah mana pun), dipakai `stepRight`/`canViewApproval`.
- Kode: Prisma (approval + attendance) migrasi `20261027091913_roster_edit_requests`; `roster-edit.service.ts`; `roster-template.service.ts` (plan `needsApproval`/`approvalCount`, pengajuan dilewati bila masih ada yang menunggu); `regenerateCrew` bisa memakai transaksi pemanggil; `time-notify` queue; web `components/roster-edit-list.tsx`, `roster-changes-page.tsx`, `mobile-pages.tsx`, `template-assign-dialog.tsx`.
- Test: API `roster-edit.test.ts` (5: langsung vs diajukan, pengajuan menunggu menahan, pengaju tidak bisa setuju + atasan & HR lain setuju → diterapkan, batal & tolak → roster tetap, akses); `roster-custom-template.test.ts` disesuaikan (8); policy approval +1; web `roster-edit.test.tsx` (2), `template-assign.test.tsx`. Browser lokal: hr.lokal ajukan Rotasi D-N untuk Dimas mulai 3 Nov → manager.lokal setuju di HP (tab Jadwal) → hr.biaya setuju di web → Diterapkan, roster Dimas mulai 3 Nov D N N OFF OFF.
- Catatan lingkungan: server API dev lokal crash EMFILE saat watch reload; dijalankan ulang dengan nilai LOCAL_* eksplisit (`.env` Mat sedang mode Supabase) + `ulimit -n 10240`. Dua pengajuan yatim dari run test yang gagal (sebelum cleanup diperbarui) dihapus dari DB lokal.
- Kontrak baru: `GET /roster-edits`, `POST /roster-edits/{id}/cancel`; `RosterTemplateAssignPlan` + `needsApproval`/`approvalCount`; subjek approval `ROSTER_EDIT`. Kabari Oatse & tim mobile (inbox approval).

## 2026-10-27 — TM-D24 tahap 2–3: kuas grid & import Excel untuk karyawan ber-crew wajib disetujui — Mat

- Kode: `roster.service` hook `configureCrewedCellSplitter` (dipasang `roster-edit.service`, hindari import melingkar) dipakai `setRosterCells` & `commitRosterImport`; pengajuan `CELLS` / `IMPORT` per karyawan (payload sel, ringkasan lama → baru per tanggal sel); `applyCellEdit` di handler approval (upsert/hapus sel, hari terkunci dilewati, shift diarsipkan → keputusan ditolak, notifikasi Fase C); `repository.membershipsBetween`. Kontrak: `RosterCellsResult` + `submitted`, `RosterImportCommit` + `submitted` (aditif). Web: toast Simpan / Import menyebut jumlah yang diajukan.
- Test: API `roster-edit.test.ts` +2 (kuas: langsung vs diajukan, menunggu → 422, disetujui → MANUAL; import → IMPORT); `roster.test.ts` disesuaikan (helper `tests/helpers/roster-edits.ts` `approvePendingRosterEdits` — atasan + HR kedua); browser lokal: kuas JTS sel Dimas 20 Nov → pengajuan CELLS D → JTS (dibiarkan menunggu sebagai contoh).

## 2026-10-27 — TM-D24 tahap 4: atur anggota crew — Mat

- `roster-edit.service.requestCrewMembers` (dipakai route `PUT /crews/{id}/members`; `setCrewMembers` internal tetap langsung): anggota baru tanpa crew → langsung; pindah dari crew lain / dikeluarkan → pengajuan `CREW` (`join` / `leave`, ringkasan 14 hari); disetujui → `moveToCrew` (tanpa menimpa sel manual) / `leaveCrew` (keanggotaan diakhiri sehari sebelum, hari pola crew dihapus). Kontrak `CrewMembersResult` (`CrewDto` + `submitted`). Web: toast dialog anggota crew menyebut jumlah yang diajukan.
- Test: API `roster-edit.test.ts` +1 (Mgr tanpa crew langsung N; Cici pindah & Ani keluar diajukan → disetujui → Cici N, Ani tanpa hari pola + keanggotaan berakhir); `roster-custom-template.test.ts` pindah crew kini lewat pengajuan (atasan = SA karena tanpa atasan, HR lain).
- TM-D24 lengkap (template, kuas, import, anggota crew).

## 2026-10-28 — TM-D24: isi template boleh mundur (periode terbuka) — Mat

- Mat: "setelah diubah masih tetap mengikuti roster acak yang dibuat sebelumnya" — template hanya berlaku mulai tanggal berlaku (Rina 28 Okt, Joko 27 Okt), hari sebelumnya roster kuas lama. Pilihan: boleh mundur dalam periode terbuka; hari ber-absen tidak diubah; Alpha baru ditampilkan di pratinjau.
- Kode: `regenerateCrew(..., past)` / `setCrewMembers(..., past)` membangkitkan hari lalu hanya untuk karyawan yang dipindah, kecuali `keepDayKeys` (terkunci + ber-absen); `planAssignment` cek periode tertutup per bulan (422), `newAlphaDays`; `moveToCrew` memakai tanggal berlaku apa adanya. Web: tanggal berlaku tanpa batas minimum, peringatan Alpha.
- Bug ditemukan saat test: `keepDayKeys` paralel di luar transaksi keputusan → pool koneksi habis ("Can't reach database server") → kini berurutan & lewat transaksi pemanggil. Helper `approvePendingRosterEdits` kini gagal bila keputusan tidak 200.
- Lingkungan: ENFILE (file handle macOS habis) — dua server API `--watch` masing-masing ~10 rb file (satu milik sesi ini sejak 23 Okt, dihentikan); server API lokal dijalankan ulang tanpa watch. Test lembur susulan TM-D19 lulus hari ini ("kemarin" = 27 Okt bukan tanggal merah) → memastikan kegagalan sebelumnya hanya karena tanggal merah uji.
- Test: API `roster-edit.test.ts` +1 (mundur: hari tanpa absen ikut pola, hari ber-absen tetap, `newAlphaDays`, periode tertutup 422); TM integrasi 148/148.

## 2026-11-11 — TM-D26 wajib absen datang & pulang, TM-D27 pengajuan lembur karyawan — Mat

- Permintaan Mat: user dapat menetapkan "absen harus datang dan pulang"; hanya absen datang → Alpha; absen pulang bebas s.d. jam 12 malam dan tidak otomatis lembur; lembur diajukan karyawan, rentangnya ditetapkan & disetujui HR; pulang di luar kantor wajib pengajuan + peringatan, 2 kali pertama per bulan tanpa persetujuan. Detail: TM-D26, TM-D27 (README).
- Kode API: `attendance-engine` `endOfLocalDay`/`relaxedCheckOutDeadline`; `attendance.service` (batas dikunci saat Clock In, `closeOverdueDays` → Alpha + notifikasi, Clock Out luar kantor dalam jatah langsung APPROVED + `recomputeDay`, `outsideCheckOutWarning`, `TodayView`/`PrecheckResult` + `requireCheckOut`, `checkOutDeadline`, `outsideCheckOut`, `freeOutsideCheckOutsPerMonth`); `overtime-order.service.syncOpenDay` ikut batas 24:00; `period.service`/`alpha.service`/`manualPunch` memakai `isCorrectableAlpha`; `overtime-claim.service.ts` baru; teks pengingat Clock Out.
- Insiden: `.env` berganti ke mode staging pukul 09:38 (bukan oleh sesi ini) dan migrasi `overtime_claims` sempat terterap ke **staging** (perintah guard dirangkai `;`). Atas izin Mat langsung dikembalikan dalam satu transaksi (tabel kosong, enum, catatan `_prisma_migrations` dihapus; dicek ulang read-only: migrasi terakhir staging `20261110080000_position_level_l0`). `.env` dikembalikan ke lokal atas permintaan Mat; migrasi diterapkan ke DB lokal.
- Test: API `require-checkout.test.ts` 8/8; `attendance.test.ts` & `overtime-order.test.ts` kini mematikan TM-D26 (perilaku lama tetap teruji, helper `patchAttendanceSettings`); TM integrasi 164 → semua lulus; `bun run test` shared 360/360, API 1302/1302; web 346/348 — 2 gagal timeout (employee-create, archive, dashboard bergantian) dan lulus saat dijalankan ulang terpisah (16/16). Typecheck, biome ci, boundaries ✔. Belum ada test UI web baru untuk pengajuan lembur.
- Mobile (Arthasia-Mobile `HRIS/Mat/IOS`): spec + klien generate ulang (`build_runner --force-jit`, AOT gagal di macOS ini), layar `/lembur-saya`, peringatan wajib pulang & pulang di luar kantor; `flutter test` 152/152, analyze bersih. **App baru butuh API dengan TM-D26** (field `requireCheckOut` dkk. wajib di model) — jangan dipasang ke HP yang mengarah ke staging sebelum rilis.

## 2026-11-13 — TM-D27 lanjutan: HR diberi tahu, antrean & ringkasan harian, test web — Mat

- Sisa TM-D27 (rencana disetujui Mat; pengajuan lembur ikut `total` antrean): pengajuan baru kini memberi tahu **pemutus** — HR PT karyawan, atau SA bila PT itu tanpa HR aktif — selain atasan (info); satu notifikasi per akun, pengaju tidak diberi tahu, tautan `/time/lembur?tab=claims`.
- `GET /time/queue` + field `overtimeClaims` (pengajuan PENDING yang boleh diputus akun itu, bukan milik sendiri; SA semua PT, HR PT-nya, lainnya 0), ikut `total` → angka tile Approval HP ikut naik walau keputusan hanya di web (diterima Mat). Kontrak aditif: app mobile lama tetap jalan. Ringkasan harian menyebut "N pengajuan lembur karyawan".
- Web: badge menu Lembur = usulan lembur + pengajuan karyawan (`queueKey` boleh array); `/time/lembur?tab=claims` membuka tab Pengajuan karyawan.
- Test: API `require-checkout.test.ts` 9/9 (+1: PT tanpa HR → SA; notifikasi HR/atasan/SA, antrean naik 1, ringkasan harian); web `overtime-claims.test.tsx` baru 3/3 (form & batal, `?tab=claims` + badge 3, tolak wajib catatan & setujui wajib jam). `bun run test` API 1350/1350, web 368/368; typecheck, biome ci (1 warning lama `roster-edit.service.ts`), boundaries ✔.

## 2026-11-13 — TM-D28 Roster (siklus kerja–libur) & Jadwal — Mat

- Permintaan Mat: "roster itu hanya template waktu bukan jadwal" — fitur roster sekarang = **Jadwal**; **Roster** = siklus kerja–libur: non-lokal 13 kerja / 1 libur lalu time off 2 minggu pulang ke daerah asal, lokal 6/1. Pilihan Mat: ganti nama tampilan saja; siklus sebelum time off diatur per roster; time off = libur roster bukan cuti; lokal/non-lokal otomatis dari Homebase; roster dirakit jadi pola jadwal; tanpa Homebase wajib dipilih HR. "full lokal" + "jangan menyentuh supabase": semua di DB lokal, tanpa staging.
- Fase 1 (`ae1ac16`; app `8961906`): teks tampilan "roster" → "jadwal" di web, pesan API, label shared, app (skrip hanya mengubah string berspasi & teks JSX; kata kunci menu tetap memuat "roster").
- Fase 2–4 API: shared `work-roster.ts` (`workRosterInputSchema`, `workRosterSteps`, `TIME_OFF_CODE`, bawaan, skema Homebase lokal / lokal-non-lokal / isi jadwal), kode shift `TO` dicadangkan, batas pola 400; migrasi `work_rosters` (`work_rosters`, `work_location_local_homebases`, `employee_residencies`, `roster_days.time_off`, `roster_templates.work_roster_id`) — **lokal saja**; `work-roster.{repository,service,contract,routes}.ts` (`/work-rosters*`); `roster.service` langkah `TO` → hari tanpa shift `time_off`, kode `TO` di grid/roster karyawan/layar hari ini; sel manual/import/tukar menghapus tanda time off; `directory.ts` `activeHomebases`/`homebasesOn` (interface publik employee & organization, tanpa mengubah modul Oatse).
- Temuan saat test: daftar lokal/non-lokal awalnya memakai izin lihat master jadwal (karyawan ikut bisa melihat Homebase rekan) → dibatasi SA + HR PT.
- Test: API `work-roster.test.ts` 5/5 (bawaan & validasi & akses, Homebase lokal, override HR, isi jadwal: lokal 6/1 OFF Minggu, non-lokal 3/1 × 2 + TO 4 hari, tanpa Homebase tidak dipasang, grid kode TO, siklus terkunci setelah dipakai); shared `work-roster.test.ts` 4/4; `bun run test` shared 376/376, API 1355/1355; typecheck, boundaries ✔. App: tampilan TO (strip 7 hari, Jadwal Saya, kartu hari ini, persetujuan perubahan jadwal), `flutter test` 152/152, analyze bersih.
- Lanjutan (Mat, 2026-11-13): judul "Roster" → **"Pola Kerja"** di tampilan; pola kerja khusus **karyawan office** (berbeda dari lapangan). Pilihan Mat: office ditentukan **dari lokasi kerja** (HR menandai lokasi kantor; zona HO/Site ORG-D5 tidak dipakai karena unit tanpa zona dianggap HO). Kode: `Residency` + `OFFICE` (label Office / Lapangan lokal / Lapangan non-lokal), tabel `office_work_locations` (migrasi `work_roster_office`, lokal saja), `PUT /work-rosters/local-homebases` + `office`, sumber kelompok `LOCATION`, isi jadwal + `officeRosterId`, bawaan **Office 5/2** (siklus mulai Senin → OFF Sabtu–Minggu); pesan API "Pola kerja". Test: API `work-roster.test.ts` 7/7 (+ lokasi kantor → office, isi jadwal office OFF Sabtu & Minggu), shared 377/377. App: teks time off "Time off (bukan cuti)", `flutter test` 152/152.
- Perbaikan test (bukan kode): `require-checkout.test.ts` gagal bila dijalankan ±15:20–16:00 WIB — shift uji 8 jam berakhir menjelang 24:00 sehingga batas normal (+`checkOutCloseMin` 30) melewati tengah malam dan `relaxedCheckOutDeadline` (benar) mengambil yang lebih longgar; shift uji kini `checkOutCloseMin: 0` → 9/9.

## 2026-11-16 — Karyawan berberanda di halaman absen (TM-D30, #102) (Oatse)
- Permintaan pengguna ±14:55 WIB (via supervisor-a4): karyawan tidak butuh Dashboard & Time Management → setelah login langsung ke absen. Konteks: 26 karyawan baru diundang untuk uji absen web staging (sebagian besar `completionRequired`).
- Rencana + sketsa disetujui (Q1 `?next` dihormati, Q2 `/time/*` hanya disembunyikan, Q3 `/ess` versi web dulu; "setuju sketsa" ±15:05 WIB).
- Kode (web saja, tanpa API/migrasi): `tmAccess.absenHome`; redirect di `DashboardPage`; grup nav `absen`; `personal-tasks.ts` (hook `usePersonalTasks` + `WEB_TASK_LINKS`/`ABSEN_TASK_LINKS`, dipakai dashboard pribadi & beranda absen); `CompleteDataBanner`, `PersonalTasksCard` (home-insights); menu Lembur/Layanan Mandiri; rute `/absen/lembur`; tautan profil absen.
- Test: `employee-absen-home.test.tsx` +12; `navigation.test.ts` (grup `absen`/`time` saling eksklusif); `greeting.test.tsx` beralih ke MANAGER tertaut (EMPLOYEE tertaut kini ke `/absen`).
- Verifikasi: typecheck ✔, biome ci ✔ (1 peringatan lama di `roster-edit.service.ts`), boundaries ✔, shared 390 ✔, api 1367 ✔, web 390 ✔, build ✔. Cek visual lokal (Supabase Auth sementara + DB lokal, akun uji `emp102@arthasia.test` → Ahmad Hulaemi): login → `/absen` dengan banner Lengkapi data; menu Lembur & Layanan Mandiri; `/absen/lembur` di bingkai HP; nav web hanya Absen + Akun Saya. Bukti `QA/2026-11-16-102-absen-beranda/`.

## 2026-11-16 — "Akses ditolak" setelah ganti akun (TM-D30 susulan, #103) (Oatse)
- Laporan pengguna ±16:00 WIB: kadang setelah masuk muncul "Akses ditolak" padahal yang dibuka halaman absen.
- Investigasi: teks hanya dari `ForbiddenMessage` (penjaga rute). Terbukti lewat reproduksi vitest: (H1) login dengan `?next=/time/absen-harian` → karyawan mendarat di halaman HR; (H2) sesi Supabase di `localStorage` dipakai bersama semua tab → tab HR/SA berganti user saat akun lain login di tab lain, dan tab yang sesinya berakhir menyimpan `?next` halaman HR untuk login berikutnya. Dibantah: race `useMe` (di-key per user). Laten: notifikasi `/absen/approval` ke atasan ber-role EMPLOYEE (staging 0 kasus) → Backlog. Cek staging read-only agregat saja.
- Perbaikan (disetujui; F2 "setuju F2" ±16:15 WIB): akun Karyawan yang ditolak → `/absen` + toast; role lain: Akses ditolak + "Masuk sebagai <email> (<role>)" + Ke Beranda / Masuk dengan akun lain. Panduan uji satu akun per browser di `docs/qa/README.md`; F3 (`?next` lintas akun) & notifikasi atasan → Backlog.

## 2026-11-16 — Sinkron skema dari branch Mat (#104) (Oatse)
- Konteks: Mat menerapkan 3 migrasinya langsung ke staging 16:09 WIB (lembur klaim TM-D27, pola kerja TM-D28), sehingga `db:check` Deploy staging gagal karena repo belum memuatnya. Pengguna memilih opsi A ±16:30 WIB (via supervisor): sinkron skema saja, tanpa kode fitur.
- Diambil identik byte-per-byte dari `origin/HRIS/Mat/Mac` `933ac07`: 3 folder migrasi + `apps/api/prisma/schema/attendance.prisma` (selisihnya hanya model/enum/kolom milik 3 migrasi itu; aditif; tanpa FK lintas modul; tidak perlu relasi balik di model lain).
- Verifikasi: `prisma validate` ✔, `db:generate` ✔, `db:migrate` lokal ✔ + rerun "Already in sync", `db:check` lokal ✔ dan di DB kosong (deploy semua migrasi) "No difference detected" ✔; typecheck, biome, boundaries ✔; shared 390, api 1367, web 395 ✔; build ✔. Staging (SELECT saja): checksum 3 migrasi = file, objek cocok (kolom 5 tabel baru, `time_off`, `work_roster_id`, Residency 3 nilai, OvertimeClaimStatus 4 nilai).

## 2026-11-18 — TM-D29 Absen Mandiri (STAGING) — Mat

- Permintaan Mat: karyawan **The Intern's** boleh absen manual sendiri lewat HP, foto dari galeri, lokasi & tanggal tetap tercatat, jam masuk/pulang diisi sendiri tanpa Alpha dan tanpa koreksi. Disepakati versi yang **tidak menyamar sebagai selfie/GPS langsung** (label Mandiri + Foto galeri). Pilihan Mat: persetujuan tetap; lokasi tetap lokasi crew dengan koordinat dari GPS HP; **batas tanggal dihapus** (termasuk tanggal mendatang); fitur ditandai staging dengan jejak lengkap agar mudah dihapus; migrasi boleh langsung ke Supabase.
- Kode: tabel terpisah `attendance.self_report_crews` (izin per crew; migrasi `20261118024040_tm_d29_self_report_crews`); punch memakai sumber `MANUAL` + label `SELF_REPORT`/`GALLERY_PHOTO` (tanpa nilai enum baru → mudah dicabut); `self-report.{repository,service,contract,routes}.ts`; refaktor netral `assertUploadedPhoto` dari `recordPunch`. Web: halaman Absen Mandiri (flag `tmSelfReport`), badge "Mandiri" + titik GPS di Data Absen Harian/rekap/absen. Semua titik sentuh bertanda `TM-D29`; daftar & SQL rollback di [tm-d29-absen-mandiri.md](tm-d29-absen-mandiri.md).
- Test: API `self-report.test.ts` 7/7 (izin per crew & akses, non-anggota 403, tanggal mendatang + label + 2 approval + audit, Alpha dibuka & luar radius tercatat, urutan jam & ganti selama menunggu, sudah diputuskan → lewat HR, izin dicabut → 403); web `self-report.test.tsx` 1/1.
- Lanjutan (Mat, 2026-11-18): absen mandiri juga di **/absen (PWA)**, khusus crew berizin (The Intern's): kartu "Absen mandiri" di beranda (tampil hanya bila `GET /attendance/self-report/me` → `enabled`), form `/absen/mandiri` (tanggal, Masuk/Pulang, jam, foto galeri dicap "ABSEN MANDIRI - FOTO GALERI" + waktu unggah sebenarnya + jam yang diisi, GPS browser + jarak ke lokasi crew, alasan opsional). Tanpa perubahan API/DB. Test web `self-report.test.tsx` 4/4 (kartu tampil/tersembunyi, form menolak non-anggota, kirim body benar); web 393/393.

## 2026-11-18 — Merge `HRIS/Mat/Mac` `da16915` ke develop (Oatse)
- Handoff dari HRIS-rilis (rencana rilis gel. 32 disetujui pengguna "lanjutkan kerjakan 1-3"); rencana merge disetujui supervisor atas nama pengguna.
- 8 konflik: `time-notify.service.ts` (EMPLOYEE → `/absen/approval` ORG-D9 + rantai Mat `/time/lembur?tab=claims`), `personal-dashboard.tsx` (tetap `usePersonalTasks`; `isTimeOff` & istilah jadwal Mat; label "perubahan jadwal" dipindah ke `personal-tasks.ts`), `overtime-api.ts` (bawahan ORG-D9 + pengajuan TM-D27), `absen-page.tsx` (kartu Absen Mandiri + Perlu tindakan), `overtime-pages.tsx` (tab awal `inboxDecider`; `?tab=claims` hanya `decider` sesuai aturan Mat), dokumen.
- Bentrok non-teks: kedua sisi memakai `/absen/lembur` (Mat: Ajukan Lembur; develop #102: halaman Lembur web dalam bingkai HP) → test `overtime-claims.test.tsx` gagal. Pengguna memilih **A**: `/absen/lembur` tetap Ajukan Lembur, halaman develop ke `/absen/lembur-spl` ("Lembur & SPL"; judul shell dicocokkan sebelum `/absen/lembur`).
- Nomor keputusan TM-D26 dipakai dua kali (Mat 11-11 wajib absen pulang; develop 11-16 beranda /absen) → yang develop menjadi **TM-D30** (README, PLAN §8, PROGRESS, codemap, komentar kode, test); commit lama `aba176d`/`b11677c`/`66fd069` tetap berlabel tm-d26.
- Temuan (tidak diubah, milik Mat): review keamanan otomatis — `work-roster.service.ts` assign/preview pola kerja tidak memeriksa `employeeIds` satu PT dengan `companyId` (beda dengan `setEmployeeResidency`) dan `workLocationId` milik PT; diteruskan ke supervisor.
- Verifikasi: lihat Hasil di handoff `.handoff/2026-11-18-1115-HRIS-rilis-ke-HRIS-merge-mat-mac-da16915.md` dan baris RELEASE #106.

## 2026-11-18 — Perbaikan keamanan isi jadwal pola kerja lintas PT (TM-D28) (Oatse)
- Temuan review keamanan otomatis saat merge `da16915`: `planWorkRoster` (`work-roster.service.ts`) tidak memeriksa PT `employeeIds` → HR PT A bisa memicu pratinjau/pemasangan untuk karyawan PT B; `unresolved` pratinjau mengembalikan nama + catatan kelompok karyawan PT lain. Pengguna (via supervisor): "Kita perbaiki saja langsung".
- Perbaikan: cek PT semua karyawan sebelum kelompok/nama diproses (BusinessRuleError 422 "Semua karyawan harus dari PT yang dipilih.", sama dengan `setEmployeeResidency`; ID tak dikenal ikut ditolak); `workLocationId` tak dikenal → 404 (lokasi kerja master global, tidak ada kepemilikan PT untuk dicek). Lapisan template (`planAssignment`) sudah melewatkan karyawan PT lain, tetapi `skipped[].fullName` masih membawa nama → kini PT dicek lebih dulu dan nama dikosongkan; ID tak dikenal kini beralasan "Bukan karyawan PT template ini" (sebelumnya "Tidak aktif").
- Test: `work-roster.test.ts` +1 (preview & assign: PT lain / ID acak → 422 tanpa nama di respons, lokasi acak → 404, tanpa jadwal tertulis), `roster-custom-template.test.ts` +1 (skipped tanpa nama); 17/17 lulus.


## 2026-11-18 — Rilis staging gel. 32 + data staging (supervisor/Oatse)
- **Rilis:** gel. 32 (PR #101/#102, Deploy #44239528939 ✔, migrasi staging 67) membawa merge `9340de5` (TM-D26–D29 Mat, TM-D30) + `739e646` (perbaikan keamanan TM-D28). Gel. 33 (PR #103/#104, Deploy #44243406376 ✔) hanya EMP-D7 (karyawan).
- **Saklar staging:** `tmSelfReport` (TM-D29) dan `tmWorkRoster` (TM-D28) **ON sejak gel. 32**. Yang tetap mati (pengguna: "Tetap mati"): `tmOvertime`, `tmRecap`, `tmGradeWages` OFF → karyawan bisa mengajukan lembur di `/absen/lembur` (TM-D27), tetapi tab Pengajuan HR di web Time › Lembur masih Maintenance; HR memutus lewat approval/app. Absen Mandiri: saklar web `tmSelfReport` + konstanta `SELF_REPORT_ENABLED` (shared, `true`, bukan env); migrasi `20261118024040_tm_d29_self_report_crews` diterapkan Mat sendiri.
- **Data staging (atas kata pengguna):** karyawan uji **Oatse Rizqy Hendarto** `TEST-2026-0008` (`oatse@arthasia.test`, Magang · TI · ACP · Kantor Head Office, masuk 09 Nov 2026, akun Karyawan; sandi tidak dicatat — tanya pengguna/supervisor; juga dibuat di DB lokal dev). Crew **The Intern's** (9 anggota) — Oatse efektif 16 Nov; **shift APP diubah 09:00–18:00** (sebelumnya 08:00–17:00). Hari absen yang tercatat sebelum perubahan tetap snapshot 08–17 (Seifal 16–18, Nizar 16–17, 6 akun uji 16–17 ALPHA); jadwal nyata Seifal 09–18 mulai 19 Nov. Absen Oatse 16–17 Nov & masuk 18 Nov dimasukkan dengan foto lalu APPROVED; pulang 18 Nov oleh pengguna sendiri.
- **Koordinasi:** Mat dikabari WhatsApp 11:50 WIB (merge, rute, TM-D30, perbaikan TM-D28, saklar) dan diminta merge develop ke branchnya. Sumber fakta: `.handoff/2026-11-18-1225-supervisor-ke-SEMUA-ringkasan-hari-ini.md`.

## 2026-11-19 — Data staging: crew Head Office (supervisor/Oatse)
- **Dikerjakan (data staging + lokal, atas kata pengguna):** sebelumnya 68 karyawan aktif, hanya 9 (crew The Intern's, shift APP 09–18) berjadwal; sisanya absen berlabel Tanpa roster (`NO_ROSTER`) + alasan wajib, tanpa jadwal bawaan. Pengguna: "buat satu crew jadwal baru khusus untuk orang orang HO (selain intern)"; opsi jendela lebar + toleransi 240 dipilih lewat dialog di tab supervisor. Dibuat shift **HO** "Head Office" PT ACP 08:00–17:00 — Clock In dibuka 240 mnt (04:00), Clock Out ditutup 420 mnt (24:00), toleransi telat **240** (maks skema; Telat baru lewat 12:00), istirahat 60 tidak dibayar; pola "Head Office (HO Sen–Jum)" HO×5 + OFF×2 siklus mulai 16 Nov; crew **Head Office** (lokasi Kantor Head Office) 13 karyawan mulai **19 Nov**, jadwal s.d. 19 Feb 2027. Staging: shift `c93ff337`, pola `6dd5ea64`, crew `09df7822`. Lokal: padanan di Kantor Pusat Jakarta.
- **Perilaku:** pulang cepat tetap global `checkOutEarlyMin` 30 → Clock Out HO sebelum 16:30 = Pulang cepat (`EARLY_LEAVE`); `shift.earlyLeaveToleranceMin` tidak dipakai untuk Clock Out (TM-D12). Absen 19 Nov sebelum crew dibuat tetap: satu karyawan Clock In `NO_ROSTER`; satu anggota The Intern's Clock In 06:50, sebelum jendela shift APP 07:00 → `OUTSIDE_ROSTER`.
- **Masih tanpa jadwal:** 45 karyawan Site PIT (ACP) + 1 Jakarta Selatan.
- **Backlog (belum diputus):** mode jam fleksibel / shift tanpa Telat; toleransi telat maks 240 (PROGRESS Backlog).
- **Verifikasi:** dari laporan sesi rilis (tidak diulang di sesi ini). Hanya docs, tanpa ubahan kode. Sumber: `.handoff/2026-11-19-0940-supervisor-ke-HRIS-rilis-crew-ho.md` (Hasil) · `HRIS-rilis/docs/RELEASE.md` `c0764cc`.

## 2026-11-24 — TM-D29 Absen Mandiri DICABUT (Mat)

- **Permintaan:** hapus fitur Absen Mandiri (STAGING) yang sebelumnya diberi flag, lalu rilis ke staging.
- **Kode:** dihapus `self-report.{contract,repository,routes,service}.ts`, test API & web, `self-report-api.ts`, `self-report-page.tsx`, `self-report-absen.tsx`, `packages/shared/src/self-report.ts`; baris `TM-D29` di routes, router, navigation, route-preload, feature-flags (`tmSelfReport`), absen-page, attendance-days-page, period-pages, mobile-pages; refaktor `assertUploadedPhoto` dikembalikan.
- **DB:** migrasi `20261124102833_tm_d29_remove_self_report_crews` (`DROP TABLE IF EXISTS attendance.self_report_crews`); diterapkan lokal, staging lewat deploy.
- **Dipertahankan:** label `SELF_REPORT`/`GALLERY_PHOTO` (data lama tetap tampil).
- Jejak: `tm-d29-absen-mandiri.md` (status DICABUT).

