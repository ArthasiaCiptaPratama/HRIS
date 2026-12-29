import { describe, expect, test } from "bun:test";
import type { AppraisalStatus, Role } from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import {
  type AppraisalAction,
  type AppraisalTarget,
  appraisalActions,
  appraisalListScope,
  appraisalPeopleViolation,
  appraisalReassignViolation,
  appraisalSelfAssignViolation,
  canViewAppraisal,
  canViewAppraisalEvents,
  canViewAppraisalPdf,
  canViewAppraisalRecap,
  canViewAppraisalTemplates,
  checkAppraisalAction,
  checkAppraisalPatch,
  isAppraisalHr,
  isAppraiser,
  isSuperior,
  patchableFields,
} from "../appraisal.policy.ts";

// Rancangan PK §6, §6.1 & §6.2 (satu kasus per baris matriks; nomor # di nama test). Peran Penilai/Superior =
// snapshot `appraiserId`/`superiorId` di rekaman, bukan role akun atau atasan sekarang.

const STATUSES: AppraisalStatus[] = [
  "DRAFT",
  "AWAITING_APPRAISER",
  "AWAITING_SUPERIOR",
  "APPROVED",
];

function actor(
  role: Role,
  employeeId: string | null,
  companyIds: string[] | null = role === "SUPER_ADMIN" ? null : ["co-A"],
  extra: Partial<Actor> = {},
): Actor {
  return {
    accountId: `acc-${employeeId ?? role}`,
    authUserId: `auth-${employeeId ?? role}`,
    email: "user@example.test",
    role,
    employeeId,
    isPrimarySuperAdmin: false,
    grants: new Set(),
    companyIds: companyIds === null ? null : new Set(companyIds),
    ...extra,
  };
}

const target = (
  status: AppraisalStatus,
  overrides: Partial<AppraisalTarget> = {},
): AppraisalTarget => ({
  companyId: "co-A",
  employeeId: "emp-target",
  appraiserId: "emp-appraiser",
  superiorId: "emp-superior",
  status,
  ...overrides,
});

const SA = actor("SUPER_ADMIN", "emp-sa");
const HR_A = actor("HR_ADMIN", "emp-hr");
const APPRAISER = actor("EMPLOYEE", "emp-appraiser");
const SUPERIOR = actor("MANAGER", "emp-superior");
const OWNER = actor("EMPLOYEE", "emp-target");

describe("peran dasar", () => {
  test("isAppraisalHr: SA semua PT; HR_ADMIN hanya PT dalam cakupan, tanpa grant (PK-OD12 a)", () => {
    const t = { companyId: "co-B", employeeId: "emp-target" };
    expect(isAppraisalHr(SA, t)).toBe(true);
    expect(isAppraisalHr(HR_A, t)).toBe(false);
    expect(isAppraisalHr(HR_A, { ...t, companyId: "co-A" })).toBe(true);
    expect(isAppraisalHr(actor("HR_PERSONNEL", "emp-hp"), { ...t, companyId: "co-A" })).toBe(false);
    expect(isAppraisalHr(actor("MANAGER", "emp-m"), { ...t, companyId: "co-A" })).toBe(false);
  });

  test("isAppraiser/isSuperior = snapshot id, bukan role; akun tanpa employeeId bukan siapa-siapa", () => {
    const t = target("AWAITING_APPRAISER");
    expect(isAppraiser(APPRAISER, t)).toBe(true);
    expect(isAppraiser(SUPERIOR, t)).toBe(false);
    expect(isSuperior(SUPERIOR, t)).toBe(true);
    const noEmployee = actor("SUPER_ADMIN", null);
    expect(isAppraiser(noEmployee, target("AWAITING_APPRAISER", { appraiserId: null }))).toBe(
      false,
    );
    expect(isSuperior(noEmployee, target("AWAITING_APPRAISER", { superiorId: null }))).toBe(false);
  });
});

describe("matriks §6.2", () => {
  test.each(STATUSES)("#1 SA melihat %s", (status) => {
    expect(canViewAppraisal(SA, target(status))).toBe(true);
    expect(canViewAppraisalEvents(SA, target(status))).toBe(true);
  });

  test.each(["update", "send", "delete"] as const)("#2 SA DRAFT: %s boleh", (action) => {
    expect(checkAppraisalAction(SA, target("DRAFT"), action)).toBe("ok");
  });

  test("#3 SA APPROVED: buka ulang boleh", () => {
    expect(checkAppraisalAction(SA, target("APPROVED"), "reopen")).toBe("ok");
  });

  test("#4 SA AWAITING_SUPERIOR: setujui (bukan Superior) → 403", () => {
    expect(checkAppraisalAction(SA, target("AWAITING_SUPERIOR"), "approve")).toBe("forbidden");
  });

  test.each(["update", "send"] as const)("#5 HR_ADMIN PT A, DRAFT PT A: %s boleh", (action) => {
    expect(checkAppraisalAction(HR_A, target("DRAFT"), action)).toBe("ok");
  });

  test.each(STATUSES)("#6 HR_ADMIN PT A, %s PT B → 404 untuk lihat & aksi", (status) => {
    const t = target(status, { companyId: "co-B" });
    expect(canViewAppraisal(HR_A, t)).toBe(false);
    for (const action of ["update", "send", "reopen", "delete", "reassignSuperior"] as const) {
      expect(checkAppraisalAction(HR_A, t, action)).toBe("not_found");
    }
  });

  test("#7 HR_ADMIN dibatasi HO: penilaian karyawan HO PT A → 404", () => {
    const hr = actor("HR_ADMIN", "emp-hr", ["co-A"], {
      hiddenEmployeeIds: new Set(["emp-target"]),
    });
    expect(canViewAppraisal(hr, target("DRAFT"))).toBe(false);
    expect(checkAppraisalAction(hr, target("DRAFT"), "send")).toBe("not_found");
  });

  test("#8 HR_ADMIN dibatasi HO: daftar scope=hr mengecualikan karyawan HO", () => {
    const hr = actor("HR_ADMIN", "emp-hr", ["co-A"], { hiddenEmployeeIds: new Set(["emp-ho"]) });
    expect(appraisalListScope(hr, "hr")).toEqual({
      kind: "companies",
      companyIds: ["co-A"],
      excludedEmployeeIds: ["emp-ho", "emp-hr"],
    });
  });

  test("#9 HR_ADMIN companyIds kosong: scope=hr → 403 (null, seperti letterListScope)", () => {
    expect(appraisalListScope(actor("HR_ADMIN", "emp-hr", []), "hr")).toBeNull();
  });

  test("#10 HR_ADMIN AWAITING_APPRAISER: PATCH skor → 403", () => {
    expect(checkAppraisalPatch(HR_A, target("AWAITING_APPRAISER"), ["scores"])).toBe("forbidden");
    expect(checkAppraisalAction(HR_A, target("AWAITING_APPRAISER"), "editScores")).toBe(
      "forbidden",
    );
  });

  test("#11 HR_ADMIN AWAITING_APPRAISER: submit → 403", () => {
    expect(checkAppraisalAction(HR_A, target("AWAITING_APPRAISER"), "submit")).toBe("forbidden");
  });

  test("#12 HR_ADMIN membuat untuk dirinya sendiri → pesan 422", () => {
    const people = { employeeId: "emp-hr", appraiserId: null, superiorId: null };
    expect(isAppraisalHr(HR_A, { companyId: "co-A", employeeId: "emp-hr" })).toBe(true);
    expect(appraisalPeopleViolation(people, { actorEmployeeId: "emp-hr" })).toBeString();
  });

  test("#13 Penilai (EMPLOYEE) DRAFT: lihat → 404", () => {
    expect(canViewAppraisal(APPRAISER, target("DRAFT"))).toBe(false);
    expect(checkAppraisalAction(APPRAISER, target("DRAFT"), "editScores")).toBe("not_found");
  });

  test("#14 Penilai AWAITING_APPRAISER: lihat, PATCH skor/catatan, submit boleh", () => {
    const t = target("AWAITING_APPRAISER");
    expect(canViewAppraisal(APPRAISER, t)).toBe(true);
    expect(checkAppraisalPatch(APPRAISER, t, ["scores", "notes", "developmentAreas"])).toBe("ok");
    expect(checkAppraisalAction(APPRAISER, t, "editScores")).toBe("ok");
    expect(checkAppraisalAction(APPRAISER, t, "submit")).toBe("ok");
  });

  test("#15 Penilai AWAITING_APPRAISER: PATCH templateCode → 422", () => {
    expect(checkAppraisalPatch(APPRAISER, target("AWAITING_APPRAISER"), ["templateCode"])).toBe(
      "invalid_state",
    );
  });

  test("#16 Penilai AWAITING_SUPERIOR: lihat boleh; PATCH 422; setujui 403", () => {
    const t = target("AWAITING_SUPERIOR");
    expect(canViewAppraisal(APPRAISER, t)).toBe(true);
    expect(checkAppraisalPatch(APPRAISER, t, ["scores"])).toBe("invalid_state");
    expect(checkAppraisalAction(APPRAISER, t, "editScores")).toBe("invalid_state");
    expect(checkAppraisalAction(APPRAISER, t, "approve")).toBe("forbidden");
  });

  test("#17 Penilai APPROVED: lihat & PDF boleh", () => {
    expect(canViewAppraisal(APPRAISER, target("APPROVED"))).toBe(true);
    expect(canViewAppraisalPdf(APPRAISER, target("APPROVED"))).toBe(true);
  });

  test("#18 Penilai lama setelah reassign: AWAITING_APPRAISER → 404", () => {
    const t = target("AWAITING_APPRAISER", { appraiserId: "emp-new" });
    expect(canViewAppraisal(APPRAISER, t)).toBe(false);
    expect(checkAppraisalAction(APPRAISER, t, "submit")).toBe("not_found");
  });

  test("#19 Penilai di PT lain dari karyawan: lihat & submit boleh (snapshot, bukan cakupan PT)", () => {
    const appraiser = actor("EMPLOYEE", "emp-appraiser", ["co-B"]);
    const t = target("AWAITING_APPRAISER");
    expect(canViewAppraisal(appraiser, t)).toBe(true);
    expect(checkAppraisalAction(appraiser, t, "submit")).toBe("ok");
  });

  test("#20 Superior AWAITING_APPRAISER: lihat → 404 (PK-OD18 a)", () => {
    expect(canViewAppraisal(SUPERIOR, target("AWAITING_APPRAISER"))).toBe(false);
    expect(checkAppraisalAction(SUPERIOR, target("AWAITING_APPRAISER"), "approve")).toBe(
      "not_found",
    );
  });

  test.each(["approve", "reject"] as const)(
    "#21 Superior AWAITING_SUPERIOR: %s boleh",
    (action) => {
      expect(checkAppraisalAction(SUPERIOR, target("AWAITING_SUPERIOR"), action)).toBe("ok");
    },
  );

  test("#22 Superior AWAITING_SUPERIOR: PATCH skor → 422", () => {
    expect(checkAppraisalPatch(SUPERIOR, target("AWAITING_SUPERIOR"), ["scores"])).toBe(
      "invalid_state",
    );
  });

  test("#23 Superior APPROVED: buka ulang → 403", () => {
    expect(checkAppraisalAction(SUPERIOR, target("APPROVED"), "reopen")).toBe("forbidden");
  });

  test.each(["DRAFT", "AWAITING_APPRAISER", "AWAITING_SUPERIOR"] as const)(
    "#24 Karyawan pemilik %s: lihat → 404",
    (status) => {
      expect(canViewAppraisal(OWNER, target(status))).toBe(false);
    },
  );

  test("#25 Karyawan pemilik APPROVED: lihat & PDF boleh; events 404; PATCH 404", () => {
    const t = target("APPROVED");
    expect(canViewAppraisal(OWNER, t)).toBe(true);
    expect(canViewAppraisalPdf(OWNER, t)).toBe(true);
    expect(canViewAppraisalEvents(OWNER, t)).toBe(false);
    expect(checkAppraisalPatch(OWNER, t, ["notes"])).toBe("not_found");
    expect(patchableFields(OWNER, t)).toBeNull();
  });

  test("#26 Karyawan pemilik setelah dibuka ulang (AWAITING_APPRAISER) → 404 sampai disetujui lagi", () => {
    expect(canViewAppraisal(OWNER, target("AWAITING_APPRAISER"))).toBe(false);
    expect(canViewAppraisalPdf(OWNER, target("AWAITING_APPRAISER"))).toBe(false);
  });

  test.each(STATUSES)(
    "#27 MANAGER atasan langsung, bukan Penilai/Superior, %s → 404 & tidak di daftar",
    (status) => {
      const manager = actor("MANAGER", "emp-boss");
      expect(canViewAppraisal(manager, target(status))).toBe(false);
      expect(appraisalListScope(manager, "hr")).toBeNull();
      expect(appraisalListScope(manager, undefined)).toMatchObject({
        kind: "self",
        employeeId: "emp-boss",
      });
    },
  );

  test("#28 MANAGER yang adalah Penilai: submit boleh", () => {
    const manager = actor("MANAGER", "emp-appraiser");
    expect(checkAppraisalAction(manager, target("AWAITING_APPRAISER"), "submit")).toBe("ok");
  });

  test.each(STATUSES)("#29 akun isSupervisor tanpa peran snapshot, %s → 404", (status) => {
    const supervisor = actor("EMPLOYEE", "emp-boss", ["co-A"], { isSupervisor: true });
    expect(canViewAppraisal(supervisor, target(status))).toBe(false);
  });

  test.each(STATUSES)("#30 HR_PERSONNEL PT A, %s → 404; scope=hr 403 (PK-OD19 a)", (status) => {
    const hp = actor("HR_PERSONNEL", "emp-hp");
    expect(canViewAppraisal(hp, target(status))).toBe(false);
    expect(checkAppraisalAction(hp, target(status), "send")).toBe("not_found");
    expect(appraisalListScope(hp, "hr")).toBeNull();
  });

  test("#30 HR_PERSONNEL tanpa hak HR: aksi HR, field PATCH HR & rekap ditolak (PK-OD19 a)", () => {
    const hp = actor("HR_PERSONNEL", "emp-hp");
    expect(checkAppraisalPatch(hp, target("DRAFT"), ["templateCode"])).toBe("not_found");
    expect(patchableFields(hp, target("DRAFT"))).toBeNull();
    expect(appraisalActions(hp, target("APPROVED")).reopen).toBe(false);
    expect(canViewAppraisalRecap(hp, "co-A")).toEqual({ decision: "forbidden" });
    expect(appraisalListScope(hp, undefined)).toMatchObject({ kind: "self", employeeId: "emp-hp" });
  });

  test("#30 HR_PERSONNEL sebagai Penilai: hak Penilai biasa per status, tanpa hak HR", () => {
    const hp = actor("HR_PERSONNEL", "emp-appraiser");
    expect(canViewAppraisal(hp, target("DRAFT"))).toBe(false);
    expect(checkAppraisalAction(hp, target("AWAITING_APPRAISER"), "submit")).toBe("ok");
    expect(checkAppraisalPatch(hp, target("AWAITING_APPRAISER"), ["scores"])).toBe("ok");
    expect(checkAppraisalAction(hp, target("AWAITING_APPRAISER"), "reassignAppraiser")).toBe(
      "forbidden",
    );
    expect(appraisalListScope(hp, "appraiser")).toMatchObject({
      kind: "appraiser",
      employeeId: "emp-appraiser",
    });
  });

  test("#30 HR_PERSONNEL sebagai Superior: 404 saat Menunggu Penilai, setujui saat Menunggu Superior", () => {
    const hp = actor("HR_PERSONNEL", "emp-superior");
    expect(canViewAppraisal(hp, target("AWAITING_APPRAISER"))).toBe(false);
    expect(checkAppraisalAction(hp, target("AWAITING_SUPERIOR"), "approve")).toBe("ok");
    expect(appraisalListScope(hp, "superior")).toMatchObject({ kind: "superior" });
  });

  test("#30 HR_PERSONNEL sebagai pemilik: lihat & PDF hanya APPROVED; events 404", () => {
    const hp = actor("HR_PERSONNEL", "emp-target");
    expect(canViewAppraisal(hp, target("AWAITING_SUPERIOR"))).toBe(false);
    expect(canViewAppraisal(hp, target("APPROVED"))).toBe(true);
    expect(canViewAppraisalPdf(hp, target("APPROVED"))).toBe(true);
    expect(canViewAppraisalEvents(hp, target("APPROVED"))).toBe(false);
    expect(appraisalActions(hp, target("APPROVED")).reopen).toBe(false);
  });

  test("#31 SA Utama tanpa employeeId: scope=appraiser → daftar kosong", () => {
    const primary = actor("SUPER_ADMIN", null, null, { isPrimarySuperAdmin: true });
    expect(appraisalListScope(primary, "appraiser")).toEqual({ kind: "empty" });
  });

  test.each(["SUPER_ADMIN", "HR_ADMIN", "HR_PERSONNEL", "MANAGER", "EMPLOYEE"] as const)(
    "#32 %s boleh membaca templat",
    (role) => {
      expect(canViewAppraisalTemplates(actor(role, "emp-x"))).toBe(true);
    },
  );

  test("#33 rekap/ekspor: SA & HR PT A boleh; PT B 404; role lain 403", () => {
    // Penilaian milik aktor sendiri juga dikecualikan, sama dengan daftar scope=hr.
    expect(canViewAppraisalRecap(SA, "co-B")).toEqual({
      decision: "ok",
      excludedEmployeeIds: ["emp-sa"],
    });
    expect(canViewAppraisalRecap(HR_A, "co-A")).toEqual({
      decision: "ok",
      excludedEmployeeIds: ["emp-hr"],
    });
    expect(canViewAppraisalRecap(HR_A, "co-B")).toEqual({ decision: "not_found" });
    expect(canViewAppraisalRecap(actor("HR_PERSONNEL", "emp-hp"), "co-A")).toEqual({
      decision: "forbidden",
    });
    expect(canViewAppraisalRecap(SUPERIOR, "co-A")).toEqual({ decision: "forbidden" });
    expect(canViewAppraisalRecap(OWNER, "co-A")).toEqual({ decision: "forbidden" });
  });

  test("#33 rekap mengecualikan orang yang sama dengan daftar scope=hr (termasuk aktor sendiri)", () => {
    for (const hr of [HR_A, SA, actor("SUPER_ADMIN", "emp-sa"), actor("HR_ADMIN", null)]) {
      const list = appraisalListScope(hr, "hr");
      const recap = canViewAppraisalRecap(hr, "co-A");
      if (!list || list.kind === "empty" || recap.decision !== "ok") throw new Error("uji");
      expect(recap.excludedEmployeeIds).toEqual(list.excludedEmployeeIds);
    }
  });

  test("#33 rekap HR dibatasi HO: karyawan HO dibuang dari baris & agregat (IAM-D3, §11)", () => {
    const hr = actor("HR_ADMIN", "emp-hr", ["co-A"], { hiddenEmployeeIds: new Set(["emp-ho"]) });
    expect(canViewAppraisalRecap(hr, "co-A")).toEqual({
      decision: "ok",
      excludedEmployeeIds: ["emp-ho", "emp-hr"],
    });
  });

  test("#34 Penilai/Superior = karyawan yang dinilai → pesan 422", () => {
    expect(
      appraisalPeopleViolation({
        employeeId: "emp-1",
        appraiserId: "emp-1",
        superiorId: "emp-2",
      }),
    ).toBeString();
    expect(
      appraisalPeopleViolation({
        employeeId: "emp-1",
        appraiserId: "emp-2",
        superiorId: "emp-1",
      }),
    ).toBeString();
  });
});

describe("aturan orang §2.4 (PK-OD25 a, N3)", () => {
  test("orang sah → null; penilai/superior kosong (draf) → null", () => {
    expect(
      appraisalPeopleViolation({ employeeId: "e1", appraiserId: "e2", superiorId: "e3" }),
    ).toBeNull();
    expect(
      appraisalPeopleViolation({ employeeId: "e1", appraiserId: null, superiorId: null }),
    ).toBeNull();
  });

  test("PK-OD25 a: Penilai = Superior → pesan", () => {
    expect(
      appraisalPeopleViolation({ employeeId: "e1", appraiserId: "e2", superiorId: "e2" }),
    ).toBeString();
  });

  test("N3: HR yang mengganti superior tidak boleh menunjuk dirinya sendiri (AWAITING_SUPERIOR)", () => {
    const next = { employeeId: "emp-target", appraiserId: "emp-appraiser", superiorId: "emp-hr" };
    // Policy aksi hanya menilai peran & status; N3 wajib lewat appraisalReassignViolation.
    expect(checkAppraisalAction(HR_A, target("AWAITING_SUPERIOR"), "reassignSuperior")).toBe("ok");
    const superior = { superiorId: "emp-hr" };
    expect(appraisalReassignViolation(next, "emp-hr", superior)).toBe(
      "Anda tidak bisa menunjuk diri sendiri sebagai superior.",
    );
    expect(appraisalReassignViolation(next, "emp-other", superior)).toBeNull();
    // Superior lama yang kebetulan aktor tidak dihalangi bila superior tidak sedang diganti.
    expect(appraisalReassignViolation(next, "emp-hr", { appraiserId: "emp-appraiser" })).toBeNull();
    // SA Utama tanpa employeeId tidak bisa menunjuk dirinya.
    expect(appraisalReassignViolation(next, null, superior)).toBeNull();
  });

  test("N3 konsisten: reassign penilai ke diri sendiri juga ditolak", () => {
    const next = { employeeId: "emp-target", appraiserId: "emp-hr", superiorId: "emp-superior" };
    expect(appraisalReassignViolation(next, "emp-hr", { appraiserId: "emp-hr" })).toBe(
      "Anda tidak bisa menunjuk diri sendiri sebagai penilai.",
    );
    expect(appraisalReassignViolation(next, "emp-hr", { superiorId: "emp-superior" })).toBeNull();
  });

  test("N3 konsisten: penunjukan diri sendiri (buat, PATCH draf, override massal) → pesan", () => {
    expect(appraisalSelfAssignViolation("emp-hr", { appraiserId: "emp-hr" })).toBe(
      "Anda tidak bisa menunjuk diri sendiri sebagai penilai.",
    );
    expect(appraisalSelfAssignViolation("emp-hr", { superiorId: "emp-hr" })).toBe(
      "Anda tidak bisa menunjuk diri sendiri sebagai superior.",
    );
    expect(
      appraisalSelfAssignViolation("emp-hr", { appraiserId: "e2", superiorId: "e3" }),
    ).toBeNull();
    // Tidak dikirim (penilai/superior bawaan dari struktur atasan) atau dikosongkan = bukan penunjukan.
    expect(appraisalSelfAssignViolation("emp-hr", {})).toBeNull();
    expect(
      appraisalSelfAssignViolation("emp-hr", { appraiserId: null, superiorId: null }),
    ).toBeNull();
    // SA Utama tanpa employeeId.
    expect(appraisalSelfAssignViolation(null, { appraiserId: null, superiorId: "e3" })).toBeNull();
  });

  test("reassign juga menegakkan §2.4 atas susunan baru (PK-OD25 a, ≠ karyawan)", () => {
    expect(
      appraisalReassignViolation(
        { employeeId: "e1", appraiserId: "e2", superiorId: "e2" },
        "emp-hr",
        { superiorId: "e2" },
      ),
    ).toBeString();
    expect(
      appraisalReassignViolation(
        { employeeId: "e1", appraiserId: "e1", superiorId: "e3" },
        "emp-hr",
        { appraiserId: "e1" },
      ),
    ).toBeString();
  });

  test("aktor = karyawan yang dinilai (buat/buka ulang) → pesan; SA tanpa employeeId → null", () => {
    const people = { employeeId: "e1", appraiserId: "e2", superiorId: "e3" };
    expect(appraisalPeopleViolation(people, { actorEmployeeId: "e1" })).toBeString();
    expect(appraisalPeopleViolation(people, { actorEmployeeId: null })).toBeNull();
  });
});

describe("matriks §6.1: appraisalActions (`can`) per aktor × status", () => {
  const NONE: Record<AppraisalAction, boolean> = {
    update: false,
    editScores: false,
    send: false,
    submit: false,
    approve: false,
    reject: false,
    reopen: false,
    reassignAppraiser: false,
    reassignSuperior: false,
    delete: false,
    pdf: false,
  };
  const HR_CAN: Record<AppraisalStatus, Record<AppraisalAction, boolean>> = {
    DRAFT: { ...NONE, update: true, send: true, delete: true },
    // PK-OD15 b (hapus dengan alasan) & PK-OD21 a (ganti penilai & superior).
    AWAITING_APPRAISER: { ...NONE, reassignAppraiser: true, reassignSuperior: true, delete: true },
    AWAITING_SUPERIOR: { ...NONE, reassignSuperior: true },
    APPROVED: { ...NONE, reopen: true, pdf: true },
  };

  test.each(STATUSES)("SA & HR_ADMIN PT A, %s", (status) => {
    expect(appraisalActions(SA, target(status))).toEqual(HR_CAN[status]);
    expect(appraisalActions(HR_A, target(status))).toEqual(HR_CAN[status]);
  });

  test.each([
    ["AWAITING_APPRAISER", { ...NONE, editScores: true, submit: true }],
    ["AWAITING_SUPERIOR", NONE],
    ["APPROVED", { ...NONE, pdf: true }],
  ] as const)("Penilai, %s", (status, expected) => {
    expect(appraisalActions(APPRAISER, target(status))).toEqual(expected);
  });

  test.each([
    ["AWAITING_SUPERIOR", { ...NONE, approve: true, reject: true }],
    ["APPROVED", { ...NONE, pdf: true }],
  ] as const)("Superior, %s", (status, expected) => {
    expect(appraisalActions(SUPERIOR, target(status))).toEqual(expected);
  });

  test("Karyawan pemilik, APPROVED: hanya PDF", () => {
    expect(appraisalActions(OWNER, target("APPROVED"))).toEqual({ ...NONE, pdf: true });
  });

  test("tidak terlihat → semua false", () => {
    expect(appraisalActions(SUPERIOR, target("AWAITING_APPRAISER"))).toEqual(NONE);
    expect(appraisalActions(HR_A, target("DRAFT", { companyId: "co-B" }))).toEqual(NONE);
  });

  test("HR_ADMIN yang juga Penilai: hak gabungan", () => {
    const hrAppraiser = actor("HR_ADMIN", "emp-appraiser");
    expect(appraisalActions(hrAppraiser, target("AWAITING_APPRAISER"))).toEqual({
      ...HR_CAN.AWAITING_APPRAISER,
      editScores: true,
      submit: true,
    });
  });

  test("HR_ADMIN yang juga Superior, AWAITING_APPRAISER: approve → 422 (pelaku benar, status salah)", () => {
    const hrSuperior = actor("HR_ADMIN", "emp-superior");
    expect(canViewAppraisal(hrSuperior, target("AWAITING_APPRAISER"))).toBe(true);
    expect(checkAppraisalAction(hrSuperior, target("AWAITING_APPRAISER"), "approve")).toBe(
      "invalid_state",
    );
    // Superior yang hanya punya snapshot tetap 404 (PK-OD18 a).
    expect(checkAppraisalAction(SUPERIOR, target("AWAITING_APPRAISER"), "approve")).toBe(
      "not_found",
    );
  });

  test("HR_ADMIN yang juga Penilai, AWAITING_SUPERIOR: submit → 422; approve → 403", () => {
    const hrAppraiser = actor("HR_ADMIN", "emp-appraiser");
    expect(checkAppraisalAction(hrAppraiser, target("AWAITING_SUPERIOR"), "submit")).toBe(
      "invalid_state",
    );
    expect(checkAppraisalAction(hrAppraiser, target("AWAITING_SUPERIOR"), "approve")).toBe(
      "forbidden",
    );
  });

  test.each(STATUSES)(
    "SA/HR_ADMIN yang menjadi karyawan yang dinilai, %s: hanya hak karyawan",
    (status) => {
      const t = target(status, { employeeId: "emp-hr" });
      const expected = status === "APPROVED" ? { ...NONE, pdf: true } : NONE;
      expect(canViewAppraisal(HR_A, t)).toBe(status === "APPROVED");
      expect(appraisalActions(HR_A, t)).toEqual(expected);
      const saSelf = target(status, { employeeId: "emp-sa" });
      expect(canViewAppraisal(SA, saSelf)).toBe(status === "APPROVED");
      expect(appraisalActions(SA, saSelf)).toEqual(expected);
      expect(canViewAppraisalEvents(SA, saSelf)).toBe(false);
    },
  );
});

describe("transisi tidak sah oleh pelaku yang benar → 422", () => {
  test.each([
    ["send", "AWAITING_APPRAISER"],
    ["update", "AWAITING_SUPERIOR"],
    ["reopen", "AWAITING_SUPERIOR"],
    ["reassignAppraiser", "AWAITING_SUPERIOR"], // PK-OD21 a
    ["reassignAppraiser", "DRAFT"], // DRAFT lewat PATCH
    ["reassignSuperior", "APPROVED"],
    ["delete", "AWAITING_SUPERIOR"], // PK-OD15 b
    ["delete", "APPROVED"],
    ["pdf", "DRAFT"],
  ] as const)("HR %s pada %s → invalid_state", (action, status) => {
    expect(checkAppraisalAction(HR_A, target(status), action)).toBe("invalid_state");
  });

  test("Superior approve di APPROVED → invalid_state", () => {
    expect(checkAppraisalAction(SUPERIOR, target("APPROVED"), "approve")).toBe("invalid_state");
  });
});

describe("PATCH per status §2.3", () => {
  test("HR DRAFT: field draf boleh; skor → 422 (skor baru ada sejak Menunggu Penilai)", () => {
    expect(patchableFields(HR_A, target("DRAFT"))).toEqual([
      "templateCode",
      "periodYear",
      "periodSemester",
      "appraiserId",
      "superiorId",
    ]);
    expect(checkAppraisalPatch(HR_A, target("DRAFT"), ["templateCode", "appraiserId"])).toBe("ok");
    expect(checkAppraisalPatch(HR_A, target("DRAFT"), ["scores"])).toBe("invalid_state");
  });

  test("HR AWAITING_APPRAISER: field draf → 422 (ganti orang lewat /reassign)", () => {
    expect(patchableFields(HR_A, target("AWAITING_APPRAISER"))).toEqual([]);
    expect(checkAppraisalPatch(HR_A, target("AWAITING_APPRAISER"), ["appraiserId"])).toBe(
      "invalid_state",
    );
  });

  test.each(["AWAITING_APPRAISER", "AWAITING_SUPERIOR", "APPROVED"] as const)(
    "HR %s: PATCH body kosong → 422 (tidak ada field yang boleh)",
    (status) => {
      expect(checkAppraisalPatch(HR_A, target(status), [])).toBe("invalid_state");
    },
  );

  test("Penilai/Superior status terkunci: PATCH body kosong → 422", () => {
    expect(checkAppraisalPatch(APPRAISER, target("AWAITING_SUPERIOR"), [])).toBe("invalid_state");
    expect(checkAppraisalPatch(SUPERIOR, target("APPROVED"), [])).toBe("invalid_state");
  });

  test("HR DRAFT: PATCH body kosong → ok (ada field yang boleh)", () => {
    expect(checkAppraisalPatch(HR_A, target("DRAFT"), [])).toBe("ok");
  });

  test("HR AWAITING_SUPERIOR/APPROVED: semua field → 422", () => {
    for (const status of ["AWAITING_SUPERIOR", "APPROVED"] as const) {
      expect(checkAppraisalPatch(HR_A, target(status), ["superiorId"])).toBe("invalid_state");
      expect(checkAppraisalPatch(HR_A, target(status), ["scores"])).toBe("invalid_state");
    }
  });

  test("Penilai AWAITING_APPRAISER: field skor saja", () => {
    expect(patchableFields(APPRAISER, target("AWAITING_APPRAISER"))).toEqual([
      "scores",
      "notes",
      "developmentAreas",
    ]);
  });

  test("Penilai APPROVED & Superior APPROVED: PATCH → 422", () => {
    expect(checkAppraisalPatch(APPRAISER, target("APPROVED"), ["notes"])).toBe("invalid_state");
    expect(checkAppraisalPatch(SUPERIOR, target("APPROVED"), ["notes"])).toBe("invalid_state");
  });

  test("tidak terlihat → 404; body kosong dari pelaku → ok", () => {
    expect(checkAppraisalPatch(SUPERIOR, target("AWAITING_APPRAISER"), ["scores"])).toBe(
      "not_found",
    );
    expect(patchableFields(SUPERIOR, target("AWAITING_APPRAISER"))).toBeNull();
    expect(checkAppraisalPatch(APPRAISER, target("AWAITING_APPRAISER"), [])).toBe("ok");
  });
});

describe("cakupan daftar §5.2", () => {
  test("SA: bawaan & scope=hr → semua PT; HR_ADMIN bawaan = hr", () => {
    expect(appraisalListScope(SA, undefined)).toEqual({
      kind: "all",
      excludedEmployeeIds: ["emp-sa"],
    });
    expect(appraisalListScope(HR_A, undefined)).toEqual({
      kind: "companies",
      companyIds: ["co-A"],
      excludedEmployeeIds: ["emp-hr"],
    });
  });

  test("HR_ADMIN tanpa batas PT (companyIds null) → semua", () => {
    expect(appraisalListScope(actor("HR_ADMIN", null, null), "hr")).toEqual({
      kind: "all",
      excludedEmployeeIds: [],
    });
  });

  test("scope appraiser/superior/self memakai employeeId aktor & status yang terlihat", () => {
    expect(appraisalListScope(HR_A, "appraiser")).toEqual({
      kind: "appraiser",
      employeeId: "emp-hr",
      statuses: ["AWAITING_APPRAISER", "AWAITING_SUPERIOR", "APPROVED"],
      excludedEmployeeIds: [],
    });
    expect(appraisalListScope(SUPERIOR, "superior")).toEqual({
      kind: "superior",
      employeeId: "emp-superior",
      statuses: ["AWAITING_SUPERIOR", "APPROVED"],
      excludedEmployeeIds: [],
    });
    expect(appraisalListScope(OWNER, "self")).toEqual({
      kind: "self",
      employeeId: "emp-target",
      statuses: ["APPROVED"],
      excludedEmployeeIds: [],
    });
  });

  test("HR dibatasi HO: karyawan HO juga disaring di scope appraiser (IAM-D3)", () => {
    const hr = actor("HR_ADMIN", "emp-hr", ["co-A"], { hiddenEmployeeIds: new Set(["emp-ho"]) });
    expect(appraisalListScope(hr, "appraiser")).toMatchObject({ excludedEmployeeIds: ["emp-ho"] });
  });
});
