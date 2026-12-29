import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

// Satu-satunya tempat query Prisma ke skema notification (PROMPT §4).

export async function createNotification(data: {
  recipientAccountId: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  targetType: string | null;
  targetId: string | null;
  dedupeKey: string | null;
}) {
  // B3: kunci dedupe yang sudah ada dilewati di database (ON CONFLICT DO NOTHING), bukan ditangkap
  // sebagai P2002 — supaya cron pengingat tidak menulis error "duplicate key" ke log Postgres.
  // `null` = notifikasi sudah ada (duplikat).
  const [row] = await getPrisma().notification.createManyAndReturn({
    data: [data],
    skipDuplicates: true,
    select: { id: true },
  });
  return row ?? null;
}

/** `excludedPrefixes`: awalan `type` yang tidak dimuat (mis. notifikasi khusus web untuk app HP). */
const withoutTypes = (excludedPrefixes: readonly string[]) =>
  excludedPrefixes.length
    ? { NOT: excludedPrefixes.map((prefix) => ({ type: { startsWith: prefix } })) }
    : {};

export async function listForRecipient(
  recipientAccountId: string,
  unreadOnly: boolean,
  skip: number,
  take: number,
  excludedPrefixes: readonly string[] = [],
) {
  const prisma = getPrisma();
  const visible = { recipientAccountId, ...withoutTypes(excludedPrefixes) };
  const where = { ...visible, ...(unreadOnly ? { readAt: null } : {}) };
  const [rows, total, unread] = await prisma.$transaction([
    prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { ...visible, readAt: null } }),
  ]);
  return { rows, total, unread };
}

export async function markRead(recipientAccountId: string, id: string, at: Date) {
  const { count } = await getPrisma().notification.updateMany({
    where: { id, recipientAccountId },
    data: { readAt: at },
  });
  return count;
}

export async function markAllRead(
  recipientAccountId: string,
  at: Date,
  excludedPrefixes: readonly string[] = [],
) {
  const { count } = await getPrisma().notification.updateMany({
    where: { recipientAccountId, readAt: null, ...withoutTypes(excludedPrefixes) },
    data: { readAt: at },
  });
  return count;
}

export async function enqueueEmail(data: {
  toEmail: string;
  subject: string;
  textBody: string;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: Date;
}) {
  return getPrisma().emailOutbox.create({ data: { ...data, status: "PENDING" } });
}

/** Email sudah terkirim → baris antrean tidak disimpan (outbox hanya berisi yang tertunda/gagal). */
export async function deleteEmail(id: string) {
  await getPrisma().emailOutbox.deleteMany({ where: { id } });
}

export async function findDueEmails(now: Date, take: number) {
  return getPrisma().emailOutbox.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take,
  });
}

export async function markEmailSent(id: string, at: Date) {
  return getPrisma().emailOutbox.update({
    where: { id },
    data: { status: "SENT", sentAt: at, nextAttemptAt: null },
  });
}

export async function markEmailRetry(
  id: string,
  data: { attempts: number; lastError: string; nextAttemptAt: Date | null; failed: boolean },
) {
  return getPrisma().emailOutbox.update({
    where: { id },
    data: {
      attempts: data.attempts,
      lastError: data.lastError,
      nextAttemptAt: data.nextAttemptAt,
      status: data.failed ? "FAILED" : "PENDING",
    },
  });
}

/** D-045 d: data akun dihapus permanen → notifikasi & antrean email ke alamatnya ikut dihapus. */
export async function deleteForRecipient(accountId: string, emails: string[]) {
  const prisma = getPrisma();
  await prisma.$transaction([
    prisma.notification.deleteMany({ where: { recipientAccountId: accountId } }),
    prisma.emailOutbox.deleteMany({ where: { toEmail: { in: emails } } }),
    prisma.pushDevice.deleteMany({ where: { accountId } }),
  ]);
}

// MOB-D6: token perangkat push. Token unik global: login akun lain di perangkat yang sama memindahkannya.
export async function upsertPushDevice(data: {
  accountId: string;
  token: string;
  platform: "ANDROID";
  appVersion: string | null;
  at: Date;
}) {
  const fields = {
    accountId: data.accountId,
    platform: data.platform,
    appVersion: data.appVersion,
    lastSeenAt: data.at,
  };
  return getPrisma().pushDevice.upsert({
    where: { token: data.token },
    create: { token: data.token, ...fields },
    update: fields,
  });
}

export async function deletePushDevice(accountId: string, token: string) {
  const { count } = await getPrisma().pushDevice.deleteMany({ where: { accountId, token } });
  return count;
}

export async function findPushTokens(accountId: string) {
  const rows = await getPrisma().pushDevice.findMany({
    where: { accountId },
    select: { token: true },
  });
  return rows.map((row) => row.token);
}

/** Audit PM T8: akun dinonaktifkan → semua perangkat push-nya dilepas (di transaksi pemanggil bila ada). */
export async function deletePushDevicesOfAccount(accountId: string, tx?: Prisma.TransactionClient) {
  const { count } = await (tx ?? getPrisma()).pushDevice.deleteMany({ where: { accountId } });
  return count;
}

export async function deletePushTokens(tokens: string[]) {
  await getPrisma().pushDevice.deleteMany({ where: { token: { in: tokens } } });
}
