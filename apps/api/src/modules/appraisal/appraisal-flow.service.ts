import {
  APPRAISAL_STALE,
  APPRAISAL_STATUS_LABELS,
  APPRAISAL_TRANSITIONS,
  type AppraisalEventAction,
  computeResult,
  missingCriteria,
  periodStartDate,
  TEMPLATE_CODES,
  TEMPLATE_REVISION,
} from "@hris/shared";
import type { Actor } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import type { Appraisal, Prisma } from "../../generated/prisma/client.ts";
import type { EmployeeBrief } from "../employee/index.ts";
import {
  type AppraisalAction,
  type AppraisalDecision,
  type AppraisalPeople,
  appraisalPeopleViolation,
  checkAppraisalAction,
} from "./appraisal.policy.ts";
import * as repo from "./appraisal.repository.ts";

export interface RequestContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
}

export const WARNING_CODES = [
  "APPRAISER_MISSING",
  "APPRAISER_INACTIVE",
  "APPRAISER_NO_ACCOUNT",
  "SUPERIOR_MISSING",
  "SUPERIOR_INACTIVE",
  "SUPERIOR_NO_ACCOUNT",
] as const;
export type AppraisalWarning = (typeof WARNING_CODES)[number];
/** Di dalam API dibedakan; ke klien `NO_ACCESS` tampil sebagai `NO_ACCOUNT` (kontrak tidak berubah). */
export type AssigneeIssue = AppraisalWarning | "APPRAISER_NO_ACCESS" | "SUPERIOR_NO_ACCESS";
export const publicWarnings = (issues: AssigneeIssue[]): AppraisalWarning[] =>
  issues.map((issue) => {
    if (issue === "APPRAISER_NO_ACCESS") return "APPRAISER_NO_ACCOUNT";
    if (issue === "SUPERIOR_NO_ACCESS") return "SUPERIOR_NO_ACCOUNT";
    return issue;
  });

export interface PeopleDirectory {
  employees: Map<string, EmployeeBrief>;
  /** Punya akun aktif. */
  accounts: Set<string>;
  /** Akun aktifnya "Tanpa akses karyawan Head Office" (IAM-D3). */
  restricted: Set<string>;
}

const stale = () =>
  new ConflictError("Penilaian ini baru saja berubah. Muat ulang.", [{ reason: APPRAISAL_STALE }]);

function assertCurrent(row: Appraisal, expectedUpdatedAt: string | undefined) {
  if (expectedUpdatedAt && Date.parse(expectedUpdatedAt) !== row.updatedAt.getTime()) throw stale();
}

/** `expectedUpdatedAt`: konfirmasi atas versi lama → 409 sebelum 422 status, sesudah cek akses. */
export function enforce(
  decision: AppraisalDecision,
  row: Appraisal,
  expectedUpdatedAt?: string,
): void {
  switch (decision) {
    case "not_found":
      throw new NotFoundError();
    case "forbidden":
      throw new ForbiddenError();
  }
  assertCurrent(row, expectedUpdatedAt);
  if (decision === "invalid_state") {
    throw new BusinessRuleError(
      `Tindakan ini tidak tersedia pada status ${APPRAISAL_STATUS_LABELS[row.status]}.`,
    );
  }
}

export function enforcePeople(violation: string | null) {
  if (violation) throw new BusinessRuleError(violation);
}

export function warningsFor(
  people: AppraisalPeople,
  { employees, accounts, restricted }: PeopleDirectory,
): AssigneeIssue[] {
  const warnings: AssigneeIssue[] = [];
  const headOffice = employees.get(people.employeeId)?.isHeadOffice ?? true;
  for (const [kind, id] of [
    ["APPRAISER", people.appraiserId],
    ["SUPERIOR", people.superiorId],
  ] as const) {
    if (!id) warnings.push(`${kind}_MISSING`);
    else if (!employees.get(id)?.isActive) warnings.push(`${kind}_INACTIVE`);
    else if (!accounts.has(id)) warnings.push(`${kind}_NO_ACCOUNT`);
    // Tidak bisa membuka penilaiannya (404), jadi alurnya akan macet.
    else if (headOffice && restricted.has(id)) warnings.push(`${kind}_NO_ACCESS`);
  }
  return warnings;
}

export function requireReadyPeople(warnings: AssigneeIssue[]) {
  if (warnings.some((warning) => warning.endsWith("_MISSING"))) {
    throw new BusinessRuleError("Penilai dan superior wajib diisi.");
  }
  if (warnings.length && warnings.every((warning) => warning.endsWith("_NO_ACCESS"))) {
    const role = warnings.includes("APPRAISER_NO_ACCESS") ? "penilai" : "superior";
    throw new BusinessRuleError(`Akun ${role} tidak punya akses ke karyawan ini.`);
  }
  if (warnings.length) {
    throw new BusinessRuleError("Penilai dan superior harus aktif dan memiliki akun aktif.");
  }
}

export function templateCode(value: string) {
  const code = TEMPLATE_CODES.find((code) => code === value);
  if (!code) throw new BusinessRuleError("Templat penilaian tidak tersedia.");
  return code;
}

export function scoringTemplate(row: Appraisal) {
  if (row.templateRevision !== TEMPLATE_REVISION) {
    throw new BusinessRuleError("Revisi templat penilaian tidak tersedia.");
  }
  return templateCode(row.templateCode);
}

/**
 * Bawaan: `updatedAt` harus sama dengan `row`. Transisi, ganti orang, dan PATCH draf bergantung padanya:
 * superior/skor/susunan orang yang sudah diperiksa pada `row` tidak ada di syarat lain (mis. superior lama
 * menyetujui setelah diganti). `allowParallelEdits` (simpan Penilai) melepasnya, kecuali klien mengirim
 * `expectedUpdatedAt`.
 *
 * `expectedRevision` + `baseUpdatedAt` = dasar isian Penilai. Buka ulang menaikkan `revision`, yang juga ada
 * di syarat update; tolak dan ganti penilai (A→B→A) tidak menaikkannya, jadi dicari event-nya sesudah
 * `baseUpdatedAt`, setelah baris terkunci. Autosave paralel dan ganti superior tidak mengubah keduanya.
 */
export async function lock(
  tx: repo.AppraisalTx,
  ctx: RequestContext,
  row: Appraisal,
  changes: repo.AppraisalChanges = {},
  options: {
    expectedUpdatedAt?: string | undefined;
    expectedRevision?: number | undefined;
    baseUpdatedAt?: string | undefined;
    allowParallelEdits?: boolean;
  } = {},
) {
  const {
    expectedUpdatedAt,
    expectedRevision,
    baseUpdatedAt,
    allowParallelEdits = false,
  } = options;
  assertCurrent(row, expectedUpdatedAt);
  if (expectedRevision !== undefined && expectedRevision !== row.revision) throw stale();
  const [updated] = await repo.updateIfCurrent(
    tx,
    row,
    ctx.actor.accountId,
    changes,
    !allowParallelEdits || expectedUpdatedAt !== undefined,
  );
  if (!updated) throw stale();
  if (baseUpdatedAt && (await repo.restartedSince(tx, row.id, new Date(baseUpdatedAt))))
    throw stale();
  return updated;
}

const auditActions = {
  CREATE: "create",
  SEND_TO_APPRAISER: "send",
  SUBMIT: "submit",
  APPROVE: "approve",
  REJECT: "reject",
  REOPEN: "reopen",
  REASSIGN_APPRAISER: "reassign",
  REASSIGN_SUPERIOR: "reassign",
  DELETE: "delete",
} satisfies Record<AppraisalEventAction, string>;

export function auditState(row: Appraisal) {
  return {
    employeeId: row.employeeId,
    companyId: row.companyId,
    appraiserId: row.appraiserId,
    superiorId: row.superiorId,
    status: row.status,
    revision: row.revision,
  };
}

export function audit(
  tx: repo.AppraisalTx,
  ctx: RequestContext,
  action: string,
  entityId: string | null,
  after: Record<string, unknown>,
  before?: Record<string, unknown>,
) {
  return writeAudit(
    {
      actorAccountId: ctx.actor.accountId,
      action: `appraisal.appraisal.${action}`,
      entityType: "appraisal",
      entityId,
      after,
      ...(before ? { before } : {}),
      requestId: ctx.requestId ?? null,
      ip: ctx.ip ?? null,
    },
    tx,
  );
}

export const resultOf = (row: Appraisal) =>
  row.totalScore !== null && row.percentage !== null && row.rating !== null
    ? {
        totalScore: row.totalScore,
        maxScore: row.maxScore,
        percentage: Number(row.percentage),
        rating: row.rating,
      }
    : null;

export async function recordEvent(
  tx: repo.AppraisalTx,
  ctx: RequestContext,
  row: Appraisal,
  action: AppraisalEventAction,
  fromStatus: Appraisal["status"] | null,
  options: { note?: string | undefined; details?: Prisma.InputJsonObject; sequence?: number } = {},
) {
  // PostgreSQL's now() is constant within a transaction. Preserve order for CREATE + SEND
  // and for the two events when both assignees change together.
  return repo.addEvent(tx, {
    appraisalId: row.id,
    action,
    fromStatus,
    toStatus: action === "DELETE" ? null : row.status,
    revision: row.revision,
    actorAccountId: ctx.actor.accountId,
    actorEmployeeId: ctx.actor.employeeId,
    note: options.note ?? null,
    createdAt: new Date(row.updatedAt.getTime() + (options.sequence ?? 0)),
    ...(options.details ? { details: options.details } : {}),
  });
}

const simpleActions = {
  SEND_TO_APPRAISER: "send",
  SUBMIT: "submit",
  APPROVE: "approve",
  REJECT: "reject",
  REOPEN: "reopen",
  DELETE: "delete",
} satisfies Partial<Record<AppraisalEventAction, AppraisalAction>>;

export type FlowAction = keyof typeof simpleActions;

const JAKARTA_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
const clearResult = {
  totalScore: null,
  percentage: null,
  rating: null,
  submittedAt: null,
  approvedAt: null,
};

/** Hasil transisi + id event-nya (kunci anti-ganda notifikasi, dikirim pemanggil setelah commit). */
export async function applyTransition(
  tx: repo.AppraisalTx,
  ctx: RequestContext,
  row: Appraisal,
  action: FlowAction,
  options: {
    note?: string | undefined;
    expectedUpdatedAt?: string | undefined;
    warnings?: AssigneeIssue[];
    now?: Date;
  } = {},
) {
  const note = options.note?.trim() || undefined;
  const { expectedUpdatedAt } = options;
  enforce(checkAppraisalAction(ctx.actor, row, simpleActions[action]), row, expectedUpdatedAt);
  const transition = APPRAISAL_TRANSITIONS[action].find((t) => t.fromStatus === row.status);
  if (!transition) throw new BusinessRuleError("Transisi penilaian tidak tersedia.");
  if (transition.noteRequired && !note) {
    throw new ValidationError(undefined, "Catatan atau alasan wajib diisi.");
  }

  const now = options.now ?? new Date();
  const changes: repo.AppraisalChanges = {
    status: transition.toStatus ?? row.status,
    revision: row.revision + transition.revisionIncrement,
  };
  if (action === "SEND_TO_APPRAISER") {
    enforcePeople(appraisalPeopleViolation(row));
    requireReadyPeople(options.warnings ?? []);
  }
  if (action === "REOPEN") {
    enforcePeople(appraisalPeopleViolation(row, { actorEmployeeId: ctx.actor.employeeId }));
  }
  if (action === "REJECT" || action === "REOPEN") Object.assign(changes, clearResult);
  if (action === "APPROVE") changes.approvedAt = now;
  if (action === "DELETE") {
    changes.deletedAt = now;
    changes.deletedByAccountId = ctx.actor.accountId;
  }

  // SUBMIT locks before reading scores, with the status update deferred until the result is known.
  let updated = await lock(tx, ctx, row, action === "SUBMIT" ? {} : changes, {
    expectedUpdatedAt,
  });
  if (action === "SUBMIT") {
    // Penilai belum tentu boleh tahu keadaan akun orang lain, jadi sebabnya tidak disebut.
    if (options.warnings?.some((warning) => warning.endsWith("_NO_ACCESS")))
      throw new BusinessRuleError(
        "Penilai atau superior belum bisa memproses penilaian ini. Hubungi HR.",
      );
    requireReadyPeople(options.warnings ?? []);
    if (
      periodStartDate({ year: row.periodYear, semester: row.periodSemester }) >
      JAKARTA_DATE.format(now)
    ) {
      throw new BusinessRuleError("Periode penilaian belum dimulai.");
    }
    const code = scoringTemplate(row);
    const scoreMap = Object.fromEntries(
      (await repo.scores(tx, row.id)).map(({ criterionCode, score }) => [criterionCode, score]),
    );
    const result = computeResult(code, scoreMap);
    if (!result.complete || !result.rating || result.max !== row.maxScore) {
      throw new BusinessRuleError(
        "Lengkapi nilai semua kriteria penilaian.",
        missingCriteria(code, scoreMap).map((criterionCode) => ({ criterionCode })),
      );
    }
    updated = await repo.finishLockedUpdate(tx, row.id, {
      ...changes,
      updatedAt: updated.updatedAt,
      totalScore: result.total,
      percentage: result.percent,
      rating: result.rating,
      submittedAt: now,
    });
  }
  const result =
    action === "SUBMIT" || action === "APPROVE"
      ? resultOf(updated)
      : action === "REOPEN" || action === "REJECT"
        ? resultOf(row)
        : null;
  const event = await recordEvent(tx, ctx, updated, action, row.status, {
    note,
    ...(result ? { details: { result } } : {}),
  });
  await audit(
    tx,
    ctx,
    auditActions[action],
    row.id,
    {
      ...auditState(updated),
      ...(action === "DELETE" ? { deleted: true } : {}),
      ...(action === "SUBMIT" ? { scoresChanged: true } : {}),
      ...(note ? { decisionNoteChanged: true } : {}),
    },
    auditState(row),
  );
  return { row: updated, eventId: event.id };
}

export function auditReassignment(
  tx: repo.AppraisalTx,
  ctx: RequestContext,
  before: Appraisal,
  after: Appraisal,
) {
  return audit(
    tx,
    ctx,
    auditActions.REASSIGN_APPRAISER,
    before.id,
    {
      ...auditState(after),
      appraiserChanged: before.appraiserId !== after.appraiserId,
      superiorChanged: before.superiorId !== after.superiorId,
      decisionNoteChanged: true,
    },
    auditState(before),
  );
}
