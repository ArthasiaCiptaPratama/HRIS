import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { EmploymentCategory, ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { completeData } from "../../helpers/onboarding.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// ONB-D10 (W4a): profil isian per kelompok status. Eksternal (Outsourcing/Vendor) hanya Pribadi minimal,
// kontak darurat, dan KTP; bagian/dokumen lain ditolak 422. Regresi: status internal (tanpa kategori) tetap
// memakai aturan lama, termasuk karyawan existing yang sedang melengkapi data.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`pf${RUN.toLowerCase()}`);
const storage = createFakeStorage();
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: storage.storage,
  storagePathPrefix: `test/pf${RUN.toLowerCase()}/`,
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
const missingCodes = async (res: Response) =>
  ((await data(res)).missing as { section: string; field: string }[]).map(
    (m) => `${m.section}.${m.field}`,
  );

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Login;
const logins: Record<string, Login> = {};
const ids = { department: "", position: "", internal: "" };
const statusOf: Partial<Record<EmploymentCategory, string>> = {};
const createdStatuses: string[] = [];
const people: Record<string, string> = {};

// Kategori status unik (satu baris per kategori): pakai yang ada, buat bila DB kosong (CI).
async function statusFor(category: EmploymentCategory) {
  const found = await prisma.employmentStatus.findFirst({ where: { category } });
  if (found) return found.id;
  const created = await prisma.employmentStatus.create({
    data: { name: `${category} PF ${RUN}`, category },
  });
  createdStatuses.push(created.id);
  return created.id;
}

const region = {
  ktpVillage: "Baamang",
  ktpDistrict: "Baamang",
  ktpCity: "Kotawaringin Timur",
  ktpProvince: "Kalimantan Tengah",
  domicileVillage: "Baamang",
  domicileDistrict: "Baamang",
  domicileCity: "Kotawaringin Timur",
  domicileProvince: "Kalimantan Tengah",
};

/** Data minimal eksternal: tanpa agama/status nikah/rekening/keluarga/pendidikan, dokumen KTP saja. */
async function externalData(employeeId: string, accountId: string) {
  await prisma.employee.update({
    where: { id: employeeId },
    data: {
      gender: "MALE",
      phoneNumber: "081234567891",
      emergencyContactName: "Sari",
      emergencyContactRelationship: "Istri",
      emergencyPhone: "081298765433",
      photoPath: `employees/${employeeId}/photo.jpg`,
      personal: {
        create: {
          birthPlace: "Sampit",
          birthDate: new Date("1995-03-04T00:00:00.000Z"),
          ktpNumber: `62${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 1e6)
            .toString()
            .padStart(6, "0")}`,
          ktpAddress: "Jl. Contoh 2",
          domicileAddress: "Jl. Contoh 2",
          ...region,
        },
      },
      documents: {
        create: {
          type: "KTP",
          storagePath: `employees/${employeeId}/documents/KTP.pdf`,
          mimeType: "application/pdf",
          sizeBytes: 1000,
          uploadedBy: accountId,
          documentType: { connect: { legacyType: "KTP" } },
        },
      },
    },
  });
}

async function person(
  key: string,
  statusId: string,
  onboardingStatus: "FILLING" | "SUBMITTED" | "APPROVED",
) {
  const id = (
    await prisma.employee.create({
      data: {
        companyId: await acpCompanyId(),
        joinDate: new Date("2026-12-01T00:00:00.000Z"),
        employmentStatusId: statusId,
        positionId: ids.position,
        employeeNumber: `PF-${RUN}-${key}`,
        fullName: `Calon ${key} ${RUN}`,
        personalEmail: `pf-${RUN.toLowerCase()}-${key}@example.test`,
        onboardingStatus,
        // Karyawan existing yang diundang melengkapi data (mode lengkapi).
        ...(onboardingStatus === "APPROVED"
          ? { completionRequired: true, identityVerifiedAt: new Date() }
          : { onboardingWorkCheckedAt: new Date() }),
      },
    })
  ).id;
  people[key] = id;
  logins[key] = await auth.loginAs("EMPLOYEE", { employeeId: id });
  return id;
}

beforeAll(async () => {
  ids.department = (await prisma.department.create({ data: { name: `Dept PF ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab PF ${RUN}`, departmentId: ids.department } })
  ).id;
  // Status tanpa kategori = profil INTERNAL.
  ids.internal = (await prisma.employmentStatus.create({ data: { name: `Status PF ${RUN}` } })).id;
  createdStatuses.push(ids.internal);
  statusOf.OUTSOURCING = await statusFor("OUTSOURCING");
  statusOf.VENDOR = await statusFor("VENDOR");

  await person("extFilling", statusOf.OUTSOURCING, "FILLING");
  await externalData(people.extFilling as string, logins.extFilling?.account.id as string);
  await person("extEmpty", statusOf.OUTSOURCING, "FILLING");
  await person("extSubmitted", statusOf.OUTSOURCING, "SUBMITTED");
  await externalData(people.extSubmitted as string, logins.extSubmitted?.account.id as string);
  await person("extSwitch", statusOf.OUTSOURCING, "SUBMITTED");
  await externalData(people.extSwitch as string, logins.extSwitch?.account.id as string);
  await person("vendorExisting", statusOf.VENDOR, "APPROVED");
  await person("intFilling", ids.internal, "FILLING");
  await completeData(people.intFilling as string, logins.intFilling?.account.id as string);
  await person("intExisting", ids.internal, "APPROVED");
  sa = await auth.loginAs("SUPER_ADMIN");
});

afterAll(async () => {
  await prisma.notification.deleteMany({
    where: { type: { startsWith: "employee.onboarding_" }, body: { contains: RUN } },
  });
  await auth.cleanup();
  await prisma.auditLog.deleteMany({ where: { entityId: { in: Object.values(people) } } });
  await prisma.employee.deleteMany({ where: { employeeNumber: { startsWith: `PF-${RUN}-` } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.deleteMany({ where: { id: { in: createdStatuses } } });
  await disconnectPrisma();
});

describe("calon eksternal (Outsourcing)", () => {
  test("profil EXTERNAL, data minimal lengkap untuk dikirim", async () => {
    const res = await call("GET", "/onboarding/me", logins.extFilling?.headers as Headers);
    expect(res.status).toBe(200);
    const body = await data(res);
    expect(body.profile).toBe("EXTERNAL");
    expect(body.missing).toEqual([]);
  });

  test("kekurangan hanya bagian profil eksternal", async () => {
    const codes = await missingCodes(
      await call("GET", "/onboarding/me", logins.extEmpty?.headers as Headers),
    );
    expect(codes).toContain("personal.ktpNumber");
    expect(codes).toContain("emergency.name");
    expect(codes).toContain("documents.KTP");
    for (const code of codes) expect(code).toMatch(/^(personal|emergency|documents)\./);
    expect(codes).not.toContain("personal.religion");
    expect(codes).not.toContain("emergency.address");
    expect(codes).not.toContain("documents.KK");
  });

  test.each([
    ["bank", { bankName: "BRI", accountNumber: "1", accountHolder: "Eko" }],
    ["family", { members: [] }],
    ["professional", { educations: [], workExperiences: [] }],
    ["credentials", { drivingLicenses: [], certifications: [] }],
  ])("simpan bagian %s → 422", async (section, body) => {
    const res = await call(
      "PUT",
      `/onboarding/me/${section}`,
      logins.extEmpty?.headers as Headers,
      body,
    );
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrorBody).error.details).toEqual([
      { path: "section", message: "SECTION_NOT_APPLICABLE" },
    ]);
  });

  test("unggah KK → 422, KTP → 200", async () => {
    const headers = logins.extEmpty?.headers as Headers;
    const kk = await call("POST", "/onboarding/me/documents/upload-url", headers, {
      type: "KK",
      contentType: "application/pdf",
    });
    expect(kk.status).toBe(422);
    const ktp = await call("POST", "/onboarding/me/documents/upload-url", headers, {
      type: "KTP",
      contentType: "application/pdf",
    });
    expect(ktp.status).toBe(200);
  });

  test("field yang tidak ditanyakan eksternal tidak disimpan", async () => {
    const headers = logins.extEmpty?.headers as Headers;
    const personal = await call("PUT", "/onboarding/me/personal", headers, {
      fullName: "Eko Contoh",
      religion: "ISLAM",
      npwpNumber: "123456789012345",
    });
    expect(personal.status).toBe(200);
    const emergency = await call("PUT", "/onboarding/me/emergency", headers, {
      name: "Sari",
      address: "Jl. Rahasia",
      contact2Name: "Budi",
      contact2Phone: "081211112222",
    });
    expect(emergency.status).toBe(200);
    const stored = await prisma.employee.findUniqueOrThrow({
      where: { id: people.extEmpty as string },
      include: { personal: true },
    });
    expect(stored.emergencyContactName).toBe("Sari");
    expect(stored.personal?.religion ?? null).toBeNull();
    expect(stored.personal?.npwpNumber ?? null).toBeNull();
    expect(stored.personal?.emergencyContactAddress ?? null).toBeNull();
    expect(stored.personal?.emergencyContact2Name ?? null).toBeNull();
  });

  test("kirim berhasil tanpa rekening/keluarga/pendidikan", async () => {
    const res = await call("POST", "/onboarding/me/submit", logins.extFilling?.headers as Headers);
    expect(res.status).toBe(200);
  });
});

describe("review eksternal", () => {
  test("Setujui data minimal eksternal → 200", async () => {
    const review = await call("GET", `/onboarding/${people.extSubmitted}`, sa.headers);
    expect((await data(review)).profile).toBe("EXTERNAL");
    const res = await call("POST", `/onboarding/${people.extSubmitted}/decision`, sa.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
    });
    expect(res.status).toBe(200);
  });

  test("HR mengganti status ke kelompok lain saat Setujui → 422 per field; sesama eksternal boleh", async () => {
    const res = await call("POST", `/onboarding/${people.extSwitch}/decision`, sa.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
      work: { employmentStatusId: ids.internal },
    });
    expect(res.status).toBe(422);
    const details = ((await res.json()) as ErrorBody).error.details as { path: string }[];
    expect(details.map((d) => d.path)).toEqual(["work.employmentStatusId"]);
    const vendor = await call("POST", `/onboarding/${people.extSwitch}/decision`, sa.headers, {
      decision: "APPROVED",
      ptkpStatus: "TK0",
      work: { employmentStatusId: statusOf.VENDOR },
    });
    expect(vendor.status).toBe(200);
  });
});

describe("karyawan existing Vendor yang sedang melengkapi data", () => {
  test("profil EXTERNAL; Rekening ditolak; kekurangan tanpa bagian internal", async () => {
    const headers = logins.vendorExisting?.headers as Headers;
    const me = await call("GET", "/onboarding/me", headers);
    expect(me.status).toBe(200);
    const body = await data(me);
    expect(body.profile).toBe("EXTERNAL");
    expect(body.mode).toBe("completion");
    for (const m of body.missing as { section: string }[])
      expect(["personal", "emergency", "documents"]).toContain(m.section);
    const bank = await call("PUT", "/onboarding/me/bank", headers, {
      bankName: "BRI",
      accountNumber: "1",
      accountHolder: "Eko",
    });
    expect(bank.status).toBe(422);
  });
});

describe("regresi INTERNAL (status tanpa kategori)", () => {
  test("calon internal: profil INTERNAL, rekening boleh disimpan, KK boleh diunggah", async () => {
    const headers = logins.intFilling?.headers as Headers;
    const me = await data(await call("GET", "/onboarding/me", headers));
    expect(me.profile).toBe("INTERNAL");
    const bank = await call("PUT", "/onboarding/me/bank", headers, {
      bankName: "BRI",
      accountNumber: "1234567890",
      accountHolder: "Ani",
    });
    expect(bank.status).toBe(200);
    const kk = await call("POST", "/onboarding/me/documents/upload-url", headers, {
      type: "KK",
      contentType: "application/pdf",
    });
    expect(kk.status).toBe(200);
  });

  test("karyawan existing internal: kekurangan tetap mencakup rekening & pendidikan", async () => {
    const res = await call("GET", "/onboarding/me", logins.intExisting?.headers as Headers);
    const body = await data(res);
    expect(body.profile).toBe("INTERNAL");
    const codes = (body.missing as { section: string; field: string }[]).map(
      (m) => `${m.section}.${m.field}`,
    );
    expect(codes).toEqual(
      expect.arrayContaining(["bank.bankName", "professional.education", "documents.KK"]),
    );
  });
});
