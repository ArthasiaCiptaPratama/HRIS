import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { mapPathConflict } from "../../../src/modules/leave/leave-location.ts";

// TM-D66/D68/D73/D101 (migrasi tm_d66_leave_location_photo, leave_location_photo_path_unique): constraint skema foto lokasi cuti.
// Semua data bertanda __test + RUN (uuid karyawan acak, koordinat palsu 0,0); dihapus di afterAll.
const RUN = crypto.randomUUID().slice(0, 8);
const TAG = `__test-${RUN}`;
const prisma = getPrisma();
const attempt = <T>(run: () => PromiseLike<T>) => (async () => run())();

const employeeId = crypto.randomUUID();
const companyId = crypto.randomUUID();
let leaveTypeId = "";
let leaveRequestId = "";
let leaveReportId = "";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const photo = (parent: { leaveRequestId?: string; leaveReportId?: string }) =>
  prisma.leaveLocationPhoto.create({
    data: {
      employeeId,
      companyId,
      ...parent,
      storagePath: `${TAG}/photo.jpg`,
      latitude: 0,
      longitude: 0,
      accuracyM: 10,
      capturedAt: new Date(),
      workDate: day("2026-11-02"),
    },
  });

beforeAll(async () => {
  const type = await prisma.leaveType.create({
    data: { code: `T${TAG}`, name: `Test ${TAG}`, category: "SICK" },
  });
  leaveTypeId = type.id;
  const request = await prisma.leaveRequest.create({
    data: {
      employeeId,
      companyId,
      leaveTypeId,
      category: "SICK",
      startDate: day("2026-11-02"),
      endDate: day("2026-11-02"),
      workDates: [day("2026-11-02")],
      days: 1,
      reason: `test ${TAG}`,
      createdByEmployeeId: employeeId,
    },
  });
  leaveRequestId = request.id;
  const report = await prisma.leaveReport.create({
    data: {
      employeeId,
      companyId,
      startDate: day("2026-11-02"),
      endDate: day("2026-11-02"),
      workDates: [day("2026-11-02")],
      days: 1,
      createdByEmployeeId: employeeId,
    },
  });
  leaveReportId = report.id;
});

afterAll(async () => {
  await prisma.leaveLocationPhoto.deleteMany({ where: { employeeId } });
  await prisma.leaveReport.deleteMany({ where: { employeeId } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId } });
  await prisma.leaveType.deleteMany({ where: { code: `T${TAG}` } });
  await disconnectPrisma();
});

describe("foto lokasi cuti (TM-D66/D68/D73)", () => {
  test("bawaan: jenis tidak wajib foto, pengajuan tanpa snapshot & pengingat", async () => {
    const type = await prisma.leaveType.findUniqueOrThrow({ where: { id: leaveTypeId } });
    expect(type.requiresLocationPhoto).toBe(false);
    const request = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: leaveRequestId } });
    expect(request.locationPhotoRequired).toBe(false);
    expect(request.locationReminderFirstSentAt).toBeNull();
    expect(request.locationReminderLastSentAt).toBeNull();
    expect(request.locationMissingNotifiedAt).toBeNull();
  });

  test("CHECK: foto tanpa pengajuan maupun lapor cepat ditolak", async () => {
    await expect(attempt(() => photo({}))).rejects.toThrow();
  });

  test("foto lapor cepat dibawa ke pengajuan (baris sama); satu foto per induk", async () => {
    const row = await photo({ leaveReportId });
    expect(row.isMock).toBe(false);
    expect(row.photoPurgedAt).toBeNull();
    await expect(attempt(() => photo({ leaveReportId }))).rejects.toThrow();
    const moved = await prisma.leaveLocationPhoto.update({
      where: { id: row.id },
      data: { leaveRequestId },
    });
    expect(moved.leaveReportId).toBe(leaveReportId);
    expect(moved.leaveRequestId).toBe(leaveRequestId);
    await expect(attempt(() => photo({ leaveRequestId }))).rejects.toThrow();
  });

  test("TM-D101: storage_path unik (jaring pengaman) → dipetakan ke 422 yang sama", async () => {
    // Baris dari test sebelumnya memakai `${TAG}/photo.jpg`; induk lain dengan path sama ditolak DB.
    const other = await prisma.leaveReport.create({
      data: {
        employeeId,
        companyId,
        startDate: day("2026-11-03"),
        endDate: day("2026-11-03"),
        workDates: [day("2026-11-03")],
        days: 1,
        createdByEmployeeId: employeeId,
      },
    });
    const error = await photo({ leaveReportId: other.id }).catch((e: unknown) => e);
    expect((error as { code?: string }).code).toBe("P2002");
    expect(() => mapPathConflict(error)).toThrow("Foto lokasi ini sudah dipakai. Ambil foto baru.");
  });

  test("RESTRICT: pengajuan yang punya foto tidak bisa dihapus", async () => {
    await expect(
      attempt(() => prisma.leaveRequest.delete({ where: { id: leaveRequestId } })),
    ).rejects.toThrow();
  });
});
