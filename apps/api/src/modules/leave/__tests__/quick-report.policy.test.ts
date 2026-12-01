import { describe, expect, test } from "bun:test";
import type { Role } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import {
  canReportAbsence,
  canSetRejectConsequence,
  canViewEmployeeLeave,
  canViewLeaveReport,
} from "../leave.policy.ts";

// TM-D38/D43/D45/D48 (Paket A): matriks akses lapor cepat & konsekuensi penolakan. Deny-by-default.
const actorOf = (
  role: Role,
  employeeId: string | null,
  options: { companies?: string[]; hidden?: string[] } = {},
): Actor => ({
  accountId: `acc-${role}-${employeeId}`,
  authUserId: "auth",
  email: "test@example.test",
  role,
  employeeId,
  isPrimarySuperAdmin: false,
  grants: new Set(),
  companyIds: role === "SUPER_ADMIN" ? null : new Set(options.companies ?? []),
  ...(options.hidden ? { hiddenEmployeeIds: new Set(options.hidden) } : {}),
});

const target = { employeeId: "owner", companyId: "pt" };

describe("lapor & lihat laporan", () => {
  test("lapor hanya untuk diri sendiri", () => {
    expect(canReportAbsence(actorOf("EMPLOYEE", "owner"), "owner")).toBe(true);
    expect(canReportAbsence(actorOf("EMPLOYEE", "other"), "owner")).toBe(false);
    expect(canReportAbsence(actorOf("SUPER_ADMIN", null), "owner")).toBe(false);
  });

  const cases: [string, Actor, boolean, boolean][] = [
    ["pemilik", actorOf("EMPLOYEE", "owner"), false, true],
    ["SA", actorOf("SUPER_ADMIN", null), false, true],
    ["HR PT", actorOf("HR_ADMIN", null, { companies: ["pt"] }), false, true],
    ["HR PT lain", actorOf("HR_ADMIN", null, { companies: ["x"] }), false, false],
    ["atasan rantai", actorOf("EMPLOYEE", "boss"), true, true],
    ["bukan rantai", actorOf("EMPLOYEE", "peer"), false, false],
    [
      "HR dibatasi (HO)",
      actorOf("HR_ADMIN", null, { companies: ["pt"], hidden: ["owner"] }),
      false,
      false,
    ],
    ["atasan rantai, tersembunyi", actorOf("EMPLOYEE", "boss", { hidden: ["owner"] }), true, false],
  ];
  for (const [name, actor, inChain, allowed] of cases) {
    test(`lihat laporan: ${name}`, () => {
      expect(canViewLeaveReport(actor, target, inChain)).toBe(allowed);
    });
  }

  test("detail pengajuan: approver rantai (L2) melihat; tanpa flag tidak", () => {
    const l2 = actorOf("EMPLOYEE", "boss2");
    const leaveTarget = { ...target, managerId: "boss1" };
    expect(canViewEmployeeLeave(l2, leaveTarget)).toBe(false);
    expect(canViewEmployeeLeave(l2, leaveTarget, true)).toBe(true);
    expect(canViewEmployeeLeave(actorOf("HR_ADMIN", null), leaveTarget, true)).toBe(false);
  });
});

describe("konsekuensi penolakan (Q4)", () => {
  const cases: [string, Actor, boolean, boolean][] = [
    ["SA", actorOf("SUPER_ADMIN", null), false, true],
    ["HR PT", actorOf("HR_ADMIN", null, { companies: ["pt"] }), false, true],
    ["HR PT lain", actorOf("HR_ADMIN", null, { companies: ["x"] }), false, false],
    ["penolak ≤ 24 jam", actorOf("EMPLOYEE", "boss"), true, true],
    ["penolak > 24 jam / approver lain", actorOf("EMPLOYEE", "boss"), false, false],
    ["pemilik (walau penolak)", actorOf("EMPLOYEE", "owner"), true, false],
    ["HR pemilik", actorOf("HR_ADMIN", "owner", { companies: ["pt"] }), false, false],
    [
      "HR dibatasi (HO)",
      actorOf("HR_ADMIN", null, { companies: ["pt"], hidden: ["owner"] }),
      false,
      false,
    ],
  ];
  for (const [name, actor, recent, allowed] of cases) {
    test(name, () => {
      expect(canSetRejectConsequence(actor, target, recent)).toBe(allowed);
    });
  }
});
