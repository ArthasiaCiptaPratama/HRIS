import {
  buildWorkbook,
  COMPENSATION_COMPONENTS,
  checkReportTotals,
  computePayslipTotals,
  fromCents,
  importMoneySchema,
  maskAccountNumber,
  PAYSLIP_COMPONENTS,
  type PayslipEditInput,
  type PayslipImportInput,
  type PayslipImportIssueCode,
  type PayslipPeriodInput,
  payslipAccountLengthWarning,
  payslipPdfPassword,
  REPORT_TOTAL_LABELS,
  type Role,
  reportMoneySchema,
  type SalaryScheme,
  sameAccountIgnoringLeadingZeros,
  toCents,
} from "@hris/shared";
import {
  type Actor,
  hasPermission,
  isCompanyInScope,
  isHiddenEmployee,
  isInCompanyScope,
} from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { alphaDaysByEmployee, overtimeHoursByEmployee } from "../attendance/index.ts";
import {
  findPayslipCandidates,
  getEmployeeBriefs,
  getPayslipHeaders,
  listPayslipEmployees,
} from "../employee/index.ts";
import { getAccountSummaries, getEmployeeAccountStates } from "../iam/index.ts";
import { notify } from "../notification/index.ts";
import { companyExists } from "../organization/index.ts";
import * as policy from "./payroll.policy.ts";
import * as repo from "./payroll.repository.ts";
import { payslipHeaderSchema } from "./payroll.schema.ts";
import { buildPayslipPdf } from "./payslip-pdf.ts";

export interface RequestContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
}
const date = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const components = [
  ...PAYSLIP_COMPONENTS,
  ...COMPENSATION_COMPONENTS.map((c) => ({ ...c, group: "COMPENSATION" as const })),
];
const audit = (
  ctx: RequestContext,
  action: string,
  entityId: string,
  after?: Record<string, unknown>,
  tx?: repo.Tx,
) =>
  writeAudit(
    {
      actorAccountId: ctx.actor.accountId,
      action,
      entityType: action.startsWith("payroll.period") ? "payroll_period" : "payslip",
      entityId,
      after,
      requestId: ctx.requestId,
      ip: ctx.ip,
    },
    tx,
  );
interface PeriodExtra {
  /** Slip aktif yang boleh dilihat aktor (M5: tanpa memuat nominal). */
  slipCount: number;
  /** Karyawan dalam periode yang boleh dikelola aktor (M2); null di daftar periode. */
  employeeCount: number | null;
  /** Nama karyawan penerbit, atau email akun bila tak tertaut karyawan (M1). */
  publishedByName: string | null;
  /** PAY-D37: penerbit terstruktur (nama karyawan bila tertaut, peran, email). */
  publisher: Publisher | null;
}
interface Publisher {
  employeeId: string | null;
  employeeName: string | null;
  role: Role;
  email: string;
}
export const periodDto = (p: repo.PeriodRow) => ({
  id: p.id,
  companyId: p.companyId,
  periodStart: iso(p.periodStart),
  periodEnd: iso(p.periodEnd),
  cutoffDate: iso(p.cutoffDate),
  kind: p.kind,
  source: p.source,
  status: p.status,
  publishedAt: p.publishedAt?.toISOString() ?? null,
});
/** Periode untuk layar admin: + jumlah slip/karyawan & penerbit (tidak dikirim ke portal karyawan). */
const adminPeriodDto = (p: repo.PeriodRow, extra: PeriodExtra) => ({ ...periodDto(p), ...extra });
const visibleRow = (ctx: RequestContext, companyId: string, employeeId: string) =>
  !isHiddenEmployee(ctx.actor, employeeId) &&
  policy.canEditPayslipRow(ctx.actor, { employeeId, companyId });
async function publishers(accountIds: string[]) {
  const accounts = await getAccountSummaries(accountIds);
  const people = await getEmployeeBriefs(
    [...accounts.values()].flatMap((a) => (a.employeeId ? [a.employeeId] : [])),
  );
  return new Map<string, Publisher>(
    [...accounts.values()].map((a) => [
      a.accountId,
      {
        employeeId: a.employeeId,
        employeeName: (a.employeeId && people.get(a.employeeId)?.fullName) || null,
        role: a.role,
        email: a.email,
      },
    ]),
  );
}
/** Nama karyawan penerbit, atau email akun bila tak tertaut karyawan (M1) + bentuk terstruktur (PAY-D37). */
const publisherFields = (publisher: Publisher | undefined) => ({
  publishedByName: publisher ? (publisher.employeeName ?? publisher.email) : null,
  publisher: publisher ?? null,
});
async function periodViews(ctx: RequestContext, periods: repo.PeriodRow[], detail = false) {
  const owners = await repo.activeSlipOwners(periods.map((p) => p.id));
  const names = await publishers(periods.flatMap((p) => (p.publishedBy ? [p.publishedBy] : [])));
  return Promise.all(
    periods.map(async (p) => ({
      p,
      extra: {
        slipCount: owners.filter(
          (o) => o.periodId === p.id && visibleRow(ctx, p.companyId, o.employeeId),
        ).length,
        employeeCount: detail
          ? (await listPayslipEmployees(p.companyId, p.periodStart, p.periodEnd)).filter((e) =>
              visibleRow(ctx, p.companyId, e.id),
            ).length
          : null,
        ...publisherFields(p.publishedBy ? names.get(p.publishedBy) : undefined),
      },
    })),
  );
}
const periodView = async (ctx: RequestContext, p: repo.PeriodRow, detail = false) => {
  const [view] = await periodViews(ctx, [p], detail);
  return adminPeriodDto(p, (view as { extra: PeriodExtra }).extra);
};
function requireManager(ctx: RequestContext) {
  if (!policy.canManagePayslips(ctx.actor)) throw new ForbiddenError();
}
async function loadPeriod(ctx: RequestContext, id: string, tx?: repo.Tx) {
  const period = await repo.findPeriod(id, tx);
  if (!period || !isCompanyInScope(ctx.actor, period.companyId)) throw new NotFoundError();
  if (!policy.canManagePayslipsInCompany(ctx.actor, period.companyId)) throw new ForbiddenError();
  if (period.source !== "IMPORT" || period.kind !== "REGULAR")
    throw new ConflictError("Periode bukan jalur impor reguler.");
  return period;
}
function requireRow(ctx: RequestContext, period: repo.PeriodRow, employeeId: string) {
  if (isHiddenEmployee(ctx.actor, employeeId)) throw new NotFoundError();
  if (!policy.canEditPayslipRow(ctx.actor, { employeeId, companyId: period.companyId }))
    throw new ForbiddenError();
}
export async function listPeriods(ctx: RequestContext, companyId?: string) {
  requireManager(ctx);
  if (companyId && !policy.canManagePayslipsInCompany(ctx.actor, companyId))
    throw new ForbiddenError();
  const periods = await repo.listPeriods(
    companyId ? [companyId] : ctx.actor.companyIds === null ? null : [...ctx.actor.companyIds],
  );
  return (await periodViews(ctx, periods)).map(({ p, extra }) => adminPeriodDto(p, extra));
}
export async function getPeriod(ctx: RequestContext, id: string) {
  return periodView(ctx, await loadPeriod(ctx, id), true);
}
export async function createPeriod(ctx: RequestContext, input: PayslipPeriodInput) {
  if (!policy.canManagePayslipsInCompany(ctx.actor, input.companyId)) throw new ForbiddenError();
  if (!(await companyExists(input.companyId))) throw new NotFoundError("PT tidak ditemukan.");
  if (
    Number.isNaN(date(input.cutoffDate).getTime()) ||
    iso(date(input.cutoffDate)) !== input.cutoffDate
  )
    throw new ValidationError();
  const start = date(`${input.month}-01`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  try {
    const row = await repo.transaction(async (tx) => {
      const p = await repo.createPeriod(tx, {
        companyId: input.companyId,
        periodStart: start,
        periodEnd: end,
        cutoffDate: date(input.cutoffDate),
        source: "IMPORT",
        kind: "REGULAR",
        createdBy: ctx.actor.accountId,
      });
      await audit(ctx, "payroll.period.create", p.id, undefined, tx);
      return p;
    });
    return adminPeriodDto(row, {
      slipCount: 0,
      employeeCount: null,
      publishedByName: null,
      publisher: null,
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new ConflictError("Periode sudah ada.");
    throw e;
  }
}
export async function deletePeriod(ctx: RequestContext, id: string) {
  await loadPeriod(ctx, id);
  await repo.transaction(async (tx) => {
    await repo.lockPeriod(tx, id);
    const p = await loadPeriod(ctx, id, tx);
    if (p.status !== "DRAFT") throw new ConflictError("Hanya periode draf yang bisa dihapus.");
    // PAY-D10 / IAM-D3: menghapus periode ikut menghapus baris yang tak boleh disentuh aktor (baris dirinya
    // sendiri yang diisi SA, karyawan tersembunyi) → hanya SA bila ada baris seperti itu.
    const slips = await repo.activeSlips(id, tx);
    if (
      slips.some(
        (s) =>
          !policy.canEditPayslipRow(ctx.actor, {
            employeeId: s.employeeId,
            companyId: p.companyId,
          }),
      )
    )
      throw new ForbiddenError("Periode memuat baris yang hanya bisa diubah SA.");
    await repo.deletePeriod(tx, id);
    await audit(ctx, "payroll.period.delete", id, undefined, tx);
  });
}
const valuesOf = (s: repo.SlipRow) =>
  Object.fromEntries(s.items.map((i) => [i.componentCode, i.amount.toFixed(2)]));
const headerOf = (s: repo.SlipRow) => payslipHeaderSchema.parse(s.header);
// Samaran seragam dengan Ubah Data (`maskAccountNumber`: "••••" + 4 terakhir, S-7); NPWP berformat
// dinormalkan ke digit dulu supaya tidak tampil "****.000".
const mask = (s: string | null) => maskAccountNumber(s ? s.replace(/\D/g, "") || s : s);
function slipDto(ctx: RequestContext, s: repo.SlipRow, own = false) {
  const header = headerOf(s);
  // EMP-D11 (saklar kunci mati): slip milik sendiri dari akun belum verifikasi identitas → NPWP & rekening
  // tersamar (termasuk HR/SA ber-grant yang melihat barisnya sendiri).
  const unverifiedSelf =
    s.employeeId === ctx.actor.employeeId && ctx.actor.onboarding?.identityUnverified === true;
  if (unverifiedSelf || (!own && !hasPermission(ctx.actor, "employee.personal.read")))
    header.npwp = mask(header.npwp);
  if (unverifiedSelf || (!own && !hasPermission(ctx.actor, "employee.bank.read")))
    header.accountNumber = mask(header.accountNumber);
  return {
    id: s.id,
    periodId: s.periodId,
    employeeId: s.employeeId,
    version: s.version,
    header,
    items: components.map((c) => ({
      componentCode: c.code,
      group: c.group,
      amount: valuesOf(s)[c.code] ?? "0.00",
    })),
    totalEarnings: s.totalEarnings.toFixed(2),
    totalDeductions: s.totalDeductions.toFixed(2),
    takeHomePay: s.takeHomePay.toFixed(2),
    totalBenefits: s.totalBenefits.toFixed(2),
    compensationNet: s.compensationNet.toFixed(2),
    salaryScheme: s.salaryScheme,
    revisionReason: s.revisionReason,
    publishedAt: s.publishedAt?.toISOString() ?? null,
    supersededAt: s.supersededAt?.toISOString() ?? null,
  };
}
export async function listPayslips(ctx: RequestContext, id: string) {
  const p = await loadPeriod(ctx, id);
  const rows = (await repo.activeSlips(id)).filter((s) =>
    policy.canEditPayslipRow(ctx.actor, { employeeId: s.employeeId, companyId: p.companyId }),
  );
  const heads = await getPayslipHeaders(rows.map((s) => s.employeeId));
  await audit(ctx, "payroll.payslip.view", id, { rowCount: rows.length });
  return rows.map((s) => ({
    ...slipDto(ctx, s),
    missingBirthDate: !heads.get(s.employeeId)?.birthDate,
  }));
}
export async function template(ctx: RequestContext, id: string) {
  const p = await loadPeriod(ctx, id);
  const employees = (await listPayslipEmployees(p.companyId, p.periodStart, p.periodEnd)).filter(
    (e) => policy.canEditPayslipRow(ctx.actor, { employeeId: e.id, companyId: p.companyId }),
  );
  const slips = new Map((await repo.activeSlips(id)).map((s) => [s.employeeId, valuesOf(s)]));
  await audit(ctx, "payroll.payslip.download", id, { format: "xlsx", rowCount: employees.length });
  return buildWorkbook([
    {
      name: "Slip",
      rows: [
        ["NIP", "Nama", ...PAYSLIP_COMPONENTS.map((c) => c.label)],
        ...employees.map((e) => [
          e.employeeNumber,
          e.fullName,
          // PAY-D27: karyawan tanpa slip → sel kosong; baris yang tetap kosong dilewati saat impor.
          ...PAYSLIP_COMPONENTS.map((c) => slips.get(e.id)?.[c.code] ?? null),
        ]),
      ],
    },
    {
      name: "Kompensasi",
      rows: [
        ["NIP", "Nama", ...COMPENSATION_COMPONENTS.map((c) => c.label)],
        ...employees.map((e) => [
          e.employeeNumber,
          e.fullName,
          ...COMPENSATION_COMPONENTS.map((c) => slips.get(e.id)?.[c.code] ?? null),
        ]),
      ],
    },
  ]);
}
export interface ImportIssue {
  /** "Laporan" = file laporan payroll finance (PAY-D30). */
  sheet: "Slip" | "Kompensasi" | "Laporan";
  row: number;
  column: string;
  message: string;
  /**
   * PAY-D38: jenis untuk pengelompokan + siapa (nama/id HRIS hanya bila karyawan dalam cakupan aktor). NIP tidak
   * dipantulkan: web membacanya dari baris file sendiri.
   */
  code: PayslipImportIssueCode;
  fullName: string | null;
  employeeId: string | null;
}
type IssueDraft = Pick<ImportIssue, "sheet" | "row" | "column" | "message"> &
  Partial<Omit<ImportIssue, "sheet" | "row" | "column" | "message">>;
const issueOf = (draft: IssueDraft): ImportIssue => ({
  code: "OTHER",
  fullName: null,
  employeeId: null,
  ...draft,
});
const DATE_ID = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
type PayslipCandidate =
  Awaited<ReturnType<typeof findPayslipCandidates>> extends Map<string, infer V> ? V : never;
/**
 * PAY-D38 + Q-SEC (a): NIP yang tidak dikenali aktor. Akun bercakupan terbatas (PT tertentu / Head Office
 * tersembunyi, IAM-D3) mendapat satu pesan untuk NIP tak dikenal DAN karyawan di luar cakupannya, supaya impor
 * tidak bisa dipakai menebak keberadaan karyawan di PT lain. SA mendapat penyebab lengkap.
 */
function unknownNip(
  actor: Actor,
): Pick<ImportIssue, "code" | "message" | "fullName" | "employeeId"> {
  const limited = actor.companyIds !== null || actor.hiddenEmployeeIds !== undefined;
  return {
    code: "NIP_UNKNOWN",
    fullName: null,
    employeeId: null,
    message: limited
      ? "NIP tidak ditemukan di PT yang Anda kelola. Periksa NIP atau minta Super Admin."
      : "NIP tidak ditemukan di HRIS. Tambahkan karyawan atau periksa NIP.",
  };
}
/**
 * PAY-D38: kenapa NIP tidak masuk daftar periode. Penyebab (PT lain, keluar/masuk, belum disetujui) hanya untuk
 * karyawan dalam cakupan aktor; di luar cakupan/tersembunyi = `unknownNip`.
 */
function exclusionOf(
  actor: Actor,
  p: repo.PeriodRow,
  candidate: PayslipCandidate | undefined,
): Pick<ImportIssue, "code" | "message" | "fullName" | "employeeId"> {
  if (
    !candidate ||
    !isInCompanyScope(actor, { companyId: candidate.companyId, employeeId: candidate.id })
  )
    return unknownNip(actor);
  const who = { fullName: candidate.fullName, employeeId: candidate.id };
  if (candidate.companyId !== p.companyId)
    return {
      ...who,
      code: "OTHER_COMPANY",
      message: candidate.companyName
        ? `Terdaftar di PT lain: ${candidate.companyName}.`
        : "Terdaftar di PT lain.",
    };
  if (!candidate.approved)
    return { ...who, code: "NOT_APPROVED", message: "Data karyawan belum disetujui." };
  if (candidate.endDate && candidate.endDate < p.periodStart)
    return {
      ...who,
      code: "ENDED_BEFORE",
      message: `Sudah keluar per ${DATE_ID.format(candidate.endDate)}, sebelum periode ini.`,
    };
  if (candidate.joinDate > p.periodEnd)
    return {
      ...who,
      code: "JOINED_AFTER",
      message: `Mulai bekerja ${DATE_ID.format(candidate.joinDate)}, setelah periode ini.`,
    };
  return { ...who, code: "NOT_IN_PERIOD", message: "NIP tidak termasuk daftar periode." };
}
async function prepareImport(
  ctx: RequestContext,
  p: repo.PeriodRow,
  input: PayslipImportInput,
  tx?: repo.Tx,
) {
  const employees = await listPayslipEmployees(p.companyId, p.periodStart, p.periodEnd);
  const byNumber = new Map(
    employees.filter((e) => e.employeeNumber).map((e) => [e.employeeNumber, e]),
  );
  const current = new Map((await repo.activeSlips(p.id, tx)).map((s) => [s.employeeId, s]));
  const issues: ImportIssue[] = [];
  /** Tidak menolak impor (PAY-D34/PAY-D35): selisih pembulatan, rekening file ≠ sistem. */
  const warnings: ImportIssue[] = [];
  const planned = new Map<string, Record<string, string>>();
  const report = input.format === "PAYROLL_REPORT";
  /** Laporan payroll: skema gaji & keterangan perubahan per karyawan. */
  const schemes = new Map<string, SalaryScheme>();
  const notes = new Map<string, string>();
  if (report && input.compensation.length)
    issues.push(
      issueOf({
        sheet: "Kompensasi",
        row: 1,
        column: "Sheet",
        message: "Laporan payroll tidak memuat Kompensasi.",
      }),
    );
  const banks = report
    ? await getPayslipHeaders(
        input.slip.flatMap((r) => {
          const e = byNumber.get(r.employeeNumber);
          return e ? [e.id] : [];
        }),
      )
    : new Map();
  // PAY-D38: NIP di luar daftar periode → cari penyebabnya sekali untuk semua baris.
  const candidates = await findPayslipCandidates(
    [...input.slip, ...input.compensation]
      .map((r) => r.employeeNumber)
      .filter((n) => !byNumber.has(n)),
  );
  // PAY-D27: NIP yang semua sel angkanya kosong di semua sheet = tidak diisi → dilewati (tanpa slip / slip lama
  // tetap). Sel kosong pada baris yang terisi tetap = 0 (PAY-D7). Angka 0 yang diketik tetap dihitung terisi.
  const blank = (v: unknown) =>
    v === null || v === undefined || (typeof v === "string" && !v.trim());
  const filled = new Set(
    [...input.slip, ...input.compensation]
      .filter((r) => Object.values(r.values).some((v) => !blank(v)))
      .map((r) => r.employeeNumber),
  );
  const skipped = new Set(
    [...input.slip, ...input.compensation]
      .map((r) => r.employeeNumber)
      .filter((n) => !filled.has(n)),
  );
  for (const [key, sheet, codes] of [
    ["slip", report ? "Laporan" : "Slip", PAYSLIP_COMPONENTS],
    ["compensation", "Kompensasi", COMPENSATION_COMPONENTS],
  ] as const) {
    const seen = new Set<string>();
    for (const row of input[key]) {
      if (skipped.has(row.employeeNumber)) continue;
      const employee = byNumber.get(row.employeeNumber);
      // PAY-D38: siapa karyawannya; nama/id HRIS hanya bila dalam cakupan aktor.
      const who =
        employee && isInCompanyScope(ctx.actor, { companyId: p.companyId, employeeId: employee.id })
          ? { fullName: employee.fullName, employeeId: employee.id }
          : {};
      const at = { sheet, row: row.rowNumber, ...who };
      const issue = (column: string, message: string) =>
        issues.push(issueOf({ ...at, column, message }));
      const warn = (column: string, message: string, code: PayslipImportIssueCode = "OTHER") =>
        warnings.push(issueOf({ ...at, column, message, code }));
      if (seen.has(row.employeeNumber)) issue("NIP", "NIP ganda dalam sheet.");
      seen.add(row.employeeNumber);
      if (!employee || isHiddenEmployee(ctx.actor, employee.id)) {
        issues.push(
          issueOf({
            ...at,
            column: "NIP",
            // Karyawan periode yang tersembunyi dari aktor (IAM-D3) = sama dengan NIP tak dikenal (Q-SEC).
            ...(employee
              ? unknownNip(ctx.actor)
              : exclusionOf(ctx.actor, p, candidates.get(row.employeeNumber))),
          }),
        );
        continue;
      }
      if (
        !policy.canEditPayslipRow(ctx.actor, { employeeId: employee.id, companyId: p.companyId })
      ) {
        issue("NIP", "baris Anda sendiri diisi SA");
        continue;
      }
      // Missing sheet retains existing values; supplied sheet replaces all its components, blank cells = zero.
      const values =
        planned.get(employee.id) ??
        Object.fromEntries(
          components.map((c) => [
            c.code,
            current.get(employee.id)
              ? (valuesOf(current.get(employee.id) as repo.SlipRow)[c.code] ?? "0")
              : "0",
          ]),
        );
      for (const code of Object.keys(row.values))
        if (!codes.some((c) => c.code === code)) issue("Kolom", "Kode kolom tidak dikenal.");
      // PAY-D35: laporan payroll boleh berpecahan > 2 desimal → dibulatkan ke sen; tabel massal tetap ketat (PAY-D7).
      const money = report && key === "slip" ? reportMoneySchema : importMoneySchema;
      for (const c of codes) {
        const result = money.safeParse(row.values[c.code]);
        if (!result.success)
          issue(
            c.label,
            report
              ? "Harus angka ≥ 0."
              : "Harus angka ≥ 0, maksimal 2 angka di belakang titik desimal.",
          );
        else values[c.code] = fromCents(toCents(result.data));
      }
      planned.set(employee.id, values);
      if (report && key === "slip") checkReportRow(row, employee.id, values, issue, warn);
      if (computePayslipTotals(values).takeHomePay.startsWith("-"))
        issue("THP", "Take home pay tidak boleh negatif.");
      if (
        Object.values(computePayslipTotals(values)).some((v) => v.replace(/[-.]/g, "").length > 15)
      )
        issue("Total", "Total melampaui batas penyimpanan.");
    }
  }
  /** PAY-D30/D33/D34: total file dicek ulang, skema disimpan, rekening hanya dibandingkan (tidak disimpan). */
  function checkReportRow(
    row: PayslipImportInput["slip"][number],
    employeeId: string,
    values: Record<string, string>,
    issue: (column: string, message: string) => void,
    warn: (column: string, message: string, code?: PayslipImportIssueCode) => void,
  ) {
    const r = row.report;
    if (!r) return issue("Baris", "Data laporan payroll tidak lengkap.");
    const reported = {} as Record<keyof typeof REPORT_TOTAL_LABELS, string>;
    for (const k of Object.keys(REPORT_TOTAL_LABELS) as (keyof typeof REPORT_TOTAL_LABELS)[]) {
      const parsed = reportMoneySchema.safeParse(r[k]);
      if (!parsed.success) return issue(REPORT_TOTAL_LABELS[k], "Harus angka ≥ 0.");
      reported[k] = parsed.data;
    }
    for (const d of checkReportTotals(values, reported)) {
      // Tanpa angka di pesan (PROMPT §3 #7).
      if (d.kind === "mismatch")
        issue(REPORT_TOTAL_LABELS[d.key], "Tidak cocok dengan hasil hitung ulang dari komponen.");
      else
        warn(
          REPORT_TOTAL_LABELS[d.key],
          "Selisih pembulatan ke sen (≤ Rp1); slip memakai hasil hitung ulang.",
          "ROUNDING",
        );
    }
    if (!r.scheme) issue("Keterangan Gaji", "Isi Gross atau Nett.");
    else schemes.set(employeeId, r.scheme);
    if (r.changeNote && r.changeNote.length >= 5) notes.set(employeeId, r.changeNote);
    const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
    const fileAccount = digits(r.accountNumber);
    const systemAccount = digits(banks.get(employeeId)?.accountNumber);
    let hasAccountWarning = false;
    // PAY-D38: tiga jenis dibedakan; data karyawan tidak pernah ditulis dari file (slip memakai rekening sistem).
    if (fileAccount && !systemAccount) {
      hasAccountWarning = true;
      warn(
        "Nomor Rekening",
        "Rekening belum ada di HRIS; slip tanpa nomor rekening.",
        "ACCOUNT_MISSING",
      );
    } else if (sameAccountIgnoringLeadingZeros(fileAccount, systemAccount)) {
      hasAccountWarning = true;
      warn(
        "Nomor Rekening",
        "Angka 0 di depan nomor rekening hilang di data HRIS. Perbaiki di profil karyawan; slip memakai rekening sistem.",
        "ACCOUNT_LEADING_ZERO",
      );
    } else if (fileAccount && fileAccount !== systemAccount) {
      hasAccountWarning = true;
      warn(
        "Nomor Rekening",
        `Berbeda dengan rekening di HRIS (HRIS ${maskAccountNumber(systemAccount)}, file ${maskAccountNumber(fileAccount)}); slip memakai rekening sistem.`,
        "ACCOUNT_DIFFERENT",
      );
    }
    if (!hasAccountWarning && systemAccount) {
      const lengthWarning = payslipAccountLengthWarning(
        banks.get(employeeId)?.bankName,
        banks.get(employeeId)?.accountNumber,
        hasAccountWarning,
      );
      if (lengthWarning) warn("Nomor Rekening", lengthWarning.message, lengthWarning.code);
    }
  }
  const changes = [...planned].map(([employeeId, values]) => {
    const old = current.get(employeeId);
    // Tabel massal tidak memuat skema → skema slip lama tetap (PAY-D33).
    const scheme = report ? (schemes.get(employeeId) ?? null) : (old?.salaryScheme ?? null);
    return {
      employeeId,
      values,
      old,
      scheme,
      reason: notes.get(employeeId),
      changed:
        !old ||
        (old.salaryScheme ?? null) !== scheme ||
        components.some((c) => (valuesOf(old)[c.code] ?? "0.00") !== values[c.code]),
    };
  });
  const summary = {
    new: changes.filter((c) => !c.old).length,
    changed: changes.filter((c) => c.old && c.changed).length,
    unchanged: changes.filter((c) => !c.changed).length,
    skipped: skipped.size,
  };
  return { issues, warnings, summary, changes, employees };
}
/** H3: siapa yang baru/berubah beserta THP sebelum → sesudah (data admin, bukan pesan galat). */
function changeList(prepared: Awaited<ReturnType<typeof prepareImport>>): {
  employeeNumber: string | null;
  fullName: string;
  kind: "NEW" | "CHANGED";
  takeHomePayBefore: string | null;
  takeHomePayAfter: string;
}[] {
  if (prepared.issues.length) return [];
  const people = new Map(prepared.employees.map((e) => [e.id, e]));
  return prepared.changes
    .filter((c) => c.changed)
    .map((c) => ({
      employeeNumber: people.get(c.employeeId)?.employeeNumber ?? null,
      fullName: people.get(c.employeeId)?.fullName ?? "—",
      kind: c.old ? ("CHANGED" as const) : ("NEW" as const),
      takeHomePayBefore: c.old ? c.old.takeHomePay.toFixed(2) : null,
      takeHomePayAfter: computePayslipTotals(c.values).takeHomePay,
    }))
    .sort((a, b) => (a.employeeNumber ?? "").localeCompare(b.employeeNumber ?? ""));
}
export async function previewImport(ctx: RequestContext, id: string, input: PayslipImportInput) {
  const p = await loadPeriod(ctx, id);
  const prepared = await prepareImport(ctx, p, input);
  return {
    issues: prepared.issues,
    warnings: prepared.warnings,
    summary: prepared.summary,
    changes: changeList(prepared),
    // PAY-D34: alasan umum hanya wajib bila ada baris berubah tanpa "Keterangan Perubahan".
    revisionReasonRequired:
      p.status === "PUBLISHED" &&
      (!prepared.changes.some((c) => c.changed) ||
        prepared.changes.some((c) => c.changed && !c.reason)),
  };
}
async function writeChanges(
  ctx: RequestContext,
  p: repo.PeriodRow,
  changes: Awaited<ReturnType<typeof prepareImport>>["changes"],
  reason: string | undefined,
  tx: repo.Tx,
  now: Date,
) {
  if (p.status !== "DRAFT" && p.status !== "PUBLISHED") throw new ConflictError();
  const changed = changes.filter((c) => c.changed);
  // PAY-D34: "Keterangan Perubahan" per baris laporan = alasan revisi bawaan slip itu; alasan umum tetap wajib bila
  // ada baris berubah tanpa keterangan, atau tidak ada perubahan sama sekali (perilaku lama).
  if (p.status === "PUBLISHED" && !reason && (!changed.length || changed.some((c) => !c.reason)))
    throw new ValidationError(undefined, "Alasan revisi wajib diisi.");
  const heads = await getPayslipHeaders(changed.map((c) => c.employeeId));
  for (const c of changed) {
    const head = heads.get(c.employeeId);
    if (!head) throw new ValidationError(undefined, "Kepala slip tidak tersedia.");
    const { birthDate: _birthDate, ...header } = head;
    const totals = computePayslipTotals(c.values);
    const data = {
      header,
      totalEarnings: new Prisma.Decimal(totals.totalEarnings),
      totalDeductions: new Prisma.Decimal(totals.totalDeductions),
      takeHomePay: new Prisma.Decimal(totals.takeHomePay),
      totalBenefits: new Prisma.Decimal(totals.totalBenefits),
      compensationNet: new Prisma.Decimal(totals.compensationNet),
      salaryScheme: c.scheme,
      items: {
        create: components.map((item) => ({
          componentCode: item.code,
          group: item.group,
          amount: new Prisma.Decimal(c.values[item.code] ?? "0"),
        })),
      },
    };
    if (c.old && p.status === "DRAFT") await repo.replaceDraft(tx, c.old.id, data);
    else {
      if (c.old) await repo.supersede(tx, c.old.id, now);
      const saved = await repo.saveSlip(tx, {
        ...data,
        periodId: p.id,
        employeeId: c.employeeId,
        version: (c.old?.version ?? 0) + 1,
        revisionReason: p.status === "PUBLISHED" ? (c.reason ?? reason ?? null) : null,
        publishedAt: p.status === "PUBLISHED" ? now : null,
        createdBy: ctx.actor.accountId,
      });
      if (p.status === "PUBLISHED")
        await audit(ctx, "payroll.payslip.revise", saved.id, { version: saved.version }, tx);
    }
  }
  return changed.map((c) => c.employeeId);
}
async function notifySlips(p: repo.PeriodRow, ids: string[], revision: boolean, now: Date) {
  const accounts = (await getEmployeeAccountStates(ids)).filter((a) => a.isActive);
  const month = p.periodStart.toLocaleDateString("id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  });
  await notify(
    {
      recipients: accounts.map((a) => ({ accountId: a.accountId, email: a.email })),
      type: revision ? "payroll.payslip.revised" : "payroll.payslip.published",
      title: `Slip gaji ${month} ${revision ? "direvisi" : "sudah terbit"}`,
      body: "Buka portal untuk melihat slip gaji Anda.",
      link: `/absen/slip/${p.id}`,
      target: { type: "PAYSLIP", id: p.id },
      email: true,
    },
    now,
  );
}
export async function commitImport(
  ctx: RequestContext,
  id: string,
  input: PayslipImportInput,
  now = new Date(),
) {
  await loadPeriod(ctx, id);
  const result = await repo.transaction(async (tx) => {
    await repo.lockPeriod(tx, id);
    const p = await loadPeriod(ctx, id, tx);
    const prepared = await prepareImport(ctx, p, input, tx);
    // Galat tanpa nama karyawan (PROMPT §3 #7): pratinjau sudah menampilkan siapa.
    if (prepared.issues.length)
      throw new ValidationError(
        prepared.issues.map((i) => ({ ...i, fullName: null, employeeId: null })),
      );
    const ids = await writeChanges(ctx, p, prepared.changes, input.revisionReason, tx, now);
    await repo.createRun(tx, {
      periodId: id,
      kind: "IMPORT",
      actorId: ctx.actor.accountId,
      rowCount: prepared.changes.length,
      summary: prepared.summary,
    });
    await audit(ctx, "payroll.run.import", id, prepared.summary, tx);
    return {
      p,
      ids,
      summary: prepared.summary,
      changes: changeList(prepared),
      warnings: prepared.warnings,
    };
  });
  if (result.p.status === "PUBLISHED" && result.ids.length)
    await notifySlips(result.p, result.ids, true, now).catch(() => {});
  return {
    issues: [] as ImportIssue[],
    warnings: result.warnings,
    summary: result.summary,
    changes: result.changes,
    revisionReasonRequired: false,
  };
}
export async function publish(ctx: RequestContext, id: string, now = new Date()) {
  await loadPeriod(ctx, id);
  const result = await repo.transaction(async (tx) => {
    await repo.lockPeriod(tx, id);
    const p = await loadPeriod(ctx, id, tx);
    if (p.status !== "DRAFT") throw new ConflictError("Periode sudah terbit.");
    const slips = await repo.activeSlips(id, tx);
    if (!slips.length) throw new ConflictError("Belum ada slip untuk diterbitkan.");
    // IAM-D3 / PAY-D10: publication cannot alter amounts; it freezes the final employee headers.
    const heads = await getPayslipHeaders(slips.map((s) => s.employeeId));
    for (const s of slips) {
      const h = heads.get(s.employeeId);
      if (!h) throw new ConflictError("Kepala slip tidak tersedia.");
      const { birthDate: _birthDate, ...header } = h;
      await repo.setHeader(tx, s.id, header);
    }
    await repo.publishSlips(tx, id, now);
    const saved = await repo.publishPeriod(tx, id, ctx.actor.accountId, now);
    await audit(ctx, "payroll.period.publish", id, { rowCount: slips.length }, tx);
    return { p: saved, ids: slips.map((s) => s.employeeId) };
  });
  await notifySlips(result.p, result.ids, false, now).catch(() => {});
  return periodView(ctx, result.p, true);
}
async function loadAdminSlip(ctx: RequestContext, id: string) {
  const s = await repo.findSlip(id);
  if (!s) throw new NotFoundError();
  const p = await loadPeriod(ctx, s.periodId);
  requireRow(ctx, p, s.employeeId);
  return { s, p };
}
export async function editPayslip(
  ctx: RequestContext,
  id: string,
  input: PayslipEditInput,
  now = new Date(),
) {
  const { s } = await loadAdminSlip(ctx, id);
  if (Object.keys(input.values).some((code) => !components.some((c) => c.code === code)))
    throw new ValidationError(undefined, "Kode kolom tidak dikenal.");
  const result = await repo.transaction(async (tx) => {
    await repo.lockPeriod(tx, s.periodId);
    const p = await loadPeriod(ctx, s.periodId, tx);
    const old = (await repo.activeSlips(p.id, tx)).find((row) => row.employeeId === s.employeeId);
    if (!old || old.id !== id) throw new ConflictError("Versi sudah berubah; muat ulang slip.");
    const values = { ...valuesOf(old), ...input.values };
    for (const c of components) values[c.code] = fromCents(toCents(values[c.code] ?? "0"));
    const totals = computePayslipTotals(values);
    if (
      totals.takeHomePay.startsWith("-") ||
      Object.values(totals).some((v) => v.replace(/[-.]/g, "").length > 15)
    )
      throw new ValidationError(undefined, "Total slip tidak valid.");
    const changed = components.some((c) => values[c.code] !== valuesOf(old)[c.code]);
    const ids = await writeChanges(
      ctx,
      p,
      [
        {
          employeeId: s.employeeId,
          values,
          old,
          changed,
          scheme: old.salaryScheme,
          reason: undefined,
        },
      ],
      input.revisionReason,
      tx,
      now,
    );
    if (p.status === "DRAFT")
      await audit(ctx, "payroll.run.import", id, { rowCount: ids.length, edit: true }, tx);
    return { p, ids };
  });
  if (result.p.status === "PUBLISHED" && result.ids.length)
    await notifySlips(result.p, result.ids, true, now).catch(() => {});
  const active = (await repo.activeSlips(s.periodId)).find(
    (row) => row.employeeId === s.employeeId,
  );
  if (!active) throw new NotFoundError();
  return slipDto(ctx, active);
}
export async function listVersions(ctx: RequestContext, id: string) {
  const { s } = await loadAdminSlip(ctx, id);
  await audit(ctx, "payroll.payslip.view", id, { version: s.version });
  return (await repo.versions(s.periodId, s.employeeId)).map((row) => slipDto(ctx, row));
}
export async function listMyPayslips(ctx: RequestContext) {
  if (!ctx.actor.employeeId) throw new ForbiddenError();
  return (await repo.ownSlips(ctx.actor.employeeId))
    .filter((s) =>
      policy.canViewOwnPayslip(ctx.actor, {
        employeeId: s.employeeId,
        published: s.publishedAt !== null,
      }),
    )
    .map((s) => ({
      id: s.id,
      period: periodDto(s.period),
      version: s.version,
      publishedAt: s.publishedAt?.toISOString() ?? null,
      takeHomePay: s.takeHomePay.toFixed(2),
    }));
}
async function loadOwn(ctx: RequestContext, periodId: string) {
  if (!ctx.actor.employeeId) throw new NotFoundError();
  const s = await repo.ownSlip(ctx.actor.employeeId, periodId);
  if (
    !s ||
    !policy.canViewOwnPayslip(ctx.actor, {
      employeeId: s.employeeId,
      published: s.publishedAt !== null,
    })
  )
    throw new NotFoundError();
  return s;
}
async function supporting(s: repo.SlipRow, p: repo.PeriodRow) {
  const [overtime, alpha] = await Promise.all([
    overtimeHoursByEmployee([s.employeeId], iso(p.periodStart), iso(p.periodEnd)),
    alphaDaysByEmployee([s.employeeId], iso(p.periodStart), iso(p.periodEnd)),
  ]);
  return {
    overtimeHours: overtime.get(s.employeeId) ?? 0,
    alphaDays: alpha.get(s.employeeId) ?? 0,
  };
}
export async function getMyPayslip(ctx: RequestContext, periodId: string) {
  const s = await loadOwn(ctx, periodId);
  const versions = (await repo.versions(periodId, s.employeeId))
    .filter((v) => v.publishedAt)
    .map((v) => ({
      version: v.version,
      publishedAt: v.publishedAt?.toISOString() ?? null,
      revisionReason: v.revisionReason,
    }));
  await audit(ctx, "payroll.payslip.view", s.id, { version: s.version });
  // PAY-D11: tombol PDF portal nonaktif sejak awal bila tanggal lahir kosong (tanggalnya tidak dikirim).
  const birthDate = (await getPayslipHeaders([s.employeeId])).get(s.employeeId)?.birthDate;
  return {
    ...slipDto(ctx, s, true),
    period: periodDto(s.period),
    ...(await supporting(s, s.period)),
    versions,
    pdfAvailable: !isUnverifiedOwnSlip(ctx, s) && payslipPdfPassword(birthDate) !== null,
  };
}

/**
 * EMP-D11: sandi PDF = tanggal lahir (PAY-D11), padahal tanggal lahir adalah kunci verifikasi identitas.
 * Selama pemilik slip belum lolos verifikasi, PDF slip miliknya sendiri tidak diunduh (portal maupun admin)
 * agar sandinya tidak bisa ditebak offline.
 */
function isUnverifiedOwnSlip(ctx: RequestContext, s: { employeeId: string }) {
  return s.employeeId === ctx.actor.employeeId && ctx.actor.onboarding?.identityUnverified === true;
}

export async function downloadPdf(ctx: RequestContext, id: string, own: boolean) {
  const loaded = own ? await loadOwn(ctx, id) : null;
  const { s, p } = loaded ? { s: loaded, p: loaded.period } : await loadAdminSlip(ctx, id);
  if (isUnverifiedOwnSlip(ctx, s))
    throw new ForbiddenError(
      "Verifikasi identitas Anda terlebih dahulu di halaman pengisian data.",
    );
  const birthDate = (await getPayslipHeaders([s.employeeId])).get(s.employeeId)?.birthDate;
  const password = payslipPdfPassword(birthDate);
  if (!password)
    throw new BusinessRuleError("Lengkapi tanggal lahir lewat Ubah data untuk mengunduh PDF");
  // PAY-D25: PDF serah (karyawan sendiri atau SA/HR ber-grant untuk diserahkan) memuat NPWP/rekening utuh;
  // tetap bersandi tanggal lahir karyawan dan diaudit. Layar admin tetap tersamar (slipDto tanpa `own`).
  const dto = slipDto(ctx, s, true);
  const bytes = await buildPayslipPdf(
    { ...dto, period: periodDto(p), ...(await supporting(s, p)) },
    password,
  );
  await audit(ctx, "payroll.payslip.download", s.id, { version: s.version, format: "pdf" });
  return { bytes, fileName: `slip-gaji-${iso(p.periodStart).slice(0, 7)}-v${s.version}.pdf` };
}
