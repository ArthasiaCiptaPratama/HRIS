import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";

// UI Admin 2026-12-14: GET /grants/accounts — Grant izin dikelompokkan per akun.
const RUN = crypto.randomUUID().slice(0, 8);
const PREFIX = `auth-gacc${RUN}-`;
const auth = createAuthFixture(`gacc${RUN}`);
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
});

type Headers = Record<string, string>;
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
const get = (path: string, headers: Headers) => app.request(`/api/v1${path}`, { headers });
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const body = async (res: Response) => (await res.json()) as { data: any[]; meta: any };

let sa: Login, hrActive: Login, hrExpired: Login, hrRevoked: Login, hrInactive: Login;
const DAY = 24 * 60 * 60 * 1000;
const soon = new Date(Date.now() + 10 * DAY);
const later = new Date(Date.now() + 40 * DAY);

beforeAll(async () => {
  sa = await auth.loginAs("SUPER_ADMIN");
  hrActive = await auth.loginAs("HR_ADMIN", {
    grants: [
      { permission: "CONTRACT_MANAGE", expiresAt: later },
      { permission: "EMPLOYEE_PERSONAL_READ" },
      { permission: "EMPLOYEE_BANK_READ", expiresAt: soon },
      { permission: "EMPLOYEE_DOCUMENTS_READ", revoked: true },
    ],
  });
  hrExpired = await auth.loginAs("HR_ADMIN", {
    grants: [{ permission: "EMPLOYEE_PERSONAL_READ", expiresAt: new Date(Date.now() - DAY) }],
  });
  hrRevoked = await auth.loginAs("HR_ADMIN", {
    grants: [{ permission: "EMPLOYEE_BANK_READ", revoked: true }],
  });
  // Akun nonaktif (atau role berubah) tetap tampil dengan email — dulu jatuh ke potongan id.
  hrInactive = await auth.loginAs("HR_ADMIN", {
    isActive: false,
    grants: [{ permission: "EMPLOYEE_PERSONAL_READ" }],
  });
});

afterAll(async () => {
  await auth.cleanup();
  await disconnectPrisma();
});

const list = async (query = "") => {
  const res = await get(`/grants/accounts?q=${PREFIX}${query}`, sa.headers);
  expect(res.status).toBe(200);
  return body(res);
};

describe("GET /grants/accounts", () => {
  test("satu baris per akun: email, izin aktif berurutan, kedaluwarsa terdekat, status", async () => {
    const { data, meta } = await list();
    expect(meta.total).toBe(4);
    const byId = new Map(data.map((r) => [r.accountId, r]));
    expect(byId.get(hrActive.account.id)).toMatchObject({
      email: hrActive.account.email,
      role: "HR_ADMIN",
      accountActive: true,
      activePermissions: ["employee.personal.read", "employee.bank.read", "contract.manage"],
      totalGrants: 4,
      nearestExpiry: soon.toISOString(),
      status: "ACTIVE",
    });
    expect(byId.get(hrExpired.account.id)).toMatchObject({
      activePermissions: [],
      nearestExpiry: null,
      status: "EXPIRED",
    });
    expect(byId.get(hrRevoked.account.id)).toMatchObject({ status: "REVOKED" });
    expect(byId.get(hrInactive.account.id)).toMatchObject({
      email: hrInactive.account.email,
      accountActive: false,
      status: "ACTIVE",
    });
    // Urut email.
    const emails = data.map((r) => r.email);
    expect(emails).toEqual([...emails].sort((a, b) => a.localeCompare(b)));
  });

  test("filter status, izin, dan paginasi per akun", async () => {
    expect((await list("&status=ACTIVE")).meta.total).toBe(2);
    expect((await list("&status=EXPIRED")).data.map((r) => r.accountId)).toEqual([
      hrExpired.account.id,
    ]);
    const bank = await list("&permissions=employee.bank.read");
    expect(bank.data.map((r) => r.accountId).sort()).toEqual(
      [hrActive.account.id, hrRevoked.account.id].sort(),
    );
    const page2 = await list("&pageSize=3&page=2");
    expect(page2.meta.total).toBe(4);
    expect(page2.data).toHaveLength(1);
  });

  test("hanya SUPER_ADMIN; query tidak valid 400", async () => {
    const hr = await get("/grants/accounts", hrActive.headers);
    expect(hr.status).toBe(403);
    expect(((await hr.json()) as ErrorBody).error.code).toBe("FORBIDDEN");
    expect((await get("/grants/accounts", {})).status).toBe(401);
    expect((await get("/grants/accounts?status=X", sa.headers)).status).toBe(400);
  });
});
