import {
  annualShortfall,
  DEFAULT_ANNUAL_QUOTA,
  isLeaveYearExpired,
  LEAVE_ATTACHMENT_MAX_BYTES,
  LEAVE_ATTACHMENT_TYPES,
  LEAVE_BALANCE_INSUFFICIENT,
  LEAVE_COLLECTIVE_TYPE_CODE,
  LEAVE_NOT_COLLECTIVE_DAY,
  LEAVE_REJECT_CONSEQUENCE_LABELS,
  type LeaveAdjustInput,
  type LeaveBalanceImportInput,
  type LeaveLedgerKind,
  type LeavePreviewInput,
  type LeaveRejectConsequence,
  type LeaveRequestInput,
  type LeaveTypeInput,
  type LeaveYearInput,
  leaveBalanceLastDay,
  leaveResubmitDeadline,
  leaveShortfallMessage,
  QUICK_REPORT_AUTO_DAYS,
  REJECT_CONSEQUENCE_REJECTER_HOURS,
  ROLE,
} from "@hris/shared";
import { hiddenFilter, isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import { assertOwnedPath, type StorageAdmin } from "../../core/storage.ts";
import {
  type AfterCommit,
  type ApprovalView,
  cancelApprovalRequest,
  chainSubjectsOf,
  createApprovalRequest,
  getApprovalViews,
  isChainApprover,
  listActionable,
  registerApprovalHandler,
  rejecterOf,
} from "../approval/index.ts";
import {
  dateLabel,
  datesWithPunches,
  employeeDirectory,
  holidaysBetween,
  isDateClosed,
  markLeaveDays,
  notifyEmployees,
  type RequestContext,
  relabelLeaveDays,
  releaseNoRequestLeaveDays,
  rosteredWithoutAttendance,
  rosterMarks,
  settingsToday,
} from "../attendance/index.ts";
import { resolveApprovalChain } from "../employee/index.ts";
import * as policy from "./leave.policy.ts";
import * as repository from "./leave.repository.ts";
import {
  allocateCharges,
  type BalanceSummary,
  carryWindow,
  chargeShortfall,
  chargeYearOf,
  chargeYears,
  countLeaveDates,
  datesBetween,
  prorataDays,
  settlementDays,
  summarize,
} from "./leave-engine.ts";
import {
  type LocationPhotoState,
  locationState,
  locationSwitchOn,
  notifyLocationMissing,
  phaseOf,
  photoRequiredError,
  preparePhoto,
  writePhoto,
} from "./leave-location.ts";
import { notifyPendingApprovers } from "./leave-notify.service.ts";

// Tahap E — cuti tahunan, izin, sakit (docs/features/time-management/design.md §7, D-072).

export const LEAVE_ATTACHMENT_BUCKET = "leave-attachments";
const ATTACHMENT_URL_TTL_SECONDS = 10 * 60;
const MAX_RANGE_DAYS = 120;

export interface LeaveDeps {
  storage: StorageAdmin;
  storagePathPrefix: string;
}
let deps: LeaveDeps | undefined;
let bucketReady: Promise<unknown> | undefined;
export function configureLeave(next: LeaveDeps) {
  deps = next;
}
function storage(): LeaveDeps {
  if (!deps) throw new Error("leave: storage belum dikonfigurasi");
  return deps;
}
function ensureBucket() {
  bucketReady ??= storage()
    .storage.ensurePrivateBucket({
      id: LEAVE_ATTACHMENT_BUCKET,
      fileSizeLimit: LEAVE_ATTACHMENT_MAX_BYTES,
      allowedMimeTypes: LEAVE_ATTACHMENT_TYPES,
    })
    .catch((error) => {
      bucketReady = undefined;
      throw error;
    });
  return bucketReady;
}

export const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const toIso = (date: Date) => date.toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) =>
  toIso(new Date(toDate(iso).getTime() + days * 86_400_000));

export async function audit(
  ctx: RequestContext,
  action: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
) {
  await writeAudit({
    actorAccountId: ctx.actor.accountId,
    action,
    entityType: "leave",
    entityId,
    before: before as never,
    after: after as never,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
  });
}

// ── Jenis & Master Cuti ────────────────────────────────────────────────────────

/**
 * Jenis bawaan: kode yang belum ada dibuat saat pertama dipakai (`createMany` skipDuplicates), jenis yang
 * sudah ada tidak diubah (SA mengatur lewat Master Cuti). TM-D65: semua jenis wajib lampiran
 * (`documentRequiredAfterDays: 0`); TM-D66/TM-D75: semua jenis bawaan wajib foto lokasi; TM-D67: Izin
 * keluar kota (jatah 0 → seluruh harinya memotong cuti tahunan) dibuat otomatis & aktif saat rilis.
 */
export const DEFAULT_TYPES = [
  {
    code: "CUTI_TAHUNAN",
    name: "Cuti tahunan",
    category: "ANNUAL",
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description:
      "Cuti tahunan dari saldo cuti Anda. Hari OFF jadwal dan tanggal merah tidak dihitung. Wajib foto lokasi selama cuti.",
    documentLabel: "Dokumen pendukung (tiket, undangan, surat)",
    sortOrder: 0,
  },
  {
    code: "SAKIT",
    name: "Sakit",
    category: "SICK",
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description:
      "Tidak masuk karena sakit. Wajib melampirkan surat keterangan dokter dan foto lokasi selama sakit.",
    documentLabel: "Surat keterangan dokter",
    sortOrder: 10,
  },
  {
    code: "IZIN_MENIKAH",
    name: "Izin menikah",
    category: "PERMIT",
    maxDaysPerRequest: 3,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description: "Pernikahan karyawan sendiri. Wajib foto lokasi selama izin.",
    documentLabel: "Undangan pernikahan / buku nikah",
    sortOrder: 20,
  },
  {
    code: "IZIN_ANAK_MENIKAH",
    name: "Izin menikahkan anak",
    category: "PERMIT",
    maxDaysPerRequest: 2,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description: "Menikahkan anak kandung. Wajib foto lokasi selama izin.",
    documentLabel: "Undangan pernikahan anak",
    sortOrder: 21,
  },
  {
    code: "IZIN_KHITAN_BAPTIS",
    name: "Izin khitanan/baptis anak",
    category: "PERMIT",
    maxDaysPerRequest: 2,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description: "Khitanan atau pembaptisan anak. Wajib foto lokasi selama izin.",
    documentLabel: "Undangan / surat keterangan acara",
    sortOrder: 22,
  },
  {
    code: "IZIN_ISTRI_LAHIR",
    name: "Izin istri melahirkan/keguguran",
    category: "PERMIT",
    maxDaysPerRequest: 2,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description: "Istri melahirkan atau keguguran kandungan. Wajib foto lokasi selama izin.",
    documentLabel: "Surat keterangan kelahiran / dokter / bidan",
    sortOrder: 23,
  },
  {
    code: "IZIN_DUKA",
    name: "Izin duka (keluarga inti)",
    category: "PERMIT",
    maxDaysPerRequest: 2,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description:
      "Suami/istri, orang tua/mertua, atau anak/menantu meninggal dunia. Wajib foto lokasi selama izin.",
    documentLabel: "Surat keterangan kematian",
    sortOrder: 24,
  },
  {
    code: "IZIN_DUKA_SERUMAH",
    name: "Izin duka (anggota serumah)",
    category: "PERMIT",
    maxDaysPerRequest: 1,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description:
      "Anggota keluarga dalam satu rumah meninggal dunia. Wajib foto lokasi selama izin.",
    documentLabel: "Surat keterangan kematian",
    sortOrder: 25,
  },
  {
    code: "IZIN_KELUAR_KOTA",
    name: "Izin keluar kota",
    category: "PERMIT",
    maxDaysPerRequest: 0,
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description:
      "Bepergian ke luar kota di luar dinas. Seluruh harinya memotong saldo cuti tahunan. Wajib foto lokasi selama izin.",
    documentLabel: "Dokumen pendukung (tiket, undangan, surat)",
    sortOrder: 30,
  },
  {
    code: "IZIN_LAIN",
    name: "Izin lainnya",
    category: "PERMIT",
    documentRequiredAfterDays: 0,
    requiresLocationPhoto: true,
    description:
      "Keperluan lain di luar jenis di atas — jelaskan di kolom alasan. Wajib foto lokasi selama izin.",
    documentLabel: "Dokumen pendukung",
    sortOrder: 90,
  },
  {
    // TM-D93/D94: alur sederhana untuk hari cuti bersama kalender — tanpa lampiran & foto, saldo boleh minus.
    code: LEAVE_COLLECTIVE_TYPE_CODE,
    name: "Cuti bersama",
    category: "ANNUAL",
    documentRequiredAfterDays: null,
    requiresLocationPhoto: false,
    description:
      "Tidak masuk pada hari cuti bersama di kalender. Memotong saldo cuti tahunan; tanpa lampiran dan foto.",
    documentLabel: null,
    sortOrder: 1,
  },
] as const;

/** TM-D94: jenis Cuti bersama dikenali lewat kode (aturan lain mengikuti Master Cuti, TM-OD SA). */
export const isCollectiveType = (type: { code: string }) =>
  type.code === LEAVE_COLLECTIVE_TYPE_CODE;

/**
 * TM-D94: Cuti bersama hanya untuk hari COLLECTIVE_LEAVE di kalender (422 bila ada hari lain).
 * Mengembalikan alasan bawaan `Cuti bersama: {nama hari}`; jenis lain → null.
 */
export async function assertCollectiveDates(
  type: { code: string; name: string },
  dates: string[],
): Promise<string | null> {
  if (!isCollectiveType(type) || dates.length === 0) return null;
  const holidays = await holidaysBetween(dates[0] as string, dates[dates.length - 1] as string);
  const other = dates.filter((d) => holidays.get(d)?.kind !== "COLLECTIVE_LEAVE");
  if (other.length > 0) {
    throw new BusinessRuleError(
      `${type.name} hanya untuk hari cuti bersama di kalender; ${other.join(", ")} bukan cuti bersama.`,
      [{ reason: LEAVE_NOT_COLLECTIVE_DAY, dates: other }],
    );
  }
  const names = [...new Set(dates.map((d) => holidays.get(d)?.name as string))];
  return `Cuti bersama: ${names.join(", ")}`.slice(0, 500);
}

/** Pesan Zod lama untuk alasan kosong (reason kini opsional di skema karena Cuti bersama, TM-D94). */
function reasonMissing() {
  return new ValidationError([
    {
      path: "reason",
      code: "invalid_type",
      message: "Invalid input: expected string, received undefined",
    },
  ]);
}

let typesSeeded: Promise<unknown> | undefined;
export async function ensureDefaultTypes() {
  typesSeeded ??= repository.createTypes(DEFAULT_TYPES.map((t) => ({ ...t }))).catch((error) => {
    typesSeeded = undefined;
    throw error;
  });
  await typesSeeded;
}

export interface LeaveTypeDto {
  id: string;
  code: string;
  name: string;
  category: "ANNUAL" | "PERMIT" | "SICK";
  maxDaysPerRequest: number | null;
  documentRequiredAfterDays: number | null;
  /** Keterangan untuk karyawan & berkas yang diperlukan (diatur SA). */
  description: string | null;
  documentLabel: string | null;
  /** TM-D66: wajib foto lokasi selama masa cuti. */
  requiresLocationPhoto: boolean;
  isActive: boolean;
  sortOrder: number;
}
const typeDto = (row: LeaveTypeDto): LeaveTypeDto => ({
  id: row.id,
  code: row.code,
  name: row.name,
  category: row.category,
  maxDaysPerRequest: row.maxDaysPerRequest,
  documentRequiredAfterDays: row.documentRequiredAfterDays,
  description: row.description,
  documentLabel: row.documentLabel,
  requiresLocationPhoto: row.requiresLocationPhoto,
  isActive: row.isActive,
  sortOrder: row.sortOrder,
});

export async function listTypes(ctx: RequestContext): Promise<LeaveTypeDto[]> {
  if (!policy.canViewLeaveMaster(ctx.actor)) throw new ForbiddenError();
  await ensureDefaultTypes();
  return (await repository.listTypes()).map(typeDto);
}

export async function saveType(
  ctx: RequestContext,
  id: string | null,
  input: LeaveTypeInput,
): Promise<LeaveTypeDto> {
  if (!policy.canManageLeaveMaster(ctx.actor)) throw new ForbiddenError();
  await ensureDefaultTypes();
  const before = id ? await repository.findType(id) : null;
  if (id && !before) throw new NotFoundError();
  if (before && before.category !== input.category) {
    throw new BusinessRuleError("Kategori jenis yang sudah ada tidak bisa diubah.");
  }
  const data = {
    code: input.code,
    name: input.name,
    category: input.category,
    maxDaysPerRequest: input.maxDaysPerRequest,
    documentRequiredAfterDays: input.documentRequiredAfterDays,
    description: input.description?.trim() || null,
    documentLabel: input.documentLabel?.trim() || null,
    // Klien lama tidak mengirim → nilai tersimpan dipertahankan (jenis baru: tidak wajib).
    ...(input.requiresLocationPhoto !== undefined
      ? { requiresLocationPhoto: input.requiresLocationPhoto }
      : {}),
    isActive: input.isActive,
    ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
  };
  try {
    const row = id ? await repository.updateType(id, data) : await repository.createType(data);
    await audit(ctx, id ? "leave.type.update" : "leave.type.create", row.id, before, row);
    return typeDto(row);
  } catch (error) {
    if ((error as { code?: string }).code === "P2002")
      throw new ConflictError("Kode jenis sudah dipakai.");
    throw error;
  }
}

export interface LeaveYearDto {
  year: number;
  quota: number;
  isActive: boolean;
  grantedAt: string | null;
  settledAt: string | null;
  expiredAt: string | null;
}
const yearDto = (row: {
  year: number;
  quota: number;
  isActive: boolean;
  grantedAt: Date | null;
  settledAt: Date | null;
  expiredAt: Date | null;
}): LeaveYearDto => ({
  year: row.year,
  quota: row.quota,
  isActive: row.isActive,
  grantedAt: row.grantedAt?.toISOString() ?? null,
  settledAt: row.settledAt?.toISOString() ?? null,
  expiredAt: row.expiredAt?.toISOString() ?? null,
});

export async function listYears(ctx: RequestContext): Promise<LeaveYearDto[]> {
  if (!policy.canViewLeaveYears(ctx.actor)) throw new ForbiddenError();
  return (await repository.listYears()).map(yearDto);
}

export async function saveYear(ctx: RequestContext, input: LeaveYearInput): Promise<LeaveYearDto> {
  if (!policy.canManageLeaveMaster(ctx.actor)) throw new ForbiddenError();
  const before = await repository.findYear(input.year);
  if (before?.grantedAt && before.quota !== input.quota) {
    throw new BusinessRuleError(
      "Jatah tahun ini sudah dibagikan; ubah saldo karyawan lewat penyesuaian.",
    );
  }
  const row = await repository.upsertYear(input.year, {
    quota: input.quota,
    isActive: input.isActive,
  });
  await audit(ctx, "leave.year.save", null, before, row);
  return yearDto(row);
}

// ── Hitung hari & saldo ────────────────────────────────────────────────────────

async function employeeFor(ctx: RequestContext, employeeId: string) {
  const employee = await employeeDirectory.employeeById(employeeId);
  if (!employee || isHiddenEmployee(ctx.actor, employee.id)) throw new NotFoundError();
  const target = { employeeId, companyId: employee.companyId, managerId: employee.managerId };
  if (!policy.canViewEmployeeLeave(ctx.actor, target)) throw new NotFoundError();
  return employee;
}

export function selfEmployee(ctx: RequestContext) {
  if (!ctx.actor.employeeId) {
    throw new ForbiddenError("Pengajuan hanya untuk akun yang terhubung ke data karyawan.");
  }
  if (isHiddenEmployee(ctx.actor, ctx.actor.employeeId)) throw new NotFoundError();
  return ctx.actor.employeeId;
}

/** Hari kerja roster terhitung di rentang (§7.3). */
export async function countedDates(employeeId: string, startDate: string, endDate: string) {
  const all = datesBetween(startDate, endDate);
  if (all.length > MAX_RANGE_DAYS) {
    throw new BusinessRuleError(`Rentang pengajuan maksimal ${MAX_RANGE_DAYS} hari.`);
  }
  const [roster, holidays] = await Promise.all([
    rosterMarks(employeeId, startDate, endDate),
    holidaysBetween(startDate, endDate),
  ]);
  const holidayKinds = new Map([...holidays.entries()].map(([date, h]) => [date, h.kind]));
  return countLeaveDates(all, roster, holidayKinds);
}

async function balanceMap(employeeId: string, years: number[], tx?: repository.LeaveTx) {
  const sums = await repository.balances([employeeId], years, tx);
  return new Map(years.map((year) => [year, sums.get(`${employeeId}|${year}`) ?? 0]));
}

/**
 * D-072/TM-D104: pembebanan per tahun (sisa tahun lalu dulu s.d. 31 Maret) + saldo tahun-tahun itu.
 * `shortfall` = hari tak tertutup saldo (TM-D50); `year`/`available` untuk pesan 422.
 */
async function chargePlan(
  employeeId: string,
  charged: string[],
  today: string,
  tx?: repository.LeaveTx,
) {
  const balances = await balanceMap(employeeId, chargeYears(charged), tx);
  const { byYear } = allocateCharges(charged, balances, today);
  const years = [...byYear.keys()];
  return {
    byYear,
    balances: new Map(years.map((year) => [year, balances.get(year) ?? 0])),
    shortfall: chargeShortfall(byYear, balances),
    year: Math.max(...years),
    fromYear: Math.min(...years),
    available: years.reduce((t, year) => t + (balances.get(year) ?? 0), 0),
  };
}

/**
 * Hari yang memotong saldo cuti tahunan: cuti tahunan = semua hari; izin = hari yang melebihi batas
 * "maks. hari per pengajuan" jenisnya (hari-hari terakhir rentang; permintaan pemilik projek 2026-10-19 —
 * izin boleh melebihi batas, kelebihannya memakai cuti tahunan). TM-D50: hutang baru tidak dibolehkan —
 * pemotongan melebihi saldo tersedia ditolak (lapor cepat: kelebihannya tanpa upah).
 * Sakit tidak pernah memotong cuti tahunan.
 */
export function annualChargedDates(
  type: { category: string; maxDaysPerRequest: number | null },
  dates: string[],
): string[] {
  if (type.category === "ANNUAL") return [...dates].sort();
  if (type.category === "PERMIT" && type.maxDaysPerRequest !== null) {
    return [...dates].sort().slice(type.maxDaysPerRequest);
  }
  return [];
}

/** TM-D50: 422 saldo cuti tahunan tidak cukup (`details[0].reason` = ANNUAL_BALANCE_INSUFFICIENT). */
function insufficientBalance(
  type: { category: string; maxDaysPerRequest: number | null; name?: string },
  year: number,
  available: number,
  required: number,
  fromYear?: number,
) {
  return new BusinessRuleError(
    leaveShortfallMessage({
      category: type.category,
      year,
      ...(fromYear !== undefined ? { fromYear } : {}),
      available,
      required,
      maxDaysPerRequest: type.maxDaysPerRequest,
      ...(type.name ? { typeName: type.name } : {}),
    }),
    [{ reason: LEAVE_BALANCE_INSUFFICIENT, year, available, required }],
  );
}

export interface LeavePreview {
  /** TM-D9: saldo tahun beban sudah hangus → cuti tahunan untuk tanggal ini tidak bisa diajukan. */
  expiredYear: number | null;
  dates: string[];
  days: number;
  /** Hari yang memotong saldo cuti tahunan (izin: hanya kelebihan dari batas jenisnya). */
  annualDays: number;
  charges: { year: number; days: number }[];
  balances: { year: number; balance: number }[];
  /**
   * TM-D50: hari pemotongan cuti tahunan yang tidak tertutup saldo tersedia (termasuk tahanan). > 0 →
   * pengajuan biasa ditolak 422; pelengkapan lapor cepat tetap boleh, kelebihannya tanpa upah.
   */
  shortfallDays: number;
  documentRequired: boolean;
  conflicts: string[];
}

export async function previewLeave(
  ctx: RequestContext,
  input: LeavePreviewInput,
): Promise<LeavePreview> {
  const employeeId = selfEmployee(ctx);
  await ensureDefaultTypes();
  const type = await repository.findType(input.leaveTypeId);
  if (!type?.isActive) throw new BusinessRuleError("Jenis cuti/izin tidak tersedia.");
  const dates = await countedDates(employeeId, input.startDate, input.endDate);
  await assertCollectiveDates(type, dates);
  const charged = annualChargedDates(type, dates);
  const chargeYear = chargeYearOf(dates);
  const charging = charged.length > 0 && chargeYear !== null;
  const today = await settingsToday();
  // TM-D104: sisa tahun lalu dipakai lebih dulu untuk tanggal s.d. 31 Maret.
  const plan = charging ? await chargePlan(employeeId, charged, today) : null;
  const balances = plan?.balances ?? new Map<number, number>();
  const charges = plan?.byYear ?? new Map<number, number>();
  return {
    expiredYear:
      charging && isLeaveYearExpired(chargeYear as number, today) ? (chargeYear as number) : null,
    dates,
    days: dates.length,
    annualDays: charged.length,
    charges: [...charges.entries()].map(([year, days]) => ({ year, days })),
    balances: [...balances.entries()]
      .map(([year, balance]) => ({ year, balance }))
      .sort((a, b) => a.year - b.year),
    // TM-D96: Cuti bersama boleh membuat saldo minus.
    shortfallDays: plan && !isCollectiveType(type) ? plan.shortfall : 0,
    documentRequired:
      type.documentRequiredAfterDays !== null && dates.length > type.documentRequiredAfterDays,
    conflicts: await datesWithPunches(employeeId, dates),
  };
}

// ── Pengajuan ──────────────────────────────────────────────────────────────────

export async function createAttachmentUpload(
  ctx: RequestContext,
  contentType: (typeof LEAVE_ATTACHMENT_TYPES)[number],
) {
  const employeeId = selfEmployee(ctx);
  await ensureBucket();
  const ext = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  }[contentType];
  const path = `${storage().storagePathPrefix}leave/${employeeId}/${crypto.randomUUID()}.${ext}`;
  const upload = await storage().storage.createSignedUploadUrl(LEAVE_ATTACHMENT_BUCKET, path);
  return {
    bucket: LEAVE_ATTACHMENT_BUCKET,
    path,
    token: upload.token,
    signedUrl: upload.signedUrl,
    maxBytes: LEAVE_ATTACHMENT_MAX_BYTES,
  };
}

export interface LeaveRequestDto {
  id: string;
  employee: { id: string; fullName: string; employeeNumber: string | null };
  type: { id: string; code: string; name: string; category: LeaveTypeDto["category"] };
  startDate: string;
  endDate: string;
  workDates: string[];
  days: number;
  /** Bagian hari yang memotong saldo cuti tahunan (izin melebihi batas / cuti tahunan). */
  annualDays: number;
  /**
   * TM-D50/TM-D64: hari tanpa upah pengajuan dari lapor cepat — kelebihan di atas saldo saat dibuat
   * (menunggu/disetujui) atau sisa konsekuensi penolakan yang tidak tertutup saldo. Pengajuan biasa = 0.
   */
  unpaidDays: number;
  reason: string;
  attachmentUrl: string | null;
  status: string;
  createdAt: string;
  decidedAt: string | null;
  approval: ApprovalView | null;
  canCancel: boolean;
  /** TM-D9: catatan pemutus yang menolak (bila ditolak). */
  rejectionNote: string | null;
  /** TM-D9: pengajuan ini adalah pengajuan ulang dari pengajuan yang ditolak. */
  resubmittedFrom: {
    id: string;
    startDate: string;
    endDate: string;
    rejectionNote: string | null;
  } | null;
  /** TM-D9: pemilik boleh mengajukan ulang (ditolak, ≤ 6 bulan, belum diajukan ulang) s.d. tanggal ini. */
  resubmitUntil: string | null;
  canResubmit: boolean;
  /** TM-D38: laporan cepat asal pengajuan (null = pengajuan biasa); `dueOn` = keputusan otomatis hari ke-7. */
  report: { id: string; reportedAt: string; dueOn: string } | null;
  /** TM-D43: konsekuensi penolakan lapor cepat (null = bukan laporan / tidak ditolak). */
  rejectConsequence: LeaveRejectConsequence | null;
  /** Alasan perubahan konsekuensi terakhir (alasan penolak = catatan penolakan). */
  rejectConsequenceNote: string | null;
  rejectConsequenceChangedAt: string | null;
  /** TM-D44: pemilik boleh membunyikan lonceng (batas per hari dicek server). */
  canNudge: boolean;
  /** TM-D43: aktor boleh memilih/mengubah konsekuensi penolakan sekarang. */
  canSetConsequence: boolean;
  /** TM-D69: status bukti foto lokasi (tanpa koordinat; foto dibuka lewat endpoint ber-audit). */
  locationPhoto: LocationPhotoState;
}

export const subjectOf = (category: string): "LEAVE" | "PERMIT" =>
  category === "ANNUAL" ? "LEAVE" : "PERMIT";

/** Catatan langkah yang menolak (atasan/HR) dari tampilan approval. */
const rejectionNoteOf = (view: ApprovalView | undefined) =>
  view?.steps.find((step) => step.decision === "REJECTED")?.note ?? null;

/** Tanggal (Jakarta) penolakan PERTAMA dalam rantai pengajuan ulang — patokan batas 6 bulan. */
async function rootRejectedOn(row: repository.RequestRow): Promise<string | null> {
  let current: repository.RequestRow | null = row;
  for (let i = 0; i < 20 && current?.resubmittedFromId; i++) {
    const parent: repository.RequestRow | null = await repository.findRequest(
      current.resubmittedFromId,
    );
    if (!parent) break;
    current = parent;
  }
  return current?.decidedAt ? await settingsToday(current.decidedAt) : null;
}

/** Tanggal (zona pengaturan) keputusan otomatis lapor cepat: hari laporan + 7 (TM-D41). */
export async function reportDueOn(reportedAt: Date) {
  return addDays(await settingsToday(reportedAt), QUICK_REPORT_AUTO_DAYS);
}

/** Semua bulan periode absensi tanggal-tanggal ini masih terbuka. */
export async function periodsOpen(companyId: string, dates: string[]) {
  const months = new Map<string, string>();
  for (const date of dates) months.set(date.slice(0, 7), date);
  for (const date of months.values()) if (await isDateClosed(companyId, date)) return false;
  return true;
}

/**
 * TM-D43 (Q4 Paket A): penolak boleh mengubah konsekuensi s.d. 24 jam setelah menolak; HR PT / SA kapan
 * saja (policy). Keduanya hanya selama periode semua tanggalnya masih terbuka.
 */
export async function consequenceAllowed(
  ctx: RequestContext,
  row: repository.RequestRow,
  now = new Date(),
): Promise<"ok" | "forbidden" | "closed" | "invalid"> {
  if (row.status !== "REJECTED" || !row.report || !row.rejectConsequence) return "invalid";
  const rejecter = await rejecterOf(subjectOf(row.category), row.id);
  const recentRejecter =
    rejecter !== null &&
    rejecter.accountId === ctx.actor.accountId &&
    now.getTime() - rejecter.decidedAt.getTime() <= REJECT_CONSEQUENCE_REJECTER_HOURS * 3_600_000;
  if (
    !policy.canSetRejectConsequence(
      ctx.actor,
      { employeeId: row.employeeId, companyId: row.companyId },
      recentRejecter,
    )
  ) {
    return "forbidden";
  }
  return (await periodsOpen(row.companyId, row.workDates.map(toIso))) ? "ok" : "closed";
}

export async function toDtos(
  ctx: RequestContext,
  rows: repository.RequestRow[],
  withAttachment = false,
): Promise<LeaveRequestDto[]> {
  const people = await employeeDirectory.employeesByIds(rows.map((r) => r.employeeId));
  const charged = await repository.chargedDaysByRequest(rows.map((r) => r.id));
  const used = await repository.usedDaysByRequest(
    rows.filter((r) => r.report && r.status === "REJECTED").map((r) => r.id),
  );
  const unpaidOf = (row: repository.RequestRow) => {
    if (!row.report) return 0;
    if (row.status === "REJECTED") {
      if (row.rejectConsequence === "UNPAID") return row.days;
      if (row.rejectConsequence === "ANNUAL")
        return Math.max(0, row.days - (used.get(row.id) ?? 0));
      return 0;
    }
    if (row.status !== "PENDING" && row.status !== "APPROVED") return 0;
    return unpaidApprovedDates(row, charged.get(row.id) ?? 0).length;
  };
  const parents = await repository.requestsByIds(
    rows.map((r) => r.resubmittedFromId).filter((id): id is string => id !== null),
  );
  const parentById = new Map(parents.map((p) => [p.id, p]));
  const approvals = new Map<string, ApprovalView>();
  for (const subject of ["LEAVE", "PERMIT"] as const) {
    const ids = [...rows, ...parents]
      .filter((r) => subjectOf(r.category) === subject)
      .map((r) => r.id);
    for (const [id, view] of await getApprovalViews(ctx.actor, subject, ids))
      approvals.set(id, view);
  }
  const today = await settingsToday();
  const rejectedOwn = rows.filter(
    (r) => r.status === "REJECTED" && r.employeeId === ctx.actor.employeeId,
  );
  const resubmitted = await repository.activeResubmissions(rejectedOwn.map((r) => r.id));
  const deadlines = new Map<string, string | null>();
  for (const r of rejectedOwn) {
    const root = await rootRejectedOn(r);
    deadlines.set(r.id, root ? leaveResubmitDeadline(root) : null);
  }
  const paths = withAttachment
    ? rows.map((r) => r.attachmentPath).filter((p): p is string => p !== null)
    : [];
  const consequenceRights = new Map<string, boolean>();
  for (const r of rows.filter((x) => x.status === "REJECTED" && x.report)) {
    consequenceRights.set(r.id, (await consequenceAllowed(ctx, r)) === "ok");
  }
  const dueOn = new Map<string, string>();
  for (const r of rows) if (r.report) dueOn.set(r.id, await reportDueOn(r.report.reportedAt));
  const urls =
    paths.length > 0 && deps
      ? await deps.storage
          .createSignedUrls(LEAVE_ATTACHMENT_BUCKET, paths, ATTACHMENT_URL_TTL_SECONDS)
          .catch(() => new Map<string, string>())
      : new Map<string, string>();
  return rows.map((row) => {
    const person = people.get(row.employeeId);
    return {
      id: row.id,
      employee: {
        id: row.employeeId,
        fullName: person?.fullName ?? "—",
        employeeNumber: person?.employeeNumber ?? null,
      },
      type: {
        id: row.type.id,
        code: row.type.code,
        name: row.type.name,
        category: row.type.category,
      },
      startDate: toIso(row.startDate),
      endDate: toIso(row.endDate),
      workDates: row.workDates.map(toIso),
      days: row.days,
      annualDays: charged.get(row.id) ?? 0,
      unpaidDays: unpaidOf(row),
      reason: row.reason,
      attachmentUrl: row.attachmentPath ? (urls.get(row.attachmentPath) ?? null) : null,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      decidedAt: row.decidedAt?.toISOString() ?? null,
      approval: approvals.get(row.id) ?? null,
      canCancel: row.status === "PENDING" && row.employeeId === ctx.actor.employeeId && !row.report,
      rejectionNote: row.status === "REJECTED" ? rejectionNoteOf(approvals.get(row.id)) : null,
      resubmittedFrom: (() => {
        const parent = row.resubmittedFromId ? parentById.get(row.resubmittedFromId) : undefined;
        return parent
          ? {
              id: parent.id,
              startDate: toIso(parent.startDate),
              endDate: toIso(parent.endDate),
              rejectionNote: rejectionNoteOf(approvals.get(parent.id)),
            }
          : null;
      })(),
      resubmitUntil: deadlines.get(row.id) ?? null,
      canResubmit: (() => {
        const until = deadlines.get(row.id);
        return Boolean(until && today <= until && !resubmitted.has(row.id));
      })(),
      report: row.report
        ? {
            id: row.report.id,
            reportedAt: row.report.reportedAt.toISOString(),
            dueOn: dueOn.get(row.id) ?? "",
          }
        : null,
      rejectConsequence: row.rejectConsequence,
      rejectConsequenceNote: row.rejectConsequenceNote,
      rejectConsequenceChangedAt: row.rejectConsequenceChangedAt?.toISOString() ?? null,
      canNudge: row.status === "PENDING" && row.employeeId === ctx.actor.employeeId,
      canSetConsequence: consequenceRights.get(row.id) ?? false,
      locationPhoto: locationState(row, today),
    };
  });
}

/** Dokumen wajib (jenis × jumlah hari) dan lampiran milik karyawan yang sudah terunggah. */
export async function assertAttachment(
  employeeId: string,
  type: { name: string; documentRequiredAfterDays: number | null },
  days: number,
  attachmentPath: string | undefined,
) {
  const needsDocument =
    type.documentRequiredAfterDays !== null && days > type.documentRequiredAfterDays;
  if (needsDocument && !attachmentPath) {
    throw new BusinessRuleError(`${type.name} ${days} hari wajib melampirkan dokumen.`);
  }
  if (attachmentPath) {
    assertOwnedPath(
      attachmentPath,
      `${storage().storagePathPrefix}leave/${employeeId}/`,
      "Lampiran tidak valid. Unggah ulang.",
    );
    const info = await storage().storage.getObjectInfo(LEAVE_ATTACHMENT_BUCKET, attachmentPath);
    if (!info || info.size <= 0 || info.size > LEAVE_ATTACHMENT_MAX_BYTES) {
      throw new BusinessRuleError("Lampiran belum terunggah atau terlalu besar. Unggah ulang.");
    }
  }
}

type LeaveTypeRow = NonNullable<Awaited<ReturnType<typeof repository.findType>>>;

export interface InsertLeaveInput {
  employeeId: string;
  companyId: string;
  managerEmployeeId: string | null;
  type: LeaveTypeRow;
  /** Hari kerja terhitung (urut). */
  dates: string[];
  startDate: string;
  endDate: string;
  reason: string;
  attachmentPath: string | null;
  resubmittedFromId?: string | null;
  idempotencyKey?: string | null;
  /** TM-D73: snapshot kewajiban foto lokasi (saklar menyala & jenis wajib foto). */
  locationPhotoRequired?: boolean;
  /** Akun pencatat tahanan saldo (null = sistem). */
  accountId: string | null;
  /**
   * TM-D50: pemotongan cuti tahunan melebihi saldo tersedia. BLOCK (bawaan, pengajuan biasa) → 422;
   * UNPAID (lapor cepat: pelengkapan & keputusan otomatis) → hanya sebatas saldo yang ditahan, sisanya
   * tanpa upah saat disetujui.
   */
  overflow?: "BLOCK" | "UNPAID";
}

/**
 * Satu pengajuan cuti/izin/sakit + tahanan saldo + approval berjenjang (TM-D46: rantai dari bagan, HR
 * paralel) di transaksi pemanggil. Dipakai pengajuan biasa, pelengkapan lapor cepat, dan keputusan otomatis.
 */
export async function insertLeaveRequest(tx: repository.LeaveTx, input: InsertLeaveInput) {
  const charged = annualChargedDates(input.type, input.dates);
  // TM-D50: dikunci per (karyawan, tahun) & saldo dibaca di transaksi — dua pengajuan serentak yang
  // masing-masing muat tidak bersama-sama membuat hutang. TM-D98: juga tahun rentang pengajuan (urut,
  // sama dengan kunci cron cuti bersama) agar potongan cron di rentang ini terbaca & dibatalkan sekali.
  const years = new Set<number>();
  for (let y = Number(input.startDate.slice(0, 4)); y <= Number(input.endDate.slice(0, 4)); y++) {
    years.add(y);
  }
  for (const year of chargeYears(charged)) years.add(year);
  for (const year of [...years].sort((a, b) => a - b)) {
    await repository.lockEmployeeYear(tx, input.employeeId, year);
  }
  // TM-D107: hanya pengajuan yang memotong saldo cuti tahunan (Cuti tahunan / Cuti bersama) menggantikan
  // potongan cron; sakit/izin di hari cuti bersama tidak membatalkannya.
  if (input.type.category === "ANNUAL") await cancelCollectiveCharges(tx, input);
  // TM-D104: tahanan per tahun beban (sisa tahun lalu dulu s.d. 31 Maret).
  const holds = new Map<number, number>();
  if (charged.length > 0) {
    const plan = await chargePlan(input.employeeId, charged, await settingsToday(), tx);
    // TM-D96: Cuti bersama tidak dibatasi saldo (seluruh hari ditahan, saldo boleh minus).
    const collective = isCollectiveType(input.type);
    if (!collective && plan.shortfall > 0 && (input.overflow ?? "BLOCK") === "BLOCK") {
      throw insufficientBalance(
        input.type,
        plan.year,
        plan.available,
        charged.length,
        plan.fromYear,
      );
    }
    for (const [year, days] of plan.byYear) {
      const covered = collective
        ? days
        : days - annualShortfall(days, plan.balances.get(year) ?? 0);
      if (covered > 0) holds.set(year, covered);
    }
  }
  const holdDays = [...holds.values()].reduce((t, d) => t + d, 0);
  const created = await repository.createRequest(tx, {
    employeeId: input.employeeId,
    companyId: input.companyId,
    managerEmployeeId: input.managerEmployeeId,
    leaveTypeId: input.type.id,
    category: input.type.category,
    startDate: toDate(input.startDate),
    endDate: toDate(input.endDate),
    workDates: input.dates.map(toDate),
    days: input.dates.length,
    reason: input.reason,
    attachmentPath: input.attachmentPath,
    createdByEmployeeId: input.employeeId,
    resubmittedFromId: input.resubmittedFromId ?? null,
    idempotencyKey: input.idempotencyKey ?? null,
    locationPhotoRequired: input.locationPhotoRequired ?? false,
  });
  if (holdDays > 0) {
    await repository.addEntries(
      tx,
      [...holds.entries()].map(([year, days]) => ({
        employeeId: input.employeeId,
        companyId: input.companyId,
        year,
        kind: "HOLD" as const,
        days: -days,
        requestId: created.id,
        createdByAccount: input.accountId,
      })),
    );
  }
  const chain = await resolveApprovalChain(input.employeeId, tx);
  const approval = await createApprovalRequest(tx, {
    subjectType: subjectOf(input.type.category),
    subjectId: created.id,
    requesterEmployeeId: input.employeeId,
    companyId: input.companyId,
    managerEmployeeId: input.managerEmployeeId,
    mode: "TIERED",
    chain,
  });
  return { request: created, approval, charged: holdDays };
}

/**
 * TM-D98: potongan cron cuti bersama (COLLECTIVE −1, + EXPIRE +1 pasangannya bila sisa sudah hangus) di
 * rentang pengajuan dibatalkan dengan entri pembalik — buku besar tidak pernah dihapus — lalu label
 * LEAVE_NO_REQUEST dilepas. Pengajuan kemudian menahan saldo seperti biasa (total tetap −1).
 */
async function cancelCollectiveCharges(
  tx: repository.LeaveTx,
  input: Pick<InsertLeaveInput, "employeeId" | "startDate" | "endDate">,
) {
  const rows = await repository.collectiveCharges(
    tx,
    input.employeeId,
    toDate(input.startDate),
    toDate(input.endDate),
  );
  const open = rows.filter(
    (r) =>
      (r.kind === "COLLECTIVE" ? (r._sum.days ?? 0) < 0 : (r._sum.days ?? 0) > 0) && r.workDate,
  );
  if (open.length === 0) return;
  await repository.addEntries(
    tx,
    open.map((r) => {
      const date = toIso(r.workDate as Date);
      return {
        employeeId: input.employeeId,
        companyId: r.companyId,
        year: r.year,
        kind: r.kind,
        days: -(r._sum.days ?? 0),
        workDate: r.workDate,
        note:
          r.kind === "COLLECTIVE"
            ? `Potongan cuti bersama ${date} dibatalkan — diganti pengajuan`
            : `Cuti bersama ${date} diganti pengajuan — sisa kembali hangus`,
      };
    }),
  );
  const dates = open.filter((r) => r.kind === "COLLECTIVE").map((r) => toIso(r.workDate as Date));
  await releaseNoRequestLeaveDays(tx, input.employeeId, dates);
}

/** TM-D46: pengajuan baru → approver yang sedang ditunggu (atasan tingkat giliran) + HR PT. */
export async function notifyNewRequest(
  row: repository.RequestRow,
  employeeName: string,
  label: string,
) {
  const dates = row.workDates.map(toIso);
  const charged = annualChargedDates(row.type, dates).length;
  await notifyPendingApprovers(subjectOf(row.category), row.id, row.employeeId, {
    type: "leave.request_new",
    title: `${label} ${row.type.name} dari ${employeeName}`,
    body: `${dateLabel(toIso(row.startDate))} – ${dateLabel(toIso(row.endDate))} (${row.days} hari${
      charged > 0 && row.category !== "ANNUAL" ? `, ${charged} hari memotong cuti tahunan` : ""
    }).`,
    link: "/time/persetujuan-cuti",
    dedupeKey: `tm-leave-new:${row.id}`,
    target: { type: "LEAVE_REQUEST", id: row.id },
  });
}

/** MOB-D22: retry dengan kunci sama → pengajuan yang sudah tercatat (bukan 409); milik orang lain → 409. */
async function replayLeaveRequest(ctx: RequestContext, employeeId: string, key: string) {
  const existing = await repository.findRequestByIdempotencyKey(key);
  if (!existing) return null;
  if (existing.employeeId !== employeeId) {
    throw new ConflictError("Kunci permintaan sudah dipakai. Ajukan ulang.");
  }
  return (await toDtos(ctx, [existing]))[0] as LeaveRequestDto;
}

export async function createLeaveRequest(
  ctx: RequestContext,
  input: LeaveRequestInput,
  idempotencyKey?: string,
): Promise<LeaveRequestDto> {
  const employeeId = selfEmployee(ctx);
  if (idempotencyKey) {
    const replay = await replayLeaveRequest(ctx, employeeId, idempotencyKey);
    if (replay) return replay;
  }
  try {
    return await submitLeaveRequest(ctx, employeeId, input, idempotencyKey);
  } catch (error) {
    // Dua permintaan dengan kunci sama bersamaan: yang kalah (indeks unik / cek tumpang-tindih)
    // mengembalikan hasil yang menang.
    if (idempotencyKey) {
      const replay = await replayLeaveRequest(ctx, employeeId, idempotencyKey);
      if (replay) return replay;
    }
    throw error;
  }
}

async function submitLeaveRequest(
  ctx: RequestContext,
  employeeId: string,
  input: LeaveRequestInput,
  idempotencyKey: string | undefined,
): Promise<LeaveRequestDto> {
  if (!policy.canRequestLeave(ctx.actor, employeeId)) throw new ForbiddenError();
  const employee = await employeeDirectory.employeeById(employeeId);
  if (!employee?.isActive) throw new ForbiddenError("Karyawan tidak aktif.");
  await ensureDefaultTypes();
  const type = await repository.findType(input.leaveTypeId);
  if (!type?.isActive) throw new BusinessRuleError("Jenis cuti/izin tidak tersedia.");
  if (!input.reason && !isCollectiveType(type)) throw reasonMissing();

  const dates = await countedDates(employeeId, input.startDate, input.endDate);
  if (dates.length === 0) {
    throw new BusinessRuleError("Tidak ada hari kerja jadwal pada rentang ini (semua OFF/libur).");
  }
  // TM-D94: hari wajib cuti bersama; alasan kosong (hanya boleh untuk jenis ini) → nama hari kalender.
  const collectiveReason = await assertCollectiveDates(type, dates);
  const reason = input.reason ?? (collectiveReason as string);
  // Izin boleh melebihi batas (kelebihan memotong cuti tahunan); batas tetap berlaku untuk sakit.
  if (
    type.category === "SICK" &&
    type.maxDaysPerRequest !== null &&
    dates.length > type.maxDaysPerRequest
  ) {
    throw new BusinessRuleError(
      `${type.name} maksimal ${type.maxDaysPerRequest} hari per pengajuan.`,
    );
  }
  const charged = annualChargedDates(type, dates);
  const today = await settingsToday();
  // TM-D9/TM-D104: saldo tahun hari pertama sudah hangus (lewat 31 Maret berikutnya) → tidak bisa dipakai.
  const chargeYear = chargeYearOf(dates) as number;
  if (charged.length > 0 && isLeaveYearExpired(chargeYear, today)) {
    throw new BusinessRuleError(
      `Saldo cuti ${chargeYear} sudah hangus (${dateLabel(leaveBalanceLastDay(chargeYear))}); cuti tahunan untuk tanggal tersebut tidak bisa diajukan lagi.`,
    );
  }
  // TM-D9: pengajuan ulang dari pengajuan yang ditolak (≤ 6 bulan sejak penolakan pertama, tanggal ke depan).
  let resubmitOf: repository.RequestRow | null = null;
  if (input.resubmitOfId) {
    resubmitOf = await repository.findRequest(input.resubmitOfId);
    if (!resubmitOf || resubmitOf.employeeId !== employeeId) {
      throw new NotFoundError("Pengajuan asal tidak ditemukan.");
    }
    if (resubmitOf.status !== "REJECTED") {
      throw new BusinessRuleError("Hanya pengajuan yang ditolak yang bisa diajukan ulang.");
    }
    const root = await rootRejectedOn(resubmitOf);
    const until = root ? leaveResubmitDeadline(root) : null;
    if (!until || today > until) {
      throw new BusinessRuleError(
        `Batas pengajuan ulang sudah lewat${until ? ` (paling lambat ${dateLabel(until)})` : ""}.`,
      );
    }
    if (input.startDate <= today) {
      throw new BusinessRuleError(
        "Pengajuan ulang hanya untuk tanggal ke depan (mulai besok atau setelahnya).",
      );
    }
    if ((await repository.activeResubmissions([resubmitOf.id])).size > 0) {
      throw new ConflictError("Pengajuan ini sudah diajukan ulang.");
    }
  }
  // TM-D50: hutang baru tidak dibolehkan (dicek ulang di transaksi dengan kunci saldo). Setelah cek
  // kepemilikan pengajuan asal supaya pengajuan ulang milik orang lain tetap 404.
  if (charged.length > 0 && !isCollectiveType(type)) {
    const plan = await chargePlan(employeeId, charged, today);
    if (plan.shortfall > 0) {
      throw insufficientBalance(type, plan.year, plan.available, charged.length, plan.fromYear);
    }
  }
  await assertAttachment(employeeId, type, dates.length, input.attachmentPath);
  // TM-D68/D73/TM-OD4 b: foto lokasi — di dalam masa cuti wajib ada sekarang (saklar menyala).
  const now = new Date();
  const locationRequired = type.requiresLocationPhoto && (await locationSwitchOn());
  const phase = phaseOf(today, input.startDate, input.endDate);
  if (input.locationPhoto && !type.requiresLocationPhoto) {
    throw new BusinessRuleError(`${type.name} tidak memakai foto lokasi.`);
  }
  const photo = input.locationPhoto
    ? await preparePhoto(
        employeeId,
        input.locationPhoto,
        { start: input.startDate, end: input.endDate },
        now,
      )
    : null;
  if (locationRequired && phase === "DURING" && !photo) throw photoRequiredError(type.name);
  for (const date of [dates[0], dates[dates.length - 1]] as string[]) {
    if (await isDateClosed(employee.companyId, date)) {
      throw new BusinessRuleError("Periode absensi pada rentang ini sudah ditutup.");
    }
  }
  const range = [toDate(input.startDate), toDate(input.endDate)] as const;
  const overlap = await repository.overlapping(employeeId, ...range);
  // TM-D38: laporan "Saya tidak masuk" yang masih terbuka juga menutup rentangnya.
  const reported = await repository.overlappingReports(employeeId, ...range);
  if (overlap.length > 0 || reported.length > 0) {
    throw new ConflictError("Sudah ada pengajuan cuti/izin/sakit pada rentang ini.");
  }
  const punched = await datesWithPunches(employeeId, dates);
  if (punched.length > 0) {
    throw new BusinessRuleError(`Sudah ada absen pada ${punched.join(", ")}; tidak bisa diajukan.`);
  }

  const row = await repository.withTransaction(async (tx) => {
    const { request: created } = await insertLeaveRequest(tx, {
      employeeId,
      companyId: employee.companyId,
      managerEmployeeId: employee.managerId,
      type,
      dates,
      startDate: input.startDate,
      endDate: input.endDate,
      reason,
      attachmentPath: input.attachmentPath ?? null,
      resubmittedFromId: resubmitOf?.id ?? null,
      idempotencyKey: idempotencyKey ?? null,
      accountId: ctx.actor.accountId,
      locationPhotoRequired: locationRequired,
    });
    if (photo) {
      await writePhoto(
        tx,
        { employeeId, companyId: employee.companyId },
        { leaveRequestId: created.id },
        photo,
      );
    }
    if (resubmitOf) await repository.lockRequest(tx, resubmitOf.id);
    if (
      resubmitOf &&
      ((await repository.activeResubmissions([resubmitOf.id], tx)).get(resubmitOf.id) ?? 0) > 1
    ) {
      throw new ConflictError("Pengajuan ini sudah diajukan ulang.");
    }
    return photo ? ((await repository.findRequest(created.id, tx)) ?? created) : created;
  });
  await notifyNewRequest(row, employee.fullName, resubmitOf ? "Pengajuan ulang" : "Pengajuan");
  // TM-OD4 b: diajukan setelah masa cuti tanpa foto → boleh, HR PT diberi tahu sekali.
  if (locationRequired && phase === "AFTER" && !photo) {
    await notifyLocationMissing(row, employee.fullName, now);
  }
  await audit(ctx, "leave.request.create", row.id, null, {
    type: type.code,
    startDate: input.startDate,
    endDate: input.endDate,
    days: dates.length,
    annualDays: charged.length,
    locationPhotoRequired: locationRequired,
    locationPhoto: photo !== null,
    ...(resubmitOf ? { resubmitOfId: resubmitOf.id } : {}),
  });
  return (await toDtos(ctx, [row]))[0] as LeaveRequestDto;
}

/** Lepas tahanan saldo milik pengajuan (+ opsional ubah jadi terpakai). */
async function settleHolds(
  tx: repository.LeaveTx,
  row: repository.RequestRow,
  convertToUse: boolean,
  accountId: string | null,
) {
  const held = await repository.heldByYear(tx, row.id);
  const entries: Parameters<typeof repository.addEntries>[1] = [];
  for (const [year, days] of held) {
    if (days === 0) continue;
    const base = {
      employeeId: row.employeeId,
      companyId: row.companyId,
      year,
      requestId: row.id,
      createdByAccount: accountId,
    };
    entries.push({ ...base, kind: "RELEASE", days });
    if (convertToUse) {
      entries.push({ ...base, kind: "USE", days: -days });
    } else if (days > 0 && isLeaveYearExpired(year, await settingsToday())) {
      // TM-D9: tahanan yang dilepas setelah saldo tahun itu hangus tidak menghidupkan saldo lagi —
      // hanya bagian yang membuat saldo positif yang ikut hangus (hutang nyata tetap hutang).
      await repository.lockEmployeeYear(tx, row.employeeId, year);
      const after =
        ((await repository.balances([row.employeeId], [year], tx)).get(
          `${row.employeeId}|${year}`,
        ) ?? 0) + days;
      const expire = Math.min(days, Math.max(0, after));
      if (expire > 0) {
        entries.push({
          ...base,
          kind: "EXPIRE",
          days: -expire,
          note: `Tahanan dilepas setelah sisa ${year} hangus`,
        });
      }
    }
  }
  await repository.addEntries(tx, entries);
}

export async function cancelLeaveRequest(
  ctx: RequestContext,
  id: string,
): Promise<LeaveRequestDto> {
  const row = await repository.findRequest(id);
  if (!row || row.employeeId !== ctx.actor.employeeId) throw new NotFoundError();
  if (row.status !== "PENDING") {
    throw new BusinessRuleError("Hanya pengajuan yang masih menunggu yang bisa dibatalkan.");
  }
  // Q2 Paket A: pengajuan dari lapor cepat tidak bisa dibatalkan (keputusan otomatis hari ke-7 tetap berlaku).
  if (row.report) {
    throw new BusinessRuleError(
      'Pengajuan dari laporan "Saya tidak masuk" tidak bisa dibatalkan; tunggu keputusan.',
    );
  }
  const updated = await repository.withTransaction(async (tx) => {
    await cancelApprovalRequest(tx, subjectOf(row.category), row.id);
    await settleHolds(tx, row, false, ctx.actor.accountId);
    return repository.updateRequest(tx, row.id, { status: "CANCELLED", decidedAt: new Date() });
  });
  await audit(ctx, "leave.request.cancel", row.id, { status: row.status }, { status: "CANCELLED" });
  return (await toDtos(ctx, [updated]))[0] as LeaveRequestDto;
}

/** TM-D55: label hari cuti per konsekuensi penolakan lapor cepat. */
export const CONSEQUENCE_LABEL: Record<LeaveRejectConsequence, string> = {
  ANNUAL: "LEAVE_ANNUAL_CUT",
  UNPAID: "LEAVE_UNPAID",
};

/**
 * TM-D43: buku besar saat konsekuensi berubah `from` → `to`. ANNUAL = terpakai −hari (tahun beban = tahun
 * hari pertama); TM-D50: hanya sebatas saldo tersedia (tanpa hutang baru; tahun yang sudah hangus = 0),
 * sisanya tanpa upah. UNPAID = tanpa potongan (data saja). Kembali dari ANNUAL dicatat sebagai pembalik
 * sebesar potongan yang benar-benar tercatat (USE +hari) agar riwayat utuh.
 */
export async function applyConsequence(
  tx: repository.LeaveTx,
  row: repository.RequestRow,
  from: LeaveRejectConsequence | null,
  to: LeaveRejectConsequence,
  accountId: string | null,
) {
  const dates = row.workDates.map(toIso);
  if (dates.length === 0 || from === to) return;
  const base = {
    employeeId: row.employeeId,
    companyId: row.companyId,
    kind: "USE" as const,
    requestId: row.id,
    createdByAccount: accountId,
  };
  if (to === "ANNUAL") {
    for (const year of chargeYears(dates)) {
      await repository.lockEmployeeYear(tx, row.employeeId, year);
    }
    // TM-D104: sisa tahun lalu dulu s.d. 31 Maret; tahun yang sudah hangus tidak menanggung apa pun.
    const today = await settingsToday();
    const plan = await chargePlan(row.employeeId, dates, today, tx);
    const entries = [...plan.byYear].flatMap(([year, days]) => {
      const available = isLeaveYearExpired(year, today) ? 0 : (plan.balances.get(year) ?? 0);
      const charge = days - annualShortfall(days, available);
      return charge > 0
        ? [{ ...base, year, days: -charge, note: "Lapor cepat ditolak — potong cuti tahunan" }]
        : [];
    });
    await repository.addEntries(tx, entries);
    return;
  }
  if (from !== "ANNUAL") return;
  const used = await repository.heldByYear(tx, row.id, ["USE"]);
  await repository.addEntries(
    tx,
    [...used].flatMap(([year, days]) =>
      days > 0
        ? [
            {
              ...base,
              year,
              days,
              note: "Konsekuensi diubah ke tanpa upah — potongan dikembalikan",
            },
          ]
        : [],
    ),
  );
}

/**
 * TM-D50/TM-D64: pembagian hari lapor cepat yang ditolak — hari pertama sebanyak potongan tercatat
 * berlabel "Potong cuti", sisanya "Tanpa upah". Konsekuensi UNPAID → semua tanpa upah.
 */
async function consequenceSplit(
  tx: repository.LeaveTx,
  row: repository.RequestRow,
  consequence: LeaveRejectConsequence,
) {
  const dates = row.workDates.map(toIso).sort();
  const used =
    consequence === "ANNUAL"
      ? ((await repository.usedDaysByRequest([row.id], tx)).get(row.id) ?? 0)
      : 0;
  return { cut: dates.slice(0, used), unpaid: dates.slice(used) };
}

/** TM-D43: label hari diganti sesuai konsekuensi baru (dipanggil sesudah applyConsequence). */
export async function relabelConsequence(
  tx: repository.LeaveTx,
  row: repository.RequestRow,
  to: LeaveRejectConsequence,
) {
  const split = await consequenceSplit(tx, row, to);
  const remove = Object.values(CONSEQUENCE_LABEL);
  for (const [dates, label] of [
    [split.cut, CONSEQUENCE_LABEL.ANNUAL],
    [split.unpaid, CONSEQUENCE_LABEL.UNPAID],
  ] as const) {
    if (dates.length === 0) continue;
    await relabelLeaveDays(tx, { employeeId: row.employeeId, dates, add: [label], remove });
  }
}

/**
 * TM-D50/TM-D64: hari lapor cepat yang disetujui tetapi tidak tertutup saldo (tahanan dibatasi saldo saat
 * dibuat) → tanpa upah. Hanya pengajuan dari lapor cepat; pengajuan biasa selalu ditahan penuh.
 */
function unpaidApprovedDates(row: repository.RequestRow, held: number) {
  if (!row.report) return [];
  return annualChargedDates(row.type, row.workDates.map(toIso)).slice(Math.max(0, held));
}

/** Status final dari mesin approval → saldo & penandaan hari (dipanggil di transaksi keputusan). */
export function registerLeaveIntegrations() {
  const handler = async (
    tx: repository.LeaveTx,
    event: {
      subjectId: string;
      status: "APPROVED" | "REJECTED" | "CANCELLED";
      decidedAt: Date;
      afterCommit: AfterCommit;
    },
  ) => {
    const row = await repository.findRequest(event.subjectId, tx);
    if (row?.status !== "PENDING") return;
    const held = [...(await repository.heldByYear(tx, row.id)).values()].reduce((t, d) => t + d, 0);
    await settleHolds(tx, row, event.status === "APPROVED", null);
    const unpaid = event.status === "APPROVED" ? unpaidApprovedDates(row, held) : [];
    if (event.status === "APPROVED") {
      const target = {
        employeeId: row.employeeId,
        companyId: row.companyId,
        managerEmployeeId: row.managerEmployeeId,
      };
      const unpaidSet = new Set(unpaid);
      await markLeaveDays(tx, {
        ...target,
        dates: row.workDates.map(toIso).filter((d) => !unpaidSet.has(d)),
      });
      // TM-D64: kelebihan lapor cepat di atas saldo = cuti berlabel "Tanpa upah".
      if (unpaid.length > 0) {
        await markLeaveDays(tx, { ...target, dates: unpaid, labels: [CONSEQUENCE_LABEL.UNPAID] });
      }
    }
    // TM-D43/D55: lapor cepat ditolak → konsekuensi bawaan "Potong cuti" (penolak/HR boleh mengubah),
    // hari dicatat cuti berlabel, bukan Alpha. Pengajuan biasa yang ditolak tidak berubah (Q5).
    const consequence: LeaveRejectConsequence | null =
      event.status === "REJECTED" && row.report ? "ANNUAL" : null;
    if (consequence) {
      await applyConsequence(tx, row, null, consequence, null);
      // TM-D50: potongan sebatas saldo; hari sisanya berlabel "Tanpa upah".
      const split = await consequenceSplit(tx, row, consequence);
      for (const [dates, label] of [
        [split.cut, CONSEQUENCE_LABEL.ANNUAL],
        [split.unpaid, CONSEQUENCE_LABEL.UNPAID],
      ] as const) {
        if (dates.length === 0) continue;
        await markLeaveDays(tx, {
          employeeId: row.employeeId,
          companyId: row.companyId,
          managerEmployeeId: row.managerEmployeeId,
          dates,
          labels: [label],
        });
      }
      await writeAudit(
        {
          actorAccountId: null,
          action: "leave.request.consequence",
          entityType: "leave",
          entityId: row.id,
          before: { rejectConsequence: null },
          after: { rejectConsequence: consequence, days: row.days, default: true },
          reason: "Bawaan saat lapor cepat ditolak (TM-D43)",
        },
        tx,
      );
    }
    await repository.updateRequest(tx, row.id, {
      status: event.status,
      decidedAt: event.decidedAt,
      ...(consequence ? { rejectConsequence: consequence } : {}),
    });
    if (event.status === "APPROVED" || event.status === "REJECTED") {
      const approved = event.status === "APPROVED";
      // Setelah commit: keputusan yang batal tidak mengirim notifikasi.
      event.afterCommit(() =>
        notifyEmployees([
          {
            employeeId: row.employeeId,
            type: "leave.request_decided",
            title: `${row.type.name} ${dateLabel(toIso(row.startDate))} ${
              approved ? "disetujui" : "ditolak"
            }`,
            body: approved
              ? unpaid.length > 0
                ? `${row.days} hari tercatat sebagai cuti/izin; ${unpaid.length} hari tanpa upah karena saldo cuti tahunan tidak cukup.`
                : `${row.days} hari tercatat sebagai cuti/izin.`
              : consequence
                ? `${row.days} hari dicatat "${LEAVE_REJECT_CONSEQUENCE_LABELS[consequence]}". Lihat catatan penolakan di halaman Cuti.`
                : "Tahanan saldo dikembalikan. Lihat catatan penolakan di halaman Cuti.",
            link: "/absen/cuti",
            dedupeKey: `tm-leave-decided:${row.id}`,
            target: { type: "LEAVE_REQUEST", id: row.id },
          },
        ]),
      );
    }
  };
  registerApprovalHandler("LEAVE", handler);
  registerApprovalHandler("PERMIT", handler);
}

export async function myLeave(ctx: RequestContext, now = new Date()) {
  const employeeId = selfEmployee(ctx);
  const year = Number((await settingsToday(now)).slice(0, 4));
  const ledger = await repository.ledgerOf(employeeId, [year - 1, year]);
  const requests = await repository.listRequests({ employeeId });
  return {
    year,
    balances: [year - 1, year].map((y) =>
      summarize(
        y,
        ledger.filter((r) => r.year === y),
      ),
    ),
    // TM-D104: sisa tahun lalu dipakai lebih dulu s.d. 31 Maret; saldo tahun ini berlaku s.d. 31 Maret depan.
    carryUntil: leaveBalanceLastDay(year - 1),
    expiresOn: leaveBalanceLastDay(year),
    ledger: ledger.slice(0, 50).map((r) => ({
      id: r.id,
      year: r.year,
      kind: r.kind,
      days: r.days,
      workDate: r.workDate ? toIso(r.workDate) : null,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
    requests: await toDtos(ctx, requests),
  };
}

export interface RequestListQuery {
  scope: "inbox" | "all";
  companyId?: string | undefined;
  status?: string | undefined;
}

export async function listLeaveRequests(
  ctx: RequestContext,
  query: RequestListQuery,
): Promise<LeaveRequestDto[]> {
  const actor = ctx.actor;
  if (query.scope === "inbox") {
    const actionable = [
      ...(await listActionable(actor, "LEAVE", { includeOverride: true })),
      ...(await listActionable(actor, "PERMIT", { includeOverride: true })),
    ];
    let rows = await repository.requestsByIds(actionable.map((a) => a.subjectId));
    if (query.companyId) rows = rows.filter((r) => r.companyId === query.companyId);
    return toDtos(ctx, rows, true);
  }
  const where: Record<string, unknown> = { ...hiddenFilter(actor, "employeeId") };
  if (query.status) where.status = query.status;
  if (actor.role === "SUPER_ADMIN") {
    if (query.companyId) where.companyId = query.companyId;
  } else if (actor.role === "HR_ADMIN") {
    const scope = [...(actor.companyIds ?? [])];
    if (query.companyId && !scope.includes(query.companyId)) throw new ForbiddenError();
    where.companyId = query.companyId ?? { in: scope };
  } else if (actor.employeeId) {
    // TM-D48: approver rantai (tingkat mana pun) melihat pengajuan rantainya; MANAGER juga timnya.
    const chain = await chainRequestIds(actor.employeeId);
    const team =
      actor.role === ROLE.MANAGER ? await employeeDirectory.teamIds(actor.employeeId) : [];
    where.OR = [{ employeeId: { in: team } }, { id: { in: [...chain] } }];
    if (query.companyId) where.companyId = query.companyId;
  } else {
    throw new ForbiddenError();
  }
  return toDtos(ctx, await repository.listRequests(where), true);
}

/** TM-D48: id pengajuan cuti/izin yang approver rantainya mencakup karyawan ini. */
async function chainRequestIds(employeeId: string) {
  const [leave, permit] = await Promise.all([
    chainSubjectsOf("LEAVE", employeeId),
    chainSubjectsOf("PERMIT", employeeId),
  ]);
  return new Set([...leave, ...permit]);
}

/** Pengajuan terlihat oleh aktor (pemilik, atasan snapshot, approver rantai, HR PT, SA). */
export async function canSeeRequest(ctx: RequestContext, row: repository.RequestRow) {
  const target = {
    employeeId: row.employeeId,
    companyId: row.companyId,
    managerId: row.managerEmployeeId,
  };
  if (policy.canViewEmployeeLeave(ctx.actor, target)) return true;
  const chain =
    ctx.actor.employeeId !== null &&
    (await isChainApprover(subjectOf(row.category), row.id, ctx.actor.employeeId));
  return policy.canViewEmployeeLeave(ctx.actor, target, chain);
}

export async function getLeaveRequest(ctx: RequestContext, id: string): Promise<LeaveRequestDto> {
  const row = await repository.findRequest(id);
  if (!row) throw new NotFoundError();
  if (!(await canSeeRequest(ctx, row))) throw new NotFoundError();
  return (await toDtos(ctx, [row], true))[0] as LeaveRequestDto;
}

// ── Saldo per PT, penyesuaian, import ──────────────────────────────────────────

export interface BalanceRow extends BalanceSummary {
  employee: { id: string; fullName: string; employeeNumber: string | null };
  carryBalance: number;
}

export async function balanceTable(
  ctx: RequestContext,
  companyId: string,
  year: number,
  q?: string,
): Promise<BalanceRow[]> {
  if (!policy.canManageBalances(ctx.actor, companyId)) throw new ForbiddenError();
  const employees = await employeeDirectory.activeEmployeesInCompany(ctx.actor, companyId, q, 1000);
  const ids = employees.map((e) => e.id);
  const [sums, carry] = await Promise.all([
    repository.sumsByKind(ids, year),
    repository.balances(ids, [year - 1]),
  ]);
  const byEmployee = new Map<string, { kind: LeaveLedgerKind; days: number }[]>();
  for (const s of sums) {
    const list = byEmployee.get(s.employeeId) ?? [];
    list.push({ kind: s.kind, days: s._sum.days ?? 0 });
    byEmployee.set(s.employeeId, list);
  }
  return employees
    .map((e) => ({
      ...summarize(year, byEmployee.get(e.id) ?? []),
      employee: { id: e.id, fullName: e.fullName, employeeNumber: e.employeeNumber },
      carryBalance: carry.get(`${e.id}|${year - 1}`) ?? 0,
    }))
    .sort((a, b) => a.employee.fullName.localeCompare(b.employee.fullName, "id"));
}

export async function employeeLedger(ctx: RequestContext, employeeId: string, year: number) {
  await employeeFor(ctx, employeeId);
  const rows = await repository.ledgerOf(employeeId, [year]);
  return {
    summary: summarize(year, rows),
    entries: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      days: r.days,
      workDate: r.workDate ? toIso(r.workDate) : null,
      requestId: r.requestId,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function adjustBalance(ctx: RequestContext, input: LeaveAdjustInput) {
  const employee = await employeeDirectory.employeeById(input.employeeId);
  if (!employee || isHiddenEmployee(ctx.actor, employee.id)) throw new NotFoundError();
  if (!policy.canManageBalances(ctx.actor, employee.companyId)) throw new ForbiddenError();
  if (
    !policy.canAdjustBalance(ctx.actor, { employeeId: employee.id, companyId: employee.companyId })
  ) {
    throw new ForbiddenError("Anda tidak boleh mengubah saldo cuti milik sendiri.");
  }
  await repository.withTransaction((tx) =>
    repository.addEntries(tx, [
      {
        employeeId: employee.id,
        companyId: employee.companyId,
        year: input.year,
        kind: "ADJUST",
        days: input.days,
        note: input.note,
        createdByAccount: ctx.actor.accountId,
      },
    ]),
  );
  await audit(ctx, "leave.balance.adjust", employee.id, null, input);
  return employeeLedger(ctx, employee.id, input.year);
}

/** TM-D88: penanda entri ADJUST hasil import saldo; dibaca `grantAnnual` agar saldo import tidak didobel. */
export const importNotePrefix = (year: number) => `Import saldo ${year}:`;

export async function importBalances(
  ctx: RequestContext,
  input: LeaveBalanceImportInput,
  commit: boolean,
) {
  if (!policy.canManageBalances(ctx.actor, input.companyId)) throw new ForbiddenError();
  const employees = await employeeDirectory.employeesByNumbers(
    ctx.actor,
    input.companyId,
    input.rows.map((r) => r.employeeNumber),
  );
  const issues: { index: number; employeeNumber: string; message: string }[] = [];
  const rejectedSelf = new Set<number>();
  let hasBlockingIssues = false;
  const seen = new Set<string>();
  input.rows.forEach((row, index) => {
    if (!employees.has(row.employeeNumber)) {
      hasBlockingIssues = true;
      issues.push({
        index,
        employeeNumber: row.employeeNumber,
        message: "NIP tidak ditemukan di perusahaan ini.",
      });
    } else if (seen.has(row.employeeNumber)) {
      hasBlockingIssues = true;
      issues.push({
        index,
        employeeNumber: row.employeeNumber,
        message: "NIP muncul lebih dari sekali.",
      });
    }
    const employee = employees.get(row.employeeNumber);
    if (
      employee &&
      !policy.canAdjustBalance(ctx.actor, {
        employeeId: employee.id,
        companyId: employee.companyId,
      })
    ) {
      rejectedSelf.add(index);
      issues.push({
        index,
        employeeNumber: row.employeeNumber,
        message: "Anda tidak boleh mengubah saldo cuti milik sendiri.",
      });
    }
    seen.add(row.employeeNumber);
  });
  const ids = [...employees.values()].map((e) => e.id);
  const current = await repository.balances(ids, [input.year]);
  const changes = input.rows
    .map((row, index) => {
      const employee = employees.get(row.employeeNumber);
      if (!employee || rejectedSelf.has(index)) return null;
      const before = current.get(`${employee.id}|${input.year}`) ?? 0;
      return { employee, before, after: row.balance, diff: row.balance - before };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);
  // Kesalahan umum tetap semua-atau-tidak; baris diri sendiri ditolak tanpa menghalangi baris lain.
  if (!commit || hasBlockingIssues) {
    if (commit)
      throw new BusinessRuleError(
        "Masih ada baris bermasalah; perbaiki lalu pratinjau ulang.",
        issues,
      );
    return {
      total: input.rows.length,
      changed: changes.filter((c) => c.diff !== 0).length,
      issues,
      saved: 0,
    };
  }
  // TM-D99: selisih 0 tetap dicatat (ADJUST 0 hari) sebagai penanda import agar `grantAnnual` melewatinya.
  // TM-D100: saldo dibaca ULANG di dalam kunci grant — grant yang commit di antara pratinjau & simpan ikut
  // diperhitungkan, jadi saldo akhir = angka import (tidak dobel).
  const changed = await repository.withTransaction(async (tx) => {
    await repository.lockGrantYear(tx, input.year);
    const fresh = await repository.balances(
      changes.map((c) => c.employee.id),
      [input.year],
      tx,
    );
    const entries = changes.map((c) => {
      const before = fresh.get(`${c.employee.id}|${input.year}`) ?? 0;
      return {
        employeeId: c.employee.id,
        companyId: c.employee.companyId,
        year: input.year,
        kind: "ADJUST" as const,
        days: c.after - before,
        note: `${importNotePrefix(input.year)} ${before} → ${c.after}`,
        createdByAccount: ctx.actor.accountId,
      };
    });
    await repository.addEntries(tx, entries);
    return entries.filter((e) => e.days !== 0).length;
  });
  await audit(ctx, "leave.balance.import", null, null, {
    companyId: input.companyId,
    year: input.year,
    rows: input.rows.length,
    changed,
  });
  return { total: input.rows.length, changed, issues, saved: changed };
}

// ── Pekerjaan harian (cron `leave-daily`) ──────────────────────────────────────

export async function ensureYear(year: number) {
  return (
    (await repository.findYear(year)) ??
    repository.upsertYear(year, { quota: DEFAULT_ANNUAL_QUOTA, isActive: true })
  );
}

/**
 * Jatah penuh / prorata (TM-D103) untuk setiap karyawan aktif yang tanggal masuknya sudah tiba (≤ `today`,
 * zona pengaturan TM). Dijalankan cron setiap hari (TM-D89): karyawan baru mendapat jatah saat mulai kerja.
 * Karyawan yang sudah punya GRANT atau ADJUST hasil import saldo tahun itu dilewati (TM-D88; TM-D103
 * diperbarui: GRANT lama tidak di-top-up, koreksi lewat import HR). `grantedAt` hanya diisi sekali.
 */
export async function grantAnnual(year: number, today?: string): Promise<{ granted: number }> {
  const master = await ensureYear(year);
  if (!master.isActive) return { granted: 0 };
  const asOf = today ?? (await settingsToday());
  const employees = (await employeeDirectory.activeEmployeesForGrant()).filter(
    (employee) => toIso(employee.joinDate) <= asOf,
  );
  // TM-D100: dikunci per tahun & daftar "sudah dapat" dibaca di transaksi — grant serentak tidak dobel.
  const granted = await repository.withTransaction(async (tx) => {
    await repository.lockGrantYear(tx, year);
    const done = await repository.employeesWithGrantOrImport(year, importNotePrefix(year), tx);
    const entries = employees.flatMap((employee) => {
      const days = prorataDays(toIso(employee.joinDate), year, master.quota);
      if (days <= 0 || done.has(employee.id)) return [];
      return [
        {
          employeeId: employee.id,
          companyId: employee.companyId,
          year,
          kind: "GRANT" as const,
          days,
          note: days === master.quota ? "Jatah penuh" : `Prorata ${days} bulan kerja`,
        },
      ];
    });
    await repository.addEntries(tx, entries);
    return entries.length;
  });
  if (!master.grantedAt) await repository.markYear(year, { grantedAt: new Date() });
  return { granted };
}

/**
 * Akhir Januari: hutang nyata tahun lalu dipotong dari jatah baru sebanyak yang tersedia. TM-D105 (per
 * karyawan): hanya bila saldo `year` sudah ada (GRANT atau ADJUST import). Belum ada (mis. jatah otomatis
 * dimatikan TM-D102) → karyawan dilewati, `settledAt` tidak diisi selama masih ada karyawan AKTIF berutang
 * yang dilewati (cron mencoba lagi besok; nonaktif diselesaikan lewat hak keluar). Ber-import saldo `year`
 * → angka import = saldo final HR (sudah net hutang): tidak dipotong lagi, hutang `year − 1` ditutup.
 */
export async function settleDebts(
  year: number,
): Promise<{ settled: number; remainingDebt: number; waiting: number }> {
  await ensureYear(year);
  // TM-D9: hanya hutang NYATA — tahanan pengajuan yang masih menunggu bukan hutang (bisa ditolak).
  const previous = (await repository.employeesWithLedger(year - 1, { excludeHolds: true })).filter(
    (row) => (row._sum.days ?? 0) < 0,
  );
  const prefix = importNotePrefix(year);
  const ready = await repository.employeesWithGrantOrImport(year, prefix);
  const imported = await repository.employeesWithImport(year, prefix);
  const people = await employeeDirectory.employeesByIds(previous.map((r) => r.employeeId));
  let settled = 0;
  let remainingDebt = 0;
  let waiting = 0;
  for (const row of previous) {
    if (!ready.has(row.employeeId)) {
      if (people.get(row.employeeId)?.isActive) waiting++;
      continue;
    }
    const base = { employeeId: row.employeeId, companyId: row.companyId, kind: "SETTLE" as const };
    // Dikunci per (karyawan, tahun) — urutan tetap year−1 lalu year — dan SETTLE/saldo dibaca ulang di
    // transaksi: cron leave-daily & job SA "settle" yang jalan bersamaan tidak melunasi hutang dua kali.
    const outcome = await repository.withTransaction(async (tx) => {
      await repository.lockEmployeeYear(tx, row.employeeId, year - 1);
      await repository.lockEmployeeYear(tx, row.employeeId, year);
      if (await repository.hasEntry({ employeeId: row.employeeId, year, kind: "SETTLE" }, tx)) {
        return "skip" as const;
      }
      // Hutang dibaca ulang di bawah kunci: bila proses lain sudah menutupnya (termasuk jalur import yang
      // hanya menulis SETTLE di year−1), saldo nyata sudah ≥ 0 dan karyawan dilewati.
      const prevBalance = await repository.realBalance(tx, row.employeeId, year - 1);
      if (prevBalance >= 0) return "skip" as const;
      if (imported.has(row.employeeId)) {
        await repository.addEntries(tx, [
          {
            ...base,
            year: year - 1,
            days: -prevBalance,
            note: `Hutang ${year - 1} ditutup — saldo ${year} hasil import HR sudah net`,
          },
        ]);
        return "settled" as const;
      }
      const current =
        (await repository.balances([row.employeeId], [year], tx)).get(
          `${row.employeeId}|${year}`,
        ) ?? 0;
      const days = settlementDays(prevBalance, current);
      const partial = days < -prevBalance;
      if (days === 0) return partial ? ("remaining" as const) : ("skip" as const);
      await repository.addEntries(tx, [
        { ...base, year, days: -days, note: `Pelunasan hutang ${year - 1}` },
        { ...base, year: year - 1, days, note: `Dilunasi dari jatah ${year}` },
      ]);
      return partial ? ("settled-partial" as const) : ("settled" as const);
    });
    if (outcome === "settled" || outcome === "settled-partial") settled++;
    if (outcome === "remaining" || outcome === "settled-partial") remainingDebt++;
  }
  if (waiting === 0) await repository.markYear(year, { settledAt: new Date() });
  return { settled, remainingDebt, waiting };
}

/** "31 Maret 2027" / "31 Desember 2026" (TM-D108) untuk catatan buku besar. */
const lastDayText = (year: number) => {
  const last = leaveBalanceLastDay(year);
  return `31 ${last.endsWith("-03-31") ? "Maret" : "Desember"} ${last.slice(0, 4)}`;
};

/**
 * Sisa jatah tahun lalu (`year − 1`) yang masih positif hangus. D-072/TM-D104: dijalankan mulai 1 April
 * `year` (berlaku s.d. 31 Maret; TM-D108 saklar mati → mulai 1 Januari). Tahanan pengajuan yang masih menunggu terlindungi (sudah mengurangi
 * saldo); bila kemudian dilepas, dihanguskan di settleHolds.
 */
export async function expireCarry(year: number): Promise<{ expired: number }> {
  await ensureYear(year);
  const previous = await repository.employeesWithLedger(year - 1);
  let expired = 0;
  for (const row of previous) {
    if ((row._sum.days ?? 0) <= 0) continue;
    // Dikunci per (karyawan, tahun) & saldo dibaca ulang di transaksi: pelepasan tahanan yang terjadi
    // bersamaan tidak membuat sisa dihanguskan dua kali (hutang palsu).
    const done = await repository.withTransaction(async (tx) => {
      await repository.lockEmployeeYear(tx, row.employeeId, year - 1);
      const where = { employeeId: row.employeeId, year: year - 1, kind: "EXPIRE" as const };
      if (await repository.hasEntry({ ...where, requestId: null }, tx)) return false;
      const balance =
        (await repository.balances([row.employeeId], [year - 1], tx)).get(
          `${row.employeeId}|${year - 1}`,
        ) ?? 0;
      if (balance <= 0) return false;
      await repository.addEntries(tx, [
        {
          ...where,
          companyId: row.companyId,
          days: -balance,
          note: `Sisa ${year - 1} hangus ${lastDayText(year - 1)}`,
        },
      ]);
      return true;
    });
    if (done) expired++;
  }
  await repository.markYear(year, { expiredAt: new Date() });
  return { expired };
}

/** Cuti bersama yang sudah lewat: karyawan terjadwal kerja tanpa absen & tanpa pengajuan → −1 cuti. */
export async function chargeCollectiveLeave(date: string): Promise<{ charged: number }> {
  const holiday = (await holidaysBetween(date, date)).get(date);
  if (holiday?.kind !== "COLLECTIVE_LEAVE") return { charged: 0 };
  const candidates = await rosteredWithoutAttendance(date);
  const people = await employeeDirectory.employeesByIds(candidates);
  let charged = 0;
  const day = toDate(date);
  for (const employeeId of candidates) {
    const employee = people.get(employeeId);
    if (!employee?.isActive) continue;
    const done = await repository.withTransaction(async (tx) => {
      // TM-D98: semua cek dibaca di bawah kunci (karyawan, tahun) yang sama dengan insertLeaveRequest.
      for (const year of chargeYears([date])) {
        await repository.lockEmployeeYear(tx, employeeId, year);
      }
      const net = (await repository.collectiveCharges(tx, employeeId, day, day))
        .filter((r) => r.kind === "COLLECTIVE")
        .reduce((sum, r) => sum + (r._sum.days ?? 0), 0);
      if (net < 0) return false; // sudah dibebankan (bersih; pembalik TM-D98 membuka lagi)
      if ((await repository.overlapping(employeeId, day, day, tx)).length > 0) return false;
      // Laporan cepat terbuka: pengajuan hasil pelengkapan/keputusan otomatis yang membebankan.
      if ((await repository.overlappingReports(employeeId, day, day, undefined, tx)).length > 0) {
        return false;
      }
      // TM-D104/TM-D106: acuan = TANGGAL LIBUR (bukan hari cron jalan): cuti bersama s.d. 31 Maret memakai
      // sisa tahun lalu lebih dulu; bila sisa itu sudah dihanguskan, diambil dari yang hangus (di bawah).
      let year = (await chargePlan(employeeId, [date], date, tx)).year;
      if (
        year === Number(date.slice(0, 4)) &&
        carryWindow(date) &&
        (await repository.expiredDays(tx, employeeId, year - 1)) > 0
      ) {
        year -= 1;
      }
      // TM-D9: cuti bersama yang baru dibebankan setelah sisa tahun itu dihanguskan diambil dari sisa yang
      // hangus (bukan menjadi hutang yang memotong jatah tahun baru).
      const expiredSum = await repository.expiredDays(tx, employeeId, year);
      if (expiredSum > 0) {
        await repository.addEntries(tx, [
          {
            employeeId,
            companyId: employee.companyId,
            year,
            kind: "EXPIRE",
            days: 1,
            workDate: day,
            note: `Cuti bersama ${date} dibebankan setelah hangus — diambil dari sisa yang hangus`,
          },
        ]);
      }
      await repository.addEntries(tx, [
        {
          employeeId,
          companyId: employee.companyId,
          year,
          kind: "COLLECTIVE",
          days: -1,
          workDate: day,
          note: `Cuti bersama: ${holiday.name}`,
        },
      ]);
      await markLeaveDays(tx, {
        employeeId,
        companyId: employee.companyId,
        managerEmployeeId: employee.managerId,
        dates: [date],
        // TM-D97: terlihat HR/Atasan di rekap — dipotong cron tanpa pengajuan.
        labels: ["LEAVE_NO_REQUEST"],
      });
      return true;
    });
    if (done) charged++;
  }
  return { charged };
}
