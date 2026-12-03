import { ATTENDANCE_LOCATION_SOURCES, PUNCH_KINDS } from "@hris/shared";
import { z } from "zod";

// Subset respons API Time Management (apps/api/src/modules/attendance & approval). Sumber kebenaran
// tetap API; skema di sini hanya memastikan bentuk yang dipakai layar.

const person = z.object({
  id: z.string(),
  fullName: z.string(),
  employeeNumber: z.string().nullable(),
});

export const approvalStepSchema = z.object({
  kind: z.enum(["MANAGER", "HR"]),
  decision: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]),
  decidedAt: z.string().nullable(),
  note: z.string().nullable(),
  isOverride: z.boolean(),
  myRight: z.enum(["regular", "override"]).nullable(),
  // TM-D47: 0 = bukan berjenjang / HR; 1-3 = tingkat atasan.
  level: z.number().int().default(0),
  approverName: z.string().nullable().default(null),
});

export const approvalSchema = z.object({
  id: z.string(),
  subjectType: z.string(),
  subjectId: z.string(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  mode: z.enum(["PARALLEL", "SINGLE", "TIERED"]).default("PARALLEL"),
  steps: z.array(approvalStepSchema),
  canDecide: z.boolean(),
  canOverride: z.boolean(),
});
export type Approval = z.infer<typeof approvalSchema>;

export const shiftSchema = z.object({
  id: z.string(),
  companyId: z.string(),
  code: z.string(),
  name: z.string(),
  startMinute: z.number(),
  endMinute: z.number(),
  crossesMidnight: z.boolean(),
  /** TM-D13: mulai setelah tengah malam tanggal roster (opsional: API lama tidak mengirim). */
  startsNextDay: z.boolean().optional(),
  checkInOpenMin: z.number(),
  lateToleranceMin: z.number(),
  earlyLeaveToleranceMin: z.number(),
  checkOutCloseMin: z.number(),
  /** TM-D6/TM-D7 (opsional: API lama tidak mengirim). */
  breakMin: z.number().optional(),
  breakPaid: z.boolean().optional(),
  /** TM-D12: jendela Mulai istirahat (menit dari 00:00); null = bebas. */
  breakStartMinute: z.number().nullable().optional(),
  breakEndMinute: z.number().nullable().optional(),
  regularOvertimeMin: z.number().optional(),
  color: z.string().nullable(),
  archived: z.boolean(),
});
export type Shift = z.infer<typeof shiftSchema>;

export const punchSchema = z.object({
  id: z.string(),
  kind: z.enum(PUNCH_KINDS),
  at: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  accuracyM: z.number().nullable(),
  altitudeM: z.number().nullable().optional(),
  distanceM: z.number().nullable(),
  insideGeofence: z.boolean(),
  /** Lokasi tercatat (GPS: site acuan/terdekat; manual: dipilih HR). Opsional: API lama tidak mengirim. */
  location: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  labels: z.array(z.string()),
  reason: z.string().nullable(),
  selfieUrl: z.string().nullable(),
  selfiePurged: z.boolean(),
  // D-073: persetujuan per absen.
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]),
  source: z.enum(["DEVICE", "MANUAL"]),
  // MOB-D3: kanal absen (app Android / PWA) + versi app; opsional untuk respons lama.
  channel: z.enum(["APP", "PWA"]).optional(),
  appVersion: z.string().nullable().optional(),
  approval: approvalSchema.nullable(),
  canCancel: z.boolean(),
});
export type Punch = z.infer<typeof punchSchema>;

export const daySchema = z.object({
  id: z.string(),
  employee: person,
  workDate: z.string(),
  shiftCode: z.string().nullable(),
  scheduledStart: z.string().nullable(),
  scheduledEnd: z.string().nullable(),
  workLocation: z.object({ id: z.string(), name: z.string() }).nullable(),
  status: z.string(),
  labels: z.array(z.string()),
  punches: z.array(punchSchema),
  approval: approvalSchema.nullable(),
});
export type AttendanceDay = z.infer<typeof daySchema>;

export const todaySchema = z.object({
  serverTime: z.string(),
  timezone: z.string(),
  gpsAccuracyMaxM: z.number(),
  employee: person,
  roster: z.array(
    z.object({
      date: z.string(),
      code: z.string(),
      shift: shiftSchema.nullable(),
      /** TM-D13: jadwal berubah baru-baru ini (opsional: API lama tidak mengirim). */
      changed: z.boolean().optional(),
    }),
  ),
  location: z
    .object({
      id: z.string(),
      name: z.string(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      radiusM: z.number().nullable(),
    })
    .nullable(),
  /** TM-D1: bebas lokasi & asal site absen (opsional: API lama tidak mengirim). */
  anywhere: z.boolean().optional(),
  locationSource: z.enum(ATTENDANCE_LOCATION_SOURCES).optional(),
  openDay: daySchema.nullable(),
  recent: z.array(daySchema),
  // DONE = hari ini sudah Clock In (absen masuk hanya sekali per hari).
  next: z.enum(["IN", "OUT", "DONE"]),
  /** TM-D7: lokasi wajib absen istirahat (opsional: API lama tidak mengirim). */
  breakState: z.enum(["NOT_REQUIRED", "NONE", "ON_BREAK", "DONE"]).optional(),
  /** TM-D12: hari OFF → "Lembur hari libur"; batas Clock Out & jendela Mulai istirahat. */
  offDay: z.boolean().optional(),
  checkOutOpensAt: z.string().nullable().optional(),
  breakOpensAt: z.string().nullable().optional(),
  breakClosesAt: z.string().nullable().optional(),
  /** TM-D26: wajib absen pulang & batasnya (opsional: API lama tidak mengirim). */
  requireCheckOut: z.boolean().optional(),
  checkOutDeadline: z.string().nullable().optional(),
  freeOutsideCheckOutsPerMonth: z.number().optional(),
  quickReportsPerMonth: z.number().int().min(0).max(31).optional(),
});
export type Today = z.infer<typeof todaySchema>;

export const precheckSchema = z.object({
  kind: z.enum(PUNCH_KINDS),
  workDate: z.string(),
  shiftCode: z.string().nullable(),
  labels: z.array(z.string()),
  distanceM: z.number().nullable(),
  insideGeofence: z.boolean(),
  location: z.object({ id: z.string(), name: z.string() }).nullable(),
  reasonRequired: z.boolean(),
  alreadyCheckedIn: z.boolean(),
  suspicion: z.enum(["OUT_BEFORE_END", "IN_AFTER_END", "IN_WHILE_OPEN"]).nullable(),
  scheduledStart: z.string().nullable(),
  scheduledEnd: z.string().nullable(),
  minutesFromEnd: z.number().nullable(),
  openDay: z.object({ workDate: z.string(), checkInAt: z.string().nullable() }).nullable(),
  offDay: z.boolean().optional(),
  checkOutOpensAt: z.string().nullable().optional(),
  /** TM-D26: Clock Out di luar lokasi kantor (urutan bulan ini & jatah tanpa persetujuan). */
  outsideCheckOut: z
    .object({ nth: z.number(), freeQuota: z.number(), free: z.boolean() })
    .nullable()
    .optional(),
  requireCheckOut: z.boolean().optional(),
  checkOutDeadline: z.string().nullable().optional(),
});
export type Precheck = z.infer<typeof precheckSchema>;

export const selfieUploadSchema = z.object({
  bucket: z.string(),
  path: z.string(),
  token: z.string(),
  signedUrl: z.string(),
  maxBytes: z.number(),
});

export const patternSchema = z.object({
  id: z.string(),
  companyId: z.string(),
  name: z.string(),
  steps: z.array(z.string()),
  cycleLength: z.number(),
  workDays: z.number(),
  crewCount: z.number(),
});
export type Pattern = z.infer<typeof patternSchema>;

/** TM-D23: template roster buatan HR + pemasangannya per lokasi kerja. */
export const customTemplateSchema = z.object({
  id: z.string(),
  companyId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  steps: z.array(z.string()),
  crewCount: z.number(),
  crewOffsetDays: z.number(),
  startOnMonday: z.boolean(),
  cycleLength: z.number(),
  workDays: z.number(),
  installations: z.array(
    z.object({
      patternId: z.string(),
      patternName: z.string(),
      workLocationId: z.string().nullable(),
      workLocationName: z.string().nullable(),
      crews: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          cycleStartDate: z.string(),
          memberCount: z.number(),
        }),
      ),
    }),
  ),
  updatedAt: z.string(),
});
export type CustomTemplate = z.infer<typeof customTemplateSchema>;

export const templateAssignPlanSchema = z.object({
  installed: z.boolean(),
  cycleStartDate: z.string(),
  crews: z.array(z.object({ name: z.string(), existing: z.number(), added: z.number() })),
  assignments: z.array(
    z.object({
      employeeId: z.string(),
      fullName: z.string(),
      employeeNumber: z.string().nullable(),
      crewName: z.string(),
      fromCrew: z.string().nullable(),
      stays: z.boolean(),
      needsApproval: z.boolean(),
    }),
  ),
  skipped: z.array(
    z.object({ employeeId: z.string(), fullName: z.string().nullable(), reason: z.string() }),
  ),
  replacedDays: z.number(),
  lockedDays: z.number(),
  approvalCount: z.number(),
  newAlphaDays: z.number().default(0),
  restWarnings: z.array(z.string()),
});
export type TemplateAssignPlan = z.infer<typeof templateAssignPlanSchema>;

/** TM-D24: perubahan roster karyawan ber-crew oleh HR — berlaku setelah disetujui atasan + HR. */
export const rosterEditSchema = z.object({
  id: z.string(),
  kind: z.enum(["TEMPLATE", "CELLS", "IMPORT", "CREW"]),
  status: z.enum(["PENDING", "APPLIED", "REJECTED", "CANCELLED"]),
  employee: z.object({
    id: z.string(),
    fullName: z.string(),
    employeeNumber: z.string().nullable(),
  }),
  summary: z.string(),
  effectiveDate: z.string(),
  appliedFrom: z.string().nullable(),
  reason: z.string().nullable(),
  preview: z.array(
    z.object({ date: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
  ),
  createdAt: z.string(),
  createdByMe: z.boolean(),
  approval: approvalSchema.nullable(),
});
export type RosterEdit = z.infer<typeof rosterEditSchema>;

export const crewSchema = z.object({
  id: z.string(),
  companyId: z.string(),
  workLocation: z.object({ id: z.string(), name: z.string() }).nullable(),
  name: z.string(),
  pattern: z.object({ id: z.string(), name: z.string(), steps: z.array(z.string()) }),
  cycleStartDate: z.string(),
  members: z.array(
    z.object({
      employeeId: z.string(),
      fullName: z.string(),
      employeeNumber: z.string().nullable(),
      startDate: z.string(),
    }),
  ),
});
export type Crew = z.infer<typeof crewSchema>;

export const rosterGridSchema = z.object({
  month: z.string(),
  companyId: z.string(),
  dates: z.array(z.string()),
  holidays: z.array(z.object({ date: z.string(), name: z.string(), kind: z.string() })),
  shifts: z.array(shiftSchema),
  employees: z.array(person.extend({ crew: z.string().nullable() })),
  days: z.array(
    z.object({ employeeId: z.string(), date: z.string(), code: z.string(), source: z.string() }),
  ),
  canEdit: z.boolean(),
});
export type RosterGrid = z.infer<typeof rosterGridSchema>;

export const cellIssueSchema = z.object({
  index: z.number(),
  employeeId: z.string().optional(),
  employeeNumber: z.string().optional(),
  date: z.string(),
  message: z.string(),
});
export type CellIssue = z.infer<typeof cellIssueSchema>;

export const importPreviewSchema = z.object({
  total: z.number(),
  valid: z.number(),
  issues: z.array(cellIssueSchema),
});

export const rosterChangeSchema = z.object({
  id: z.string(),
  employee: person,
  peer: person.nullable(),
  date: z.string(),
  fromCode: z.string(),
  toCode: z.string(),
  reason: z.string(),
  status: z.string(),
  createdAt: z.string(),
  approval: approvalSchema.nullable(),
  awaitingMyConsent: z.boolean(),
  canCancel: z.boolean(),
});
export type RosterChange = z.infer<typeof rosterChangeSchema>;

export const holidaySchema = z.object({
  id: z.string(),
  date: z.string(),
  name: z.string(),
  kind: z.enum(["NATIONAL", "COLLECTIVE_LEAVE"]),
});
export type Holiday = z.infer<typeof holidaySchema>;

export const bulkResultSchema = z.array(
  z.object({ requestId: z.string(), status: z.string().optional(), error: z.string().optional() }),
);
