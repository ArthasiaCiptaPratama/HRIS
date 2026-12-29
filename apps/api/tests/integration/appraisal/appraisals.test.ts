import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  APPRAISAL_BULK_MAX,
  APPRAISAL_PERIOD_EXISTS,
  APPRAISAL_STALE,
  TEMPLATES,
} from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import * as appraisalRepository from "../../../src/modules/appraisal/appraisal.repository.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";

// PK T2a, review Oatse (2) atas rancangan §18: akses lewat HTTP (daftar + detail + my-tasks), reassign yang
// tidak boleh membuat penilaian macet (review (1)), N2-N5, dan balapan sungguhan di Postgres (N1).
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
type Detail = {
  id: string;
  status: string;
  superiorId: string | null;
  appraiserId: string | null;
  updatedAt: string;
};

async function call(method: string, path: string, headers: Headers, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: unknown;
    error?: { code?: string; details?: unknown[] };
  } | null;
  return { status: res.status, json };
}

const ids = { companyId: "", otherCompanyId: "", departmentId: "", positionId: "", statusId: "" };
const employees: string[] = [];
let seq = 0;

async function person(label: string, role?: "EMPLOYEE" | "MANAGER" | "HR_ADMIN") {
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

// Periode harus sudah dimulai (submit) dan unik per karyawan; tiap penilaian memakai semester sendiri.
let drafts = 0;
async function draft(people: { employee?: Person; appraiser?: Person; superior?: Person } = {}) {
  const period = {
    periodYear: 2001 + Math.floor(drafts / 2),
    periodSemester: drafts % 2 ? "S2" : "S1",
  };
  drafts += 1;
  const res = await call("POST", BASE, hr.acp, {
    employeeId: (people.employee ?? p.employee).id,
    templateCode: "G12",
    ...period,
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
/** `updatedAt` seperti yang dilihat klien di dialog konfirmasi (lewat JSON, bukan dari DB). */
async function version(id: string, headers: Headers) {
  const res = await call("GET", `${BASE}/${id}`, headers);
  expect(res.status).toBe(200);
  return (res.json as { data: Detail }).data.updatedAt;
}
const approve = async (id: string, by: Person) =>
  call("POST", `${BASE}/${id}/approve`, by.headers, {
    expectedUpdatedAt: await version(id, by.headers),
  });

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
  expect((await approve(id, superior)).status).toBe(200);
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
    const approved = await approve(id, p.spareSuperior);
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

  test("pengganti aktif tanpa akun, atau akunnya nonaktif → 422, susunan orang tetap", async () => {
    const noAccount = await person("Tanpa Akun");
    const disabled = await person("Akun Nonaktif", "MANAGER");
    await prisma.account.updateMany({
      where: { employeeId: disabled.id },
      data: { isActive: false },
    });
    const id = await draft();
    await advance(id, "AWAITING_APPRAISER");
    for (const next of [noAccount, disabled]) {
      expect((await reassign(id, { appraiserId: next.id })).status).toBe(422);
      expect((await reassign(id, { superiorId: next.id })).status).toBe(422);
    }
    expect(await row(id)).toMatchObject({
      appraiserId: p.appraiser.id,
      superiorId: p.superior.id,
    });
  });
});

describe("N3: HR tidak menunjuk dirinya sendiri (buat, PATCH draf, draf massal, reassign)", () => {
  let self: Person;
  let member: Person;
  const period = (y: number) => ({ templateCode: "G12", periodYear: y, periodSemester: "S1" });
  const countFor = (employeeId: string) => prisma.appraisal.count({ where: { employeeId } });

  beforeAll(async () => {
    self = await person("HR Bertindak", "HR_ADMIN");
    member = await person("Bawahan HR", "EMPLOYEE");
    await prisma.employee.update({ where: { id: member.id }, data: { managerId: self.id } });
  });

  test("buat: penilai/superior = diri sendiri 422, tidak ada draf", async () => {
    for (const people of [{ appraiserId: self.id }, { superiorId: self.id }]) {
      const res = await call("POST", BASE, self.headers, {
        employeeId: member.id,
        ...period(2020),
        ...people,
      });
      expect(res.status).toBe(422);
    }
    expect(await countFor(member.id)).toBe(0);
  });

  test("PATCH draf 422 untuk diri sendiri, orang lain tetap 200", async () => {
    const id = await draft();
    for (const people of [{ appraiserId: self.id }, { superiorId: self.id }]) {
      expect((await call("PATCH", `${BASE}/${id}`, self.headers, people)).status).toBe(422);
    }
    const kept = await row(id);
    expect([kept.appraiserId, kept.superiorId]).toEqual([p.appraiser.id, p.superior.id]);
    const other = { superiorId: p.spareSuperior.id };
    expect((await call("PATCH", `${BASE}/${id}`, self.headers, other)).status).toBe(200);
  });

  test("override draf massal 422, tidak ada draf; tanpa override atasan langsung = HR tetap dibuat", async () => {
    const bulk = (overrides?: unknown[]) =>
      call("POST", `${BASE}/bulk-drafts`, self.headers, {
        companyId: ids.companyId,
        ...period(2021),
        employeeIds: [member.id, p.outsider.id],
        ...(overrides ? { overrides } : {}),
      });
    for (const people of [{ appraiserId: self.id }, { superiorId: self.id }]) {
      expect((await bulk([{ employeeId: p.outsider.id, ...people }])).status).toBe(422);
    }
    expect((await countFor(member.id)) + (await countFor(p.outsider.id))).toBe(0);

    const res = await bulk();
    expect(res.status).toBe(200);
    expect(res.json?.data).toMatchObject({ created: 2 });
    const created = await prisma.appraisal.findFirstOrThrow({ where: { employeeId: member.id } });
    expect(created.appraiserId).toBe(self.id);
    // Mengirim ulang penilai bawaan yang tidak berubah bukan penunjukan baru.
    const same = await call("PATCH", `${BASE}/${created.id}`, self.headers, {
      ...period(2022),
      appraiserId: self.id,
    });
    expect(same.status).toBe(200);
  });

  test("reassign penilai/superior ke diri sendiri 422", async () => {
    const id = await draft();
    await advance(id, "AWAITING_APPRAISER");
    for (const people of [{ appraiserId: self.id }, { superiorId: self.id }]) {
      const res = await call("POST", `${BASE}/${id}/reassign`, self.headers, {
        ...people,
        reason: "Uji",
      });
      expect(res.status).toBe(422);
    }
  });
});

describe("N2, N4, N5", () => {
  type Item = Detail & { needsReassignment?: boolean; employeeInactive?: boolean };
  const list = async (query: string) => {
    const res = await call("GET", `${BASE}?scope=hr${query}`, hr.acp);
    expect(res.status).toBe(200);
    return res.json as unknown as { data: Item[]; meta: { total: number } };
  };

  test("N2: filter needsReassignment dihitung sebelum paginasi, meta.total benar", async () => {
    const employee = await person("Karyawan N2", "EMPLOYEE");
    const leaver = await person("Superior N2", "MANAGER");
    const flagged = [
      await draft({ employee, superior: leaver }),
      await draft({ employee, superior: leaver }),
    ];
    const healthy = await draft({ employee });
    for (const id of [...flagged, healthy]) await advance(id, "AWAITING_APPRAISER");
    await prisma.employee.update({ where: { id: leaver.id }, data: { isActive: false } });

    const query = `&employeeId=${employee.id}&pageSize=1`;
    expect((await list(query)).meta.total).toBe(3);
    const pages = [
      await list(`${query}&needsReassignment=true&page=1`),
      await list(`${query}&needsReassignment=true&page=2`),
    ];
    expect(pages.map(({ meta }) => meta.total)).toEqual([2, 2]);
    const items = pages.flatMap(({ data }) => data);
    expect(items.map(({ id }) => id).sort()).toEqual([...flagged].sort());
    expect(items.every(({ needsReassignment }) => needsReassignment)).toBe(true);
  });

  test("N4: karyawan nonaktif di tengah alur → tetap sampai disetujui, bertanda di daftar HR", async () => {
    const employee = await person("Karyawan N4", "EMPLOYEE");
    const id = await draft({ employee });
    await advance(id, "AWAITING_APPRAISER");
    expect((await list(`&employeeId=${employee.id}`)).data[0]?.employeeInactive).toBe(false);
    await prisma.employee.update({ where: { id: employee.id }, data: { isActive: false } });

    expect((await list(`&employeeId=${employee.id}`)).data[0]?.employeeInactive).toBe(true);
    expect((await fill(id, p.appraiser)).status).toBe(200);
    expect((await submit(id, p.appraiser)).status).toBe(200);
    const approved = await approve(id, p.superior);
    expect(approved.status).toBe(200);
  });

  test("N5: draf massal di atas batas → 422", async () => {
    const res = await call("POST", `${BASE}/bulk-drafts`, hr.acp, {
      companyId: ids.companyId,
      templateCode: "G12",
      periodYear: 2020,
      periodSemester: "S1",
      employeeIds: Array.from({ length: APPRAISAL_BULK_MAX + 1 }, () => crypto.randomUUID()),
    });
    expect(res.status).toBe(422);
  });
});

describe("konfirmasi basi: expectedUpdatedAt pada aksi alur", () => {
  const stale = {
    status: 409,
    json: { error: { code: "CONFLICT", details: [{ reason: APPRAISAL_STALE }] } },
  };
  const act = (id: string, path: string, headers: Headers, body: unknown) =>
    path === "delete"
      ? call("DELETE", `${BASE}/${id}`, headers, body)
      : call("POST", `${BASE}/${id}/${path}`, headers, body);

  test.each([
    ["approve", {}],
    ["reject", { note: "Perbaiki" }],
  ] as const)(
    "%s memakai versi pengajuan A setelah diajukan ulang sebagai B → 409",
    async (path, body) => {
      const id = await draft();
      await advance(id, "AWAITING_SUPERIOR");
      const seen = await version(id, p.superior.headers);
      const rejected = await act(id, "reject", p.superior.headers, {
        note: "Nilai ulang",
        expectedUpdatedAt: seen,
      });
      expect(rejected.status).toBe(200);
      expect((await fill(id, p.appraiser, 1)).status).toBe(200);
      expect((await submit(id, p.appraiser)).status).toBe(200);
      const before = await row(id);

      const res = await act(id, path, p.superior.headers, { ...body, expectedUpdatedAt: seen });
      expect(res).toMatchObject(stale);
      expect(await row(id)).toEqual(before);
      expect(await scoreValues(id)).toEqual(CRITERIA.map(() => 1));

      const expectedUpdatedAt = await version(id, p.superior.headers);
      expect((await act(id, path, p.superior.headers, { ...body, expectedUpdatedAt })).status).toBe(
        200,
      );
    },
  );

  test("approve/reject tanpa expectedUpdatedAt → 400, status tidak berubah", async () => {
    const id = await draft();
    await advance(id, "AWAITING_SUPERIOR");
    for (const [path, body] of [
      ["approve", {}],
      ["reject", { note: "Perbaiki" }],
    ] as const) {
      const res = await act(id, path, p.superior.headers, body);
      expect(res).toMatchObject({ status: 400, json: { error: { code: "VALIDATION_ERROR" } } });
    }
    expect((await row(id)).status).toBe("AWAITING_SUPERIOR");
  });

  test.each([
    ["send", "DRAFT", "hr", {}],
    ["submit", "AWAITING_APPRAISER", "appraiser", {}],
    ["reopen", "APPROVED", "hr", { reason: "Koreksi" }],
    ["reassign", "AWAITING_APPRAISER", "hr", { reason: "Pindah" }],
    ["delete", "AWAITING_APPRAISER", "hr", { reason: "Salah" }],
  ] as const)("%s: versi basi 409, versi terbaru 200", async (path, from, by, base) => {
    const id = await draft();
    if (from !== "DRAFT") await advance(id, from);
    if (path === "submit") expect((await fill(id, p.appraiser)).status).toBe(200);
    const headers = by === "hr" ? hr.acp : p.appraiser.headers;
    const body = path === "reassign" ? { ...base, superiorId: p.spareSuperior.id } : base;
    const expectedUpdatedAt = await version(id, headers);
    const before = await row(id);
    const old = new Date(Date.parse(expectedUpdatedAt) - 1).toISOString();

    expect(await act(id, path, headers, { ...body, expectedUpdatedAt: old })).toMatchObject(stale);
    expect(await row(id)).toEqual(before);
    expect((await act(id, path, headers, { ...body, expectedUpdatedAt })).status).toBe(200);
  });

  test("status sudah berpindah: versi basi 409, bukan 422", async () => {
    const id = await draft();
    const expectedUpdatedAt = await version(id, hr.acp);
    expect((await send(id)).status).toBe(200);
    expect(await act(id, "send", hr.acp, { expectedUpdatedAt })).toMatchObject(stale);
    expect((await send(id)).status).toBe(422);
  });

  test("hapus draf tanpa body tetap 200", async () => {
    expect((await call("DELETE", `${BASE}/${await draft()}`, hr.acp)).status).toBe(200);
  });

  test("updatedAt di DB berpresisi milidetik, sama dengan yang dikirim ke klien", async () => {
    const id = await draft();
    const check = async () => {
      const seen = await version(id, hr.acp);
      const [exact] = await prisma.$queryRaw<{ same: boolean }[]>`
        SELECT updated_at = ${seen}::timestamptz AS same FROM appraisal.appraisals WHERE id = ${id}::uuid`;
      expect(exact?.same).toBe(true);
    };
    await check(); // baris baru (@updatedAt Prisma)
    await advance(id, "APPROVED");
    await check();
  });
});

describe("periode ganda", () => {
  const exists = {
    status: 409,
    json: { error: { code: "CONFLICT", details: [{ reason: APPRAISAL_PERIOD_EXISTS }] } },
  };

  test("buat dan PATCH draf ke periode yang sudah ada → 409 PERIOD_EXISTS", async () => {
    const first = await draft();
    const { periodYear, periodSemester } = await row(first);
    const period = { periodYear, periodSemester };
    const second = await draft();
    const created = await call("POST", BASE, hr.acp, {
      employeeId: p.employee.id,
      templateCode: "G12",
      ...period,
    });
    expect(created).toMatchObject(exists);
    expect(JSON.stringify(created.json)).not.toContain(first);
    const patched = await call("PATCH", `${BASE}/${second}`, hr.acp, period);
    expect(patched).toMatchObject(exists);
  });

  test("draf massal EXISTS: appraisalId hanya bila aktor boleh melihatnya", async () => {
    const employee = await person("Karyawan Pindah PT", "EMPLOYEE");
    const id = await draft({ employee });
    const { periodYear, periodSemester } = await row(id);
    const bulk = (headers: Headers, companyId: string) =>
      call("POST", `${BASE}/bulk-drafts`, headers, {
        companyId,
        templateCode: "G12",
        periodYear,
        periodSemester,
        employeeIds: [employee.id],
      });
    const own = await bulk(hr.acp, ids.companyId);
    expect(own.json?.data).toMatchObject({
      results: [{ employeeId: employee.id, outcome: "EXISTS", appraisalId: id }],
    });

    await prisma.employee.update({
      where: { id: employee.id },
      data: { companyId: ids.otherCompanyId },
    });
    const moved = await bulk(hr.other, ids.otherCompanyId);
    expect(moved.status).toBe(200);
    expect(moved.json?.data).toEqual({
      created: 0,
      skipped: 1,
      results: [{ employeeId: employee.id, outcome: "EXISTS" }],
    });
  });
});

describe("draf massal: error di tengah (review Oatse T2a (5))", () => {
  test("yang sudah commit tetap tercatat di audit bulk_create; diulang = EXISTS", async () => {
    const members: Person[] = [];
    for (let i = 0; i < 6; i += 1) members.push(await person(`Massal ${i}`, "EMPLOYEE"));
    const employeeIds = members.map(({ id }) => id);
    const broken = employeeIds[1];
    const actor = await auth.loginAs("HR_ADMIN");
    const bulk = () =>
      call("POST", `${BASE}/bulk-drafts`, actor.headers, {
        companyId: ids.companyId,
        templateCode: "G12",
        periodYear: 2024,
        periodSemester: "S1",
        employeeIds,
      });
    const create = appraisalRepository.create;
    const spy = spyOn(appraisalRepository, "create").mockImplementation(((tx, data) => {
      if (data.employeeId === broken) throw new Error("uji error di tengah");
      return create(tx, data);
    }) as typeof create);
    try {
      expect((await bulk()).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    const committed = await prisma.appraisal.findMany({
      where: { employeeId: { in: employeeIds } },
      select: { id: true },
    });
    expect(committed.length).toBeGreaterThan(0);
    const audits = () =>
      prisma.auditLog.findMany({
        where: {
          action: "appraisal.appraisal.bulk_create",
          actorAccountId: actor.account.id,
        },
        orderBy: { occurredAt: "asc" },
      });
    const [first] = await audits();
    const after = first?.after as { appraisalIds: string[]; incomplete?: boolean };
    expect(after.appraisalIds.sort()).toEqual(committed.map(({ id }) => id).sort());
    expect(after.incomplete).toBe(true);
    expect(after).toMatchObject({ periodYear: 2024, periodSemester: "S1", templateCode: "G12" });
    // Tiap draf punya event CREATE dari transaksi yang sama, jadi asalnya tetap terlacak.
    expect(
      await prisma.appraisalEvent.count({
        where: { action: "CREATE", appraisalId: { in: after.appraisalIds } },
      }),
    ).toBe(committed.length);

    const again = await bulk();
    expect(again.status).toBe(200);
    expect(again.json?.data).toMatchObject({
      created: members.length - committed.length,
      skipped: committed.length,
    });
    expect(await audits()).toHaveLength(2);
  });
});

describe("balapan sungguhan di Postgres (rancangan §18 N1)", () => {
  type Result = Awaited<ReturnType<typeof call>>;

  /** Sesi yang menunggu `holderPid`, langsung atau lewat antrean; sesi lain di DB tidak ikut dihitung. */
  async function lockWaiters(holderPid: number) {
    const [result] = await prisma.$queryRaw<{ count: number }[]>`
      WITH RECURSIVE chain AS (
        SELECT ${holderPid}::int AS pid
        UNION
        SELECT a.pid FROM pg_stat_activity a JOIN chain ON chain.pid = ANY(pg_blocking_pids(a.pid))
        WHERE a.datname = current_database()
      )
      SELECT count(*)::int - 1 AS count FROM chain`;
    return result?.count ?? 0;
  }
  async function waitForWaiters(holderPid: number, n: number) {
    for (let i = 0; i < 400; i += 1) {
      if ((await lockWaiters(holderPid)) >= n) return;
      await Bun.sleep(25);
    }
    throw new Error(`Tidak ada ${n} transaksi yang menunggu kunci baris.`);
  }

  /**
   * Transaksi lain memegang kunci baris; `first` lalu `second` antre di belakangnya (urutan antrean kunci
   * Postgres = urutan datang), jadi hasilnya pasti, bukan kebetulan waktu.
   */
  async function race(id: string, first: () => Promise<Result>, second: () => Promise<Result>) {
    const released = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<number>();
    const holder = prisma.$transaction(
      async (tx) => {
        const [session] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM appraisal.appraisals WHERE id = ${id}::uuid FOR UPDATE`;
        locked.resolve(session?.pid ?? 0);
        await released.promise;
      },
      { timeout: 30_000 },
    );
    try {
      const pid = await locked.promise;
      const a = first();
      await waitForWaiters(pid, 1);
      const b = second();
      await waitForWaiters(pid, 2);
      released.resolve();
      return (await Promise.all([a, b])).map(({ status }) => status);
    } finally {
      released.resolve();
      await holder;
    }
  }

  const patch = (id: string, by: Headers, body: unknown) =>
    call("PATCH", `${BASE}/${id}`, by, body);
  const reassign = (id: string, body: { appraiserId?: string; superiorId?: string }) =>
    call("POST", `${BASE}/${id}/reassign`, hr.acp, { ...body, reason: "Uji balapan" });

  async function filled() {
    const id = await draft();
    await advance(id, "AWAITING_APPRAISER");
    expect((await fill(id, p.appraiser, 3)).status).toBe(200);
    return { id, before: await scoreValues(id) };
  }

  test("PATCH skor vs submit: submit menang, PATCH 409, skor tidak berubah", async () => {
    const { id, before } = await filled();
    const statuses = await race(
      id,
      () => submit(id, p.appraiser),
      () => fill(id, p.appraiser, 4),
    );
    expect(statuses).toEqual([200, 409]);
    expect((await row(id)).status).toBe("AWAITING_SUPERIOR");
    expect(await scoreValues(id)).toEqual(before);
  }, 30_000);

  test("submit vs PATCH skor: PATCH menang, submit 409; submit ulang menghitung skor terbaru", async () => {
    const { id } = await filled();
    const statuses = await race(
      id,
      () => fill(id, p.appraiser, 4),
      () => submit(id, p.appraiser),
    );
    expect(statuses).toEqual([200, 409]);
    expect(await row(id)).toMatchObject({ status: "AWAITING_APPRAISER", totalScore: null });
    expect((await submit(id, p.appraiser)).status).toBe(200);
    expect((await row(id)).totalScore).toBe(CRITERIA.length * 4);
  }, 30_000);

  test("PATCH vs reassign penilai: reassign menang, PATCH penilai lama 409, skor tidak berubah", async () => {
    const { id, before } = await filled();
    const statuses = await race(
      id,
      () => reassign(id, { appraiserId: p.spareAppraiser.id }),
      () => fill(id, p.appraiser, 4),
    );
    expect(statuses).toEqual([200, 409]);
    expect((await row(id)).appraiserId).toBe(p.spareAppraiser.id);
    expect(await scoreValues(id)).toEqual(before);
  }, 30_000);

  test("PATCH vs DELETE: hapus menang, PATCH 409, skor tidak berubah", async () => {
    const { id, before } = await filled();
    const statuses = await race(
      id,
      () => call("DELETE", `${BASE}/${id}`, hr.acp, { reason: "Uji balapan" }),
      () => fill(id, p.appraiser, 4),
    );
    expect(statuses).toEqual([200, 409]);
    expect((await row(id)).deletedAt).not.toBeNull();
    expect(await scoreValues(id)).toEqual(before);
  }, 30_000);

  test("dua autosave Penilai paralel: keduanya 200 dan tersimpan, updatedAt maju", async () => {
    const { id } = await filled();
    const seen: string[] = [];
    const save = async (body: unknown) => {
      const res = await patch(id, p.appraiser.headers, body);
      seen.push((res.json as { data: { updatedAt: string } }).data.updatedAt);
      return res;
    };
    const statuses = await race(
      id,
      () => save({ notes: "Catatan __test" }),
      () => save({ scores: scores(4) }),
    );
    expect(statuses).toEqual([200, 200]);
    const saved = await row(id);
    expect(saved.notes).toBe("Catatan __test");
    expect(await scoreValues(id)).toEqual(CRITERIA.map(() => 4));
    expect(new Set(seen).size).toBe(2);
    expect(saved.updatedAt.toISOString()).toBe(seen.sort().at(-1) ?? "");
  }, 30_000);

  test("HR mengganti superior tidak membatalkan PATCH Penilai", async () => {
    const { id } = await filled();
    const statuses = await race(
      id,
      () => reassign(id, { superiorId: p.spareSuperior.id }),
      () => fill(id, p.appraiser, 4),
    );
    expect(statuses).toEqual([200, 200]);
    expect((await row(id)).superiorId).toBe(p.spareSuperior.id);
    expect(await scoreValues(id)).toEqual(CRITERIA.map(() => 4));
  }, 30_000);

  test("expectedUpdatedAt dikirim: autosave kedua 409, juga bila sudah basi sejak awal", async () => {
    const { id } = await filled();
    const expectedUpdatedAt = (await row(id)).updatedAt.toISOString();
    const save = (score: number) =>
      patch(id, p.appraiser.headers, { scores: scores(score), expectedUpdatedAt });
    const statuses = await race(
      id,
      () => save(4),
      () => save(1),
    );
    expect(statuses).toEqual([200, 409]);
    expect((await save(1)).status).toBe(409);
    expect(await scoreValues(id)).toEqual(CRITERIA.map(() => 4));
  }, 30_000);

  const STALE = { status: 409, json: { error: { details: [{ reason: APPRAISAL_STALE }] } } };
  /** Yang dikirim simpan otomatis: revisi dan versi isi yang sedang disunting. */
  async function based(id: string) {
    const { revision, updatedAt } = await row(id);
    return { expectedRevision: revision, baseUpdatedAt: updatedAt.toISOString() };
  }
  const reject = async (id: string) =>
    call("POST", `${BASE}/${id}/reject`, p.superior.headers, {
      expectedUpdatedAt: await version(id, p.superior.headers),
      note: "Uji tolak",
    });

  test("isian revisi lama setelah dibuka ulang → 409, isi baru tidak berubah", async () => {
    const { id, before } = await filled();
    const { expectedRevision } = await based(id);
    expect((await submit(id, p.appraiser)).status).toBe(200);
    expect((await approve(id, p.superior)).status).toBe(200);
    const reopened = await call("POST", `${BASE}/${id}/reopen`, hr.acp, { reason: "Koreksi" });
    expect(reopened.status).toBe(200);

    const save = (revision: number) =>
      patch(id, p.appraiser.headers, {
        notes: "Isian lama __test",
        scores: scores(1),
        expectedRevision: revision,
      });
    expect(await save(expectedRevision)).toMatchObject(STALE);
    expect((await row(id)).notes).toBe("");
    expect(await scoreValues(id)).toEqual(before);
    expect((await save(expectedRevision + 1)).status).toBe(200);
  }, 30_000);

  test("isian lama setelah ajukan lalu ditolak → 409 walau revisi sama; isi terbaru 200", async () => {
    const { id, before } = await filled();
    const old = await based(id);
    expect((await submit(id, p.appraiser)).status).toBe(200);
    expect((await reject(id)).status).toBe(200);

    const save = (base: object) => patch(id, p.appraiser.headers, { scores: scores(1), ...base });
    expect(await save(old)).toMatchObject(STALE);
    expect(await scoreValues(id)).toEqual(before);
    const fresh = await based(id);
    expect(fresh.expectedRevision).toBe(old.expectedRevision);
    expect((await save(fresh)).status).toBe(200);
  }, 30_000);

  test("Penilai A→B→A: isian lama A → 409, isi yang dibaca setelah kembali 200", async () => {
    const { id, before } = await filled();
    const old = await based(id);
    expect((await reassign(id, { appraiserId: p.spareAppraiser.id })).status).toBe(200);
    expect((await reassign(id, { appraiserId: p.appraiser.id })).status).toBe(200);

    const save = (base: object) => patch(id, p.appraiser.headers, { scores: scores(1), ...base });
    expect(await save(old)).toMatchObject(STALE);
    expect(await scoreValues(id)).toEqual(before);
    expect((await save(await based(id))).status).toBe(200);
  }, 30_000);

  test("penolakan yang commit saat PATCH menunggu kunci → tetap 409", async () => {
    const { id, before } = await filled();
    const old = await based(id);
    const pending = await prisma.$transaction(
      async (tx) => {
        const [session] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM appraisal.appraisals WHERE id = ${id}::uuid FOR UPDATE`;
        const save = patch(id, p.appraiser.headers, { scores: scores(1), ...old });
        await waitForWaiters(session?.pid ?? 0, 1);
        const current = await tx.appraisal.findUniqueOrThrow({ where: { id } });
        await tx.appraisalEvent.create({
          data: {
            appraisalId: id,
            revision: current.revision,
            action: "REJECT",
            fromStatus: "AWAITING_SUPERIOR",
            toStatus: "AWAITING_APPRAISER",
            actorAccountId: current.updatedByAccountId,
            note: "Uji balapan",
            createdAt: new Date(current.updatedAt.getTime() + 2),
          },
        });
        return { save };
      },
      { timeout: 30_000 },
    );
    expect(await pending.save).toMatchObject(STALE);
    expect(await scoreValues(id)).toEqual(before);
  }, 30_000);

  test("autosave paralel dan ganti superior: dasar isian yang sama tetap 200", async () => {
    const { id } = await filled();
    const base = await based(id);
    const save = (body: object) => patch(id, p.appraiser.headers, { ...body, ...base });
    const statuses = await race(
      id,
      () => save({ notes: "Catatan __test" }),
      () => save({ scores: scores(4) }),
    );
    expect(statuses).toEqual([200, 200]);
    expect((await reassign(id, { superiorId: p.spareSuperior.id })).status).toBe(200);
    expect((await save({ developmentAreas: "Area __test" })).status).toBe(200);
    expect(await row(id)).toMatchObject({
      superiorId: p.spareSuperior.id,
      notes: "Catatan __test",
      developmentAreas: "Area __test",
    });
  }, 30_000);

  test("superior lama menyetujui saat superior diganti → 409, belum disetujui", async () => {
    const id = await draft();
    await advance(id, "AWAITING_SUPERIOR");
    const expectedUpdatedAt = await version(id, p.superior.headers);
    const statuses = await race(
      id,
      () => reassign(id, { superiorId: p.spareSuperior.id }),
      () => call("POST", `${BASE}/${id}/approve`, p.superior.headers, { expectedUpdatedAt }),
    );
    expect(statuses).toEqual([200, 409]);
    expect((await row(id)).status).toBe("AWAITING_SUPERIOR");
  }, 30_000);

  test("dua PATCH draf HR paralel: yang kedua 409 (aturan orang dicek pada baris lama)", async () => {
    const id = await draft();
    const next = p.spareAppraiser.id;
    const statuses = await race(
      id,
      () => patch(id, hr.acp, { superiorId: next }),
      () => patch(id, hr.acp, { appraiserId: next }),
    );
    expect(statuses).toEqual([200, 409]);
    expect(await row(id)).toMatchObject({ appraiserId: p.appraiser.id, superiorId: next });
  }, 30_000);

  test("draf massal kalah balapan index unik: EXISTS tanpa appraisalId milik PT lain", async () => {
    const employee = await person("Karyawan Pindah PT 2", "EMPLOYEE");
    const template = await row(await draft({ employee }));
    await prisma.employee.update({
      where: { id: employee.id },
      data: { companyId: ids.otherCompanyId },
    });
    const periodYear = 2099;
    const inserted = Promise.withResolvers<number>();
    const released = Promise.withResolvers<void>();
    const holder = prisma.$transaction(
      async (tx) => {
        const { id: _, createdAt: __, updatedAt: ___, ...copy } = template;
        await tx.appraisal.create({ data: { ...copy, periodYear, periodSemester: "S1" } });
        const [session] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        inserted.resolve(session?.pid ?? 0);
        await released.promise;
      },
      { timeout: 30_000 },
    );
    try {
      const pid = await inserted.promise;
      const bulk = call("POST", `${BASE}/bulk-drafts`, hr.other, {
        companyId: ids.otherCompanyId,
        templateCode: "G12",
        periodYear,
        periodSemester: "S1",
        employeeIds: [employee.id],
      });
      await waitForWaiters(pid, 1);
      released.resolve();
      expect((await bulk).json?.data).toEqual({
        created: 0,
        skipped: 1,
        results: [{ employeeId: employee.id, outcome: "EXISTS" }],
      });
    } finally {
      released.resolve();
      await holder;
    }
  }, 30_000);
});
