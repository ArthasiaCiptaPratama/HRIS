import { describe, expect, test } from "bun:test";
import { isPermissionGrantableTo, PERMISSIONS, permissionSchema } from "../src/index.ts";

describe("permissions (PLAN §4.2)", () => {
  test("daftar izin persis 14 kode dari PLAN §4.2 (+ D-047 review onboarding, D-054 review pengajuan, ARS-D3 aset, ARS-D10 SP, TM-D6 biaya, ORG-D2 bagan, PAY-D2 slip gaji)", () => {
    expect(PERMISSIONS).toHaveLength(16);
  });

  // Pengecualian yang diputus pengguna: slip gaji impor PAY-D2 (`payroll.payslip.manage`). Struktur gaji tetap SA.
  test("tidak ada izin gaji yang bisa di-grant selain slip gaji impor (PAY-D2)", () => {
    for (const permission of PERMISSIONS.filter((p) => p !== "payroll.payslip.manage")) {
      expect(permission).not.toMatch(/salary|payslip/);
    }
    expect(permissionSchema.safeParse("payroll.salary.read").success).toBe(false);
  });

  test.each([
    ["employee.personal.read", "HR_ADMIN", true],
    ["employee.personal.read", "MANAGER", true],
    ["employee.bank.write", "MANAGER", true],
    ["contract.manage", "HR_ADMIN", true],
    ["contract.manage", "MANAGER", false],
    ["payroll.period.prepare", "MANAGER", false],
    ["employee.onboarding.review", "HR_ADMIN", true],
    ["employee.onboarding.review", "MANAGER", false],
    ["employee.changes.review", "HR_ADMIN", true],
    ["employee.changes.review", "MANAGER", false],
    ["asset.manage", "HR_ADMIN", true],
    ["asset.manage", "MANAGER", false],
    ["asset.manage", "EMPLOYEE", false],
    ["org.structure.manage", "HR_ADMIN", true],
    ["org.structure.manage", "MANAGER", false],
    ["employee.discipline.read", "HR_ADMIN", true],
    ["employee.discipline.write", "HR_ADMIN", true],
    ["employee.discipline.write", "MANAGER", false],
    ["employee.personal.read", "EMPLOYEE", false],
    ["employee.personal.read", "SUPER_ADMIN", false],
  ] as const)("%s → %s = %p", (permission, role, expected) => {
    expect(isPermissionGrantableTo(permission, role)).toBe(expected);
  });
});
