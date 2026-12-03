import { describe, expect, test } from "bun:test";
import { buildApprovalChain, resolvePostManagers, unitApprovalLevels } from "../src/org-chart.ts";
import { unitApprovalLevelsInputSchema } from "../src/organization.ts";

// TM-D47/D48/D51/D52: pewarisan tingkat atasan per unit & rantai atasan dari managerId.

describe("unitApprovalLevels (TM-D52)", () => {
  const unit = (id: string, parentId: string | null, approvalLevels: number | null) => ({
    id,
    parentId,
    approvalLevels,
  });

  test("nilai sendiri, warisan induk terdekat, warisan bertingkat", () => {
    const levels = unitApprovalLevels([
      unit("root", null, 2),
      unit("div", "root", null),
      unit("dept", "div", null),
      unit("team", "dept", 3),
      unit("sub", "team", null),
    ]);
    expect(levels.get("root")).toBe(2);
    expect(levels.get("div")).toBe(2);
    expect(levels.get("dept")).toBe(2);
    expect(levels.get("team")).toBe(3);
    expect(levels.get("sub")).toBe(3);
  });

  test("akar kosong, induk tak dikenal, atau siklus = bawaan 1", () => {
    const levels = unitApprovalLevels([
      unit("root", null, null),
      unit("child", "root", null),
      unit("orphan", "missing", null),
      unit("a", "b", null),
      unit("b", "a", null),
    ]);
    expect(levels.get("root")).toBe(1);
    expect(levels.get("child")).toBe(1);
    expect(levels.get("orphan")).toBe(1);
    expect(levels.get("a")).toBe(1);
    expect(levels.get("b")).toBe(1);
  });

  test("nilai di luar 1–3 (data rusak) jatuh ke bawaan 1", () => {
    expect(unitApprovalLevels([unit("x", null, 7)]).get("x")).toBe(1);
  });
});

describe("buildApprovalChain (TM-D48/D51)", () => {
  // R → A → B → C → D (managerId)
  const managerOf = new Map<string, string | null>([
    ["R", "A"],
    ["A", "B"],
    ["B", "C"],
    ["C", "D"],
    ["D", null],
  ]);
  const all = () => true;
  const build = (
    levels: number,
    opts: { map?: Map<string, string | null>; active?: (id: string) => boolean } = {},
  ) =>
    buildApprovalChain({
      requesterEmployeeId: "R",
      levels,
      managerOf: opts.map ?? managerOf,
      hasActiveAccount: opts.active ?? all,
    });

  test("1, 2, 3 tingkat mengikuti atasan ke-N", () => {
    expect(build(1)).toEqual([{ level: 1, approverEmployeeId: "A" }]);
    expect(build(2)).toEqual([
      { level: 1, approverEmployeeId: "A" },
      { level: 2, approverEmployeeId: "B" },
    ]);
    expect(build(3)).toEqual([
      { level: 1, approverEmployeeId: "A" },
      { level: 2, approverEmployeeId: "B" },
      { level: 3, approverEmployeeId: "C" },
    ]);
  });

  test("rantai lebih pendek dari pengaturan; tanpa atasan = [] (HR saja)", () => {
    const short = new Map<string, string | null>([
      ["R", "A"],
      ["A", null],
    ]);
    expect(build(3, { map: short })).toEqual([{ level: 1, approverEmployeeId: "A" }]);
    expect(build(3, { map: new Map([["R", null]]) })).toEqual([]);
  });

  test("tanpa akun aktif dilewati, celah tetap, penelusuran lanjut lewat orang itu", () => {
    expect(build(3, { active: (id) => id !== "B" })).toEqual([
      { level: 1, approverEmployeeId: "A" },
      { level: 3, approverEmployeeId: "C" },
    ]);
    expect(build(2, { active: (id) => id !== "A" })).toEqual([
      { level: 2, approverEmployeeId: "B" },
    ]);
    expect(build(3, { active: () => false })).toEqual([]);
  });

  test("pengaju di rantai & orang yang sudah di rantai (siklus) dilewati", () => {
    const loop = new Map<string, string | null>([
      ["R", "A"],
      ["A", "R"],
    ]);
    expect(build(3, { map: loop })).toEqual([{ level: 1, approverEmployeeId: "A" }]);
    const selfLoop = new Map<string, string | null>([
      ["R", "A"],
      ["A", "A"],
    ]);
    expect(build(3, { map: selfLoop })).toEqual([{ level: 1, approverEmployeeId: "A" }]);
    const own = new Map<string, string | null>([
      ["R", "R"],
      ["X", null],
    ]);
    expect(build(2, { map: own })).toEqual([]);
  });

  test("pos kosong tidak membuat celah: managerId sudah melompatinya (ORG-D9 + TM-D51)", () => {
    // Pos: top ← mid (kosong) ← sup ← low; pemegang: T di top, S di sup, R di low.
    const managers = resolvePostManagers({
      posts: [
        { id: "top", reportsToId: null },
        { id: "mid", reportsToId: "top" },
        { id: "sup", reportsToId: "mid" },
        { id: "low", reportsToId: "sup" },
      ],
      holders: [
        { employeeId: "T", employeeNumber: "1", postId: "top" },
        { employeeId: "S", employeeNumber: "2", postId: "sup" },
        { employeeId: "R", employeeNumber: "3", postId: "low" },
      ],
    });
    expect(build(3, { map: managers })).toEqual([
      { level: 1, approverEmployeeId: "S" },
      { level: 2, approverEmployeeId: "T" },
    ]);
  });

  test("tingkat dijepit 0–3", () => {
    expect(build(0)).toEqual([]);
    expect(build(9)).toHaveLength(3);
  });
});

describe("unitApprovalLevelsInputSchema (TM-D47)", () => {
  test("1–3 atau null; selain itu ditolak", () => {
    for (const ok of [1, 2, 3, null]) {
      expect(unitApprovalLevelsInputSchema.safeParse({ approvalLevels: ok }).success).toBe(true);
    }
    for (const bad of [0, 4, 2.5, "2", undefined]) {
      expect(unitApprovalLevelsInputSchema.safeParse({ approvalLevels: bad }).success).toBe(false);
    }
  });
});
