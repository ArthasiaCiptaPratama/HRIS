import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../src/app.ts";
import { settleBackground } from "../../src/core/background.ts";
import { disconnectPrisma, getPrisma } from "../../src/core/db.ts";
import { createLogger } from "../../src/core/logger.ts";
import type { PushMessage, PushOutcome, PushSender } from "../../src/core/push.ts";
import {
  configureNotification,
  MAX_EMAIL_ATTEMPTS,
  notify,
  retryEmailOutbox,
} from "../../src/modules/notification/index.ts";
import { createNotification } from "../../src/modules/notification/notification.repository.ts";
import { BACKGROUND_LOCK_MS } from "../../src/modules/notification/notification.service.ts";
import { createAuthFixture, testVerifier } from "../helpers/auth.ts";
import { createFakeAuthAdmin } from "../helpers/auth-admin.ts";
import { createFakeEmailSender } from "../helpers/email.ts";

const RUN = crypto.randomUUID().slice(0, 8);
const auth = createAuthFixture(RUN);
const prisma = getPrisma();
const email = createFakeEmailSender();
const logger = createLogger("error", () => {});
const CRON_SECRET = `cron-${RUN}-secret-value`;
const app = createApp({
  logger,
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  emailSender: email.sender,
  cronSecret: CRON_SECRET,
});
const outboxTo = (s: string) => `outbox-${RUN}-${s}@example.test`;
const pushToken = (s: string) => `fcm-${RUN}-token-${s}`;

/** MOB-D6: pengirim push palsu; token berakhiran `-gone` dianggap sudah tidak terdaftar di FCM. */
function createFakePush() {
  const sent: { token: string; message: PushMessage }[] = [];
  const sender: PushSender = {
    configured: true,
    send: async (token, message): Promise<PushOutcome> => {
      if (token.endsWith("-gone")) return "unregistered";
      sent.push({ token, message });
      return "sent";
    },
  };
  return { sender, sent };
}

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(path.startsWith("/api/") ? path : `/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

let a: Awaited<ReturnType<typeof auth.loginAs>>;
let b: Awaited<ReturnType<typeof auth.loginAs>>;

beforeAll(async () => {
  a = await auth.loginAs("EMPLOYEE");
  b = await auth.loginAs("EMPLOYEE");
});
beforeEach(() => {
  email.setFail(false);
  email.sent.length = 0;
  configureNotification({ sender: email.sender, appUrl: "http://localhost:5173", logger });
});
afterAll(async () => {
  await prisma.emailOutbox.deleteMany({ where: { toEmail: { startsWith: `outbox-${RUN}-` } } });
  await prisma.pushDevice.deleteMany({ where: { token: { startsWith: pushToken("") } } });
  await auth.cleanup();
  await disconnectPrisma();
});

describe("notify()", () => {
  test("in-app per penerima (tanpa ganda) + email berisi link, tanpa data selain yang diberikan", async () => {
    const result = await notify({
      recipients: [
        { accountId: a.account.id, email: a.account.email },
        { accountId: a.account.id, email: a.account.email },
        { accountId: b.account.id, email: b.account.email },
      ],
      type: "test.hello",
      title: "Halo",
      body: "Isi uji",
      link: "/profil",
      email: true,
    });
    expect(result).toMatchObject({ created: 2, queued: 2, failed: 0 });
    await settleBackground();
    expect(email.sent).toHaveLength(2);
    // Terkirim → baris antrean dihapus (outbox hanya berisi yang tertunda/gagal).
    expect(
      await prisma.emailOutbox.count({
        where: {
          toEmail: { in: [a.account.email, b.account.email] },
          subject: "[Akselerasi Arthasia] Halo",
        },
      }),
    ).toBe(0);
    expect(email.sent[0]?.subject).toBe("[Akselerasi Arthasia] Halo");
    expect(email.sent[0]?.text).toContain("http://localhost:5173/profil");
  });

  test("dedupeKey: notifikasi yang sama tidak dibuat & tidak di-email dua kali", async () => {
    const input = {
      recipients: [{ accountId: a.account.id, email: a.account.email }],
      type: "test.dedupe",
      title: "Sekali saja",
      dedupeKey: `dedupe-${RUN}`,
      email: true,
    };
    expect((await notify(input)).created).toBe(1);
    expect(await notify(input)).toMatchObject({ created: 0, skippedDuplicates: 1, queued: 0 });
    await settleBackground();
    expect(email.sent).toHaveLength(1);
  });

  test("B3: insert dedupeKey yang sudah ada dilewati di DB (tanpa P2002/throw), tetap 1 baris", async () => {
    const row = {
      recipientAccountId: b.account.id,
      type: "attendance.reminder_in",
      title: "Belum Clock In",
      body: null,
      link: "/absen",
      targetType: null,
      targetId: null,
      dedupeKey: `tm-remind-in:${RUN}:2026-12-15`,
    };
    const first = await createNotification(row);
    expect(first?.id).toBeString();
    // Kode lama: `create` → Postgres menolak (duplicate key, tercatat di log) → P2002 dilempar.
    expect(await createNotification(row)).toBeNull();
    expect(
      await prisma.notification.count({
        where: { recipientAccountId: b.account.id, dedupeKey: row.dedupeKey },
      }),
    ).toBe(1);
  });

  test("SMTP gagal → notifikasi tetap dibuat, email tetap di outbox dengan backoff (tidak melempar)", async () => {
    email.setFail(true);
    const now = new Date();
    const result = await notify(
      {
        recipients: [{ accountId: b.account.id, email: outboxTo("gagal") }],
        type: "test.fail",
        title: "Gagal kirim",
        email: true,
      },
      now,
    );
    expect(result).toMatchObject({ created: 1, queued: 1 });
    await settleBackground();
    const row = await prisma.emailOutbox.findFirstOrThrow({
      where: { toEmail: outboxTo("gagal") },
    });
    expect(row).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(row.lastError).toContain("fake SMTP failure");
    expect(row.nextAttemptAt?.getTime()).toBe(now.getTime() + 30 * 60_000);
  });

  test("respons tidak menunggu SMTP: email dikirim di latar, baris baru dikunci dari cron", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = createFakeEmailSender();
    configureNotification({
      sender: {
        kind: "log",
        async send(message) {
          await gate;
          await slow.sender.send(message);
        },
      },
      appUrl: "http://localhost:5173",
      logger,
    });
    const now = new Date();
    const started = performance.now();
    const result = await notify(
      {
        recipients: [{ accountId: a.account.id, email: outboxTo("lambat") }],
        type: "test.slow",
        title: "Lambat",
        email: true,
      },
      now,
    );
    expect(performance.now() - started).toBeLessThan(500);
    expect(result).toMatchObject({ created: 1, queued: 1 });
    expect(slow.sent).toHaveLength(0);
    const pending = await prisma.emailOutbox.findFirstOrThrow({
      where: { toEmail: outboxTo("lambat") },
    });
    expect(pending).toMatchObject({ status: "PENDING", attempts: 0, lastError: null });
    expect(pending.nextAttemptAt?.getTime()).toBe(now.getTime() + BACKGROUND_LOCK_MS);
    // Selama dikirim latar, cron yang jalan sekarang tidak mengambil baris ini (tidak dobel).
    await retryEmailOutbox(new Date(now.getTime() + BACKGROUND_LOCK_MS - 1000));
    expect(email.sent.map((m) => m.to)).not.toContain(outboxTo("lambat"));

    release();
    await settleBackground();
    expect(slow.sent.map((m) => m.to)).toEqual([outboxTo("lambat")]);
    expect(await prisma.emailOutbox.count({ where: { toEmail: outboxTo("lambat") } })).toBe(0);
  });

  test("latar terpotong (baris tetap PENDING) → cron mengirimnya setelah kunci lewat", async () => {
    const now = new Date(Date.now() - BACKGROUND_LOCK_MS - 60_000);
    const row = await prisma.emailOutbox.create({
      data: {
        toEmail: outboxTo("terpotong"),
        subject: "s",
        textBody: "t",
        attempts: 0,
        nextAttemptAt: new Date(now.getTime() + BACKGROUND_LOCK_MS),
      },
    });
    await retryEmailOutbox();
    expect(email.sent.map((m) => m.to)).toContain(outboxTo("terpotong"));
    expect((await prisma.emailOutbox.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      "SENT",
    );
  });
});

describe("retryEmailOutbox() (cron email-retry)", () => {
  test("jatuh tempo & berhasil → SENT; gagal terus → FAILED setelah batas percobaan", async () => {
    const past = new Date(Date.now() - 60_000);
    const ok = await prisma.emailOutbox.create({
      data: {
        toEmail: outboxTo("ok"),
        subject: "s",
        textBody: "t",
        attempts: 1,
        nextAttemptAt: past,
      },
    });
    const last = await prisma.emailOutbox.create({
      data: {
        toEmail: outboxTo("last"),
        subject: "s",
        textBody: "t",
        attempts: MAX_EMAIL_ATTEMPTS - 1,
        nextAttemptAt: past,
      },
    });
    const later = await prisma.emailOutbox.create({
      data: {
        toEmail: outboxTo("later"),
        subject: "s",
        textBody: "t",
        attempts: 1,
        nextAttemptAt: new Date(Date.now() + 3_600_000),
      },
    });

    await retryEmailOutbox();
    expect((await prisma.emailOutbox.findUniqueOrThrow({ where: { id: ok.id } })).status).toBe(
      "SENT",
    );
    expect((await prisma.emailOutbox.findUniqueOrThrow({ where: { id: later.id } })).status).toBe(
      "PENDING",
    );

    await prisma.emailOutbox.update({ where: { id: ok.id }, data: { status: "SENT" } });
    await prisma.emailOutbox.update({
      where: { id: last.id },
      data: { status: "PENDING", attempts: MAX_EMAIL_ATTEMPTS - 1, nextAttemptAt: past },
    });
    email.setFail(true);
    await retryEmailOutbox();
    const failed = await prisma.emailOutbox.findUniqueOrThrow({ where: { id: last.id } });
    expect(failed).toMatchObject({
      status: "FAILED",
      attempts: MAX_EMAIL_ATTEMPTS,
      nextAttemptAt: null,
    });
  });
});

describe("GET/POST /notifications (milik sendiri)", () => {
  test("hanya notifikasi sendiri + unreadCount; tandai baca; milik orang lain 404; read-all", async () => {
    await notify({
      recipients: [{ accountId: a.account.id, email: a.account.email }],
      type: "test.inbox",
      title: "Inbox A",
      email: false,
    });
    const other = await prisma.notification.findFirstOrThrow({
      where: { recipientAccountId: b.account.id },
    });

    const res = await call("GET", "/notifications?unreadOnly=true", a.headers);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { id: string; title: string }[];
      meta: { unreadCount: number };
    };
    expect(body.data.every((n) => n.id !== other.id)).toBe(true);
    const unreadBefore = body.meta.unreadCount;
    expect(unreadBefore).toBeGreaterThan(0);

    const first = body.data[0] as { id: string };
    expect((await call("POST", `/notifications/${first.id}/read`, a.headers)).status).toBe(200);
    const res404 = await call("POST", `/notifications/${other.id}/read`, a.headers);
    expect(res404.status).toBe(404);
    expect(((await res404.json()) as ErrorBody).error.code).toBe("NOT_FOUND");

    expect((await call("POST", "/notifications/read-all", a.headers)).status).toBe(200);
    const after = (await (await call("GET", "/notifications", a.headers)).json()) as {
      meta: { unreadCount: number };
    };
    expect(after.meta.unreadCount).toBe(0);
    expect((await call("GET", "/notifications", {})).status).toBe(401);
  });
});

describe("pemicu dari IAM (PLAN §5.6)", () => {
  test("grant diberikan & dicabut → notifikasi + email ke penerima grant", async () => {
    const sa = await auth.loginAs("SUPER_ADMIN");
    const hr = await auth.loginAs("HR_ADMIN");
    const grant = (await (
      await call("POST", "/grants", sa.headers, {
        accountId: hr.account.id,
        permission: "employee.bank.read",
      })
    ).json()) as { data: { id: string } };
    await call("POST", `/grants/${grant.data.id}/revoke`, sa.headers, {});
    const types = (
      await prisma.notification.findMany({
        where: { recipientAccountId: hr.account.id },
        orderBy: { createdAt: "asc" },
      })
    ).map((n) => n.type);
    expect(types).toEqual(["iam.grant_created", "iam.grant_revoked"]);
    expect(email.sent.filter((m) => m.to === hr.account.email)).toHaveLength(2);
    expect(email.sent.map((m) => m.text).join(" ")).not.toMatch(/\d{16}/);
  });
});

describe("cron /api/cron/* (CRON_SECRET)", () => {
  test("tanpa/salah secret 401; secret benar 200; grant-expiry tidak mengirim ganda", async () => {
    expect((await call("GET", "/api/cron/grant-expiry", {})).status).toBe(401);
    expect(
      (await call("GET", "/api/cron/grant-expiry", { Authorization: "Bearer salah" })).status,
    ).toBe(401);

    const hr = await auth.loginAs("HR_ADMIN", {
      grants: [
        { permission: "EMPLOYEE_PERSONAL_READ", expiresAt: new Date(Date.now() + 86_400_000) },
      ],
    });
    const headers = { Authorization: `Bearer ${CRON_SECRET}` };
    const first = await call("GET", "/api/cron/grant-expiry", headers);
    expect(first.status).toBe(200);
    expect(
      await prisma.notification.count({
        where: { recipientAccountId: hr.account.id, type: "iam.grant_expiring" },
      }),
    ).toBe(1);
    await call("GET", "/api/cron/grant-expiry", headers);
    expect(
      await prisma.notification.count({
        where: { recipientAccountId: hr.account.id, type: "iam.grant_expiring" },
      }),
    ).toBe(1);
    expect((await call("GET", "/api/cron/email-retry", headers)).status).toBe(200);
  });

  test("CRON_SECRET kosong → endpoint cron selalu ditolak", async () => {
    const closed = createApp({
      logger,
      tokenVerifier: testVerifier,
      emailSender: email.sender,
      cronSecret: undefined,
    });
    expect(
      (
        await closed.request("/api/cron/email-retry", {
          headers: { Authorization: "Bearer apa-saja" },
        })
      ).status,
    ).toBe(401);
  });
});

describe("perangkat push app mobile (MOB-D6)", () => {
  test("POST/DELETE /me/devices: 401 tanpa login, 400 body salah", async () => {
    const body = { token: pushToken("x"), platform: "ANDROID" };
    expect((await call("POST", "/me/devices", {}, body)).status).toBe(401);
    expect((await call("DELETE", `/me/devices/${pushToken("x")}`, {})).status).toBe(401);
    expect((await call("POST", "/me/devices", a.headers, { token: "pendek" })).status).toBe(400);
    expect(
      (await call("POST", "/me/devices", a.headers, { ...body, platform: "IOS" })).status,
    ).toBe(400);
  });

  test("token pindah ke akun terakhir yang login; hapus hanya milik sendiri (idempoten)", async () => {
    const token = pushToken("shared");
    const body = { token, platform: "ANDROID", appVersion: "1.0.0+1" };
    expect((await call("POST", "/me/devices", a.headers, body)).status).toBe(200);
    expect((await call("POST", "/me/devices", a.headers, body)).status).toBe(200);
    expect((await call("POST", "/me/devices", b.headers, body)).status).toBe(200);
    const rows = await prisma.pushDevice.findMany({ where: { token } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.accountId).toBe(b.account.id);

    const byA = await call("DELETE", `/me/devices/${token}`, a.headers);
    expect(((await byA.json()) as { data: { removed: boolean } }).data.removed).toBe(false);
    const byB = await call("DELETE", `/me/devices/${token}`, b.headers);
    expect(((await byB.json()) as { data: { removed: boolean } }).data.removed).toBe(true);
    expect(await prisma.pushDevice.count({ where: { token } })).toBe(0);
  });

  test("notify() mengirim push + target terstruktur; token kedaluwarsa dihapus", async () => {
    const push = createFakePush();
    const lines: string[] = [];
    configureNotification({
      sender: email.sender,
      appUrl: "http://localhost:5173",
      logger: createLogger("info", (line) => lines.push(line)),
      push: push.sender,
    });
    for (const suffix of ["live", "gone"]) {
      await call("POST", "/me/devices", a.headers, {
        token: pushToken(`target-${suffix}`),
        platform: "ANDROID",
      });
    }
    const result = await notify({
      recipients: [{ accountId: a.account.id, email: a.account.email }],
      type: "test.push",
      title: "Pengajuan cuti disetujui",
      link: "/absen/cuti",
      target: { type: "LEAVE_REQUEST", id: `leave-${RUN}` },
      email: false,
    });
    expect(result).toMatchObject({ created: 1, pushed: 1, failed: 0 });
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]?.token).toBe(pushToken("target-live"));
    expect(push.sent[0]?.message.data).toMatchObject({
      type: "test.push",
      link: "/absen/cuti",
      targetType: "LEAVE_REQUEST",
      targetId: `leave-${RUN}`,
    });
    expect(await prisma.pushDevice.count({ where: { token: pushToken("target-gone") } })).toBe(0);
    // Push sukses tercatat (diagnosis) tanpa token maupun isi pesan.
    const sentLog = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "push sent");
    expect(sentLog).toMatchObject({
      level: "info",
      accountId: a.account.id,
      type: "test.push",
      sent: 1,
      devices: 2,
    });
    expect(lines.join("\n")).not.toContain(pushToken(""));
    expect(lines.join("\n")).not.toContain("Pengajuan cuti disetujui");

    const list = (await (await call("GET", "/notifications", a.headers)).json()) as {
      data: { id: string; type: string; target: { type: string; id: string } | null }[];
    };
    const row = list.data.find((n) => n.type === "test.push");
    expect(row?.target).toEqual({ type: "LEAVE_REQUEST", id: `leave-${RUN}` });
    expect(push.sent[0]?.message.data.notificationId).toBe(row?.id ?? "");
  });

  test("tipe khusus web tidak sampai ke app HP (X-App-Version): daftar, hitungan, read-all", async () => {
    const own = await auth.loginAs("EMPLOYEE");
    const native = { ...own.headers, "X-App-Version": "99.0.0" };
    const recipients = [{ accountId: own.account.id, email: own.account.email }];
    for (const type of ["appraisal.to_appraise", "appraisal.approved", "leave.uji"]) {
      await notify({ recipients, type, title: type, email: false, push: false });
    }
    const list = async (headers: Headers, query = "") =>
      (await (await call("GET", `/notifications${query}`, headers)).json()) as {
        data: { type: string }[];
        meta: { total: number; unreadCount: number };
      };
    for (const query of ["", "?unreadOnly=true"]) {
      const app = await list(native, query);
      expect(app.data.map(({ type }) => type)).toEqual(["leave.uji"]);
      expect(app.meta).toMatchObject({ total: 1, unreadCount: 1 });
    }
    expect((await list(own.headers)).meta).toMatchObject({ total: 3, unreadCount: 3 });

    const readAll = async (headers: Headers) =>
      (await call("POST", "/notifications/read-all", headers)).json();
    expect(await readAll(native)).toMatchObject({ data: { updated: 1 } });
    expect((await list(own.headers)).meta.unreadCount).toBe(2);
    expect(await readAll(own.headers)).toMatchObject({ data: { updated: 2 } });
  });

  test("push: false (PK-D14): in-app dibuat, push tidak dikirim; bawaannya tetap push", async () => {
    const push = createFakePush();
    configureNotification({
      sender: email.sender,
      appUrl: "http://localhost:5173",
      logger,
      push: push.sender,
    });
    await prisma.pushDevice.create({
      data: { accountId: b.account.id, token: pushToken("off"), platform: "ANDROID" },
    });
    const input = {
      recipients: [{ accountId: b.account.id, email: b.account.email }],
      type: "test.push_off",
      title: "Tanpa push",
      email: false,
    };
    expect(await notify({ ...input, push: false })).toMatchObject({ created: 1, pushed: 0 });
    expect(push.sent).toHaveLength(0);
    expect(await notify(input)).toMatchObject({ created: 1, pushed: 1 });
    expect(push.sent).toHaveLength(1);
  });

  test("tanpa kredensial FCM: notifikasi tetap dibuat, push tidak dikirim", async () => {
    const result = await notify({
      recipients: [{ accountId: a.account.id, email: a.account.email }],
      type: "test.nopush",
      title: "Tanpa push",
      email: false,
    });
    expect(result).toMatchObject({ created: 1, pushed: 0 });
  });
});
