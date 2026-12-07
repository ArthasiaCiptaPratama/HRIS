import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { settingsToday } from "../../../src/modules/attendance/index.ts";
import {
  purgeLeaveLocationPhotos,
  runLeaveLocationDaily,
} from "../../../src/modules/leave/index.ts";
import { deleteAttendanceData, patchAttendanceSettings } from "../../helpers/attendance.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { createTestCompany } from "../../helpers/company.ts";
import {
  leaveDocUploader,
  locationPhotoUploader,
  requireLocationPhoto,
} from "../../helpers/leave-doc.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// TM-D65–D73 + TM-OD4 b + TM-D74: lampiran wajib, foto lokasi cuti (kamera + GPS + waktu server), saklar
// server, status Belum/Ada/Tidak ada, pengingat & notifikasi HR, akses + audit lihat, retensi. PT uji
// sendiri; jenis uji sendiri (tidak bergantung konfigurasi DB lokal). Koordinat uji fiktif.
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
const shot = locationPhotoUploader(call, fake);
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
  new Date(D(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = 86_400_000;

const EMPLOYEES = ["a", "b", "c", "d", "e", "f", "g", "h", "i"] as const;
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
const accounts = {} as Record<Who, string>;
const h = {} as Record<Who, Record<string, string>>;
const t = { sick: "", away: "", plain: "" };
let today = "";
let restoreSettings: () => Promise<void> = async () => {};

type State = { applicable: boolean; required: boolean; status: string; capturedAt: string | null };
type RequestDto = { id: string; status: string; annualDays: number; locationPhoto: State };
type ReportDto = {
  id: string;
  status: string;
  locationPhoto: State;
  leaveRequestId: string | null;
};
type PhotoView = {
  id: string;
  url: string | null;
  latitude: number;
  longitude: number;
  accuracyM: number;
  altitudeM: number | null;
  isMock: boolean;
  capturedAt: string;
  workDate: string;
  mapUrl: string;
  purged: boolean;
};
type ErrorBody = { error: { code: string; message: string; details?: { reason?: string }[] } };

const GPS = { latitude: -3.3194, longitude: 114.5908, accuracyM: 12.4, altitudeM: 20.6 };
const photoBody = async (who: Emp) => ({ photoPath: await shot(h[who]), ...GPS });
const setSwitch = (on: boolean) => patchAttendanceSettings({ leaveLocationPhotoRequired: on });
const submit = async (
  who: Emp,
  leaveTypeId: string,
  startDate: string,
  endDate = startDate,
  extra: Record<string, unknown> = {},
) =>
  call("POST", "/leave-requests", h[who], {
    leaveTypeId,
    startDate,
    endDate,
    reason: "Uji foto lokasi",
    attachmentPath: await doc(h[who]),
    ...extra,
  });
const expect422 = async (res: Response, reason?: string) => {
  expect(res.status).toBe(422);
  const body = (await res.json()) as ErrorBody;
  expect(body.error.code).toBe("BUSINESS_RULE_VIOLATION");
  if (reason) expect(body.error.details?.[0]?.reason).toBe(reason);
  return body;
};
const notices = (type: string, who: Who) =>
  prisma.notification.count({ where: { type, recipientAccountId: accounts[who] } });

beforeAll(async () => {
  today = await settingsToday();
  ids.company = await createTestCompany(`L${RUN}`, `Lokasi ${RUN}`);
  ids.status = (await prisma.employmentStatus.create({ data: { name: `LL ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `LL ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `LL ${RUN}`, departmentId: ids.department } })
  ).id;
  const mk = async (n: string, managerId: string | null) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `LL-${RUN}-${n}`,
          fullName: `Lokasi ${RUN} ${n}`,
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
        code: `L${RUN.slice(0, 5)}`,
        name: `Lokasi ${RUN}`,
        startMinute: 420,
        endMinute: 1140,
      },
    })
  ).id;
  const roster = [];
  for (const employeeId of ids.employees) {
    for (let i = -8; i <= 8; i++) {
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
    extra: { maxDaysPerRequest?: number; requiresLocationPhoto?: boolean },
  ) => {
    const id = (
      await prisma.leaveType.create({
        data: { code, name: `${code} uji`, category, documentRequiredAfterDays: 0, ...extra },
      })
    ).id;
    ids.types.push(id);
    return id;
  };
  t.sick = await mkType(`LS_${RUN}`, "SICK", { requiresLocationPhoto: true });
  t.away = await mkType(`LK_${RUN}`, "PERMIT", {
    maxDaysPerRequest: 0,
    requiresLocationPhoto: true,
  });
  t.plain = await mkType(`LP_${RUN}`, "PERMIT", { maxDaysPerRequest: 5 });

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
  // Saldo cuti tahunan cukup untuk Izin keluar kota (seluruh harinya memotong saldo).
  const year = Number(today.slice(0, 4));
  await prisma.leaveLedger.createMany({
    data: ids.employees.map((employeeId) => ({
      employeeId,
      companyId: ids.company,
      year,
      kind: "ADJUST" as const,
      days: 10,
      note: `uji ${RUN}`,
    })),
  });
  restoreSettings = await patchAttendanceSettings({
    quickReportsPerMonth: 2,
    leaveLocationPhotoRequired: false,
  });
});

afterAll(async () => {
  await restoreSettings();
  const requests = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: ids.employees } },
    select: { id: true },
  });
  await prisma.leaveLocationPhoto.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveReport.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.approvalRequest.deleteMany({
    where: { subjectId: { in: requests.map((r) => r.id) } },
  });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveLedger.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveType.deleteMany({ where: { id: { in: ids.types } } });
  await deleteAttendanceData(ids.employees);
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.shift.delete({ where: { id: ids.shift } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await prisma.company.delete({ where: { id: ids.company } });
  await disconnectPrisma();
});

describe("jenis bawaan & Master Cuti (TM-D65–D67)", () => {
  test("Izin keluar kota ada: jatah 0, wajib lampiran & foto lokasi; SA menyimpan jatah 0", async () => {
    const list = await data<
      {
        id: string;
        code: string;
        maxDaysPerRequest: number | null;
        documentRequiredAfterDays: number | null;
        requiresLocationPhoto: boolean;
      }[]
    >(await call("GET", "/leave-types", h.a));
    expect(list.find((x) => x.code === "IZIN_KELUAR_KOTA")).toMatchObject({
      maxDaysPerRequest: 0,
      documentRequiredAfterDays: 0,
      requiresLocationPhoto: true,
    });
    const body = {
      code: `LK_${RUN}`,
      name: "Keluar kota uji",
      category: "PERMIT",
      maxDaysPerRequest: 0,
      documentRequiredAfterDays: 0,
      isActive: true,
    };
    expect((await call("PUT", `/leave-types/${t.away}`, h.a, body)).status).toBe(403);
    // Klien lama tanpa requiresLocationPhoto → nilai tersimpan dipertahankan.
    const saved = await data<{ maxDaysPerRequest: number; requiresLocationPhoto: boolean }>(
      await call("PUT", `/leave-types/${t.away}`, h.sa, body),
    );
    expect(saved).toMatchObject({ maxDaysPerRequest: 0, requiresLocationPhoto: true });
    const off = await data<{ requiresLocationPhoto: boolean }>(
      await call("PUT", `/leave-types/${t.away}`, h.sa, { ...body, requiresLocationPhoto: false }),
    );
    expect(off.requiresLocationPhoto).toBe(false);
    await call("PUT", `/leave-types/${t.away}`, h.sa, { ...body, requiresLocationPhoto: true });
    expect(
      (await call("PUT", `/leave-types/${t.away}`, h.sa, { ...body, maxDaysPerRequest: -1 }))
        .status,
    ).toBe(400);
  });

  test("lampiran wajib (dokumen 0): tanpa lampiran 422", async () => {
    const res = await call("POST", "/leave-requests", h.f, {
      leaveTypeId: t.plain,
      startDate: addDays(today, 6),
      endDate: addDays(today, 6),
      reason: "Tanpa lampiran",
    });
    const body = await expect422(res);
    expect(body.error.message).toContain("wajib melampirkan dokumen");
  });

  test("izin jatah 0: seluruh hari memotong cuti tahunan; saldo kurang → 422 pesan khusus", async () => {
    const pv = await data<{ annualDays: number; days: number }>(
      await call("POST", "/leave/preview", h.f, {
        leaveTypeId: t.away,
        startDate: addDays(today, 7),
        endDate: addDays(today, 8),
      }),
    );
    expect(pv).toMatchObject({ days: 2, annualDays: 2 });
    await prisma.leaveLedger.create({
      data: {
        employeeId: emp.f,
        companyId: ids.company,
        year: Number(today.slice(0, 4)),
        kind: "ADJUST",
        days: -9,
        note: `uji ${RUN}`,
      },
    });
    const body = await expect422(
      await submit("f", t.away, addDays(today, 7), addDays(today, 8)),
      "ANNUAL_BALANCE_INSUFFICIENT",
    );
    expect(body.error.message).toContain("memotong cuti tahunan untuk seluruh harinya (2 hari)");
  });
});

describe("unggah foto lokasi", () => {
  test("200 milik sendiri; 400 tipe salah; 401 tanpa token; 403 akun tanpa karyawan", async () => {
    const res = await call("POST", "/leave/location-photo-upload", h.a, {
      contentType: "image/jpeg",
    });
    expect(res.status).toBe(200);
    const up = await data<{ path: string; bucket: string; maxBytes: number }>(res);
    expect(up.bucket).toBe("leave-location-photos");
    expect(up.path).toContain(`leave-location/${emp.a}/`);
    expect(up.maxBytes).toBe(1024 * 1024);
    expect(
      (await call("POST", "/leave/location-photo-upload", h.a, { contentType: "application/pdf" }))
        .status,
    ).toBe(400);
    expect(
      (await call("POST", "/leave/location-photo-upload", {}, { contentType: "image/jpeg" }))
        .status,
    ).toBe(401);
    expect(
      (await call("POST", "/leave/location-photo-upload", h.sa, { contentType: "image/jpeg" }))
        .status,
    ).toBe(403);
  });
});

describe("saklar MATI (TM-D73 4): foto opsional, status tetap tampil", () => {
  test("sakit hari ini tanpa foto → 200; status Belum, tidak wajib", async () => {
    const res = await submit("e", t.sick, today);
    expect(res.status).toBe(200);
    const created = await data<RequestDto>(res);
    expect(created.locationPhoto).toEqual({
      applicable: true,
      required: false,
      status: "PENDING",
      capturedAt: null,
    });
    // Jenis tanpa foto: status tidak berlaku; foto inline ditolak.
    const plain = await data<RequestDto>(await submit("e", t.plain, addDays(today, 5)));
    expect(plain.locationPhoto.status).toBe("NOT_APPLICABLE");
    await expect422(
      await submit("e", t.plain, addDays(today, 6), addDays(today, 6), {
        locationPhoto: await photoBody("e"),
      }),
    );
  });
});

describe("saklar MENYALA (TM-OD4 b)", () => {
  let duringId = "";

  // Saklar dikembalikan oleh restoreSettings di afterAll.
  beforeAll(async () => {
    await setSwitch(true);
  });

  test("di dalam masa cuti tanpa foto → 422 LOCATION_PHOTO_REQUIRED", async () => {
    const body = await expect422(
      await submit("a", t.sick, today, addDays(today, 1)),
      "LOCATION_PHOTO_REQUIRED",
    );
    expect(body.error.message).toContain("wajib foto lokasi");
    expect(JSON.stringify(body)).not.toContain(String(GPS.latitude));
  });

  test("di dalam masa cuti dengan foto inline → 200, Ada, wajib; waktu & tanggal dari server", async () => {
    const before = Date.now();
    const res = await submit("a", t.sick, today, addDays(today, 1), {
      locationPhoto: await photoBody("a"),
    });
    expect(res.status).toBe(200);
    const created = await data<RequestDto>(res);
    duringId = created.id;
    expect(created.locationPhoto).toMatchObject({
      applicable: true,
      required: true,
      status: "PRESENT",
    });
    const row = await prisma.leaveLocationPhoto.findUniqueOrThrow({
      where: { leaveRequestId: created.id },
    });
    expect(row.capturedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(row.workDate.toISOString().slice(0, 10)).toBe(today);
    expect(row.accuracyM).toBe(12);
    expect(row.altitudeM).toBe(21);
    // Detail & daftar tidak membawa koordinat.
    const detail = await call("GET", `/leave-requests/${created.id}`, h.a);
    expect(await detail.text()).not.toContain("latitude");
  });

  test("lihat foto: pemilik, atasan, HR PT, SA 200 + audit tiap kali; rekan 404; tanpa token 401", async () => {
    const path = `/leave-requests/${duringId}/location-photo`;
    for (const who of ["a", "boss", "hr", "sa"] as const) {
      const res = await call("GET", path, h[who]);
      expect(res.status).toBe(200);
      const view = await data<PhotoView>(res);
      expect(view.latitude).toBeCloseTo(GPS.latitude, 4);
      expect(view.url).toContain("leave-location-photos");
      expect(view.mapUrl).toContain("openstreetmap.org");
      expect(view.purged).toBe(false);
    }
    expect((await call("GET", path, h.b)).status).toBe(404);
    expect((await call("GET", path, {})).status).toBe(401);
    const audits = await prisma.auditLog.findMany({
      where: { action: "leave.location_photo.view", entityId: duringId },
    });
    expect(audits).toHaveLength(4);
    // Audit hanya berisi id — tanpa koordinat/path.
    expect(JSON.stringify(audits.map((a) => a.after))).not.toContain(String(GPS.longitude));
    expect(JSON.stringify(audits.map((a) => a.after))).not.toContain("leave-location/");
  });

  test("ganti foto: objek lama dihapus, audit replace; 400/404/422 sesuai aturan", async () => {
    const path = `/leave-requests/${duringId}/location-photo`;
    const old = await prisma.leaveLocationPhoto.findUniqueOrThrow({
      where: { leaveRequestId: duringId },
    });
    const next = await photoBody("a");
    const res = await call("PUT", path, h.a, next);
    expect(res.status).toBe(200);
    expect((await data<RequestDto>(res)).locationPhoto.status).toBe("PRESENT");
    expect(fake.removed).toContain(`leave-location-photos/${old.storagePath}`);
    expect(await prisma.leaveLocationPhoto.count({ where: { leaveRequestId: duringId } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "leave.location_photo.replace", entityId: duringId },
      }),
    ).toBe(1);
    expect((await call("PUT", path, h.a, { ...next, latitude: 200 })).status).toBe(400);
    expect((await call("PUT", path, h.b, await photoBody("b"))).status).toBe(404);
    expect((await call("PUT", path, {}, next)).status).toBe(401);
    expect((await call("PUT", path, h.sa, next)).status).toBe(403);
    // Foto milik orang lain / belum terunggah → 422.
    await expect422(await call("PUT", path, h.a, await photoBody("b")));
    const missing = await data<{ path: string }>(
      await call("POST", "/leave/location-photo-upload", h.a, { contentType: "image/jpeg" }),
    );
    await expect422(await call("PUT", path, h.a, { ...GPS, photoPath: missing.path }));
  });

  test("TM-D101: path foto yang sudah dipakai baris lain → 422; path sendiri boleh diulang", async () => {
    const path = `/leave-requests/${duringId}/location-photo`;
    const own = await prisma.leaveLocationPhoto.findUniqueOrThrow({
      where: { leaveRequestId: duringId },
    });
    expect((await call("PUT", path, h.a, { ...GPS, photoPath: own.storagePath })).status).toBe(200);
    // Pengajuan lain (dibatalkan, dibuat langsung) yang fotonya memakai objek yang sama.
    const {
      id: _id,
      createdAt: _c,
      updatedAt: _u,
      ...copy
    } = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: duringId } });
    const otherRequest = await prisma.leaveRequest.create({
      data: { ...copy, status: "CANCELLED", idempotencyKey: null },
    });
    const reused = await photoBody("a");
    const other = await prisma.leaveLocationPhoto.create({
      data: {
        leaveRequestId: otherRequest.id,
        employeeId: emp.a,
        companyId: ids.company,
        storagePath: reused.photoPath,
        latitude: GPS.latitude,
        longitude: GPS.longitude,
        accuracyM: 12,
        capturedAt: new Date(),
        workDate: new Date(`${today}T00:00:00Z`),
      },
    });
    try {
      const body = await expect422(await call("PUT", path, h.a, reused));
      expect(body.error.message).toContain("sudah dipakai");
    } finally {
      await prisma.leaveLocationPhoto.delete({ where: { id: other.id } });
      await prisma.leaveRequest.delete({ where: { id: otherRequest.id } });
    }
  });

  test("sebelum masa cuti: boleh tanpa foto (Belum); foto sekarang 422 (baru bisa saat cuti)", async () => {
    const res = await submit("b", t.away, addDays(today, 3), addDays(today, 4));
    expect(res.status).toBe(200);
    const created = await data<RequestDto>(res);
    expect(created.annualDays).toBe(2);
    expect(created.locationPhoto).toMatchObject({ required: true, status: "PENDING" });
    const body = await expect422(
      await call("PUT", `/leave-requests/${created.id}/location-photo`, h.b, await photoBody("b")),
    );
    expect(body.error.message).toContain("selama masa cuti");
    expect((await call("GET", `/leave-requests/${created.id}/location-photo`, h.b)).status).toBe(
      404,
    );
  });

  test("setelah masa cuti tanpa foto: boleh, Tidak ada, HR PT diberi tahu sekali", async () => {
    const res = await submit("c", t.sick, addDays(today, -3), addDays(today, -2));
    expect(res.status).toBe(200);
    const created = await data<RequestDto>(res);
    expect(created.locationPhoto).toMatchObject({ required: true, status: "MISSING" });
    expect(await notices("leave.location_missing", "hr")).toBe(1);
    const row = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.locationMissingNotifiedAt).not.toBeNull();
    // Masa sudah lewat → foto tidak bisa diambil lagi.
    await expect422(
      await call("PUT", `/leave-requests/${created.id}/location-photo`, h.c, await photoBody("c")),
    );
    // Cron tidak mengirim ulang.
    const run = await runLeaveLocationDaily(new Date(), [emp.c]);
    expect(run.hrNotified).toBe(0);
    expect(await notices("leave.location_missing", "hr")).toBe(1);
  });
});

describe("cron pengingat & notifikasi HR (TM-D69)", () => {
  test("hari pertama → pengingat; hari terakhir → pengingat; H+1 → HR; idempoten; saklar mati = lewati", async () => {
    await setSwitch(true);
    const created = await data<RequestDto>(
      await submit("d", t.sick, addDays(today, 2), addDays(today, 3)),
    );
    const at = (days: number) => new Date(Date.now() + days * DAY);
    expect(await runLeaveLocationDaily(at(2), [emp.d])).toEqual({
      remindedFirst: 1,
      remindedLast: 0,
      hrNotified: 0,
      skipped: false,
    });
    expect((await runLeaveLocationDaily(at(2), [emp.d])).remindedFirst).toBe(0);
    expect((await runLeaveLocationDaily(at(3), [emp.d])).remindedLast).toBe(1);
    expect((await runLeaveLocationDaily(at(3), [emp.d])).remindedLast).toBe(0);
    const hrBefore = await notices("leave.location_missing", "hr");
    expect((await runLeaveLocationDaily(at(4), [emp.d])).hrNotified).toBe(1);
    expect((await runLeaveLocationDaily(at(5), [emp.d])).hrNotified).toBe(0);
    expect(await notices("leave.location_missing", "hr")).toBe(hrBefore + 1);
    expect(await notices("leave.location_reminder", "d")).toBe(2);
    const reminders = await prisma.notification.findMany({
      where: { type: "leave.location_reminder", recipientAccountId: accounts.d },
    });
    expect(reminders.every((n) => n.targetType === "LEAVE_REQUEST")).toBe(true);
    expect(reminders.every((n) => n.targetId === created.id)).toBe(true);

    await setSwitch(false);
    expect(await runLeaveLocationDaily(at(2), [emp.d])).toMatchObject({ skipped: true });
    await setSwitch(true);
  });
});

describe("TM-D75: semua jenis bawaan wajib foto lokasi (Cuti tahunan & izin)", () => {
  const def = { annual: "", marry: "" };
  let restoreTypes: () => Promise<void> = async () => {};
  let restoreSwitch: () => Promise<void> = async () => {};

  // Baris bawaan bersama: hanya kolom requiresLocationPhoto diubah, dipulihkan persis di afterAll.
  beforeAll(async () => {
    for (const row of await data<{ id: string; code: string }[]>(
      await call("GET", "/leave-types", h.a),
    )) {
      if (row.code === "CUTI_TAHUNAN") def.annual = row.id;
      if (row.code === "IZIN_MENIKAH") def.marry = row.id;
    }
    restoreTypes = await requireLocationPhoto(["CUTI_TAHUNAN", "IZIN_MENIKAH"]);
    restoreSwitch = await setSwitch(true);
  });
  afterAll(async () => {
    await restoreSwitch();
    await restoreTypes();
  });

  const snapshot = async (id: string) =>
    (await prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).locationPhotoRequired;

  for (const [label, who, key] of [
    ["Cuti tahunan", "g", "annual"],
    ["Izin menikah", "h", "marry"],
  ] as const) {
    test(`${label}: di dalam masa cuti tanpa foto → 422; dengan foto → 200 Ada`, async () => {
      await expect422(await submit(who, def[key], today), "LOCATION_PHOTO_REQUIRED");
      const res = await submit(who, def[key], today, today, {
        locationPhoto: await photoBody(who),
      });
      expect(res.status).toBe(200);
      const created = await data<RequestDto>(res);
      expect(created.locationPhoto).toMatchObject({ required: true, status: "PRESENT" });
      expect(await snapshot(created.id)).toBe(true);
    });

    test(`${label}: diajukan jauh hari tanpa foto → 200 Belum; pengingat hari pertama & terakhir`, async () => {
      const res = await submit(who, def[key], addDays(today, 5), addDays(today, 6));
      expect(res.status).toBe(200);
      const created = await data<RequestDto>(res);
      expect(created.locationPhoto).toMatchObject({ required: true, status: "PENDING" });
      expect(await snapshot(created.id)).toBe(true);
      const at = (days: number) => new Date(Date.now() + days * DAY);
      expect(await runLeaveLocationDaily(at(5), [emp[who]])).toMatchObject({ remindedFirst: 1 });
      expect(await runLeaveLocationDaily(at(6), [emp[who]])).toMatchObject({ remindedLast: 1 });
      expect(await notices("leave.location_reminder", who)).toBe(2);
    });
  }

  test("saklar server MATI: Cuti tahunan hari ini tanpa foto → 200, tidak wajib, cron dilewati (TM-D73)", async () => {
    const restore = await setSwitch(false);
    try {
      const res = await submit("i", def.annual, today);
      expect(res.status).toBe(200);
      const created = await data<RequestDto>(res);
      expect(created.locationPhoto).toMatchObject({ required: false, status: "PENDING" });
      expect(await snapshot(created.id)).toBe(false);
      expect(await runLeaveLocationDaily(new Date(), [emp.i])).toMatchObject({ skipped: true });
    } finally {
      await restore();
    }
    // Saklar menyala lagi: pengajuan lama tetap tidak wajib → tidak ada pengingat / notifikasi HR.
    const later = new Date(Date.now() + DAY);
    expect(await runLeaveLocationDaily(later, [emp.i])).toMatchObject({
      remindedFirst: 0,
      remindedLast: 0,
      hrNotified: 0,
    });
    expect(await notices("leave.location_reminder", "i")).toBe(0);
  });
});

describe("lapor cepat: foto dibawa saat dilengkapi (TM-D68, TM-D73 1)", () => {
  test("foto saat lapor → status Ada; atasan & HR melihat; dilengkapi → foto ikut ke pengajuan", async () => {
    await setSwitch(true);
    const report = await data<ReportDto>(
      await call("POST", "/leave-reports", h.b, { startDate: today, endDate: today }),
    );
    expect(report.locationPhoto.status).toBe("PENDING");
    const res = await call(
      "PUT",
      `/leave-reports/${report.id}/location-photo`,
      h.b,
      await photoBody("b"),
    );
    expect(res.status).toBe(200);
    expect((await data<ReportDto>(res)).locationPhoto.status).toBe("PRESENT");
    expect(
      (await call("PUT", `/leave-reports/${report.id}/location-photo`, h.a, await photoBody("a")))
        .status,
    ).toBe(404);
    for (const who of ["b", "boss", "hr"] as const) {
      expect((await call("GET", `/leave-reports/${report.id}/location-photo`, h[who])).status).toBe(
        200,
      );
    }
    expect((await call("GET", `/leave-reports/${report.id}/location-photo`, h.a)).status).toBe(404);
    // Tanpa lampiran tetap 422 (TM-D73 1).
    await expect422(
      await call("POST", `/leave-reports/${report.id}/complete`, h.b, {
        leaveTypeId: t.sick,
        reason: "Demam",
      }),
    );
    const done = await data<RequestDto>(
      await call("POST", `/leave-reports/${report.id}/complete`, h.b, {
        leaveTypeId: t.sick,
        reason: "Demam",
        attachmentPath: await doc(h.b),
      }),
    );
    expect(done.locationPhoto).toMatchObject({ required: true, status: "PRESENT" });
    const photo = await prisma.leaveLocationPhoto.findUniqueOrThrow({
      where: { leaveReportId: report.id },
    });
    expect(photo.leaveRequestId).toBe(done.id);
    expect((await call("GET", `/leave-requests/${done.id}/location-photo`, h.boss)).status).toBe(
      200,
    );
  });

  test("dilengkapi di dalam masa laporan tanpa foto → 422; dengan foto inline → 200", async () => {
    await setSwitch(true);
    const report = await data<ReportDto>(
      await call("POST", "/leave-reports", h.f, { startDate: today, endDate: today }),
    );
    const base = { leaveTypeId: t.sick, reason: "Demam", attachmentPath: await doc(h.f) };
    await expect422(
      await call("POST", `/leave-reports/${report.id}/complete`, h.f, base),
      "LOCATION_PHOTO_REQUIRED",
    );
    const done = await data<RequestDto>(
      await call("POST", `/leave-reports/${report.id}/complete`, h.f, {
        ...base,
        locationPhoto: await photoBody("f"),
      }),
    );
    expect(done.locationPhoto.status).toBe("PRESENT");
  });
});

describe("retensi (TM-D72)", () => {
  test("lewat masa simpan selfie → file dihapus, baris ditandai; lihat = purged tanpa URL", async () => {
    const before = fake.removed.length;
    const result = await purgeLeaveLocationPhotos(new Date(Date.now() + 40 * 31 * DAY), [emp.a]);
    expect(result.purged).toBe(1);
    expect(fake.removed.length).toBe(before + 1);
    const request = await prisma.leaveRequest.findFirstOrThrow({
      where: { employeeId: emp.a, locationPhoto: { isNot: null } },
    });
    const view = await data<PhotoView>(
      await call("GET", `/leave-requests/${request.id}/location-photo`, h.a),
    );
    expect(view).toMatchObject({ purged: true, url: null });
    expect(
      (await purgeLeaveLocationPhotos(new Date(Date.now() + 40 * 31 * DAY), [emp.a])).purged,
    ).toBe(0);
  });
});
