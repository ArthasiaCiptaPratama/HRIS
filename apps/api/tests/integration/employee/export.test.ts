import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";

const RUN = crypto.randomUUID().slice(0, 8);
const prisma = getPrisma();
const auth = createAuthFixture(`export-${RUN}`);
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
});
type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let sa: Login, hr: Login, granted: Login, manager: Login, employee: Login, personnel: Login;
let companyA = "",
  companyB = "",
  department = "",
  position = "",
  status = "",
  location = "",
  homebase = "";
let first = "",
  second = "",
  intern = "",
  headOffice = "",
  noLocation = "",
  internHo = "",
  hoLocation = "",
  internStatus = "",
  createdInternStatus = false;
const call = (headers: Record<string, string>, body: unknown) =>
  app.request("/api/v1/employees/export", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
// EMP-D14: bawaan = HO + Site (workbook terpisah). Test lama (semua karyawannya di lokasi non-HO)
// memakai satu kelompok Site supaya tata letak lama (sheet "Karyawan" dst.) tetap yang diuji.
const callSite = (headers: Record<string, string>, body: Record<string, unknown>) =>
  call(headers, { ...body, locationGroups: ["SITE"] });
const sheetNames = (workbook: string) =>
  [...workbook.matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]);
async function exported(res: Response) {
  expect(res.status).toBe(200);
  const { data } = (await res.json()) as {
    data: { rows: number; fileName: string; contentBase64: string };
  };
  const files = unzipSync(Buffer.from(data.contentBase64, "base64"));
  const xml = (path: string) => strFromU8(files[path] ?? new Uint8Array());
  return { ...data, xml };
}

beforeAll(async () => {
  companyA = await createTestCompany(`EA${RUN.slice(0, 5)}`, `Ekspor A ${RUN}`);
  companyB = await createTestCompany(`EB${RUN.slice(0, 5)}`, `Ekspor B ${RUN}`);
  department = (await prisma.department.create({ data: { name: `Ekspor ${RUN}` } })).id;
  position = (
    await prisma.position.create({
      data: { name: `Jabatan ${RUN}`, departmentId: department, level: "L4" },
    })
  ).id;
  status = (await prisma.employmentStatus.create({ data: { name: `Status ${RUN}` } })).id;
  location = (await prisma.workLocation.create({ data: { name: `Lokasi ${RUN}` } })).id;
  hoLocation = (
    await prisma.workLocation.create({ data: { name: `Lokasi HO ${RUN}`, isHeadOffice: true } })
  ).id;
  homebase = (await prisma.homebase.create({ data: { name: `Homebase ${RUN}` } })).id;
  const create = async (name: string, companyId: string, extra = {}) =>
    (
      await prisma.employee.create({
        data: {
          employeeNumber: `EX-${RUN}-${name}`,
          fullName: `Ekspor ${RUN} ${name}`,
          companyId,
          positionId: position,
          employmentStatusId: status,
          joinDate: new Date("2025-01-02"),
          workLocationId: location,
          homebaseId: homebase,
          ...extra,
        },
      })
    ).id;
  first = await create("A", companyA, { gender: "MALE" });
  second = await create("B", companyB);
  // EMP-D13: status kategori Magang unik per kategori → pakai yang ada atau buat (lalu dihapus).
  const existingIntern = await prisma.employmentStatus.findUnique({
    where: { category: "INTERNSHIP" },
  });
  internStatus =
    existingIntern?.id ??
    (
      await prisma.employmentStatus.create({
        data: { name: `Magang ${RUN}`, category: "INTERNSHIP" },
      })
    ).id;
  createdInternStatus = !existingIntern;
  intern = await create("Magang", companyA, { employmentStatusId: internStatus });
  // EMP-D14: HO di PT A, tanpa lokasi kerja & magang HO di PT B (test lama HR PT A memakai Site).
  headOffice = await create("HO", companyA, { workLocationId: hoLocation });
  noLocation = await create("TanpaLokasi", companyB, { workLocationId: null });
  internHo = await create("InternHO", companyB, {
    employmentStatusId: internStatus,
    workLocationId: hoLocation,
  });
  await create("Nonaktif", companyA, { isActive: false });
  await create("Calon", companyA, { onboardingStatus: "FILLING" });
  await prisma.employeePersonal.create({
    data: {
      employeeId: first,
      birthPlace: "Tempat Rahasia",
      birthDate: new Date("1990-01-02"),
      maritalStatus: "MARRIED",
      religion: "PROTESTANT",
      ptkpStatus: "TK0",
      drivingLicenseTypes: ["A_UMUM", "B1_UMUM"],
      bloodType: "AB+",
      nationality: "WNI",
    },
  });
  await prisma.employeeBankAccount.create({
    data: { employeeId: first, bankName: "Bank Uji", accountNumber: "0012345678" },
  });
  await prisma.familyMember.create({
    data: {
      employeeId: first,
      name: "Keluarga Rahasia",
      relationship: "CHILD",
      gender: "FEMALE",
      isDeceased: true,
    },
  });
  await prisma.familyMember.create({
    data: { employeeId: first, name: "Keluarga Lain", relationship: "SIBLING", isDeceased: false },
  });
  await prisma.education.create({
    data: { employeeId: first, schoolName: "Sekolah Uji", level: "SMA" },
  });
  await prisma.education.create({
    data: { employeeId: headOffice, schoolName: "Sekolah HO", level: "S1" },
  });
  await prisma.training.create({
    data: { employeeId: first, trainingField: "Pelatihan Uji", type: "EXTERNAL" },
  });
  await prisma.workExperience.create({
    data: { employeeId: first, companyName: "PT Lama", position: "Staf", startYear: 2020 },
  });
  await prisma.employmentHistory.create({
    data: {
      employeeId: first,
      changeType: "HIRED",
      movementType: "PROMOTION",
      effectiveDate: new Date("2025-01-02"),
      toStatusId: status,
      toPositionId: position,
    },
  });
  sa = await auth.loginAs("SUPER_ADMIN");
  hr = await auth.loginAs("HR_ADMIN", { companies: [companyA] });
  granted = await auth.loginAs("HR_ADMIN", {
    companies: [companyA, companyB],
    grants: [{ permission: "EMPLOYEE_PERSONAL_READ" }, { permission: "EMPLOYEE_BANK_READ" }],
  });
  manager = await auth.loginAs("MANAGER", { employeeId: first });
  employee = await auth.loginAs("EMPLOYEE", { employeeId: second });
  personnel = await auth.loginAs("HR_PERSONNEL", { companies: [companyA] });
});
afterAll(async () => {
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { fullName: { startsWith: `Ekspor ${RUN}` } } });
  await prisma.position.delete({ where: { id: position } });
  await prisma.department.delete({ where: { id: department } });
  await prisma.employmentStatus.delete({ where: { id: status } });
  if (createdInternStatus) await prisma.employmentStatus.delete({ where: { id: internStatus } });
  await prisma.workLocation.deleteMany({ where: { id: { in: [location, hoLocation] } } });
  await prisma.homebase.delete({ where: { id: homebase } });
  await prisma.company.deleteMany({ where: { id: { in: [companyA, companyB] } } });
  await disconnectPrisma();
});

// Runner CI yang lambat pernah menahan dua test pembuat file tepat di batas bawaan 5 dtk (CI #45928411548,
// lokal 30–80 ms); batas lebih longgar hanya untuk test yang membuat & membaca file, assertion tidak berubah.
const FILE_TIMEOUT = 20_000;

describe("POST /employees/export (EMP-D7)", () => {
  test(
    "SA memakai seluruh filter daftar, hanya aktif/disetujui; identitas selalu ikut dan tanggal Excel",
    async () => {
      const file = await exported(
        await callSite(sa.headers, {
          filter: {
            q: `Ekspor ${RUN}`,
            departmentId: department,
            workLocationId: location,
            homebaseId: homebase,
            statusId: status,
            positionId: position,
          },
          sections: [],
        }),
      );
      expect(file.rows).toBe(2);
      expect(file.fileName).toMatch(/^data-karyawan-.*\.xlsx$/);
      expect(file.xml("xl/workbook.xml")).toContain('name="Karyawan"');
      expect(file.xml("xl/workbook.xml")).not.toContain('name="Keluarga"');
      const main = file.xml("xl/worksheets/sheet1.xml");
      expect(main).toContain("NIP");
      expect(main).toContain("Homebase");
      expect(main.indexOf(`EX-${RUN}-A`)).toBeLessThan(main.indexOf(`EX-${RUN}-B`));
      expect(main).toContain("<v>45659</v>");
      expect(main).not.toContain("Tempat Rahasia");
      expect(main).not.toContain("Nomor rekening");
      expect(file.xml("docProps/core.xml")).toContain("Data Karyawan");
    },
    FILE_TIMEOUT,
  );
  test(
    "HR filter & employeeIds dibatasi PT; ID luar cakupan, nonaktif & calon tidak ikut",
    async () => {
      expect(
        (await exported(await callSite(hr.headers, { filter: { q: `Ekspor ${RUN}` } }))).rows,
      ).toBe(1);
      const file = await exported(
        await callSite(hr.headers, {
          employeeIds: [first, second],
          sections: ["identity", "contact"],
        }),
      );
      expect(file.rows).toBe(1);
      expect(file.xml("xl/worksheets/sheet1.xml")).not.toContain(`EX-${RUN}-B`);
      expect(file.xml("xl/worksheets/sheet1.xml")).toContain("Email kantor");
      expect(
        (await exported(await callSite(hr.headers, { filter: { companyId: companyB } }))).rows,
      ).toBe(0);
    },
    FILE_TIMEOUT,
  );
  test(
    "grant personal/bank mencakup semua PT yang ditugaskan; sheet berulang hanya bila dipilih",
    async () => {
      const file = await exported(
        await callSite(granted.headers, {
          employeeIds: [first, second],
          sections: [
            "personal",
            "bank",
            "family",
            "education",
            "training",
            "experience",
            "employment",
          ],
        }),
      );
      expect(file.rows).toBe(2);
      for (const name of [
        "Karyawan",
        "Keluarga",
        "Pendidikan",
        "Pelatihan",
        "Pengalaman Kerja",
        "Riwayat Jabatan",
      ])
        expect(file.xml("xl/workbook.xml")).toContain(`name="${name}"`);
      expect(file.xml("xl/worksheets/sheet1.xml")).toContain("0012345678");
      expect(file.xml("xl/worksheets/sheet1.xml")).toContain("Tempat Rahasia");
      expect(file.xml("xl/worksheets/sheet2.xml")).toContain("Keluarga Rahasia");
      expect(file.xml("xl/worksheets/sheet3.xml")).toContain("Sekolah Uji");
      expect(file.xml("xl/worksheets/sheet4.xml")).toContain("Pelatihan Uji");
      expect(file.xml("xl/worksheets/sheet5.xml")).toContain("PT Lama");
      expect(file.xml("xl/worksheets/sheet6.xml")).toContain(`Jabatan ${RUN}`);
      const justEducation = await exported(
        await callSite(sa.headers, { employeeIds: [first], sections: ["education"] }),
      );
      expect(justEducation.xml("xl/workbook.xml").match(/<sheet /g)).toHaveLength(2);
      expect(justEducation.xml("xl/workbook.xml")).not.toContain('name="Keluarga"');
    },
    FILE_TIMEOUT,
  );
  test(
    "nilai enum di Excel memakai label Indonesia, nilai tanpa peta tetap utuh",
    async () => {
      const file = await exported(
        await callSite(sa.headers, {
          employeeIds: [first, second],
          sections: ["personal", "family", "education", "training", "employment"],
        }),
      );
      const values = (sheet: number) =>
        [...file.xml(`xl/worksheets/sheet${sheet}.xml`).matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(
          (match) => match[1],
        );
      const main = values(1);
      for (const label of [
        "Laki-laki",
        "L4 · Superintendent",
        "Menikah",
        "Kristen Protestan",
        "TK/0",
        "A Umum, B1 Umum",
        "AB+",
        "WNI",
      ])
        expect(main).toContain(label);
      for (const code of ["MALE", "L4", "MARRIED", "PROTESTANT", "TK0", "A_UMUM, B1_UMUM"])
        expect(main).not.toContain(code);
      const family = values(2);
      for (const label of ["Anak", "Saudara kandung", "Perempuan", "Ya", "Tidak"])
        expect(family).toContain(label);
      for (const code of ["CHILD", "SIBLING", "FEMALE", "true", "false"])
        expect(family).not.toContain(code);
      expect(values(3)).toContain("SMA/SMK");
      expect(values(3)).not.toContain("SMA");
      expect(values(4)).toContain("Eksternal");
      expect(values(4)).not.toContain("EXTERNAL");
      expect(values(5)).toContain("Mulai bekerja");
      expect(values(5)).not.toContain("HIRED");
      expect(values(5)).toContain("Promosi");
      expect(values(5)).not.toContain("PROMOTION");
    },
    FILE_TIMEOUT,
  );
  test(
    "EMP-D11 saklar mati: baris milik HR yang belum verifikasi identitas dilewati, ekspor tetap jalan",
    async () => {
      const own = (
        await prisma.employee.create({
          data: {
            employeeNumber: `EX-${RUN}-HRSELF`,
            fullName: `Ekspor ${RUN} HR sendiri`,
            companyId: companyA,
            positionId: position,
            employmentStatusId: status,
            joinDate: new Date("2025-01-02"),
            // EMP-D14: di HO, supaya terbukti dilewati walau ekspor berisi dua kelompok.
            workLocationId: hoLocation,
            completionRequired: true,
            personal: { create: { birthDate: new Date("1991-02-03T00:00:00.000Z") } },
          },
        })
      ).id;
      const hrSelf = await auth.loginAs("HR_ADMIN", {
        employeeId: own,
        companies: [companyA],
        grants: [{ permission: "EMPLOYEE_PERSONAL_READ" }, { permission: "EMPLOYEE_BANK_READ" }],
      });
      const previous = process.env.ONBOARDING_IDENTITY_LOCK;
      process.env.ONBOARDING_IDENTITY_LOCK = "off";
      try {
        const file = await exported(
          await call(hrSelf.headers, {
            employeeIds: [first, own],
            sections: ["personal", "bank"],
          }),
        );
        expect(file.rows).toBe(1);
        expect(sheetNames(file.xml("xl/workbook.xml"))).toEqual(["Karyawan HO", "Karyawan Site"]);
        for (const sheet of [1, 2])
          expect(file.xml(`xl/worksheets/sheet${sheet}.xml`)).not.toContain("HR sendiri");
        expect(file.xml("xl/worksheets/sheet1.xml")).toContain("Tidak ada karyawan Head Office");
        expect(file.xml("xl/worksheets/sheet2.xml")).toContain(`EX-${RUN}-A`);
      } finally {
        if (previous === undefined) delete process.env.ONBOARDING_IDENTITY_LOCK;
        else process.env.ONBOARDING_IDENTITY_LOCK = previous;
      }
    },
    FILE_TIMEOUT,
  );
  test.each(["personal", "bank", "family"])("HR tanpa grant %s → 403", async (section) => {
    const res = await call(hr.headers, { employeeIds: [first], sections: [section] });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("izin baca");
  });
  test("MANAGER, EMPLOYEE, HR_PERSONNEL → 403; tanpa token → 401", async () => {
    for (const login of [manager, employee, personnel])
      expect((await call(login.headers, { employeeIds: [first] })).status).toBe(403);
    expect((await call({}, { filter: {} })).status).toBe(401);
  });
  test.each([
    {},
    { filter: {}, employeeIds: ["bad"] },
    { filter: {}, employeeIds: [crypto.randomUUID()] },
    { employeeIds: [] },
    { employeeIds: ["bad"] },
    { filter: { active: false } },
    { filter: { page: 1 } },
    { filter: {}, sections: ["secret"] },
    { employeeIds: Array.from({ length: 5001 }, () => crypto.randomUUID()) },
    { filter: {}, population: "MAGANG" },
    { filter: {}, locationGroups: [] },
    { filter: {}, locationGroups: ["SITE", "SITE"] },
    { employeeIds: [crypto.randomUUID()], locationGroups: ["HO"] },
  ])("body salah → 400 (%j)", async (body) => {
    expect((await call(sa.headers, body)).status).toBe(400);
  });
  test(
    "audit hanya metadata tanpa nilai data atau ID karyawan",
    async () => {
      const requestId = crypto.randomUUID();
      await exported(
        await callSite(
          { ...sa.headers, "X-Request-Id": requestId },
          { employeeIds: [first], sections: ["personal", "bank"] },
        ),
      );
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { requestId, action: "employee.export" },
      });
      expect(audit.entityType).toBe("employee");
      expect(audit.after).toEqual({
        population: "EMPLOYEE",
        locationGroups: ["SITE"],
        employeeIdsCount: 1,
        sections: ["identity", "personal", "bank"],
        rows: 1,
      });
      const text = JSON.stringify(audit.after);
      for (const value of [first, "Tempat Rahasia", "0012345678", `Ekspor ${RUN} A`])
        expect(text).not.toContain(value);
    },
    FILE_TIMEOUT,
  );
  test("hasil filter >5000 → 422 sebelum membaca relasi (batas global, bukan per kelompok)", async () => {
    // EMP-D14: 2.500 HO + 2.501 Site — tiap kelompok di bawah batas, gabungannya di atas.
    await prisma.employee.createMany({
      data: Array.from({ length: 5001 }, (_, n) => ({
        fullName: `Ekspor ${RUN} Limit ${n}`,
        companyId: companyA,
        workLocationId: n < 2500 ? hoLocation : null,
        positionId: position,
        employmentStatusId: status,
        joinDate: new Date("2025-01-02"),
      })),
    });
    try {
      const res = await call(sa.headers, {
        filter: { q: `Ekspor ${RUN} Limit` },
        locationGroups: ["HEAD_OFFICE", "SITE"],
      });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain("persempit filter");
    } finally {
      await prisma.employee.deleteMany({
        where: { fullName: { startsWith: `Ekspor ${RUN} Limit` } },
      });
    }
  }, 30000);
});

describe("EMP-D13: ekspor karyawan aktif vs ekspor magang", () => {
  const rowsOf = async (res: Response) => {
    const file = await exported(res);
    return { ...file, main: file.xml("xl/worksheets/sheet1.xml") };
  };
  test(
    "EMPLOYEE (bawaan): magang tidak ikut di mode filter maupun employeeIds",
    async () => {
      const byFilter = await rowsOf(await callSite(sa.headers, { filter: { q: `Ekspor ${RUN}` } }));
      // A & B (+ baris HR sendiri dari test EMP-D11 bila sudah dibuat), tanpa magang.
      expect(byFilter.main).toContain(`EX-${RUN}-A`);
      expect(byFilter.main).toContain(`EX-${RUN}-B`);
      expect(byFilter.main).not.toContain(`EX-${RUN}-Magang`);
      const explicit = await rowsOf(
        await callSite(sa.headers, { population: "EMPLOYEE", employeeIds: [first, intern] }),
      );
      expect(explicit.rows).toBe(1);
      expect(explicit.main).not.toContain(`EX-${RUN}-Magang`);
      expect(explicit.fileName).toMatch(/^data-karyawan-.*\.xlsx$/);
      // ID magang dari klien tidak dipercaya: hasil 0 baris, bukan error.
      expect((await rowsOf(await callSite(hr.headers, { employeeIds: [intern] }))).rows).toBe(0);
    },
    FILE_TIMEOUT,
  );
  test(
    "EMPLOYEE + filter kategori/grup Magang → 0 baris",
    async () => {
      for (const filter of [
        { q: `Ekspor ${RUN}`, category: "INTERNSHIP" },
        { q: `Ekspor ${RUN}`, group: "INTERNSHIP" },
        { q: `Ekspor ${RUN}`, excludeInternship: "false" },
      ]) {
        const file = await rowsOf(await callSite(sa.headers, { filter }));
        expect(file.main).not.toContain(`EX-${RUN}-Magang`);
        if (filter.category || filter.group) expect(file.rows).toBe(0);
      }
    },
    FILE_TIMEOUT,
  );
  test(
    "INTERNSHIP: hanya magang (filter & employeeIds), nama file data-magang, audit mencatat populasi",
    async () => {
      const requestId = crypto.randomUUID();
      const byFilter = await rowsOf(
        await callSite(
          { ...sa.headers, "X-Request-Id": requestId },
          { population: "INTERNSHIP", filter: { q: `Ekspor ${RUN}` } },
        ),
      );
      expect(byFilter.rows).toBe(1);
      expect(byFilter.main).toContain(`EX-${RUN}-Magang`);
      expect(byFilter.main).not.toContain(`EX-${RUN}-A`);
      expect(byFilter.fileName).toMatch(/^data-magang-site-\d{4}-\d{2}-\d{2}\.xlsx$/);
      expect(byFilter.xml("docProps/core.xml")).toContain("Data Magang");
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { requestId, action: "employee.export" },
      });
      expect((audit.after as { population?: string }).population).toBe("INTERNSHIP");

      const byIds = await rowsOf(
        await callSite(sa.headers, {
          population: "INTERNSHIP",
          employeeIds: [first, second, intern],
        }),
      );
      expect(byIds.rows).toBe(1);
      expect(byIds.main).toContain(`EX-${RUN}-Magang`);
      // Cakupan PT tetap: HR PT A melihat magang PT A; grup lain → 0 baris.
      expect(
        (await rowsOf(await callSite(hr.headers, { population: "INTERNSHIP", filter: {} }))).main,
      ).toContain(`EX-${RUN}-Magang`);
      expect(
        (
          await rowsOf(
            await callSite(sa.headers, {
              population: "INTERNSHIP",
              filter: { q: `Ekspor ${RUN}`, group: "INTERNAL" },
            }),
          )
        ).rows,
      ).toBe(0);
    },
    FILE_TIMEOUT,
  );
});

describe("EMP-D14: ekspor dikelompokkan Head Office / Site dari lokasi kerja saat ini", () => {
  const values = (xml: string) =>
    [...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => match[1] ?? "");
  const nip = (name: string) => `EX-${RUN}-${name}`;
  test(
    "hanya HEAD_OFFICE: sheet lama berjudul Head Office, baris non-HO tidak ikut, nama file berkelompok",
    async () => {
      const requestId = crypto.randomUUID();
      const file = await exported(
        await call(
          { ...sa.headers, "X-Request-Id": requestId },
          {
            // Tanpa baris "HR sendiri" (HO) dari test EMP-D11.
            filter: { q: `Ekspor ${RUN} HO` },
            sections: ["education"],
            locationGroups: ["HEAD_OFFICE"],
          },
        ),
      );
      expect(file.rows).toBe(1);
      expect(sheetNames(file.xml("xl/workbook.xml"))).toEqual(["Karyawan", "Pendidikan"]);
      const main = values(file.xml("xl/worksheets/sheet1.xml"));
      expect(main).toContain("Data Karyawan — Head Office");
      expect(main).toContain(nip("HO"));
      for (const other of ["A", "B", "TanpaLokasi"]) expect(main).not.toContain(nip(other));
      const education = values(file.xml("xl/worksheets/sheet2.xml"));
      expect(education).toContain("Pendidikan — Head Office");
      expect(education).toContain("Sekolah HO");
      expect(education).not.toContain("Sekolah Uji");
      expect(file.fileName).toMatch(/^data-karyawan-head-office-\d{4}-\d{2}-\d{2}\.xlsx$/);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { requestId, action: "employee.export" },
      });
      expect((audit.after as { locationGroups?: string[] }).locationGroups).toEqual([
        "HEAD_OFFICE",
      ]);
    },
    FILE_TIMEOUT,
  );
  test(
    "hanya SITE: lokasi non-HO & tanpa lokasi kerja ikut, HO tidak",
    async () => {
      const file = await exported(
        await call(sa.headers, {
          employeeIds: [first, headOffice, noLocation],
          locationGroups: ["SITE"],
        }),
      );
      expect(file.rows).toBe(2);
      expect(sheetNames(file.xml("xl/workbook.xml"))).toEqual(["Karyawan"]);
      const main = values(file.xml("xl/worksheets/sheet1.xml"));
      expect(main).toContain("Data Karyawan — Site");
      expect(main).toContain(nip("A"));
      expect(main).toContain(nip("TanpaLokasi"));
      expect(main).not.toContain(nip("HO"));
      expect(file.fileName).toMatch(/^data-karyawan-site-\d{4}-\d{2}-\d{2}\.xlsx$/);
    },
    FILE_TIMEOUT,
  );
  test(
    "bawaan (dua kelompok): satu file, semua sheet HO lalu Site, baris tidak tercampur; audit mencatat kelompok",
    async () => {
      const requestId = crypto.randomUUID();
      const file = await exported(
        await call(
          { ...sa.headers, "X-Request-Id": requestId },
          { filter: { q: `Ekspor ${RUN}` }, sections: ["education"] },
        ),
      );
      expect(sheetNames(file.xml("xl/workbook.xml"))).toEqual([
        "Karyawan HO",
        "Pendidikan HO",
        "Karyawan Site",
        "Pendidikan Site",
      ]);
      expect(file.fileName).toMatch(/^data-karyawan-\d{4}-\d{2}-\d{2}\.xlsx$/);
      const [hoMain, hoEdu, siteMain, siteEdu] = [1, 2, 3, 4].map((n) =>
        values(file.xml(`xl/worksheets/sheet${n}.xml`)),
      );
      expect(hoMain).toContain("Data Karyawan — Head Office");
      expect(hoMain).toContain(nip("HO"));
      for (const other of ["A", "B", "TanpaLokasi"]) expect(hoMain).not.toContain(nip(other));
      expect(siteMain).toContain("Data Karyawan — Site");
      for (const name of ["A", "B", "TanpaLokasi"]) expect(siteMain).toContain(nip(name));
      expect(siteMain).not.toContain(nip("HO"));
      expect(hoEdu).toContain("Sekolah HO");
      expect(hoEdu).not.toContain("Sekolah Uji");
      expect(siteEdu).toContain("Sekolah Uji");
      expect(siteEdu).not.toContain("Sekolah HO");
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { requestId, action: "employee.export" },
      });
      expect((audit.after as { locationGroups?: string[] }).locationGroups).toEqual([
        "HEAD_OFFICE",
        "SITE",
      ]);
      // Urutan kiriman klien tidak mengubah urutan sheet (HO selalu dulu).
      const reversed = await exported(
        await call(sa.headers, {
          employeeIds: [first, headOffice],
          locationGroups: ["SITE", "HEAD_OFFICE"],
        }),
      );
      expect(reversed.rows).toBe(2);
      expect(sheetNames(reversed.xml("xl/workbook.xml"))).toEqual(["Karyawan HO", "Karyawan Site"]);
    },
    FILE_TIMEOUT,
  );
  test(
    "kelompok tanpa karyawan tetap punya set sheet lengkap (header saja) + baris keterangan",
    async () => {
      const file = await exported(
        await call(sa.headers, { employeeIds: [first], sections: ["family"] }),
      );
      expect(file.rows).toBe(1);
      expect(sheetNames(file.xml("xl/workbook.xml"))).toEqual([
        "Karyawan HO",
        "Keluarga HO",
        "Karyawan Site",
        "Keluarga Site",
      ]);
      const hoMain = values(file.xml("xl/worksheets/sheet1.xml"));
      expect(hoMain).toContain("Tidak ada karyawan Head Office pada pilihan ini.");
      expect(hoMain).toContain("NIP");
      expect(hoMain).not.toContain(nip("A"));
      expect(values(file.xml("xl/worksheets/sheet2.xml"))).not.toContain("Keluarga Rahasia");
      expect(values(file.xml("xl/worksheets/sheet4.xml"))).toContain("Keluarga Rahasia");
      expect(values(file.xml("xl/worksheets/sheet3.xml"))).not.toContain(
        "Tidak ada karyawan Site pada pilihan ini.",
      );
    },
    FILE_TIMEOUT,
  );
  test(
    "INTERNSHIP ikut dikelompokkan: magang HO vs magang Site, judul & nama file Data Magang",
    async () => {
      const both = await exported(
        await call(sa.headers, { population: "INTERNSHIP", filter: { q: `Ekspor ${RUN}` } }),
      );
      expect(both.rows).toBe(2);
      expect(sheetNames(both.xml("xl/workbook.xml"))).toEqual(["Karyawan HO", "Karyawan Site"]);
      const ho = values(both.xml("xl/worksheets/sheet1.xml"));
      const site = values(both.xml("xl/worksheets/sheet2.xml"));
      expect(ho).toContain("Data Magang — Head Office");
      expect(ho).toContain(nip("InternHO"));
      expect(ho).not.toContain(nip("Magang"));
      expect(site).toContain("Data Magang — Site");
      expect(site).toContain(nip("Magang"));
      expect(site).not.toContain(nip("InternHO"));
      const hoOnly = await exported(
        await call(sa.headers, {
          population: "INTERNSHIP",
          employeeIds: [intern, internHo, headOffice],
          locationGroups: ["HEAD_OFFICE"],
        }),
      );
      expect(hoOnly.rows).toBe(1);
      expect(hoOnly.fileName).toMatch(/^data-magang-head-office-\d{4}-\d{2}-\d{2}\.xlsx$/);
      expect(values(hoOnly.xml("xl/worksheets/sheet1.xml"))).toContain(nip("InternHO"));
    },
    FILE_TIMEOUT,
  );
});
