import { describe, expect, test } from "bun:test";
import type { Role } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import { canManageOwnLeaveDraft, canSubmitLeaveDraft } from "../leave.policy.ts";

// TM-D84: draf pengajuan cuti — pemilik + SA; HR/atasan/rekan tidak. Kirim hanya pemilik.
// IAM-D3 karyawan tersembunyi berlaku juga untuk SA.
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

const cases: [string, Actor, boolean, boolean][] = [
  // [siapa, aktor, kelola (lihat/ubah/hapus), kirim]
  ["pemilik", actorOf("EMPLOYEE", "owner"), true, true],
  ["pemilik ber-role HR", actorOf("HR_ADMIN", "owner", { companies: ["pt"] }), true, true],
  ["SA tanpa karyawan", actorOf("SUPER_ADMIN", null), true, false],
  ["SA karyawan lain", actorOf("SUPER_ADMIN", "sa-emp"), true, false],
  ["SA, pemilik tersembunyi", actorOf("SUPER_ADMIN", null, { hidden: ["owner"] }), false, false],
  ["HR PT pemilik", actorOf("HR_ADMIN", "hr", { companies: ["pt"] }), false, false],
  ["atasan langsung", actorOf("MANAGER", "boss", { companies: ["pt"] }), false, false],
  ["rekan", actorOf("EMPLOYEE", "peer"), false, false],
  ["akun tanpa karyawan", actorOf("EMPLOYEE", null), false, false],
];

describe("draf cuti (TM-D84)", () => {
  for (const [who, actor, manage, submit] of cases) {
    test(`${who}: kelola ${manage}, kirim ${submit}`, () => {
      expect(canManageOwnLeaveDraft(actor, "owner")).toBe(manage);
      expect(canSubmitLeaveDraft(actor, "owner")).toBe(submit);
    });
  }
});
