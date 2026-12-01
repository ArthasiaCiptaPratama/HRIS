import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

// Satu-satunya tempat query Prisma ke skema approval (PROMPT §4).
export type ApprovalTx = Prisma.TransactionClient;
export type ApprovalSubjectType = Prisma.ApprovalRequestCreateInput["subjectType"];

export async function countPendingByRequester(tx: ApprovalTx, employeeIds: string[]) {
  if (employeeIds.length === 0) return [];
  const rows = await tx.approvalRequest.groupBy({
    by: ["requesterEmployeeId", "subjectType"],
    where: { status: "PENDING", requesterEmployeeId: { in: employeeIds } },
    _count: { _all: true },
    orderBy: [{ requesterEmployeeId: "asc" }, { subjectType: "asc" }],
  });
  return rows.map((row) => ({
    employeeId: row.requesterEmployeeId,
    subjectType: row.subjectType,
    count: row._count._all,
  }));
}

// Audit PM T4: langkah MANAGER yang masih menunggu (permintaan PENDING) — dipindah saat atasan berubah.
// TM-D54: rantai berjenjang tidak pernah dialihkan/dilepas (approver snapshot per langkah).
const pendingManagerStep = {
  status: "PENDING",
  mode: { not: "TIERED" },
  steps: { some: { kind: "MANAGER", decision: "PENDING" } },
} satisfies Prisma.ApprovalRequestWhereInput;

/** Snapshot atasan permintaan PENDING milik pengaju diganti `managerEmployeeId` (yang berbeda saja). */
export async function reassignPendingManager(
  tx: ApprovalTx,
  requesterEmployeeId: string,
  managerEmployeeId: string | null,
) {
  const { count } = await tx.approvalRequest.updateMany({
    where: {
      ...pendingManagerStep,
      requesterEmployeeId,
      ...(managerEmployeeId === null
        ? { managerEmployeeId: { not: null } }
        : { OR: [{ managerEmployeeId: null }, { managerEmployeeId: { not: managerEmployeeId } }] }),
    },
    data: { managerEmployeeId },
  });
  return count;
}

/** Atasan snapshot berhenti (nonaktif) → permintaan PENDING-nya menjadi "tanpa atasan" (SA/HR, ORG-D9). */
export async function clearPendingManager(tx: ApprovalTx, managerEmployeeId: string) {
  const { count } = await tx.approvalRequest.updateMany({
    where: { ...pendingManagerStep, managerEmployeeId },
    data: { managerEmployeeId: null },
  });
  return count;
}

const withSteps = {
  steps: { orderBy: [{ kind: "asc" }, { level: "asc" }] },
} satisfies Prisma.ApprovalRequestInclude;
export type ApprovalRow = Prisma.ApprovalRequestGetPayload<{ include: typeof withSteps }>;

// Timeout eksplisit: handler keputusan (mis. ROSTER_EDIT) membangkitkan ulang roster seluruh crew di
// transaksi ini; bawaan Prisma 5 dtk tidak cukup untuk crew besar (sama dengan roster.repository).
export async function withTransaction<T>(run: (tx: ApprovalTx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(run, { timeout: 30_000 });
}

/** Langkah baru: level 0 & tanpa approver = jalur lama; level 1–3 + approver = tingkat TIERED. */
export interface StepSeed {
  kind: "MANAGER" | "HR";
  level?: number;
  approverEmployeeId?: string | null;
}

export async function createRequest(
  tx: ApprovalTx,
  data: Omit<Prisma.ApprovalRequestUncheckedCreateInput, "steps">,
  steps: StepSeed[],
) {
  return tx.approvalRequest.create({
    data: {
      ...data,
      steps: {
        create: steps.map((step) => ({
          kind: step.kind,
          level: step.level ?? 0,
          approverEmployeeId: step.approverEmployeeId ?? null,
        })),
      },
    },
    include: withSteps,
  });
}

export async function findRequest(tx: ApprovalTx | undefined, id: string) {
  return (tx ?? getPrisma()).approvalRequest.findUnique({ where: { id }, include: withSteps });
}

export async function findBySubject(
  tx: ApprovalTx | undefined,
  subjectType: ApprovalSubjectType,
  subjectId: string,
) {
  return (tx ?? getPrisma()).approvalRequest.findUnique({
    where: { subjectType_subjectId: { subjectType, subjectId } },
    include: withSteps,
  });
}

export async function findBySubjects(subjectType: ApprovalSubjectType, subjectIds: string[]) {
  if (subjectIds.length === 0) return [];
  return getPrisma().approvalRequest.findMany({
    where: { subjectType, subjectId: { in: subjectIds } },
    include: withSteps,
  });
}

export async function listRequests(where: Prisma.ApprovalRequestWhereInput, take: number) {
  return getPrisma().approvalRequest.findMany({
    where,
    include: withSteps,
    orderBy: { createdAt: "asc" },
    take,
  });
}

export async function decideStep(
  tx: ApprovalTx,
  stepId: string,
  data: {
    decision: "APPROVED" | "REJECTED";
    decidedByAccountId: string | null;
    decidedAt: Date;
    note: string | null;
    isOverride: boolean;
  },
) {
  // Kondisi decision=PENDING mencegah dua keputusan bersamaan menimpa satu sama lain.
  return tx.approvalStep.updateMany({ where: { id: stepId, decision: "PENDING" }, data });
}

/** Langkah yang masih menunggu ikut ditutup saat pengajuannya dibatalkan pemilik. */
export async function cancelPendingSteps(tx: ApprovalTx, requestId: string, decidedAt: Date) {
  return tx.approvalStep.updateMany({
    where: { requestId, decision: "PENDING" },
    data: { decision: "CANCELLED", decidedAt },
  });
}

export async function setStatus(
  tx: ApprovalTx,
  id: string,
  status: "APPROVED" | "REJECTED" | "CANCELLED",
  decidedAt: Date,
) {
  return tx.approvalRequest.updateMany({
    where: { id, status: "PENDING" },
    data: { status, decidedAt },
  });
}

export async function setSubmitter(tx: ApprovalTx, id: string, submittedByAccountId: string) {
  return tx.approvalRequest.update({ where: { id }, data: { submittedByAccountId } });
}

export async function pendingRequestsForSubjects(
  subjectType: ApprovalSubjectType,
  subjectIds: string[],
) {
  if (subjectIds.length === 0) return [];
  return getPrisma().approvalRequest.findMany({
    where: { subjectType, subjectId: { in: subjectIds }, status: "PENDING" },
    select: { id: true, subjectId: true },
    orderBy: { id: "asc" },
  });
}

// TM-D48: approver rantai (langkah MANAGER mode TIERED), keputusan & status apa pun — untuk visibilitas.
const chainStepOf = (employeeId: string) =>
  ({
    mode: "TIERED",
    steps: { some: { kind: "MANAGER", approverEmployeeId: employeeId } },
  }) satisfies Prisma.ApprovalRequestWhereInput;

export async function countChainRequests(
  subjectType: ApprovalSubjectType,
  subjectId: string,
  employeeId: string,
) {
  return getPrisma().approvalRequest.count({
    where: { subjectType, subjectId, ...chainStepOf(employeeId) },
  });
}

export async function chainRequestSubjects(
  subjectType: ApprovalSubjectType,
  subjectIds: string[],
  employeeId: string,
) {
  if (subjectIds.length === 0) return [];
  const rows = await getPrisma().approvalRequest.findMany({
    where: { subjectType, subjectId: { in: subjectIds }, ...chainStepOf(employeeId) },
    select: { subjectId: true },
  });
  return rows.map((row) => row.subjectId);
}

/** TM-D48: semua subjek (satu jenis) yang approver rantainya mencakup karyawan ini. */
export async function chainSubjectsOf(subjectType: ApprovalSubjectType, employeeId: string) {
  const rows = await getPrisma().approvalRequest.findMany({
    where: { subjectType, ...chainStepOf(employeeId) },
    select: { subjectId: true },
  });
  return rows.map((row) => row.subjectId);
}

/** TM-D43: akun yang memutus langkah REJECTED (null = belum ditolak / ditolak tanpa akun). */
export async function rejecterOf(subjectType: ApprovalSubjectType, subjectId: string) {
  const row = await getPrisma().approvalRequest.findUnique({
    where: { subjectType_subjectId: { subjectType, subjectId } },
    select: {
      status: true,
      steps: {
        where: { decision: "REJECTED" },
        select: { decidedByAccountId: true, decidedAt: true },
        orderBy: { decidedAt: "asc" },
        take: 1,
      },
    },
  });
  if (row?.status !== "REJECTED") return null;
  const step = row.steps[0];
  return step?.decidedByAccountId && step.decidedAt
    ? { accountId: step.decidedByAccountId, decidedAt: step.decidedAt }
    : null;
}
