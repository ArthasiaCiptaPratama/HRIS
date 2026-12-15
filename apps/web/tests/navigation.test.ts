import { describe, expect, it } from "vitest";
import { activeGroup, NAV_GROUPS, type NavItem } from "@/app/navigation";

// Setiap item menu harus menyalakan grupnya sendiri di hotbar (regresi: /penerimaan jatuh ke Dashboard).
const flatten = (items: NavItem[]): NavItem[] =>
  items.flatMap((item) => [item, ...flatten(item.children ?? [])]);

// #102: grup "absen" (karyawan) dan "time" (role lain) tidak pernah tampil bersamaan — keduanya
// memuat /absen, jadi masing-masing diuji tanpa pasangannya.
const EXCLUSIVE: Record<string, string> = { absen: "time" };
const groupsFor = (id: string) => {
  const hidden = EXCLUSIVE[id] ?? (Object.values(EXCLUSIVE).includes(id) ? "absen" : null);
  return NAV_GROUPS.filter((g) => g.id !== hidden);
};

describe("navigasi: grup aktif sesuai item", () => {
  for (const group of NAV_GROUPS) {
    const groups = groupsFor(group.id);
    for (const item of flatten(group.sections.flatMap((s) => s.items))) {
      it(`${item.to} → grup ${group.id}`, () => {
        expect(activeGroup(groups, item.to)?.id).toBe(group.id);
        // Sub-halaman (mis. /penerimaan/impor, /penerimaan/:id) tetap di grup yang sama.
        if (item.to !== "/") expect(activeGroup(groups, `${item.to}/x`)?.id).toBe(group.id);
      });
    }
  }
});

// Master Cuti (kuota per tahun) tidak untuk karyawan biasa (pemilik projek 2026-10-19).
describe("navigasi: Master Cuti", () => {
  const item = flatten(NAV_GROUPS.flatMap((g) => g.sections.flatMap((s) => s.items))).find(
    (i) => i.to === "/time/master-cuti",
  ) as NavItem;
  const me = (role: "SUPER_ADMIN" | "HR_ADMIN" | "MANAGER" | "EMPLOYEE") => ({
    id: "a",
    email: "x@example.test",
    role,
    isPrimarySuperAdmin: false,
    employeeId: "e1",
    lastLoginAt: null,
    grants: [],
  });
  it("tersembunyi untuk karyawan; tampil untuk SA, HR, MANAGER", () => {
    expect(item.visible?.(me("EMPLOYEE") as never)).toBe(false);
    for (const role of ["SUPER_ADMIN", "HR_ADMIN", "MANAGER"] as const) {
      expect(item.visible?.(me(role) as never)).toBe(true);
    }
  });
});

// EMP-D13: Import Data Magang — visibilitas sama dengan Import Data Karyawan (hanya `manage`).
describe("navigasi: Import Data Magang", () => {
  const all = flatten(NAV_GROUPS.flatMap((g) => g.sections.flatMap((s) => s.items)));
  const intern = all.find((i) => i.to === "/personal/import-magang") as NavItem;
  const normal = all.find((i) => i.to === "/personal/import") as NavItem;
  const me = (role: string) => ({
    id: "a",
    email: "x@example.test",
    role,
    isPrimarySuperAdmin: false,
    employeeId: "e1",
    lastLoginAt: null,
    grants: [],
  });
  it("tampil untuk SA & HR, tersembunyi untuk MANAGER/EMPLOYEE (sama dengan import biasa)", () => {
    expect(intern.label).toBe("Import Data Magang");
    for (const role of ["SUPER_ADMIN", "HR_ADMIN", "MANAGER", "EMPLOYEE", "HR_PERSONNEL"]) {
      expect(intern.visible?.(me(role) as never)).toBe(normal.visible?.(me(role) as never));
    }
    expect(intern.visible?.(me("HR_ADMIN") as never)).toBe(true);
    expect(intern.visible?.(me("MANAGER") as never)).toBe(false);
  });
});

// IAM-D1: HR Kepegawaian — Personal Management (lihat data kerja) saja; modul lain & Arsip tersembunyi.
describe("navigasi: HR Kepegawaian", () => {
  const me = {
    id: "a",
    email: "hrk@example.test",
    role: "HR_PERSONNEL",
    isPrimarySuperAdmin: false,
    employeeId: null,
    lastLoginAt: null,
    grants: [],
  } as never;
  const visibleItems = (groupId: string) => {
    const group = NAV_GROUPS.find((g) => g.id === groupId);
    if (!group || (group.visible && !group.visible(me))) return [];
    return flatten(group.sections.flatMap((s) => s.items))
      .filter((i) => !i.visible || i.visible(me))
      .map((i) => i.to);
  };
  it("Personal Management: daftar aktif, tidak aktif, struktur; tanpa arsip, kelola, laporan", () => {
    const items = visibleItems("personal");
    expect(items).toContain("/personal/pegawai-tidak-aktif");
    expect(items).toContain("/personal/struktur-organisasi");
    expect(items.some((to) => to.startsWith("/personal/pegawai-aktif"))).toBe(true);
    for (const hidden of [
      "/personal/arsip",
      "/personal/ubah-status",
      "/personal/import",
      "/personal/laporan",
    ]) {
      expect(items.some((to) => to.startsWith(hidden))).toBe(false);
    }
  });
  it("grup lain (Time Management, Administrasi, dst.) tidak menampilkan menu; Akun Saya tetap", () => {
    for (const group of NAV_GROUPS.filter((g) => !["dashboard", "personal", "me"].includes(g.id))) {
      const items = visibleItems(group.id).filter((to) => !to.startsWith("/absen"));
      expect({ group: group.id, items }).toEqual({ group: group.id, items: [] });
    }
  });
});

// Pengguna 2026-11-24: Dashboard & Absen (grup 1 halaman) tanpa sidebar desktop; grup lain tetap.
describe("navigasi: sidebar desktop per grup", () => {
  it("hanya Dashboard dan Absen yang tanpa sidebar", () => {
    expect(NAV_GROUPS.filter((g) => g.sidebar === false).map((g) => g.id)).toEqual([
      "dashboard",
      "absen",
    ]);
  });
});
