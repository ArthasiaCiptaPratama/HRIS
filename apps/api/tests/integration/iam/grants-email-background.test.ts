import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { settleBackground } from "../../../src/core/background.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import type { EmailMessage } from "../../../src/core/email.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";

// Backlog IAM-D2 (2026-11-27): simpan grant dulu tertahan SMTP ±10–20 dtk. Email kini dicatat di
// email_outbox lalu dikirim di latar, jadi respons tidak menunggu SMTP.
const RUN = crypto.randomUUID().slice(0, 8);
const auth = createAuthFixture(`gmail-${RUN}`);
const prisma = getPrisma();

// SMTP "macet": tidak ada email yang selesai sebelum gerbang dibuka.
let openGate = () => {};
const gate = new Promise<void>((resolve) => {
  openGate = resolve;
});
const sent: EmailMessage[] = [];
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  emailSender: {
    kind: "log",
    async send(message) {
      await gate;
      sent.push(message);
    },
  },
});

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
const call = (path: string, headers: Record<string, string>, body: unknown) =>
  app.request(`/api/v1${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

let sa: Login, hrA: Login, hrB: Login;

beforeAll(async () => {
  sa = await auth.loginAs("SUPER_ADMIN");
  hrA = await auth.loginAs("HR_ADMIN");
  hrB = await auth.loginAs("HR_ADMIN");
});

afterAll(async () => {
  openGate();
  await settleBackground();
  const accounts = [hrA, hrB].map((l) => l.account);
  await prisma.emailOutbox.deleteMany({ where: { toEmail: { in: accounts.map((a) => a.email) } } });
  await prisma.notification.deleteMany({
    where: { recipientAccountId: { in: accounts.map((a) => a.id) } },
  });
  await auth.cleanup();
  await disconnectPrisma();
});

describe("grant tidak menunggu SMTP (email di latar)", () => {
  test("grant tunggal & batch membalas sebelum SMTP selesai; email terkirim setelahnya", async () => {
    const started = performance.now();
    const single = await call("/grants", sa.headers, {
      accountId: hrA.account.id,
      permission: "employee.personal.read",
    });
    expect(single.status).toBe(201);
    const batch = await call("/grants/batch", sa.headers, {
      accountIds: [hrA.account.id, hrB.account.id],
      permissions: ["employee.bank.read", "contract.manage"],
      reason: "uji email latar",
    });
    expect(batch.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(2000);

    // Respons sudah kembali padahal SMTP belum selesai satu pun; email menunggu di outbox.
    expect(sent).toHaveLength(0);
    const emails = [hrA.account.email, hrB.account.email];
    expect(
      await prisma.emailOutbox.count({
        where: { toEmail: { in: emails }, status: "PENDING", attempts: 0 },
      }),
    ).toBe(3);

    openGate();
    await settleBackground();
    expect(sent.map((m) => m.to).sort()).toEqual([hrA.account.email, ...emails].sort());
    expect(await prisma.emailOutbox.count({ where: { toEmail: { in: emails } } })).toBe(0);
  });
});
