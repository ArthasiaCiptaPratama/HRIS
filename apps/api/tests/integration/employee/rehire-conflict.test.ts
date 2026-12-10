import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { ConflictError } from "../../../src/core/errors.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { rethrowUnique } from "../../../src/modules/employee/employee.service.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";

const RUN = crypto.randomUUID().slice(0, 8);
const prisma = getPrisma();
const auth = createAuthFixture(`rehire-${RUN}`);
const fake = createFakeAuthAdmin();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: fake.admin,
  appUrl: "http://localhost:5173",
});
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const ids = {
  companyA: "",
  companyB: "",
  department: "",
  position: "",
  status: "",
  target: "",
  hoLocation: "",
};
let hr: Awaited<ReturnType<typeof auth.loginAs>>;
let hrBoth: Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Awaited<ReturnType<typeof auth.loginAs>>;
const prefix = `R${RUN.slice(0, 5)}`;
let ownerSequence = 0;

async function owner(field: string, active: boolean, companyId: string) {
  const suffix = `${field}-${active ? "active" : companyId === ids.companyA ? "same" : "other"}-${++ownerSequence}`;
  const employeeNumber = `${prefix}-${field.slice(0, 2)}-${ownerSequence}`;
  const row = await prisma.employee.create({
    data: {
      companyId,
      employeeNumber,
      fullName: `Pemilik rahasia ${suffix}`,
      workEmail: field === "workEmail" ? `${suffix.toLowerCase()}@example.test` : null,
      personalEmail: field === "personalEmail" ? `${suffix.toLowerCase()}@example.test` : null,
      joinDate: new Date("2024-01-02T00:00:00.000Z"),
      employmentStatusId: ids.status,
      positionId: ids.position,
      isActive: active,
    },
  });
  if (field === "ktpNumber") {
    const ktpNumber = `9${String(Date.now()).slice(-10)}${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`;
    await prisma.employeePersonal.create({
      data: { employeeId: row.id, ktpNumber },
    });
  }
  const value =
    field === "employeeNumber"
      ? employeeNumber
      : field === "workEmail" || field === "personalEmail"
        ? `${suffix.toLowerCase()}@example.test`
        : (await prisma.employeePersonal.findUniqueOrThrow({ where: { employeeId: row.id } }))
            .ktpNumber;
  if (!value) throw new Error("Fixture identity value was not created.");
  return {
    id: row.id,
    employeeNumber,
    companyId,
    value,
    fullName: row.fullName,
  };
}

function createBody(field: string, value: string, n: number) {
  const body: Record<string, unknown> = {
    employeeNumber: `${prefix}-a-${n}`,
    fullName: `Kandidat ${n}`,
    joinDate: "2026-09-01",
    companyId: ids.companyA,
    employmentStatusId: ids.status,
    positionId: ids.position,
  };
  if (field === "employeeNumber") body.employeeNumber = value;
  if (field === "workEmail") body.workEmail = value;
  if (field === "ktpNumber" || field === "personalEmail") {
    body.profile = {
      personal: {
        ...(field === "ktpNumber" ? { ktpNumber: value } : { personalEmail: value }),
      },
    };
  }
  return body;
}

async function expectSafeConflict(
  res: Response,
  expectedMessage: string,
  sensitive: string[],
  context: string,
) {
  if (res.status !== 409) throw new Error(`Expected conflict for ${context}, got ${res.status}.`);
  expect(res.status).toBe(409);
  const json = (await res.json()) as ErrorBody;
  expect(json.error.message).toBe(expectedMessage);
  const serialized = JSON.stringify(json);
  for (const value of sensitive) if (value) expect(serialized).not.toContain(value);
}

beforeAll(async () => {
  ids.companyA = await createTestCompany(`RA${RUN.slice(0, 5)}`, `PT A ${RUN}`);
  ids.companyB = await createTestCompany(`RB${RUN.slice(0, 5)}`, `PT B ${RUN}`);
  ids.department = (await prisma.department.create({ data: { name: `Dept ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Pos ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status ${RUN}` } })).id;
  hr = await auth.loginAs("HR_ADMIN", {
    companies: [ids.companyA],
    grants: [{ permission: "EMPLOYEE_PERSONAL_WRITE" }],
  });
  hrBoth = await auth.loginAs("HR_ADMIN", { companies: [ids.companyA, ids.companyB] });
  sa = await auth.loginAs("SUPER_ADMIN");
  ids.hoLocation = (
    await prisma.workLocation.create({ data: { name: `HO ${RUN}`, isHeadOffice: true } })
  ).id;
  const target = await prisma.employee.create({
    data: {
      companyId: ids.companyA,
      employeeNumber: `${prefix}-target`,
      fullName: `Target ${RUN}`,
      joinDate: new Date("2024-01-02T00:00:00.000Z"),
      employmentStatusId: ids.status,
      positionId: ids.position,
    },
  });
  ids.target = target.id;
});

afterAll(async () => {
  const rows = await prisma.employee.findMany({
    where: { employeeNumber: { startsWith: `${prefix}-` } },
    select: { id: true },
  });
  const employeeIds = rows.map((row) => row.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: employeeIds } } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.workLocation.delete({ where: { id: ids.hoLocation } });
  await prisma.company.deleteMany({ where: { id: { in: [ids.companyA, ids.companyB] } } });
  await disconnectPrisma();
});

describe("409 unique conflict for inactive employee identities", () => {
  const fields = ["ktpNumber", "employeeNumber", "workEmail", "personalEmail"] as const;
  const labels = {
    ktpNumber: "NIK KTP",
    employeeNumber: "NIP",
    workEmail: "Email kantor",
    personalEmail: "Email pribadi",
  } as const;

  test("active owner keeps legacy message; inactive owner explains same or other PT without disclosure", async () => {
    let attempt = 0;
    for (const field of fields) {
      for (const ownerCase of [
        {
          active: true,
          companyId: ids.companyA,
          phrase:
            field === "employeeNumber"
              ? "NIP sudah dipakai."
              : `${labels[field]} sudah dipakai karyawan lain.`,
        },
        {
          active: false,
          companyId: ids.companyA,
          phrase: `${labels[field]} ini milik karyawan nonaktif di PT ini. Data orang yang sama dipakai ulang, bukan dibuat baru: aktifkan kembali data lamanya (HR PT ini atau Super Admin).`,
        },
        {
          active: false,
          companyId: ids.companyB,
          phrase: `${labels[field]} ini milik karyawan nonaktif di PT lain. Minta Super Admin mengaktifkan kembali / memindahkan data lamanya ke PT ini.`,
        },
      ]) {
        const existing = await owner(field, ownerCase.active, ownerCase.companyId);
        const res = await call(
          "POST",
          "/employees",
          hr.headers,
          createBody(field, existing.value, ++attempt),
        );
        await expectSafeConflict(
          res,
          ownerCase.phrase,
          [existing.id, existing.fullName, existing.employeeNumber, existing.companyId],
          `${field}/${ownerCase.active ? "active" : ownerCase.companyId === ids.companyA ? "same PT" : "other PT"}`,
        );
      }
    }
  });

  test("profile update reports inactive same-PT personal email conflict safely", async () => {
    const existing = await owner("personalEmail", false, ids.companyA);
    const res = await call("PATCH", `/employees/${ids.target}/profile`, hr.headers, {
      personal: { personalEmail: existing.value },
    });
    await expectSafeConflict(
      res,
      "Email pribadi ini milik karyawan nonaktif di PT ini. Data orang yang sama dipakai ulang, bukan dibuat baru: aktifkan kembali data lamanya (HR PT ini atau Super Admin).",
      [existing.id, existing.fullName, existing.employeeNumber, existing.companyId],
      "profile update personalEmail",
    );
  });

  test("PT ini / PT lain mengikuti PT tujuan, bukan cakupan aktor (SA & HR multi-PT)", async () => {
    let n = 900;
    for (const actor of [sa, hrBoth]) {
      const other = await owner("employeeNumber", false, ids.companyB);
      await expectSafeConflict(
        await call(
          "POST",
          "/employees",
          actor.headers,
          createBody("employeeNumber", other.value, ++n),
        ),
        "NIP ini milik karyawan nonaktif di PT lain. Minta Super Admin mengaktifkan kembali / memindahkan data lamanya ke PT ini.",
        [other.id, other.fullName, other.companyId],
        "multi-PT other",
      );
      const same = await owner("employeeNumber", false, ids.companyA);
      await expectSafeConflict(
        await call(
          "POST",
          "/employees",
          actor.headers,
          createBody("employeeNumber", same.value, ++n),
        ),
        "NIP ini milik karyawan nonaktif di PT ini. Data orang yang sama dipakai ulang, bukan dibuat baru: aktifkan kembali data lamanya (HR PT ini atau Super Admin).",
        [same.id, same.fullName, same.companyId],
        "multi-PT same",
      );
    }
  });

  test("pemilik nonaktif tersembunyi dari HR (IAM-D3 Head Office) → pesan umum", async () => {
    const hidden = await owner("employeeNumber", false, ids.companyA);
    await prisma.employee.update({
      where: { id: hidden.id },
      data: { workLocationId: ids.hoLocation },
    });
    const restricted = await auth.loginAs("HR_ADMIN", { companies: [ids.companyA] });
    await prisma.account.update({
      where: { id: restricted.account.id },
      data: { restrictHeadOffice: true },
    });
    await expectSafeConflict(
      await call(
        "POST",
        "/employees",
        restricted.headers,
        createBody("employeeNumber", hidden.value, 950),
      ),
      "NIP sudah dipakai.",
      [hidden.id, hidden.fullName, hidden.companyId],
      "hidden owner",
    );
  });

  test("target unik tak dikenal → pesan umum; pemilik = karyawan yang diubah → bukan 'nonaktif'", async () => {
    const actor = {
      accountId: "x",
      authUserId: "x",
      email: "x@example.test",
      role: "SUPER_ADMIN" as const,
      employeeId: null,
      isPrimarySuperAdmin: false,
      grants: new Set<never>(),
      companyIds: null,
    };
    const unknown = rethrowUnique(
      { code: "P2002", meta: { target: ["some_other_key"] } },
      { actor, companyId: ids.companyA, values: {} },
    );
    await expect(unknown).rejects.toBeInstanceOf(ConflictError);
    await expect(unknown).rejects.toThrow("Data sudah dipakai data lain.");
    const self = await owner("employeeNumber", false, ids.companyA);
    await expect(
      rethrowUnique(
        { code: "P2002", meta: { target: ["employee_number"] } },
        {
          actor,
          selfId: self.id,
          companyId: ids.companyA,
          values: { employeeNumber: self.value },
        },
      ),
    ).rejects.toThrow("NIP sudah dipakai.");
    // Kontrol: tanpa selfId, pemilik yang sama dilaporkan nonaktif di PT ini.
    await expect(
      rethrowUnique(
        { code: "P2002", meta: { target: ["employee_number"] } },
        { actor, companyId: ids.companyA, values: { employeeNumber: self.value } },
      ),
    ).rejects.toThrow("NIP ini milik karyawan nonaktif di PT ini.");
  });
});
