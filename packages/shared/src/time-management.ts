import { z } from "zod";

// Time Management (docs/features/time-management/design.md, D-067–D-072). File baru supaya enum lama di enums.ts
// (masih dipakai tim) tidak diubah; nama sengaja berbeda agar tidak bentrok di barrel index.ts.

// ── Approval (PLAN §5.2, D-068, D-069) ───────────────────────────────────────────
export const APPROVAL_SUBJECTS = [
  "LEAVE",
  "PERMIT",
  "ATTENDANCE_CORRECTION",
  "OVERTIME",
  "ATTENDANCE_DAY",
  "ROSTER_CHANGE",
  "ATTENDANCE_PUNCH",
  "ROSTER_EDIT",
] as const;
export const approvalSubjectSchema = z.enum(APPROVAL_SUBJECTS);
export type ApprovalSubject = z.infer<typeof approvalSubjectSchema>;
export const APPROVAL_SUBJECT_LABELS: Record<ApprovalSubject, string> = {
  LEAVE: "Cuti tahunan",
  PERMIT: "Izin / sakit",
  ATTENDANCE_CORRECTION: "Koreksi absensi",
  OVERTIME: "Lembur",
  ATTENDANCE_DAY: "Hari absen",
  ROSTER_CHANGE: "Perubahan jadwal",
  ATTENDANCE_PUNCH: "Absen masuk/pulang",
  ROSTER_EDIT: "Perubahan jadwal oleh HR",
};

export const APPROVAL_STEP_DECISIONS = ["PENDING", "APPROVED", "REJECTED"] as const;
export const approvalStepDecisionSchema = z.enum(APPROVAL_STEP_DECISIONS);
export type ApprovalStepDecision = z.infer<typeof approvalStepDecisionSchema>;

export const APPROVAL_REQUEST_STATUS_LABELS = {
  PENDING: "Menunggu",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan",
} as const;
export const APPROVAL_STEP_LABELS = { MANAGER: "Atasan", HR: "HR" } as const;
/** TM-D47: label langkah; tingkat atasan 2–3 diberi nomor (level 0/1 = "Atasan"). Kunci unik UI = kind + level. */
export function approvalStepLabel(step: { kind: "MANAGER" | "HR"; level: number }): string {
  if (step.kind === "HR") return APPROVAL_STEP_LABELS.HR;
  return step.level >= 2 ? `Atasan tingkat ${step.level}` : APPROVAL_STEP_LABELS.MANAGER;
}

/** Keputusan dari web: setujui / tolak (tolak wajib alasan; override langkah atasan wajib alasan). */
export const approvalDecisionBodySchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    note: z.string().trim().max(500).optional(),
  })
  .refine((body) => body.decision === "APPROVED" || (body.note?.length ?? 0) > 0, {
    message: "Alasan wajib diisi saat menolak.",
    path: ["note"],
  });
export type ApprovalDecisionBody = z.infer<typeof approvalDecisionBodySchema>;

export const MAX_BULK_DECISIONS = 200;
export const bulkApprovalDecisionBodySchema = z
  .object({
    requestIds: z.array(z.uuid()).min(1).max(MAX_BULK_DECISIONS),
    decision: z.enum(["APPROVED", "REJECTED"]),
    note: z.string().trim().max(500).optional(),
  })
  .refine((body) => body.decision === "APPROVED" || (body.note?.length ?? 0) > 0, {
    message: "Alasan wajib diisi saat menolak.",
    path: ["note"],
  });
export type BulkApprovalDecisionBody = z.infer<typeof bulkApprovalDecisionBodySchema>;

// ── Kalender libur (D-072) ───────────────────────────────────────────────────────
export const HOLIDAY_KINDS = ["NATIONAL", "COLLECTIVE_LEAVE"] as const;
export const holidayKindSchema = z.enum(HOLIDAY_KINDS);
export type HolidayKind = z.infer<typeof holidayKindSchema>;
export const HOLIDAY_KIND_LABELS: Record<HolidayKind, string> = {
  NATIONAL: "Tanggal merah",
  COLLECTIVE_LEAVE: "Cuti bersama",
};

const isoDate = z.iso.date();
export const holidayInputSchema = z.object({
  date: isoDate,
  name: z.string().trim().min(2).max(120),
  kind: holidayKindSchema,
});
export type HolidayInput = z.infer<typeof holidayInputSchema>;

// ── Pengaturan Time Management ───────────────────────────────────────────────────
/** Satu kunci `attendance` di tabel time_settings; nilai bawaan dipakai bila belum diatur. */
/** Zona waktu jam shift (site Kalimantan Selatan = WITA). Logika harian lain tetap Asia/Jakarta (PROMPT §4). */
export const SHIFT_TIMEZONES = ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"] as const;
export const SHIFT_TIMEZONE_LABELS: Record<(typeof SHIFT_TIMEZONES)[number], string> = {
  "Asia/Jakarta": "WIB (UTC+7)",
  "Asia/Makassar": "WITA (UTC+8)",
  "Asia/Jayapura": "WIT (UTC+9)",
};

export const timeSettingsSchema = z.object({
  /** Zona waktu tempat jam shift berlaku. */
  timezone: z.enum(SHIFT_TIMEZONES),
  /** Akurasi GPS di atas ini (meter) → label LOW_ACCURACY (D-070). */
  gpsAccuracyMaxM: z.number().int().min(10).max(1000),
  /** Retensi file selfie (bulan) sebelum dihapus cron purge-selfies (D-013, D-067). */
  selfieRetentionMonths: z.number().int().min(1).max(36),
  /** Batas hari keputusan approval hari absen sebelum pengingat (OD-15, usulan H+2). */
  approvalDueDays: z.number().int().min(1).max(14),
  /** Lama roster dibangkitkan ke depan dari pola (hari). */
  rosterHorizonDays: z.number().int().min(14).max(370),
  /** TM-D12: Clock Out normal dibuka sekian menit sebelum jam pulang; lebih awal = pulang cepat (wajib alasan). */
  checkOutEarlyMin: z.number().int().min(0).max(240),
  /** TM-D13: jeda minimal dari Clock Out ke Clock In berikutnya (jam); kurang → label SHORT_REST + alasan. */
  minRestHours: z.number().int().min(0).max(24),
  /**
   * TM-D26: wajib absen datang & pulang. Menyala → absen pulang bebas s.d. 24:00 tanggal jam pulang
   * (tanpa batas jam pulang + 30 menit); lewat itu tanpa absen pulang → Alpha (bisa dikoreksi s.d. H+3).
   * Mati → perilaku lama (D-070: NO_CHECKOUT + approval, Alpha saat tutup periode).
   */
  requireCheckOut: z.boolean().default(true),
  /**
   * TM-D26: jatah absen pulang di luar lokasi kantor per bulan yang langsung disetujui (tetap wajib alasan
   * + peringatan). Lewat jatah → approval Atasan + HR seperti biasa. 0 = selalu perlu persetujuan.
   */
  freeOutsideCheckOutsPerMonth: z.number().int().min(0).max(31).default(2),
  /**
   * TM-D40: kuota lapor cepat "Saya tidak masuk" per bulan (bulan tanggal absen pertama). Laporan yang
   * dibatalkan tetap dihitung. 0 = fitur lapor cepat mati.
   */
  quickReportsPerMonth: z.number().int().min(0).max(31).default(2),
  /**
   * TM-D73 (4): kewajiban foto lokasi cuti (jenis ber-`requiresLocationPhoto`). Mati (bawaan, sampai app HP
   * siap) → foto opsional, status tetap tampil, tanpa pengingat/notifikasi HR, tanpa penolakan 422.
   */
  leaveLocationPhotoRequired: z.boolean().default(false),
});
export type TimeSettings = z.infer<typeof timeSettingsSchema>;
export const DEFAULT_TIME_SETTINGS: TimeSettings = {
  timezone: "Asia/Makassar",
  gpsAccuracyMaxM: 100,
  selfieRetentionMonths: 12,
  approvalDueDays: 2,
  rosterHorizonDays: 92,
  checkOutEarlyMin: 30,
  minRestHours: 8,
  requireCheckOut: true,
  freeOutsideCheckOutsPerMonth: 2,
  quickReportsPerMonth: 2,
  leaveLocationPhotoRequired: false,
};

// ── Roster tambang (D-069) ───────────────────────────────────────────────────────
export const OFF_CODE = "OFF";
const shiftCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,10}$/, "Kode shift 1–10 huruf/angka")
  .refine((code) => code !== OFF_CODE, "OFF dipakai untuk hari libur jadwal")
  // TM-D28: "TO" = hari time off roster (lihat work-roster.ts).
  .refine((code) => code !== "TO", "TO dipakai untuk hari time off roster");
const minuteOfDay = z.number().int().min(0).max(1439);
const minutes = (max: number) => z.number().int().min(0).max(max);

export const shiftInputSchema = z.object({
  companyId: z.uuid(),
  code: shiftCode,
  name: z.string().trim().min(1).max(80),
  startMinute: minuteOfDay,
  endMinute: minuteOfDay,
  /** TM-D13: mulai setelah tengah malam tanggal roster (shift 3). */
  startsNextDay: z.boolean().default(false),
  checkInOpenMin: minutes(720),
  lateToleranceMin: minutes(240),
  earlyLeaveToleranceMin: minutes(240),
  checkOutCloseMin: minutes(720),
  /** TM-D7: jatah istirahat (menit) & istirahat dibayar (termasuk jam kerja, mis. JT). */
  breakMin: minutes(240).default(0),
  breakPaid: z.boolean().default(false),
  /** TM-D12: Mulai istirahat hanya di jendela ini (keduanya diisi atau keduanya kosong). */
  breakStartMinute: minuteOfDay.nullable().default(null),
  breakEndMinute: minuteOfDay.nullable().default(null),
  /** TM-D6: menit terakhir shift yang merupakan lembur rutin (JT: 60). */
  regularOvertimeMin: minutes(600).default(0),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
});
export type ShiftInput = z.infer<typeof shiftInputSchema>;

/** Kode langkah pola: kode shift atau OFF. */
export const rosterStepSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,10}$/);
export const rosterPatternInputSchema = z.object({
  companyId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  steps: z.array(rosterStepSchema).min(1).max(400),
});
export type RosterPatternInput = z.infer<typeof rosterPatternInputSchema>;

/** "10/4" → D×10 + OFF×4 (bantuan isi pola di UI). */
export function expandRosterShorthand(work: number, off: number, workCode = "D"): string[] {
  return [...Array(work).fill(workCode), ...Array(off).fill(OFF_CODE)];
}

export const crewInputSchema = z.object({
  companyId: z.uuid(),
  workLocationId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  patternId: z.uuid(),
  cycleStartDate: isoDate,
});
export type CrewInput = z.infer<typeof crewInputSchema>;

export const crewMembersInputSchema = z.object({
  /** Karyawan anggota crew mulai tanggal ini (anggota lain di crew yang tidak ada di daftar diakhiri). */
  employeeIds: z.array(z.uuid()).max(500),
  effectiveDate: isoDate,
});
export type CrewMembersInput = z.infer<typeof crewMembersInputSchema>;

/**
 * TM-D1: lokasi absen per karyawan (diatur SA + HR PT). Prioritas site absen:
 * ANYWHERE (bebas lokasi, PLAN §5.4) → LOCATION (lokasi absen khusus) → DEFAULT (lokasi crew → lokasi kerja).
 */
export const ATTENDANCE_LOCATION_MODES = ["DEFAULT", "LOCATION", "ANYWHERE"] as const;
export type AttendanceLocationMode = (typeof ATTENDANCE_LOCATION_MODES)[number];
export const ATTENDANCE_LOCATION_MODE_LABELS: Record<AttendanceLocationMode, string> = {
  DEFAULT: "Bawaan (crew / lokasi kerja)",
  LOCATION: "Lokasi absen khusus",
  ANYWHERE: "Bebas lokasi",
};

/** Asal site absen yang berlaku untuk seorang karyawan (ditampilkan di tabel & aplikasi HP). */
export const ATTENDANCE_LOCATION_SOURCES = [
  "ANYWHERE",
  "CUSTOM",
  "CREW",
  "EMPLOYEE",
  "NONE",
] as const;
export type AttendanceLocationSource = (typeof ATTENDANCE_LOCATION_SOURCES)[number];
export const ATTENDANCE_LOCATION_SOURCE_LABELS: Record<AttendanceLocationSource, string> = {
  ANYWHERE: "Bebas lokasi",
  CUSTOM: "Lokasi khusus",
  CREW: "Lokasi crew",
  EMPLOYEE: "Lokasi kerja karyawan",
  NONE: "Belum ada lokasi",
};

export const attendanceLocationInputSchema = z
  .object({
    employeeIds: z.array(z.uuid()).min(1, "Pilih minimal 1 karyawan").max(500),
    mode: z.enum(ATTENDANCE_LOCATION_MODES),
    workLocationId: z.uuid().nullish(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === "LOCATION" && !value.workLocationId) {
      ctx.addIssue({ code: "custom", path: ["workLocationId"], message: "Pilih lokasi absen" });
    }
    if (value.mode !== "LOCATION" && value.workLocationId) {
      ctx.addIssue({
        code: "custom",
        path: ["workLocationId"],
        message: "Lokasi hanya untuk mode lokasi absen khusus",
      });
    }
  });
export type AttendanceLocationInput = z.infer<typeof attendanceLocationInputSchema>;

export const ROSTER_SOURCES = ["PATTERN", "MANUAL", "IMPORT", "CHANGE"] as const;
export type RosterSource = (typeof ROSTER_SOURCES)[number];
export const ROSTER_SOURCE_LABELS: Record<RosterSource, string> = {
  PATTERN: "Pola",
  MANUAL: "Diubah manual",
  IMPORT: "Import",
  CHANGE: "Perubahan disetujui",
};

export const rosterMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Format YYYY-MM");

/** Edit sel grid: code = kode shift atau OFF; null = hapus hari roster. */
export const rosterCellsInputSchema = z.object({
  companyId: z.uuid(),
  cells: z
    .array(z.object({ employeeId: z.uuid(), date: isoDate, code: rosterStepSchema.nullable() }))
    .min(1)
    .max(5000),
});
export type RosterCellsInput = z.infer<typeof rosterCellsInputSchema>;

/** Import roster (OD-13: format menyusul): baris hasil pemetaan di browser — NIP, tanggal, kode. */
export const rosterImportInputSchema = z.object({
  companyId: z.uuid(),
  rows: z
    .array(
      z.object({
        employeeNumber: z.string().trim().min(1).max(30),
        date: isoDate,
        code: rosterStepSchema,
      }),
    )
    .min(1)
    .max(20000),
});
export type RosterImportInput = z.infer<typeof rosterImportInputSchema>;

export const ROSTER_CHANGE_STATUSES = [
  "AWAITING_PEER",
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
] as const;
export type RosterChangeStatus = (typeof ROSTER_CHANGE_STATUSES)[number];
export const ROSTER_CHANGE_STATUS_LABELS: Record<RosterChangeStatus, string> = {
  AWAITING_PEER: "Menunggu rekan",
  PENDING: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan",
};

/** Ubah shift satu tanggal (toCode) ATAU tukar dengan rekan pada tanggal yang sama (peerEmployeeId). */
export const rosterChangeInputSchema = z
  .object({
    employeeId: z.uuid().optional(),
    date: isoDate,
    toCode: rosterStepSchema.optional(),
    peerEmployeeId: z.uuid().optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .refine((v) => (v.toCode !== undefined) !== (v.peerEmployeeId !== undefined), {
    message: "Isi salah satu: shift tujuan atau rekan yang ditukar.",
    path: ["toCode"],
  });
export type RosterChangeInput = z.infer<typeof rosterChangeInputSchema>;

// ── Absen PWA (D-067, D-070) ─────────────────────────────────────────────────────
export const ATTENDANCE_LABELS = [
  "OUTSIDE_ROSTER",
  "NO_ROSTER",
  "OUTSIDE_RADIUS",
  "LOW_ACCURACY",
  "OTHER_LOCATION",
  "LATE",
  "EARLY_LEAVE",
  "NO_CHECKOUT",
  "CORRECTED",
  "MANUAL",
  // TM-D3: hari kerja roster tanpa absen sama sekali → Alpha (penanda tetap ada walau dikoreksi).
  "NO_ATTENDANCE",
  // TM-D7: istirahat lebih dari jatah / tidak absen istirahat di lokasi wajib (peringatan, tidak memblokir).
  "BREAK_OVER",
  "NO_BREAK_PUNCH",
  // TM-D6: lembur rutin shift dijalani kurang dari jadwal (dibayar riil).
  "REGULAR_OT_SHORT",
  // TM-D9: cuti/izin disetujui setelah periode absensi hari itu ditutup (rekap periode berubah).
  "LEAVE_AFTER_CLOSE",
  // MOB-D3: app Android melaporkan lokasi palsu (mock). Ditandai, tidak diblokir; tanpa wajib alasan.
  "MOCK_LOCATION",
  // TM-D13: jeda dari Clock Out shift sebelumnya kurang dari pengaturan (bawaan 8 jam). Ditandai, alasan wajib.
  "SHORT_REST",
  // TM-D26: hanya absen datang sampai 24:00 tanggal jam pulang → Alpha (bisa dikoreksi s.d. H+3).
  "NO_CHECKOUT_ALPHA",
  // TM-D29 (dicabut 2026-11-24): label punch absen mandiri lama — dipertahankan agar data yang sudah
  // tercatat tetap tampil. Tidak ada lagi yang menulis label ini.
  "SELF_REPORT",
  "GALLERY_PHOTO",
  // TM-D55: lapor cepat ditolak → hari dicatat cuti berlabel konsekuensi (TM-D43), bukan Alpha.
  "LEAVE_ANNUAL_CUT",
  "LEAVE_UNPAID",
  // TM-D38: hari dilaporkan "Saya tidak masuk", belum ada alasan (label tampilan; bukan Alpha).
  "AWAITING_REASON",
  // TM-D97: cuti bersama dipotong cron karena tidak masuk & tidak mengajukan (maks 20 karakter, VarChar).
  "LEAVE_NO_REQUEST",
] as const;
export type AttendanceLabel = (typeof ATTENDANCE_LABELS)[number];
export const ATTENDANCE_LABEL_TEXT: Record<AttendanceLabel, string> = {
  OUTSIDE_ROSTER: "Di luar jadwal",
  NO_ROSTER: "Tanpa jadwal",
  OUTSIDE_RADIUS: "Di luar radius lokasi",
  LOW_ACCURACY: "Akurasi GPS rendah",
  OTHER_LOCATION: "Di lokasi lain",
  LATE: "Telat",
  EARLY_LEAVE: "Pulang cepat",
  NO_CHECKOUT: "Tidak absen pulang",
  CORRECTED: "Dikoreksi",
  MANUAL: "Input manual HR",
  NO_ATTENDANCE: "Tidak absen",
  BREAK_OVER: "Istirahat lebih",
  NO_BREAK_PUNCH: "Tanpa absen istirahat",
  REGULAR_OT_SHORT: "Lembur rutin kurang",
  LEAVE_AFTER_CLOSE: "Cuti disetujui setelah tutup periode",
  MOCK_LOCATION: "Lokasi palsu terdeteksi",
  SHORT_REST: "Jeda antarshift kurang",
  NO_CHECKOUT_ALPHA: "Alpha: tidak absen pulang",
  SELF_REPORT: "Absen mandiri", // TM-D29
  GALLERY_PHOTO: "Foto galeri", // TM-D29
  LEAVE_ANNUAL_CUT: "Potong cuti",
  LEAVE_UNPAID: "Tanpa upah",
  AWAITING_REASON: "Menunggu alasan",
  LEAVE_NO_REQUEST: "Cuti bersama tanpa pengajuan",
};

/**
 * Alpha yang masih boleh dikoreksi / diisi manual dalam batas waktu (s.d. H+3, periode belum ditutup):
 * TM-D3 tanpa absen sama sekali, TM-D26 hanya absen datang. Alpha hasil tutup periode tidak termasuk.
 */
export const CORRECTABLE_ALPHA_LABELS: readonly AttendanceLabel[] = [
  "NO_ATTENDANCE",
  "NO_CHECKOUT_ALPHA",
];
export const isCorrectableAlpha = (day: { status: string; labels: readonly string[] }) =>
  day.status === "ALPHA" &&
  day.labels.some((l) => (CORRECTABLE_ALPHA_LABELS as readonly string[]).includes(l));

/**
 * Label yang tidak mewajibkan alasan dari karyawan (penanda untuk approver saja). TM-D25: + Akurasi GPS rendah.
 * Lembur hari libur ber-SPL tidak berlabel Di luar jadwal roster (`applyOrder`), jadi juga tanpa wajib alasan.
 */
export const LABELS_WITHOUT_REASON: readonly AttendanceLabel[] = [
  "MOCK_LOCATION",
  "LOW_ACCURACY",
  // TM-D29 (dicabut): penanda data absen mandiri lama, bukan pelanggaran → tanpa wajib alasan.
  "SELF_REPORT",
  "GALLERY_PHOTO",
];

/**
 * MOB-D6: target notifikasi Time Management untuk app mobile (layar yang dibuka saat notifikasi diketuk).
 * `id`: ATTENDANCE_TODAY/ATTENDANCE_DATE/APPROVAL_QUEUE = tanggal YYYY-MM-DD; lainnya = id entitas.
 */
export const TM_NOTIFICATION_TARGETS = [
  "ATTENDANCE_TODAY",
  "ATTENDANCE_DATE",
  "ATTENDANCE_DAY",
  "CORRECTION",
  "LEAVE_REQUEST",
  "OVERTIME",
  "APPROVAL_QUEUE",
  // TM-D13 Fase C: jadwal berubah → layar Roster Saya (id = tanggal YYYY-MM-DD pertama yang berubah).
  "ROSTER",
  // TM-D24 (app): pengajuan perubahan jadwal oleh HR menunggu keputusan → detail (id = id pengajuan).
  "ROSTER_EDIT",
  // TM-D57 (aditif): lapor cepat — laporan baru & pengingat hari ke-5 "Menunggu alasan" → detail laporan
  // (id = id laporan). Notifikasi tentang pengajuan hasil laporan tetap LEAVE_REQUEST.
  "LEAVE_REPORT",
] as const;
export type TmNotificationTarget = (typeof TM_NOTIFICATION_TARGETS)[number];

/** MOB-D3: kanal absen — APP (Android, kirim X-App-Version) atau PWA (web /absen). */
export const PUNCH_CHANNELS = ["APP", "PWA"] as const;
export type PunchChannel = (typeof PUNCH_CHANNELS)[number];

export const ATTENDANCE_DAY_STATUSES = [
  "OPEN",
  "PENDING",
  "APPROVED",
  "REJECTED",
  "ALPHA",
  "LEAVE",
] as const;
export type AttendanceDayStatus = (typeof ATTENDANCE_DAY_STATUSES)[number];
export const ATTENDANCE_DAY_STATUS_LABELS: Record<AttendanceDayStatus, string> = {
  OPEN: "Belum absen pulang",
  PENDING: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  ALPHA: "Alpha",
  LEAVE: "Cuti/izin/sakit",
};

/** Absen masuk/pulang (+ TM-D7 mulai/selesai istirahat; sekali per hari, geofence + selfie). */
export const PUNCH_KINDS = ["IN", "OUT", "BREAK_START", "BREAK_END"] as const;
export type PunchKind = (typeof PUNCH_KINDS)[number];
/** Absen yang menentukan hari & butuh approval (D-073); istirahat hanya bukti. */
export const CLOCK_KINDS = ["IN", "OUT"] as const;
export type ClockKind = (typeof CLOCK_KINDS)[number];
export const PUNCH_KIND_LABELS: Record<PunchKind, string> = {
  IN: "Clock In",
  OUT: "Clock Out",
  BREAK_START: "Mulai istirahat",
  BREAK_END: "Selesai istirahat",
};

/** Selfie dikompres di browser (± 200 KB); batas server 1 MB. */
export const SELFIE_MAX_BYTES = 1024 * 1024;
export const SELFIE_CONTENT_TYPES = ["image/jpeg", "image/webp"] as const;

const coordinate = {
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
};
export const punchLocationSchema = z.object({
  ...coordinate,
  accuracyM: z.number().min(0).max(100_000),
  /** MOB-D3: app melaporkan lokasi palsu (Android `isMock`); PWA tidak bisa mendeteksi. */
  isMock: z.boolean().optional(),
});
export const punchPrecheckSchema = punchLocationSchema.extend({
  kind: z.enum(PUNCH_KINDS),
  /** TM-D12: Clock In di hari OFF roster hanya lewat tombol "Lembur hari libur". */
  offDayOvertime: z.boolean().optional(),
});
export type PunchPrecheckInput = z.infer<typeof punchPrecheckSchema>;
export const selfieUploadInputSchema = z.object({ contentType: z.enum(SELFIE_CONTENT_TYPES) });
export const punchInputSchema = punchPrecheckSchema.extend({
  selfiePath: z.string().min(10).max(300),
  reason: z.string().trim().max(500).optional(),
  /** Ketinggian GPS (m dpl) bila perangkat menyediakan. */
  altitudeM: z.number().min(-500).max(9000).nullable().optional(),
  /** Karyawan sudah melihat peringatan "salah pencet?" (D-073) dan tetap melanjutkan. */
  confirmed: z.boolean().optional(),
});

/** D-073: peringatan kemungkinan salah memilih Clock In / Clock Out (dibandingkan jadwal pulang). */
export const PUNCH_SUSPICIONS = ["OUT_BEFORE_END", "IN_AFTER_END", "IN_WHILE_OPEN"] as const;
export type PunchSuspicion = (typeof PUNCH_SUSPICIONS)[number];

export const PUNCH_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type PunchStatus = (typeof PUNCH_STATUSES)[number];
/** Batas karyawan membatalkan absennya sendiri (salah pencet) selama belum diputuskan. */
export const PUNCH_CANCEL_WINDOW_MIN = 15;

/** D-073: autentikasi manual oleh HR/SA — masukkan/perbaiki jam absen masuk atau pulang. */
export const manualPunchInputSchema = z.object({
  employeeId: z.uuid(),
  workDate: isoDate,
  kind: z.enum(CLOCK_KINDS),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format jam HH:mm"),
  reason: z.string().trim().min(5, "Tulis alasan minimal 5 karakter").max(500),
  /** Lokasi absen yang dipilih HR untuk input manual (opsional; tanpa ini absen manual tanpa lokasi). */
  workLocationId: z.uuid().nullish(),
});
export type ManualPunchInput = z.infer<typeof manualPunchInputSchema>;
export type PunchInput = z.infer<typeof punchInputSchema>;

// ── Cuti, izin, sakit (D-072) ────────────────────────────────────────────────────
// Nama sengaja `LEAVE_CATEGORIES` (bukan leaveKind di enums.ts yang masih dipakai tim).
export const LEAVE_CATEGORIES = ["ANNUAL", "PERMIT", "SICK"] as const;
export const leaveCategorySchema = z.enum(LEAVE_CATEGORIES);
export type LeaveCategory = z.infer<typeof leaveCategorySchema>;
export const LEAVE_CATEGORY_LABELS: Record<LeaveCategory, string> = {
  ANNUAL: "Cuti tahunan",
  PERMIT: "Izin",
  SICK: "Sakit",
};

export const LEAVE_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type LeaveRequestStatus = (typeof LEAVE_REQUEST_STATUSES)[number];
export const LEAVE_REQUEST_STATUS_LABELS: Record<LeaveRequestStatus, string> = {
  PENDING: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan",
};

export const LEAVE_LEDGER_KINDS = [
  "GRANT",
  "HOLD",
  "RELEASE",
  "USE",
  "COLLECTIVE",
  "EXPIRE",
  "SETTLE",
  "ADJUST",
] as const;
export type LeaveLedgerKind = (typeof LEAVE_LEDGER_KINDS)[number];
export const LEAVE_LEDGER_KIND_LABELS: Record<LeaveLedgerKind, string> = {
  GRANT: "Jatah tahunan",
  HOLD: "Ditahan (pengajuan)",
  RELEASE: "Tahanan dilepas",
  USE: "Terpakai",
  COLLECTIVE: "Cuti bersama (tidak masuk)",
  EXPIRE: "Sisa hangus",
  SETTLE: "Pelunasan hutang",
  ADJUST: "Penyesuaian",
};

/** Kuota penuh bawaan Master Cuti (§7.2). */
export const DEFAULT_ANNUAL_QUOTA = 12;
/**
 * TM-D104/TM-D108: SATU saklar aturan sisa cuti. true = sisa jatah tahun lalu masih dipakai (lebih dulu)
 * s.d. 31 Maret tahun berikutnya lalu hangus 1 April (D-072). false = kembali ke TM-D9: sisa hangus
 * 31 Desember tahunnya, seluruh hari pengajuan dibebankan ke tahun hari pertama. Membalik TM-D104 = ubah
 * nilai ini saja (semua cabang api/web membacanya lewat helper di bawah).
 */
export const LEAVE_CARRY_UNTIL_MARCH = true;
/** Batas pemakaian sisa tahun lalu (MM-DD) bila `LEAVE_CARRY_UNTIL_MARCH`. */
export const LEAVE_CARRY_UNTIL = "03-31";

/** Tanggal terakhir saldo tahun jatah `year` masih bisa dipakai (YYYY-MM-DD). */
export const leaveBalanceLastDay = (year: number, carry = LEAVE_CARRY_UNTIL_MARCH) =>
  carry ? `${year + 1}-${LEAVE_CARRY_UNTIL}` : `${year}-12-31`;
/** Saldo tahun jatah `year` sudah hangus pada `today` (YYYY-MM-DD)? */
export const isLeaveYearExpired = (year: number, today: string, carry = LEAVE_CARRY_UNTIL_MARCH) =>
  today > leaveBalanceLastDay(year, carry);
/** MM-DD mulai cron menghanguskan sisa tahun lalu (hari setelah `leaveBalanceLastDay`). */
export const leaveExpireFrom = (carry = LEAVE_CARRY_UNTIL_MARCH) => (carry ? "04-01" : "01-01");

/**
 * TM-D50 (ratifikasi pemilik projek via Oatse 2026-12-01): hutang cuti baru tidak dibolehkan. Pengajuan
 * yang memotong cuti tahunan (cuti tahunan / kelebihan izin TM-D4) melebihi saldo tersedia (termasuk
 * tahanan) ditolak 422 dengan `details[0].reason` ini.
 */
export const LEAVE_BALANCE_INSUFFICIENT = "ANNUAL_BALANCE_INSUFFICIENT";

/** Hari yang tidak tertutup saldo: pemotongan − max(0, saldo tersedia). */
export const annualShortfall = (chargedDays: number, available: number) =>
  Math.max(0, chargedDays - Math.max(0, available));

const balanceLabel = (available: number) =>
  available < 0 ? `${available} hari (hutang)` : `${available} hari`;

/** Pesan pengguna saat saldo cuti tahunan tidak cukup (API & web memakai teks yang sama). */
export function leaveShortfallMessage(input: {
  category: string;
  year: number;
  available: number;
  /** Hari yang memotong cuti tahunan. */
  required: number;
  /** Izin: jatah hari per pengajuan (kelebihannya memotong cuti tahunan). */
  maxDaysPerRequest?: number | null;
  /** Nama jenis (dipakai untuk izin tanpa jatah, mis. "Izin keluar kota"). */
  typeName?: string;
  /** TM-D104: tahun sisa lalu yang ikut dipakai (< `year`) → saldo disebut "2025 + 2026". */
  fromYear?: number;
}): string {
  const sisa = balanceLabel(input.available);
  const tahun =
    input.fromYear !== undefined && input.fromYear < input.year
      ? `${input.fromYear} + ${input.year}`
      : `${input.year}`;
  // TM-D67: izin dengan jatah 0 (mis. Izin keluar kota) — seluruh harinya memotong cuti tahunan.
  if (input.category === "PERMIT" && input.maxDaysPerRequest === 0) {
    return `${input.typeName ?? "Izin ini"} memotong cuti tahunan untuk seluruh harinya (${input.required} hari), tetapi sisa saldo ${tahun} hanya ${sisa}.`;
  }
  if (input.category === "PERMIT" && input.maxDaysPerRequest != null) {
    return `Izin melebihi jatah ${input.maxDaysPerRequest} hari; kelebihan ${input.required} hari memotong cuti tahunan, tetapi sisa saldo ${tahun} hanya ${sisa}.`;
  }
  return `Saldo cuti tahunan ${tahun} tidak cukup: sisa ${sisa}, dibutuhkan ${input.required} hari. Kurangi jumlah hari atau pilih jenis lain.`;
}

/** TM-D9: pengajuan yang ditolak boleh diajukan ulang dalam 6 bulan sejak penolakan pertama. */
export const LEAVE_RESUBMIT_MONTHS = 6;
/** Batas akhir pengajuan ulang: tanggal penolakan + 6 bulan kalender (akhir bulan dijepit). */
export function leaveResubmitDeadline(rejectedOn: string): string {
  const [y, m, d] = rejectedOn.split("-").map(Number) as [number, number, number];
  const total = m - 1 + LEAVE_RESUBMIT_MONTHS;
  const year = y + Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export const leaveTypeInputSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,20}$/, "Kode 2–20 huruf/angka/garis bawah"),
  name: z.string().trim().min(2).max(80),
  category: leaveCategorySchema,
  /** TM-D67: 0 = izin tanpa jatah — seluruh harinya memotong cuti tahunan (mis. Izin keluar kota). */
  maxDaysPerRequest: z.number().int().min(0).max(365).nullable(),
  documentRequiredAfterDays: z.number().int().min(0).max(365).nullable(),
  /** Keterangan kapan izin ini dipakai (tampil di form karyawan). */
  description: z.string().trim().max(300).nullish(),
  /** Berkas yang diperlukan, mis. "Surat keterangan dokter". Wajib/opsional tetap dari documentRequiredAfterDays. */
  documentLabel: z.string().trim().max(120).nullish(),
  /** TM-D66: wajib foto lokasi selama masa cuti. Tidak dikirim (klien lama) → nilai tersimpan dipertahankan. */
  requiresLocationPhoto: z.boolean().optional(),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
export type LeaveTypeInput = z.infer<typeof leaveTypeInputSchema>;

export const leaveYearInputSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  quota: z.number().int().min(0).max(60),
  isActive: z.boolean(),
});
export type LeaveYearInput = z.infer<typeof leaveYearInputSchema>;

// ── Foto lokasi cuti (TM-D66–D73) ────────────────────────────────────────────────
/** TM-D70: kamera langsung (tanpa galeri) dikompres seperti selfie absen; batas server 1 MB. */
export const LEAVE_LOCATION_PHOTO_MAX_BYTES = SELFIE_MAX_BYTES;
export const LEAVE_LOCATION_PHOTO_TYPES = SELFIE_CONTENT_TYPES;
export const leaveLocationPhotoUploadSchema = z.object({
  contentType: z.enum(LEAVE_LOCATION_PHOTO_TYPES),
});
/** Foto lokasi + GPS dari perangkat. Waktu foto selalu waktu SERVER (TM-D70), tidak dikirim klien. */
export const leaveLocationPhotoInputSchema = z.object({
  photoPath: z.string().min(10).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(100_000),
  altitudeM: z.number().min(-500).max(9000).nullable().optional(),
  /** MOB-D3: app melaporkan lokasi palsu (Android `isMock`); PWA tidak bisa mendeteksi. */
  isMock: z.boolean().optional(),
});
export type LeaveLocationPhotoInput = z.infer<typeof leaveLocationPhotoInputSchema>;
/** TM-D69: status bukti lokasi — Belum / Ada / Tidak ada (NOT_APPLICABLE = tidak ditampilkan). */
export const LEAVE_LOCATION_STATUSES = ["NOT_APPLICABLE", "PENDING", "PRESENT", "MISSING"] as const;
export type LeaveLocationStatus = (typeof LEAVE_LOCATION_STATUSES)[number];
export const LEAVE_LOCATION_STATUS_LABELS: Record<LeaveLocationStatus, string> = {
  NOT_APPLICABLE: "—",
  PENDING: "Belum",
  PRESENT: "Ada",
  MISSING: "Tidak ada",
};
/** TM-OD4 b: 422 `details[0].reason` saat pengajuan di dalam masa cuti tanpa foto lokasi (saklar menyala). */
export const LEAVE_LOCATION_PHOTO_REQUIRED = "LOCATION_PHOTO_REQUIRED";
/**
 * TM-D93/D94: jenis "Cuti bersama" (dibuat otomatis, dikenali lewat kode) — hanya untuk hari kalender
 * COLLECTIVE_LEAVE, tanpa lampiran & foto, alasan bawaan `Cuti bersama: {nama hari}`, saldo boleh minus.
 */
export const LEAVE_COLLECTIVE_TYPE_CODE = "CUTI_BERSAMA";
/** TM-D94: 422 `details[0].reason` bila ada hari terhitung yang bukan cuti bersama. */
export const LEAVE_NOT_COLLECTIVE_DAY = "LEAVE_NOT_COLLECTIVE_DAY";

export const leaveRequestInputSchema = z
  .object({
    leaveTypeId: z.uuid(),
    startDate: isoDate,
    endDate: isoDate,
    /** TM-D94: opsional hanya untuk Cuti bersama (diisi server); jenis lain tanpa alasan → 400 `reason`. */
    reason: z.string().trim().min(3).max(500).optional(),
    attachmentPath: z.string().min(10).max(300).optional(),
    /** TM-D9: pengajuan ulang dari pengajuan yang ditolak (≤ 6 bulan, hanya tanggal ke depan). */
    resubmitOfId: z.uuid().optional(),
    /** TM-D68: foto lokasi langsung saat mengajukan di dalam masa cuti (opsional). */
    locationPhoto: leaveLocationPhotoInputSchema.optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
    path: ["endDate"],
  });
export type LeaveRequestInput = z.infer<typeof leaveRequestInputSchema>;

// ── Draf pengajuan cuti (TM-D79, TM-D81–D84) ─────────────────────────
/** TM-D82: maks draf per karyawan; kedaluwarsa = min(diubah + 30 hari, mulai + 7 hari). */
export const LEAVE_DRAFT_MAX = 10;
export const LEAVE_DRAFT_TTL_DAYS = 30;
export const LEAVE_DRAFT_AFTER_START_DAYS = 7;
/** Kode `details[].reason` (422) / pesan web. */
export const LEAVE_DRAFT_LIMIT = "LEAVE_DRAFT_LIMIT";
export const LEAVE_DRAFT_INCOMPLETE = "LEAVE_DRAFT_INCOMPLETE";

/** TM-D81: draf boleh setengah jadi; foto lokasi TIDAK PERNAH disimpan di draf. */
export const leaveDraftInputSchema = z
  .object({
    leaveTypeId: z.uuid().nullish(),
    startDate: isoDate.nullish(),
    endDate: isoDate.nullish(),
    reason: z.string().trim().max(500).nullish(),
    attachmentPath: z.string().min(10).max(300).nullish(),
    resubmitOfId: z.uuid().nullish(),
  })
  .strict()
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
    message: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
    path: ["endDate"],
  });
export type LeaveDraftInput = z.infer<typeof leaveDraftInputSchema>;

// ── Lapor cepat "Saya tidak masuk" (TM-D38–D45, TM-D55–D56) ─────────────────────
/** TM-D39: lapor paling lambat sekian hari setelah hari absen pertama. */
export const QUICK_REPORT_WINDOW_DAYS = 7;
/** TM-D39: satu laporan mencakup paling banyak sekian hari kalender (dan hari kerja). */
export const QUICK_REPORT_MAX_DAYS = 7;
/** TM-D41: pengingat hari ke-5 sejak laporan dibuat. */
export const QUICK_REPORT_REMINDER_DAYS = 5;
/** TM-D41: keputusan otomatis hari ke-7 sejak laporan dibuat. */
export const QUICK_REPORT_AUTO_DAYS = 7;
/** TM-D44: lonceng per pengajuan per hari, dan jarak minimal (menit). */
export const LEAVE_NUDGES_PER_DAY = 2;
export const LEAVE_NUDGE_GAP_MINUTES = 60;
/** TM-D43: penolak boleh mengubah konsekuensi sekian jam setelah menolak (HR PT / SA kapan saja). */
export const REJECT_CONSEQUENCE_REJECTER_HOURS = 24;

export const LEAVE_REPORT_STATUSES = [
  "AWAITING_REASON",
  "COMPLETED",
  "AUTO_DECIDED",
  "CANCELLED",
] as const;
export type LeaveReportStatus = (typeof LEAVE_REPORT_STATUSES)[number];
export const LEAVE_REPORT_STATUS_LABELS: Record<LeaveReportStatus, string> = {
  AWAITING_REASON: "Menunggu alasan",
  COMPLETED: "Dilengkapi",
  AUTO_DECIDED: "Diputus otomatis",
  CANCELLED: "Dibatalkan",
};

export const LEAVE_REJECT_CONSEQUENCES = ["ANNUAL", "UNPAID"] as const;
export type LeaveRejectConsequence = (typeof LEAVE_REJECT_CONSEQUENCES)[number];
export const LEAVE_REJECT_CONSEQUENCE_LABELS: Record<LeaveRejectConsequence, string> = {
  ANNUAL: "Potong cuti",
  UNPAID: "Tanpa upah",
};

/** TM-D38: lapor tanpa jenis (jenis draf opsional, TM-D42). */
export const leaveReportInputSchema = z
  .object({ startDate: isoDate, endDate: isoDate, leaveTypeId: z.uuid().optional() })
  .refine((v) => v.endDate >= v.startDate, {
    message: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
    path: ["endDate"],
  });
export type LeaveReportInput = z.infer<typeof leaveReportInputSchema>;

/** TM-D38/D56: melengkapi laporan → pengajuan cuti/izin/sakit biasa. */
export const leaveReportCompleteSchema = z.object({
  leaveTypeId: z.uuid(),
  reason: z.string().trim().min(3).max(500),
  attachmentPath: z.string().min(10).max(300).optional(),
  /** TM-D68: foto lokasi langsung saat melengkapi di dalam masa laporan (opsional). */
  locationPhoto: leaveLocationPhotoInputSchema.optional(),
});
export type LeaveReportCompleteInput = z.infer<typeof leaveReportCompleteSchema>;

/** TM-D43: pilih/ubah konsekuensi penolakan lapor cepat (alasan wajib). */
export const leaveRejectConsequenceInputSchema = z.object({
  consequence: z.enum(LEAVE_REJECT_CONSEQUENCES),
  note: z.string().trim().min(3).max(500),
});
export type LeaveRejectConsequenceInput = z.infer<typeof leaveRejectConsequenceInputSchema>;

/** Pratinjau hari terhitung sebelum mengajukan. */
export const leavePreviewInputSchema = z
  .object({ leaveTypeId: z.uuid(), startDate: isoDate, endDate: isoDate })
  .refine((v) => v.endDate >= v.startDate, {
    message: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
    path: ["endDate"],
  });
export type LeavePreviewInput = z.infer<typeof leavePreviewInputSchema>;

export const LEAVE_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const LEAVE_ATTACHMENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const leaveAttachmentUploadSchema = z.object({
  contentType: z.enum(LEAVE_ATTACHMENT_TYPES),
});

export const leaveAdjustInputSchema = z.object({
  employeeId: z.uuid(),
  year: z.number().int().min(2020).max(2100),
  days: z
    .number()
    .int()
    .min(-60)
    .max(60)
    .refine((d) => d !== 0, "Jumlah hari tidak boleh 0"),
  note: z.string().trim().min(3).max(300),
});
export type LeaveAdjustInput = z.infer<typeof leaveAdjustInputSchema>;

/** Import saldo awal: saldo tahun `year` dijadikan `balance` hari (selisih dicatat sebagai ADJUST). */
export const leaveBalanceImportSchema = z.object({
  companyId: z.uuid(),
  year: z.number().int().min(2020).max(2100),
  rows: z
    .array(
      z.object({
        employeeNumber: z.string().trim().min(1).max(30),
        balance: z.number().int().min(-60).max(120),
      }),
    )
    .min(1)
    .max(5000),
});
export type LeaveBalanceImportInput = z.infer<typeof leaveBalanceImportSchema>;

// ── Tutup periode, surat pernyataan, koreksi (D-071) ─────────────────────────────
export const periodCloseInputSchema = z.object({
  companyId: z.uuid(),
  month: rosterMonthSchema,
});
export type PeriodCloseInput = z.infer<typeof periodCloseInputSchema>;

export const STATEMENT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const STATEMENT_ATTACHMENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const statementUploadSchema = z.object({ contentType: z.enum(STATEMENT_ATTACHMENT_TYPES) });
export const statementInputSchema = z.object({
  dayId: z.uuid(),
  reason: z.string().trim().min(10, "Tulis penjelasan minimal 10 karakter").max(1000),
  attachmentPath: z.string().min(10).max(300).optional(),
});
export type StatementInput = z.infer<typeof statementInputSchema>;

const hhmmTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format jam HH:mm");
/** Koreksi: jam masuk/pulang (zona waktu jam shift) untuk tanggal kerja; pulang < masuk = keesokan hari. */
export const correctionInputSchema = z
  .object({
    workDate: isoDate,
    checkIn: hhmmTime.optional(),
    checkOut: hhmmTime.optional(),
    reason: z.string().trim().min(5).max(500),
  })
  .refine((v) => v.checkIn !== undefined || v.checkOut !== undefined, {
    message: "Isi jam masuk dan/atau jam pulang.",
    path: ["checkIn"],
  });
export type CorrectionInput = z.infer<typeof correctionInputSchema>;

/**
 * TM-D3: mulai tanggal ini, hari kerja roster tanpa absen sama sekali langsung menjadi Alpha setelah harinya
 * lewat (tidak menunggu tutup periode). Hari sebelum tanggal ini tetap mengikuti D-071.
 */
export const ALPHA_RULE_START = "2026-10-01";
/** TM-D3: koreksi absen apa pun hanya bisa diajukan sampai tanggal kerja + 3 hari (pukul 23.59). */
export const CORRECTION_WINDOW_DAYS = 3;

/** Tanggal terakhir koreksi boleh diajukan untuk tanggal kerja (YYYY-MM-DD). */
export function correctionDeadline(workDate: string): string {
  const d = new Date(`${workDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + CORRECTION_WINDOW_DAYS);
  return d.toISOString().slice(0, 10);
}

/** Masih boleh mengajukan koreksi pada `today` (YYYY-MM-DD, zona waktu jam shift)? */
export function canStillCorrect(workDate: string, today: string): boolean {
  return today <= correctionDeadline(workDate);
}

/** TM-D3: hasil akhir hari bermasalah di riwayat (rekam jejak, tidak pernah dihapus). */
export const ATTENDANCE_RECORD_OUTCOMES = [
  "ALPHA_CORRECTABLE",
  "ALPHA_EXPIRED",
  "ALPHA_PERIOD",
  "CORRECTION_PENDING",
  "CORRECTED",
  "CORRECTION_REJECTED",
] as const;
export type AttendanceRecordOutcome = (typeof ATTENDANCE_RECORD_OUTCOMES)[number];
export const ATTENDANCE_RECORD_OUTCOME_LABELS: Record<AttendanceRecordOutcome, string> = {
  ALPHA_CORRECTABLE: "Alpha — masih bisa dikoreksi",
  ALPHA_EXPIRED: "Alpha — batas koreksi lewat",
  ALPHA_PERIOD: "Alpha — tutup periode",
  CORRECTION_PENDING: "Koreksi menunggu",
  CORRECTED: "Dikoreksi (disetujui)",
  CORRECTION_REJECTED: "Koreksi ditolak",
};

export const CORRECTION_STATUS_LABELS = {
  PENDING: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan",
} as const;

// ── TM-D13 Fase B: verifikasi atasan atas Alpha (tidak absen) ────────────────────
/** Pilihan atasan. Izin/Sakit/Tugas luar → karyawan mengajukan izin/sakit/koreksi (diputus HR). */
export const ALPHA_VERIFICATION_OUTCOMES = ["CONFIRMED", "PERMIT", "SICK", "DUTY"] as const;
export type AlphaVerificationOutcome = (typeof ALPHA_VERIFICATION_OUTCOMES)[number];
export const ALPHA_VERIFICATION_STATES = ["PENDING", ...ALPHA_VERIFICATION_OUTCOMES] as const;
export type AlphaVerificationState = (typeof ALPHA_VERIFICATION_STATES)[number];
export const ALPHA_VERIFICATION_LABELS: Record<AlphaVerificationState, string> = {
  PENDING: "Menunggu verifikasi atasan",
  CONFIRMED: "Alpha dikonfirmasi",
  PERMIT: "Izin",
  SICK: "Sakit",
  DUTY: "Tugas luar / dinas",
};
export const alphaVerificationInputSchema = z.object({
  outcome: z.enum(ALPHA_VERIFICATION_OUTCOMES),
  note: z.string().trim().min(3, "Catatan minimal 3 karakter").max(300),
});
export type AlphaVerificationInput = z.infer<typeof alphaVerificationInputSchema>;
