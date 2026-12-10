import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";

// TM-D79/D81 (migrasi tm_d79_leave_drafts): constraint skema draf cuti.
// Semua data bertanda __test + RUN (uuid karyawan acak); dihapus di afterAll.
const RUN = crypto.randomUUID().slice(0, 8);
const TAG = `__test-${RUN}`;
const prisma = getPrisma();
const attempt = <T>(run: () => PromiseLike<T>) => (async () => run())();

const employeeId = crypto.randomUUID();
let leaveTypeId = "";
let leaveRequestId = "";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const expiresAt = new Date(Date.now() + 30 * 86_400_000);

beforeAll(async () => {
  const type = await prisma.leaveType.create({
    data: { code: `D${TAG}`, name: `Test ${TAG}`, category: "PERMIT" },
  });
  leaveTypeId = type.id;
  const request = await prisma.leaveRequest.create({
    data: {
      employeeId,
      companyId: crypto.randomUUID(),
      leaveTypeId,
      category: "PERMIT",
      startDate: day("2026-11-02"),
      endDate: day("2026-11-02"),
      workDates: [day("2026-11-02")],
      days: 1,
      reason: `test ${TAG}`,
      status: "REJECTED",
      createdByEmployeeId: employeeId,
    },
  });
  leaveRequestId = request.id;
});

afterAll(async () => {
  // Draf dulu: FK jenis RESTRICT.
  await prisma.leaveRequestDraft.deleteMany({ where: { employeeId } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId } });
  await prisma.leaveType.deleteMany({ where: { code: `D${TAG}` } });
  await disconnectPrisma();
});

describe("draf pengajuan cuti (TM-D79/D81)", () => {
  test("draf kosong (setengah jadi) boleh; hanya expiresAt wajib", async () => {
    const row = await prisma.leaveRequestDraft.create({ data: { employeeId, expiresAt } });
    expect(row.leaveTypeId).toBeNull();
    expect(row.startDate).toBeNull();
  });

  test("CHECK: tanggal mulai > selesai ditolak; satu tanggal saja boleh", async () => {
    await expect(
      attempt(() =>
        prisma.leaveRequestDraft.create({
          data: { employeeId, expiresAt, startDate: day("2026-12-10"), endDate: day("2026-12-09") },
        }),
      ),
    ).rejects.toThrow();
    const only = await prisma.leaveRequestDraft.create({
      data: { employeeId, expiresAt, startDate: day("2026-12-10") },
    });
    expect(only.endDate).toBeNull();
  });

  test("SET NULL: menghapus pengajuan asal mengosongkan resubmittedFromId; RESTRICT jenis", async () => {
    const draft = await prisma.leaveRequestDraft.create({
      data: { employeeId, expiresAt, leaveTypeId, resubmittedFromId: leaveRequestId },
    });
    await expect(
      attempt(() => prisma.leaveType.delete({ where: { id: leaveTypeId } })),
    ).rejects.toThrow();
    await prisma.leaveRequest.delete({ where: { id: leaveRequestId } });
    const after = await prisma.leaveRequestDraft.findUniqueOrThrow({ where: { id: draft.id } });
    expect(after.resubmittedFromId).toBeNull();
  });
});
