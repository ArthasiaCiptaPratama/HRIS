import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { createApp } from "../../../src/app.ts";
import { settleBackground } from "../../../src/core/background.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { EMPLOYEE_DOCUMENT_BUCKET, EMPLOYEE_PHOTO_BUCKET } from "../../../src/core/storage.ts";
import * as onboardingRepo from "../../../src/modules/employee/onboarding.repository.ts";
import * as linkRepo from "../../../src/modules/employee/onboarding-link.repository.ts";
import { clientIp, PUBLIC_LIMITS } from "../../../src/modules/employee/onboarding-link.service.ts";
import { purgeStaleLinkRegistrations } from "../../../src/modules/employee/onboarding-maintenance.service.ts";
import * as iamRepo from "../../../src/modules/iam/iam.repository.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";
import { createFakeEmailSender } from "../../helpers/email.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// ONB-D11 (W4b): link pendaftaran publik. HR membuat/menutup link dalam cakupan PT; calon mendaftar tanpa
// login (respons selalu sama, rate limit per IP & link, kuota dijaga kunci baris); pendaftar tanpa aktivasi
// > 7 hari dihapus permanen (akun, user Auth buatan undangan, file) dan kuota dikembalikan.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const run = RUN.toLowerCase();
const DOMAIN = "test.login.akselerasi.invalid";
const CRON_SECRET = `cron-${run}`;
const auth = createAuthFixture(`ol${run}`);
const fakeAuth = createFakeAuthAdmin();
const storage = createFakeStorage();
const prisma = getPrisma();
const logs: string[] = [];
const startedAt = new Date();
const app = createApp({
  logger: createLogger("debug", (line) => logs.push(line)),
  tokenVerifier: testVerifier,
  authAdmin: fakeAuth.admin,
  appUrl: "http://localhost:5173",
  storage: storage.storage,
  emailSender: createFakeEmailSender().sender,
  cronSecret: CRON_SECRET,
  loginEmailDomain: DOMAIN,
  onboardingInvitesPerHour: 1000,
});

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
type Headers = Record<string, string>;
const DAY = 24 * 60 * 60 * 1000;
const ids = { company: "", otherCompany: "", department: "", position: "", status: "" };
let sa: Login;
let hrAcp: Login;
let hrOther: Login;
let manager: Login;
let ipSeq = 0;
/** IP unik per panggilan uji: rate limit per IP tidak saling mengganggu. */
const freshIp = () => ({
  "x-vercel-forwarded-for": `10.${run.length}.${++ipSeq}.${ipSeq % 250}-${run}`,
});

const api = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const inDays = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(
    new Date(Date.now() + days * DAY),
  );

async function newLink(overrides: Record<string, unknown> = {}, as: Login = sa) {
  const res = await api("POST", "/onboarding-links", as.headers, {
    name: `Link ${RUN}`,
    companyId: ids.company,
    employmentStatusId: ids.status,
    positionId: ids.position,
    maxRegistrations: 10,
    expiresOn: inDays(30),
    ...overrides,
  });
  expect(res.status).toBe(201);
  const data = ((await res.json()) as { data: { id: string; url: string } }).data;
  return { id: data.id, token: data.url.split("/daftar/")[1] as string, url: data.url };
}

let emailSeq = 0;
const form = (overrides: Record<string, unknown> = {}) => ({
  fullName: `Pendaftar ${RUN}`,
  personalEmail: `ol-${run}-${++emailSeq}@example.test`,
  phoneNumber: "081234567890",
  joinDate: inDays(14),
  consent: true,
  ...overrides,
});
const register = (token: string, body: unknown, headers: Headers = freshIp()) =>
  api("POST", `/public/onboarding-links/${token}/register`, headers, body);
const registrants = (linkId: string) =>
  prisma.employee.findMany({ where: { onboardingLinkId: linkId }, select: { id: true } });

beforeAll(async () => {
  ids.company = await acpCompanyId();
  ids.otherCompany = await createTestCompany(`OL${RUN}`, `PT OL ${RUN}`);
  ids.department = (await prisma.department.create({ data: { name: `Dept OL ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab OL ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status OL ${RUN}` } })).id;
  sa = await auth.loginAs("SUPER_ADMIN");
  hrAcp = await auth.loginAs("HR_ADMIN");
  hrOther = await auth.loginAs("HR_ADMIN", { companies: [ids.otherCompany] });
  manager = await auth.loginAs("MANAGER");
});

afterAll(async () => {
  const links = await prisma.onboardingLink.findMany({
    where: { name: { contains: RUN } },
    select: { id: true },
  });
  const linkIds = links.map((l) => l.id);
  const employees = await prisma.employee.findMany({
    where: { onboardingLinkId: { in: linkIds } },
    select: { id: true },
  });
  const employeeIds = employees.map((e) => e.id);
  await prisma.account.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await auth.cleanup();
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...employeeIds, ...linkIds] } } });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.onboardingLink.deleteMany({ where: { id: { in: linkIds } } });
  await prisma.onboardingLinkHit.deleteMany({ where: { createdAt: { gte: startedAt } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.otherCompany } });
  await disconnectPrisma();
});

describe("ONB-D11 IP klien untuk rate limit", () => {
  const from = (headers: Record<string, string>) => clientIp((name) => headers[name]);
  test("header platform Vercel diutamakan, lalu x-real-ip", () => {
    expect(
      from({ "x-vercel-forwarded-for": "203.0.113.9", "x-forwarded-for": "6.6.6.6, 203.0.113.9" }),
    ).toBe("203.0.113.9");
    expect(from({ "x-real-ip": "198.51.100.7", "x-forwarded-for": "6.6.6.6" })).toBe(
      "198.51.100.7",
    );
  });
  test("x-forwarded-for: elemen TERAKHIR (dari proxy), elemen pertama palsu diabaikan", () => {
    expect(from({ "x-forwarded-for": "6.6.6.6, 10.0.0.1, 198.51.100.20" })).toBe("198.51.100.20");
    expect(from({})).toBe("unknown");
  });
  test("klien mengganti elemen pertama x-forwarded-for → tetap kena batas yang sama", async () => {
    const link = await newLink({ maxRegistrations: 100 });
    const proxyIp = `192.0.2.${run}`;
    // Percobaan gagal (isian jebakan) dari "IP" berbeda versi klien, proxy sama.
    for (let i = 0; i < PUBLIC_LIMITS.registerFailuresPerIpLink; i++) {
      const res = await register(link.token, form({ website: "x" }), {
        "x-forwarded-for": `1.1.1.${i}, ${proxyIp}`,
      });
      expect(res.status).toBe(202);
    }
    const blocked = await register(link.token, form(), {
      "x-forwarded-for": `9.9.9.9, ${proxyIp}`,
    });
    expect(blocked.status).toBe(429);
  });
});

describe("ONB-D11 rate limit daftar (keputusan supervisor: satu wifi banyak pendaftar)", () => {
  test("25 pendaftaran sukses dari satu IP ke 3 link berbeda → semua lolos", async () => {
    const shared = freshIp();
    const links = [await newLink(), await newLink(), await newLink()];
    for (let i = 0; i < 25; i++) {
      const link = links[i % 3] as (typeof links)[number];
      expect((await register(link.token, form(), shared)).status).toBe(202);
    }
    const counts = await Promise.all(links.map((l) => registrants(l.id)));
    expect(counts.map((c) => c.length)).toEqual([9, 8, 8]);
  });

  test("11 percobaan gagal dari satu IP ke satu link → 429; link lain dari IP sama tetap bisa", async () => {
    const shared = freshIp();
    const target = await newLink();
    const other = await newLink();
    expect((await register(target.token, form(), shared)).status).toBe(202);
    const failures = [
      () => register(target.token, form({ website: "http://spam.test" }), shared),
      () => register(target.token, form({ phoneNumber: "12" }), shared),
    ];
    for (let i = 0; i < PUBLIC_LIMITS.registerFailuresPerIpLink; i++) {
      const res = await (failures[i % 2] as () => Promise<Response>)();
      expect([202, 400]).toContain(res.status);
    }
    expect((await register(target.token, form(), shared)).status).toBe(429);
    expect(await registrants(target.id)).toHaveLength(1);
    expect((await register(other.token, form(), shared)).status).toBe(202);
    expect(await registrants(other.id)).toHaveLength(1);
  });

  test("email terpakai tidak mempercepat 429 (tidak bisa dibedakan dari email baru)", async () => {
    const shared = freshIp();
    const link = await newLink();
    const taken = form();
    for (let i = 0; i < PUBLIC_LIMITS.registerFailuresPerIpLink + 2; i++)
      expect((await register(link.token, taken, shared)).status).toBe(202);
    expect((await register(link.token, form(), shared)).status).toBe(202);
    expect(await registrants(link.id)).toHaveLength(2);
  });
});

describe("undangan yang bentrok dengan akun lain", () => {
  test("pendaftaran publik dengan alamat login internal: 202 yang sama, tanpa data", async () => {
    const link = await newLink();
    const res = await register(link.token, form({ personalEmail: `nip-${run}@${DOMAIN}` }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ data: { accepted: true } });
    expect(await registrants(link.id)).toHaveLength(0);
  });

  test("user Auth milik akun lain → undangan FAILED, undangan orang lain tetap terkirim", async () => {
    const link = await newLink({ companyId: ids.otherCompany });
    const clash = form();
    const normal = form();
    fakeAuth.addExistingUser(clash.personalEmail, sa.account.authUserId);
    for (const body of [clash, normal]) expect((await register(link.token, body)).status).toBe(202);
    await settleBackground();
    const invitation = (email: string) =>
      prisma.onboardingInvitation.findFirstOrThrow({ where: { email } });
    const failed = { status: "FAILED", lastErrorCode: "EMAIL_HAS_ACCOUNT" };
    expect(await invitation(clash.personalEmail)).toMatchObject(failed);

    // Ulangi lewat antrean: yang bentrok paling depan.
    await prisma.account.deleteMany({ where: { email: normal.personalEmail } });
    await prisma.onboardingInvitation.updateMany({
      where: { email: { in: [clash.personalEmail, normal.personalEmail] } },
      data: { status: "QUEUED", attempts: 0, sentAt: null, lastErrorCode: null },
    });
    const res = await api("POST", "/onboarding-invitations/process", hrOther.headers);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toMatchObject({ sent: 1, failed: 1 });
    expect(await invitation(clash.personalEmail)).toMatchObject(failed);
    expect((await invitation(normal.personalEmail)).status).toBe("SENT");
  });

  test("galat saat klaim → tetap QUEUED, orang berikutnya terkirim; galat setelah klaim → FAILED", async () => {
    const link = await newLink({ companyId: ids.otherCompany });
    const [first, second, broken] = [form(), form(), form()];
    const claim = spyOn(onboardingRepo, "claimInvitation").mockRejectedValue(new Error("db putus"));
    const create = spyOn(iamRepo, "createEmployeeAccount");
    const statusOf = async (email: string) =>
      (await prisma.onboardingInvitation.findFirstOrThrow({ where: { email } })).status;
    try {
      for (const body of [first, second])
        expect((await register(link.token, body)).status).toBe(202);
      await settleBackground();
      claim.mockRestore();
      const once = spyOn(onboardingRepo, "claimInvitation").mockRejectedValueOnce(
        new Error("db putus"),
      );
      const res = await api("POST", "/onboarding-invitations/process", hrOther.headers);
      once.mockRestore();
      expect(((await res.json()) as { data: unknown }).data).toMatchObject({
        sent: 1,
        failed: 0,
        remaining: 1,
      });
      expect(await statusOf(first.personalEmail)).toBe("QUEUED");
      expect(await statusOf(second.personalEmail)).toBe("SENT");

      create.mockRejectedValueOnce(new Error("db putus"));
      expect((await register(link.token, broken)).status).toBe(202);
      await settleBackground();
      expect(await statusOf(broken.personalEmail)).toBe("FAILED");
    } finally {
      claim.mockRestore();
      create.mockRestore();
    }
  });
});

describe("ONB-D11 HR kelola link", () => {
  test("SA & HR PT sendiri membuat link; URL berisi token, DB hanya hash", async () => {
    const link = await newLink({}, hrAcp);
    expect(link.url).toStartWith("http://localhost:5173/daftar/");
    expect(link.token.length).toBeGreaterThanOrEqual(43);
    const row = await prisma.onboardingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(row.tokenHash).toBe(createHash("sha256").update(link.token).digest("hex"));
    const list = await api("GET", "/onboarding-links", hrAcp.headers);
    const items = ((await list.json()) as { data: { id: string; state: string }[] }).data;
    expect(items.find((l) => l.id === link.id)?.state).toBe("ACTIVE");
    expect(JSON.stringify(items)).not.toContain(link.token);
  });

  test("HR PT lain: tidak bisa membuat untuk ACP (422), tidak melihat & tidak bisa menutup (404)", async () => {
    const res = await api("POST", "/onboarding-links", hrOther.headers, {
      name: `Link ${RUN} x`,
      companyId: ids.company,
      employmentStatusId: ids.status,
      positionId: ids.position,
      maxRegistrations: 5,
      expiresOn: inDays(10),
    });
    expect(res.status).toBe(422);
    const link = await newLink();
    const list = await api("GET", "/onboarding-links", hrOther.headers);
    const items = ((await list.json()) as { data: { id: string }[] }).data;
    expect(items.some((l) => l.id === link.id)).toBe(false);
    expect((await api("POST", `/onboarding-links/${link.id}/close`, hrOther.headers)).status).toBe(
      404,
    );
  });

  test("D-052: jabatan bawaan dari unit PT lain ditolak (422 positionId)", async () => {
    const unit = await prisma.department.create({
      data: { name: `Dept OL lain ${RUN}`, companyId: ids.otherCompany },
    });
    const foreign = await prisma.position.create({
      data: { name: `Jab OL lain ${RUN}`, departmentId: unit.id },
    });
    const res = await api("POST", "/onboarding-links", sa.headers, {
      name: `Link ${RUN} p`,
      companyId: ids.company,
      employmentStatusId: ids.status,
      positionId: foreign.id,
      maxRegistrations: 5,
      expiresOn: inDays(10),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: { path: string }[] } };
    expect(body.error.details.map((d) => d.path)).toContain("positionId");
    await prisma.position.delete({ where: { id: foreign.id } });
    await prisma.department.delete({ where: { id: unit.id } });
  });

  test("Manager 403; tanpa token 401", async () => {
    expect((await api("GET", "/onboarding-links", manager.headers)).status).toBe(403);
    expect((await api("GET", "/onboarding-links", {})).status).toBe(401);
  });

  test("kedaluwarsa > 90 hari atau kemarin ditolak; batas > 500 400", async () => {
    for (const expiresOn of [inDays(91), inDays(-1)]) {
      const res = await api("POST", "/onboarding-links", sa.headers, {
        name: `Link ${RUN} e`,
        companyId: ids.company,
        employmentStatusId: ids.status,
        positionId: ids.position,
        maxRegistrations: 5,
        expiresOn,
      });
      expect(res.status).toBe(422);
    }
    const tooMany = await api("POST", "/onboarding-links", sa.headers, {
      name: `Link ${RUN} m`,
      companyId: ids.company,
      employmentStatusId: ids.status,
      positionId: ids.position,
      maxRegistrations: 501,
      expiresOn: inDays(5),
    });
    expect(tooMany.status).toBe(400);
    const farJoin = await api("POST", "/onboarding-links", sa.headers, {
      name: `Link ${RUN} j`,
      companyId: ids.company,
      employmentStatusId: ids.status,
      positionId: ids.position,
      maxRegistrations: 5,
      expiresOn: inDays(5),
      defaultJoinDate: inDays(200),
    });
    expect(farJoin.status).toBe(422);
  });
});

describe("ONB-D11 rute publik", () => {
  test("info link: 200; token tidak dikenal 404; ditutup/kedaluwarsa/penuh 410", async () => {
    const link = await newLink({ defaultJoinDate: inDays(40) });
    const view = (token: string) => api("GET", `/public/onboarding-links/${token}`, freshIp());
    const ok = await view(link.token);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { data: unknown }).data).toEqual({
      companyName: expect.any(String),
      employmentStatusName: `Status OL ${RUN}`,
      defaultJoinDate: inDays(40),
    });
    expect((await view("x".repeat(43))).status).toBe(404);

    const full = await newLink({ maxRegistrations: 1 });
    await prisma.onboardingLink.update({ where: { id: full.id }, data: { registrationCount: 1 } });
    expect((await view(full.token)).status).toBe(410);

    const expired = await newLink();
    await prisma.onboardingLink.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await view(expired.token)).status).toBe(410);

    expect((await api("POST", `/onboarding-links/${link.id}/close`, sa.headers)).status).toBe(200);
    expect((await view(link.token)).status).toBe(410);
    expect((await register(link.token, form())).status).toBe(410);
  });

  test("daftar: calon Diundang tanpa NIP dari data link, undangan terkirim, kuota +1, audit tanpa data pribadi", async () => {
    const link = await newLink();
    const body = form();
    const res = await register(link.token, body);
    expect(res.status).toBe(202);
    const [row] = await prisma.employee.findMany({
      where: { onboardingLinkId: link.id },
      select: {
        id: true,
        employeeNumber: true,
        onboardingStatus: true,
        companyId: true,
        positionId: true,
        employmentStatusId: true,
        personalEmail: true,
      },
    });
    expect(row).toMatchObject({
      employeeNumber: null,
      onboardingStatus: "INVITED",
      companyId: ids.company,
      positionId: ids.position,
      employmentStatusId: ids.status,
      personalEmail: body.personalEmail,
    });
    // Undangan dikirim sesudah respons (tanpa beda waktu email baru vs terpakai).
    await settleBackground();
    expect(fakeAuth.invited).toContain(body.personalEmail);
    const saved = await prisma.onboardingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(saved.registrationCount).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: row?.id, action: "employee.onboarding.self_register" },
    });
    expect(audit.after).toEqual({ linkId: link.id });
  });

  test("email terpakai & isian jebakan: respons sama (202), tidak ada data, kuota tetap", async () => {
    const link = await newLink();
    const body = form();
    expect((await register(link.token, body)).status).toBe(202);
    const again = await register(link.token, {
      ...form(),
      personalEmail: body.personalEmail.toUpperCase(),
    });
    expect(again.status).toBe(202);
    const bot = await register(link.token, form({ website: "http://spam.test" }));
    expect(bot.status).toBe(202);
    expect(await again.json()).toEqual(await bot.json());
    expect(await registrants(link.id)).toHaveLength(1);
    const saved = await prisma.onboardingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(saved.registrationCount).toBe(1);
  });

  test("kuota serentak: sisa 1, dua pendaftaran paralel → satu calon, link penuh", async () => {
    const link = await newLink({ maxRegistrations: 2 });
    expect((await register(link.token, form())).status).toBe(202);
    const results = await Promise.all([register(link.token, form()), register(link.token, form())]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 410]);
    expect(await registrants(link.id)).toHaveLength(2);
    const saved = await prisma.onboardingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(saved.registrationCount).toBe(2);
  });

  test("isian tidak valid → 400 tanpa data", async () => {
    const link = await newLink();
    expect((await register(link.token, form({ consent: false }))).status).toBe(400);
    expect((await register(link.token, form({ phoneNumber: "12" }))).status).toBe(400);
    // Tanggal masuk di luar hari ini −30 s.d. +180 hari.
    expect((await register(link.token, form({ joinDate: inDays(-31) }))).status).toBe(400);
    expect((await register(link.token, form({ joinDate: inDays(181) }))).status).toBe(400);
    expect(await registrants(link.id)).toHaveLength(0);
  });

  test("log tidak memuat token, nama, email, maupun HP pendaftar", async () => {
    const link = await newLink();
    const body = form({ fullName: `Rahasia ${RUN}`, phoneNumber: "089912345678" });
    logs.length = 0;
    await api("GET", `/public/onboarding-links/${link.token}`, freshIp());
    expect((await register(link.token, body)).status).toBe(202);
    expect((await register(link.token, { ...body, consent: false })).status).toBe(400);
    const text = logs.join("\n");
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of [link.token, body.personalEmail, `Rahasia ${RUN}`, "089912345678"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain("/public/onboarding-links/[token]");
  });

  test("log skema tertinggal (503) juga menyamarkan token", async () => {
    const token = "r".repeat(43);
    const spy = spyOn(linkRepo, "findLinkByTokenHash").mockRejectedValueOnce(
      Object.assign(new Error("x"), {
        code: "P2021",
        meta: {
          modelName: "OnboardingLink",
          driverAdapterError: {
            cause: { kind: "TableDoesNotExist", table: "employee.onboarding_links" },
          },
        },
      }),
    );
    try {
      logs.length = 0;
      const res = await api("GET", `/public/onboarding-links/${token}`, freshIp());
      expect(res.status).toBe(503);
      expect(logs.join("\n")).toContain("schema outdated");
      expect(logs.join("\n")).not.toContain(token);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("ONB-D11 purge pendaftar tanpa aktivasi > 7 hari", () => {
  test("data, akun, user Auth (ban + email anonim), file dihapus; kuota kembali; yang baru/aktif tetap", async () => {
    const link = await newLink();
    const stale = form();
    const fresh = form();
    const active = form();
    const queued = form();
    const resent = form();
    for (const body of [stale, fresh, active, queued, resent]) {
      expect((await register(link.token, body)).status).toBe(202);
    }
    const byEmail = async (email: string) =>
      prisma.employee.findFirstOrThrow({ where: { personalEmail: email }, select: { id: true } });
    const staleId = (await byEmail(stale.personalEmail)).id;
    const activeId = (await byEmail(active.personalEmail)).id;
    const old = new Date(Date.now() - 8 * DAY);
    // Undangan terkirim 8 hari lalu (bukan sekadar terdaftar lama).
    const sentAt = (employeeId: string, at: Date) =>
      prisma.onboardingInvitation.updateMany({ where: { employeeId }, data: { sentAt: at } });
    await sentAt(staleId, old);
    // Masih antre (belum pernah menerima email) → tidak dihapus walau terdaftar lama.
    const queuedId = (await byEmail(queued.personalEmail)).id;
    await prisma.onboardingInvitation.updateMany({
      where: { employeeId: queuedId },
      data: { status: "QUEUED", sentAt: null },
    });
    await prisma.employee.update({ where: { id: queuedId }, data: { createdAt: old } });
    // Dikirim ulang kemarin → hitungan 7 hari mulai lagi.
    const resentId = (await byEmail(resent.personalEmail)).id;
    await sentAt(resentId, old);
    await prisma.onboardingInvitation.create({
      data: {
        employeeId: resentId,
        email: resent.personalEmail,
        queuedBy: sa.account.id,
        status: "SENT",
        attempts: 1,
        sentAt: new Date(Date.now() - DAY),
      },
    });
    await prisma.employee.update({
      where: { id: staleId },
      data: {
        createdAt: old,
        photoPath: `employees/ol-${run}/photo.jpg`,
        documents: {
          create: [
            {
              type: "KTP",
              storagePath: `employees/ol-${run}/documents/ktp.pdf`,
              mimeType: "application/pdf",
              sizeBytes: 100,
              uploadedBy: sa.account.id,
              documentType: { connect: { legacyType: "KTP" } },
            },
          ],
        },
      },
    });
    await prisma.employee.update({
      where: { id: activeId },
      data: { createdAt: old, onboardingStatus: "FILLING" },
    });
    await sentAt(activeId, old);
    const account = await prisma.account.findFirstOrThrow({
      where: { employeeId: staleId },
      select: { id: true, authUserId: true },
    });

    const res = await app.request("/api/cron/onboarding-maintenance", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(res.status).toBe(200);

    expect(await prisma.employee.findUnique({ where: { id: staleId } })).toBeNull();
    expect(await prisma.account.findUnique({ where: { id: account.id } })).toBeNull();
    expect(fakeAuth.banned.get(account.authUserId)).toBe(true);
    expect(fakeAuth.emailChanges.find((c) => c.userId === account.authUserId)?.email).toEndWith(
      `@${DOMAIN}`,
    );
    expect(storage.removed).toContain(
      `${EMPLOYEE_DOCUMENT_BUCKET}/employees/ol-${run}/documents/ktp.pdf`,
    );
    expect(storage.removed).toContain(`${EMPLOYEE_PHOTO_BUCKET}/employees/ol-${run}/photo.jpg`);
    expect(await registrants(link.id)).toHaveLength(4);
    const saved = await prisma.onboardingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(saved.registrationCount).toBe(4);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: staleId, action: "employee.onboarding.purge" },
    });
    expect(audit.after).toEqual({ reason: "link_not_activated", days: 7 });
  });

  test("undangan dikirim ulang setelah daftar dibaca → tidak ikut terhapus", async () => {
    const link = await newLink();
    for (const body of [form(), form()])
      expect((await register(link.token, body)).status).toBe(202);
    await settleBackground();
    const rows = await registrants(link.id);
    await prisma.onboardingInvitation.updateMany({
      where: { employeeId: { in: rows.map((r) => r.id) } },
      data: { sentAt: new Date(Date.now() - 8 * DAY) },
    });
    const accounts = await prisma.account.findMany({
      where: { employeeId: { in: rows.map((r) => r.id) } },
      select: { authUserId: true, employeeId: true },
    });
    let resentId = "";
    await purgeStaleLinkRegistrations({
      authAdmin: {
        ...fakeAuth.admin,
        // Saat calon pertama dihapus, HR mengirim ulang undangan calon kedua.
        async setBanned(userId, banned) {
          await fakeAuth.admin.setBanned(userId, banned);
          const other = accounts.find((a) => a.authUserId !== userId)?.employeeId as string;
          if (resentId || !accounts.some((a) => a.authUserId === userId)) return;
          resentId = other;
          expect(
            (await api("POST", `/onboarding/${other}/resend-invitation`, sa.headers)).status,
          ).toBe(200);
        },
      },
      storage: storage.storage,
      anonymousDomain: DOMAIN,
      logger: createLogger("error", () => {}),
    });
    expect(resentId).not.toBe("");
    expect((await registrants(link.id)).map((r) => r.id)).toEqual([resentId]);
    const saved = await prisma.onboardingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(saved.registrationCount).toBe(1);
  });

  test("catatan rate limit > 24 jam ikut dibersihkan", async () => {
    const keyHash = `old-${run}`.padEnd(64, "0");
    await prisma.onboardingLinkHit.create({
      data: { keyHash, createdAt: new Date(Date.now() - 2 * DAY) },
    });
    await app.request("/api/cron/onboarding-maintenance", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(await prisma.onboardingLinkHit.count({ where: { keyHash } })).toBe(0);
  });
});
