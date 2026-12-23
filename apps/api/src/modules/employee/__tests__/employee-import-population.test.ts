import { describe, expect, test } from "bun:test";
import {
  type ImportTargetSnapshot,
  importTargetsStale,
  targetStatusesStale,
} from "../employee-import-population.ts";

// EMP-D13: cek ulang di dalam transaksi simpan import (kategori terkini, cakupan, status tujuan).
const target = (id: string, category: string | null, headOffice = false): ImportTargetSnapshot => ({
  id,
  companyId: "pt-a",
  managerId: null,
  category,
  headOffice,
});
const all = () => true;

describe("importTargetsStale", () => {
  test("populasi cocok & terlihat → tidak basi (kategori NULL = bukan magang)", () => {
    expect(importTargetsStale(["a"], [target("a", "PKWT")], false, all)).toBe(false);
    expect(importTargetsStale(["a"], [target("a", null)], false, all)).toBe(false);
    expect(importTargetsStale(["a"], [target("a", "INTERNSHIP")], true, all)).toBe(false);
    expect(importTargetsStale([], [], false, all)).toBe(false);
  });
  test("karyawan dipindah ke/dari Magang setelah analisis → basi", () => {
    expect(importTargetsStale(["a"], [target("a", "INTERNSHIP")], false, all)).toBe(true);
    expect(importTargetsStale(["a"], [target("a", "PKWT")], true, all)).toBe(true);
  });
  test("target hilang atau kini tidak boleh dilihat (mis. pindah ke Head Office) → basi", () => {
    expect(importTargetsStale(["a", "b"], [target("a", "PKWT")], false, all)).toBe(true);
    expect(
      importTargetsStale(["a"], [target("a", "PKWT", true)], false, (t) => !t.headOffice),
    ).toBe(true);
  });
});

describe("targetStatusesStale", () => {
  test("status tujuan masih sesuai populasi → tidak basi", () => {
    expect(targetStatusesStale(["s"], [{ id: "s", category: "INTERNSHIP" }], true)).toBe(false);
    expect(targetStatusesStale(["s"], [{ id: "s", category: null }], false)).toBe(false);
  });
  test("status tujuan hilang atau kategorinya berubah → basi", () => {
    expect(targetStatusesStale(["s"], [], true)).toBe(true);
    expect(targetStatusesStale(["s"], [{ id: "s", category: "PKWT" }], true)).toBe(true);
    expect(targetStatusesStale(["s"], [{ id: "s", category: "INTERNSHIP" }], false)).toBe(true);
    expect(targetStatusesStale(["s"], [{ id: "s", category: "VENDOR" }], false)).toBe(true);
  });
});
