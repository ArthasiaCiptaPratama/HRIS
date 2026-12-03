import { describe, expect, test } from "bun:test";
import type { Permission } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import type { ApprovalRow } from "../approval.repository.ts";
import { toView } from "../approval.service.ts";

// TM-D48 + IAM-D3: nama approver rantai tampil, kecuali karyawan HO yang tersembunyi bagi akun dibatasi.
const now = new Date("2096-08-01T00:00:00Z");
const step = (kind: "MANAGER" | "HR", level: number, approverEmployeeId: string | null) => ({
  id: `step-${kind}-${level}`,
  requestId: "req",
  kind,
  level,
  approverEmployeeId,
  decision: "PENDING" as const,
  decidedByAccountId: null,
  decidedAt: null,
  note: null,
  isOverride: false,
  createdAt: now,
  updatedAt: now,
});
const row = {
  id: "req",
  subjectType: "LEAVE",
  subjectId: "leave",
  requesterEmployeeId: "emp",
  submittedByAccountId: null,
  companyId: "co-A",
  managerEmployeeId: "l1",
  mode: "TIERED",
  status: "PENDING",
  decidedAt: null,
  createdAt: now,
  updatedAt: now,
  steps: [step("MANAGER", 1, "l1"), step("MANAGER", 2, "ho"), step("HR", 0, null)],
} as unknown as ApprovalRow;
const hr = (hidden?: string[]): Actor => ({
  accountId: "acc-hr",
  authUserId: "auth",
  email: "a@example.test",
  role: "HR_ADMIN",
  employeeId: null,
  isPrimarySuperAdmin: false,
  grants: new Set<Permission>(),
  companyIds: new Set(["co-A"]),
  ...(hidden ? { hiddenEmployeeIds: new Set(hidden) } : {}),
});
const names = new Map([
  ["l1", "Atasan Satu"],
  ["ho", "Atasan HO"],
]);

describe("toView TIERED", () => {
  test("level, nama approver, dan mode tampil; HR tanpa nama", () => {
    const view = toView(hr(), row, names);
    expect(view.mode).toBe("TIERED");
    expect(view.steps.map((s) => [s.kind, s.level, s.approverName])).toEqual([
      ["MANAGER", 1, "Atasan Satu"],
      ["MANAGER", 2, "Atasan HO"],
      ["HR", 0, null],
    ]);
  });

  test("IAM-D3: nama approver HO disembunyikan; langkahnya tetap terlihat", () => {
    const view = toView(hr(["ho"]), row, names);
    expect(view.steps.map((s) => [s.kind, s.level, s.approverName])).toEqual([
      ["MANAGER", 1, "Atasan Satu"],
      ["MANAGER", 2, null],
      ["HR", 0, null],
    ]);
  });

  test("tanpa wiring nama → null (fail-soft)", () => {
    expect(toView(hr(), row).steps.every((s) => s.approverName === null)).toBe(true);
  });
});
