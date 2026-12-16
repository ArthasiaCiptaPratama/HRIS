import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TEMPLATES } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";

// PK T2a, review Oatse (2) atas rancangan §18: akses lewat HTTP (daftar + detail + my-tasks), reassign yang
// tidak boleh membuat penilaian macet (review (1)), dan satu balapan sungguhan di Postgres (PATCH skor vs submit).
// Data bertanda __test + RUN, tanpa nama asli (D-042); dihapus di afterAll.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const TAG = `__test-${RUN}`;
const auth = createAuthFixture(`pk-${RUN.toLowerCase()}`);
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
});
const BASE = "/api/v1/appraisals";
const CRITERIA = TEMPLATES.G12.criteria.map(({ code }) => code);

type Headers = Record<string, string>;
type Detail = { id: string; status: string; superiorId: string | null; appraiserId: string | null };

async function call(method: string, path: string, headers: Headers, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: unknown;
    error?: { code?: string };
  } | null;
  return { status: res.status, json };
}

const ids = { companyId: "", otherCompanyId: "", departmentId: "", positionId: "", statusId: "" };
const employees: string[] = [];
let seq = 0;

async function person(label: string, role?: "EMPLOYEE" | "MANAGER") {
  seq += 1;
  const row = await prisma.employee.create({
    data: {
      employeeNumber: `PKA-${RUN}-${seq}`,
      fullName: `${label} Uji ${TAG}`,
      joinDate: new Date("2020-01-06"),
      companyId: ids.companyId,
      employmentStatusId: ids.statusId,
      positionId: ids.positionId,
    },
  });
  employees.push(row.id);
  const headers = role ? (await auth.loginAs(role, { employeeId: row.id })).headers : {};
  return { id: row.id, headers };
}
type Person = Awaited<ReturnType<typeof person>>;

const hr = {} as Record<"acp" | "other" | "personnel", Headers>;
const p = {} as Record<
  "employee" | "appraiser" | "superior" | "outsider" | "spareAppraiser" | "spareSuperior",
  Person
>;

// Periode harus sudah dimulai (submit) dan unik per karyawan; tiap penilaian memakai tahun sendiri.
let year = 2000;
async function draft(people: { employee?: Person; appraiser?: Person; superior?: Person } = {}) {
  year += 1;
  const res = await call("POST", BASE, hr.acp, {
    employeeId: (people.employee ?? p.employee).id,
    templateCode: "G12",
    periodYear: year,
    periodSemester: "S1",
    appraiserId: (people.appraiser ?? p.appraiser).id,
    superiorId: (people.superior ?? p.superior).id,
  });
  expect(res.status).toBe(201);
  return (res.json as { data: Detail }).data.id;
}

const send = (id: string) => call("POST", `${BASE}/${id}/send`, hr.acp, {});
const scores = (score: number) => CRITERIA.map((criterionCode) => ({ criterionCode, score }));
const fill = (id: string, by: Person, score = 3) =>
  call("PATCH", `${BASE}/${id}`, by.headers, { scores: scores(score) });
const submit = (id: string, by: Person) => call("POST", `${BASE}/${id}/submit`, by.headers, {});

/** DRAFT → AWAITING_APPRAISER → (skor) → AWAITING_SUPERIOR [→ APPROVED]. */
async function advance(
  id: string,
  to: "AWAITING_APPRAISER" | "AWAITING_SUPERIOR" | "APPROVED",
  people: { appraiser?: Person; superior?: Person } = {},
) {
  expect((await send(id)).status).toBe(200);
  if (to === "AWAITING_APPRAISER") return;
  const appraiser = people.appraiser ?? p.appraiser;
  expect((await fill(id, appraiser)).status).toBe(200);
  expect((await submit(id, appraiser)).status).toBe(200);
  if (to === "AWAITING_SUPERIOR") return;
  const superior = people.superior ?? p.superior;
  expect((await call("POST", `${BASE}/${id}/approve`, superior.headers, {})).status).toBe(200);
}

const detailStatus = async (id: string, headers: Headers) =>
  (await call("GET", `${BASE}/${id}`, headers)).status;
async function listIds(headers: Headers, query = "") {
  const res = await call("GET", `${BASE}?pageSize=100${query}`, headers);
  expect(res.status).toBe(200);
  return (res.json as { data: Detail[] }).data.map(({ id }) => id);
}
const row = (id: string) => prisma.appraisal.findUniqueOrThrow({ where: { id } });
const scoreValues = async (id: string) =>
  (
    await prisma.appraisalScore.findMany({
      where: { appraisalId: id },
      orderBy: { criterionCode: "asc" },
    })
  ).map(({ score }) => Number(score));

beforeAll(async () => {
  ids.companyId = await acpCompanyId();
  ids.otherCompanyId = await createTestCompany(`PK${RUN}`, `PT PK ${TAG}`);
  const department = await prisma.department.create({ data: { name: `Dept ${TAG}` } });
  ids.departmentId = department.id;
  ids.positionId = (
    await prisma.position.create({ data: { name: `Staf ${TAG}`, departmentId: department.id } })
  ).id;
  ids.statusId = (await prisma.employmentStatus.create({ data: { name: `Tetap ${TAG}` } })).id;

  hr.acp = (await auth.loginAs("HR_ADMIN")).headers;
  hr.other = (await auth.loginAs("HR_ADMIN", { companies: [ids.otherCompanyId] })).headers;
  hr.personnel = (await auth.loginAs("HR_PERSONNEL", { companies: [ids.companyId] })).headers;
  p.employee = await person("Karyawan", "EMPLOYEE");
  p.appraiser = await person("Penilai", "MANAGER");
  p.superior = await person("Superior", "MANAGER");
  p.outsider = await person("Manajer Lain", "MANAGER");
  p.spareAppraiser = await person("Penilai Pengganti", "MANAGER");
  p.spareSuperior = await person("Superior Pengganti", "MANAGER");
});

afterAll(async () => {
  await prisma.appraisal.deleteMany({
    where: {
      OR: [
        { employeeId: { in: employees } },
        { appraiserId: { in: employees } },
        { superiorId: { in: employees } },
      ],
    },
  });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.departmentId } });
  await prisma.department.deleteMany({ where: { id: ids.departmentId } });
  await prisma.employmentStatus.deleteMany({ where: { id: ids.statusId } });
  if (ids.otherCompanyId) await prisma.company.delete({ where: { id: ids.otherCompanyId } });
  await disconnectPrisma();
});

describe("akses daftar + detail (rancangan §6, review Oatse T2a (2))", () => {
  test("karyawan tidak melihat draf maupun penilaian yang dibuka ulang", async () => {
    const pending = await draft();
    const approved = await draft();
    await advance(approved, "APPROVED");

    expect(await detailStatus(pending, p.employee.headers)).toBe(404);
    expect(await detailStatus(approved, p.employee.headers)).toBe(200);
    let visible = await listIds(p.employee.headers);
    expect(visible).toContain(approved);
    expect(visible).not.toContain(pending);

    const reopened = await call("POST", `${BASE}/${approved}/reopen`, hr.acp, {
      reason: "Koreksi skor",
    });
    expect(reopened.status).toBe(200);
    expect(await detailStatus(approved, p.employee.headers)).toBe(404);
    visible = await listIds(p.employee.headers);
    expect(visible).not.toContain(approved);
  });

  test("MANAGER bukan penilai/superior, HR PT lain, dan HR_PERSONNEL → 404", async () => {
    const id = await draft();
    await advance(id, "AWAITING_APPRAISER");

    expect(await detailStatus(id, p.outsider.headers)).toBe(404);
    expect(await listIds(p.outsider.headers, "&scope=appraiser")).not.toContain(id);
    expect(await listIds(p.outsider.headers, "&scope=superior")).not.toContain(id);

    expect(await detailStatus(id, hr.other)).toBe(404);
    expect(await listIds(hr.other, "&scope=hr")).not.toContain(id);

    expect(await detailStatus(id, hr.personnel)).toBe(404);
    expect((await call("GET", `${BASE}?scope=hr`, hr.personnel)).status).toBe(403);
    expect(await listIds(hr.personnel)).not.toContain(id);

    expect(await detailStatus(id, hr.acp)).toBe(200);
    expect(await listIds(hr.acp, "&scope=hr")).toContain(id);
  });
});

describe("cakupan daftar & my-tasks", () => {
  test("penilai: AWAITING_APPRAISER+; superior: AWAITING_SUPERIOR+; draf hanya HR", async () => {
    const appraiser = await person("Penilai Antrean", "MANAGER");
    const superior = await person("Superior Antrean", "MANAGER");
    const people = { appraiser, superior };
    const pending = await draft(people);
    const toAppraise = await draft(people);
    const toApprove = await draft(people);
    await advance(toAppraise, "AWAITING_APPRAISER", people);
    await advance(toApprove, "AWAITING_SUPERIOR", people);

    const asAppraiser = await listIds(appraiser.headers, "&scope=appraiser");
    expect(asAppraiser.sort()).toEqual([toAppraise, toApprove].sort());
    expect(await listIds(superior.headers, "&scope=superior")).toEqual([toApprove]);
    expect(await detailStatus(pending, appraiser.headers)).toBe(404);
    expect(await detailStatus(toAppraise, superior.headers)).toBe(404); // PK-OD18 a

    const tasks = async (headers: Headers) =>
      (await call("GET", `${BASE}/my-tasks`, headers)).json?.data;
    expect(await tasks(appraiser.headers)).toEqual({ toAppraise: 1, toApprove: 0 });
    expect(await tasks(superior.headers)).toEqual({ toAppraise: 0, toApprove: 1 });
    expect(await tasks(p.outsider.headers)).toEqual({ toAppraise: 0, toApprove: 0 });
  });
});

describe("reassign tidak membuat penilaian macet (review Oatse T2a (1))", () => {
  const deactivate = (...people: Person[]) =>
    prisma.employee.updateMany({
      where: { id: { in: people.map(({ id }) => id) } },
      data: { isActive: false },
    });
  const reassign = (id: string, body: { appraiserId?: string; superiorId?: string }) =>
    call("POST", `${BASE}/${id}/reassign`, hr.acp, { ...body, reason: "Atasan resign" });

  test("AWAITING_SUPERIOR, penilai & superior resign → ganti superior saja 200", async () => {
    const appraiser = await person("Penilai Resign", "MANAGER");
    const superior = await person("Superior Resign", "MANAGER");
    const leaver = await person("Sudah Keluar", "MANAGER");
    const id = await draft({ appraiser, superior });
    await advance(id, "AWAITING_SUPERIOR", { appraiser, superior });
    await deactivate(appraiser, superior, leaver);

    // Penilai tidak bisa diganti di AWAITING_SUPERIOR (policy) dan pengganti nonaktif tetap ditolak.
    expect((await reassign(id, { appraiserId: p.spareAppraiser.id })).status).toBe(422);
    expect((await reassign(id, { superiorId: leaver.id })).status).toBe(422);

    expect((await reassign(id, { superiorId: p.spareSuperior.id })).status).toBe(200);
    expect((await row(id)).superiorId).toBe(p.spareSuperior.id);
    const approved = await call("POST", `${BASE}/${id}/approve`, p.spareSuperior.headers, {});
    expect(approved.status).toBe(200);
    expect((await row(id)).status).toBe("APPROVED");
  });

  test("AWAITING_APPRAISER, keduanya resign → ganti penilai dulu 200; submit tetap 422 sampai superior diganti", async () => {
    const appraiser = await person("Penilai Resign 2", "MANAGER");
    const superior = await person("Superior Resign 2", "MANAGER");
    const id = await draft({ appraiser, superior });
    await advance(id, "AWAITING_APPRAISER", { appraiser, superior });
    await deactivate(appraiser, superior);

    expect((await reassign(id, { appraiserId: p.spareAppraiser.id })).status).toBe(200);
    expect((await fill(id, p.spareAppraiser)).status).toBe(200);
    expect((await submit(id, p.spareAppraiser)).status).toBe(422);
    expect((await row(id)).status).toBe("AWAITING_APPRAISER");

    expect((await reassign(id, { superiorId: p.spareSuperior.id })).status).toBe(200);
    expect((await submit(id, p.spareAppraiser)).status).toBe(200);
    expect((await row(id)).status).toBe("AWAITING_SUPERIOR");
  });
});

describe("balapan sungguhan di Postgres (rancangan §18 N1)", () => {
  async function lockWaiters() {
    const [result] = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    return result?.count ?? 0;
  }
  async function waitForWaiters(n: number) {
    for (let i = 0; i < 400; i += 1) {
      if ((await lockWaiters()) >= n) return;
      await Bun.sleep(25);
    }
    throw new Error(`Tidak ada ${n} transaksi yang menunggu kunci baris.`);
  }

  test("PATCH skor vs submit: submit menang, PATCH 409, skor tidak berubah", async () => {
    const id = await draft();
    await advance(id, "AWAITING_APPRAISER");
    expect((await fill(id, p.appraiser, 3)).status).toBe(200);
    const before = await scoreValues(id);

    // Transaksi lain memegang kunci baris; submit lalu PATCH antre di belakangnya (urutan antrean
    // kunci Postgres = urutan datang), jadi hasilnya pasti, bukan kebetulan waktu.
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = () => {};
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM appraisal.appraisals WHERE id = ${id}::uuid FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 30_000 },
    );
    await isLocked;

    const submitting = submit(id, p.appraiser);
    await waitForWaiters(1);
    const patching = fill(id, p.appraiser, 4);
    await waitForWaiters(2);
    release();
    await holder;
    const [submitted, patched] = await Promise.all([submitting, patching]);

    expect(submitted.status).toBe(200);
    expect(patched.status).toBe(409);
    expect((await row(id)).status).toBe("AWAITING_SUPERIOR");
    expect(await scoreValues(id)).toEqual(before);
  }, 30_000);
});
