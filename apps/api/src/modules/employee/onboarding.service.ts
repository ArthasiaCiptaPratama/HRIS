import {
  canOnboardCategory,
  EXTERNAL_NOT_EMPLOYEE_MESSAGE,
  ONBOARDING_STATUSES,
  type OnboardingBatchInput,
  type OnboardingCandidate,
  type OnboardingEmailInviteInput,
  type OnboardingStatus,
  onboardingBatchInputSchema,
  onboardingCandidateSchema,
  onboardingEmailInviteSchema,
  suggestEmployeeNumbers,
} from "@hris/shared";
import type { Actor } from "../../core/access/index.ts";
import { hiddenFilter, isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import {
  AppError,
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import type { Logger } from "../../core/logger.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import {
  accountEmailsInUse,
  getEmployeeAccountStates,
  inviteEmployeeAccount,
  retireUnusedEmployeeAccount,
} from "../iam/index.ts";
import { forgetRecipient } from "../notification/index.ts";
import { getMasterLookup } from "../organization/index.ts";
import * as policy from "./employee.policy.ts";
import * as employeeRepo from "./employee.repository.ts";
import { diffScalars, recordFieldChanges } from "./field-change.ts";
import { identityCheckApplies, isIdentityCheckLocked } from "./identity-check.ts";
import * as repo from "./onboarding.repository.ts";
import type {
  BulkResendResult,
  CandidateListQuery,
  InviteExistingBody,
  OnboardingBatchDto,
  OnboardingCandidateDto,
  OnboardingPreview,
  ProcessResult,
} from "./onboarding.schema.ts";
import { finalCheckError, saveWithFreshNumber } from "./onboarding-invite-retry.ts";

// D-045 bagian a (docs/features/onboarding/design.md §4–§5): penerimaan calon dari file portal, nomor induk
// otomatis, antrean undangan bertahap. Calon belum APPROVED disembunyikan dari fitur karyawan lain.

export interface OnboardingContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
}

export interface InvitationDeps {
  authAdmin: AuthAdmin;
  /** Tujuan tautan undangan/atur password: `<web>/auth/callback`. */
  redirectTo: string;
  /** Batas undangan per jam seluruh sistem (di bawah limit email Supabase Auth). */
  perHour: number;
  /** Domain alamat login internal (LOGIN_EMAIL_DOMAIN); ditolak di pendaftaran publik. */
  loginEmailDomain?: string | undefined;
  /** W3: mencatat kegagalan kirim yang tidak dilempar ke pengguna. */
  logger?: Logger;
}

const PROCESS_BATCH = 10;
/** D-045 d: calon batal bisa dipulihkan & dihapus permanen setelah 30 hari (design §11). */
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const ISSUE_MESSAGES: Record<string, string> = {
  EMAIL_DUPLICATE_IN_BATCH: "Email pribadi ganda di daftar ini.",
  EMAIL_TAKEN: "Email sudah dipakai karyawan atau akun lain.",
  NUMBER_DUPLICATE_IN_BATCH: "NIP ganda di daftar ini.",
  NUMBER_TAKEN: "NIP sudah dipakai.",
  COMPANY_OUT_OF_SCOPE: "Perusahaan di luar cakupan akun Anda.",
  COMPANY_INVALID: "Perusahaan tidak ditemukan atau diarsipkan.",
  STATUS_INVALID: "Status kepegawaian tidak ditemukan atau diarsipkan.",
  STATUS_EXTERNAL: EXTERNAL_NOT_EMPLOYEE_MESSAGE,
  POSITION_INVALID: "Jabatan tidak ditemukan atau diarsipkan.",
  LOCATION_OUT_OF_SCOPE: "Lokasi kerja ini di luar cakupan Anda.",
  LOCATION_INVALID: "Lokasi kerja tidak ditemukan atau diarsipkan.",
  GRADE_INVALID: "Grade tidak ditemukan atau diarsipkan.",
  MANAGER_INVALID: "Atasan harus karyawan aktif.",
  NUMBER_REQUIRED: "NIP wajib diisi.",
};

function assertCanRun(actor: Actor) {
  if (!policy.canRunOnboarding(actor)) throw new ForbiddenError();
}

/** Cakupan PT aktor untuk query (null = semua PT). */
function companyScope(actor: Actor): string[] | null {
  return actor.companyIds === null ? null : [...actor.companyIds];
}

function auditBase(ctx: OnboardingContext) {
  return {
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
  };
}

// ── Analisis baris (pratinjau & simpan memakai fungsi yang sama) ─────────────────────────────────

interface RowAnalysis {
  sourceRow: number;
  candidate: OnboardingCandidate | null;
  employeeNumber: string | null;
  suggested: boolean;
  issues: { field: string | null; code: string; message: string }[];
}

async function analyze(
  actor: Actor,
  raws: unknown[],
  opts: { requireNumber: boolean },
): Promise<RowAnalysis[]> {
  const lookup = await getMasterLookup();
  const rows: RowAnalysis[] = raws.map((raw, index) => {
    const parsed = onboardingCandidateSchema.safeParse(raw);
    const sourceRow =
      typeof (raw as { sourceRow?: unknown })?.sourceRow === "number"
        ? ((raw as { sourceRow: number }).sourceRow as number)
        : index + 1;
    if (!parsed.success) {
      return {
        sourceRow,
        candidate: null,
        employeeNumber: null,
        suggested: false,
        issues: parsed.error.issues.map((issue) => ({
          field: issue.path.length > 0 ? String(issue.path[0]) : null,
          code: "INVALID",
          message: issue.message,
        })),
      };
    }
    return {
      sourceRow,
      candidate: parsed.data,
      employeeNumber: parsed.data.employeeNumber ?? null,
      suggested: false,
      issues: [],
    };
  });
  const push = (row: RowAnalysis, field: string | null, code: string) =>
    row.issues.push({ field, code, message: ISSUE_MESSAGES[code] ?? code });
  const valid = rows.filter((r): r is RowAnalysis & { candidate: OnboardingCandidate } =>
    Boolean(r.candidate),
  );

  // Rujukan master data aktif + cakupan PT (D-040).
  const managerRows = await employeeRepo.findManyByIds([
    ...new Set(valid.map((r) => r.candidate.managerId).filter((id): id is string => Boolean(id))),
  ]);
  const activeManagers = new Set(
    managerRows
      .filter(
        (m) => !isHiddenEmployee(actor, m.id) && m.isActive && m.onboardingStatus === "APPROVED",
      )
      .map((m) => m.id),
  );
  const live = <T extends { deleted: boolean }>(
    map: Map<string, T>,
    id: string | null | undefined,
  ) => !id || (map.has(id) && !map.get(id)?.deleted);
  for (const row of valid) {
    const c = row.candidate;
    if (!live(lookup.companies, c.companyId)) push(row, "companyId", "COMPANY_INVALID");
    else if (!policy.canOnboardInCompany(actor, c.companyId))
      push(row, "companyId", "COMPANY_OUT_OF_SCOPE");
    if (!live(lookup.statuses, c.employmentStatusId))
      push(row, "employmentStatusId", "STATUS_INVALID");
    else if (!canOnboardCategory(lookup.statuses.get(c.employmentStatusId)?.category))
      push(row, "employmentStatusId", "STATUS_EXTERNAL");
    if (!live(lookup.positions, c.positionId)) push(row, "positionId", "POSITION_INVALID");
    if (!live(lookup.locations, c.workLocationId)) push(row, "workLocationId", "LOCATION_INVALID");
    if (
      actor.hiddenEmployeeIds !== undefined &&
      c.workLocationId &&
      lookup.locations.get(c.workLocationId)?.isHeadOffice
    )
      push(row, "workLocationId", "LOCATION_OUT_OF_SCOPE");
    if (!live(lookup.grades, c.gradeId)) push(row, "gradeId", "GRADE_INVALID");
    if (c.managerId && !activeManagers.has(c.managerId)) push(row, "managerId", "MANAGER_INVALID");
  }

  // Email pribadi: unik di daftar, belum dipakai karyawan lain maupun akun login.
  const emails = valid.map((r) => r.candidate.personalEmail);
  const [takenByEmployees, takenByAccounts] = await Promise.all([
    repo.findTakenPersonalEmails(emails),
    accountEmailsInUse(emails),
  ]);
  const takenEmails = new Set([...takenByEmployees, ...takenByAccounts]);
  const emailCount = new Map<string, number>();
  for (const email of emails) emailCount.set(email, (emailCount.get(email) ?? 0) + 1);
  for (const row of valid) {
    const email = row.candidate.personalEmail;
    if ((emailCount.get(email) ?? 0) > 1) push(row, "personalEmail", "EMAIL_DUPLICATE_IN_BATCH");
    else if (takenEmails.has(email)) push(row, "personalEmail", "EMAIL_TAKEN");
  }

  // Nomor induk: isian pengguna dipakai apa adanya; kosong → usulan DD.MM.KODE.NNN per PT (D-045).
  const companyIds = [...new Set(valid.map((r) => r.candidate.companyId))];
  const existingByCompany = new Map<string, string[]>();
  for (const { companyId, employeeNumber } of await repo.employeeNumbersInCompanies(companyIds)) {
    existingByCompany.set(companyId, [...(existingByCompany.get(companyId) ?? []), employeeNumber]);
  }
  const given = valid.map((r) => r.candidate.employeeNumber).filter((n): n is string => Boolean(n));
  for (const companyId of companyIds) {
    const needing = valid.filter(
      (r) => r.candidate.companyId === companyId && !r.candidate.employeeNumber,
    );
    if (needing.length === 0 || opts.requireNumber) continue;
    const code = lookup.companies.get(companyId)?.code;
    if (!code) continue;
    const suggestions = suggestEmployeeNumbers({
      existing: [...(existingByCompany.get(companyId) ?? []), ...given],
      companyCode: code,
      joinDates: needing.map((r) => r.candidate.joinDate),
    });
    needing.forEach((row, i) => {
      row.employeeNumber = suggestions[i] ?? null;
      row.suggested = true;
    });
  }
  const numbers = valid.map((r) => r.employeeNumber).filter((n): n is string => Boolean(n));
  const taken = new Set((await repo.findTakenNumbers(numbers)).map((n) => n.toUpperCase()));
  const numberCount = new Map<string, number>();
  for (const n of numbers)
    numberCount.set(n.toUpperCase(), (numberCount.get(n.toUpperCase()) ?? 0) + 1);
  for (const row of valid) {
    if (!row.employeeNumber) {
      if (opts.requireNumber) push(row, "employeeNumber", "NUMBER_REQUIRED");
      continue;
    }
    const key = row.employeeNumber.toUpperCase();
    if ((numberCount.get(key) ?? 0) > 1) push(row, "employeeNumber", "NUMBER_DUPLICATE_IN_BATCH");
    else if (taken.has(key)) push(row, "employeeNumber", "NUMBER_TAKEN");
  }
  return rows;
}

export async function previewBatch(
  ctx: OnboardingContext,
  raws: unknown[],
): Promise<OnboardingPreview> {
  assertCanRun(ctx.actor);
  const rows = await analyze(ctx.actor, raws, { requireNumber: false });
  return {
    rows: rows.map((r) => ({
      sourceRow: r.sourceRow,
      employeeNumber: r.employeeNumber,
      suggested: r.suggested,
      issues: r.issues,
    })),
    valid: rows.every((r) => r.issues.length === 0),
  };
}

// ── Simpan batch (satu transaksi) ─────────────────────────────────────────────────────────────────

export async function createBatch(
  ctx: OnboardingContext,
  body: OnboardingBatchInput,
): Promise<OnboardingBatchDto> {
  assertCanRun(ctx.actor);
  const input = onboardingBatchInputSchema.parse(body);
  // Server memvalidasi ulang semua baris; nomor induk wajib (hasil pratinjau / isian pengguna).
  const analysis = await analyze(ctx.actor, input.candidates, { requireNumber: true });
  const problems = analysis.filter((r) => r.issues.length > 0);
  if (problems.length > 0) {
    throw new BusinessRuleError(
      problems.some((r) => r.issues.some((i) => i.code === "LOCATION_OUT_OF_SCOPE"))
        ? "Lokasi kerja ini di luar cakupan Anda."
        : "Sebagian calon belum valid. Muat ulang pratinjau dan perbaiki barisnya.",
      problems.map((r) => ({ sourceRow: r.sourceRow, issues: r.issues })),
    );
  }
  const { batchId } = await persistBatch(ctx, input);
  return getBatch(ctx, batchId);
}

/** Simpan batch tervalidasi dalam satu transaksi → id batch + id calon (urutan = `input.candidates`). */
async function persistBatch(
  ctx: OnboardingContext,
  input: ReturnType<typeof onboardingBatchInputSchema.parse>,
  source: "onboarding" | "invite-email" = "onboarding",
): Promise<{ batchId: string; employeeIds: string[] }> {
  const companyIds = [...new Set(input.candidates.map((c) => c.companyId))];
  const employeeIds: string[] = [];
  try {
    const batchId = await employeeRepo.withTransaction(async (tx) => {
      const invitedCount = input.candidates.filter((c) => c.invite).length;
      const batch = await repo.createBatch(tx, {
        name: input.name,
        actorAccountId: ctx.actor.accountId,
        companyId: companyIds.length === 1 ? (companyIds[0] as string) : null,
        sourceFileName: input.sourceFileName ?? null,
        sourceFileSha256: input.sourceFileSha256 ?? null,
        createdCount: input.candidates.length,
        invitedCount,
      });
      for (const c of input.candidates) {
        const status: OnboardingStatus = c.invite ? "INVITED" : "NOT_INVITED";
        const employee = await repo.createCandidate(tx, {
          employeeNumber: c.employeeNumber as string,
          fullName: c.fullName,
          personalEmail: c.personalEmail,
          phoneNumber: c.phoneNumber ?? null,
          gender: c.gender ?? null,
          joinDate: new Date(`${c.joinDate}T00:00:00.000Z`),
          companyId: c.companyId,
          employmentStatusId: c.employmentStatusId,
          positionId: c.positionId,
          workLocationId: c.workLocationId ?? null,
          gradeId: c.gradeId ?? null,
          managerId: c.managerId ?? null,
          onboardingStatus: status,
          onboardingBatchId: batch.id,
        });
        employeeIds.push(employee.id);
        await repo.addEvent(tx, {
          employeeId: employee.id,
          fromStatus: null,
          toStatus: status,
          actorAccountId: ctx.actor.accountId,
        });
        if (c.invite) {
          await repo.queueInvitation(tx, {
            employeeId: employee.id,
            email: c.personalEmail,
            queuedBy: ctx.actor.accountId,
          });
        }
        await writeAudit(
          {
            ...auditBase(ctx),
            action: "employee.onboarding.create",
            entityType: "employee.employee",
            entityId: employee.id,
            // Tanpa email/nama (data pribadi calon) — cukup rujukan & status.
            after: { batchId: batch.id, companyId: c.companyId, status, source },
          },
          tx,
        );
      }
      return batch.id;
    });
    return { batchId, employeeIds };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { code?: string }).code === "P2002"
    ) {
      throw new ConflictError("NIP atau email sudah dipakai. Muat ulang pratinjau.");
    }
    throw error;
  }
}

// ── Batch & progres ────────────────────────────────────────────────────────────────────────────────

async function toBatchDto(
  batch: NonNullable<Awaited<ReturnType<typeof repo.findBatch>>>,
  actor: Actor,
) {
  const counts = await repo.invitationCountsForBatch(batch.id, actor);
  const visible = await repo.visibleBatchCounts(batch.id, actor);
  const count = (status: string) => counts.find((c) => c.status === status)?._count._all ?? 0;
  return {
    id: batch.id,
    name: batch.name,
    companyId: batch.companyId,
    createdCount: visible?.createdCount ?? batch.createdCount,
    invitedCount: visible?.invitedCount ?? batch.invitedCount,
    createdAt: batch.createdAt.toISOString(),
    invitations: { queued: count("QUEUED"), sent: count("SENT"), failed: count("FAILED") },
  };
}

export async function listBatches(ctx: OnboardingContext): Promise<OnboardingBatchDto[]> {
  assertCanRun(ctx.actor);
  const batches = await repo.listBatches(companyScope(ctx.actor));
  return Promise.all(batches.map((batch) => toBatchDto(batch, ctx.actor)));
}

export async function getBatch(ctx: OnboardingContext, id: string): Promise<OnboardingBatchDto> {
  assertCanRun(ctx.actor);
  const batch = await repo.findBatch(id);
  const scope = companyScope(ctx.actor);
  // Batch lintas PT (companyId null) hanya untuk SA; HR → 404 di luar cakupan (D-040).
  if (!batch || (scope !== null && (!batch.companyId || !scope.includes(batch.companyId)))) {
    throw new NotFoundError("Penerimaan tidak ditemukan.");
  }
  return toBatchDto(batch, ctx.actor);
}

// ── Antrean undangan ──────────────────────────────────────────────────────────────────────────────

/**
 * Kirim ≤ 10 undangan tertua (dalam cakupan aktor; null = sistem/cron = semua) tanpa melewati batas per
 * jam. Dipanggil berkala oleh halaman progres HR dan cron harian cadangan (Vercel Hobby, D-045).
 */
export async function processInvitations(
  actor: Actor | null,
  deps: InvitationDeps,
  now = new Date(),
): Promise<ProcessResult> {
  if (actor) assertCanRun(actor);
  const scope = actor ? companyScope(actor) : null;
  const sentLastHour = await repo.countSentSince(new Date(now.getTime() - 60 * 60 * 1000));
  const room = Math.max(0, deps.perHour - sentLastHour);
  const queue = room > 0 ? await repo.takeQueued(scope, Math.min(PROCESS_BATCH, room), actor) : [];
  let sent = 0;
  let failed = 0;
  for (const item of queue) {
    // Galat sebelum pengiriman dimulai (DB sesaat bermasalah): tetap QUEUED, dan antrean lain tetap jalan.
    const outcome = await deliverInvitation(item, deps, now).catch((error: unknown) => {
      logInvitationError(item, deps, error);
      return "skipped" as const;
    });
    if (outcome === "sent") sent += 1;
    else if (outcome === "failed") failed += 1;
  }
  const remaining = await repo.countQueued(scope, actor);
  return {
    processed: queue.length,
    sent,
    failed,
    remaining,
    rateLimited: remaining > 0 && sentLastHour + sent >= deps.perHour,
  };
}

type QueuedInvitation = Awaited<ReturnType<typeof repo.takeQueued>>[number];

/** Kirim satu undangan antrean → "sent" | "failed" | "skipped" (sudah dibatalkan / diganti). */
async function deliverInvitation(
  item: QueuedInvitation,
  deps: InvitationDeps,
  now: Date,
): Promise<"sent" | "failed" | "skipped"> {
  // ONB-D1: undangan bisa dibatalkan / diganti emailnya setelah diambil dari antrean; W3: pemroses lain
  // bisa mengambil baris yang sama → klaim atomik dulu.
  if (!(await repo.claimInvitation(item.id, item.attempts))) return "skipped";
  try {
    return await sendClaimed(item, deps, now);
  } catch (error) {
    // Setelah klaim, email mungkin sudah terkirim: tidak diulang sendiri; HR melihatnya gagal dan bisa kirim ulang.
    logInvitationError(item, deps, error);
    await repo.markInvitation(item.id, {
      status: "FAILED",
      attempts: item.attempts + 1,
      lastErrorCode: "INVITE_FAILED",
    });
    return "failed";
  }
}

function logInvitationError(item: QueuedInvitation, deps: InvitationDeps, error: unknown) {
  deps.logger?.error("onboarding invitation failed", {
    invitationId: item.id,
    // Nama galat saja: pesan dari Auth bisa memuat alamat email.
    error: error instanceof Error ? error.name : "unknown",
  });
}

async function sendClaimed(
  item: QueuedInvitation,
  deps: InvitationDeps,
  now: Date,
): Promise<"sent" | "failed"> {
  const outcome = await inviteEmployeeAccount({
    email: item.email,
    employeeId: item.employeeId,
    actorAccountId: item.queuedBy,
    authAdmin: deps.authAdmin,
    redirectTo: deps.redirectTo,
  });
  if (outcome.ok) {
    await markSent(item, deps, now);
    return "sent";
  }
  if (outcome.code === "EMPLOYEE_HAS_ACCOUNT") {
    // Akun sudah ada (mis. kirim ulang setelah akun dibuat): kirim tautan atur password saja — HANYA
    // bila email antrean = email user Auth akun. Supabase diam-diam tidak mengirim apa pun ke alamat
    // yang tidak terdaftar, jadi selain itu dicatat gagal (ONB-D1, dulu salah tercatat SENT).
    const [account] = await getEmployeeAccountStates([item.employeeId]);
    if (!account || account.authEmail.toLowerCase() !== item.email.trim().toLowerCase()) {
      await repo.markInvitation(item.id, {
        status: "FAILED",
        attempts: item.attempts + 1,
        lastErrorCode: "EMAIL_MISMATCH",
      });
      return "failed";
    }
    try {
      await deps.authAdmin.sendPasswordSetupEmail(item.email, deps.redirectTo);
    } catch {
      await repo.markInvitation(item.id, {
        status: "FAILED",
        attempts: item.attempts + 1,
        lastErrorCode: "INVITE_FAILED",
      });
      return "failed";
    }
    await markSent(item, deps, now);
    return "sent";
  }
  await repo.markInvitation(item.id, {
    status: "FAILED",
    attempts: item.attempts + 1,
    lastErrorCode: outcome.code,
  });
  return "failed";
}

/**
 * Email sudah terkirim → tandai SENT. Gagal menulis status (DB sesaat bermasalah) dicoba sekali lagi; bila
 * tetap gagal dicatat di log sebagai error (baris masih QUEUED → pemroses berikutnya akan mengirim ulang
 * tautan atur password), tetapi hasil tetap "sent" karena email memang terkirim.
 */
async function markSent(item: QueuedInvitation, deps: InvitationDeps, now: Date) {
  const data = { status: "SENT" as const, attempts: item.attempts + 1, sentAt: now };
  try {
    await repo.markInvitation(item.id, data);
  } catch {
    try {
      await repo.markInvitation(item.id, data);
    } catch (error) {
      deps.logger?.error("onboarding invitation sent but not marked", {
        invitationId: item.id,
        employeeId: item.employeeId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

// ── ONB W3: undang satu calon lewat email ────────────────────────────────────────────────────────

const WIB_DATE = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/**
 * Penerimaan › "Undang lewat email" (Q1a: HR mengisi data kerja, calon memeriksanya di wizard). Memakai
 * jalur Impor calon (analisis baris + batch satu transaksi), lalu langsung mencoba mengirim undangannya
 * bila kuota per jam masih ada (Q4a); bila penuh tetap di antrean.
 */
export async function inviteByEmail(
  ctx: OnboardingContext,
  body: unknown,
  deps: InvitationDeps,
  now = new Date(),
) {
  assertCanRun(ctx.actor);
  const parsed = onboardingEmailInviteSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        code: issue.code,
        message: issue.message,
      })),
    );
  }
  const raw = { ...parsed.data, sourceRow: 1, invite: true };
  // NIP otomatis bisa direbut HR lain di antara usulan, cek ulang (NUMBER_TAKEN) & simpan (409) → coba sekali
  // lagi dengan usulan baru (onboarding-invite-retry.ts). NIP manual & masalah lain tidak diulang.
  const saved = await saveWithFreshNumber(!raw.employeeNumber, async () => {
    const employeeNumber = await proposeInvite(ctx, raw);
    const input = onboardingBatchInputSchema.parse({
      name: `Undangan email ${WIB_DATE.format(now)}`,
      candidates: [{ ...raw, employeeNumber }],
    });
    const { employeeIds } = await persistBatch(ctx, input, "invite-email");
    return { employeeId: employeeIds[0] as string, employeeNumber };
  });
  const { employeeId, employeeNumber } = saved;
  // Calon sudah tersimpan: gagal kirim sekarang tidak boleh menjadi error (HR akan mengulang → 409).
  // Undangan tetap di antrean / tercatat gagal dan bisa dikirim ulang dari daftar.
  let invitation: "SENT" | "QUEUED" | "FAILED" = "QUEUED";
  try {
    invitation = await sendNow(employeeId, deps, now);
  } catch (error) {
    deps.logger?.error("onboarding invite-email: send failed after candidate saved", {
      employeeId,
      error: error instanceof Error ? error.message : String(error),
    });
    invitation = await currentInvitationStatus(employeeId);
  }
  return { employeeId, employeeNumber, invitation };
}

/** Pratinjau server satu undangan: validasi rujukan & cakupan + usulan NIP bila kosong. Masalah → per field. */
async function proposeInvite(
  ctx: OnboardingContext,
  raw: OnboardingEmailInviteInput & { sourceRow: number; invite: boolean },
): Promise<string> {
  const [row] = await analyze(ctx.actor, [raw], { requireNumber: false });
  if (!row || row.issues.length > 0) {
    const issues = row?.issues ?? [];
    throw new BusinessRuleError(
      issues.some((i) => i.code === "LOCATION_OUT_OF_SCOPE")
        ? "Lokasi kerja ini di luar cakupan Anda."
        : "Data undangan belum valid.",
      issues.map((i) => ({ path: i.field ?? "", code: i.code, message: i.message })),
    );
  }
  const employeeNumber = row.employeeNumber as string;
  const [final] = await analyze(ctx.actor, [{ ...raw, employeeNumber }], { requireNumber: true });
  if (final && final.issues.length > 0) throw finalCheckError(final.issues, row.suggested);
  return employeeNumber;
}

/** Status undangan yang tercatat (dipakai bila pengiriman langsung melempar error). */
async function currentInvitationStatus(employeeId: string): Promise<"SENT" | "QUEUED" | "FAILED"> {
  try {
    return (await repo.findLatestInvitationStatus(employeeId)) ?? "QUEUED";
  } catch {
    return "QUEUED";
  }
}

/** Coba kirim undangan antrean milik satu calon sekarang (dalam kuota per jam seluruh sistem). */
export async function sendNow(
  employeeId: string,
  deps: InvitationDeps,
  now: Date,
): Promise<"SENT" | "QUEUED" | "FAILED"> {
  const sentLastHour = await repo.countSentSince(new Date(now.getTime() - 60 * 60 * 1000));
  if (sentLastHour >= deps.perHour) return "QUEUED";
  const item = await repo.findQueuedInvitation(employeeId);
  if (!item) return "QUEUED";
  const outcome = await deliverInvitation(item, deps, now);
  return outcome === "sent" ? "SENT" : outcome === "failed" ? "FAILED" : "QUEUED";
}

type ResendBlock = NonNullable<OnboardingCandidateDto["resendBlocked"]>;

const RESEND_BLOCKS = {
  CANCELLED: { code: "CANCELLED", message: "Penerimaan ini dibatalkan." },
  ACTIVATED: { code: "ACTIVATED", message: "Sudah aktivasi; undangan tidak perlu dikirim ulang." },
  LOGGED_IN: { code: "LOGGED_IN", message: "Akun sudah pernah login; arahkan ke Lupa password." },
  QUEUED: { code: "QUEUED", message: "Undangan masih dalam antrean." },
  NO_EMAIL: { code: "NO_EMAIL", message: "Belum punya email." },
  EMAIL_MISMATCH: {
    code: "EMAIL_MISMATCH",
    message: "Email karyawan berbeda dengan email akun. Pakai Ubah email undangan.",
  },
} as const satisfies Record<string, ResendBlock>;

/** Satu-satunya aturan kelayakan kirim ulang: dipakai daftar, kirim satu orang, dan kirim massal. */
function resendBlock(
  row: {
    onboardingStatus: OnboardingStatus;
    completionRequired: boolean;
    personalEmail: string | null;
    workEmail: string | null;
  },
  account: { hasLoggedIn: boolean; authEmail: string } | undefined,
  queued: boolean,
): ResendBlock | null {
  if (row.onboardingStatus === "CANCELLED") return RESEND_BLOCKS.CANCELLED;
  if (account?.hasLoggedIn) return RESEND_BLOCKS.LOGGED_IN;
  const existingInvite = row.onboardingStatus === "APPROVED" && row.completionRequired;
  if (!["NOT_INVITED", "INVITED"].includes(row.onboardingStatus) && !existingInvite) {
    return RESEND_BLOCKS.ACTIVATED;
  }
  if (queued) return RESEND_BLOCKS.QUEUED;
  const email = row.personalEmail ?? row.workEmail;
  if (!email) return RESEND_BLOCKS.NO_EMAIL;
  if (account && account.authEmail.toLowerCase() !== email.toLowerCase()) {
    return RESEND_BLOCKS.EMAIL_MISMATCH;
  }
  return null;
}

function resendError(block: ResendBlock) {
  return block.code === "QUEUED" || block.code === "EMAIL_MISMATCH"
    ? new ConflictError(block.message)
    : new BusinessRuleError(block.message);
}

/**
 * Kirim ulang massal (masuk antrean). Izin, PT, dan kelayakan diperiksa per orang; tiap orang punya
 * transaksi sendiri, jadi satu yang gagal tidak membatalkan yang lain.
 */
export async function resendInvitations(
  ctx: OnboardingContext,
  employeeIds: string[],
  deps: Pick<InvitationDeps, "perHour" | "logger">,
): Promise<BulkResendResult> {
  assertCanRun(ctx.actor);
  const result: BulkResendResult = {
    queued: [],
    alreadyQueued: [],
    failed: [],
    sendLimits: { perRun: PROCESS_BATCH, perHour: deps.perHour },
  };
  for (const employeeId of employeeIds) {
    try {
      const blocked = await queueResend(ctx, employeeId);
      if (!blocked) result.queued.push(employeeId);
      else if (blocked.code === "QUEUED") result.alreadyQueued.push(employeeId);
      else result.failed.push({ employeeId, ...blocked, retryable: false });
    } catch (error) {
      const known = error instanceof AppError;
      if (!known) {
        deps.logger?.error("onboarding bulk resend failed", {
          employeeId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      result.failed.push({
        employeeId,
        code: known ? error.code : "INTERNAL_ERROR",
        message: known ? error.message : "Terjadi kesalahan. Coba lagi.",
        retryable: !known,
      });
    }
  }
  return result;
}

/** Kirim ulang / undang sekarang (status Belum diundang, Diundang, atau undangan gagal). */
export async function resendInvitation(ctx: OnboardingContext, employeeId: string) {
  const blocked = await queueResend(ctx, employeeId);
  if (blocked) throw resendError(blocked);
  return { employeeId, queued: true };
}

/** Masukkan undangan ke antrean; mengembalikan alasan bila orangnya tidak bisa dikirimi (null = masuk). */
async function queueResend(
  ctx: OnboardingContext,
  employeeId: string,
): Promise<ResendBlock | null> {
  assertCanRun(ctx.actor);
  return employeeRepo.withTransaction(async (tx) => {
    // Kunci dulu, baru baca: pembatalan, ganti email, atau kirim ulang lain yang serentak sudah terlihat.
    await employeeRepo.lockEmployee(tx, employeeId);
    const candidate = await repo.findCandidate(employeeId, tx);
    if (
      !candidate ||
      isHiddenEmployee(ctx.actor, employeeId) ||
      !policy.canOnboardInCompany(ctx.actor, candidate.companyId)
    ) {
      throw new NotFoundError("Calon tidak ditemukan.");
    }
    const [account] = await getEmployeeAccountStates([employeeId], tx);
    const queued = await repo.hasOpenInvitation(employeeId, tx);
    const blocked = resendBlock(candidate, account, queued);
    if (blocked) return blocked;
    const email = (candidate.personalEmail ?? candidate.workEmail) as string;
    await repo.queueInvitation(tx, { employeeId, email, queuedBy: ctx.actor.accountId });
    if (candidate.onboardingStatus === "NOT_INVITED") {
      await repo.setStatus(tx, employeeId, "INVITED");
      await repo.addEvent(tx, {
        employeeId,
        fromStatus: "NOT_INVITED",
        toStatus: "INVITED",
        actorAccountId: ctx.actor.accountId,
      });
    }
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "employee.onboarding.invite_queued",
        entityType: "employee.employee",
        entityId: employeeId,
      },
      tx,
    );
    return null;
  });
}

// ── ONB-D1: batalkan / ubah email undangan (akun belum pernah login) ─────────────────────────────

export interface InvitationAdminDeps {
  authAdmin: AuthAdmin;
  /** Domain alamat anonim user Auth yang dilepas (LOGIN_EMAIL_DOMAIN atau bawaan). */
  anonymousDomain: string;
}

/** Calon/karyawan yang undangannya boleh dibatalkan atau diganti emailnya (+ status akun). */
async function loadInvitationTarget(ctx: OnboardingContext, employeeId: string) {
  assertCanRun(ctx.actor);
  const candidate = await repo.findCandidate(employeeId);
  if (
    !candidate ||
    isHiddenEmployee(ctx.actor, employeeId) ||
    !policy.canOnboardInCompany(ctx.actor, candidate.companyId)
  ) {
    throw new NotFoundError("Calon tidak ditemukan.");
  }
  const existingInvite = candidate.onboardingStatus === "APPROVED" && candidate.completionRequired;
  if (!["NOT_INVITED", "INVITED"].includes(candidate.onboardingStatus) && !existingInvite) {
    throw new BusinessRuleError("Calon ini sudah aktivasi; undangannya tidak bisa diubah.");
  }
  const [account] = await getEmployeeAccountStates([employeeId]);
  if (account?.hasLoggedIn) {
    throw new BusinessRuleError("Akun sudah pernah login; gunakan Nonaktifkan di menu Akun.");
  }
  const openEmail = await repo.openInvitationEmail(employeeId);
  return { candidate, account: account ?? null, openEmail, existingInvite };
}

/**
 * B: batalkan undangan — akun belum pernah login dilepas (user Auth buatan undangan di-ban + anonim),
 * antrean terbuka ditutup, calon kembali "Belum diundang" / karyawan existing keluar dari Penerimaan
 * (bisa diundang ulang lewat "Undang Karyawan Terdaftar"). Data karyawan tidak disentuh.
 */
export async function cancelInvitation(
  ctx: OnboardingContext,
  employeeId: string,
  deps: InvitationAdminDeps,
) {
  const { candidate, account, openEmail, existingInvite } = await loadInvitationTarget(
    ctx,
    employeeId,
  );
  if (!account && !openEmail && candidate.onboardingStatus === "NOT_INVITED") {
    throw new BusinessRuleError("Tidak ada undangan untuk dibatalkan.");
  }
  const retired = await employeeRepo.withTransaction(async (tx) => {
    // Antre serentak dengan kirim ulang (queueResend).
    await employeeRepo.lockEmployee(tx, employeeId);
    const released = await retireUnusedEmployeeAccount(employeeId, deps, tx);
    const closed = await repo.closeOpenInvitations(tx, employeeId, "CANCELLED");
    if (candidate.onboardingStatus === "INVITED") {
      await repo.setStatus(tx, employeeId, "NOT_INVITED");
      await repo.addEvent(tx, {
        employeeId,
        fromStatus: "INVITED",
        toStatus: "NOT_INVITED",
        actorAccountId: ctx.actor.accountId,
      });
    }
    if (existingInvite) await repo.setCompletionRequired(tx, employeeId, false);
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "employee.onboarding.invite_cancelled",
        entityType: "employee.employee",
        entityId: employeeId,
        before: { accountId: released?.accountId ?? null, openInvitations: closed },
        after: { authUserRetired: released?.authUserRetired ?? false },
      },
      tx,
    );
    return released;
  });
  if (retired) await forgetRecipient(retired.accountId, retired.emails);
  return { employeeId, cancelled: true, authUserRetired: retired?.authUserRetired ?? false };
}

/**
 * A: ubah email undangan — seperti batalkan, lalu email baru masuk antrean (batas per jam berlaku).
 * Email pribadi karyawan ikut diganti bila itu sumber undangan (atau masih kosong).
 */
export async function changeInvitationEmail(
  ctx: OnboardingContext,
  employeeId: string,
  rawEmail: string,
  deps: InvitationAdminDeps,
) {
  const email = rawEmail.trim().toLowerCase();
  const { candidate, account, openEmail } = await loadInvitationTarget(ctx, employeeId);
  const current = (account?.email ?? openEmail)?.toLowerCase() ?? null;
  if (current === email) {
    throw new BusinessRuleError("Email baru sama dengan email undangan sekarang.");
  }
  const personal = candidate.personalEmail?.toLowerCase() ?? null;
  const [takenAccounts, takenPersonal] = await Promise.all([
    accountEmailsInUse([email]),
    repo.findTakenPersonalEmails([email]),
  ]);
  if (takenAccounts.has(email) || (takenPersonal.length > 0 && personal !== email)) {
    throw new ConflictError("Email sudah dipakai karyawan atau akun lain.");
  }
  const syncPersonal = personal === null || personal === current;
  try {
    const retired = await employeeRepo.withTransaction(async (tx) => {
      // Antre serentak dengan kirim ulang (queueResend).
      await employeeRepo.lockEmployee(tx, employeeId);
      const released = await retireUnusedEmployeeAccount(employeeId, deps, tx);
      await repo.closeOpenInvitations(tx, employeeId, "EMAIL_CHANGED");
      if (syncPersonal && personal !== email) {
        await repo.setPersonalEmail(tx, employeeId, email);
        await recordFieldChanges(tx, {
          employeeId,
          actorAccountId: ctx.actor.accountId,
          source: "ONBOARDING_INVITE",
          changes: diffScalars(
            "PERSONAL",
            { personalEmail: candidate.personalEmail },
            { personalEmail: email },
            ["personalEmail"],
          ),
        });
      }
      await repo.queueInvitation(tx, { employeeId, email, queuedBy: ctx.actor.accountId });
      if (candidate.onboardingStatus === "NOT_INVITED") {
        await repo.setStatus(tx, employeeId, "INVITED");
        await repo.addEvent(tx, {
          employeeId,
          fromStatus: "NOT_INVITED",
          toStatus: "INVITED",
          actorAccountId: ctx.actor.accountId,
        });
      }
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "employee.onboarding.invite_email_changed",
          entityType: "employee.employee",
          entityId: employeeId,
          before: { email: current, accountId: released?.accountId ?? null },
          after: {
            email,
            personalEmailSynced: syncPersonal,
            authUserRetired: released?.authUserRetired ?? false,
          },
        },
        tx,
      );
      return released;
    });
    if (retired) await forgetRecipient(retired.accountId, retired.emails);
    return { employeeId, email, queued: true, authUserRetired: retired?.authUserRetired ?? false };
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2002") {
      throw new ConflictError("Email sudah dipakai karyawan atau akun lain.");
    }
    throw error;
  }
}

/** D-045 poin 9: undang karyawan existing (tetap APPROVED, wajib melengkapi data kosong di bagian b). */
export async function inviteExisting(ctx: OnboardingContext, body: InviteExistingBody) {
  assertCanRun(ctx.actor);
  const ids = body.employees.map((e) => e.employeeId);
  const [rows, accounts, takenAccountEmails, takenPersonal] = await Promise.all([
    repo.findEmployeesForInvite(ids),
    getEmployeeAccountStates(ids),
    accountEmailsInUse(body.employees.map((e) => e.email)),
    repo.findTakenPersonalEmails(body.employees.map((e) => e.email)),
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hasAccount = new Set(accounts.map((a) => a.employeeId));
  const skipped: { employeeId: string; code: string; message: string }[] = [];
  const skip = (employeeId: string, code: string, message: string) =>
    skipped.push({ employeeId, code, message });
  const accepted: { employeeId: string; email: string; ownEmail: boolean }[] = [];
  const seen = new Set<string>();
  for (const { employeeId, email } of body.employees) {
    const row = byId.get(employeeId);
    if (
      !row ||
      isHiddenEmployee(ctx.actor, row.id) ||
      !policy.canOnboardInCompany(ctx.actor, row.companyId)
    ) {
      skip(employeeId, "NOT_FOUND", "Karyawan tidak ditemukan.");
    } else if (row.onboardingStatus !== "APPROVED" || !row.isActive) {
      skip(employeeId, "NOT_ELIGIBLE", "Hanya karyawan aktif yang sudah terdaftar.");
    } else if (!canOnboardCategory(row.employmentStatus.category)) {
      skip(
        employeeId,
        "STATUS_EXTERNAL",
        "Karyawan Outsourcing/Vendor tidak bisa diundang melengkapi data: onboarding hanya untuk Internal & Magang.",
      );
    } else if (hasAccount.has(employeeId)) {
      skip(employeeId, "HAS_ACCOUNT", "Karyawan ini sudah punya akun login.");
    } else if (seen.has(email)) {
      skip(employeeId, "EMAIL_DUPLICATE", "Email ganda di daftar ini.");
    } else if (
      takenAccountEmails.has(email) ||
      (takenPersonal.includes(email) && row.personalEmail !== email)
    ) {
      skip(employeeId, "EMAIL_TAKEN", "Email sudah dipakai karyawan atau akun lain.");
    } else if (await repo.hasOpenInvitation(employeeId)) {
      skip(employeeId, "QUEUED", "Undangan masih dalam antrean.");
    } else {
      seen.add(email);
      accepted.push({ employeeId, email, ownEmail: row.personalEmail === email });
    }
  }
  await employeeRepo.withTransaction(async (tx) => {
    for (const { employeeId, email } of accepted) {
      const beforeEmail = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: { personalEmail: true },
      });
      await repo.updateForExistingInvite(tx, employeeId, {
        personalEmail: email,
        completionRequired: true,
      });
      await recordFieldChanges(tx, {
        employeeId,
        actorAccountId: ctx.actor.accountId,
        source: "ONBOARDING_INVITE",
        changes: diffScalars("PERSONAL", beforeEmail, { personalEmail: email }, ["personalEmail"]),
      });
      await repo.queueInvitation(tx, { employeeId, email, queuedBy: ctx.actor.accountId });
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "employee.onboarding.invite_existing",
          entityType: "employee.employee",
          entityId: employeeId,
          after: { completionRequired: true },
        },
        tx,
      );
    }
  });
  return { queued: accepted.length, skipped };
}

// ── Daftar calon (menu Penerimaan) ──────────────────────────────────────────────────────────────

/** Urutan kelompok tanpa tanggal kirim di kolom Undangan (selalu setelah yang bertanggal). */
const UNDATED_ORDER = { FAILED: 1, NONE: 2, QUEUED: 3, LOGGED_IN: 4 } as const;

/**
 * Halaman daftar urut kolom Undangan, sesuai yang TAMPIL di sel: hanya "Terkirim <tanggal>" yang punya
 * tanggal. Dihitung di sini karena status login milik modul iam.
 */
async function listByInvitation(
  where: repo.CandidateWhere,
  direction: "asc" | "desc",
  skip: number,
  take: number,
) {
  const all = await repo.listCandidateKeys(where);
  const ids = all.map((r) => r.id);
  const [invitations, accounts] = await Promise.all([
    repo.latestInvitations(ids),
    getEmployeeAccountStates(ids),
  ]);
  const latest = new Map<string, (typeof invitations)[number]>();
  for (const inv of invitations) if (!latest.has(inv.employeeId)) latest.set(inv.employeeId, inv);
  const loggedIn = new Set(accounts.filter((a) => a.hasLoggedIn).map((a) => a.employeeId));
  const keyed = all.map((r) => {
    const inv = latest.get(r.id);
    const sentAt = inv?.status === "SENT" && !loggedIn.has(r.id) ? inv.sentAt : null;
    const group = sentAt
      ? 0
      : loggedIn.has(r.id)
        ? UNDATED_ORDER.LOGGED_IN
        : inv?.status === "FAILED" || inv?.status === "QUEUED"
          ? UNDATED_ORDER[inv.status]
          : UNDATED_ORDER.NONE;
    return { ...r, group, time: sentAt?.getTime() ?? 0 };
  });
  const sign = direction === "asc" ? 1 : -1;
  keyed.sort(
    (a, b) =>
      a.group - b.group ||
      sign * (a.time - b.time) ||
      a.fullName.localeCompare(b.fullName, "id") ||
      a.id.localeCompare(b.id),
  );
  const pageIds = keyed.slice(skip, skip + take).map((r) => r.id);
  const { rows } = await repo.listCandidates({ id: { in: pageIds } }, 0, pageIds.length);
  const position = new Map(pageIds.map((id, i) => [id, i]));
  rows.sort((a, b) => (position.get(a.id) as number) - (position.get(b.id) as number));
  return { rows, total: all.length };
}

/** Id semua baris yang lolos `resendBlock` (mode pilih kirim ulang undangan). */
async function resendableIds(where: repo.CandidateWhere): Promise<string[]> {
  const rows = await repo.listCandidateKeys(where);
  const ids = rows.map((r) => r.id);
  const [queued, accounts] = await Promise.all([
    repo.employeesWithOpenInvitation(ids),
    getEmployeeAccountStates(ids),
  ]);
  const accountOf = new Map(accounts.map((a) => [a.employeeId, a]));
  return rows
    .filter((r) => !resendBlock(r, accountOf.get(r.id), queued.has(r.id)))
    .map((r) => r.id);
}

export async function listCandidates(ctx: OnboardingContext, query: CandidateListQuery) {
  assertCanRun(ctx.actor);
  const scope = companyScope(ctx.actor);
  if (query.companyId && scope !== null && !scope.includes(query.companyId)) {
    return { rows: [] as OnboardingCandidateDto[], total: 0, counts: emptyCounts() };
  }
  const scoped: repo.CandidateWhere = {
    ...hiddenFilter(ctx.actor, "id"),
    // Calon (belum APPROVED) + karyawan existing yang diundang melengkapi data (D-045 poin 9).
    OR: [{ onboardingStatus: { not: "APPROVED" } }, { completionRequired: true }],
    ...(scope === null ? {} : { companyId: { in: scope } }),
    ...(query.companyId ? { companyId: query.companyId } : {}),
    ...(query.batchId ? { onboardingBatchId: query.batchId } : {}),
    ...(query.q
      ? {
          AND: [
            {
              OR: [
                { fullName: { contains: query.q, mode: "insensitive" as const } },
                { employeeNumber: { contains: query.q, mode: "insensitive" as const } },
                { personalEmail: { contains: query.q, mode: "insensitive" as const } },
              ],
            },
          ],
        }
      : {}),
  };
  // Disaring sebelum hitungan & paginasi, jadi total dan angka filter status ikut benar.
  const base: repo.CandidateWhere = query.resendable
    ? { id: { in: await resendableIds(scoped) } }
    : scoped;
  const where: repo.CandidateWhere = query.status
    ? { AND: [base, { onboardingStatus: query.status }] }
    : base;
  const skip = (query.page - 1) * query.pageSize;
  const [sortField, direction] = (query.sort ?? "").split(":") as [string, "asc" | "desc"];
  const [{ rows, total }, grouped] = await Promise.all([
    sortField === "invitation"
      ? listByInvitation(where, direction, skip, query.pageSize)
      : repo.listCandidates(
          where,
          skip,
          query.pageSize,
          sortField === "joinDate" ? direction : undefined,
        ),
    repo.countCandidatesByStatus(base),
  ]);
  const ids = rows.map((r) => r.id);
  const cancelledIds = rows.filter((r) => r.onboardingStatus === "CANCELLED").map((r) => r.id);
  const [invitations, accounts, cancellations] = await Promise.all([
    repo.latestInvitations(ids),
    getEmployeeAccountStates(ids),
    repo.latestCancellations(cancelledIds),
  ]);
  const cancelledAt = new Map<string, Date>();
  for (const c of cancellations)
    if (!cancelledAt.has(c.employeeId)) cancelledAt.set(c.employeeId, c.occurredAt);
  const latest = new Map<string, (typeof invitations)[number]>();
  for (const inv of invitations) if (!latest.has(inv.employeeId)) latest.set(inv.employeeId, inv);
  const queuedIds = new Set(
    invitations.filter((i) => i.status === "QUEUED").map((i) => i.employeeId),
  );
  const accountOf = new Map(accounts.map((a) => [a.employeeId, a]));
  const counts = emptyCounts();
  for (const g of grouped) counts[g.onboardingStatus] = g._count._all;
  return {
    rows: rows.map((r) => {
      const inv = latest.get(r.id);
      const account = accountOf.get(r.id);
      return {
        id: r.id,
        employeeNumber: r.employeeNumber,
        fullName: r.fullName,
        email: r.personalEmail ?? r.workEmail,
        companyId: r.companyId,
        positionId: r.positionId,
        employmentStatusId: r.employmentStatusId,
        joinDate: r.joinDate.toISOString().slice(0, 10),
        onboardingStatus: r.onboardingStatus,
        completionRequired: r.completionRequired,
        batchId: r.onboardingBatchId,
        invitation: inv
          ? {
              status: inv.status,
              sentAt: inv.sentAt?.toISOString() ?? null,
              errorCode: inv.lastErrorCode,
            }
          : null,
        account: account ? { hasLoggedIn: account.hasLoggedIn } : null,
        identityCheck: identityCheckOf(r),
        resendBlocked: resendBlock(r, account, queuedIds.has(r.id)),
        cancellation: cancelledAt.has(r.id)
          ? {
              cancelledAt: (cancelledAt.get(r.id) as Date).toISOString(),
              restorableUntil: new Date(
                (cancelledAt.get(r.id) as Date).getTime() + RETENTION_MS,
              ).toISOString(),
            }
          : null,
      };
    }),
    total,
    counts,
  };
}

/** EMP-D11: ringkasan verifikasi identitas untuk HR (null = tidak berlaku untuk baris ini). */
function identityCheckOf(r: {
  onboardingStatus: string;
  completionRequired: boolean;
  employeeNumber: string | null;
  identityVerifiedAt: Date | null;
  identityCheckFailures: number;
  personal: { birthDate: Date | null } | null;
}) {
  const row = { ...r, birthDate: r.personal?.birthDate ?? null };
  if (!identityCheckApplies(row)) return null;
  return {
    verified: row.identityVerifiedAt !== null,
    locked: row.identityVerifiedAt === null && isIdentityCheckLocked(row),
    failures: row.identityCheckFailures,
  };
}

/**
 * EMP-D11: HR (PT dalam cakupan) / SA membuka kunci verifikasi identitas karyawan existing yang
 * diundang. Penghitung gagal kembali 0; status terverifikasi tidak diberikan (karyawan tetap harus
 * lolos sendiri). Diaudit.
 */
export async function resetIdentityCheck(ctx: OnboardingContext, employeeId: string) {
  assertCanRun(ctx.actor);
  const candidate = await repo.findCandidate(employeeId);
  if (
    !candidate ||
    isHiddenEmployee(ctx.actor, employeeId) ||
    !policy.canOnboardInCompany(ctx.actor, candidate.companyId)
  ) {
    throw new NotFoundError("Calon tidak ditemukan.");
  }
  // Batas percobaan tidak boleh dibuka untuk diri sendiri (HR/SA yang juga belum verifikasi akan bisa
  // menebak tanggal lahirnya tanpa batas).
  if (ctx.actor.employeeId === employeeId) {
    throw new ForbiddenError("Kunci verifikasi identitas Anda sendiri dibuka oleh HR/SA lain.");
  }
  await employeeRepo.withTransaction(async (tx) => {
    await employeeRepo.lockEmployee(tx, employeeId);
    const row = await repo.findIdentityStatus(tx, employeeId);
    const identity = row ? { ...row, birthDate: row.personal?.birthDate ?? null } : null;
    if (!identity || !identityCheckApplies(identity) || identity.identityVerifiedAt !== null) {
      throw new BusinessRuleError("Tidak ada verifikasi identitas yang perlu dibuka.");
    }
    await repo.resetIdentityFailures(tx, employeeId);
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "employee.onboarding.identity_check_reset",
        entityType: "employee.employee",
        entityId: employeeId,
        before: { failures: identity.identityCheckFailures },
        after: { failures: 0 },
      },
      tx,
    );
  });
  return { employeeId, reset: true };
}

function emptyCounts() {
  return Object.fromEntries(ONBOARDING_STATUSES.map((s) => [s, 0])) as Record<
    OnboardingStatus,
    number
  >;
}

// ── Login pertama (dipanggil saat aktor dimuat) ─────────────────────────────────────────────────

export async function markActivatedOnLogin(employeeId: string): Promise<boolean> {
  return repo.activateIfInvited(employeeId);
}
