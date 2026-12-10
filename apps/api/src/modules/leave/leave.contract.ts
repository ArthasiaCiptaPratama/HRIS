import { z } from "@hono/zod-openapi";
import {
  LEAVE_CATEGORIES,
  LEAVE_EXIT_STATUSES,
  LEAVE_LEDGER_KINDS,
  LEAVE_LOCATION_STATUSES,
  LEAVE_REJECT_CONSEQUENCES,
  LEAVE_REPORT_STATUSES,
  OVERTIME_FORMULAS,
} from "@hris/shared";
import { assertExact, nullableRef } from "../../core/contract.ts";
import { approvalViewSchema } from "../approval/index.ts";
import type * as service from "./leave.service.ts";
import type {
  BalanceRow,
  LeavePreview,
  LeaveRequestDto,
  LeaveTypeDto,
  LeaveYearDto,
} from "./leave.service.ts";
import type * as daily from "./leave-daily.service.ts";
import type { LeaveDailyResult } from "./leave-daily.service.ts";
import type { LeaveDraftDto } from "./leave-draft.service.ts";
import type { BalanceSummary } from "./leave-engine.ts";
import type * as exits from "./leave-exit.service.ts";
import type { ExitSettlementView } from "./leave-exit.service.ts";
import type * as locations from "./leave-location.service.ts";
import type { LeaveLocationPhotoView } from "./leave-location.service.ts";
import type * as reports from "./leave-report.service.ts";
import type { LeaveReportDto, NudgeResult } from "./leave-report.service.ts";

// MOB-D7 #1: skema respons OpenAPI modul leave (dipakai codegen app mobile, MOB-D9).
// Setiap skema dikunci ke tipe service dengan assertExact → typecheck gagal bila tidak sama.

// Enum bernama (MOB-D9): enum inline di objek tanpa nama / body / query jadi `Kind4`/`Category` di klien
// Dart; nomornya bergeser antar-spec dan enum kembar bisa tidak dibuat (layar Cuti app gagal kompilasi).
// `LeaveTypeCategory` = nama yang sudah dipakai app untuk `LeaveType.category`.
export const leaveTypeCategorySchema = z.enum(LEAVE_CATEGORIES).openapi("LeaveTypeCategory");
const leaveLedgerKindSchema = z.enum(LEAVE_LEDGER_KINDS).openapi("LeaveLedgerKind");
export const leaveRequestScopeSchema = z.enum(["inbox", "all"]).openapi("LeaveRequestScope");
export const leaveRequestStatusSchema = z
  .enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"])
  .openapi("LeaveRequestStatus");
/** TM-D38/D57: status laporan "Saya tidak masuk" (AWAITING_REASON = "Menunggu alasan"). */
export const leaveReportStatusSchema = z.enum(LEAVE_REPORT_STATUSES).openapi("LeaveReportStatus");
/** TM-D43/D57: konsekuensi lapor cepat ditolak (ANNUAL = potong cuti, UNPAID = tanpa upah). */
export const leaveRejectConsequenceSchema = z
  .enum(LEAVE_REJECT_CONSEQUENCES)
  .openapi("LeaveRejectConsequence");

/** TM-D69: status bukti foto lokasi (PENDING = Belum, PRESENT = Ada, MISSING = Tidak ada). */
export const leaveLocationStatusSchema = z
  .enum(LEAVE_LOCATION_STATUSES)
  .openapi("LeaveLocationStatus");
/** TM-D66–D73: status foto lokasi pada pengajuan/laporan — tanpa koordinat (dibuka lewat endpoint ber-audit). */
export const leaveLocationPhotoStateSchema = z
  .object({
    applicable: z.boolean().openapi({ description: "Jenis memakai foto lokasi (TM-D66)" }),
    required: z.boolean().openapi({
      description: "Wajib saat diajukan (saklar server menyala & jenis wajib, TM-D73)",
    }),
    status: leaveLocationStatusSchema,
    capturedAt: z.iso.datetime().nullable(),
  })
  .openapi("LeaveLocationPhotoState");

const employeeRef = z.object({
  id: z.uuid(),
  fullName: z.string(),
  employeeNumber: z.string().nullable(),
});

export const leaveTypeSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    category: leaveTypeCategorySchema,
    maxDaysPerRequest: z.number().int().nullable(),
    documentRequiredAfterDays: z.number().int().nullable(),
    description: z.string().nullable(),
    documentLabel: z.string().nullable(),
    requiresLocationPhoto: z.boolean(),
    isActive: z.boolean(),
    sortOrder: z.number().int(),
  })
  .openapi("LeaveType");
assertExact<z.infer<typeof leaveTypeSchema>, LeaveTypeDto>(true);

export const leaveYearSchema = z
  .object({
    year: z.number().int(),
    quota: z.number().int(),
    isActive: z.boolean(),
    grantedAt: z.iso.datetime().nullable(),
    settledAt: z.iso.datetime().nullable(),
    expiredAt: z.iso.datetime().nullable(),
  })
  .openapi("LeaveYear");
assertExact<z.infer<typeof leaveYearSchema>, LeaveYearDto>(true);

export const leaveBalanceSummarySchema = z
  .object({
    year: z.number().int(),
    granted: z.number(),
    adjusted: z.number(),
    used: z.number(),
    held: z.number(),
    collective: z.number(),
    expired: z.number(),
    settled: z.number(),
    balance: z.number(),
  })
  .openapi("LeaveBalanceSummary");
assertExact<z.infer<typeof leaveBalanceSummarySchema>, BalanceSummary>(true);

export const leavePreviewSchema = z
  .object({
    expiredYear: z.number().int().nullable(),
    dates: z.array(z.iso.date()),
    days: z.number().int(),
    annualDays: z.number().int(),
    charges: z.array(z.object({ year: z.number().int(), days: z.number() })),
    balances: z.array(z.object({ year: z.number().int(), balance: z.number() })),
    /** TM-D50: hari pemotongan cuti tahunan yang tidak tertutup saldo (> 0 → pengajuan biasa 422). */
    shortfallDays: z.number().int(),
    documentRequired: z.boolean(),
    conflicts: z.array(z.iso.date()),
  })
  .openapi("LeavePreview");
assertExact<z.infer<typeof leavePreviewSchema>, LeavePreview>(true);

export const leaveAttachmentUploadResultSchema = z
  .object({
    bucket: z.string(),
    path: z.string(),
    token: z.string(),
    signedUrl: z.string(),
    maxBytes: z.number().int(),
  })
  .openapi("LeaveAttachmentUpload");
assertExact<
  z.infer<typeof leaveAttachmentUploadResultSchema>,
  Awaited<ReturnType<typeof service.createAttachmentUpload>>
>(true);

// Skema bernama (bukan objek inline): codegen app menamai objek inline dari nama properti (`Type`) dan
// bentrok dengan enum inline `Type` lain di spec. Bentuk JSON sama dengan sebelumnya.
export const leaveRequestTypeSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    category: z.enum(["ANNUAL", "PERMIT", "SICK"]),
  })
  .openapi("LeaveRequestType");

export const leaveRequestSchema = z
  .object({
    id: z.uuid(),
    employee: employeeRef,
    type: leaveRequestTypeSchema,
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    workDates: z.array(z.iso.date()),
    days: z.number().int(),
    annualDays: z.number(),
    /** TM-D50/TM-D64: hari tanpa upah (lapor cepat, kelebihan di atas saldo); pengajuan biasa 0. */
    unpaidDays: z.number(),
    reason: z.string(),
    attachmentUrl: z.string().nullable(),
    status: z.string(),
    createdAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
    approval: nullableRef(approvalViewSchema),
    canCancel: z.boolean(),
    rejectionNote: z.string().nullable(),
    resubmittedFrom: z
      .object({
        id: z.uuid(),
        startDate: z.iso.date(),
        endDate: z.iso.date(),
        rejectionNote: z.string().nullable(),
      })
      .nullable(),
    resubmitUntil: z.iso.date().nullable(),
    canResubmit: z.boolean(),
    report: z
      .object({ id: z.uuid(), reportedAt: z.iso.datetime(), dueOn: z.iso.date() })
      .nullable()
      .openapi({
        description:
          'TM-D38: laporan "Saya tidak masuk" asal pengajuan; dueOn = otomatis hari ke-7',
      }),
    // Union dengan null (bukan `.nullable()`): komponen enum bernama tidak ikut nullable di body PUT.
    rejectConsequence: nullableRef(leaveRejectConsequenceSchema),
    rejectConsequenceNote: z.string().nullable(),
    rejectConsequenceChangedAt: z.iso.datetime().nullable(),
    canNudge: z.boolean().openapi({ description: "TM-D44: pemilik boleh membunyikan lonceng" }),
    canSetConsequence: z.boolean(),
    locationPhoto: leaveLocationPhotoStateSchema,
  })
  .openapi("LeaveRequest");
assertExact<z.infer<typeof leaveRequestSchema>, LeaveRequestDto>(true);

export const leaveMeSchema = z
  .object({
    year: z.number().int(),
    balances: z.array(leaveBalanceSummarySchema),
    carryUntil: z.iso.date(),
    expiresOn: z.iso.date(),
    ledger: z.array(
      z.object({
        id: z.uuid(),
        year: z.number().int(),
        kind: leaveLedgerKindSchema,
        days: z.number(),
        workDate: z.iso.date().nullable(),
        note: z.string().nullable(),
        createdAt: z.iso.datetime(),
      }),
    ),
    requests: z.array(leaveRequestSchema),
  })
  .openapi("LeaveMe");
assertExact<z.infer<typeof leaveMeSchema>, Awaited<ReturnType<typeof service.myLeave>>>(true);

export const leaveBalanceSchema = leaveBalanceSummarySchema
  .extend({ employee: employeeRef, carryBalance: z.number() })
  .openapi("LeaveBalance");
assertExact<z.infer<typeof leaveBalanceSchema>, BalanceRow>(true);

export const leaveLedgerSchema = z
  .object({
    summary: leaveBalanceSummarySchema,
    entries: z.array(
      z.object({
        id: z.uuid(),
        kind: leaveLedgerKindSchema,
        days: z.number(),
        workDate: z.iso.date().nullable(),
        requestId: z.uuid().nullable(),
        note: z.string().nullable(),
        createdAt: z.iso.datetime(),
      }),
    ),
  })
  .openapi("LeaveLedger");
assertExact<z.infer<typeof leaveLedgerSchema>, Awaited<ReturnType<typeof service.employeeLedger>>>(
  true,
);
assertExact<z.infer<typeof leaveLedgerSchema>, Awaited<ReturnType<typeof service.adjustBalance>>>(
  true,
);

export const leaveBalanceImportResultSchema = z
  .object({
    total: z.number().int(),
    changed: z.number().int(),
    issues: z.array(
      z.object({ index: z.number().int(), employeeNumber: z.string(), message: z.string() }),
    ),
    saved: z.number().int(),
  })
  .openapi("LeaveBalanceImportResult");
assertExact<
  z.infer<typeof leaveBalanceImportResultSchema>,
  Awaited<ReturnType<typeof service.importBalances>>
>(true);

export const leaveExitSettlementSchema = z
  .object({
    id: z.uuid(),
    employee: employeeRef,
    companyId: z.uuid(),
    exitDate: z.iso.date(),
    exitReason: z.string().nullable(),
    year: z.number().int(),
    remainingDays: z.number(),
    debtDays: z.number(),
    pendingDays: z.number(),
    formula: z.enum(OVERTIME_FORMULAS),
    divisor: z
      .number()
      .int()
      .openapi({ description: "Pembagi upah harian: 25 (pola 6 hari) / 21" }),
    status: z.enum(LEAVE_EXIT_STATUSES),
    note: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    dailyWage: z.number().nullable(),
    payAmount: z.number().nullable(),
    debtAmount: z.number().nullable(),
    wageMissing: z.boolean(),
  })
  .openapi("LeaveExitSettlement");
assertExact<z.infer<typeof leaveExitSettlementSchema>, ExitSettlementView>(true);

// Recalculate/paid mengembalikan settlement terbaru; 404 bila baris tidak ada.
assertExact<
  z.infer<typeof leaveExitSettlementSchema>,
  Awaited<ReturnType<typeof exits.recalculateExitSettlement>>
>(true);
assertExact<
  z.infer<typeof leaveExitSettlementSchema>,
  Awaited<ReturnType<typeof exits.markExitSettlementPaid>>
>(true);

export const leaveReportSchema = z
  .object({
    id: z.uuid(),
    employee: employeeRef,
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    workDates: z.array(z.iso.date()),
    days: z.number().int(),
    leaveType: leaveRequestTypeSchema.nullable(),
    status: leaveReportStatusSchema,
    reportedAt: z.iso.datetime(),
    reminderOn: z.iso.date(),
    dueOn: z.iso.date(),
    completedAt: z.iso.datetime().nullable(),
    autoDecidedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    leaveRequestId: z.uuid().nullable(),
    canComplete: z.boolean(),
    canCancel: z.boolean(),
    locationPhoto: leaveLocationPhotoStateSchema,
  })
  .openapi("LeaveReport");
assertExact<z.infer<typeof leaveReportSchema>, LeaveReportDto>(true);

export const leaveMyReportsSchema = z
  .object({
    quota: z.object({
      month: z.string(),
      limit: z.number().int(),
      used: z.number().int(),
    }),
    reports: z.array(leaveReportSchema),
  })
  .openapi("LeaveMyReports");
assertExact<
  z.infer<typeof leaveMyReportsSchema>,
  Awaited<ReturnType<typeof reports.myLeaveReports>>
>(true);

export const leaveNudgeResultSchema = z
  .object({
    sentAt: z.iso.datetime(),
    remainingToday: z.number().int(),
    nextAllowedAt: z.iso.datetime().nullable(),
  })
  .openapi("LeaveNudgeResult");
assertExact<z.infer<typeof leaveNudgeResultSchema>, NudgeResult>(true);

const leaveDailyResultSchema = z
  .object({
    collective: z.object({ charged: z.number().int() }),
    reports: z.object({
      reminded: z.number().int(),
      autoDecided: z.number().int(),
      failed: z.number().int(),
    }),
    grant: z.object({ granted: z.number().int() }).optional(),
    expire: z.object({ expired: z.number().int() }).optional(),
    settle: z
      .object({
        settled: z.number().int(),
        remainingDebt: z.number().int(),
        waiting: z.number().int(),
      })
      .optional(),
    exits: z.object({ created: z.number().int(), cancelled: z.number().int() }),
    drafts: z.object({ purged: z.number().int() }),
  })
  .openapi("LeaveDailyResult");
assertExact<z.infer<typeof leaveDailyResultSchema>, LeaveDailyResult>(true);

export const leaveJobResultSchema = z
  .union([
    z.object({ granted: z.number().int() }),
    z.object({
      settled: z.number().int(),
      remainingDebt: z.number().int(),
      waiting: z.number().int(),
    }),
    z.object({ expired: z.number().int() }),
    z.object({ charged: z.number().int() }),
    leaveDailyResultSchema,
  ])
  .openapi("LeaveJobResult");
assertExact<z.infer<typeof leaveJobResultSchema>, Awaited<ReturnType<typeof daily.runLeaveJob>>>(
  true,
);

export const leaveLocationPhotoUploadResultSchema = z
  .object({
    bucket: z.string(),
    path: z.string(),
    token: z.string(),
    signedUrl: z.string(),
    maxBytes: z.number().int(),
  })
  .openapi("LeaveLocationPhotoUpload");
assertExact<
  z.infer<typeof leaveLocationPhotoUploadResultSchema>,
  Awaited<ReturnType<typeof locations.createLocationPhotoUpload>>
>(true);

/** TM-D70/D71: foto lokasi + koordinat (setiap pemanggilan dicatat di audit). */
export const leaveLocationPhotoSchema = z
  .object({
    id: z.uuid(),
    url: z.string().nullable(),
    latitude: z.number(),
    longitude: z.number(),
    accuracyM: z.number().int(),
    altitudeM: z.number().int().nullable(),
    isMock: z.boolean(),
    capturedAt: z.iso.datetime(),
    workDate: z.iso.date(),
    mapUrl: z.string(),
    purged: z.boolean(),
  })
  .openapi("LeaveLocationPhoto");
assertExact<z.infer<typeof leaveLocationPhotoSchema>, LeaveLocationPhotoView>(true);

/** TM-D81: draf pengajuan (setengah jadi; tanpa foto lokasi). */
export const leaveDraftSchema = z
  .object({
    id: z.uuid(),
    employeeId: z.uuid(),
    leaveTypeId: z.uuid().nullable(),
    startDate: z.iso.date().nullable(),
    endDate: z.iso.date().nullable(),
    reason: z.string().nullable(),
    attachmentPath: z.string().nullable(),
    resubmitOfId: z.uuid().nullable(),
    expiresAt: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("LeaveDraft");
assertExact<z.infer<typeof leaveDraftSchema>, LeaveDraftDto>(true);

export const leaveDeletedSchema = z.object({ id: z.uuid() }).openapi("LeaveDeleted");
