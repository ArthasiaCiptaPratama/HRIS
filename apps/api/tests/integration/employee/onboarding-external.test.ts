import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { type EmploymentCategory, type ErrorBody, jakartaToday, shiftIsoDate } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { completeData } from "../../helpers/onboarding.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// ONB-D13: onboarding hanya untuk Internal & Magang. Outsourcing/Vendor ditolak di semua pintu masuk
// (undang, impor calon, undang karyawan terdaftar, link, Setujui); datanya dibuat lewat Tambah karyawan / Impor data.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`ex${RUN.toLowerCase()}`);
const storage = createFakeStorage();
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: storage.storage,
  storagePathPrefix: `test/ex${RUN.toLowerCase()}/`,
});

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const data = async (res: Response) => ((await res.json()) as { data: any }).data;
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Login;
const ids = { department: "", position: "", internal: "" };
const statusOf: Partial<Record<EmploymentCategory, string>> = {};
const createdStatuses: string[] = [];
const people: Record<string, string> = {};

// Kategori status unik (satu baris per kategori): pakai yang ada, buat bila DB kosong (CI).
async function statusFor(category: EmploymentCategory) {
  const found = await prisma.employmentStatus.findFirst({ where: { category } });
  if (found) return found.id;
  const created = await prisma.employmentStatus.create({
    data: { name: `${category} EX ${RUN}`, category },
  });
  createdStatuses.push(created.id);
  return created.id;
}

async function person(key: string, statusId: string, onboardingStatus: "SUBMITTED" | "APPROVED") {
  const id = (
    await prisma.employee.create({
      data: {
        companyId: await acpCompanyId(),
        joinDate: new Date("2026-12-01T00:00:00.000Z"),
        employmentStatusId: statusId,
        positionId: ids.position,
        employeeNumber: `EX-${RUN}-${key}`,
        fullName: `Calon ${key} ${RUN}`,
        personalEmail: `ex-${RUN.toLowerCase()}-${key}@example.test`,
        onboardingStatus,
        ...(onboardingStatus === "APPROVED" ? {} : { onboardingWorkCheckedAt: new Date() }),
      },
    })
  ).id;
  people[key] = id;
  if (onboardingStatus === "SUBMITTED") {
    const owner = await auth.loginAs("EMPLOYEE", { employeeId: id });
    await completeData(id, owner.account.id);
  }
  return id;
}

beforeAll(async () => {
  ids.department = (await prisma.department.create({ data: { name: `Dept EX ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab EX ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.internal = (await prisma.employmentStatus.create({ data: { name: `Status EX ${RUN}` } })).id;
  createdStatuses.push(ids.internal);
  for (const category of ["OUTSOURCING", "VENDOR", "INTERNSHIP"] as const)
    statusOf[category] = await statusFor(category);
  sa = await auth.loginAs("SUPER_ADMIN");
});

afterAll(async () => {
  await prisma.notification.deleteMany({
    where: { type: { startsWith: "employee.onboarding_" }, body: { contains: RUN } },
  });
  await prisma.onboardingLink.deleteMany({ where: { name: { contains: RUN } } });
  await auth.cleanup();
  await prisma.auditLog.deleteMany({ where: { entityId: { in: Object.values(people) } } });
  await prisma.employee.deleteMany({ where: { employeeNumber: { startsWith: `EX-${RUN}-` } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.deleteMany({ where: { id: { in: createdStatuses } } });
  await disconnectPrisma();
});

const candidate = async (n: string, employmentStatusId: string | undefined) => ({
  fullName: `Calon ${n} ${RUN}`,
  personalEmail: `ex-${RUN.toLowerCase()}-${n}@example.test`,
  employeeNumber: `EX-${RUN}-${n}`,
  companyId: await acpCompanyId(),
  employmentStatusId,
  positionId: ids.position,
  joinDate: "2026-12-01",
});
const link = async (employmentStatusId: string | undefined) => ({
  name: `Link EX ${RUN}`,
  companyId: await acpCompanyId(),
  employmentStatusId,
  positionId: ids.position,
  maxRegistrations: 5,
  expiresOn: shiftIsoDate(jakartaToday(), 7),
});
const approve = (id: string, employmentStatusId?: string) =>
  call("POST", `/onboarding/${id}/decision`, sa.headers, {
    decision: "APPROVED",
    ptkpStatus: "TK0",
    ...(employmentStatusId ? { work: { employmentStatusId } } : {}),
  });
const paths = async (res: Response) =>
  (((await res.json()) as ErrorBody).error.details as { path: string }[]).map((d) => d.path);

describe("ONB-D13 onboarding menolak tenaga eksternal", () => {
  test.each(["OUTSOURCING", "VENDOR"] as const)(
    "%s: undang, impor calon, dan link ditolak",
    async (category) => {
      const statusId = statusOf[category];
      const invited = await call(
        "POST",
        "/onboarding/invite-email",
        sa.headers,
        await candidate(`i${category}`, statusId),
      );
      expect(invited.status).toBe(422);
      const preview = await call("POST", "/onboarding-batches/preview", sa.headers, {
        candidates: [{ sourceRow: 1, ...(await candidate(`b${category}`, statusId)) }],
      });
      expect((await data(preview)).rows[0].issues).toContainEqual(
        expect.objectContaining({ field: "employmentStatusId", code: "STATUS_EXTERNAL" }),
      );
      const created = await call("POST", "/onboarding-links", sa.headers, await link(statusId));
      expect(created.status).toBe(422);
      expect(await paths(created)).toEqual(["employmentStatusId"]);
      expect(await prisma.employee.count({ where: { fullName: { contains: RUN } } })).toBe(0);
    },
  );

  test("magang & internal tetap diterima", async () => {
    for (const statusId of [ids.internal, statusOf.INTERNSHIP]) {
      const preview = await call("POST", "/onboarding-batches/preview", sa.headers, {
        candidates: [{ sourceRow: 1, ...(await candidate("ok", statusId)) }],
      });
      expect((await data(preview)).rows[0].issues).toEqual([]);
      expect(
        (await call("POST", "/onboarding-links", sa.headers, await link(statusId))).status,
      ).toBe(201);
    }
  });

  test("link eksternal lama dianggap ditutup: publik 410, daftar HR Ditutup", async () => {
    const token = randomBytes(32).toString("base64url");
    const old = await prisma.onboardingLink.create({
      data: {
        name: `Link EX lama ${RUN}`,
        companyId: await acpCompanyId(),
        employmentStatusId: statusOf.OUTSOURCING as string,
        positionId: ids.position,
        maxRegistrations: 5,
        expiresAt: new Date(Date.now() + 86_400_000),
        tokenHash: createHash("sha256").update(token).digest("hex"),
        createdBy: sa.account.id,
      },
    });
    const ip = { "x-vercel-forwarded-for": `ex-${RUN}` };
    expect((await call("GET", `/public/onboarding-links/${token}`, ip)).status).toBe(410);
    const list = await data(await call("GET", "/onboarding-links", sa.headers));
    expect(list.find((l: { id: string }) => l.id === old.id).state).toBe("CLOSED");
  });

  test("karyawan eksternal terdaftar tidak bisa diundang melengkapi data", async () => {
    const id = await person("lama", statusOf.VENDOR as string, "APPROVED");
    const result = await data(
      await call("POST", "/onboarding/invite-existing", sa.headers, {
        employees: [{ employeeId: id, email: `ex-${RUN.toLowerCase()}-lama@example.test` }],
      }),
    );
    expect(result.queued).toBe(0);
    expect(result.skipped[0]).toMatchObject({ code: "STATUS_EXTERNAL" });
    // Menu Akun memakai jalur yang sama: 422 berpesan jelas, bukan 404 "tidak ditemukan".
    const viaAccount = await call("POST", "/accounts/invite", sa.headers, {
      email: `ex-${RUN.toLowerCase()}-akun@example.test`,
      role: "EMPLOYEE",
      employeeId: id,
    });
    expect(viaAccount.status).toBe(422);
  });

  test("Setujui: ke eksternal & calon eksternal lama 422; Internal → Magang boleh", async () => {
    const internal = await person("int", ids.internal, "SUBMITTED");
    const toExternal = await approve(internal, statusOf.OUTSOURCING);
    expect(toExternal.status).toBe(422);
    expect(await paths(toExternal)).toEqual(["work.employmentStatusId"]);
    const old = await person("ext", statusOf.VENDOR as string, "SUBMITTED");
    expect((await approve(old)).status).toBe(422);
    expect((await approve(internal, statusOf.INTERNSHIP)).status).toBe(200);
  });
});
