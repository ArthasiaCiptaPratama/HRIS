import type { Prisma } from "../generated/prisma/client.ts";
import { getPrisma } from "./db.ts";
import { RateLimitedError } from "./errors.ts";
import { redact } from "./logger.ts";

// PROMPT §3.14: aksi sensitif menulis audit log. Pemanggil tetap WAJIB tidak mengirim nilai sensitif
// mentah; redaksi berbasis nama field di sini hanya jaring pengaman (sama dengan logger).
export interface AuditEntry {
  /** Null bila dilakukan script/sistem. */
  actorAccountId: string | null;
  /** Format `<modul>.<entitas>.<aksi>`, mis. `iam.account.bootstrap_primary`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  requestId?: string | null;
  ip?: string | null;
}

/** Klien Prisma biasa atau klien transaksi, supaya audit ikut batal bila transaksinya batal. */
export type AuditClient = Pick<Prisma.TransactionClient, "auditLog">;

function toJson(value: Record<string, unknown> | null | undefined) {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(redact(value))) as Prisma.InputJsonObject;
}

export async function writeAudit(entry: AuditEntry, client: AuditClient = getPrisma()) {
  return client.auditLog.create({
    data: {
      actorAccountId: entry.actorAccountId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: toJson(entry.before),
      after: toJson(entry.after),
      reason: entry.reason ?? null,
      requestId: entry.requestId ?? null,
      ip: entry.ip ?? null,
    },
  });
}

/**
 * ONB-D7 (K4): batas frekuensi per akun dari audit log (tanpa penyimpanan tambahan; tahan restart &
 * banyak instance serverless). Melempar RateLimitedError bila `limit` aksi dalam `windowMs` terakhir
 * sudah tercapai. Memakai index [actorAccountId] audit_logs.
 */
export async function assertAuditRate(
  actorAccountId: string,
  actions: readonly string[],
  limit: number,
  windowMs: number,
  now = new Date(),
  /** Transaksi pemanggil bila hitungan & catatannya harus atomik (di bawah kunci). */
  client: Prisma.TransactionClient = getPrisma(),
): Promise<void> {
  const since = new Date(now.getTime() - windowMs);
  const recent = await client.auditLog.findMany({
    where: { actorAccountId, action: { in: [...actions] }, occurredAt: { gt: since } },
    orderBy: { occurredAt: "desc" },
    skip: limit - 1,
    take: 1,
    select: { occurredAt: true },
  });
  const oldestCounted = recent[0];
  if (!oldestCounted) return;
  const retryAfterMs = oldestCounted.occurredAt.getTime() + windowMs - now.getTime();
  throw new RateLimitedError(Math.max(1, Math.ceil(retryAfterMs / 1000)));
}

export interface AuditLogFilter {
  action?: string;
  entityType?: string;
  entityId?: string;
  actorAccountId?: string;
  from?: Date;
  to?: Date;
}

/** Baca audit log (terbaru dulu). Akses dibatasi pemanggil: hanya SUPER_ADMIN (PLAN §4.3). */
export async function listAuditLogs(filter: AuditLogFilter, skip: number, take: number) {
  const where: Prisma.AuditLogWhereInput = {
    ...(filter.action ? { action: { startsWith: filter.action } } : {}),
    ...(filter.entityType ? { entityType: filter.entityType } : {}),
    ...(filter.entityId ? { entityId: filter.entityId } : {}),
    ...(filter.actorAccountId ? { actorAccountId: filter.actorAccountId } : {}),
    ...(filter.from || filter.to
      ? {
          occurredAt: {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lte: filter.to } : {}),
          },
        }
      : {}),
  };
  const prisma = getPrisma();
  const [rows, total] = await prisma.$transaction([
    prisma.auditLog.findMany({ where, orderBy: { occurredAt: "desc" }, skip, take }),
    prisma.auditLog.count({ where }),
  ]);
  return { rows, total };
}
