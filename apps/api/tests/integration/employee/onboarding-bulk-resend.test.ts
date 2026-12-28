import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";

// ONB-D9: urutan kolom Tanggal masuk & Undangan + kirim ulang undangan massal.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const run = RUN.toLowerCase();
const auth = createAuthFixture(`obr${run}`);
const fake = createFakeAuthAdmin();
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: fake.admin,
  appUrl: "http://localhost:5173",
  onboardingInvitesPerHour: 1000,
});
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let hr: Login;
let hrOther: Login;
let mgr: Login;
let company = "";
let otherCompany = "";
let department = "";
let position = "";
let status = "";
const people: Record<string, string> = {};
const email = (key: string) => `obr-${run}-${key.toLowerCase()}@example.test`;

async function person(
  key: string,
  input: {
    joinDate: string;
    onboardingStatus?: "NOT_INVITED" | "INVITED" | "FILLING" | "CANCELLED";
    noEmail?: boolean;
    companyId?: string;
    invitation?: { status: "SENT" | "FAILED" | "QUEUED"; sentAt?: string };
    account?: { email?: string; lastLoginAt?: string };
  },
) {
  const row = await prisma.employee.create({
    data: {
      companyId: input.companyId ?? company,
      employeeNumber: `OBR-${RUN}-${key}`,
      fullName: `Urut ${RUN} ${key}`,
      joinDate: new Date(`${input.joinDate}T00:00:00.000Z`),
      employmentStatusId: status,
      positionId: position,
      personalEmail: input.noEmail ? null : email(key),
      onboardingStatus: input.onboardingStatus ?? "INVITED",
    },
  });
  people[key] = row.id;
  if (input.invitation) {
    await prisma.onboardingInvitation.create({
      data: {
        employeeId: row.id,
        email: email(key),
        queuedBy: hr.account.id,
        status: input.invitation.status,
        sentAt: input.invitation.sentAt ? new Date(input.invitation.sentAt) : null,
      },
    });
  }
  if (input.account) {
    await prisma.account.create({
      data: {
        authUserId: crypto.randomUUID(),
        email: input.account.email ?? email(key),
        role: "EMPLOYEE",
        employeeId: row.id,
        lastLoginAt: input.account.lastLoginAt ? new Date(input.account.lastLoginAt) : null,
      },
    });
  }
}

// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const list = async (query: string): Promise<any> => {
  const res = await app.request(`/api/v1/onboarding?companyId=${company}&${query}`, {
    headers: hr.headers,
  });
  expect(res.status).toBe(200);
  return res.json();
};
const keys = (body: { data: { fullName: string }[] }) =>
  body.data.map((r) => r.fullName.split(" ").at(-1));
const bulk = (headers: Record<string, string>, employeeIds: unknown) =>
  app.request("/api/v1/onboarding/resend-invitations", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ employeeIds }),
  });
const id = (key: string) => people[key] as string;
const openCount = (key: string) =>
  prisma.onboardingInvitation.count({ where: { employeeId: id(key), status: "QUEUED" } });

beforeAll(async () => {
  company = await createTestCompany(`R${RUN}`, `PT Urut ${RUN}`);
  otherCompany = await createTestCompany(`S${RUN}`, `PT Lain ${RUN}`);
  department = (await prisma.department.create({ data: { name: `Dept OBR ${RUN}` } })).id;
  position = (
    await prisma.position.create({ data: { name: `Jab OBR ${RUN}`, departmentId: department } })
  ).id;
  status = (await prisma.employmentStatus.create({ data: { name: `Status OBR ${RUN}` } })).id;
  hr = await auth.loginAs("HR_ADMIN", { companies: [company] });
  hrOther = await auth.loginAs("HR_ADMIN", { companies: [otherCompany] });
  mgr = await auth.loginAs("MANAGER");
  const sent = (sentAt: string) => ({ status: "SENT" as const, sentAt });
  await person("B", { joinDate: "2026-03-01", invitation: sent("2026-10-05T03:00:00Z") });
  await person("A", { joinDate: "2026-03-01", invitation: sent("2026-10-05T03:00:00Z") });
  await person("C", { joinDate: "2026-01-01", invitation: sent("2026-10-01T03:00:00Z") });
  await person("D", { joinDate: "2026-05-01", invitation: sent("2026-10-09T03:00:00Z") });
  await person("Gagal", { joinDate: "2026-02-01", invitation: { status: "FAILED" } });
  await person("Baru", { joinDate: "2026-02-02", onboardingStatus: "NOT_INVITED" });
  await person("Antre", { joinDate: "2026-02-03", invitation: { status: "QUEUED" } });
  await person("Login", {
    joinDate: "2026-02-04",
    onboardingStatus: "FILLING",
    invitation: sent("2026-10-02T03:00:00Z"),
    account: { lastLoginAt: "2026-10-03T03:00:00Z" },
  });
});

afterAll(async () => {
  const employeeIds = Object.values(people);
  await prisma.account.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.position.delete({ where: { id: position } });
  await prisma.department.delete({ where: { id: department } });
  await prisma.employmentStatus.delete({ where: { id: status } });
  await auth.cleanup();
  await prisma.company.deleteMany({ where: { id: { in: [company, otherCompany] } } });
  await disconnectPrisma();
});

describe("urutan daftar", () => {
  const undated = ["Gagal", "Baru", "Antre", "Login"];

  test("Undangan: terlama/terbaru, seri menurut nama, tanpa tanggal selalu di akhir", async () => {
    expect(keys(await list("sort=invitation:asc"))).toEqual(["C", "A", "B", "D", ...undated]);
    expect(keys(await list("sort=invitation:desc"))).toEqual(["D", "A", "B", "C", ...undated]);
  });

  test("Undangan: urutan berlaku lintas halaman, tanpa baris hilang atau dobel", async () => {
    const pages = await Promise.all(
      [1, 2, 3].map((page) => list(`sort=invitation:asc&pageSize=3&page=${page}`)),
    );
    expect(pages.flatMap(keys)).toEqual(["C", "A", "B", "D", ...undated]);
    expect(pages[0].meta.total).toBe(8);
  });

  test("Undangan: filter status tetap berlaku", async () => {
    const body = await list("sort=invitation:desc&status=NOT_INVITED");
    expect(keys(body)).toEqual(["Baru"]);
    expect(body.meta.total).toBe(1);
  });

  test("Tanggal masuk: naik/turun lintas halaman, seri menurut nama", async () => {
    const asc = ["C", "Gagal", "Baru", "Antre", "Login", "A", "B", "D"];
    const pages = await Promise.all(
      [1, 2].map((page) => list(`sort=joinDate:asc&pageSize=6&page=${page}`)),
    );
    expect(pages.flatMap(keys)).toEqual(asc);
    expect(keys(await list("sort=joinDate:desc"))).toEqual([
      "D",
      "A",
      "B",
      "Login",
      "Antre",
      "Baru",
      "Gagal",
      "C",
    ]);
  });

  test("sort tidak dikenal → 400", async () => {
    const res = await app.request("/api/v1/onboarding?sort=email:asc", { headers: hr.headers });
    expect(res.status).toBe(400);
  });
});

describe("mode pilih: hanya yang bisa dikirimi ulang", () => {
  test("disaring di server: total, angka status, urutan, dan paginasi ikut benar", async () => {
    const eligible = ["C", "A", "B", "D", "Gagal", "Baru"];
    const body = await list("resendable=true&sort=invitation:asc");
    expect(keys(body)).toEqual(eligible);
    expect(body.meta.total).toBe(6);
    expect(body.meta.counts).toMatchObject({ INVITED: 5, NOT_INVITED: 1, FILLING: 0 });
    expect(body.data.every((r: { resendBlocked: unknown }) => r.resendBlocked === null)).toBe(true);
    const pages = await Promise.all(
      [1, 2].map((page) => list(`resendable=true&sort=invitation:asc&pageSize=4&page=${page}`)),
    );
    expect(pages.flatMap(keys)).toEqual(eligible);
    expect(keys(await list("resendable=true&status=NOT_INVITED"))).toEqual(["Baru"]);
    expect(keys(await list("resendable=true&sort=joinDate:desc"))[0]).toBe("D");
    expect(keys(await list("resendable=true&q=Antre"))).toEqual([]);
    expect((await list("resendable=false")).meta.total).toBe(8);
  });
});

describe("kirim ulang massal", () => {
  test("akses: MANAGER 403, tanpa token 401; kosong, dobel, > 100 → 400", async () => {
    expect((await bulk(mgr.headers, [id("A")])).status).toBe(403);
    expect((await bulk({}, [id("A")])).status).toBe(401);
    expect((await bulk(hr.headers, [])).status).toBe(400);
    expect((await bulk(hr.headers, [id("A"), id("A")])).status).toBe(400);
    const many = Array.from({ length: 101 }, () => crypto.randomUUID());
    expect((await bulk(hr.headers, many)).status).toBe(400);
  });

  test("HR PT lain: semua gagal per orang, tidak ada yang antre", async () => {
    const res = await bulk(hrOther.headers, [id("A")]);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { queued: string[]; failed: unknown[] } };
    expect(data.queued).toEqual([]);
    expect(data.failed).toEqual([
      {
        employeeId: id("A"),
        code: "NOT_FOUND",
        message: "Calon tidak ditemukan.",
        retryable: false,
      },
    ]);
    expect(await openCount("A")).toBe(0);
  });

  test("gagal sebagian: alasan per orang sama dengan resendBlocked di daftar", async () => {
    await person("Kosong", { joinDate: "2026-04-01", noEmail: true });
    await person("Batal", { joinDate: "2026-04-02", onboardingStatus: "CANCELLED" });
    await person("Beda", { joinDate: "2026-04-03", account: { email: email("lain") } });
    const rows = (await list("pageSize=100")).data as {
      id: string;
      resendBlocked: { code: string; message: string } | null;
    }[];
    const blocked = new Map(rows.map((r) => [r.id, r.resendBlocked]));
    expect(blocked.get(id("A"))).toBeNull();
    expect(blocked.get(id("Baru"))).toBeNull();
    const bad = {
      Kosong: "NO_EMAIL",
      Batal: "CANCELLED",
      Beda: "EMAIL_MISMATCH",
      Login: "LOGGED_IN",
    };
    expect(blocked.get(id("Antre"))?.code).toBe("QUEUED");
    for (const [key, code] of Object.entries(bad)) expect(blocked.get(id(key))?.code).toBe(code);

    const res = await bulk(hr.headers, ["A", "Antre", ...Object.keys(bad), "Baru"].map(id));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as {
      data: {
        queued: string[];
        alreadyQueued: string[];
        failed: { employeeId: string; code: string; message: string; retryable: boolean }[];
        sendLimits: unknown;
      };
    };
    expect(data.queued).toEqual([id("A"), id("Baru")]);
    expect(data.alreadyQueued).toEqual([id("Antre")]);
    expect(await openCount("Antre")).toBe(1);
    expect(data.failed).toEqual(
      Object.entries(bad).map(([key, code]) => ({
        employeeId: id(key),
        code,
        message: blocked.get(id(key))?.message as string,
        retryable: false,
      })),
    );
    expect(data.sendLimits).toEqual({ perRun: 10, perHour: 1000 });
    expect(await openCount("A")).toBe(1);
    const baru = await prisma.employee.findUniqueOrThrow({ where: { id: id("Baru") } });
    expect(baru.onboardingStatus).toBe("INVITED");
    // Hanya masuk antrean: tidak ada email yang keluar dari permintaan ini.
    expect(fake.invited).toEqual([]);
    expect(fake.passwordSetup).toEqual([]);
  });

  test("dibatalkan / ganti email tepat saat kirim ulang: memakai data terbaru, bukan yang lama", async () => {
    await person("Balap", { joinDate: "2026-04-04" });
    await person("Surel", { joinDate: "2026-04-05" });
    let pending: Promise<Response> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id: id("Balap") },
        data: { onboardingStatus: "CANCELLED" },
      });
      await tx.employee.update({
        where: { id: id("Surel") },
        data: { personalEmail: email("surel-baru") },
      });
      // Permintaan mulai sebelum perubahan di atas tersimpan, lalu menunggu kunci baris.
      pending = Promise.resolve(bulk(hr.headers, [id("Balap"), id("Surel")]));
      await Bun.sleep(400);
    });
    const { data } = (await ((await pending) as Response).json()) as {
      data: { queued: string[]; failed: { code: string }[] };
    };
    expect(data.failed.map((f) => f.code)).toEqual(["CANCELLED"]);
    expect(await openCount("Balap")).toBe(0);
    expect(data.queued).toEqual([id("Surel")]);
    const invitation = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: id("Surel") },
    });
    expect(invitation.email).toBe(email("surel-baru"));
  });

  test("panggilan ganda: berurutan maupun serentak tidak membuat undangan dobel", async () => {
    const again = await bulk(hr.headers, [id("A")]);
    const { data } = (await again.json()) as {
      data: { alreadyQueued: string[]; failed: unknown[] };
    };
    expect(data.alreadyQueued).toEqual([id("A")]);
    expect(data.failed).toEqual([]);
    expect(await openCount("A")).toBe(1);

    const results = await Promise.all(
      Array.from({ length: 4 }, () => bulk(hr.headers, [id("C"), id("D")])),
    );
    const bodies = (await Promise.all(results.map((r) => r.json()))) as {
      data: { queued: string[]; alreadyQueued: string[]; failed: unknown[] };
    }[];
    expect(bodies.flatMap((b) => b.data.queued).sort()).toEqual([id("C"), id("D")].sort());
    expect(bodies.flatMap((b) => b.data.alreadyQueued)).toHaveLength(6);
    expect(bodies.flatMap((b) => b.data.failed)).toEqual([]);
    expect([await openCount("C"), await openCount("D")]).toEqual([1, 1]);
  });
});
