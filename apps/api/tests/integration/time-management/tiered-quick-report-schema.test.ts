import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";

// TM-D38–D48 (migrasi tm_d47_tiered_approval & tm_d38_leave_quick_reports): constraint skema approval
// berjenjang dan lapor cepat. Semua data bertanda RUN (uuid karyawan acak, kode/nama berakhiran RUN).
const RUN = crypto.randomUUID().slice(0, 8);
const prisma = getPrisma();
const attempt = <T>(run: () => PromiseLike<T>) => (async () => run())();

const employeeId = crypto.randomUUID();
const companyId = crypto.randomUUID();
const requestIds: string[] = [];
let leaveTypeId = "";
let leaveRequestId = "";
const deptName = `T-${RUN}-approval-levels`;

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

async function approvalRequest() {
  const row = await prisma.approvalRequest.create({
    data: {
      subjectType: "LEAVE",
      subjectId: crypto.randomUUID(),
      requesterEmployeeId: employeeId,
      companyId,
      mode: "TIERED",
    },
  });
  requestIds.push(row.id);
  return row.id;
}

const report = (data: Partial<{ startDate: Date; endDate: Date; days: number }> = {}) =>
  prisma.leaveReport.create({
    data: {
      employeeId,
      companyId,
      startDate: data.startDate ?? day("2026-11-02"),
      endDate: data.endDate ?? day("2026-11-03"),
      workDates: [day("2026-11-02"), day("2026-11-03")],
      days: data.days ?? 2,
      createdByEmployeeId: employeeId,
    },
  });

beforeAll(async () => {
  const type = await prisma.leaveType.create({
    data: { code: `T-${RUN}`, name: `Test ${RUN}`, category: "ANNUAL" },
  });
  leaveTypeId = type.id;
  const request = await prisma.leaveRequest.create({
    data: {
      employeeId,
      companyId,
      leaveTypeId,
      category: "ANNUAL",
      startDate: day("2026-11-02"),
      endDate: day("2026-11-02"),
      workDates: [day("2026-11-02")],
      days: 1,
      reason: `test ${RUN}`,
      createdByEmployeeId: employeeId,
    },
  });
  leaveRequestId = request.id;
});

afterAll(async () => {
  await prisma.leaveReport.deleteMany({ where: { employeeId } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId } }); // nudges ikut terhapus (cascade)
  await prisma.leaveType.deleteMany({ where: { code: `T-${RUN}` } });
  await prisma.approvalRequest.deleteMany({ where: { id: { in: requestIds } } }); // langkah cascade
  await prisma.department.deleteMany({ where: { name: deptName } });
  await disconnectPrisma();
});

describe("approval berjenjang (TM-D47/D48)", () => {
  test("langkah lama tanpa level = 0; MANAGER tingkat 1–3 + HR dalam satu permintaan", async () => {
    const requestId = await approvalRequest();
    const legacy = await prisma.approvalStep.create({ data: { requestId, kind: "HR" } });
    expect(legacy.level).toBe(0);
    expect(legacy.approverEmployeeId).toBeNull();
    const approver = crypto.randomUUID();
    await prisma.approvalStep.createMany({
      data: [1, 2, 3].map((level) => ({
        requestId,
        kind: "MANAGER" as const,
        level,
        approverEmployeeId: approver,
      })),
    });
    expect(await prisma.approvalStep.count({ where: { requestId } })).toBe(4);
  });

  test("kunci unik (request, kind, level)", async () => {
    const requestId = await approvalRequest();
    await prisma.approvalStep.create({ data: { requestId, kind: "MANAGER", level: 1 } });
    await expect(
      attempt(() => prisma.approvalStep.create({ data: { requestId, kind: "MANAGER", level: 1 } })),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  test("CHECK level 0–3", async () => {
    const requestId = await approvalRequest();
    await expect(
      attempt(() => prisma.approvalStep.create({ data: { requestId, kind: "MANAGER", level: 4 } })),
    ).rejects.toThrow();
  });

  test("CHECK departments.approval_levels 1–3 atau kosong", async () => {
    const dept = await prisma.department.create({ data: { name: deptName } });
    expect(dept.approvalLevels).toBeNull();
    await prisma.department.update({ where: { id: dept.id }, data: { approvalLevels: 3 } });
    await expect(
      attempt(() =>
        prisma.department.update({ where: { id: dept.id }, data: { approvalLevels: 0 } }),
      ),
    ).rejects.toThrow();
    await expect(
      attempt(() =>
        prisma.department.update({ where: { id: dept.id }, data: { approvalLevels: 4 } }),
      ),
    ).rejects.toThrow();
  });
});

describe("lapor cepat (TM-D38–D44)", () => {
  test("bawaan: AWAITING_REASON, tanpa jenis", async () => {
    const row = await report();
    expect(row.status).toBe("AWAITING_REASON");
    expect(row.leaveTypeId).toBeNull();
  });

  test("CHECK 1–7 hari dan rentang tanggal", async () => {
    await expect(attempt(() => report({ days: 8 }))).rejects.toThrow();
    await expect(attempt(() => report({ days: 0 }))).rejects.toThrow();
    await expect(
      attempt(() => report({ startDate: day("2026-11-05"), endDate: day("2026-11-04") })),
    ).rejects.toThrow();
  });

  test("satu pengajuan hanya untuk satu laporan; pengajuan bertaut tidak bisa dihapus", async () => {
    const first = await report();
    await prisma.leaveReport.update({ where: { id: first.id }, data: { leaveRequestId } });
    const second = await report();
    await expect(
      attempt(() =>
        prisma.leaveReport.update({ where: { id: second.id }, data: { leaveRequestId } }),
      ),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      attempt(() => prisma.leaveRequest.delete({ where: { id: leaveRequestId } })),
    ).rejects.toMatchObject({ code: "P2003" });
    await prisma.leaveReport.update({ where: { id: first.id }, data: { leaveRequestId: null } });
  });

  test("konsekuensi tolak nullable; lonceng ikut terhapus bersama pengajuan", async () => {
    const before = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: leaveRequestId } });
    expect(before.rejectConsequence).toBeNull();
    await prisma.leaveRequest.update({
      where: { id: leaveRequestId },
      data: { rejectConsequence: "UNPAID" },
    });
    const temp = await prisma.leaveRequest.create({
      data: {
        employeeId,
        companyId,
        leaveTypeId,
        category: "ANNUAL",
        startDate: day("2026-11-09"),
        endDate: day("2026-11-09"),
        workDates: [day("2026-11-09")],
        days: 1,
        reason: `test ${RUN}`,
        createdByEmployeeId: employeeId,
      },
    });
    await prisma.leaveRequestNudge.create({
      data: { requestId: temp.id, accountId: crypto.randomUUID() },
    });
    await prisma.leaveRequest.delete({ where: { id: temp.id } });
    expect(await prisma.leaveRequestNudge.count({ where: { requestId: temp.id } })).toBe(0);
  });
});
