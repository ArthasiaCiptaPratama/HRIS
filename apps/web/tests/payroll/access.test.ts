import { describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { NAV_GROUPS, visibleGroups } from "@/app/navigation";
import type { Me } from "@/features/auth/schemas";
import { access } from "@/lib/access";

const flag = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/app/feature-flags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/feature-flags")>();
  return {
    ...actual,
    FEATURES: {
      ...actual.FEATURES,
      get payslip() {
        return flag.enabled;
      },
    },
  };
});
const actor = (role: Me["role"], grant = false): Me => ({
  id: "a",
  email: "a@example.test",
  role,
  isPrimarySuperAdmin: false,
  employeeId: null,
  lastLoginAt: null,
  grants: grant ? [{ permission: "payroll.payslip.manage", expiresAt: null }] : [],
});
describe("akses Payroll", () => {
  it("saklar mati menyembunyikan grup untuk SA dan HR ber-grant", () => {
    flag.enabled = false;
    expect(visibleGroups(actor("SUPER_ADMIN")).some((g) => g.id === "payroll")).toBe(false);
    expect(visibleGroups(actor("HR_ADMIN", true)).some((g) => g.id === "payroll")).toBe(false);
    flag.enabled = true;
  });
  it.each([
    ["SUPER_ADMIN", false, true],
    ["HR_ADMIN", true, true],
    ["HR_ADMIN", false, false],
    ["HR_PERSONNEL", true, false],
    ["MANAGER", true, false],
    ["EMPLOYEE", true, false],
  ] as const)("%s grant=%s akses=%s", (role, grant, allowed) => {
    const me = actor(role, grant);
    expect(access.managePayslips(me)).toBe(allowed);
    expect(NAV_GROUPS.find((g) => g.id === "payroll")?.visible(me)).toBe(
      FEATURES.payslip && allowed,
    );
    expect(visibleGroups(me).some((g) => g.id === "payroll")).toBe(FEATURES.payslip && allowed);
  });
});
