import { describe, expect, test } from "bun:test";
import { approvalStepLabel, type Permission, type Role } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import {
  type ApprovalTarget,
  canViewApproval,
  type StepRef,
  stepRight,
} from "../approval.policy.ts";

// PLAN §5.2: atasan (snapshot) = langkah MANAGER; HR PT pengaju = langkah HR; SA/HR override; tanpa atasan → SA.
const actor = (role: Role, employeeId: string | null, companies: string[] | null = []): Actor => ({
  accountId: `acc-${role}-${employeeId ?? "x"}`,
  authUserId: "auth",
  email: "a@example.test",
  role,
  employeeId,
  isPrimarySuperAdmin: false,
  grants: new Set<Permission>(),
  companyIds: companies === null ? null : new Set(companies),
});

const target: ApprovalTarget = {
  requesterEmployeeId: "emp",
  companyId: "co-A",
  managerEmployeeId: "mgr",
};
const noManager: ApprovalTarget = { ...target, managerEmployeeId: null };

describe("stepRight", () => {
  test.each([
    ["atasan snapshot", actor("MANAGER", "mgr"), target, "MANAGER", "regular"],
    ["manager lain", actor("MANAGER", "other"), target, "MANAGER", null],
    [
      "HR PT pengaju → override atasan",
      actor("HR_ADMIN", "hr", ["co-A"]),
      target,
      "MANAGER",
      "override",
    ],
    ["HR PT lain", actor("HR_ADMIN", "hr", ["co-B"]), target, "MANAGER", null],
    ["SA → override atasan", actor("SUPER_ADMIN", null, null), target, "MANAGER", "override"],
    [
      "tanpa atasan → SA regular",
      actor("SUPER_ADMIN", null, null),
      noManager,
      "MANAGER",
      "regular",
    ],
    [
      "tanpa atasan → HR PT regular",
      actor("HR_ADMIN", "hr", ["co-A"]),
      noManager,
      "MANAGER",
      "regular",
    ],
    [
      "tanpa atasan → HR PT lain ditolak",
      actor("HR_ADMIN", "hr", ["co-B"]),
      noManager,
      "MANAGER",
      null,
    ],
    ["HR PT pengaju", actor("HR_ADMIN", "hr", ["co-A"]), target, "HR", "regular"],
    ["HR PT lain di langkah HR", actor("HR_ADMIN", "hr", ["co-B"]), target, "HR", null],
    ["SA → override HR", actor("SUPER_ADMIN", null, null), target, "HR", "override"],
    ["atasan tidak memutuskan langkah HR", actor("MANAGER", "mgr"), target, "HR", null],
    ["karyawan", actor("EMPLOYEE", "x"), target, "MANAGER", null],
  ] as const)("%s", (_label, who, t, kind, expected) => {
    expect(stepRight(who, t, kind)).toBe(expected);
  });

  test("pengajuan sendiri tidak pernah bisa diputuskan (HR/SA yang mengajukan)", () => {
    const hrRequest: ApprovalTarget = { ...target, requesterEmployeeId: "hr" };
    expect(stepRight(actor("HR_ADMIN", "hr", ["co-A"]), hrRequest, "HR")).toBeNull();
    expect(stepRight(actor("HR_ADMIN", "hr", ["co-A"]), hrRequest, "MANAGER")).toBeNull();
    // HR lain di PT yang sama tetap bisa memutuskan langkah HR.
    expect(stepRight(actor("HR_ADMIN", "hr2", ["co-A"]), hrRequest, "HR")).toBe("regular");
  });
});

describe("canViewApproval", () => {
  test("pengaju, atasan, HR PT, SA melihat; lainnya tidak", () => {
    expect(canViewApproval(actor("EMPLOYEE", "emp"), target)).toBe(true);
    expect(canViewApproval(actor("MANAGER", "mgr"), target)).toBe(true);
    expect(canViewApproval(actor("HR_ADMIN", "hr", ["co-A"]), target)).toBe(true);
    expect(canViewApproval(actor("SUPER_ADMIN", null, null), target)).toBe(true);
    expect(canViewApproval(actor("HR_ADMIN", "hr", ["co-B"]), target)).toBe(false);
    expect(canViewApproval(actor("EMPLOYEE", "x"), target)).toBe(false);
  });
});

describe("TM-D24: pengajuan atas nama karyawan oleh HR", () => {
  const hr = actor("HR_ADMIN", null, ["co-A"]);
  const submitted: ApprovalTarget = { ...target, submittedByAccountId: hr.accountId };
  test("akun pengaju tidak berhak di langkah mana pun; HR lain & atasan tetap bisa", () => {
    expect(stepRight(hr, submitted, "HR")).toBeNull();
    expect(stepRight(hr, submitted, "MANAGER")).toBeNull();
    const otherHr = { ...actor("HR_ADMIN", null, ["co-A"]), accountId: "acc-hr-2" };
    expect(stepRight(otherHr, submitted, "HR")).toBe("regular");
    expect(stepRight(actor("MANAGER", "mgr"), submitted, "MANAGER")).toBe("regular");
    expect(canViewApproval(hr, submitted)).toBe(true);
  });
});

test("IAM-D3: HR yang juga atasan/pengaju tidak mendapat akses ke HO", () => {
  for (const employeeId of ["emp", "mgr", "hr"]) {
    const a = { ...actor("HR_ADMIN", employeeId, ["co-A"]), hiddenEmployeeIds: new Set(["emp"]) };
    expect(canViewApproval(a, target)).toBe(false);
    expect(stepRight(a, target, "MANAGER")).toBeNull();
    expect(stepRight(a, target, "HR")).toBeNull();
  }
});

// TM-D46–D48, D53, D54, D59: tingkat atasan berurutan + HR paralel; approver snapshot per langkah.
describe("TIERED", () => {
  const mgrStep = (level: number, approver: string, decision = "PENDING"): StepRef => ({
    kind: "MANAGER",
    level,
    approverEmployeeId: approver,
    decision,
  });
  const hrStep = (decision = "PENDING"): StepRef => ({
    kind: "HR",
    level: 0,
    approverEmployeeId: null,
    decision,
  });
  const tiered = (steps: StepRef[]): ApprovalTarget => ({
    ...target,
    managerEmployeeId: "l1",
    mode: "TIERED",
    steps,
  });
  const fresh = tiered([mgrStep(1, "l1"), mgrStep(2, "l2"), hrStep()]);
  const afterL1 = tiered([mgrStep(1, "l1", "APPROVED"), mgrStep(2, "l2"), hrStep()]);
  const skipped = tiered([mgrStep(1, "l1"), mgrStep(3, "l3"), hrStep()]);
  const skippedAfterL1 = tiered([mgrStep(1, "l1", "APPROVED"), mgrStep(3, "l3"), hrStep()]);
  const l1 = mgrStep(1, "l1");
  const l2 = mgrStep(2, "l2");
  const l2After = (afterL1.steps as StepRef[])[1] as StepRef;
  const l3 = (skipped.steps as StepRef[])[1] as StepRef;
  const l3After = (skippedAfterL1.steps as StepRef[])[1] as StepRef;

  test.each([
    ["L1 regular pada gilirannya", actor("EMPLOYEE", "l1"), fresh, l1, "regular"],
    ["L2 belum giliran sebelum L1 setuju", actor("MANAGER", "l2"), fresh, l2, null],
    ["L2 regular setelah L1 setuju", actor("MANAGER", "l2"), afterL1, l2After, "regular"],
    ["L1 tidak memutus langkah L2", actor("EMPLOYEE", "l1"), afterL1, l2After, null],
    ["tingkat dilewati (1, 3): L3 menunggu L1", actor("MANAGER", "l3"), skipped, l3, null],
    [
      "tingkat dilewati (1, 3): L3 setelah L1",
      actor("MANAGER", "l3"),
      skippedAfterL1,
      l3After,
      "regular",
    ],
    [
      "SA override tingkat yang belum giliran",
      actor("SUPER_ADMIN", null, null),
      fresh,
      l2,
      "override",
    ],
    ["HR PT override tingkat", actor("HR_ADMIN", "hr", ["co-A"]), fresh, l1, "override"],
    ["HR PT lain tidak berhak", actor("HR_ADMIN", "hr", ["co-B"]), fresh, l1, null],
    ["orang lain tidak berhak", actor("MANAGER", "other"), fresh, l1, null],
    ["atasan lama (snapshot request) tanpa langkah", actor("MANAGER", "mgr"), fresh, l1, null],
  ] as const)("%s", (_label, who, t, step, expected) => {
    expect(stepRight(who, t, step)).toBe(expected);
  });

  test("HR memutus langkah HR kapan saja (paralel sejak awal)", () => {
    expect(stepRight(actor("HR_ADMIN", "hr", ["co-A"]), fresh, hrStep())).toBe("regular");
    expect(stepRight(actor("HR_ADMIN", "hr", ["co-A"]), fresh, "HR")).toBe("regular");
    expect(stepRight(actor("SUPER_ADMIN", null, null), fresh, "HR")).toBe("override");
  });

  test("pengaju sendiri & IAM-D3 tersembunyi → null", () => {
    const self = tiered([mgrStep(1, "emp"), hrStep()]);
    expect(
      stepRight(actor("MANAGER", "emp"), self, (self.steps as StepRef[])[0] as StepRef),
    ).toBeNull();
    const hidden = { ...actor("HR_ADMIN", "l1", ["co-A"]), hiddenEmployeeIds: new Set(["emp"]) };
    expect(stepRight(hidden, fresh, l1)).toBeNull();
    expect(canViewApproval(hidden, fresh)).toBe(false);
  });

  test("tanpa langkah / bentuk string pada TIERED → null (fail closed, tanpa aturan EMP-D9)", () => {
    const noSteps: ApprovalTarget = { ...target, managerEmployeeId: null, mode: "TIERED" };
    expect(stepRight(actor("EMPLOYEE", "l1"), noSteps, mgrStep(1, "l1"))).toBeNull();
    expect(stepRight(actor("SUPER_ADMIN", null, null), noSteps, mgrStep(1, "l1"))).toBeNull();
    expect(stepRight(actor("HR_ADMIN", "hr", ["co-A"]), noSteps, "MANAGER")).toBeNull();
  });

  test("approver rantai boleh melihat sebelum gilirannya; orang lain tidak", () => {
    expect(canViewApproval(actor("MANAGER", "l2"), fresh)).toBe(true);
    expect(canViewApproval(actor("EMPLOYEE", "l1"), fresh)).toBe(true);
    expect(canViewApproval(actor("MANAGER", "other"), fresh)).toBe(false);
    expect(canViewApproval(actor("EMPLOYEE", null), fresh)).toBe(false);
  });

  test("label langkah per tingkat", () => {
    expect(approvalStepLabel({ kind: "HR", level: 0 })).toBe("HR");
    expect(approvalStepLabel({ kind: "MANAGER", level: 0 })).toBe("Atasan");
    expect(approvalStepLabel({ kind: "MANAGER", level: 1 })).toBe("Atasan");
    expect(approvalStepLabel({ kind: "MANAGER", level: 2 })).toBe("Atasan tingkat 2");
    expect(approvalStepLabel({ kind: "MANAGER", level: 3 })).toBe("Atasan tingkat 3");
  });
});
