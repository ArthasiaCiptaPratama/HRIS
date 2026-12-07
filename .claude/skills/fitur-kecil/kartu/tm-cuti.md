# Kartu: Cuti, izin & sakit

- **Area:** Cuti, izin & sakit (modul `leave`)
- **Fitur:** Time Management — [docs/features/time-management/README.md](../../../../docs/features/time-management/README.md)
- **Modul:** `apps/api/src/modules/leave/` · `apps/web/src/features/time-management/`
- **diverifikasi:** 5f49bcd 2026-12-07 (belum di-commit: TM-D90..D97)
- **Jalur yang dipantau:** `apps/api/src/modules/leave/` `apps/api/src/modules/attendance/leave-bridge.ts` `packages/shared/src/time-management.ts` `packages/shared/tests/leave-rules.test.ts` `apps/web/src/features/time-management/leave-api.ts` `apps/web/src/features/time-management/leave-report-api.ts` `apps/web/src/features/time-management/pages/leave-page.tsx` `apps/web/src/features/time-management/pages/leave-admin-pages.tsx` `apps/web/src/features/time-management/components/leave-status.tsx` `apps/web/src/features/time-management/components/location-photo.tsx` `apps/web/tests/leave-location-photo.test.tsx` `apps/web/src/features/time-management/access.ts` `apps/api/tests/integration/time-management/leave.test.ts` `apps/api/tests/integration/time-management/quick-report.test.ts` `apps/api/tests/integration/time-management/leave-balance-block.test.ts` `apps/api/scripts/seed-qa-tahap-g.ts` `apps/api/scripts/seed-qa-acceptance.ts` `apps/api/scripts/seed-time-management-local.ts` `apps/api/tests/integration/time-management/leave-location-photo.test.ts` `apps/api/tests/helpers/leave-doc.ts` `apps/api/prisma/schema/leave.prisma` `apps/web/src/features/time-management/components/leave-type-picker.tsx` `apps/web/src/features/time-management/components/leave-drafts.tsx` `apps/web/tests/leave-type-picker.test.tsx` `apps/web/tests/leave-drafts.test.tsx` `apps/api/tests/integration/time-management/leave-draft.test.ts` `apps/api/tests/integration/time-management/leave-grant-late.test.ts` `apps/api/tests/integration/time-management/leave-collective-request.test.ts`

## Ringkasan
Jenis cuti/izin/sakit (`leave_types`), Master Cuti per tahun (`leave_years`), buku besar saldo (`leave_ledger`: GRANT/HOLD/USE/dst), pengajuan (`leave_requests`) dengan approval **berjenjang** (`mode: "TIERED"` + `resolveApprovalChain`, TM-D47/D48; mesin di modul approval via `modules/approval/index.ts`, lihat `tm-approval.md`) dan **lapor cepat "Saya tidak masuk"** (`leave_reports`, Tahap G). Hari terhitung = hari kerja roster (OFF/tanggal merah tidak memotong; cuti bersama pada hari kerja = 1 hari). Cron `leave-daily` (`app.ts`) menjalankan `runLeaveDaily`: cuti bersama, jatah (setiap hari, TM-D89), hangus 31 Des, pelunasan hutang akhir Jan, hak keluar, `runQuickReportDaily` (pengingat hari ke-5, keputusan otomatis hari ke-7). Pengguna: karyawan (ajukan/saldo), atasan & HR (putuskan), HR (saldo/import), SA (master/job manual).

## Keputusan aktif
- `D-072` — jatah 1 Jan prorata, setiap perubahan saldo tercatat di buku besar; "hutang cuti boleh" **diubah TM-D50**: tidak ada hutang baru (lihat bawah)
- `TM-D50` — cuti tahunan ditolak 422 `ANNUAL_BALANCE_INSUFFICIENT` bila potongan > saldo tersedia (`annualShortfall`, `insufficientBalance`; `shortfallDays` di pratinjau); lapor cepat/keputusan otomatis/konsekuensi tolak tetap boleh, kelebihan hari = tanpa upah (`TM-D64`: label `LEAVE_UNPAID`, `consequenceSplit`, `relabelConsequence`, `unpaidApprovedDates`)
- `TM-D38–D45, D55, D61–D63` — lapor cepat: maks 7 hari/laporan, kuota bulanan (batal tetap dihitung), dilengkapi → `LeaveRequest` biasa, pengingat hari ke-5, keputusan otomatis hari ke-7 (jenis draf atau cuti tahunan), lonceng `nudge` (maks 2/hari, jarak ≥1 jam), konsekuensi penolakan ANNUAL/UNPAID (`rejectConsequence*`)
- `TM-D47/D48/D63` — pengajuan memakai approval berjenjang; approver rantai melihat pengajuan rantainya (`listLeaveRequests`)
- `TM-D4` — izin (`PERMIT`) boleh melebihi `maxDaysPerRequest`; sisanya ditahan dari saldo tahunan (`annualChargedDates`)
- `TM-D5` — `description` (maks 300) & `documentLabel` (maks 120) per jenis, diatur SA; form pengajuan menampilkannya
- `TM-D9` — sisa hangus 31 Des tanpa uang; beban = saldo tahun mulai (`chargeYearOf`); pengajuan ditolak boleh diajukan ulang <= 6 bln (`resubmitOfId`); hak keluar (`leave-exit.service.ts`)
- `TM-D21/D22` — batas hari memakai `settingsToday()` (attendance/index.ts), bawaan WITA
- `ORG-D9` — atasan langsung (role apa pun) boleh melihat/memutuskan cuti bawahan
- Lampiran: `documentRequiredAfterDays` (0 = selalu wajib, null = tidak pernah); `assertAttachment` memeriksa kepemilikan path + ukuran di bucket `leave-attachments`
- `TM-D65` — semua jenis bawaan wajib lampiran (`documentRequiredAfterDays: 0` di `DEFAULT_TYPES`; lokal diselaraskan `db:seed:time` → `seedLeaveTypes`); staging/produksi diatur SA di Master Cuti
- `TM-D66/D67` — `requiresLocationPhoto` per jenis (input opsional; tidak dikirim = nilai tersimpan dipertahankan); `IZIN_KELUAR_KOTA` (PERMIT, `maxDaysPerRequest: 0` → seluruh hari memotong cuti tahunan, pesan khusus `leaveShortfallMessage` `typeName`), dibuat otomatis & aktif oleh `ensureDefaultTypes` (createMany skipDuplicates)
- `TM-D68–D73 + TM-OD4 b` — foto lokasi: satu per pengajuan/laporan, hanya saat `settingsToday()` di [start, end]; saklar `leaveLocationPhotoRequired` (pengaturan TM, bawaan mati); snapshot `locationPhotoRequired` saat ajukan/lengkapi; di dalam masa tanpa foto → 422 `LOCATION_PHOTO_REQUIRED`; setelah masa → boleh + HR PT diberi tahu sekali; lapor cepat: foto laporan dibawa (`carryReportPhoto`), "di dalam masa" = rentang laporan; status `LeaveLocationPhotoState` (MISSING hanya bila `required`); lihat foto = audit `leave.location_photo.view` (id saja); purge ikut `selfieRetentionMonths`
- ~~`TM-D74`~~ diganti `TM-D92` — keputusan otomatis hari ke-7 kembali ke TM-D42 (jenis draf bila tidak wajib lampiran, selain itu Cuti tahunan; `autoTypeOf` tidak diubah)
- `TM-D75/D76` — SEMUA 10 jenis bawaan wajib foto (`requiresLocationPhoto: true` di `DEFAULT_TYPES`, kini diekspor; `seedLeaveTypes` upsert dari situ); aturan waktu foto tak berubah; staging/produksi: SA menyalakan di Master Cuti (`ensureDefaultTypes` skipDuplicates, tanpa migrasi data); saklar server tetap bawaan mati
- `TM-D77` — pemilih jenis dua langkah (kelompok = `category`); web kirim `Idempotency-Key` (UUID per dialog, sama saat retry, baru setelah sukses/isi berubah) di POST `/leave-requests` & `/leave-reports`
- `TM-D78/D85/D86` — uji UI `/absen/cuti` sekali jalan di luar repo (tanpa Playwright/`e2e/` di repo; lulus 2026-12-04, lapor cepat bentrok 409 tampilan galat belum diverifikasi); tombol kartu "Pengajuan saya" `min-h-12 md:min-h-8`
- `TM-D79/D81–D84` — draf pengajuan (jenis, tanggal, alasan, lampiran; TANPA foto): maks 10 (422 `LEAVE_DRAFT_LIMIT`), `expiresAt = min(+30 hari, mulai+7 hari)`, kedaluwarsa = 404, purge di `runLeaveDaily` (`drafts: { purged }`); akses pemilik + SA (SA lihat/ubah/hapus diaudit `leave.draft.*`, TIDAK boleh kirim 403); lain 404; `TM-D83` tanpa templat, hanya "Ajukan mirip ini"; `TM-D80` hari ke-7 tetap `locationPhotoRequired=false`
- `TM-D87–D89` — grant dipanggil `runLeaveDaily` setiap hari; lewati karyawan yang sudah punya GRANT atau ADJUST import (`importNotePrefix`); `grantedAt` diisi sekali; `prorataDays` tetap; RILIS DITAHAN sampai aturan saldo 2026 dijawab
- `TM-D90/D91` — app mobile ditunda, saklar foto tetap mati; risiko GRANT dobel (cron + manual) dicatat, nanti unique index
- `TM-D93–D97` — Cuti bersama lewat pengajuan: jenis `CUTI_BERSAMA` (`LEAVE_COLLECTIVE_TYPE_CODE`, ANNUAL, tanpa lampiran/foto); `assertCollectiveDates` → 422 `LEAVE_NOT_COLLECTIVE_DAY` atau alasan bawaan "Cuti bersama: {nama hari}"; `reason` opsional di `leaveRequestInputSchema` (jenis lain tanpa alasan 400 `reason`, draf → `LEAVE_DRAFT_INCOMPLETE`); approval biasa; saldo boleh minus (pengecualian TM-D50); lapor cepat tanpa jenis di hari cuti bersama → draf Cuti bersama; cron `chargeCollectiveLeave` memberi label absensi `LEAVE_NO_REQUEST`. Web: banner dari `GET /holidays`
- OD terbuka: TM-OD2, TM-OD3
- Skema foto lokasi (TM-D66/D68/D73): `LeaveType.requiresLocationPhoto`; `LeaveRequest.locationPhotoRequired` (snapshot saat ajukan/lengkapi) + `locationReminderFirstSentAt`/`locationReminderLastSentAt`/`locationMissingNotifiedAt` (idempotensi cron); model `LeaveLocationPhoto` (`leave.leave_location_photos`: `leaveRequestId?`/`leaveReportId?` unik, FK RESTRICT, CHECK minimal satu; lat/long/`accuracyM`/`altitudeM?`, `isMock`, `capturedAt` server, `workDate`, `photoPurgedAt`)

## Peta file

### API — `apps/api/src/modules/leave/`
| Lapisan | File | Simbol penting |
|---|---|---|
| Routes | `leave.routes.ts` | `route`, `ROUTES`, `registerLeaveRoutes` |
| Policy | `leave.policy.ts` | `canViewLeaveMaster`, `canManageLeaveMaster`, `canViewLeaveYears`, `canViewEmployeeLeave`, `canReportAbsence`, `canViewLeaveReport`, `canSetRejectConsequence`, `canManageBalances`, `canRequestLeave`, `canRunLeaveJobs`, `canAdjustBalance`, `canSubmitLeaveLocationPhoto`, `canViewLeaveLocationPhoto`, `canViewLeaveReportLocationPhoto`, `canManageOwnLeaveDraft`, `canSubmitLeaveDraft` |
| Service | `leave.service.ts` | `listTypes`, `saveType`, `saveYear`, `previewLeave`, `createAttachmentUpload`, `assertAttachment`, `insertLeaveRequest` (TIERED), `createLeaveRequest`, `applyConsequence`, `consequenceSplit`, `relabelConsequence`, `unpaidApprovedDates`, `CONSEQUENCE_LABEL`, `cancelLeaveRequest`, `annualChargedDates`, `myLeave`, `listLeaveRequests`, `balanceTable`, `employeeLedger`, `adjustBalance`, `importBalances`, `grantAnnual`, `settleDebts`, `expireCarry`, `chargeCollectiveLeave`, `runLeaveDaily`, `runLeaveJob`, `registerLeaveIntegrations`, `DEFAULT_TYPES` |
| Lapor cepat | `leave-report.service.ts` | `createLeaveReport`, `myLeaveReports`, `listLeaveReports`, `getLeaveReport`, `cancelLeaveReport`, `completeLeaveReport`, `nudgeLeaveRequest`, `setRejectConsequence`, `runQuickReportDaily`, `registerQuickReportIntegrations`, `inChainOf`, `reportTakesPhoto` |
| Foto lokasi (dasar) | `leave-location.ts` (tanpa import leave.service, cegah siklus) | `LEAVE_LOCATION_BUCKET`, `configureLeaveLocation`, `createLocationUpload`, `locationSwitchOn`, `preparePhoto`, `writePhoto`, `removeReplaced`, `phaseOf`, `photoRequiredError`, `locationState`, `notifyLocationMissing`, `remindLocation`, `purgeLeaveLocationPhotos` |
| Foto lokasi (endpoint/cron) | `leave-location.service.ts` | `createLocationPhotoUpload`, `setRequestLocationPhoto`, `setReportLocationPhoto`, `viewRequestLocationPhoto`, `viewReportLocationPhoto`, `runLeaveLocationDaily` (dipanggil cron `approval-digest` 08.00 WITA di `app.ts`) |
| Draf (TM-D79) | `leave-draft.service.ts` | `configureLeaveDraft` (dari `registerLeaveRoutes`), `draftExpiresAt`, `listLeaveDrafts`, `createLeaveDraft`, `updateLeaveDraft` (ganti seluruh isi), `deleteLeaveDraft`, `submitLeaveDraft` (memanggil `createLeaveRequest` lalu hapus draf, tidak satu transaksi), `purgeExpiredLeaveDrafts` |
| Notifikasi | `leave-notify.service.ts` | `notifyCompanyHr`, `notifyPeople`, `notifyPendingApprovers` |
| Cron | `leave-daily.service.ts` | `runLeaveDaily` (memanggil `runQuickReportDaily`), `runLeaveJob` |
| Engine | `leave-engine.ts` | `prorataDays`, `countLeaveDates`, `chargeYearOf`, `allocateCharges`, `realBalance`, `summarize`, `datesBetween` |
| Hak keluar | `leave-exit.service.ts` | `computeExit`, `syncExitSettlements`, `listExitSettlements`, `recalculateExitSettlement`, `markExitSettlementPaid` |
| Repository | `leave.repository.ts` | `ledgerOf`, `addEntries`, `findRequest`, `createRequest`, `overlapping`, `activeResubmissions`, `lockEmployeeYear`, `activeExitSettlements`, `findLocationPhotoOf`, `createLocationPhoto`, `updateLocationPhoto`, `carryReportPhoto`, `locationDueRequests`, `claimLocationNotice`, `expiredLocationPhotos`, `markLocationPhotosPurged`, `lockEmployeeDrafts`, CRUD draf, `expiredDrafts`, `deleteDrafts`, `attachmentPathsInUse` |
| Contract | `leave.contract.ts` | `leaveTypeSchema`, `leaveYearSchema`, `leaveRequestSchema`, `leaveReportSchema`, `leaveMyReportsSchema`, `leaveNudgeResultSchema`, `leaveExitSettlementSchema`, `leaveLocationStatusSchema`, `leaveLocationPhotoStateSchema`, `leaveLocationPhotoUploadResultSchema`, `leaveLocationPhotoSchema` |
| Fakta dashboard | `leave-analytics.ts` | `leaveFacts` (dipakai modul analytics, lihat `dashboard.md`) |
| Index | `index.ts` | `registerLeaveRoutes`, `runLeaveDaily`, `leaveFacts`, `runLeaveLocationDaily`, `purgeLeaveLocationPhotos` |
| Jembatan | `apps/api/src/modules/attendance/leave-bridge.ts` | `rosterMarks`, `datesWithPunches`, `markLeaveDays` (leave tidak query tabel attendance langsung) |

### Shared — `packages/shared/src/time-management.ts`
`leaveCategorySchema`, `LEAVE_REQUEST_STATUS_LABELS`, `LEAVE_LEDGER_KINDS`, `leaveBalanceLastDay`, `isLeaveYearExpired`, `leaveResubmitDeadline`, `leaveTypeInputSchema`, `leaveYearInputSchema`, `leaveRequestInputSchema`, `leavePreviewInputSchema`, `leaveAdjustInputSchema`, `leaveBalanceImportSchema`, `LEAVE_UNPAID` (label "Tanpa upah"), `LEAVE_BALANCE_INSUFFICIENT`, `annualShortfall`, `LEAVE_REPORT_STATUSES`, `leaveShortfallMessage` (`typeName`, cabang jatah 0), `timeSettingsSchema.leaveLocationPhotoRequired`, `LEAVE_LOCATION_PHOTO_MAX_BYTES`/`_TYPES`, `leaveLocationPhotoUploadSchema`, `leaveLocationPhotoInputSchema`, `LEAVE_LOCATION_STATUSES`/`_LABELS`, `LEAVE_LOCATION_PHOTO_REQUIRED`, `leaveDraftInputSchema` (strict, nullish), `LEAVE_DRAFT_MAX`/`_TTL_DAYS`/`_AFTER_START_DAYS`/`_LIMIT`/`_INCOMPLETE`. Salinan OpenAPI saklar: `apps/api/src/modules/attendance/calendar.routes.ts` (`settingsSchema`).

### Web — `apps/web/src/features/time-management/`
| Jenis | File | Simbol penting |
|---|---|---|
| Halaman | `pages/leave-page.tsx` | `LeavePage` (/time/cuti), `RequestCard`, `RequestDetailSheet`, `RequestDialog` (pemilih tanggal bersama `DateRangePicker`; Alert merah + Kirim nonaktif bila `shortfallDays` > 0), `ReportCard`, `ReportDialog` (lapor cepat), `CompleteDialog` (lengkapi), `NudgeButton` |
| Komponen | `components/leave-status.tsx` | `LEAVE_STATUS_VARIANT`, `LeaveStatusBadge`, `LEAVE_EXIT_STATUS_VARIANT`, `LeaveExitStatusBadge`, `LEAVE_REPORT_STATUS_VARIANT`, `LEAVE_CONSEQUENCE_VARIANT`, `LeaveConsequenceBadge` (satu peta status) |
| Hook/API | `leave-report-api.ts` | `leaveReportSchema`, `reportKeys`, `useMyLeaveReports`, `useLeaveReports`, `useLeaveReportActions`, `useNudgeLeave`, `useSetRejectConsequence` |
| Halaman | `pages/leave-admin-pages.tsx` | `LeaveApprovalsPage` (/time/persetujuan-cuti), `LeaveBalancesPage` (/time/saldo-cuti, termasuk hak keluar), `LeaveMasterPage` (/time/master-cuti); detail pengajuan = Sheet `DecisionSheet`, catatan keputusan = Dialog `DecisionNoteDialog` |
| Hook/API | `leave-api.ts` | `leaveKeys`, `useLeaveTypes`, `useLeaveYears`, `useMyLeave`, `useLeavePreview`, `useLeaveActions`, `useLeaveRequests`, `useLeaveBalances`, `useEmployeeLedger`, `useBalanceActions`, `useExitSettlements`, `exitSettlementSchema` |
| Komponen | `components/location-photo.tsx` | `LocationPhotoCapture` (kamera belakang bawaan + GPS, tanpa galeri; unggah saat Kirim), `LocationPhotoField`/`useLocationRule` (wajib bila saklar server menyala & masa cuti berlangsung), `SendLocationPhotoDialog` ("Kirim bukti lokasi"), `LocationPhotoView` (on-demand, OSM, waktu server), `LocationPhotoStatusBadge`, `locationErrorMessage` (422 `LOCATION_PHOTO_REQUIRED`). Hook di `leave-api.ts`: `uploadLocationPhoto`, `useLocationPhoto`, `useSetLocationPhoto`. Saklar server: kotak centang di `TimeSettingsPage`; saklar jenis: `TypeDialog` Master Cuti |
| Komponen | `components/leave-type-picker.tsx` | `LeaveTypePicker` (layout `steps` HP / `split` desktop 768px), `CompactTypePicker` (ReportDialog, CompleteDialog), `groupLeaveTypes`, `recentLeaveTypes`, `TypeChips`, `TypePrerequisites` |
| Komponen | `components/leave-collective.tsx` | `CollectiveBanner`, `CollectiveDialog` (jenis terkunci, tanpa alasan/lampiran/foto), `useCollectiveHolidays` (`useHolidays` 2 tahun), `collectiveBlocks`/`openBlocks`/`collectiveReason`/`allCollective`, `pickableTypes` (sembunyikan jenis Cuti bersama dari pemilih bila tak ada cuti bersama mendatang) |
| Komponen | `components/leave-drafts.tsx` | `useDraftSync` (antrean tunggal, debounce 2 dtk, PUT seluruh isi), `DraftStatus`, `CloseConfirmPanel`, `LeaveDraftSection` ("Draf saya · N/10"), `draftErrorMessage`. Hook di `leave-api.ts`: `useLeaveDrafts`, `useLeaveDraftActions`, `newIdempotencyKey`, `useIdempotencyKey`; `lib/api-client.ts` opsi `headers`. `RequestCard` punya "Ajukan mirip ini" (TM-D83) |
| Akses UI | `access.ts` | `tmAccess.requestLeave`, `decideLeave`, `manageLeaveBalances`, `manageLeaveMaster`, `viewLeaveMaster` |
| Saklar | `apps/web/src/app/feature-flags.ts` | `tmLeave`, `tmLeaveApprovals`, `tmLeaveBalances`, `tmLeaveMaster` (jalur rilis: jangan diubah) |
| HP | `pages/mobile-pages.tsx` | halaman cuti `/absen/cuti` (pakai hook yang sama) |

### Test
| Jenis | File |
|---|---|
| API integration | `apps/api/tests/integration/time-management/leave.test.ts` (juga `security/hr-self-management.test.ts`, `leave-collective-request.test.ts`) |
| API unit | `apps/api/src/modules/leave/__tests__/leave-engine.test.ts`, `self-management.policy.test.ts` |
| Shared | `packages/shared/tests/leave-rules.test.ts` |
| API integration | `quick-report.test.ts`, `tiered-quick-report-schema.test.ts`, `leave-location-photo-schema.test.ts`, `leave-balance-block.test.ts`, `tiered-approval.test.ts` (semua di `apps/api/tests/integration/time-management/`) |
| API unit | `src/modules/leave/__tests__/quick-report.policy.test.ts`, `location-photo.policy.test.ts` |
| API integration | `leave-location-photo.test.ts` (TM-D65–D73, TM-OD4 b, cron, purge, audit lihat); helper `tests/helpers/leave-doc.ts` (`leaveDocUploader`, `locationPhotoUploader`) |
| API draf/foto | `leave-draft.test.ts` (8), `leave-draft-schema.test.ts` (3), `__tests__/leave-draft.policy.test.ts`; `leave-location-photo.test.ts` describe TM-D75; helper `tests/helpers/leave-doc.ts` `requireLocationPhoto`, `withoutPhotoDemand` (dipakai `leave.test.ts` & `quick-report.test.ts`) |
| Web | `apps/web/tests/leave.test.tsx`, `apps/web/tests/leave-report.test.tsx` |
| Web | `leave-type-picker.test.tsx` (9), `leave-drafts.test.tsx` (19), `leave-location-photo.test.tsx` (12), `api-client.test.ts` |
| Seed QA lokal | `apps/api/scripts/seed-qa-tahap-g.ts` (`db:seed:qa-tahap-g`), `seed-qa-acceptance.ts` (memanggil `createLeaveRequest`; `seed-qa-tahap-g` juga `createLeaveReport`; ikut diperiksa bila signature berubah). Keduanya mengunggah PDF kecil buatan seed (`SEED_PDF`) ke Storage LOKAL (TM-D65) dan menghapus `leaveLocationPhoto` sebelum laporan/pengajuan saat reset. `seed-time-management-local.ts` → `seedLeaveTypes` |

## Endpoint → policy → siapa
Semua di `leave.routes.ts`; policy dipanggil dari service (403 `ForbiddenError`, atau 404 bila target tak terlihat).
| Method & path | Fungsi policy | Siapa boleh |
|---|---|---|
| `GET /leave-types` | `canViewLeaveMaster` | semua akun |
| `POST /leave-types`, `PUT /leave-types/{id}` | `canManageLeaveMaster` | SA |
| `GET /leave-years` | `canViewLeaveYears` | SA, HR, MANAGER |
| `PUT /leave-years` | `canManageLeaveMaster` | SA |
| `GET /leave/me`, `POST /leave/preview`, `POST /leave/attachment-upload` | `canRequestLeave` (employeeId sendiri) | akun terhubung karyawan |
| `POST /leave/location-photo-upload` (`createLeaveLocationPhotoUpload`) | `canSubmitLeaveLocationPhoto` | akun terhubung karyawan; jpeg/webp ≤ 1 MB |
| `PUT /leave-requests/{id}/location-photo` (`setLeaveRequestLocationPhoto`) | `canSubmitLeaveLocationPhoto` + pemilik (lain 404) | diri sendiri; PENDING/APPROVED, jenis wajib foto, hari ini dalam masa cuti (lain 422) |
| `GET /leave-requests/{id}/location-photo` (`getLeaveRequestLocationPhoto`) | `canViewLeaveLocationPhoto` (+ approver rantai) | pemilik, atasan/approver rantai, HR PT, SA; tak terlihat 404; diaudit tiap panggilan |
| `PUT /leave-reports/{id}/location-photo` (`setLeaveReportLocationPhoto`) | `canSubmitLeaveLocationPhoto` + pemilik | diri sendiri; laporan Menunggu alasan, dalam rentang laporan |
| `GET /leave-reports/{id}/location-photo` (`getLeaveReportLocationPhoto`) | `canViewLeaveReportLocationPhoto` (+ `inChainOf`) | pemilik, atasan rantai, HR PT, SA; diaudit |
| `POST /leave-requests` (+ `Idempotency-Key`) | `canRequestLeave` | diri sendiri; 422 `ANNUAL_BALANCE_INSUFFICIENT` bila saldo kurang |
| `POST /leave-reports`, `GET /leave-reports/me` | `canReportAbsence` (POST: `Idempotency-Key` opsional) | diri sendiri |
| `GET /leave-drafts?employeeId=` (`listLeaveDrafts`), `POST /leave-drafts` (`createLeaveDraft`), `PUT /leave-drafts/{id}` (`updateLeaveDraft`), `DELETE /leave-drafts/{id}` (`deleteLeaveDraft`) | `canManageOwnLeaveDraft` | pemilik + SA (SA diaudit `leave.draft.view/update/delete`); buat hanya untuk diri sendiri; lain 404; kedaluwarsa 404 |
| `POST /leave-drafts/{id}/submit` (`submitLeaveDraft`; body `{locationPhoto?}`, `Idempotency-Key` bawaan `draft-<id>`) | `canSubmitLeaveDraft` | hanya pemilik (SA 403); 422 `LEAVE_DRAFT_INCOMPLETE` (details nama field) + semua 422 pengajuan biasa. 5 operationId ini wajib dikabarkan ke tim mobile (TM-D57) |
| `GET /leave-reports`, `GET /leave-reports/{id}` | `canViewLeaveReport` | pemilik, atasan rantai, HR PT, SA |
| `POST /leave-reports/{id}/complete`, `/cancel` | pemilik (`canReportAbsence`), status Menunggu alasan | diri sendiri |
| `POST /leave-requests/{id}/nudge` | `selfEmployee` + pemilik, status menunggu | diri sendiri |
| `PUT /leave-requests/{id}/reject-consequence` | `canSetRejectConsequence` | HR PT/SA kapan saja, penolak <24 jam; bukan pemilik |
| `GET /leave-requests?scope=inbox/all` | cakupan di `listLeaveRequests` | SA, HR PT, atasan |
| `GET /leave-requests/{id}` | `canViewEmployeeLeave` | SA, HR PT, diri sendiri, atasan langsung |
| `POST /leave-requests/{id}/cancel` | pemilik, status menunggu | diri sendiri |
| `GET /leave-balances` | `canManageBalances` | SA, HR PT |
| `GET /leave-balances/employees/{id}` | `canViewEmployeeLeave` | SA, HR PT, diri sendiri, atasan |
| `POST /leave-balances/adjust`, `/import/preview`, `/import/commit` | `canManageBalances` + `canAdjustBalance` | SA, HR PT (HR tidak untuk dirinya) |
| `GET /leave-exit-settlements`, `POST .../{id}/recalculate`, `.../{id}/paid` | `canManageBalances` | SA, HR PT; rupiah hanya `canSeeLaborCost` |
| `POST /leave-jobs` | `canRunLeaveJobs` | SA |

## Resep "cara menambah X"
### R1. Menambah jenis cuti/izin/sakit bawaan
- File: `leave.service.ts` (`DEFAULT_TYPES`; seed hanya bila kosong), `packages/shared/src/time-management.ts` (`leaveCategorySchema` bila kategori baru)
- Test: `apps/api/tests/integration/time-management/leave.test.ts`, `packages/shared/tests/leave-rules.test.ts`
### R2. Menambah isian pada jenis (mis. field Master Cuti)
- File: `leaveTypeInputSchema` (shared), `leave.contract.ts` (`leaveTypeSchema`), `leave.service.ts` (`saveType`, `LeaveTypeDto`), `leave-admin-pages.tsx` (`LeaveMasterPage`), `leave-api.ts` (`leaveTypeSchema`). Kolom DB baru = perubahan Prisma: berhenti dan laporkan.
- Test: `leave.test.ts`, `apps/web/tests/leave.test.tsx`
### R3. Mengubah aturan hitung hari / pembebanan saldo
- File: `leave-engine.ts` (`countLeaveDates`, `allocateCharges`, `chargeYearOf`), `leave.service.ts` (`previewLeave`, `annualChargedDates`)
- Test: `__tests__/leave-engine.test.ts`, `leave.test.ts`
### R4. Menambah tindakan/endpoint HR di saldo
- File: `leave.policy.ts` (fungsi baru, deny-by-default), `leave.service.ts`, `leave.contract.ts`, `leave.routes.ts` (`ROUTES`), `leave-api.ts` (`useBalanceActions`), `leave-admin-pages.tsx`. Hak akses baru = berhenti dan laporkan.
- Test: `leave.test.ts` (200/400/401/403), `__tests__/self-management.policy.test.ts`
### R6. UI Cuti bersama (TM-D93–D97)
- File: `leave-collective.tsx` (banner/dialog/helper), `leave-page.tsx` (`LeavePage` memuat `useCollectiveHolidays`; `RequestDialog` `onCollective`; `ReportDialog` info; `CompleteDialog` alasan bawaan), `location-photo.tsx` (`locationErrorMessage` memetakan 422 `LEAVE_NOT_COLLECTIVE_DAY`). Jenis dikenali lewat `isCollectiveType` (kode `CUTI_BERSAMA`). Label `LEAVE_NO_REQUEST` ikut `ATTENDANCE_LABEL_TEXT`. Test: `leave-collective.test.tsx`.

### R5. Menambah isian pada draf (TM-D81)
- File: `leaveDraftInputSchema` (shared), `leave-draft.service.ts` (`LeaveDraftDto`), `leave.contract.ts` (`LeaveDraft`), `leave-drafts.tsx` (`useDraftSync`), `leave-api.ts` (skema `LeaveDraft`). Kolom baru = Prisma: berhenti dan laporkan. Foto lokasi TIDAK boleh masuk draf. Test: `leave-draft.test.ts`, `leave-drafts.test.tsx`
## Cek & test area ini
- `bun run typecheck && bunx biome ci . && bun run check:boundaries`
- API: `<prefix lokal> bun run db:which && <prefix lokal> bun run --cwd apps/api test tests/integration/time-management/leave.test.ts`
- API unit: `bun run --cwd apps/api test src/modules/leave/__tests__`
- Shared: `bun run --cwd packages/shared test leave-rules`
- Web: `bun run --cwd apps/web test leave` (termasuk location-photo, type-picker, drafts)

## Dokumen yang wajib diperbarui
- `docs/features/time-management/README.md` (checklist) dan satu entri `docs/features/time-management/log.md`
- develop: `docs/codemap/leave.md`; branch rekan tim: "catatan codemap" di `log.md` (PROMPT §8)
- kartu ini + barisnya di `kartu/INDEX.md`

## Jebakan
- Modul leave tidak boleh query tabel attendance: pakai `leave-bridge.ts` / `attendance/index.ts` (`settingsToday`, `exitWageBasis`, `canSeeLaborCost`).
- Pembebanan memakai tahun hari terhitung pertama; tahun yang sudah hangus menolak cuti tahunan (sakit/izin dalam jatah tetap boleh).
- Tahanan (HOLD) bukan hutang nyata: `settleDebts` memakai `employeesWithLedger(year, { excludeHolds })`.
- HR tidak boleh menyesuaikan/mengimpor saldo dirinya sendiri (`canAdjustBalance`; SA dikecualikan); import tetap semua-atau-tidak kecuali baris diri sendiri.
- Hak keluar: nominal uang/upah hanya SA atau HR ber-`labor.cost.read` dan di luar gerbang perubahan kecil; jangan menulis nilai ke log/kartu.
- Lampiran (`leave-attachments`) dokumen sensitif: tidak masuk log/test output.
- Foto lokasi (`leave_location_photos`): koordinat & path sensitif, tidak masuk log/test output. Satu baris per induk: foto ulang = update baris yang sama; dari lapor cepat = isi `leaveRequestId` pada baris yang sama (jangan buat baris baru, unik akan menolak). Purge = isi `photoPurgedAt`, path tetap (seperti `selfiePurgedAt`).
- TM-D50: setiap jalur yang memotong cuti tahunan harus memakai `annualShortfall`; jangan membuat saldo minus baru. Lapor cepat/keputusan otomatis/konsekuensi tolak TIDAK 422, hanya memotong sebatas saldo (sisa = `LEAVE_UNPAID`). Pada ajukan ulang, cek saldo terjadi setelah validasi pengajuan asal (milik orang lain tetap 404).
- Lapor cepat: approval dibuat hanya saat dilengkapi / diputus otomatis (bukan saat lapor); hari belum Alpha selama "Menunggu alasan". Jenis `leaveTypeId` draf dipakai saat hari ke-7 hanya bila aturan dokumennya terpenuhi tanpa dokumen, selain itu cuti tahunan (TM-D42).
- `documentRequiredAfterDays = 0` berarti selalu wajib (`days > 0`), bukan "tanpa batas"; `null` = tidak pernah.
- Seed QA (`seed-qa-*`) memanggil service langsung: ubah signature `createLeaveRequest`/`createLeaveReport` = perbarui kedua seed.
- Foto lokasi: koordinat & path TIDAK boleh ke log/error/audit/DTO daftar; hanya `GET .../location-photo` (diaudit). `leave-location.ts` sengaja tidak meng-import `leave.service.ts` (siklus) — logika yang butuh `canSeeRequest`/`toDtos` taruh di `leave-location.service.ts`.
- Menambah kunci ke `timeSettingsSchema` = ubah juga `settingsSchema` di `attendance/calendar.routes.ts` dan tipe `NumberSetting` web (`calendar-settings-pages.tsx`) bila kuncinya bukan angka.
- Pengingat foto lokasi memakai cron `approval-digest` (pagi), bukan `leave-daily` (tengah malam). Cron & purge menerima `employeeIds` untuk test (jangan menyentuh data lokal lain).
- Reset/seed yang menghapus `leave_reports`/`leave_requests` harus menghapus `leave_location_photos` lebih dulu (FK RESTRICT).
- Menyembunyikan tombol bukan pemeriksaan akses; API yang memutuskan.
- Grant harian (TM-D89): `grantAnnual` jalan setiap hari untuk SEMUA karyawan aktif; test grant pakai tahun khusus (2093) dan hapus buku besar tahun itu, jangan `runLeaveDaily` dengan `now` palsu (purge draf asli). Guard import (TM-D88) membaca prefix note `importNotePrefix(year)`: jangan ubah teks note import tanpa mengubah fungsi itu; ADJUST manual tidak dilewati.
- Draf: FK RESTRICT draf → jenis (test yang menghapus jenis buatannya hapus draf dulu); `employee_id` draf tanpa FK → seed/reset hapus per `employeeId` (kedua seed QA sudah). PUT draf mengganti SELURUH isi. Foto lokasi tidak pernah di draf. Kirim draf tidak satu transaksi (ulangan aman).
- `Idempotency-Key` sama + isi berubah = pengajuan lama dikembalikan; web membuat kunci baru saat isi berubah.
- Test yang mengubah pengaturan TM: pulihkan baris mentah / `patchAttendanceSettings`, JANGAN PUT objek lengkap (kunci tertinggal). `withoutPhotoDemand` mengubah sementara baris `CUTI_TAHUNAN` bersama (test paralel lain terpengaruh).
- CORS: header kustom yang dikirim web (mis. `Idempotency-Key`, TM-D77) WAJIB ada di `allowHeaders` `apps/api/src/app.ts` (test preflight di `core/__tests__/app.test.ts`); tanpa itu semua POST/PUT lintas-origin gagal di preflight padahal test API hijau.
- Cuti bersama (TM-D94): yang dikunci kode HANYA pengenalan lewat kode `CUTI_BERSAMA`, cek hari COLLECTIVE_LEAVE, dan saldo boleh minus; lampiran/foto/aktif mengikuti Master Cuti (SA boleh mengubah). Label absensi baru maksimal 20 karakter (`VarChar(20)`). Test membuat hari libur global (tanggal unik) — hapus di afterAll.
- Playwright terbaru tidak mendukung macOS 13 (pakai 1.55.0/chromium-1187); uji UI cuti di luar repo (TM-D78).
