import { describe, expect, test } from "bun:test";
import type { Permission, Role } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import {
  canEditPayslipRow,
  canManagePayslips,
  canManagePayslipsInCompany,
  canViewOwnPayslip,
} from "../payroll.policy.ts";

// PAY-D2 / PAY-D10 / PAY-D12: matriks akses slip gaji impor (E1). PLAN §4.3 baris Payroll.

function actor(role: Role, grants: Permission[] = [], extra: Partial<Actor> = {}): Actor {
  return {
    accountId: "acc",
    authUserId: "auth",
    email: "dummy@example.test",
    employeeId: "self-emp",
    role,
    grants: new Set(grants),
    companyIds: role === "SUPER_ADMIN" ? null : new Set(["own"]),
    isPrimarySuperAdmin: false,
    ...extra,
  };
}

const GRANT: Permission[] = ["payroll.payslip.manage"];

describe("kelola slip (periode, impor, pratinjau nominal, terbit, revisi)", () => {
  test.each([
    ["SUPER_ADMIN", [], true],
    ["HR_ADMIN", GRANT, true],
    ["HR_ADMIN", ["payroll.period.prepare", "labor.cost.read"], false],
    ["HR_ADMIN", [], false],
    ["HR_PERSONNEL", GRANT, false],
    ["MANAGER", GRANT, false],
    ["EMPLOYEE", GRANT, false],
  ] satisfies [Role, Permission[], boolean][])("%s %j → %s", (role, grants, expected) => {
    const a = actor(role, grants);
    expect(canManagePayslips(a)).toBe(expected);
    expect(canManagePayslipsInCompany(a, "own")).toBe(expected);
    // D-040: HR hanya PT yang ditugaskan; SA semua PT.
    expect(canManagePayslipsInCompany(a, "other")).toBe(role === "SUPER_ADMIN");
  });
});

describe("baris slip per karyawan (PAY-D10, IAM-D3)", () => {
  const target = (employeeId: string, companyId = "own") => ({ employeeId, companyId });

  test("SA boleh mengisi baris siapa pun, termasuk dirinya", () => {
    const sa = actor("SUPER_ADMIN");
    expect(canEditPayslipRow(sa, target("someone"))).toBe(true);
    expect(canEditPayslipRow(sa, target("self-emp"))).toBe(true);
  });

  test("HR ber-grant: karyawan PT sendiri boleh; baris dirinya sendiri ditolak (SA yang mengisi)", () => {
    const hr = actor("HR_ADMIN", GRANT);
    expect(canEditPayslipRow(hr, target("someone"))).toBe(true);
    expect(canEditPayslipRow(hr, target("self-emp"))).toBe(false);
    expect(canEditPayslipRow(hr, target("someone", "other"))).toBe(false);
  });

  test("HR ber-grant 'Tanpa akses karyawan HO': karyawan HO tersembunyi ditolak", () => {
    const hr = actor("HR_ADMIN", GRANT, { hiddenEmployeeIds: new Set(["ho-emp"]) });
    expect(canEditPayslipRow(hr, target("ho-emp"))).toBe(false);
    expect(canEditPayslipRow(hr, target("site-emp"))).toBe(true);
  });

  test("HR tanpa grant / role lain ditolak", () => {
    expect(canEditPayslipRow(actor("HR_ADMIN"), target("someone"))).toBe(false);
    expect(canEditPayslipRow(actor("MANAGER", GRANT), target("someone"))).toBe(false);
  });
});

describe("slip milik sendiri (portal)", () => {
  test("akun tertaut karyawan, role apa pun, hanya slip miliknya yang sudah terbit", () => {
    for (const role of [
      "SUPER_ADMIN",
      "HR_ADMIN",
      "HR_PERSONNEL",
      "MANAGER",
      "EMPLOYEE",
    ] as const) {
      const a = actor(role);
      expect(canViewOwnPayslip(a, { employeeId: "self-emp", published: true })).toBe(true);
      expect(canViewOwnPayslip(a, { employeeId: "self-emp", published: false })).toBe(false);
      expect(canViewOwnPayslip(a, { employeeId: "other-emp", published: true })).toBe(false);
    }
  });

  test("akun tanpa data karyawan tidak punya slip", () => {
    const a = actor("SUPER_ADMIN", [], { employeeId: null });
    expect(canViewOwnPayslip(a, { employeeId: "self-emp", published: true })).toBe(false);
  });
});
