import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import {
  CLAIM_LEASE_MS,
  claimInvitation,
} from "../../../src/modules/employee/onboarding.repository.ts";
import { bearer, createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";

// D-045 bagian a: penerimaan calon (pratinjau, simpan, antrean undangan, kirim ulang, undang karyawan
// existing, login pertama → "mengisi data") + calon tersembunyi dari fitur karyawan lain.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const run = RUN.toLowerCase();
const auth = createAuthFixture(`ob${run}`);
const fake = createFakeAuthAdmin();
const prisma = getPrisma();
const makeApp = (perHour: number) =>
  createApp({
    logger: createLogger("error", () => {}),
    tokenVerifier: testVerifier,
    authAdmin: fake.admin,
    appUrl: "http://localhost:5173",
    onboardingInvitesPerHour: perHour,
  });
const app = makeApp(1000);

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown, target = app) =>
  target.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const code = async (res: Response) => ((await res.json()) as ErrorBody).error.code;
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const data = async (res: Response) => ((await res.json()) as { data: any }).data;

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Login;
let hr: Login;
let hrOther: Login;
let mgr: Login;
const ids = {
  acp: "",
  acpCode: "ACP",
  other: "",
  department: "",
  position: "",
  archivedPosition: "",
  status: "",
  existing: "",
};
const email = (n: string) => `calon-${run}-${n}@example.test`;

const candidate = (n: string, extra: Record<string, unknown> = {}) => ({
  sourceRow: Number(n.replace(/\D/g, "")) || 1,
  fullName: `Calon ${RUN} ${n}`,
  personalEmail: email(n),
  companyId: ids.acp,
  employmentStatusId: ids.status,
  positionId: ids.position,
  joinDate: "2026-11-25",
  ...extra,
});

async function cleanupCandidates() {
  const employees = await prisma.employee.findMany({
    where: { fullName: { startsWith: `Calon ${RUN}` } },
    select: { id: true, onboardingBatchId: true },
  });
  const employeeIds = employees.map((e) => e.id);
  // ONB W3: penerimaan "Undangan email <tanggal>" dibuat per undangan.
  const emailBatches = employees
    .map((e) => e.onboardingBatchId)
    .filter((id): id is string => Boolean(id));
  await prisma.account.deleteMany({
    where: { employeeId: { in: [...employeeIds, ids.existing] } },
  });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.onboardingBatch.deleteMany({
    where: { id: { in: emailBatches }, name: { startsWith: "Undangan email" } },
  });
}

beforeAll(async () => {
  ids.acp = await acpCompanyId();
  ids.other = await createTestCompany(`O${RUN}`, `PT Onboarding ${RUN}`);
  ids.department = (await prisma.department.create({ data: { name: `Dept OB ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab OB ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.archivedPosition = (
    await prisma.position.create({
      data: { name: `Jab Arsip OB ${RUN}`, departmentId: ids.department, deletedAt: new Date() },
    })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status OB ${RUN}` } })).id;
  ids.existing = (
    await prisma.employee.create({
      data: {
        companyId: ids.acp,
        employeeNumber: `OBX-${RUN}`,
        fullName: `Lama ${RUN}`,
        joinDate: new Date("2024-01-02T00:00:00.000Z"),
        employmentStatusId: ids.status,
        positionId: ids.position,
      },
    })
  ).id;
  sa = await auth.loginAs("SUPER_ADMIN");
  hr = await auth.loginAs("HR_ADMIN");
  hrOther = await auth.loginAs("HR_ADMIN", { companies: [ids.other] });
  mgr = await auth.loginAs("MANAGER");
});

afterAll(async () => {
  await cleanupCandidates();
  await prisma.account.deleteMany({ where: { email: { startsWith: `calon-${run}-` } } });
  await prisma.onboardingBatch.deleteMany({ where: { name: { startsWith: `Batch ${RUN}` } } });
  await prisma.employee.deleteMany({ where: { id: ids.existing } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await auth.cleanup();
  await prisma.company.delete({ where: { id: ids.other } });
  await disconnectPrisma();
});

describe("akses", () => {
  test("MANAGER 403, tanpa token 401; HR boleh pratinjau di PT-nya", async () => {
    const body = { candidates: [candidate("1")] };
    expect(await code(await call("POST", "/onboarding-batches/preview", mgr.headers, body))).toBe(
      "FORBIDDEN",
    );
    expect((await call("POST", "/onboarding-batches/preview", {}, body)).status).toBe(401);
    expect((await call("POST", "/onboarding-batches/preview", hr.headers, body)).status).toBe(200);
  });
});

describe("pratinjau", () => {
  test("nomor induk otomatis DD.MM.KODE.NNN berurutan; isian pengguna dipakai apa adanya", async () => {
    const res = await call("POST", "/onboarding-batches/preview", sa.headers, {
      candidates: [
        candidate("1"),
        candidate("2"),
        candidate("3", { employeeNumber: `MANUAL-${RUN}` }),
      ],
    });
    const preview = await data(res);
    expect(preview.valid).toBe(true);
    const [a, b, c] = preview.rows;
    expect(a.employeeNumber).toMatch(/^25\.11\.ACP\.\d{3,}$/);
    expect(a.suggested).toBe(true);
    const seq = (n: string) => Number(n.split(".").at(-1));
    expect(seq(b.employeeNumber)).toBe(seq(a.employeeNumber) + 1);
    expect(c).toMatchObject({ employeeNumber: `MANUAL-${RUN}`, suggested: false });
  });

  test("masalah per baris: email ganda, email dipakai akun, PT di luar cakupan, jabatan terarsip, email tidak valid", async () => {
    const preview = await data(
      await call("POST", "/onboarding-batches/preview", hrOther.headers, {
        candidates: [
          candidate("1"),
          candidate("2", { personalEmail: email("1") }),
          candidate("3", { personalEmail: hr.account.email, companyId: ids.other }),
          candidate("4", { companyId: ids.other, positionId: ids.archivedPosition }),
          candidate("5", { personalEmail: "bukan-email" }),
        ],
      }),
    );
    const codes = (i: number) => preview.rows[i].issues.map((x: { code: string }) => x.code);
    expect(preview.valid).toBe(false);
    expect(codes(0)).toEqual(
      expect.arrayContaining(["EMAIL_DUPLICATE_IN_BATCH", "COMPANY_OUT_OF_SCOPE"]),
    );
    expect(codes(2)).toContain("EMAIL_TAKEN");
    expect(codes(2)).not.toContain("COMPANY_OUT_OF_SCOPE");
    expect(codes(3)).toContain("POSITION_INVALID");
    expect(codes(4)).toContain("INVALID");
  });
});

describe("simpan, sembunyikan, antrean, login pertama", () => {
  let invitedId = "";
  let notInvitedId = "";
  let batchId = "";

  test("simpan: calon Diundang/Belum diundang, antrean hanya yang diundang, audit tanpa email", async () => {
    const preview = await data(
      await call("POST", "/onboarding-batches/preview", sa.headers, {
        candidates: [candidate("1"), candidate("2")],
      }),
    );
    const res = await call("POST", "/onboarding-batches", sa.headers, {
      name: `Batch ${RUN} A`,
      candidates: [
        candidate("1", { employeeNumber: preview.rows[0].employeeNumber }),
        candidate("2", { employeeNumber: preview.rows[1].employeeNumber, invite: false }),
      ],
    });
    expect(res.status).toBe(201);
    const batch = await data(res);
    batchId = batch.id;
    expect(batch).toMatchObject({ createdCount: 2, invitedCount: 1, invitations: { queued: 1 } });
    const rows = await prisma.employee.findMany({
      where: { onboardingBatchId: batchId },
      orderBy: { fullName: "asc" },
    });
    invitedId = rows[0]?.id as string;
    notInvitedId = rows[1]?.id as string;
    expect(rows.map((r) => r.onboardingStatus)).toEqual(["INVITED", "NOT_INVITED"]);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: invitedId, action: "employee.onboarding.create" },
    });
    expect(JSON.stringify(audit.after)).not.toContain("@");
  });

  test("simpan ulang dengan nomor yang sudah dipakai → 422 berisi baris bermasalah", async () => {
    const taken = (await prisma.employee.findUniqueOrThrow({ where: { id: invitedId } }))
      .employeeNumber;
    const res = await call("POST", "/onboarding-batches", sa.headers, {
      name: `Batch ${RUN} B`,
      candidates: [candidate("7", { employeeNumber: taken })],
    });
    expect(res.status).toBe(422);
  });

  test("calon tersembunyi dari daftar, detail (404), struktur organisasi, pilihan atasan", async () => {
    const list = await data(await call("GET", `/employees?q=Calon%20${RUN}`, sa.headers));
    expect(list).toHaveLength(0);
    expect((await call("GET", `/employees/${invitedId}`, sa.headers)).status).toBe(404);
    const structure = await data(await call("GET", "/org-structure", sa.headers));
    const ids2 = structure.departments.flatMap(
      (d: { positions: { employees: { id: string }[] }[] }) =>
        d.positions.flatMap((p) => p.employees.map((e) => e.id)),
    );
    expect(ids2).not.toContain(invitedId);
    // Muncul di menu Penerimaan dengan hitungan per status.
    const res = await call("GET", `/onboarding?batchId=${batchId}`, sa.headers);
    const body = (await res.json()) as {
      data: { id: string }[];
      meta: { counts: Record<string, number> };
    };
    expect(body.data.map((r) => r.id).sort()).toEqual([invitedId, notInvitedId].sort());
    expect(body.meta.counts).toMatchObject({ INVITED: 1, NOT_INVITED: 1 });
    // HR PT lain tidak melihat calon ACP.
    const other = (await (
      await call("GET", `/onboarding?batchId=${batchId}`, hrOther.headers)
    ).json()) as {
      data: unknown[];
    };
    expect(other.data).toHaveLength(0);
  });

  test("import lama menolak nomor induk milik calon (ONBOARDING_IN_PROGRESS)", async () => {
    const number = (await prisma.employee.findUniqueOrThrow({ where: { id: invitedId } }))
      .employeeNumber;
    const res = await call("POST", "/employee-imports/preview", sa.headers, {
      fileName: "uji.xlsx",
      fileSha256: "c".repeat(64),
      mode: "UPSERT",
      companyId: ids.acp,
      rows: [{ sourceRow: 6, raw: { employeeNumber: number, fullName: "Timpa" } }],
    });
    const preview = await data(res);
    expect(preview.rows[0].issues.map((i: { code: string }) => i.code)).toContain(
      "ONBOARDING_IN_PROGRESS",
    );
  });

  test("proses antrean: undangan terkirim, akun EMPLOYEE tertaut, status SENT", async () => {
    const res = await call("POST", "/onboarding-invitations/process", sa.headers);
    const result = await data(res);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(fake.invited).toContain(email("1"));
    const account = await prisma.account.findUniqueOrThrow({ where: { employeeId: invitedId } });
    expect(account).toMatchObject({ role: "EMPLOYEE", email: email("1") });
    const invitation = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: invitedId },
    });
    expect(invitation.status).toBe("SENT");
  });

  test("login pertama calon → status Mengisi data (+ jejak)", async () => {
    const account = await prisma.account.findUniqueOrThrow({ where: { employeeId: invitedId } });
    expect((await call("GET", "/me", bearer(account.authUserId))).status).toBe(200);
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: invitedId } });
    expect(employee.onboardingStatus).toBe("FILLING");
    expect(
      await prisma.onboardingEvent.count({ where: { employeeId: invitedId, toStatus: "FILLING" } }),
    ).toBe(1);
    // D-045 b: calon dikunci ke wizard (/onboarding/me); endpoint karyawan biasa 403 untuknya,
    // dan admin tetap 404 (calon belum menjadi karyawan).
    expect((await call("GET", `/employees/${invitedId}`, bearer(account.authUserId))).status).toBe(
      403,
    );
    expect((await call("GET", "/onboarding/me", bearer(account.authUserId))).status).toBe(200);
    expect((await call("GET", `/employees/${invitedId}`, hr.headers)).status).toBe(404);
  });

  test("kirim ulang: Belum diundang → antre & Diundang; antre ganda 409; sudah login 422", async () => {
    expect(
      (await call("POST", `/onboarding/${notInvitedId}/resend-invitation`, hr.headers)).status,
    ).toBe(200);
    expect(
      (await prisma.employee.findUniqueOrThrow({ where: { id: notInvitedId } })).onboardingStatus,
    ).toBe("INVITED");
    expect(
      await code(await call("POST", `/onboarding/${notInvitedId}/resend-invitation`, hr.headers)),
    ).toBe("CONFLICT");
    expect(
      await code(await call("POST", `/onboarding/${invitedId}/resend-invitation`, hr.headers)),
    ).toBe("BUSINESS_RULE_VIOLATION");
    // HR PT lain → 404.
    expect(
      (await call("POST", `/onboarding/${notInvitedId}/resend-invitation`, hrOther.headers)).status,
    ).toBe(404);
  });

  test("undangan gagal dicatat FAILED dengan kode, tanpa pesan mentah", async () => {
    fake.failInviteFor(email("2"));
    await call("POST", "/onboarding-invitations/process", sa.headers);
    const invitation = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: notInvitedId },
    });
    expect(invitation).toMatchObject({ status: "FAILED", lastErrorCode: "INVITE_FAILED" });
  });
});

describe("batas per jam & karyawan existing", () => {
  test("batas per jam: tidak ada yang dikirim bila kuota jam ini habis", async () => {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const sentLastHour = await prisma.onboardingInvitation.count({
      where: { sentAt: { gte: since } },
    });
    const limited = makeApp(Math.max(1, sentLastHour));
    const preview = await data(
      await call("POST", "/onboarding-batches/preview", sa.headers, {
        candidates: [candidate("8")],
      }),
    );
    await call("POST", "/onboarding-batches", sa.headers, {
      name: `Batch ${RUN} C`,
      candidates: [candidate("8", { employeeNumber: preview.rows[0].employeeNumber })],
    });
    const result = await data(
      await call("POST", "/onboarding-invitations/process", sa.headers, undefined, limited),
    );
    expect(result.sent).toBe(0);
    expect(result.remaining).toBeGreaterThanOrEqual(1);
    expect(result.rateLimited).toBe(true);
  });

  test("undang karyawan existing: antre + wajib lengkapi data; yang sudah punya akun dilewati", async () => {
    const res = await call("POST", "/onboarding/invite-existing", hr.headers, {
      employees: [
        { employeeId: ids.existing, email: email("lama") },
        { employeeId: hr.account.id, email: email("x") },
      ],
    });
    const result = await data(res);
    expect(result.queued).toBe(1);
    expect(result.skipped[0]).toMatchObject({ code: "NOT_FOUND" });
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: ids.existing } });
    expect(employee).toMatchObject({
      onboardingStatus: "APPROVED",
      completionRequired: true,
      personalEmail: email("lama"),
    });
    // Tetap tampil sebagai karyawan aktif.
    expect((await call("GET", `/employees/${ids.existing}`, sa.headers)).status).toBe(200);
  });
});

// ONB-D1: ubah email & batalkan undangan akun yang belum pernah login + bug antrean (EMAIL_MISMATCH).
describe("ubah email & batalkan undangan (ONB-D1)", () => {
  /** Calon baru Diundang; `process` = proses antrean sampai akun terbentuk. */
  async function newCandidate(n: string, process = true) {
    const preview = await data(
      await call("POST", "/onboarding-batches/preview", sa.headers, { candidates: [candidate(n)] }),
    );
    await call("POST", "/onboarding-batches", sa.headers, {
      name: `Batch ${RUN} ${n}`,
      candidates: [candidate(n, { employeeNumber: preview.rows[0].employeeNumber })],
    });
    const row = await prisma.employee.findFirstOrThrow({ where: { personalEmail: email(n) } });
    if (process) {
      await call("POST", "/onboarding-invitations/process", sa.headers);
      await prisma.account.findUniqueOrThrow({ where: { employeeId: row.id } });
    }
    return row.id;
  }
  const changeEmail = (id: string, to: string, who: Login = hr) =>
    call("PUT", `/onboarding/${id}/invitation-email`, who.headers, { email: to });
  const cancel = (id: string, who: Login = hr) =>
    call("DELETE", `/onboarding/${id}/invitation`, who.headers);

  test("ubah email: user Auth buatan undangan di-ban + anonim, akun dilepas, email pribadi ikut, antre ke email baru", async () => {
    const id = await newCandidate("21");
    const old = await prisma.account.findUniqueOrThrow({ where: { employeeId: id } });
    const res = await changeEmail(id, email("21b").toUpperCase());
    expect(res.status).toBe(200);
    expect(await data(res)).toMatchObject({
      employeeId: id,
      email: email("21b"),
      queued: true,
      authUserRetired: true,
    });
    expect(fake.banned.get(old.authUserId)).toBe(true);
    const anon = fake.emailChanges.find((c) => c.userId === old.authUserId);
    expect(anon?.email).toMatch(/^deleted-.+@/);
    expect(await prisma.account.findUnique({ where: { id: old.id } })).toBeNull();
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id } });
    expect(employee).toMatchObject({ personalEmail: email("21b"), onboardingStatus: "INVITED" });
    const invitations = await prisma.onboardingInvitation.findMany({
      where: { employeeId: id },
      orderBy: { createdAt: "asc" },
    });
    expect(invitations.map((i) => [i.status, i.email])).toEqual([
      ["SENT", email("21")],
      ["QUEUED", email("21b")],
    ]);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: "employee.onboarding.invite_email_changed" },
    });
    expect(audit.before).toMatchObject({ email: email("21"), accountId: old.id });
    expect(audit.after).toMatchObject({ email: email("21b"), authUserRetired: true });
    // Antrean berikutnya membuat user Auth & akun baru dengan email baru.
    await call("POST", "/onboarding-invitations/process", sa.headers);
    const next = await prisma.account.findUniqueOrThrow({ where: { employeeId: id } });
    expect(next.email).toBe(email("21b"));
    expect(next.authUserId).not.toBe(old.authUserId);
    expect(fake.invited).toContain(email("21b"));
  });

  test("ubah email saat undangan masih antre (belum ada akun): antrean lama ditutup EMAIL_CHANGED", async () => {
    const id = await newCandidate("22", false);
    expect((await changeEmail(id, email("22b"))).status).toBe(200);
    const invitations = await prisma.onboardingInvitation.findMany({
      where: { employeeId: id },
      orderBy: { createdAt: "asc" },
    });
    expect(invitations.map((i) => [i.status, i.lastErrorCode])).toEqual([
      ["FAILED", "EMAIL_CHANGED"],
      ["QUEUED", null],
    ]);
  });

  test("ubah email: email dipakai akun/karyawan lain 409, sama 422, tidak valid 400", async () => {
    const id = await newCandidate("23");
    expect(await code(await changeEmail(id, hr.account.email))).toBe("CONFLICT");
    expect(await code(await changeEmail(id, email("21b")))).toBe("CONFLICT");
    expect(await code(await changeEmail(id, email("23")))).toBe("BUSINESS_RULE_VIOLATION");
    expect((await changeEmail(id, "bukan-email")).status).toBe(400);
    // Akun tetap utuh setelah penolakan.
    expect(await prisma.account.findUnique({ where: { employeeId: id } })).not.toBeNull();
  });

  test("akses: HR PT lain 404, MANAGER 403, tanpa token 401", async () => {
    const id = await newCandidate("24", false);
    expect((await changeEmail(id, email("24b"), hrOther)).status).toBe(404);
    expect((await cancel(id, hrOther)).status).toBe(404);
    expect(await code(await cancel(id, mgr))).toBe("FORBIDDEN");
    expect((await call("DELETE", `/onboarding/${id}/invitation`, {})).status).toBe(401);
  });

  test("batalkan: akun dilepas, user Auth di-ban, antrean ditutup, kembali Belum diundang & bisa diundang ulang", async () => {
    const id = await newCandidate("25");
    const old = await prisma.account.findUniqueOrThrow({ where: { employeeId: id } });
    // Undangan kirim ulang yang masih antre ikut ditutup.
    await prisma.onboardingInvitation.create({
      data: { employeeId: id, email: email("25"), queuedBy: sa.account.id },
    });
    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect(await data(res)).toMatchObject({ cancelled: true, authUserRetired: true });
    expect(fake.banned.get(old.authUserId)).toBe(true);
    expect(await prisma.account.findUnique({ where: { employeeId: id } })).toBeNull();
    expect(
      await prisma.onboardingInvitation.count({ where: { employeeId: id, status: "QUEUED" } }),
    ).toBe(0);
    expect(
      await prisma.onboardingInvitation.count({
        where: { employeeId: id, lastErrorCode: "CANCELLED" },
      }),
    ).toBe(1);
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id } });
    expect(employee).toMatchObject({ onboardingStatus: "NOT_INVITED", personalEmail: email("25") });
    // Tidak ada undangan lagi → batalkan kedua kali 422; undang ulang bisa.
    expect(await code(await cancel(id))).toBe("BUSINESS_RULE_VIOLATION");
    expect((await call("POST", `/onboarding/${id}/resend-invitation`, hr.headers)).status).toBe(
      200,
    );
  });

  test("user Auth yang sudah ada sebelum undangan (D-023) tidak di-ban/dianonimkan, akun tetap dilepas", async () => {
    const shared = fake.addExistingUser(email("26"));
    const id = await newCandidate("26");
    const account = await prisma.account.findUniqueOrThrow({ where: { employeeId: id } });
    expect(account.authUserId).toBe(shared);
    const res = await cancel(id);
    expect(await data(res)).toMatchObject({ cancelled: true, authUserRetired: false });
    expect(fake.banned.has(shared)).toBe(false);
    expect(fake.emailChanges.some((c) => c.userId === shared)).toBe(false);
    expect(await prisma.account.findUnique({ where: { employeeId: id } })).toBeNull();

    // Cabang yang sama lewat ubah email.
    const shared2 = fake.addExistingUser(email("27"));
    const id2 = await newCandidate("27");
    const changed = await data(await changeEmail(id2, email("27b")));
    expect(changed.authUserRetired).toBe(false);
    expect(fake.banned.has(shared2)).toBe(false);
  });

  test("sudah pernah login → 422 (tetap hanya Nonaktifkan); karyawan existing dibatalkan tetap utuh", async () => {
    const make = async (n: string) =>
      (
        await prisma.employee.create({
          data: {
            companyId: ids.acp,
            employeeNumber: `OBC-${RUN}-${n}`,
            fullName: `Calon ${RUN} lama ${n}`,
            joinDate: new Date("2024-01-02T00:00:00.000Z"),
            employmentStatusId: ids.status,
            positionId: ids.position,
            workEmail: `kantor-${run}-${n}@example.test`,
          },
        })
      ).id;
    const loggedIn = await make("1");
    const untouched = await make("2");
    await call("POST", "/onboarding/invite-existing", hr.headers, {
      employees: [
        { employeeId: loggedIn, email: email("31") },
        { employeeId: untouched, email: email("32") },
      ],
    });
    await call("POST", "/onboarding-invitations/process", sa.headers);
    const account = await prisma.account.findUniqueOrThrow({ where: { employeeId: loggedIn } });
    expect((await call("GET", "/me", bearer(account.authUserId))).status).toBe(200);
    expect(await code(await cancel(loggedIn))).toBe("BUSINESS_RULE_VIOLATION");
    expect(await code(await changeEmail(loggedIn, email("31b")))).toBe("BUSINESS_RULE_VIOLATION");
    expect(await prisma.account.findUnique({ where: { employeeId: loggedIn } })).not.toBeNull();

    const before = await prisma.employee.findUniqueOrThrow({ where: { id: untouched } });
    expect((await cancel(untouched)).status).toBe(200);
    const after = await prisma.employee.findUniqueOrThrow({ where: { id: untouched } });
    expect(after).toEqual({ ...before, completionRequired: false, updatedAt: after.updatedAt });
    expect((await call("GET", `/employees/${untouched}`, hr.headers)).status).toBe(200);
    // Bisa diundang ulang lewat "Undang Karyawan Terdaftar".
    const again = await data(
      await call("POST", "/onboarding/invite-existing", hr.headers, {
        employees: [{ employeeId: untouched, email: email("32") }],
      }),
    );
    expect(again.queued).toBe(1);
  });

  test("bug antrean: email antrean ≠ email akun → FAILED EMAIL_MISMATCH (bukan SENT); kirim ulang ditolak 409", async () => {
    const id = await newCandidate("28");
    // Email pribadi diubah di luar alur undangan (mis. dari profil) → tidak sama dengan akun.
    await prisma.employee.update({ where: { id }, data: { personalEmail: email("28b") } });
    expect(await code(await call("POST", `/onboarding/${id}/resend-invitation`, hr.headers))).toBe(
      "CONFLICT",
    );
    // Baris antre lama (dibuat sebelum perbaikan) tetap diproses aman.
    const queued = await prisma.onboardingInvitation.create({
      data: { employeeId: id, email: email("28b"), queuedBy: sa.account.id },
    });
    await call("POST", "/onboarding-invitations/process", sa.headers);
    const row = await prisma.onboardingInvitation.findUniqueOrThrow({ where: { id: queued.id } });
    expect(row).toMatchObject({ status: "FAILED", lastErrorCode: "EMAIL_MISMATCH" });
    expect(fake.passwordSetup).not.toContain(email("28b"));
    // Jalur perbaikan: ubah email undangan ke alamat yang benar.
    expect((await changeEmail(id, email("28b"))).status).toBe(200);
  });

  test("kirim ulang dengan email yang sama dengan akun tetap mengirim tautan atur password (SENT)", async () => {
    const id = await newCandidate("29");
    expect((await call("POST", `/onboarding/${id}/resend-invitation`, hr.headers)).status).toBe(
      200,
    );
    await call("POST", "/onboarding-invitations/process", sa.headers);
    const last = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: id },
      orderBy: { createdAt: "desc" },
    });
    expect([last.status, last.lastErrorCode]).toEqual(["SENT", null]);
    expect(fake.passwordSetup).toContain(email("29"));
  });

  test("kontrak: operationId changeOnboardingInvitationEmail & cancelOnboardingInvitation", async () => {
    const spec = (await (await app.request("/api/v1/openapi.json")).json()) as {
      paths: Record<string, Record<string, { operationId?: string }>>;
    };
    expect(spec.paths["/api/v1/onboarding/{employeeId}/invitation-email"]?.put?.operationId).toBe(
      "changeOnboardingInvitationEmail",
    );
    expect(spec.paths["/api/v1/onboarding/{employeeId}/invitation"]?.delete?.operationId).toBe(
      "cancelOnboardingInvitation",
    );
  });
});

describe("ONB W3: undang lewat email", () => {
  const invite = (n: string, extra: Record<string, unknown> = {}) => {
    const { sourceRow: _s, ...rest } = candidate(n, extra);
    return rest;
  };

  test("HR mengundang satu calon: NIP otomatis, penerimaan baru, email langsung terkirim", async () => {
    const res = await call("POST", "/onboarding/invite-email", hr.headers, invite("40"));
    expect(res.status).toBe(201);
    const result = await data(res);
    expect(result.invitation).toBe("SENT");
    expect(result.employeeNumber).toMatch(/^25\.11\.ACP\.\d{3,}$/);
    expect(fake.invited).toContain(email("40"));
    const row = await prisma.employee.findUniqueOrThrow({
      where: { id: result.employeeId },
      include: { onboardingBatch: true, onboardingInvitations: true },
    });
    expect(row).toMatchObject({
      onboardingStatus: "INVITED",
      employeeNumber: result.employeeNumber,
    });
    expect(row.onboardingBatch?.name).toMatch(/^Undangan email \d{2}\/\d{2}\/\d{4}$/);
    expect(row.onboardingInvitations.map((i) => i.status)).toEqual(["SENT"]);
    const audit = await prisma.auditLog.findMany({
      where: { entityId: result.employeeId, action: "employee.onboarding.create" },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.after).toMatchObject({ source: "invite-email" });
  });

  test("dua HR mengundang serentak dengan NIP otomatis → keduanya tersimpan dengan NIP berbeda", async () => {
    const [a, b] = await Promise.all([
      call("POST", "/onboarding/invite-email", hr.headers, invite("50")),
      call("POST", "/onboarding/invite-email", hr.headers, invite("51")),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const [ra, rb] = [await data(a), await data(b)];
    expect(ra.employeeNumber).not.toBe(rb.employeeNumber);
  });

  test("NIP isian dipakai; email terpakai / jabatan terarsip / PT di luar cakupan → 422 per field", async () => {
    const own = await data(
      await call(
        "POST",
        "/onboarding/invite-email",
        sa.headers,
        invite("41", { employeeNumber: `INV-${RUN}` }),
      ),
    );
    expect(own.employeeNumber).toBe(`INV-${RUN}`);
    const cases: [Login, Record<string, unknown>, string][] = [
      [hr, invite("42", { personalEmail: email("40") }), "personalEmail"],
      [hr, invite("43", { positionId: ids.archivedPosition }), "positionId"],
      [hrOther, invite("44"), "companyId"],
      [hr, invite("45", { employeeNumber: `INV-${RUN}` }), "employeeNumber"],
    ];
    for (const [who, body, path] of cases) {
      const res = await call("POST", "/onboarding/invite-email", who.headers, body);
      expect(res.status).toBe(422);
      const err = (await res.json()) as ErrorBody;
      expect(JSON.stringify(err.error.details)).toContain(`"path":"${path}"`);
    }
    expect(
      await prisma.employee.count({ where: { personalEmail: { in: [email("42"), email("44")] } } }),
    ).toBe(0);
  });

  test("akses & validasi: MANAGER 403, tanpa token 401, email tidak valid 400", async () => {
    expect(
      await code(await call("POST", "/onboarding/invite-email", mgr.headers, invite("46"))),
    ).toBe("FORBIDDEN");
    expect((await call("POST", "/onboarding/invite-email", {}, invite("46"))).status).toBe(401);
    const bad = await call(
      "POST",
      "/onboarding/invite-email",
      hr.headers,
      invite("46", { personalEmail: "bukan-email" }),
    );
    expect(bad.status).toBe(400);
  });

  test("kuota per jam penuh → tetap di antrean (QUEUED), tidak dikirim", async () => {
    const full = makeApp(0);
    const res = await call("POST", "/onboarding/invite-email", hr.headers, invite("47"), full);
    expect(res.status).toBe(201);
    const result = await data(res);
    expect(result.invitation).toBe("QUEUED");
    expect(fake.invited).not.toContain(email("47"));
    const queued = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: result.employeeId },
    });
    expect(queued.status).toBe("QUEUED");
  });

  test("kirim gagal → tetap 201 (calon tersimpan), undangan FAILED dan bisa dikirim ulang", async () => {
    fake.failInviteFor(email("48"));
    const res = await call("POST", "/onboarding/invite-email", hr.headers, invite("48"));
    expect(res.status).toBe(201);
    const result = await data(res);
    expect(result.invitation).toBe("FAILED");
    const row = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: result.employeeId },
    });
    expect(row).toMatchObject({ status: "FAILED", lastErrorCode: "INVITE_FAILED", attempts: 1 });
  });

  test("klaim undangan atomik: pemroses kedua dengan baris yang sama tidak mengirim ulang", async () => {
    const full = makeApp(0);
    const result = await data(
      await call("POST", "/onboarding/invite-email", hr.headers, invite("49"), full),
    );
    const queued = await prisma.onboardingInvitation.findFirstOrThrow({
      where: { employeeId: result.employeeId },
    });
    // Dua pemroses mengambil baris yang sama (attempts 0): hanya klaim pertama yang berhasil.
    expect(await claimInvitation(queued.id, 0)).toBe(true);
    expect(await claimInvitation(queued.id, 0)).toBe(false);
    // Pemroses yang membaca antrean SETELAH klaim itu (attempts 1) juga menunggu.
    expect(await claimInvitation(queued.id, 1)).toBe(false);
    await call("POST", "/onboarding-invitations/process", sa.headers);
    expect(fake.invited).not.toContain(email("49"));
    // Pemroses pertama mati di tengah jalan: setelah masa klaim lewat, diproses sekali.
    await prisma.onboardingInvitation.update({
      where: { id: queued.id },
      data: { updatedAt: new Date(Date.now() - CLAIM_LEASE_MS - 1000) },
    });
    await call("POST", "/onboarding-invitations/process", sa.headers);
    expect(fake.invited.filter((e) => e === email("49"))).toHaveLength(1);
  });

  test("kontrak: operationId inviteOnboardingByEmail & saveMyOnboardingWorkCheck", async () => {
    const spec = (await (await app.request("/api/v1/openapi.json")).json()) as {
      paths: Record<string, Record<string, { operationId?: string }>>;
    };
    expect(spec.paths["/api/v1/onboarding/invite-email"]?.post?.operationId).toBe(
      "inviteOnboardingByEmail",
    );
    expect(spec.paths["/api/v1/onboarding/me/work-check"]?.put?.operationId).toBe(
      "saveMyOnboardingWorkCheck",
    );
  });
});
