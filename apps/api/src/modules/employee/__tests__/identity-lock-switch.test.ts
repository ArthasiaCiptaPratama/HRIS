import { describe, expect, test } from "bun:test";
import { allowedIdentityMethods, identityLockEnabled } from "../identity-check.ts";

// EMP-D11: saklar kunci aplikasi bagi karyawan existing yang belum verifikasi identitas.
describe("identityLockEnabled", () => {
  test("bawaan (tidak diset) = terkunci", () => {
    expect(identityLockEnabled({})).toBe(true);
  });
  test("off (huruf besar/kecil, spasi) = tidak terkunci", () => {
    for (const value of ["off", "OFF", " Off "]) {
      expect(identityLockEnabled({ ONBOARDING_IDENTITY_LOCK: value })).toBe(false);
    }
  });
  test("nilai lain tetap terkunci (gagal tertutup)", () => {
    for (const value of ["on", "", "false", "0", "no"]) {
      expect(identityLockEnabled({ ONBOARDING_IDENTITY_LOCK: value })).toBe(true);
    }
  });
});

describe("allowedIdentityMethods", () => {
  const both = { employeeNumber: "ACP-1", birthDate: new Date("1990-04-05T00:00:00.000Z") };
  test("saklar menyala: NIP & tanggal lahir", () => {
    expect(allowedIdentityMethods(both, true)).toEqual(["employeeNumber", "birthDate"]);
  });
  test("saklar mati: hanya tanggal lahir bila ada", () => {
    expect(allowedIdentityMethods(both, false)).toEqual(["birthDate"]);
  });
  test("saklar mati, hanya NIP: NIP tetap diterima", () => {
    expect(allowedIdentityMethods({ employeeNumber: "ACP-1", birthDate: null }, false)).toEqual([
      "employeeNumber",
    ]);
  });
});
