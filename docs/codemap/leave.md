# Codemap — `leave`

> Detail modul `leave`, dipindah utuh dari `CODEMAP.md` §2/§3/§6 pada 2026-10-13. Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul) · peta modul: [CODEMAP §5](../CODEMAP.md#5-peta-modul). Fitur pemakai: [time-management](../features/time-management/README.md).

**2026-11-03 — Audit keamanan 3–4:** `leave.policy.canAdjustBalance` menolak HR_ADMIN self (SA dikecualikan); dipakai `adjustBalance` (403 sebelum menulis ledger) dan `importBalances` (issue per baris diri sendiri, diabaikan saat menghitung perubahan/menyimpan). Import dengan kesalahan NIP/duplikat tetap semua-atau-tidak; hanya issue diri sendiri yang mengizinkan baris lain disimpan. Regresi: unit `leave/__tests__/self-management.policy.test.ts` dan integration `tests/integration/security/hr-self-management.test.ts`.

## Tabel & rincian

### `leave`

**2026-10-21 (TM-D9, Mat):** `leave-engine.ts` `chargeYearOf` + `allocateCharges(dates, chargeYear)` (tahun mulai, tanpa carry) + `realBalance` (tanpa tahanan menunggu); `leave.service.ts` tolak tahun hangus, `resubmitOfId` (rantai `rootRejectedOn`, `repository.activeResubmissions`), DTO `rejectionNote/resubmittedFrom/resubmitUntil/canResubmit`, `settleHolds` menghanguskan tahanan yang dilepas setelah hangus, `settleDebts` hutang nyata (`employeesWithLedger(year, {excludeHolds})`), `expireCarry` guard `requestId: null`, `myLeave.carryUntil` null + `expiresOn`, urutan `runLeaveDaily`; `leave-exit.service.ts` (tabel `leave_exit_settlements`: `syncExitSettlements`, `listExitSettlements`, `recalculate`, `paid`) memakai `attendance/index.ts` `exitWageBasis` & `canSeeLaborCost` serta `employeeDirectory.exitedEmployees`. Shared: `leaveBalanceLastDay`, `isLeaveYearExpired`, `leaveResubmitDeadline`, `leaveCompensation`, `LEAVE_EXIT_STATUS_LABELS`.

**2026-10-21 (rapi lapisan & kontrak, Mat):** query `leave_exit_settlements` & fakta dashboard pindah ke `leave.repository.ts` (`activeExitSettlements`, `createExitSettlement`, `cancelOpenExitSettlements`, `listExitSettlementRows`, `findExitSettlement`, `updateExitSettlement`, `ledgerRowsOf`, `countOnLeave`, `countPending`); `leave-exit.service.ts` & `leave-analytics.ts` tanpa `getPrisma()`. Rute `/leave-exit-settlements*` tetap di `leave.routes.ts` (skema `LeaveExitSettlement` di `leave.contract.ts`, `formula` enum); recalculate/paid melempar 404 bila baris tak terlihat (bukan `data` kosong), jadi responsnya selalu `LeaveExitSettlement`.

**[wip] 2026-10-13:** `leave.{policy,repository,routes,service}.ts` + `leave-engine.ts` (prorata, sisa tahun lalu hangus 31 Maret, hutang cuti — D-072); tabel nyata: `leave_types`, `leave_years` (Master Cuti per tahun), `leave_ledger` (buku besar saldo), `leave_requests`. Tabel di bawah = rancangan awal (sudah digantikan).

| Tabel | Isi penting |
|---|---|
| `leave_types` | `kind` (`ANNUAL`/`PERMIT`), `name`, `quota_days?`, `requires_document`, `is_paid`, aturan akrual/carry-over |
| `leave_balances` | `employee_id`, `year`, `entitled`, `used`, `held`, `adjusted` |
| `leave_balance_adjustments` | Penyesuaian manual + alasan |
| `leave_requests` | `employee_id`, `leave_type_id`, `start_date`, `end_date`, `working_days`, `document_path?`, `status`, referensi approval |

**2026-11-30 — TM-D38–D44 (skema saja, migrasi `20261130090100_tm_d38_leave_quick_reports`):** tabel `leave_reports` (lapor cepat "Saya tidak masuk": `employee_id`, `company_id`, `start_date`/`end_date`, `work_dates`, `days` (CHECK 1–7 & akhir ≥ mulai), `leave_type_id?` (draf jenis; kosong = cuti tahunan saat otomatis, FK restrict), `status` enum `LeaveReportStatus` AWAITING_REASON/COMPLETED/AUTO_DECIDED/CANCELLED, `reported_at`, `created_by_employee_id`, `reminder_sent_at?`, `completed_at?`, `auto_decided_at?`, `cancelled_at?`, `leave_request_id?` (unik, FK restrict ke pengajuan yang dibuat), `idempotency_key?` unik; index `(employee_id, reported_at)` untuk kuota bulanan, `(status, reported_at)` untuk cron hari ke-5/7, `(company_id, status)`); `leave_requests` + `reject_consequence?` (enum `LeaveRejectConsequence` ANNUAL/UNPAID, TM-D43), `reject_consequence_note?`, `reject_consequence_changed_by_account_id?`, `reject_consequence_changed_at?`; tabel `leave_request_nudges` (lonceng TM-D44: `request_id` cascade, `account_id`, `created_at`; index `(request_id, created_at)`). `LeaveRequestStatus` tidak berubah (kontrak mobile). Kuota bulanan: bukan kolom — pengaturan attendance + hitung dari `leave_reports`. Label hari "Potong cuti"/"Tanpa upah"/"Menunggu alasan" memakai `attendance_days.labels` (varchar, tanpa enum). Logika menyusul (A1).

**2026-10-27 (TM-D21):** `leave.service.ts` tidak lagi punya `todayJakarta`; batas hari memakai `settingsToday()` dari `attendance/index.ts` (zona pengaturan TM).

**2026-11-02 (MOB-D22, `HRIS/mobile-app`):** `createLeaveRequest(ctx, input, key?)` → `replayLeaveRequest` (`repository.findRequestByIdempotencyKey`) + `submitLeaveRequest`; kolom `leave_requests.idempotency_key` (unik); helper `route` di `leave.routes.ts` menerima `headers`. Skema bernama `LeaveRequestType` (`leaveRequestTypeSchema`, `category` enum) untuk `LeaveRequest.type`; `LeaveRequestDto.type.category` bertipe `LeaveTypeDto["category"]`.

**Kontrak OpenAPI (MOB-D7 #1, 2026-10-21):** `leave.contract.ts` (LeaveType, LeaveYear, LeaveMe, LeavePreview, LeaveRequest, LeaveBalance, LeaveLedger, LeaveExitSettlement, LeaveJobResult, …), `LeaveDailyResult` diekspor dari `leave.service.ts`; notifikasi cuti membawa target `LEAVE_REQUEST`.
