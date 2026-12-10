import { describe, expect, test } from "bun:test";
import type { Role } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import {
  canSubmitLeaveLocationPhoto,
  canViewLeaveLocationPhoto,
  canViewLeaveReportLocationPhoto,
} from "../leave.policy.ts";

// TM-D68/D71: matriks akses foto lokasi cuti (ambil = pemilik; lihat = sama dengan lampiran cuti).
// Deny-by-default; IAM-D3 karyawan tersembunyi berlaku juga untuk SA/atasan.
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

const target = { employeeId: "owner", companyId: "pt", managerId: "boss" };

describe("ambil foto lokasi", () => {
  test("hanya pemilik (akun terhubung karyawan)", () => {
    expect(canSubmitLeaveLocationPhoto(actorOf("EMPLOYEE", "owner"), "owner")).toBe(true);
    expect(canSubmitLeaveLocationPhoto(actorOf("EMPLOYEE", "boss"), "owner")).toBe(false);
    expect(
      canSubmitLeaveLocationPhoto(actorOf("HR_ADMIN", null, { companies: ["pt"] }), "owner"),
    ).toBe(false);
    expect(canSubmitLeaveLocationPhoto(actorOf("SUPER_ADMIN", null), "owner")).toBe(false);
  });
});

describe("lihat foto lokasi pengajuan (TM-D71)", () => {
  const cases: [string, Actor, boolean, boolean][] = [
    ["pemilik", actorOf("EMPLOYEE", "owner"), false, true],
    ["atasan langsung", actorOf("EMPLOYEE", "boss"), false, true],
    ["approver rantai", actorOf("EMPLOYEE", "l2"), true, true],
    ["bukan rantai", actorOf("EMPLOYEE", "peer"), false, false],
    ["HR PT", actorOf("HR_ADMIN", null, { companies: ["pt"] }), false, true],
    ["HR PT lain", actorOf("HR_ADMIN", null, { companies: ["x"] }), false, false],
    ["SA", actorOf("SUPER_ADMIN", null), false, true],
    [
      "HR dibatasi (HO)",
      actorOf("HR_ADMIN", null, { companies: ["pt"], hidden: ["owner"] }),
      false,
      false,
    ],
    ["SA dibatasi (HO)", actorOf("SUPER_ADMIN", null, { hidden: ["owner"] }), false, false],
    ["rantai tetapi tersembunyi", actorOf("EMPLOYEE", "l2", { hidden: ["owner"] }), true, false],
    ["akun tanpa karyawan bukan HR/SA", actorOf("MANAGER", null), true, false],
  ];
  test.each(cases)("%s", (_label, actor, chain, expected) => {
    expect(canViewLeaveLocationPhoto(actor, target, chain)).toBe(expected);
  });
});

describe("lihat foto lokasi lapor cepat", () => {
  const cases: [string, Actor, boolean, boolean][] = [
    ["pemilik", actorOf("EMPLOYEE", "owner"), false, true],
    ["atasan rantai", actorOf("EMPLOYEE", "boss"), true, true],
    ["bukan rantai", actorOf("EMPLOYEE", "peer"), false, false],
    ["HR PT", actorOf("HR_ADMIN", null, { companies: ["pt"] }), false, true],
    ["HR PT lain", actorOf("HR_ADMIN", null, { companies: ["x"] }), false, false],
    ["SA", actorOf("SUPER_ADMIN", null), false, true],
    ["SA dibatasi (HO)", actorOf("SUPER_ADMIN", null, { hidden: ["owner"] }), false, false],
  ];
  test.each(cases)("%s", (_label, actor, chain, expected) => {
    expect(
      canViewLeaveReportLocationPhoto(actor, { employeeId: "owner", companyId: "pt" }, chain),
    ).toBe(expected);
  });
});
