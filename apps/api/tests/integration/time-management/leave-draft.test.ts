import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { settingsToday } from "../../../src/modules/attendance/index.ts";
import { purgeExpiredLeaveDrafts } from "../../../src/modules/leave/index.ts";
import { deleteAttendanceData, patchAttendanceSettings } from "../../helpers/attendance.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";
import { leaveDocUploader } from "../../helpers/leave-doc.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// TM-D79, TM-D81–D84: draf pengajuan cuti. Akses pemilik + SA (diaudit); rekan/atasan/HR 404;
// kirim draf = aturan pengajuan biasa; batas 10; kedaluwarsa & purge. PT, karyawan & jenis uji sendiri.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(RUN.toLowerCase());
const prisma = getPrisma();
const fake = createFakeStorage();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: fake.storage,
});
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;
const doc = leaveDocUploader(call, fake);
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
  new Date(D(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = 86_400_000;
const BUCKET = "leave-attachments";

const EMPLOYEES = ["a", "b", "c", "d"] as const;
type Emp = (typeof EMPLOYEES)[number];
type Who = Emp | "boss" | "hr" | "sa";
const ids = {
  company: "",
  status: "",
  department: "",
  position: "",
  shift: "",
  employees: [] as string[],
  types: [] as string[],
};
const emp = {} as Record<Emp | "boss", string>;
const h = {} as Record<Who, Record<string, string>>;
const accounts = {} as Record<Who, string>;
const t = { plain: "", photo: "", off: "" };
let today = "";
let restoreSettings: () => Promise<void> = async () => {};

type Draft = {
  id: string;
  employeeId: string;
  leaveTypeId: string | null;
  startDate: string | null;
  endDate: string | null;
  reason: string | null;
  attachmentPath: string | null;
  expiresAt: string;
  updatedAt: string;
};
type ErrorBody = {
  error: { code: string; message: string; details?: { reason?: string; fields?: string[] }[] };
};
const expectError = async (res: Response, status: number, reason?: string) => {
  expect(res.status).toBe(status);
  const body = (await res.json()) as ErrorBody;
  if (reason) expect(body.error.details?.[0]?.reason).toBe(reason);
  return body;
};
const newDraft = async (who: Emp, body: Record<string, unknown>) => {
  const res = await call("POST", "/leave-drafts", h[who], body);
  expect(res.status).toBe(200);
  return data<Draft>(res);
};
const audits = (action: string, entityId: string) =>
  prisma.auditLog.findMany({
    where: { action, entityId, actorAccountId: accounts.sa },
    select: { after: true },
  });

beforeAll(async () => {
  today = await settingsToday();
  ids.company = await createTestCompany(`DR${RUN}`, `Draf ${RUN}`);
  ids.status = (await prisma.employmentStatus.create({ data: { name: `DR ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `DR ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `DR ${RUN}`, departmentId: ids.department } })
  ).id;
  const mk = async (n: string, managerId: string | null) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `DR-${RUN}-${n}`,
          fullName: `Draf ${RUN} ${n}`,
          joinDate: new Date("2020-01-01T00:00:00Z"),
          companyId: ids.company,
          employmentStatusId: ids.status,
          positionId: ids.position,
          managerId,
        },
      })
    ).id;
    ids.employees.push(id);
    return id;
  };
  emp.boss = await mk("BOSS", null);
  for (const k of EMPLOYEES) emp[k] = await mk(k, emp.boss);
  ids.shift = (
    await prisma.shift.create({
      data: {
        companyId: ids.company,
        code: `D${RUN.slice(0, 5)}`,
        name: `Draf ${RUN}`,
        startMinute: 420,
        endMinute: 1140,
      },
    })
  ).id;
  const roster = [];
  for (const employeeId of ids.employees) {
    for (let i = -2; i <= 14; i++) {
      roster.push({
        employeeId,
        workDate: D(addDays(today, i)),
        shiftId: ids.shift,
        source: "MANUAL" as const,
      });
    }
  }
  await prisma.rosterDay.createMany({ data: roster });
  const mkType = async (
    code: string,
    category: "SICK" | "PERMIT",
    extra: { maxDaysPerRequest?: number; requiresLocationPhoto?: boolean; isActive?: boolean },
  ) => {
    const id = (
      await prisma.leaveType.create({
        data: { code, name: `${code} uji`, category, documentRequiredAfterDays: 0, ...extra },
      })
    ).id;
    ids.types.push(id);
    return id;
  };
  t.plain = await mkType(`DP_${RUN}`, "PERMIT", {
    maxDaysPerRequest: 5,
    requiresLocationPhoto: false,
  });
  t.photo = await mkType(`DS_${RUN}`, "SICK", { requiresLocationPhoto: true });
  t.off = await mkType(`DO_${RUN}`, "PERMIT", { maxDaysPerRequest: 5, isActive: false });

  const login = async (role: "HR_ADMIN" | "EMPLOYEE" | "SUPER_ADMIN", employeeId?: string) =>
    auth.loginAs(role, {
      ...(employeeId ? { employeeId } : {}),
      companies: role === "SUPER_ADMIN" ? [] : [ids.company],
    });
  const people: [Who, Awaited<ReturnType<typeof login>>][] = [
    ["hr", await login("HR_ADMIN")],
    ["sa", await login("SUPER_ADMIN")],
    ["boss", await login("EMPLOYEE", emp.boss)],
  ];
  for (const k of EMPLOYEES) people.push([k, await login("EMPLOYEE", emp[k])]);
  for (const [who, r] of people) {
    h[who] = r.headers;
    accounts[who] = r.account.id;
  }
  restoreSettings = await patchAttendanceSettings({ leaveLocationPhotoRequired: false });
});

afterAll(async () => {
  await restoreSettings();
  const where = { employeeId: { in: ids.employees } };
  // FK RESTRICT jenis → draf dihapus sebelum jenis buatan test.
  await prisma.leaveRequestDraft.deleteMany({ where });
  const requests = await prisma.leaveRequest.findMany({ where, select: { id: true } });
  await prisma.leaveLocationPhoto.deleteMany({ where });
  await prisma.approvalRequest.deleteMany({
    where: { subjectId: { in: requests.map((r) => r.id) } },
  });
  await prisma.leaveRequest.deleteMany({ where });
  await prisma.leaveLedger.deleteMany({ where });
  await prisma.leaveType.deleteMany({ where: { id: { in: ids.types } } });
  await deleteAttendanceData(ids.employees);
  await prisma.rosterDay.deleteMany({ where });
  await prisma.shift.delete({ where: { id: ids.shift } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.company } });
  await disconnectPrisma();
});

describe("draf: simpan, validasi, kedaluwarsa (TM-D81/D82)", () => {
  test("401 tanpa login; 400 isi tidak valid; foto lokasi tidak pernah masuk draf", async () => {
    expect((await call("GET", "/leave-drafts", {})).status).toBe(401);
    expect((await call("POST", "/leave-drafts", {}, {})).status).toBe(401);
    await expectError(await call("POST", "/leave-drafts", h.a, { reason: "x".repeat(501) }), 400);
    await expectError(
      await call("POST", "/leave-drafts", h.a, {
        startDate: addDays(today, 3),
        endDate: addDays(today, 2),
      }),
      400,
    );
    await expectError(
      await call("POST", "/leave-drafts", h.a, {
        locationPhoto: { photoPath: "x".repeat(20), latitude: 0, longitude: 0, accuracyM: 5 },
      }),
      400,
    );
  });

  test("draf setengah jadi tersimpan; expiresAt = min(diubah + 30 hari, mulai + 7 hari)", async () => {
    const empty = await newDraft("a", {});
    expect(empty).toMatchObject({ leaveTypeId: null, startDate: null, reason: null });
    expect(Date.parse(empty.expiresAt) - Date.parse(empty.updatedAt)).toBeWithin(
      30 * DAY - 1000,
      30 * DAY + 1000,
    );
    const soon = await newDraft("a", { leaveTypeId: t.plain, startDate: addDays(today, 2) });
    expect(soon.expiresAt).toBe(D(addDays(today, 9)).toISOString());
    // Batas mulai + 7 hari jatuh pukul 07.00 WIB (bukan tengah malam WIB).
    expect(
      new Date(soon.expiresAt).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Jakarta",
        hour: "2-digit",
        minute: "2-digit",
      }),
    ).toBe("07:00");
    const far = await newDraft("a", { startDate: addDays(today, 60) });
    expect(Date.parse(far.expiresAt) - Date.parse(far.updatedAt)).toBeWithin(
      30 * DAY - 1000,
      30 * DAY + 1000,
    );
    // Mulai > 7 hari lalu: draf langsung kedaluwarsa → ditolak, bukan hilang diam-diam.
    await expectError(
      await call("POST", "/leave-drafts", h.a, { startDate: addDays(today, -10) }),
      422,
    );
    // Jenis tidak ada → 422 (bukan 500 FK); jenis nonaktif tetap boleh disimpan.
    await expectError(
      await call("POST", "/leave-drafts", h.a, { leaveTypeId: crypto.randomUUID() }),
      422,
    );
    await newDraft("a", { leaveTypeId: t.off });
    // Pengajuan asal milik orang lain / tidak ada → 404.
    await expectError(
      await call("POST", "/leave-drafts", h.a, { resubmitOfId: crypto.randomUUID() }),
      404,
    );
    const mine = await data<Draft[]>(await call("GET", "/leave-drafts", h.a));
    expect(mine.map((d) => d.id)).toEqual(expect.arrayContaining([empty.id, soon.id, far.id]));
  });

  test("lampiran: harus milik pemilik; ganti/hapus menghapus file lama yang tidak dipakai", async () => {
    const foreign = await doc(h.b);
    await expectError(await call("POST", "/leave-drafts", h.a, { attachmentPath: foreign }), 422);
    const first = await doc(h.a);
    const draft = await newDraft("a", { attachmentPath: first, reason: "Uji lampiran" });
    const second = await doc(h.a);
    const res = await call("PUT", `/leave-drafts/${draft.id}`, h.a, { attachmentPath: second });
    expect(res.status).toBe(200);
    expect((await data<Draft>(res)).reason).toBeNull(); // PUT = isi diganti seluruhnya
    expect(fake.has(BUCKET, first)).toBe(false);
    expect(fake.has(BUCKET, second)).toBe(true);
    expect((await call("DELETE", `/leave-drafts/${draft.id}`, h.a)).status).toBe(200);
    expect(fake.has(BUCKET, second)).toBe(false);
    expect((await call("DELETE", `/leave-drafts/${draft.id}`, h.a)).status).toBe(404);
  });

  test("batas 10 draf per karyawan → 422 LEAVE_DRAFT_LIMIT", async () => {
    for (let i = 0; i < 10; i++) await newDraft("c", { reason: `Draf ${i}` });
    await expectError(await call("POST", "/leave-drafts", h.c, {}), 422, "LEAVE_DRAFT_LIMIT");
  });
});

describe("ubah draf yang hilang di antara baca & tulis", () => {
  test("draf terkirim/dihapus saat PUT diproses → 404, bukan 500", async () => {
    const d = await newDraft("a", { reason: "Awal" });
    const delegate = prisma.leaveRequestDraft;
    const original = delegate.findFirst.bind(delegate);
    let raced = false;
    // Baca pertama (draftFor) melihat draf; draf lalu dihapus sebelum tulis.
    (delegate as { findFirst: unknown }).findFirst = async (args: unknown) => {
      const row = await original(args as Parameters<typeof original>[0]);
      if (!raced) {
        raced = true;
        await prisma.leaveRequestDraft.deleteMany({ where: { id: d.id } });
      }
      return row;
    };
    try {
      await expectError(await call("PUT", `/leave-drafts/${d.id}`, h.a, { reason: "Ubah" }), 404);
    } finally {
      (delegate as { findFirst: unknown }).findFirst = original;
    }
    expect(raced).toBe(true);
  });
});

describe("akses draf (TM-D84)", () => {
  test("rekan, atasan, HR → 404; SA boleh lihat/ubah/hapus + diaudit; SA tidak boleh kirim (403)", async () => {
    const path = await doc(h.d);
    const draft = await newDraft("d", {
      leaveTypeId: t.plain,
      reason: "Rahasia",
      attachmentPath: path,
    });
    for (const who of ["a", "boss", "hr"] as const) {
      await expectError(await call("GET", `/leave-drafts?employeeId=${emp.d}`, h[who]), 404);
      await expectError(await call("PUT", `/leave-drafts/${draft.id}`, h[who], {}), 404);
      await expectError(await call("DELETE", `/leave-drafts/${draft.id}`, h[who]), 404);
      await expectError(await call("POST", `/leave-drafts/${draft.id}/submit`, h[who], {}), 404);
    }
    // SA tanpa data karyawan: daftar milik sendiri → 403.
    await expectError(await call("GET", "/leave-drafts", h.sa), 403);
    const list = await data<Draft[]>(await call("GET", `/leave-drafts?employeeId=${emp.d}`, h.sa));
    expect(list.map((d) => d.id)).toContain(draft.id);
    const view = await audits("leave.draft.view", emp.d);
    expect(view.length).toBe(1);
    expect(JSON.stringify(view[0]?.after)).not.toContain("Rahasia");
    // SA: lampiran hanya dipertahankan/dikosongkan (path tetap diperiksa milik pemilik draf).
    const kept = await call("PUT", `/leave-drafts/${draft.id}`, h.sa, {
      leaveTypeId: t.plain,
      attachmentPath: path,
    });
    expect(kept.status).toBe(200);
    await expectError(
      await call("PUT", `/leave-drafts/${draft.id}`, h.sa, { attachmentPath: await doc(h.a) }),
      422,
    );
    const update = await audits("leave.draft.update", draft.id);
    expect(update.length).toBe(1);
    expect(JSON.stringify(update[0]?.after)).not.toContain(path);
    const sent = await expectError(
      await call("POST", `/leave-drafts/${draft.id}/submit`, h.sa, {}),
      403,
    );
    expect(sent.error.message).toContain("pemilik");
    expect((await call("DELETE", `/leave-drafts/${draft.id}`, h.sa)).status).toBe(200);
    expect(await audits("leave.draft.delete", draft.id)).toHaveLength(1);
    expect(fake.has(BUCKET, path)).toBe(false);
    // Akses pemilik sendiri tidak diaudit sebagai akses SA.
    const own = await newDraft("d", {});
    await call("DELETE", `/leave-drafts/${own.id}`, h.d);
    expect(
      await prisma.auditLog.count({ where: { action: "leave.draft.delete", entityId: own.id } }),
    ).toBe(0);
  });
});

describe("kirim draf = pengajuan biasa", () => {
  test("sukses: pengajuan tercatat, draf hilang, lampiran tetap; ulangan → pengajuan yang sama", async () => {
    const path = await doc(h.a);
    const draft = await newDraft("a", {
      leaveTypeId: t.plain,
      startDate: addDays(today, 3),
      endDate: addDays(today, 4),
      reason: "Uji kirim draf",
      attachmentPath: path,
    });
    const res = await call("POST", `/leave-drafts/${draft.id}/submit`, h.a, {});
    expect(res.status).toBe(200);
    const sent = await data<{ id: string; status: string }>(res);
    expect(sent.status).toBe("PENDING");
    expect(await prisma.leaveRequestDraft.count({ where: { id: draft.id } })).toBe(0);
    expect(fake.has(BUCKET, path)).toBe(true);
    const row = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: sent.id } });
    expect(row.attachmentPath).toBe(path);
    expect(row.idempotencyKey).toBe(`draft-${draft.id}`);
    const again = await call("POST", `/leave-drafts/${draft.id}/submit`, h.a, {});
    expect(again.status).toBe(200);
    expect((await data<{ id: string }>(again)).id).toBe(sent.id);
    expect(await prisma.leaveRequest.count({ where: { employeeId: emp.a } })).toBe(1);
    // Ulangan oleh orang lain tidak membocorkan pengajuan.
    await expectError(await call("POST", `/leave-drafts/${draft.id}/submit`, h.b, {}), 404);
  });

  test("gagal (belum lengkap, lampiran wajib, foto lokasi, jenis nonaktif) → draf tetap ada", async () => {
    const incomplete = await newDraft("b", { leaveTypeId: t.plain });
    const body = await expectError(
      await call("POST", `/leave-drafts/${incomplete.id}/submit`, h.b, {}),
      422,
      "LEAVE_DRAFT_INCOMPLETE",
    );
    expect(body.error.details?.[0]?.fields).toEqual(
      expect.arrayContaining(["startDate", "endDate", "reason"]),
    );
    // Body kirim selain foto lokasi ditolak.
    await expectError(
      await call("POST", `/leave-drafts/${incomplete.id}/submit`, h.b, { reason: "x" }),
      400,
    );

    const noDoc = await newDraft("b", {
      leaveTypeId: t.plain,
      startDate: addDays(today, 5),
      endDate: addDays(today, 5),
      reason: "Tanpa lampiran",
    });
    const docBody = await expectError(
      await call("POST", `/leave-drafts/${noDoc.id}/submit`, h.b, {}),
      422,
    );
    expect(docBody.error.message).toContain("lampir");

    const restore = await patchAttendanceSettings({ leaveLocationPhotoRequired: true });
    try {
      const photo = await newDraft("b", {
        leaveTypeId: t.photo,
        startDate: today,
        endDate: today,
        reason: "Sakit uji",
        attachmentPath: await doc(h.b),
      });
      await expectError(
        await call("POST", `/leave-drafts/${photo.id}/submit`, h.b, {}),
        422,
        "LOCATION_PHOTO_REQUIRED",
      );
      expect(await prisma.leaveRequestDraft.count({ where: { id: photo.id } })).toBe(1);
    } finally {
      await restore();
    }

    const off = await newDraft("b", {
      leaveTypeId: t.off,
      startDate: addDays(today, 6),
      endDate: addDays(today, 6),
      reason: "Jenis nonaktif",
      attachmentPath: await doc(h.b),
    });
    const offBody = await expectError(
      await call("POST", `/leave-drafts/${off.id}/submit`, h.b, {}),
      422,
    );
    expect(offBody.error.message).toContain("tidak aktif");

    expect(
      await prisma.leaveRequestDraft.count({
        where: { id: { in: [incomplete.id, noDoc.id, off.id] } },
      }),
    ).toBe(3);
    expect(await prisma.leaveRequest.count({ where: { employeeId: emp.b } })).toBe(0);
  });
});

describe("retensi (TM-D82)", () => {
  test("draf kedaluwarsa tidak terlihat; purge menghapus baris + file, kecuali file dipakai pengajuan", async () => {
    const path = await doc(h.d);
    const draft = await newDraft("d", { attachmentPath: path });
    const used = (await prisma.leaveRequest.findFirstOrThrow({ where: { employeeId: emp.a } }))
      .attachmentPath as string;
    const past = new Date(Date.now() - DAY);
    await prisma.leaveRequestDraft.update({ where: { id: draft.id }, data: { expiresAt: past } });
    const reused = await prisma.leaveRequestDraft.create({
      data: { employeeId: emp.a, attachmentPath: used, expiresAt: past },
    });
    expect(
      (await data<Draft[]>(await call("GET", "/leave-drafts", h.d))).map((d) => d.id),
    ).not.toContain(draft.id);
    await expectError(await call("PUT", `/leave-drafts/${draft.id}`, h.d, {}), 404);

    expect(await purgeExpiredLeaveDrafts({ now: new Date(), employeeIds: [emp.d, emp.a] })).toEqual(
      { purged: 2 },
    );
    expect(
      await prisma.leaveRequestDraft.count({ where: { id: { in: [draft.id, reused.id] } } }),
    ).toBe(0);
    expect(fake.has(BUCKET, path)).toBe(false);
    expect(fake.has(BUCKET, used)).toBe(true);
    expect(await purgeExpiredLeaveDrafts({ now: new Date(), employeeIds: [emp.d] })).toEqual({
      purged: 0,
    });
  });
});
