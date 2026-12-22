import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { jakartaToday, loginEmailFor, shiftIsoDate, suggestEmployeeNumbers } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { lockEmployeeNumbers } from "../../../src/modules/employee/onboarding.repository.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { completeData } from "../../helpers/onboarding.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// ONB-D12 (W4c): langkah Kepegawaian pendaftar link + NIP otomatis saat Setujui.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const DOMAIN = "nik.example.test";
const auth = createAuthFixture(`em${RUN.toLowerCase()}`);
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: createFakeStorage().storage,
  storagePathPrefix: `test/em${RUN.toLowerCase()}/`,
  loginEmailDomain: DOMAIN,
});
type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
type Login = Awaited<ReturnType<typeof auth.loginAs>>;

const today = jakartaToday();
const ids = {
  company: "",
  department: "",
  position: "",
  position2: "",
  otherDepartment: "",
  otherPosition: "",
  status: "",
  extStatus: "",
  link: "",
  extLink: "",
};
let companyCode = "";
let hr: Login;
const made: string[] = [];

async function candidate(opts: {
  status: "FILLING" | "SUBMITTED";
  viaLink: boolean;
  employeeNumber?: string;
  external?: boolean;
}) {
  const row = await prisma.employee.create({
    data: {
      companyId: ids.company,
      joinDate: new Date(`${today}T00:00:00.000Z`),
      employmentStatusId: opts.external ? ids.extStatus : ids.status,
      positionId: ids.position,
      employeeNumber: opts.employeeNumber ?? null,
      fullName: `Calon EM ${RUN} ${made.length}`,
      personalEmail: `em-${RUN.toLowerCase()}-${made.length}@example.test`,
      onboardingStatus: opts.status,
      onboardingLinkId: opts.viaLink ? (opts.external ? ids.extLink : ids.link) : null,
      ...(opts.viaLink ? {} : { onboardingWorkCheckedAt: new Date() }),
    },
  });
  made.push(row.id);
  const owner = await auth.loginAs("EMPLOYEE", { employeeId: row.id });
  await completeData(row.id, owner.account.id);
  // Wilayah alamat (aturan isian baru, ONB-D6) — completeData mengikuti aturan lama.
  await prisma.employeePersonal.update({
    where: { employeeId: row.id },
    data: {
      ktpVillage: "Menteng",
      ktpDistrict: "Menteng",
      ktpCity: "Jakarta Pusat",
      ktpProvince: "DKI Jakarta",
      domicileVillage: "Cikini",
      domicileDistrict: "Menteng",
      domicileCity: "Jakarta Pusat",
      domicileProvince: "DKI Jakarta",
    },
  });
  return { id: row.id, owner };
}

beforeAll(async () => {
  ids.company = await acpCompanyId();
  companyCode = (await prisma.company.findUniqueOrThrow({ where: { id: ids.company } })).code ?? "";
  ids.department = (await prisma.department.create({ data: { name: `Dept EM ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab EM ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.position2 = (
    await prisma.position.create({ data: { name: `Jab EM2 ${RUN}`, departmentId: ids.department } })
  ).id;
  // D-052: unit milik PT lain → jabatannya tidak boleh dipilih pendaftar link PT ACP.
  const other = await prisma.company.findFirstOrThrow({ where: { id: { not: ids.company } } });
  ids.otherDepartment = (
    await prisma.department.create({ data: { name: `Dept EM lain ${RUN}`, companyId: other.id } })
  ).id;
  ids.otherPosition = (
    await prisma.position.create({
      data: { name: `Jab EM lain ${RUN}`, departmentId: ids.otherDepartment },
    })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status EM ${RUN}` } })).id;
  // Kategori unik (satu status per kategori): pakai status Outsourcing yang sudah ada.
  ids.extStatus = (
    await prisma.employmentStatus.findFirstOrThrow({ where: { category: "OUTSOURCING" } })
  ).id;
  hr = await auth.loginAs("HR_ADMIN", { grants: [{ permission: "EMPLOYEE_ONBOARDING_REVIEW" }] });
  ids.link = (
    await prisma.onboardingLink.create({
      data: {
        name: `Link EM ${RUN}`,
        companyId: ids.company,
        employmentStatusId: ids.status,
        positionId: ids.position,
        maxRegistrations: 10,
        expiresAt: new Date(Date.now() + 86_400_000),
        tokenHash: `em-${RUN}`,
        createdBy: hr.account.id,
      },
    })
  ).id;
  ids.extLink = (
    await prisma.onboardingLink.create({
      data: {
        name: `Link EM ext ${RUN}`,
        companyId: ids.company,
        employmentStatusId: ids.extStatus,
        positionId: ids.position,
        maxRegistrations: 10,
        expiresAt: new Date(Date.now() + 86_400_000),
        tokenHash: `em-ext-${RUN}`,
        createdBy: hr.account.id,
      },
    })
  ).id;
});

afterAll(async () => {
  await auth.cleanup();
  await prisma.notification.deleteMany({ where: { body: { contains: RUN } } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: made } } });
  await prisma.employee.deleteMany({ where: { id: { in: made } } });
  await prisma.onboardingLink.deleteMany({ where: { id: { in: [ids.link, ids.extLink] } } });
  await prisma.position.deleteMany({
    where: { departmentId: { in: [ids.department, ids.otherDepartment] } },
  });
  await prisma.department.deleteMany({
    where: { id: { in: [ids.department, ids.otherDepartment] } },
  });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await disconnectPrisma();
});

describe("ONB-D12 langkah Kepegawaian", () => {
  test("pendaftar link menyimpan tanggal masuk; non-link 422; kontrak < masuk & di luar rentang 400", async () => {
    const link = await candidate({ status: "FILLING", viaLink: true });
    const joinDate = shiftIsoDate(today, 10);
    const ok = await call("PUT", "/onboarding/me/employment", link.owner.headers, {
      positionId: ids.position,
      joinDate,
      contractEndDate: shiftIsoDate(today, 100),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { data: { employment: unknown; workCheck: unknown } };
    expect(body.data.workCheck).toBeNull();
    expect(body.data.employment).toMatchObject({ joinDate, contractRequired: false });
    const row = await prisma.employee.findUniqueOrThrow({ where: { id: link.id } });
    expect(row.joinDate.toISOString().slice(0, 10)).toBe(joinDate);
    // Status internal: kontrak tidak disimpan.
    expect(row.contractEndDate).toBeNull();

    const before = await call("PUT", "/onboarding/me/employment", link.owner.headers, {
      positionId: ids.position,
      joinDate,
      contractEndDate: shiftIsoDate(today, 1),
    });
    expect(before.status).toBe(400);
    const far = await call("PUT", "/onboarding/me/employment", link.owner.headers, {
      positionId: ids.position,
      joinDate: shiftIsoDate(today, 181),
      contractEndDate: null,
    });
    expect(far.status).toBe(400);

    const plain = await candidate({ status: "FILLING", viaLink: false });
    const denied = await call("PUT", "/onboarding/me/employment", plain.owner.headers, {
      positionId: ids.position,
      joinDate,
      contractEndDate: null,
    });
    expect(denied.status).toBe(422);
  });

  test("tanggal masuk tersimpan di luar rentang tetap bisa disimpan; tanggal mustahil 400", async () => {
    const c = await candidate({ status: "FILLING", viaLink: true });
    const old = shiftIsoDate(today, -40);
    await prisma.employee.update({
      where: { id: c.id },
      data: { joinDate: new Date(`${old}T00:00:00.000Z`) },
    });
    const kept = await call("PUT", "/onboarding/me/employment", c.owner.headers, {
      positionId: ids.position2,
      joinDate: old,
      contractEndDate: null,
    });
    expect(kept.status).toBe(200);
    const impossible = await call("PUT", "/onboarding/me/employment", c.owner.headers, {
      positionId: ids.position,
      joinDate: `${today.slice(0, 5)}13-45`,
      contractEndDate: null,
    });
    expect(impossible.status).toBe(400);
  });

  test("calon memilih jabatan sendiri dari jabatan PT link; jabatan unit PT lain 400", async () => {
    const c = await candidate({ status: "FILLING", viaLink: true });
    const mine = await call("GET", "/onboarding/me", c.owner.headers);
    const options = (
      (await mine.json()) as { data: { employment: { positionOptions: { id: string }[] } } }
    ).data.employment.positionOptions.map((p) => p.id);
    expect(options).toEqual(expect.arrayContaining([ids.position, ids.position2]));
    expect(options).not.toContain(ids.otherPosition);

    const body = { joinDate: today, contractEndDate: null };
    const ok = await call("PUT", "/onboarding/me/employment", c.owner.headers, {
      ...body,
      positionId: ids.position2,
    });
    expect(ok.status).toBe(200);
    const row = await prisma.employee.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.positionId).toBe(ids.position2);

    const other = await call("PUT", "/onboarding/me/employment", c.owner.headers, {
      ...body,
      positionId: ids.otherPosition,
    });
    expect(other.status).toBe(400);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: c.id } })).positionId).toBe(
      ids.position2,
    );
  });

  test("eksternal link: kirim tanpa tanggal akhir kontrak 422; setelah diisi terkirim tanpa kartu Data kerja", async () => {
    const c = await candidate({ status: "FILLING", viaLink: true, external: true });
    const missing = await call("POST", "/onboarding/me/submit", c.owner.headers);
    expect(missing.status).toBe(422);
    const details = ((await missing.json()) as { error: { details: { section: string }[] } }).error
      .details;
    expect(details.map((d) => d.section)).toContain("employment");
    const saved = await call("PUT", "/onboarding/me/employment", c.owner.headers, {
      positionId: ids.position,
      joinDate: today,
      contractEndDate: shiftIsoDate(today, 180),
    });
    expect(saved.status).toBe(200);
    const res = await call("POST", "/onboarding/me/submit", c.owner.headers);
    expect(res.status).toBe(200);
  });
});

describe("ONB-D12 NIP otomatis saat Setujui", () => {
  test("tanpa NIP: NIP diusulkan dari tanggal masuk final, login NIK memakai NIP itu; review membawa nama link", async () => {
    const c = await candidate({ status: "SUBMITTED", viaLink: true });
    const review = await call("GET", `/onboarding/${c.id}`, hr.headers);
    expect(review.status).toBe(200);
    expect(((await review.json()) as { data: { link: unknown } }).data.link).toEqual({
      name: `Link EM ${RUN}`,
      positionId: ids.position,
    });

    const finalJoin = shiftIsoDate(today, 3);
    const badContract = await call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
      work: { joinDate: finalJoin, contractEndDate: shiftIsoDate(today, 1) },
    });
    expect(badContract.status).toBe(400);
    // Kontrak wajib EXTERNAL link tidak bisa dikosongkan HR saat Setujui.
    const ext = await candidate({ status: "SUBMITTED", viaLink: true, external: true });
    await prisma.employee.update({
      where: { id: ext.id },
      data: { contractEndDate: new Date(`${shiftIsoDate(today, 90)}T00:00:00.000Z`) },
    });
    const cleared = await call("POST", `/onboarding/${ext.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
      work: { contractEndDate: null },
    });
    expect(cleared.status).toBe(422);

    // D-052 di server: jabatan unit PT lain ditolak walau dialog hanya menawarkan jabatan PT calon.
    const otherPosition = await call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
      work: { positionId: ids.otherPosition },
    });
    expect(otherPosition.status).toBe(422);
    expect(
      ((await otherPosition.json()) as { error: { details: { path: string }[] } }).error.details,
    ).toContainEqual(expect.objectContaining({ path: "work.positionId" }));

    const res = await call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
      work: { joinDate: finalJoin },
    });
    expect(res.status).toBe(200);
    const row = await prisma.employee.findUniqueOrThrow({ where: { id: c.id } });
    const [, m, d] = finalJoin.split("-");
    expect(row.employeeNumber).toMatch(new RegExp(`^${d}\\.${m}\\.${companyCode}\\.\\d{3}$`));
    const account = await prisma.account.findFirstOrThrow({ where: { employeeId: c.id } });
    expect(account.loginEmail).toBe(loginEmailFor(row.employeeNumber as string, DOMAIN));
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: c.id, action: "employee.onboarding.decide" },
    });
    expect(audit?.after).toMatchObject({ numberGenerated: true });
  });

  test("dua Setujui bersamaan: hanya satu berlaku, NIP & riwayat HIRED tidak dobel", async () => {
    const c = await candidate({ status: "SUBMITTED", viaLink: true });
    const approve = () =>
      call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
        decision: "APPROVED",
        ptkpStatus: "TK0",
      });
    const statuses = (await Promise.all([approve(), approve()])).map((res) => res.status);
    expect(statuses.sort()).toEqual([200, 422]);
    expect(
      await prisma.employmentHistory.count({ where: { employeeId: c.id, changeType: "HIRED" } }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: c.id, action: "employee.onboarding.decide" },
      }),
    ).toBe(1);
  });

  test("dua calon beda tanggal masuk disetujui bersamaan: nomor urut tidak kembar", async () => {
    const a = await candidate({ status: "SUBMITTED", viaLink: true });
    const b = await candidate({ status: "SUBMITTED", viaLink: true });
    const approve = (id: string, joinDate: string) =>
      call("POST", `/onboarding/${id}/decision`, hr.headers, {
        decision: "APPROVED",
        ptkpStatus: "TK0",
        work: { joinDate },
      });
    const res = await Promise.all([
      approve(a.id, shiftIsoDate(today, 1)),
      approve(b.id, shiftIsoDate(today, 2)),
    ]);
    expect(res.map((r) => r.status)).toEqual([200, 200]);
    const rows = await prisma.employee.findMany({ where: { id: { in: [a.id, b.id] } } });
    expect(new Set(rows.map((r) => r.employeeNumber?.split(".").at(-1))).size).toBe(2);
  });

  test("NIP berkode PT ini milik karyawan yang pindah PT ikut dihitung → tidak bentrok terus", async () => {
    const c = await candidate({ status: "SUBMITTED", viaLink: true });
    const numbers = await prisma.$transaction((tx) =>
      lockEmployeeNumbers(tx, ids.company, companyCode),
    );
    const [next] = suggestEmployeeNumbers({ existing: numbers, companyCode, joinDates: [today] });
    const other = await prisma.company.findFirstOrThrow({ where: { id: { not: ids.company } } });
    const moved = await prisma.employee.create({
      data: {
        companyId: other.id,
        joinDate: new Date(`${today}T00:00:00.000Z`),
        employmentStatusId: ids.status,
        positionId: ids.position,
        employeeNumber: next as string,
        fullName: `Pindah EM ${RUN}`,
        onboardingStatus: "APPROVED",
      },
    });
    made.push(moved.id);
    const res = await call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
    });
    expect(res.status).toBe(200);
  });

  test("mode lengkapi: kontrak lama < tanggal masuk tidak menahan Setujui", async () => {
    const c = await candidate({
      status: "SUBMITTED",
      viaLink: false,
      employeeNumber: `EM-${RUN}-LKP`,
    });
    await prisma.employee.update({
      where: { id: c.id },
      data: {
        onboardingStatus: "APPROVED",
        completionRequired: true,
        completionSubmittedAt: new Date(),
        contractEndDate: new Date(`${shiftIsoDate(today, -10)}T00:00:00.000Z`),
      },
    });
    const res = await call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
    });
    expect(res.status).toBe(200);
  });

  test("jabatan pendaftar link diarsipkan setelah kirim: Setujui 422 sampai HR memilih jabatan lain", async () => {
    const c = await candidate({ status: "SUBMITTED", viaLink: true });
    const archived = await prisma.position.create({
      data: { name: `Jab EM arsip ${RUN}`, departmentId: ids.department, deletedAt: new Date() },
    });
    await prisma.employee.update({ where: { id: c.id }, data: { positionId: archived.id } });
    const approve = (work?: { positionId: string }) =>
      call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
        decision: "APPROVED",
        ptkpStatus: "TK0",
        ...(work ? { work } : {}),
      });
    expect((await approve()).status).toBe(422);
    expect((await approve({ positionId: ids.position })).status).toBe(200);
  });

  test("NIP yang sudah diisi HR tidak diubah", async () => {
    const manual = `EM-${RUN}-MAN`;
    const c = await candidate({ status: "SUBMITTED", viaLink: false, employeeNumber: manual });
    const res = await call("POST", `/onboarding/${c.id}/decision`, hr.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
    });
    expect(res.status).toBe(200);
    const row = await prisma.employee.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.employeeNumber).toBe(manual);
  });
});
