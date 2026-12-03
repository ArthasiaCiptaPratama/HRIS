import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Permission } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import type { Actor } from "../../../src/core/access/index.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import {
  afterCommitQueue,
  autoApprove,
  autoApproveRequest,
  type ChainEntry,
  chainApproverSubjects,
  createApprovalRequest,
  isChainApprover,
  listActionable,
  pendingApprovers,
  reassignPendingManagerSteps,
  releasePendingManagerSteps,
} from "../../../src/modules/approval/index.ts";
import { deleteAttendanceData } from "../../helpers/attendance.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

// TM-D46–D48, D53, D54, D59, D60 (B1): approval berjenjang LEAVE/PERMIT — tingkat atasan 1–3 berurutan,
// HR paralel sejak awal, satu tolak final, approver snapshot per langkah (tidak dialihkan EMP-D8).
// Pengajuan izin dibuat lewat API cuti (handler & afterCommit sungguhan), lalu approval-nya diganti TIERED.
const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(RUN.toLowerCase());
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: createFakeStorage().storage,
});
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);

const ids = { status: "", department: "", position: "", employees: [] as string[] };
const emp = { req: "", l1: "", l2: "", l3: "", hrEmp: "", noAcc: "", other: "", newBoss: "" };
let companyId = "";
let shiftId = "";
let permitTypeId = "";
let h: Record<
  "sa" | "hr" | "hr2" | "req" | "l1" | "l2" | "l3" | "hrEmp" | "other",
  Record<string, string>
>;
const actors: Partial<Record<"l1" | "l2" | "hr", Actor>> = {};
// Tanggal unik per pengajuan (izin 1 hari; roster disiapkan di beforeAll).
const DATES = Array.from({ length: 20 }, (_, i) => `2096-08-${String(i + 1).padStart(2, "0")}`);
let nextDate = 0;

type StepDto = {
  kind: "MANAGER" | "HR";
  level: number;
  approverName: string | null;
  decision: string;
  myRight: string | null;
};
type ApprovalDto = {
  id: string;
  mode: string;
  status: string;
  steps: StepDto[];
  canDecide: boolean;
  canOverride: boolean;
};
type LeaveDto = { id: string; status: string; approval: { id: string } | null };

async function requestPermit(): Promise<LeaveDto> {
  const date = DATES[nextDate++] as string;
  const res = await call("POST", "/leave-requests", h.req, {
    leaveTypeId: permitTypeId,
    startDate: date,
    endDate: date,
    reason: "Urusan keluarga",
  });
  expect(res.status).toBe(200);
  return data<LeaveDto>(res);
}

/**
 * Paket A (TM-D46): API cuti/izin kini membuat approval TIERED. Untuk regresi jalur lama, approval
 * pengajuan diganti approval PARALLEL (atasan snapshot L1 + HR) lewat createApprovalRequest.
 */
async function parallelPermit(): Promise<LeaveDto> {
  const leave = await requestPermit();
  const approval = await prisma.$transaction(async (tx) => {
    await tx.approvalRequest.deleteMany({ where: { subjectType: "PERMIT", subjectId: leave.id } });
    return createApprovalRequest(tx, {
      subjectType: "PERMIT",
      subjectId: leave.id,
      requesterEmployeeId: emp.req,
      companyId,
      managerEmployeeId: emp.l1,
    });
  });
  return { ...leave, approval: { id: approval.id } };
}

/** Ganti approval bawaan (TIERED dari bagan) dengan rantai berjenjang tertentu lewat createApprovalRequest. */
async function tiered(leaveId: string, chain: ChainEntry[]) {
  return prisma.$transaction(async (tx) => {
    await tx.approvalRequest.deleteMany({ where: { subjectType: "PERMIT", subjectId: leaveId } });
    return createApprovalRequest(tx, {
      subjectType: "PERMIT",
      subjectId: leaveId,
      requesterEmployeeId: emp.req,
      companyId,
      managerEmployeeId: null,
      mode: "TIERED",
      chain,
    });
  });
}

const view = async (approvalId: string, headers: Record<string, string>) =>
  data<ApprovalDto>(await call("GET", `/approvals/${approvalId}`, headers));
const decide = (
  approvalId: string,
  headers: Record<string, string>,
  body: { decision: "APPROVED" | "REJECTED"; note?: string } = { decision: "APPROVED" },
) => call("POST", `/approvals/${approvalId}/decision`, headers, body);
const leaveStatus = async (leaveId: string) =>
  (await prisma.leaveRequest.findUniqueOrThrow({ where: { id: leaveId } })).status;
const twoLevels = (): ChainEntry[] => [
  { level: 1, approverEmployeeId: emp.l1 },
  { level: 2, approverEmployeeId: emp.l2 },
];

beforeAll(async () => {
  companyId = await acpCompanyId();
  ids.status = (await prisma.employmentStatus.create({ data: { name: `TA ${RUN}` } })).id;
  ids.department = (await prisma.department.create({ data: { name: `TA ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `TA ${RUN}`, departmentId: ids.department } })
  ).id;
  const mk = async (n: string, managerId: string | null = null) => {
    const id = (
      await prisma.employee.create({
        data: {
          employeeNumber: `TA-${RUN}-${n}`,
          fullName: `Berjenjang ${RUN} ${n}`,
          joinDate: D("2020-01-01"),
          companyId,
          employmentStatusId: ids.status,
          positionId: ids.position,
          managerId,
        },
      })
    ).id;
    ids.employees.push(id);
    return id;
  };
  emp.l3 = await mk("L3");
  emp.l2 = await mk("L2", emp.l3);
  emp.l1 = await mk("L1", emp.l2);
  emp.req = await mk("REQ", emp.l1);
  emp.hrEmp = await mk("HREMP");
  emp.noAcc = await mk("NOACC");
  emp.other = await mk("OTHER");
  emp.newBoss = await mk("NEWBOSS");

  shiftId = (
    await prisma.shift.create({
      data: {
        companyId,
        code: `T${RUN.slice(0, 5)}`,
        name: `Berjenjang ${RUN}`,
        startMinute: 420,
        endMinute: 1140,
      },
    })
  ).id;
  await prisma.rosterDay.createMany({
    data: DATES.map((date) => ({
      employeeId: emp.req,
      workDate: D(date),
      shiftId,
      source: "MANUAL" as const,
    })),
  });

  const loginEmployee = async (employeeId: string) =>
    auth.loginAs("EMPLOYEE", { employeeId, companies: [companyId] });
  const toActor = (
    account: { id: string; authUserId: string; email: string },
    role: Actor["role"],
    employeeId: string | null,
  ): Actor => ({
    accountId: account.id,
    authUserId: account.authUserId,
    email: account.email,
    role,
    employeeId,
    isPrimarySuperAdmin: false,
    grants: new Set<Permission>(),
    companyIds: new Set([companyId]),
  });
  const l1 = await loginEmployee(emp.l1);
  const l2 = await loginEmployee(emp.l2);
  const hr = await auth.loginAs("HR_ADMIN", { companies: [companyId] });
  actors.l1 = toActor(l1.account, "EMPLOYEE", emp.l1);
  actors.l2 = toActor(l2.account, "EMPLOYEE", emp.l2);
  actors.hr = toActor(hr.account, "HR_ADMIN", null);
  h = {
    sa: (await auth.loginAs("SUPER_ADMIN")).headers,
    hr: hr.headers,
    hr2: (await auth.loginAs("HR_ADMIN", { companies: [companyId] })).headers,
    req: (await loginEmployee(emp.req)).headers,
    l1: l1.headers,
    l2: l2.headers,
    l3: (await loginEmployee(emp.l3)).headers,
    hrEmp: (await auth.loginAs("HR_ADMIN", { employeeId: emp.hrEmp, companies: [companyId] }))
      .headers,
    other: (await loginEmployee(emp.other)).headers,
  };
  await loginEmployee(emp.newBoss);
  const created = await call("POST", "/leave-types", h.sa, {
    code: `TA_${RUN}`,
    name: `Izin berjenjang ${RUN}`,
    category: "PERMIT",
    maxDaysPerRequest: 1,
    documentRequiredAfterDays: null,
    isActive: true,
  });
  expect(created.status).toBe(200);
  permitTypeId = (await data<{ id: string }>(created)).id;
});

afterAll(async () => {
  const requests = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: ids.employees } },
    select: { id: true },
  });
  const leaveIds = requests.map((r) => r.id);
  const approvals = await prisma.approvalRequest.findMany({
    where: { subjectId: { in: leaveIds } },
    select: { id: true },
  });
  await prisma.auditLog.deleteMany({
    where: { entityId: { in: [...leaveIds, ...approvals.map((a) => a.id)] } },
  });
  await prisma.approvalRequest.deleteMany({ where: { subjectId: { in: leaveIds } } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveLedger.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.leaveType.deleteMany({ where: { code: `TA_${RUN}` } });
  await deleteAttendanceData(ids.employees);
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.shift.delete({ where: { id: shiftId } });
  await auth.cleanup();
  await prisma.employee.updateMany({
    where: { id: { in: ids.employees } },
    data: { managerId: null },
  });
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.position.delete({ where: { id: ids.position } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await disconnectPrisma();
});

describe("pembuatan TIERED", () => {
  test("langkah per tingkat + HR level 0; managerEmployeeId = tingkat terendah; view berurutan", async () => {
    const leave = await requestPermit();
    const created = await tiered(leave.id, [
      { level: 1, approverEmployeeId: emp.l1 },
      { level: 3, approverEmployeeId: emp.l3 },
    ]);
    expect(created).toMatchObject({ mode: "TIERED", managerEmployeeId: emp.l1 });
    expect(created.steps.map((s) => [s.kind, s.level, s.approverEmployeeId])).toEqual([
      ["MANAGER", 1, emp.l1],
      ["MANAGER", 3, emp.l3],
      ["HR", 0, null],
    ]);

    const asL3 = await view(created.id, h.l3);
    expect(asL3.mode).toBe("TIERED");
    expect(asL3.steps.map((s) => [s.kind, s.level, s.approverName])).toEqual([
      ["MANAGER", 1, `Berjenjang ${RUN} L1`],
      ["MANAGER", 3, `Berjenjang ${RUN} L3`],
      ["HR", 0, null],
    ]);
    // L3 boleh melihat sebelum gilirannya, tapi belum bisa memutus.
    expect(asL3).toMatchObject({ canDecide: false, canOverride: false });
    expect((await view(created.id, h.l1)).canDecide).toBe(true);
  });

  test("approver tanpa akun aktif dilewati (celah tingkat tetap); rantai kosong → HR saja", async () => {
    const leave = await requestPermit();
    const created = await tiered(leave.id, [
      { level: 1, approverEmployeeId: emp.noAcc },
      { level: 2, approverEmployeeId: emp.l2 },
    ]);
    expect(created).toMatchObject({ mode: "TIERED", managerEmployeeId: emp.l2 });
    expect(created.steps.map((s) => [s.kind, s.level])).toEqual([
      ["MANAGER", 2],
      ["HR", 0],
    ]);
    // L2 adalah tingkat terendah yang tersisa → langsung gilirannya.
    expect((await view(created.id, h.l2)).canDecide).toBe(true);

    const empty = await requestPermit();
    const hrOnly = await tiered(empty.id, [{ level: 1, approverEmployeeId: emp.noAcc }]);
    expect(hrOnly).toMatchObject({ mode: "SINGLE", managerEmployeeId: null });
    expect(hrOnly.steps.map((s) => [s.kind, s.level, s.approverEmployeeId])).toEqual([
      ["HR", 0, null],
    ]);
    const none = await requestPermit();
    expect((await tiered(none.id, [])).steps.map((s) => s.kind)).toEqual(["HR"]);
  });

  test("rantai salah bentuk ditolak (pengaju, urutan, duplikat, mode)", async () => {
    const leave = await requestPermit();
    const bad: ChainEntry[][] = [
      [{ level: 1, approverEmployeeId: emp.req }],
      [
        { level: 2, approverEmployeeId: emp.l1 },
        { level: 1, approverEmployeeId: emp.l2 },
      ],
      [
        { level: 1, approverEmployeeId: emp.l1 },
        { level: 2, approverEmployeeId: emp.l1 },
      ],
    ];
    for (const chain of bad) {
      await expect(tiered(leave.id, chain)).rejects.toThrow("Rantai atasan");
    }
    await expect(
      prisma.$transaction((tx) =>
        createApprovalRequest(tx, {
          subjectType: "PERMIT",
          subjectId: crypto.randomUUID(),
          requesterEmployeeId: emp.req,
          companyId,
          managerEmployeeId: emp.l1,
          chain: twoLevels(),
        }),
      ),
    ).rejects.toThrow("Rantai atasan");
    // Transaksi gagal → approval bawaan tetap ada (Paket A: API membuat TIERED dari bagan).
    expect(
      await prisma.approvalRequest.count({ where: { subjectId: leave.id, mode: "TIERED" } }),
    ).toBe(1);
  });
});

describe("keputusan berurutan", () => {
  test("L1 → L2 → HR = APPROVED; L2 sebelum L1 = 403; orang lain 404; status cuti mengikuti", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    expect((await decide(approval.id, h.l2)).status).toBe(403);
    expect((await decide(approval.id, h.other)).status).toBe(404);

    // listActionable: hanya pada gilirannya; HR sejak awal.
    const actionable = async (actor: Actor) =>
      (await listActionable(actor, "PERMIT")).map((v) => v.id);
    expect(await actionable(actors.l1 as Actor)).toContain(approval.id);
    expect(await actionable(actors.l2 as Actor)).not.toContain(approval.id);
    expect(await actionable(actors.hr as Actor)).toContain(approval.id);
    expect(await pendingApprovers("PERMIT", leave.id)).toMatchObject({
      requestId: approval.id,
      companyId,
      status: "PENDING",
      supervisor: { employeeId: emp.l1, level: 1 },
      hrPending: true,
    });

    const r1 = await decide(approval.id, h.l1);
    expect(r1.status).toBe(200);
    expect((await data<{ status: string }>(r1)).status).toBe("PENDING");
    expect(await actionable(actors.l2 as Actor)).toContain(approval.id);
    expect((await pendingApprovers("PERMIT", leave.id))?.supervisor).toEqual({
      employeeId: emp.l2,
      level: 2,
    });
    // Satu orang satu langkah: L1 tidak bisa memutus lagi.
    expect((await decide(approval.id, h.l1)).status).toBe(403);

    expect((await decide(approval.id, h.l2)).status).toBe(200);
    expect(await leaveStatus(leave.id)).toBe("PENDING");
    const last = await decide(approval.id, h.hr);
    expect((await data<{ status: string }>(last)).status).toBe("APPROVED");
    expect(await leaveStatus(leave.id)).toBe("APPROVED");
    expect(await pendingApprovers("PERMIT", leave.id)).toMatchObject({
      status: "APPROVED",
      supervisor: null,
      hrPending: false,
    });
    const audits = await prisma.auditLog.findMany({
      where: { entityId: approval.id, action: "approval.decide" },
    });
    expect(audits.map((a) => (a.after as { levels?: number[] }).levels).sort()).toEqual([
      [0],
      [1],
      [2],
    ]);
  });

  test("HR memutus lebih dulu; satu tolak di L2 = REJECTED final", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    expect((await decide(approval.id, h.hr)).status).toBe(200);
    expect((await decide(approval.id, h.l1)).status).toBe(200);
    const rejected = await decide(approval.id, h.l2, { decision: "REJECTED", note: "Bentrok" });
    expect((await data<{ status: string }>(rejected)).status).toBe("REJECTED");
    expect(await leaveStatus(leave.id)).toBe("REJECTED");
    expect((await decide(approval.id, h.sa, { decision: "APPROVED", note: "x" })).status).toBe(409);
  });

  test("override SA menutup semua tingkat yang menunggu (alasan wajib, diaudit)", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    expect((await decide(approval.id, h.hr)).status).toBe(200);
    const asSa = await view(approval.id, h.sa);
    expect(asSa).toMatchObject({ canDecide: false, canOverride: true });
    expect((await decide(approval.id, h.sa)).status).toBe(422);
    const res = await decide(approval.id, h.sa, { decision: "APPROVED", note: "Atasan cuti" });
    expect((await data<{ status: string }>(res)).status).toBe("APPROVED");
    const steps = await prisma.approvalStep.findMany({
      where: { requestId: approval.id, kind: "MANAGER" },
    });
    expect(steps.map((s) => [s.decision, s.isOverride])).toEqual([
      ["APPROVED", true],
      ["APPROVED", true],
    ]);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: approval.id, action: "approval.override" },
    });
    expect(audit.after).toMatchObject({ steps: ["MANAGER", "MANAGER"], levels: [1, 2] });
    expect(audit.reason).toBe("Atasan cuti");
    expect(await leaveStatus(leave.id)).toBe("APPROVED");
  });

  test("HR dengan langkah HR menunggu = keputusan HR biasa (TM-D59); HR lain mengambil alih rantai", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    expect((await view(approval.id, h.hr)).canDecide).toBe(true);
    expect((await decide(approval.id, h.hr)).status).toBe(200);
    const hrStep = await prisma.approvalStep.findFirstOrThrow({
      where: { requestId: approval.id, kind: "HR" },
    });
    expect(hrStep).toMatchObject({ decision: "APPROVED", isOverride: false });
    expect(
      await prisma.approvalStep.count({
        where: { requestId: approval.id, kind: "MANAGER", decision: "PENDING" },
      }),
    ).toBe(2);
    expect((await view(approval.id, h.hr2)).canOverride).toBe(true);
    const res = await decide(approval.id, h.hr2, { decision: "APPROVED", note: "Atasan dinas" });
    expect((await data<{ status: string }>(res)).status).toBe("APPROVED");
  });

  test("satu orang satu langkah: HR yang juga approver L1 tidak menutup langkah HR", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, [{ level: 1, approverEmployeeId: emp.hrEmp }]);
    expect((await decide(approval.id, h.hrEmp)).status).toBe(200);
    const steps = await prisma.approvalStep.findMany({ where: { requestId: approval.id } });
    expect(steps.find((s) => s.kind === "MANAGER")?.decision).toBe("APPROVED");
    expect(steps.find((s) => s.kind === "HR")?.decision).toBe("PENDING");
    expect((await decide(approval.id, h.hrEmp)).status).toBe(403);
  });
});

describe("visibilitas & snapshot", () => {
  test("isChainApprover / chainApproverSubjects", async () => {
    const leave = await requestPermit();
    await tiered(leave.id, twoLevels());
    const plain = await parallelPermit();
    expect(await isChainApprover("PERMIT", leave.id, emp.l2)).toBe(true);
    expect(await isChainApprover("PERMIT", leave.id, emp.other)).toBe(false);
    // PARALLEL lama bukan rantai.
    expect(await isChainApprover("PERMIT", plain.id, emp.l1)).toBe(false);
    expect([...(await chainApproverSubjects("PERMIT", [leave.id, plain.id], emp.l2))]).toEqual([
      leave.id,
    ]);
    expect((await chainApproverSubjects("PERMIT", [], emp.l2)).size).toBe(0);
  });

  test("atasan berganti/nonaktif: langkah TIERED tetap; PARALLEL tetap dipindah (EMP-D8)", async () => {
    const parallel = await parallelPermit();
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    const stepsBefore = await prisma.approvalStep.findMany({ where: { requestId: approval.id } });

    await prisma.$transaction((tx) => reassignPendingManagerSteps(tx, emp.req, emp.newBoss));
    await prisma.$transaction((tx) => releasePendingManagerSteps(tx, emp.l1));

    expect(
      await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } }),
    ).toMatchObject({ managerEmployeeId: emp.l1 });
    expect(await prisma.approvalStep.findMany({ where: { requestId: approval.id } })).toEqual(
      stepsBefore,
    );
    expect(
      await prisma.approvalRequest.findFirstOrThrow({ where: { subjectId: parallel.id } }),
    ).toMatchObject({ mode: "PARALLEL", managerEmployeeId: emp.newBoss });
    // TM-D60: L1 tetap pemutus tingkatnya (tidak dilepas).
    expect((await view(approval.id, h.l1)).canDecide).toBe(true);
    // Kembalikan snapshot PARALLEL lain milik pengaju untuk test berikutnya.
    await prisma.$transaction((tx) => reassignPendingManagerSteps(tx, emp.req, emp.l1));
  });

  test("regresi PARALLEL: level 0, approverName null, mode PARALLEL", async () => {
    const leave = await parallelPermit();
    const asL1 = await view(leave.approval?.id as string, h.l1);
    expect(asL1.mode).toBe("PARALLEL");
    expect(asL1.steps.map((s) => [s.kind, s.level, s.approverName])).toEqual([
      ["MANAGER", 0, null],
      ["HR", 0, null],
    ]);
    expect(asL1.canDecide).toBe(true);
    expect(await pendingApprovers("PERMIT", leave.id)).toMatchObject({
      supervisor: { employeeId: emp.l1, level: 0 },
      hrPending: true,
    });
    expect((await decide(leave.approval?.id as string, h.l1)).status).toBe(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: leave.approval?.id as string, action: "approval.decide" },
    });
    expect(audit.after).not.toHaveProperty("levels");
  });
});

describe("persetujuan otomatis", () => {
  test("LEAVE/PERMIT: tanpa afterCommit gagal (perilaku lama), dengan antrean berhasil", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    const now = new Date("2096-08-10T03:00:00Z");
    await expect(
      prisma.$transaction((tx) => autoApproveRequest(tx, approval.id, now, "Otomatis")),
    ).rejects.toThrow("efek setelah commit");
    expect(await leaveStatus(leave.id)).toBe("PENDING");

    const queue = afterCommitQueue();
    expect(
      await prisma.$transaction((tx) =>
        autoApproveRequest(tx, approval.id, now, "Otomatis hari ke-7", queue.afterCommit),
      ),
    ).toBe(true);
    await queue.run();
    expect(await leaveStatus(leave.id)).toBe("APPROVED");
    const steps = await prisma.approvalStep.findMany({ where: { requestId: approval.id } });
    expect(steps.every((s) => s.decision === "APPROVED" && s.decidedByAccountId === null)).toBe(
      true,
    );
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: approval.id, action: "approval.auto_approve" },
    });
    expect(audit.after).toMatchObject({ levels: [1, 2, 0] });
  });

  test("autoApprove membuka transaksinya sendiri", async () => {
    const leave = await requestPermit();
    const approval = await tiered(leave.id, twoLevels());
    expect(await autoApprove(approval.id, new Date(), "Otomatis")).toBe(true);
    expect(await leaveStatus(leave.id)).toBe("APPROVED");
    expect(await autoApprove(approval.id, new Date(), "Otomatis")).toBe(false);
  });
});
