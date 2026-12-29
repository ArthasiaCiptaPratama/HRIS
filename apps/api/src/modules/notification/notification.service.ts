import type { Actor } from "../../core/access/index.ts";
import { runInBackground } from "../../core/background.ts";
import { createLogSender, type EmailSender } from "../../core/email.ts";
import { NotFoundError } from "../../core/errors.ts";
import { createLogger, type Logger } from "../../core/logger.ts";
import {
  type PushMessage,
  type PushOutcome,
  type PushSender,
  UNCONFIGURED_PUSH,
} from "../../core/push.ts";
import * as repository from "./notification.repository.ts";
import type {
  ListNotificationsQuery,
  NotificationDto,
  RegisterDeviceBody,
} from "./notification.schema.ts";

// PLAN §5.6: in-app + email; email hanya pemberitahuan + link, TANPA data sensitif.

export interface NotificationConfig {
  sender: EmailSender;
  appUrl: string;
  logger: Logger;
  /** MOB-D6: push ke app mobile; tanpa kredensial FCM = tidak dikirim. */
  push?: PushSender;
}

let config: NotificationConfig | undefined;

/** Dipanggil sekali saat app dirakit (atau oleh test) supaya modul tahu pengirim email & URL web. */
export function configureNotification(next: NotificationConfig): void {
  config = next;
}

function currentConfig(): NotificationConfig {
  if (!config) {
    const logger = createLogger("info");
    config = { sender: createLogSender(logger), appUrl: "http://localhost:5173", logger };
  }
  return config;
}

export interface Recipient {
  accountId: string;
  email: string;
}

export interface NotifyInput {
  recipients: Recipient[];
  type: string;
  title: string;
  body?: string;
  /** Path web relatif, mis. `/akun/grant`. */
  link?: string;
  /** MOB-D6: layar tujuan di app mobile, mis. `{ type: "LEAVE_REQUEST", id }`. */
  target?: { type: string; id: string };
  /** Kunci anti-duplikat per penerima (cron). Notifikasi yang sudah ada tidak dibuat & tidak di-email ulang. */
  dedupeKey?: string;
  email: boolean;
  /** `false` = tidak pernah push ke app HP (PK-D14). Bawaan: push bila dikonfigurasi. */
  push?: boolean;
}

export interface NotifyResult {
  created: number;
  skippedDuplicates: number;
  /** Email yang dicatat di `email_outbox` dan dikirim di latar (hasil SMTP tidak ditunggu). */
  queued: number;
  failed: number;
  pushed: number;
}

/** Backoff percobaan ulang email: 30 menit, lalu +1 jam tiap percobaan; menyerah setelah 5 kali. */
export const MAX_EMAIL_ATTEMPTS = 5;
function nextAttempt(now: Date, attempts: number): Date {
  return new Date(now.getTime() + (attempts <= 1 ? 30 * 60_000 : attempts * 3_600_000));
}

/** Sejak diantrekan, baris baru dianggap "sedang dikirim latar" selama 15 menit dan dilewati cron `email-retry`. */
export const BACKGROUND_LOCK_MS = 15 * 60_000;

interface QueuedEmail {
  id: string;
  message: { to: string; subject: string; text: string };
}

/** Kirim email yang baru diantrekan. Sukses → baris dihapus; gagal → percobaan ke-1 + backoff untuk cron. */
async function deliverQueued(
  sender: EmailSender,
  logger: Logger,
  emails: QueuedEmail[],
  now: Date,
): Promise<void> {
  for (const email of emails) {
    try {
      await sender.send(email.message);
    } catch (error) {
      try {
        await repository.markEmailRetry(email.id, {
          attempts: 1,
          lastError: safeError(error),
          nextAttemptAt: nextAttempt(now, 1),
          failed: false,
        });
      } catch (markError) {
        logger.error("email outbox reschedule failed", { error: safeError(markError) });
      }
      continue;
    }
    try {
      await repository.deleteEmail(email.id);
    } catch (deleteError) {
      // Baris tertinggal → cron bisa mengirim ulang sekali; dicatat supaya terlihat.
      logger.error("email outbox cleanup failed", { error: safeError(deleteError) });
    }
  }
}

function safeError(error: unknown): string {
  // Pesan transport SMTP tidak memuat password; tetap dipotong supaya muat kolom & log.
  return (error instanceof Error ? error.message : String(error)).slice(0, 480);
}

function emailText(input: NotifyInput, appUrl: string): string {
  const link = input.link
    ? `\n\nBuka Akselerasi Arthasia: ${appUrl.replace(/\/+$/, "")}${input.link}`
    : "";
  return `${input.title}${input.body ? `\n\n${input.body}` : ""}${link}\n\n— Akselerasi Arthasia (email otomatis, jangan dibalas)`;
}

/** Tidak pernah melempar: kegagalan notifikasi tidak boleh membatalkan aksi utama pemanggil. */
export async function notify(input: NotifyInput, now: Date = new Date()): Promise<NotifyResult> {
  const { sender, appUrl, logger, push = UNCONFIGURED_PUSH } = currentConfig();
  const result: NotifyResult = {
    created: 0,
    skippedDuplicates: 0,
    queued: 0,
    failed: 0,
    pushed: 0,
  };
  const seen = new Set<string>();
  const outgoing: QueuedEmail[] = [];

  for (const recipient of input.recipients) {
    if (seen.has(recipient.accountId)) continue;
    seen.add(recipient.accountId);
    let notificationId: string;
    try {
      const row = await repository.createNotification({
        recipientAccountId: recipient.accountId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        link: input.link ?? null,
        targetType: input.target?.type ?? null,
        targetId: input.target?.id ?? null,
        dedupeKey: input.dedupeKey ?? null,
      });
      if (!row) {
        result.skippedDuplicates += 1;
        continue;
      }
      notificationId = row.id;
      result.created += 1;
    } catch (error) {
      result.failed += 1;
      logger.error("notification create failed", {
        type: input.type,
        recipientAccountId: recipient.accountId,
        error: safeError(error),
      });
      continue;
    }

    if (push.configured && input.push !== false) {
      result.pushed += await pushToAccount(push, logger, recipient.accountId, {
        title: input.title,
        body: input.body ?? null,
        data: {
          notificationId,
          type: input.type,
          ...(input.link ? { link: input.link } : {}),
          ...(input.target ? { targetType: input.target.type, targetId: input.target.id } : {}),
        },
      });
    }

    if (!input.email) continue;
    const message = {
      to: recipient.email,
      subject: `[Akselerasi Arthasia] ${input.title}`,
      text: emailText(input, appUrl),
    };
    try {
      // Dicatat dulu di dalam request; SMTP dikirim di latar. Kunci `nextAttemptAt` mencegah cron
      // `email-retry` mengirim baris yang sedang dikirim latar; bila latar terpotong, cron yang mengirim.
      const row = await repository.enqueueEmail({
        toEmail: message.to,
        subject: message.subject,
        textBody: message.text,
        attempts: 0,
        lastError: null,
        nextAttemptAt: new Date(now.getTime() + BACKGROUND_LOCK_MS),
      });
      outgoing.push({ id: row.id, message });
      result.queued += 1;
    } catch (queueError) {
      result.failed += 1;
      logger.error("email outbox enqueue failed", {
        type: input.type,
        error: safeError(queueError),
      });
    }
  }
  if (outgoing.length > 0) {
    runInBackground(
      `notify-email:${input.type}`,
      () => deliverQueued(sender, logger, outgoing, now),
      logger,
    );
  }
  return result;
}

/** Jumlah perangkat yang berhasil dikirimi. Tidak pernah melempar; token kedaluwarsa dihapus. */
async function pushToAccount(
  push: PushSender,
  logger: Logger,
  accountId: string,
  message: PushMessage,
): Promise<number> {
  try {
    const tokens = await repository.findPushTokens(accountId);
    const outcomes = await Promise.all(
      tokens.map((token) => push.send(token, message).catch((): PushOutcome => "failed")),
    );
    const stale = tokens.filter((_, i) => outcomes[i] === "unregistered");
    if (stale.length > 0) await repository.deletePushTokens(stale);
    const failed = outcomes.filter((outcome) => outcome === "failed").length;
    if (failed > 0) logger.warn("push send failed", { accountId, failed });
    const sent = outcomes.filter((outcome) => outcome === "sent").length;
    // Diagnosis push yang berhasil: hanya akun, jenis notifikasi & jumlah — tanpa token/isi pesan.
    if (sent > 0) {
      logger.info("push sent", {
        accountId,
        type: message.data.type,
        sent,
        devices: tokens.length,
      });
    }
    return sent;
  } catch (error) {
    logger.error("push dispatch failed", { accountId, error: safeError(error) });
    return 0;
  }
}

/** Cron `email-retry` (CODEMAP §7): kirim ulang email tertunda yang sudah jatuh tempo. */
export async function retryEmailOutbox(now: Date = new Date(), batchSize = 50) {
  const { sender } = currentConfig();
  const due = await repository.findDueEmails(now, batchSize);
  const summary = { processed: due.length, sent: 0, rescheduled: 0, failed: 0 };
  for (const email of due) {
    try {
      await sender.send({ to: email.toEmail, subject: email.subject, text: email.textBody });
      await repository.markEmailSent(email.id, now);
      summary.sent += 1;
    } catch (error) {
      const attempts = email.attempts + 1;
      const failed = attempts >= MAX_EMAIL_ATTEMPTS;
      await repository.markEmailRetry(email.id, {
        attempts,
        lastError: safeError(error),
        nextAttemptAt: failed ? null : nextAttempt(now, attempts),
        failed,
      });
      if (failed) summary.failed += 1;
      else summary.rescheduled += 1;
    }
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Notifikasi milik sendiri (PLAN §4.3 "sendiri"): akun hanya melihat/menandai notifikasinya.

/** Awalan `type` yang hanya untuk web/PWA; tidak dimuat maupun ditandai dibaca dari app HP (PK-D14). */
const WEB_ONLY_TYPE_PREFIXES = ["appraisal."];
const excludedFor = (nativeApp: boolean) => (nativeApp ? WEB_ONLY_TYPE_PREFIXES : []);

type NotificationRow = Awaited<ReturnType<typeof repository.listForRecipient>>["rows"][number];

function toDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    target: row.targetType && row.targetId ? { type: row.targetType, id: row.targetId } : null,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listMine(actor: Actor, query: ListNotificationsQuery, nativeApp = false) {
  const { rows, total, unread } = await repository.listForRecipient(
    actor.accountId,
    query.unreadOnly ?? false,
    (query.page - 1) * query.pageSize,
    query.pageSize,
    excludedFor(nativeApp),
  );
  return {
    data: rows.map(toDto),
    meta: { page: query.page, pageSize: query.pageSize, total, unreadCount: unread },
  };
}

export async function markMineRead(actor: Actor, id: string, now: Date = new Date()) {
  // Notifikasi milik akun lain dijawab 404 (keberadaannya tidak boleh diketahui, PROMPT §5).
  if ((await repository.markRead(actor.accountId, id, now)) === 0) {
    throw new NotFoundError("Notifikasi tidak ditemukan.");
  }
}

export async function markAllMineRead(actor: Actor, nativeApp = false, now: Date = new Date()) {
  return { updated: await repository.markAllRead(actor.accountId, now, excludedFor(nativeApp)) };
}

/** D-045 d: hapus jejak notifikasi akun yang dihapus permanen (data pribadi calon batal). */
export async function forgetRecipient(accountId: string, emails: string[]): Promise<void> {
  await repository.deleteForRecipient(accountId, emails);
}

/**
 * Audit PM T8: akun dinonaktifkan → perangkat push dilepas supaya HP pemilik lama tidak menerima notifikasi
 * lagi. Dijalankan di transaksi pemanggil (iam) supaya ikut batal bila penonaktifan gagal.
 */
export async function forgetPushDevices(
  accountId: string,
  tx?: Parameters<typeof repository.deletePushDevicesOfAccount>[1],
): Promise<number> {
  return repository.deletePushDevicesOfAccount(accountId, tx);
}

// MOB-D6: perangkat push milik akun yang login (daftar saat login app, hapus saat logout).
export async function registerMyDevice(
  actor: Actor,
  body: RegisterDeviceBody,
  now: Date = new Date(),
) {
  const row = await repository.upsertPushDevice({
    accountId: actor.accountId,
    token: body.token,
    platform: body.platform,
    appVersion: body.appVersion ?? null,
    at: now,
  });
  return { id: row.id };
}

/** Idempoten: token yang tidak ada / milik akun lain tidak dihapus dan tidak dibocorkan. */
export async function unregisterMyDevice(actor: Actor, token: string) {
  return { removed: (await repository.deletePushDevice(actor.accountId, token)) > 0 };
}
