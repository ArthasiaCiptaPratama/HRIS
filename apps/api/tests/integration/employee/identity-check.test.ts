import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type ErrorBody, IDENTITY_CHECK_MAX_ATTEMPTS } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// EMP-D11 (audit PM T7): karyawan existing yang diundang (APPROVED + completion_required) dikunci ke
// wizard dan data sensitifnya disembunyikan sampai ia mengetik ulang NIP atau tanggal lahir. Gagal
// dibatasi & diaudit tanpa nilai; HR PT dalam cakupan membuka kunci.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`idc${RUN.toLowerCase()}`);
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: createFakeStorage().storage,
  storagePathPrefix: `test/idc${RUN.toLowerCase()}/`,
});

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const error = async (res: Response) => ((await res.json()) as ErrorBody).error;
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const data = async (res: Response) => ((await res.json()) as { data: any }).data;

type Login = Awaited<ReturnType<typeof auth.loginAs>>;
let invited: Login;
let noRef: Login;
let candidate: Login;
let hr: Login;
let hrOther: Login;
let sa: Login;
const NIP = `ID-${RUN}-1`;
const KTP = "6271019901000777";
const ACCOUNT_NO = "9988776655";
const ids = {
  department: "",
  position: "",
  status: "",
  other: "",
  invited: "",
  noRef: "",
  candidate: "",
};

beforeAll(async () => {
  const acp = await acpCompanyId();
  ids.other = await createTestCompany(`IDC${RUN}`, `PT Lain IDC ${RUN}`);
  ids.department = (await prisma.department.create({ data: { name: `Dept IDC ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab IDC ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status IDC ${RUN}` } })).id;
  const base = {
    companyId: acp,
    joinDate: new Date("2024-01-02T00:00:00.000Z"),
    employmentStatusId: ids.status,
    positionId: ids.position,
  };
  ids.invited = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: NIP,
        fullName: `Diundang IDC ${RUN}`,
        completionRequired: true,
        personal: {
          create: {
            ktpNumber: KTP,
            birthDate: new Date("1990-04-05T00:00:00.000Z"),
            ktpAddress: "Jl. Rahasia 7",
            emergencyContactAddress: "Alamat darurat rahasia",
            emergencyContact2Name: "Kontak Kedua Rahasia",
            emergencyContact2Relationship: "Sepupu",
            emergencyContact2Phone: "081299999999",
            emergencyContact2Address: "Alamat kedua rahasia",
          },
        },
        bankAccount: {
          create: { bankName: "BCA", accountNumber: ACCOUNT_NO, accountHolder: "Pemilik IDC" },
        },
        familyMembers: {
          create: [
            {
              name: "Ibu IDC",
              relationship: "MOTHER",
              education: "Paket C",
              occupation: "Pekerjaan rahasia",
              ageAtEntry: 55,
            },
          ],
        },
      },
    })
  ).id;
  // Tanpa NIP & tanpa tanggal lahir → tidak ada rujukan → tidak diwajibkan, tidak terkunci.
  ids.noRef = (
    await prisma.employee.create({
      data: { ...base, fullName: `Tanpa Rujukan IDC ${RUN}`, completionRequired: true },
    })
  ).id;
  ids.candidate = (
    await prisma.employee.create({
      data: {
        ...base,
        employeeNumber: `ID-${RUN}-3`,
        fullName: `Calon IDC ${RUN}`,
        onboardingStatus: "FILLING",
      },
    })
  ).id;
  invited = await auth.loginAs("EMPLOYEE", { employeeId: ids.invited });
  noRef = await auth.loginAs("EMPLOYEE", { employeeId: ids.noRef });
  candidate = await auth.loginAs("EMPLOYEE", { employeeId: ids.candidate });
  hr = await auth.loginAs("HR_ADMIN");
  hrOther = await auth.loginAs("HR_ADMIN", { companies: [ids.other] });
  sa = await auth.loginAs("SUPER_ADMIN");
});

afterAll(async () => {
  const employeeIds = [ids.invited, ids.noRef, ids.candidate];
  await auth.cleanup();
  await prisma.auditLog.deleteMany({ where: { entityId: { in: employeeIds } } });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.other } });
  await disconnectPrisma();
});

const verify = (who: Login, body: unknown) =>
  call("POST", "/onboarding/me/verify-identity", who.headers, body);
const failures = async () =>
  (
    await prisma.employee.findUniqueOrThrow({
      where: { id: ids.invited },
      select: { identityCheckFailures: true },
    })
  ).identityCheckFailures;

describe("sebelum verifikasi", () => {
  test("terkunci ke wizard; /me menandai identityPending", async () => {
    const me = await data(await call("GET", "/me", invited.headers));
    expect(me.onboarding).toMatchObject({ locked: true, identityPending: true });
    const blocked = await call("GET", `/employees/${ids.invited}`, invited.headers);
    expect(blocked.status).toBe(403);
    expect((await error(blocked)).message).toContain("Verifikasi identitas");
    expect((await call("GET", "/org-structure", invited.headers)).status).toBe(403);
    // Foto profil sendiri pun belum boleh (calon biasa boleh).
    expect(
      (await call("POST", `/employees/${ids.invited}/photo/upload-url`, invited.headers, {}))
        .status,
    ).toBe(403);
  });

  test("GET /onboarding/me tanpa data sensitif", async () => {
    const res = await call("GET", "/onboarding/me", invited.headers);
    expect(res.status).toBe(200);
    const text = await res.clone().text();
    for (const secret of [
      KTP,
      ACCOUNT_NO,
      "Jl. Rahasia 7",
      "1990-04-05",
      "Ibu IDC",
      NIP,
      "Alamat darurat rahasia",
      "Kontak Kedua Rahasia",
      "081299999999",
      "Alamat kedua rahasia",
      "Paket C",
      "Pekerjaan rahasia",
    ]) {
      expect(text).not.toContain(secret);
    }
    const body = await data(res);
    expect(body.personal.fullName).toBe(`Diundang IDC ${RUN}`);
    expect(body.editable).toBe(false);
    expect(body.identityCheck).toEqual({
      required: true,
      verified: false,
      locked: false,
      attemptsLeft: IDENTITY_CHECK_MAX_ATTEMPTS,
      methods: ["employeeNumber", "birthDate"],
    });
  });

  test("tulis bagian & kirim ditolak 403", async () => {
    const save = await call("PUT", "/onboarding/me/emergency", invited.headers, {
      name: "X",
      relationship: "Saudara",
      phone: "0811111111",
    });
    expect(save.status).toBe(403);
    expect((await call("POST", "/onboarding/me/submit", invited.headers)).status).toBe(403);
    // ONB W3: kartu Data kerja juga tertutup sebelum verifikasi identitas.
    expect(
      (await call("PUT", "/onboarding/me/work-check", invited.headers, { correct: true })).status,
    ).toBe(403);
  });

  test("isian tidak valid → 400 tanpa menghitung gagal", async () => {
    expect((await verify(invited, { birthDate: "05-04-1990" })).status).toBe(400);
    expect((await verify(invited, { employeeNumber: NIP, birthDate: "1990-04-05" })).status).toBe(
      400,
    );
    expect(await failures()).toBe(0);
  });
});

describe("saklar ONBOARDING_IDENTITY_LOCK=off (staging sampai setelah 16 Des)", () => {
  const withLockOff = async (run: () => Promise<void>) => {
    const before = process.env.ONBOARDING_IDENTITY_LOCK;
    process.env.ONBOARDING_IDENTITY_LOCK = "off";
    try {
      await run();
    } finally {
      if (before === undefined) delete process.env.ONBOARDING_IDENTITY_LOCK;
      else process.env.ONBOARDING_IDENTITY_LOCK = before;
    }
  };

  test("off: aplikasi bebas dipakai (absen, profil), /me tidak terkunci", () =>
    withLockOff(async () => {
      const me = await data(await call("GET", "/me", invited.headers));
      expect(me.onboarding).toMatchObject({ locked: false, identityPending: false });
      expect((await call("GET", "/attendance/me/today", invited.headers)).status).not.toBe(403);
      expect((await call("GET", "/org-structure", invited.headers)).status).toBe(200);
    }));

  test("off: data sensitif milik sendiri, pengajuan ubah data, dan ganti foto tetap tertutup", () =>
    withLockOff(async () => {
      const detail = await call("GET", `/employees/${ids.invited}`, invited.headers);
      expect(detail.status).toBe(200);
      const text = await detail.clone().text();
      for (const secret of [KTP, ACCOUNT_NO, "1990-04-05", "Jl. Rahasia 7"])
        expect(text).not.toContain(secret);
      const change = await call("POST", "/data-changes", invited.headers, {
        section: "PERSONAL",
        data: { domicileAddress: "Jl. Baru 2", religion: null, originCity: "Samarinda" },
      });
      expect(change.status).toBe(403);
      const photo = await call(
        "POST",
        `/employees/${ids.invited}/photo/upload-url`,
        invited.headers,
        { contentType: "image/webp" },
      );
      expect(photo.status).toBe(403);
      // "Data saya" (ESS) memuat tanggal lahir/NIK/keluarga → 403 sampai verifikasi.
      for (const [method, path, body] of [
        ["GET", "/self/employee-data", undefined],
        ["GET", "/self/data-changes", undefined],
        ["POST", "/self/documents/upload-url", { purpose: "BANK", contentType: "image/jpeg" }],
      ] as const) {
        const res = await call(method, path, invited.headers, body);
        expect(res.status).toBe(403);
        expect(await res.text()).not.toContain("1990-04-05");
      }
      // /me tidak mengirim flag internal.
      const me = await data(await call("GET", "/me", invited.headers));
      expect(me.onboarding).not.toHaveProperty("identityUnverified");
    }));

  test("off: verifikasi di wizard tetap diminta — data sensitif tersembunyi, tulis/kirim 403", () =>
    withLockOff(async () => {
      const res = await call("GET", "/onboarding/me", invited.headers);
      const text = await res.clone().text();
      for (const secret of [KTP, ACCOUNT_NO, NIP]) expect(text).not.toContain(secret);
      const body = await data(res);
      expect(body.editable).toBe(false);
      expect(body.identityCheck).toMatchObject({ required: true, verified: false });
      const save = await call("PUT", "/onboarding/me/emergency", invited.headers, {
        name: "X",
        relationship: "Saudara",
        phone: "0811111111",
      });
      expect(save.status).toBe(403);
      expect((await call("POST", "/onboarding/me/submit", invited.headers)).status).toBe(403);
    }));

  test("off: verifikasi hanya dengan tanggal lahir; NIP ditolak 422 tanpa menghitung percobaan", () =>
    withLockOff(async () => {
      const wizard = await data(await call("GET", "/onboarding/me", invited.headers));
      expect(wizard.identityCheck.methods).toEqual(["birthDate"]);
      const res = await verify(invited, { employeeNumber: NIP });
      expect(res.status).toBe(422);
      expect(await failures()).toBe(0);
    }));

  test("off: calon yang belum disetujui tetap terkunci ke wizard (D-045)", () =>
    withLockOff(async () => {
      const me = await data(await call("GET", "/me", candidate.headers));
      expect(me.onboarding).toMatchObject({ locked: true });
      expect((await call("GET", "/org-structure", candidate.headers)).status).toBe(403);
    }));

  test("nilai selain off (mis. on / kosong) = terkunci seperti bawaan", async () => {
    const before = process.env.ONBOARDING_IDENTITY_LOCK;
    try {
      for (const value of ["on", "", "false"]) {
        process.env.ONBOARDING_IDENTITY_LOCK = value;
        const me = await data(await call("GET", "/me", invited.headers));
        expect(me.onboarding).toMatchObject({ locked: true, identityPending: true });
        expect((await call("GET", `/employees/${ids.invited}`, invited.headers)).status).toBe(403);
      }
    } finally {
      if (before === undefined) delete process.env.ONBOARDING_IDENTITY_LOCK;
      else process.env.ONBOARDING_IDENTITY_LOCK = before;
    }
  });
});

describe("percobaan gagal, kunci, dan reset HR", () => {
  test("gagal dihitung + diaudit tanpa nilai; terkunci setelah batas, pesan tanpa nama field", async () => {
    for (let i = 1; i < IDENTITY_CHECK_MAX_ATTEMPTS; i += 1) {
      const res = await verify(
        invited,
        i % 2 ? { employeeNumber: "SALAH-1" } : { birthDate: "1991-01-01" },
      );
      expect(res.status).toBe(422);
      expect((await error(res)).message).toContain(
        `Sisa percobaan: ${IDENTITY_CHECK_MAX_ATTEMPTS - i}`,
      );
    }
    const last = await verify(invited, { employeeNumber: "SALAH-2" });
    expect(last.status).toBe(422);
    const lockedMessage = (await error(last)).message;
    expect(lockedMessage).toContain("terkunci");
    for (const field of ["NIP", "tanggal lahir", "Tanggal lahir"]) {
      expect(lockedMessage).not.toContain(field);
    }
    expect(await failures()).toBe(IDENTITY_CHECK_MAX_ATTEMPTS);

    // Terkunci: jawaban benar pun ditolak.
    const correct = await verify(invited, { employeeNumber: NIP });
    expect(correct.status).toBe(422);
    expect((await error(correct)).message).toBe(lockedMessage);

    const audits = await prisma.auditLog.findMany({
      where: { entityId: ids.invited, action: "employee.onboarding.identity_check_failed" },
      orderBy: { occurredAt: "asc" },
    });
    expect(audits).toHaveLength(IDENTITY_CHECK_MAX_ATTEMPTS);
    expect(audits.at(-1)?.after).toMatchObject({
      attempt: IDENTITY_CHECK_MAX_ATTEMPTS,
      locked: true,
    });
    const auditText = JSON.stringify(audits);
    for (const typed of ["SALAH-1", "SALAH-2", "1991-01-01"])
      expect(auditText).not.toContain(typed);

    const state = await data(await call("GET", "/onboarding/me", invited.headers));
    expect(state.identityCheck).toMatchObject({ locked: true, attemptsLeft: 0 });
  });

  test("daftar Penerimaan menampilkan status terkunci untuk HR", async () => {
    const res = await call("GET", `/onboarding?pageSize=100&q=IDC%20${RUN}`, hr.headers);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { data: { id: string; identityCheck: unknown }[] };
    const row = rows.data.find((r) => r.id === ids.invited);
    expect(row?.identityCheck).toEqual({
      verified: false,
      locked: true,
      failures: IDENTITY_CHECK_MAX_ATTEMPTS,
    });
    const candidateRow = rows.data.find((r) => r.id === ids.candidate);
    expect(candidateRow?.identityCheck).toBeNull();
  });

  test("reset: HR PT lain 404, karyawan 403, HR PT sendiri membuka (penghitung 0, diaudit)", async () => {
    const path = `/onboarding/${ids.invited}/identity-reset`;
    expect((await call("POST", path, hrOther.headers)).status).toBe(404);
    expect((await call("POST", path, invited.headers)).status).toBe(403);
    const res = await call("POST", path, hr.headers);
    expect(res.status).toBe(200);
    expect(await data(res)).toEqual({ employeeId: ids.invited, reset: true });
    expect(await failures()).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: ids.invited, action: "employee.onboarding.identity_check_reset" },
    });
    expect(audit.actorAccountId).toBe(hr.account.id);
    // Tidak ada yang perlu dibuka untuk calon biasa.
    expect(
      (await call("POST", `/onboarding/${ids.candidate}/identity-reset`, sa.headers)).status,
    ).toBe(422);
  });

  test("setelah reset: satu gagal lalu sukses → penghitung kembali 0, kunci lepas, data utuh", async () => {
    expect((await verify(invited, { birthDate: "1991-01-01" })).status).toBe(422);
    expect(await failures()).toBe(1);
    const ok = await verify(invited, {
      employeeNumber: ` ${NIP.replaceAll("-", ".").toLowerCase()} `,
    });
    expect(ok.status).toBe(200);
    const body = await data(ok);
    expect(body.personal.ktpNumber).toBe(KTP);
    expect(body.bank.accountNumber).toBe(ACCOUNT_NO);
    expect(body.identityCheck).toMatchObject({ required: true, verified: true, locked: false });
    expect(await failures()).toBe(0);
    const me = await data(await call("GET", "/me", invited.headers));
    expect(me.onboarding).toMatchObject({ locked: false, identityPending: false });
    expect((await call("GET", `/employees/${ids.invited}`, invited.headers)).status).toBe(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: ids.invited, action: "employee.onboarding.identity_verified" },
    });
    expect(audit.after).toEqual({ method: "employeeNumber" });
    // Sudah terverifikasi: HR tidak bisa "membuka" lagi.
    expect(
      (await call("POST", `/onboarding/${ids.invited}/identity-reset`, hr.headers)).status,
    ).toBe(422);
  });
});

describe("tidak berlaku", () => {
  test("karyawan tanpa NIP & tanpa tanggal lahir: tidak terkunci, verifikasi 403", async () => {
    const me = await data(await call("GET", "/me", noRef.headers));
    expect(me.onboarding).toMatchObject({ locked: false, identityPending: false });
    const wizard = await data(await call("GET", "/onboarding/me", noRef.headers));
    expect(wizard.identityCheck).toMatchObject({ required: false, methods: [] });
    expect((await verify(noRef, { birthDate: "1990-01-01" })).status).toBe(403);
  });

  test("calon portal: tetap kunci calon biasa, tidak diminta verifikasi identitas", async () => {
    const me = await data(await call("GET", "/me", candidate.headers));
    expect(me.onboarding).toMatchObject({ locked: true, identityPending: false });
    const wizard = await data(await call("GET", "/onboarding/me", candidate.headers));
    expect(wizard.identityCheck.required).toBe(false);
    expect(wizard.editable).toBe(true);
  });
});

describe("migrasi backfill (sudah mengirim = terverifikasi)", () => {
  test("completion yang sudah dikirim → verified; yang belum → tetap null", async () => {
    const sql = readFileSync(
      new URL(
        "../../../prisma/migrations/20261207060000_employee_identity_backfill_submitted/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const base = {
      companyId: await acpCompanyId(),
      joinDate: new Date("2024-01-02T00:00:00.000Z"),
      employmentStatusId: ids.status,
      positionId: ids.position,
      completionRequired: true,
    };
    const submittedAt = new Date("2026-12-01T03:00:00.000Z");
    const submitted = await prisma.employee.create({
      data: { ...base, fullName: `Sudah kirim IDC ${RUN}`, completionSubmittedAt: submittedAt },
    });
    const pending = await prisma.employee.create({
      data: { ...base, fullName: `Belum kirim IDC ${RUN}` },
    });
    try {
      // SQL migrasi apa adanya, dibatasi ke dua baris uji agar data test lain tidak tersentuh.
      const scoped = sql
        .replace(/--.*$/gm, "")
        .trim()
        .replace(/;\s*$/, ` AND "id" IN ('${submitted.id}', '${pending.id}');`);
      await prisma.$executeRawUnsafe(scoped);
      const rows = await prisma.employee.findMany({
        where: { id: { in: [submitted.id, pending.id] } },
        select: { id: true, identityVerifiedAt: true },
      });
      const byId = new Map(rows.map((r) => [r.id, r.identityVerifiedAt]));
      expect(byId.get(submitted.id)?.toISOString()).toBe(submittedAt.toISOString());
      expect(byId.get(pending.id)).toBeNull();
    } finally {
      await prisma.employee.deleteMany({ where: { id: { in: [submitted.id, pending.id] } } });
    }
  });
});
