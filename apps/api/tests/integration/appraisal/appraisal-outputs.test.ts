import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { percentage, TEMPLATES } from "@hris/shared";
import { strFromU8, unzipSync } from "fflate";
import { createApp } from "../../../src/app.ts";
import { settleBackground } from "../../../src/core/background.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import type { PushMessage } from "../../../src/core/push.ts";
import * as appraisalRepository from "../../../src/modules/appraisal/appraisal.repository.ts";
import { notifyBulkSent } from "../../../src/modules/appraisal/appraisal-notify.service.ts";
import * as iamRepository from "../../../src/modules/iam/iam.repository.ts";
import { configureNotification } from "../../../src/modules/notification/index.ts";
import * as notificationRepository from "../../../src/modules/notification/notification.repository.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";
import { createFakeEmailSender } from "../../helpers/email.ts";

// PK T2b lewat HTTP: notifikasi per langkah (rancangan §9), PDF (§10), rekap & ekspor (§11).
// Data bertanda __test + RUN, tanpa nama asli (D-042); PT sendiri supaya hitungan rekap pasti.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const TAG = `__test-${RUN}`;
const auth = createAuthFixture(`pko-${RUN.toLowerCase()}`);
const prisma = getPrisma();
const logger = createLogger("error", () => {});
const email = createFakeEmailSender();
const pushed: PushMessage[] = [];
const app = createApp({
  logger,
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  emailSender: email.sender,
});
const API = "/api/v1";
const BASE = `${API}/appraisals`;
const CRITERIA = TEMPLATES.G12.criteria.map(({ code }) => code);
const REASON = "Alasan rahasia __test";

type Headers = Record<string, string>;
type Role = "EMPLOYEE" | "MANAGER" | "HR_ADMIN";

async function call(method: string, path: string, headers: Headers, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => null)) as {
    // biome-ignore lint/suspicious/noExplicitAny: respons JSON beragam di test
    data?: any;
    meta?: { total: number };
    error?: { code: string; message: string };
  } | null;
  return { status: res.status, json };
}

const ids = { company: "", other: "", department: "", position: "", status: "", ho: "" };
const employees: string[] = [];
let seq = 0;

async function person(label: string, role?: Role, options: { ho?: boolean } = {}) {
  seq += 1;
  const row = await prisma.employee.create({
    data: {
      employeeNumber: `PKO-${RUN}-${seq}`,
      fullName: `${label} Uji ${TAG}`,
      joinDate: new Date("2020-01-06"),
      companyId: ids.company,
      employmentStatusId: ids.status,
      positionId: ids.position,
      workLocationId: options.ho ? ids.ho : null,
    },
  });
  employees.push(row.id);
  const login = role
    ? await auth.loginAs(role, {
        employeeId: row.id,
        ...(role === "HR_ADMIN" ? { companies: [ids.company] } : {}),
      })
    : null;
  return {
    id: row.id,
    name: row.fullName,
    accountId: login?.account.id ?? "",
    headers: login?.headers ?? {},
  };
}
type Person = Awaited<ReturnType<typeof person>>;

const hr = {} as Record<
  "main" | "restricted" | "other" | "inactive" | "personnel",
  { accountId: string; headers: Headers }
>;
const p = {} as Record<
  | "employee"
  | "hoEmployee"
  | "hrEmployee"
  | "appraiser"
  | "superior"
  | "spareAppraiser"
  | "spareSuperior"
  | "outsider",
  Person
>;

let drafts = 0;
/** Semester sendiri per penilaian; tahun 2001+ supaya tidak menyentuh periode rekap (2090+). */
const nextPeriod = () => {
  const period = {
    periodYear: 2001 + Math.floor(drafts / 2),
    periodSemester: drafts % 2 ? "S2" : "S1",
  };
  drafts += 1;
  return period;
};
async function draft(
  options: { employee?: Person; period?: object; body?: object; by?: Headers } = {},
): Promise<string> {
  const res = await call("POST", BASE, options.by ?? hr.main.headers, {
    employeeId: (options.employee ?? p.employee).id,
    templateCode: "G12",
    ...(options.period ?? nextPeriod()),
    appraiserId: p.appraiser.id,
    superiorId: p.superior.id,
    ...options.body,
  });
  expect(res.status).toBe(201);
  return res.json?.data.id;
}
const act = (id: string, path: string, headers: Headers, body: object = {}) =>
  call("POST", `${BASE}/${id}/${path}`, headers, body);
const send = (id: string) => act(id, "send", hr.main.headers);
async function submit(id: string, score = 3) {
  const scores = CRITERIA.map((criterionCode) => ({ criterionCode, score }));
  expect(
    (await call("PATCH", `${BASE}/${id}`, p.appraiser.headers, { scores, notes: REASON })).status,
  ).toBe(200);
  return act(id, "submit", p.appraiser.headers);
}
async function decide(id: string, path: "approve" | "reject", by = p.superior) {
  const seen = await call("GET", `${BASE}/${id}`, by.headers);
  return act(id, path, by.headers, {
    expectedUpdatedAt: seen.json?.data.updatedAt,
    ...(path === "reject" ? { note: REASON } : {}),
  });
}
async function advance(id: string, to: "AWAITING_APPRAISER" | "AWAITING_SUPERIOR" | "APPROVED") {
  expect((await send(id)).status).toBe(200);
  if (to === "AWAITING_APPRAISER") return;
  expect((await submit(id)).status).toBe(200);
  if (to === "AWAITING_SUPERIOR") return;
  expect((await decide(id, "approve")).status).toBe(200);
}

beforeAll(async () => {
  ids.company = await createTestCompany(`PO${RUN}`, `PT PKO ${TAG}`);
  ids.other = await createTestCompany(`PX${RUN}`, `PT PKX ${TAG}`);
  ids.department = (await prisma.department.create({ data: { name: `Dept O ${TAG}` } })).id;
  ids.position = (
    await prisma.position.create({
      data: { name: `Staf O ${TAG}`, departmentId: ids.department },
    })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Tetap O ${TAG}` } })).id;
  ids.ho = (
    await prisma.workLocation.create({ data: { name: `HO ${TAG}`, isHeadOffice: true } })
  ).id;

  const account = async (role: "HR_ADMIN" | "HR_PERSONNEL", companyId: string, active = true) => {
    const { account, headers } = await auth.loginAs(role, {
      companies: [companyId],
      isActive: active,
    });
    return { accountId: account.id, headers };
  };
  hr.main = await account("HR_ADMIN", ids.company);
  hr.restricted = await account("HR_ADMIN", ids.company);
  hr.other = await account("HR_ADMIN", ids.other);
  hr.inactive = await account("HR_ADMIN", ids.company, false);
  hr.personnel = await account("HR_PERSONNEL", ids.company);
  await prisma.account.update({
    where: { id: hr.restricted.accountId },
    data: { restrictHeadOffice: true },
  });
  p.employee = await person("Karyawan", "EMPLOYEE");
  p.hoEmployee = await person("Karyawan HO", "EMPLOYEE", { ho: true });
  p.hrEmployee = await person("HR Dinilai", "HR_ADMIN");
  p.appraiser = await person("Penilai", "MANAGER");
  p.superior = await person("Superior", "MANAGER");
  p.spareAppraiser = await person("Penilai Pengganti", "MANAGER");
  p.spareSuperior = await person("Superior Pengganti", "MANAGER");
  p.outsider = await person("Manajer Lain", "MANAGER");
  for (const { accountId } of Object.values(p)) {
    await prisma.pushDevice.create({
      data: { accountId, token: `fcm-pko-${RUN}-${accountId}`, platform: "ANDROID" },
    });
  }
});

afterAll(async () => {
  await prisma.appraisal.deleteMany({ where: { employeeId: { in: employees } } });
  await prisma.pushDevice.deleteMany({ where: { token: { startsWith: `fcm-pko-${RUN}-` } } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: employees } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.deleteMany({ where: { id: ids.department } });
  await prisma.employmentStatus.deleteMany({ where: { id: ids.status } });
  await prisma.workLocation.deleteMany({ where: { id: ids.ho } });
  await prisma.company.deleteMany({ where: { id: { in: [ids.company, ids.other] } } });
  await disconnectPrisma();
});

const recipients = () => [
  ...Object.entries(hr).map(([key, { accountId }]) => [accountId, `hr.${key}`] as const),
  ...Object.entries(p).map(([key, { accountId }]) => [accountId, key] as const),
];
beforeEach(() => {
  configureNotification({
    sender: email.sender,
    appUrl: "http://localhost:5173",
    logger,
    push: {
      configured: true,
      send: async (_token, message) => {
        pushed.push(message);
        return "sent";
      },
    },
  });
});
afterEach(async () => {
  await settleBackground();
  email.setFail(false);
});

async function clear() {
  await settleBackground();
  email.sent.length = 0;
  pushed.length = 0;
  await prisma.notification.deleteMany({
    where: { recipientAccountId: { in: recipients().map(([id]) => id) } },
  });
}
/** Penerima → tipe, urut, sejak `clear()` terakhir. */
async function sent() {
  await settleBackground();
  const names = new Map(recipients());
  const rows = await prisma.notification.findMany({
    where: { recipientAccountId: { in: [...names.keys()] } },
    orderBy: { createdAt: "asc" },
  });
  return {
    rows,
    who: rows.map((r) => `${names.get(r.recipientAccountId)}:${r.type}`).sort(),
  };
}

describe("notifikasi per langkah (§9)", () => {
  const LEAK = /\d+\s*%|skor|\bnilai\b|predikat|poor|average|good|excellent|rahasia/i;
  async function expectClean() {
    const { rows } = await sent();
    const texts = [
      ...rows.map((r) => `${r.title}\n${r.body ?? ""}`),
      ...email.sent.map((m) => `${m.subject}\n${m.text}`.replace(/http\S+/g, "")),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(LEAK);
      expect(text).not.toContain(TAG);
    }
    for (const r of rows) expect([r.targetType, r.targetId]).toEqual([null, null]);
    expect(pushed).toEqual([]);
  }

  test("kirim → ajukan → tolak → setujui: penerima, tautan, kanal, isi", async () => {
    const id = await draft();
    await clear();

    expect((await send(id)).status).toBe(200);
    let now = await sent();
    expect(now.who).toEqual(["appraiser:appraisal.to_appraise"]);
    expect(now.rows[0]?.link).toBe(`/absen/penilaian/${id}`);
    expect(now.rows[0]?.dedupeKey).toMatch(/^appraisal-event:/);
    expect(email.sent).toHaveLength(1);
    await expectClean();

    await clear();
    expect((await submit(id)).status).toBe(200);
    now = await sent();
    expect(now.who).toEqual(["superior:appraisal.to_approve"]);
    expect(now.rows[0]?.link).toBe(`/absen/penilaian/${id}`);
    await expectClean();

    await clear();
    expect((await decide(id, "reject")).status).toBe(200);
    now = await sent();
    expect(now.who).toEqual(["appraiser:appraisal.returned"]);
    await expectClean();

    expect((await submit(id, 4)).status).toBe(200);
    await clear();
    expect((await decide(id, "approve")).status).toBe(200);
    now = await sent();
    // HR PT lain, HR nonaktif, dan HR_PERSONNEL tidak mendapat apa pun.
    expect(now.who).toEqual([
      "employee:appraisal.result_ready",
      "hr.main:appraisal.approved",
      "hr.restricted:appraisal.approved",
      "hrEmployee:appraisal.approved",
    ]);
    const link = (key: string) =>
      now.rows.find((r) => recipients().some(([a, k]) => a === r.recipientAccountId && k === key))
        ?.link;
    expect(link("employee")).toBe(`/absen/penilaian/${id}`);
    expect(link("hr.main")).toBe(`/personal/penilaian-kinerja/${id}`);
    // HR hanya in-app; email hanya ke karyawan.
    expect(email.sent).toHaveLength(1);
    await expectClean();
  });

  test("disetujui: HR yang dibatasi HO dan HR yang dinilai sendiri tidak diberi tahu sebagai HR", async () => {
    const ho = await draft({ employee: p.hoEmployee });
    await advance(ho, "AWAITING_SUPERIOR");
    await clear();
    expect((await decide(ho, "approve")).status).toBe(200);
    expect((await sent()).who).toEqual([
      "hoEmployee:appraisal.result_ready",
      "hr.main:appraisal.approved",
      "hrEmployee:appraisal.approved",
    ]);

    const self = await draft({ employee: p.hrEmployee });
    await advance(self, "AWAITING_SUPERIOR");
    await clear();
    expect((await decide(self, "approve")).status).toBe(200);
    expect((await sent()).who).toEqual([
      "hr.main:appraisal.approved",
      "hr.restricted:appraisal.approved",
      "hrEmployee:appraisal.result_ready",
    ]);
  });

  test("buka ulang: Penilai + Superior, karyawan tidak (PK-D15)", async () => {
    const id = await draft();
    await advance(id, "APPROVED");
    await clear();
    expect((await act(id, "reopen", hr.main.headers, { reason: REASON })).status).toBe(200);
    const now = await sent();
    expect(now.who).toEqual(["appraiser:appraisal.reopened", "superior:appraisal.reopened"]);
    // Superior belum boleh membuka rinciannya (PK-D17): tautan ke antrean, bukan 404.
    expect(now.rows.map((r) => r.link).sort()).toEqual([
      `/absen/penilaian/${id}`,
      "/absen/penilaian?antrean=setujui",
    ]);
    await expectClean();
  });

  test("ganti orang: hanya orang baru; hapus setelah dikirim: Penilai; hapus draf: tidak ada", async () => {
    const id = await draft();
    await advance(id, "AWAITING_APPRAISER");
    await clear();
    const both = { appraiserId: p.spareAppraiser.id, superiorId: p.spareSuperior.id };
    expect((await act(id, "reassign", hr.main.headers, { ...both, reason: REASON })).status).toBe(
      200,
    );
    expect((await sent()).who).toEqual([
      "spareAppraiser:appraisal.assigned",
      "spareSuperior:appraisal.assigned",
    ]);
    await expectClean();

    await clear();
    expect(
      (await call("DELETE", `${BASE}/${id}`, hr.main.headers, { reason: REASON })).status,
    ).toBe(200);
    expect((await sent()).who).toEqual(["spareAppraiser:appraisal.cancelled"]);
    expect(email.sent).toHaveLength(0);
    await expectClean();

    const plain = await draft();
    await clear();
    expect((await call("DELETE", `${BASE}/${plain}`, hr.main.headers)).status).toBe(200);
    expect((await sent()).who).toEqual([]);
  });

  test("ganti Superior saat Menunggu Superior: ajakan menyetujui dengan tautan rincian", async () => {
    const id = await draft();
    await advance(id, "AWAITING_SUPERIOR");
    await clear();
    const res = await act(id, "reassign", hr.main.headers, {
      superiorId: p.spareSuperior.id,
      reason: REASON,
    });
    expect(res.status).toBe(200);
    const now = await sent();
    expect(now.who).toEqual(["spareSuperior:appraisal.assigned"]);
    expect(now.rows[0]?.link).toBe(`/absen/penilaian/${id}`);
  });

  test("sendNow satuan memberi tahu Penilai; draf tidak", async () => {
    await clear();
    await draft();
    expect((await sent()).who).toEqual([]);
    const id = await draft({ body: { sendNow: true } });
    const now = await sent();
    expect(now.who).toEqual(["appraiser:appraisal.to_appraise"]);
    expect(now.rows[0]?.link).toBe(`/absen/penilaian/${id}`);
  });

  test("draf massal: tanpa sendNow tidak ada; sendNow = satu notifikasi per Penilai", async () => {
    const members = [p.employee, p.hoEmployee, p.outsider];
    const bulk = (period: object, sendNow: boolean, overrides: object[] = []) =>
      call("POST", `${BASE}/bulk-drafts`, hr.main.headers, {
        companyId: ids.company,
        templateCode: "G12",
        ...period,
        sendNow,
        employeeIds: members.map(({ id }) => id),
        overrides: members.map(({ id }, i) => ({
          employeeId: id,
          appraiserId: p.appraiser.id,
          superiorId: p.superior.id,
          ...overrides[i],
        })),
      });
    await clear();
    expect((await bulk(nextPeriod(), false)).json?.data.created).toBe(3);
    expect((await sent()).who).toEqual([]);

    const res = await bulk(nextPeriod(), true, [{ appraiserId: p.spareAppraiser.id }]);
    expect(res.json?.data.created).toBe(3);
    const now = await sent();
    expect(now.who).toEqual([
      "appraiser:appraisal.to_appraise",
      "spareAppraiser:appraisal.to_appraise",
    ]);
    // Satu penilaian = tautan rincian; lebih dari satu = antrean.
    expect(now.rows.map((r) => r.link).sort()).toEqual([
      `/absen/penilaian/${res.json?.data.results[0].appraisalId}`,
      "/absen/penilaian?antrean=nilai",
    ]);
    expect(email.sent).toHaveLength(2);
    await expectClean();
  });

  test("gagal kirim tidak menggagalkan aksi; akun nonaktif dilewati", async () => {
    const id = await draft();
    const create = spyOn(notificationRepository, "createNotification").mockRejectedValue(
      new Error("uji"),
    );
    try {
      expect((await send(id)).status).toBe(200);
      expect(create).toHaveBeenCalled();
    } finally {
      create.mockRestore();
    }
    // Pencarian akun penerima gagal: panggilan ke-2 (ke-1 = cek kesiapan, ke-3 = isi respons).
    const another = await draft();
    const find = iamRepository.findAccountsForEmployees;
    let calls = 0;
    const lookup = spyOn(iamRepository, "findAccountsForEmployees").mockImplementation(((
      ...args: Parameters<typeof find>
    ) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error("uji")) : find(...args);
    }) as typeof find);
    await clear();
    try {
      expect((await send(another)).status).toBe(200);
    } finally {
      lookup.mockRestore();
    }
    expect(calls).toBe(3);
    expect((await sent()).who).toEqual([]);
    expect((await submit(id)).status).toBe(200);

    await prisma.account.update({
      where: { id: p.appraiser.accountId },
      data: { isActive: false },
    });
    try {
      await clear();
      expect((await decide(id, "reject")).status).toBe(200);
      expect((await sent()).who).toEqual([]);
    } finally {
      await prisma.account.update({
        where: { id: p.appraiser.accountId },
        data: { isActive: true },
      });
    }
  });

  test("transaksi gagal (409, 422, dan error di tengah) → tidak ada notifikasi", async () => {
    const id = await draft();
    await clear();
    const stale = { expectedUpdatedAt: "2020-01-01T00:00:00.000Z" };
    // Kotak masuk diperiksa tepat setelah tiap kegagalan, sebelum ada pengiriman yang berhasil.
    const expectNothing = async () => {
      expect((await sent()).who).toEqual([]);
      expect(email.sent).toEqual([]);
      expect(pushed).toEqual([]);
    };
    expect((await act(id, "send", hr.main.headers, stale)).status).toBe(409);
    await expectNothing();
    const spy = spyOn(appraisalRepository, "addEvent").mockRejectedValue(new Error("uji"));
    try {
      expect((await send(id)).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    await expectNothing();
    expect((await prisma.appraisal.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
    expect((await send(id)).status).toBe(200);
    await clear();
    expect((await send(id)).status).toBe(422);
    await expectNothing();
  });
});

describe("Penilai/Superior yang akunnya dibatasi HO (IAM-D3)", () => {
  const MESSAGE = /Akun (penilai|superior) tidak punya akses ke karyawan ini\./;
  const restrict = (person: Person, restrictHeadOffice: boolean) =>
    prisma.account.update({ where: { id: person.accountId }, data: { restrictHeadOffice } });
  let limited: Person;
  beforeAll(async () => {
    limited = await person("HR Dibatasi", "HR_ADMIN");
    await restrict(limited, true);
  });
  const expectBlocked = (res: Awaited<ReturnType<typeof call>>) => {
    expect(res.status).toBe(422);
    expect(res.json?.error?.message).toMatch(MESSAGE);
  };

  test("draf boleh dengan peringatan; kirim dan sendNow 422; karyawan bukan HO tetap bisa", async () => {
    for (const body of [{ appraiserId: limited.id }, { superiorId: limited.id }]) {
      const res = await call("POST", BASE, hr.main.headers, {
        employeeId: p.hoEmployee.id,
        templateCode: "G12",
        ...nextPeriod(),
        appraiserId: p.appraiser.id,
        superiorId: p.superior.id,
        ...body,
      });
      expect(res.status).toBe(201);
      expect((res.json as unknown as { warnings: unknown }).warnings).toEqual([
        { code: body.appraiserId ? "APPRAISER_NO_ACCOUNT" : "SUPERIOR_NO_ACCOUNT" },
      ]);
      expectBlocked(await send(res.json?.data.id));
      expectBlocked(
        await call("POST", BASE, hr.main.headers, {
          employeeId: p.hoEmployee.id,
          templateCode: "G12",
          ...nextPeriod(),
          appraiserId: p.appraiser.id,
          superiorId: p.superior.id,
          ...body,
          sendNow: true,
        }),
      );
      expect((await send(await draft({ body }))).status).toBe(200);
    }
  });

  test("ganti orang: hanya orang baru yang dicek; sendNow massal = SEND_BLOCKED", async () => {
    const id = await draft({ employee: p.hoEmployee });
    await advance(id, "AWAITING_APPRAISER");
    for (const next of [{ appraiserId: limited.id }, { superiorId: limited.id }]) {
      expectBlocked(await act(id, "reassign", hr.main.headers, { ...next, reason: REASON }));
    }
    const res = await call("POST", `${BASE}/bulk-drafts`, hr.main.headers, {
      companyId: ids.company,
      templateCode: "G12",
      ...nextPeriod(),
      sendNow: true,
      employeeIds: [p.hoEmployee.id, p.employee.id],
      overrides: [p.hoEmployee, p.employee].map(({ id }) => ({
        employeeId: id,
        appraiserId: limited.id,
        superiorId: p.superior.id,
      })),
    });
    expect(res.json?.data.results).toMatchObject([
      { outcome: "SEND_BLOCKED", warnings: ["APPRAISER_NO_ACCOUNT"] },
      { outcome: "CREATED", warnings: [] },
    ]);
  });

  test("penugasan lama: ajukan 422, needsReassignment sama di daftar, filter, dan rekap", async () => {
    await restrict(limited, false);
    const period = nextPeriod();
    const id = await draft({ employee: p.hoEmployee, period, body: { superiorId: limited.id } });
    const site = await draft({ period, body: { superiorId: limited.id } });
    await advance(id, "AWAITING_APPRAISER");
    await advance(site, "AWAITING_APPRAISER");
    const query = `companyId=${ids.company}&periodYear=${period.periodYear}&periodSemester=${period.periodSemester}`;
    const flagged = async () => {
      const list = (await call("GET", `${BASE}?scope=hr&${query}`, hr.main.headers)).json?.data;
      const filter = `${BASE}?scope=hr&${query}&needsReassignment=true`;
      return {
        list: list
          .filter((r: { needsReassignment: boolean }) => r.needsReassignment)
          .map((r: { id: string }) => r.id),
        filter: (await call("GET", filter, hr.main.headers)).json?.data.map(
          (r: { id: string }) => r.id,
        ),
        recap: (await call("GET", `${API}/appraisal-recaps?${query}`, hr.main.headers)).json?.data
          .needsReassignment,
      };
    };
    expect(await flagged()).toEqual({ list: [], filter: [], recap: 0 });
    await restrict(limited, true);
    expect(await flagged()).toEqual({ list: [id], filter: [id], recap: 1 });
    // Penilai tidak diberi tahu akun siapa yang dibatasi.
    const blocked = await submit(id);
    expect(blocked.status).toBe(422);
    expect(blocked.json?.error?.message).toBe(
      "Penilai atau superior belum bisa memproses penilaian ini. Hubungi HR.",
    );
    expect((await submit(site)).status).toBe(200);
  });

  test("notifikasi massal: karyawan HO disaring sebelum jumlah, tautan, dan kunci", async () => {
    await restrict(limited, false);
    const rows: { row: Awaited<ReturnType<typeof stored>>; eventId: string }[] = [];
    const stored = (id: string) => prisma.appraisal.findUniqueOrThrow({ where: { id } });
    for (const employee of [p.hoEmployee, p.employee, p.outsider]) {
      const id = await draft({ employee, body: { appraiserId: limited.id } });
      rows.push({ row: await stored(id), eventId: crypto.randomUUID() });
    }
    await restrict(limited, true);
    const received = async (sent: typeof rows) => {
      const where = { recipientAccountId: limited.accountId };
      await prisma.notification.deleteMany({ where });
      await notifyBulkSent(sent);
      return (await prisma.notification.findMany({ where })).map((n) => ({
        title: n.title,
        link: n.link,
        dedupeKey: n.dedupeKey,
      }));
    };
    const [ho, one, two] = rows;
    if (!ho || !one || !two) throw new Error("uji");
    expect(await received([ho, one, two])).toEqual([
      {
        title: "Ada 2 penilaian kinerja untuk Anda isi",
        link: "/absen/penilaian?antrean=nilai",
        dedupeKey: `appraisal-event:${one.eventId}`,
      },
    ]);
    expect(await received([ho, one])).toEqual([
      {
        title: "Ada penilaian kinerja untuk Anda isi",
        link: `/absen/penilaian/${one.row.id}`,
        dedupeKey: `appraisal-event:${one.eventId}`,
      },
    ]);
    expect(await received([ho])).toEqual([]);
  });
});

describe("PDF (§10)", () => {
  const pdf = (id: string, headers: Headers) => call("GET", `${BASE}/${id}/pdf`, headers);

  test("hanya Disetujui, akses mengikuti matriks §6.2; tidak terlihat = 404", async () => {
    const id = await draft({ employee: p.hoEmployee });
    expect((await pdf(id, hr.main.headers)).status).toBe(422);
    expect((await pdf(id, p.appraiser.headers)).status).toBe(404);
    expect((await pdf(id, p.hoEmployee.headers)).status).toBe(404);
    await advance(id, "AWAITING_SUPERIOR");
    for (const headers of [hr.main.headers, p.appraiser.headers, p.superior.headers]) {
      expect((await pdf(id, headers)).status).toBe(422);
    }
    expect((await pdf(id, p.hoEmployee.headers)).status).toBe(404);

    expect((await decide(id, "approve")).status).toBe(200);
    for (const who of [hr.main, p.appraiser, p.superior, p.hoEmployee]) {
      const res = await pdf(id, who.headers);
      expect(res.status).toBe(200);
      const { fileName, contentBase64 } = res.json?.data ?? {};
      expect(fileName).toMatch(/^PK-PKO-[A-Z0-9]+-\d+-20\d\dS[12]\.pdf$/);
      expect(Buffer.from(contentBase64, "base64").subarray(0, 5).toString()).toBe("%PDF-");
      expect((await call("GET", `${BASE}/${id}`, who.headers)).json?.data.can.pdf).toBe(true);
    }
    for (const who of [hr.restricted, hr.other, hr.personnel, p.outsider, p.employee]) {
      expect((await pdf(id, who.headers)).status).toBe(404);
    }
    expect((await pdf(id, {})).status).toBe(401);
    expect((await pdf("bukan-uuid", hr.main.headers)).status).toBe(400);

    expect((await act(id, "reopen", hr.main.headers, { reason: REASON })).status).toBe(200);
    expect((await pdf(id, p.hoEmployee.headers)).status).toBe(404);
    expect((await pdf(id, hr.main.headers)).status).toBe(422);
  });
});

describe("rekap & ekspor (§11)", () => {
  // Periode yang sudah dimulai (submit) dan tidak dipakai test lain di atas.
  const period = { periodYear: 2025, periodSemester: "S2" };
  const query = (companyId = ids.company) =>
    `companyId=${companyId}&periodYear=2025&periodSemester=S2`;
  const recap = (headers: Headers, companyId?: string) =>
    call("GET", `${API}/appraisal-recaps?${query(companyId)}`, headers);
  const exported = (headers: Headers, companyId?: string) =>
    call("GET", `${API}/appraisal-recaps/export?${query(companyId)}`, headers);
  const listTotal = async (headers: Headers, extra = "") =>
    (await call("GET", `${BASE}?scope=hr&pageSize=1&${query()}${extra}`, headers)).json?.meta
      ?.total;
  let formula: Person;

  beforeAll(async () => {
    formula = await person("=HYPERLINK(1)");
    const inactive = await person("Nonaktif");
    await prisma.employee.update({ where: { id: inactive.id }, data: { isActive: false } });
    // Dua disetujui (skor 3 = 33/44 dan skor 4 = 44/44), satu HO disetujui, satu menunggu, satu draf.
    const a = await draft({ period });
    await advance(a, "APPROVED");
    const b = await draft({ period, employee: formula });
    expect((await send(b)).status).toBe(200);
    expect((await submit(b, 4)).status).toBe(200);
    expect((await decide(b, "approve")).status).toBe(200);
    const ho = await draft({ period, employee: p.hoEmployee });
    await advance(ho, "APPROVED");
    const waiting = await draft({ period, employee: p.outsider });
    await advance(waiting, "AWAITING_APPRAISER");
    await draft({ period, employee: p.hrEmployee });
    const deleted = await draft({ period, employee: p.spareSuperior });
    expect((await call("DELETE", `${BASE}/${deleted}`, hr.main.headers)).status).toBe(200);
  });

  test("hitungan per status, predikat, templat, rata-rata, dan notCreated", async () => {
    const res = await recap(hr.main.headers);
    expect(res.status).toBe(200);
    // Aktif: 8 orang di `p` + HR Dibatasi + formula; yang nonaktif tidak dihitung.
    expect(res.json?.data).toEqual({
      companyId: ids.company,
      periodYear: 2025,
      periodSemester: "S2",
      activeEmployees: 10,
      notCreated: 5,
      byStatus: { DRAFT: 1, AWAITING_APPRAISER: 1, AWAITING_SUPERIOR: 0, APPROVED: 3 },
      byRating: { POOR: 0, AVERAGE: 0, GOOD: 2, EXCELLENT: 1 },
      averagePercentage: 83.33,
      byTemplate: [
        { templateCode: "G12", approved: 3, averagePercentage: 83.33 },
        { templateCode: "G3", approved: 0, averagePercentage: null },
      ],
      needsReassignment: 0,
    });
    expect(percentage(33, 44)).toBe(75);
  });

  test("angka sama dengan daftar scope=hr untuk tiap HR, juga setelah penilai nonaktif", async () => {
    await prisma.account.update({
      where: { id: p.appraiser.accountId },
      data: { isActive: false },
    });
    try {
      for (const headers of [hr.main.headers, hr.restricted.headers, p.hrEmployee.headers]) {
        const data = (await recap(headers)).json?.data;
        for (const [status, count] of Object.entries(data.byStatus)) {
          expect(await listTotal(headers, `&status=${status}`)).toBe(count as number);
        }
        for (const [rating, count] of Object.entries(data.byRating)) {
          expect(await listTotal(headers, `&status=APPROVED&rating=${rating}`)).toBe(
            count as number,
          );
        }
        expect(await listTotal(headers, "&needsReassignment=true")).toBe(data.needsReassignment);
        expect(data.needsReassignment).toBe(1);
      }
    } finally {
      await prisma.account.update({
        where: { id: p.appraiser.accountId },
        data: { isActive: true },
      });
    }
  });

  test("HR dibatasi HO tidak menghitung karyawan HO; HR ber-karyawan tidak menghitung dirinya", async () => {
    const restricted = (await recap(hr.restricted.headers)).json?.data;
    expect(restricted).toMatchObject({ activeEmployees: 9, notCreated: 5 });
    expect(restricted.byStatus.APPROVED).toBe(2);
    expect(restricted.averagePercentage).toBe(87.5);

    const self = (await recap(p.hrEmployee.headers)).json?.data;
    expect(self).toMatchObject({ activeEmployees: 9, notCreated: 5 });
    expect(self.byStatus.DRAFT).toBe(0);
  });

  test("akses: role lain 403, PT di luar cakupan atau tidak ada 404, query salah 400", async () => {
    for (const get of [recap, exported]) {
      expect((await get({})).status).toBe(401);
      for (const headers of [hr.personnel.headers, p.superior.headers, p.employee.headers]) {
        expect((await get(headers)).status).toBe(403);
      }
      expect((await get(hr.other.headers)).status).toBe(404);
      expect((await get(hr.main.headers, ids.other)).status).toBe(404);
    }
    const sa = await auth.loginAs("SUPER_ADMIN");
    expect((await recap(sa.headers)).status).toBe(200);
    expect((await recap(sa.headers, crypto.randomUUID())).status).toBe(404);
    const bad = `${API}/appraisal-recaps?companyId=${ids.company}&periodYear=2025`;
    expect((await call("GET", bad, hr.main.headers)).status).toBe(400);
  });

  test("satu snapshot: perubahan yang commit di tengah tidak tercampur", async () => {
    const before = (await recap(hr.main.headers)).json?.data;
    const newcomer = await person("Datang Di Tengah");
    await prisma.employee.update({ where: { id: newcomer.id }, data: { isActive: false } });
    const groups = appraisalRepository.recapGroups;
    let changed = false;
    // Setelah kueri pertama rekap, transaksi lain mengaktifkan satu karyawan lagi.
    const spy = spyOn(appraisalRepository, "recapGroups").mockImplementation((async (
      ...args: Parameters<typeof groups>
    ) => {
      const result = await groups(...args);
      await prisma.employee.update({ where: { id: newcomer.id }, data: { isActive: true } });
      changed = true;
      return result;
    }) as unknown as typeof groups);
    try {
      expect((await recap(hr.main.headers)).json?.data).toEqual(before);
    } finally {
      spy.mockRestore();
      await prisma.employee.update({ where: { id: newcomer.id }, data: { isActive: false } });
    }
    expect(changed).toBe(true);
  });

  test("PT tanpa penilaian: semua nol, rata-rata null", async () => {
    const data = (await recap(hr.other.headers, ids.other)).json?.data;
    expect(data).toMatchObject({ activeEmployees: 0, notCreated: 0, averagePercentage: null });
    expect(Object.values(data.byStatus)).toEqual([0, 0, 0, 0]);
  });

  test("ekspor: baris sama dengan daftar, tanpa Catatan, tanpa rumus, diaudit", async () => {
    const read = async (headers: Headers) => {
      const res = await exported(headers);
      expect(res.status).toBe(200);
      const files = unzipSync(Buffer.from(res.json?.data.contentBase64, "base64"));
      const sheet = (n: number) => strFromU8(files[`xl/worksheets/sheet${n}.xml`] as Uint8Array);
      return { fileName: res.json?.data.fileName as string, summary: sheet(1), detail: sheet(2) };
    };
    const full = await read(hr.main.headers);
    expect(full.fileName).toBe(`rekap-penilaian-kinerja-PO${RUN}-2025S2.xlsx`);
    for (const { name } of [p.employee, p.hoEmployee, p.outsider, p.hrEmployee, formula]) {
      expect(full.detail).toContain(name);
    }
    expect(full.detail).toContain("Disetujui");
    // Persen berupa angka 2 desimal, bukan teks atau pecahan.
    expect(full.detail).toMatch(/<v>75<\/v>/);
    expect(full.summary).toMatch(/<v>83\.33<\/v>/);
    expect(full.detail).not.toContain(REASON);
    expect(`${full.summary}${full.detail}`).not.toContain("<f>");
    expect(full.detail).not.toMatch(/>(Catatan|Area Pengembangan)</);

    const restricted = await read(hr.restricted.headers);
    expect(restricted.detail).not.toContain(p.hoEmployee.name);
    expect(restricted.detail).toContain(p.employee.name);
    expect((await read(p.hrEmployee.headers)).detail).not.toContain(p.hrEmployee.name);

    const audits = await prisma.auditLog.findMany({
      where: { action: "appraisal.recap.export", actorAccountId: hr.main.accountId },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.after).toEqual({ companyId: ids.company, ...period, rows: 5 });
  });
});
