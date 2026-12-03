import { describe, expect, test } from "bun:test";
import {
  annualShortfall,
  isLeaveYearExpired,
  leaveBalanceLastDay,
  leaveCompensation,
  leaveResubmitDeadline,
  leaveShortfallMessage,
} from "../src/index.ts";

// TM-D9 (grill pemilik projek 2026-10-21): hangus 31 Desember, ajukan ulang ≤ 6 bulan, uang pengganti.
describe("hangus saldo cuti", () => {
  test("saldo ≥ 2026 hangus 31 Desember tahunnya; saldo lama (2025) 31 Maret berikutnya", () => {
    expect(leaveBalanceLastDay(2026)).toBe("2026-12-31");
    expect(leaveBalanceLastDay(2025)).toBe("2026-03-31");
    expect(isLeaveYearExpired(2026, "2026-12-31")).toBe(false);
    expect(isLeaveYearExpired(2026, "2027-01-01")).toBe(true);
    expect(isLeaveYearExpired(2025, "2026-03-31")).toBe(false);
    expect(isLeaveYearExpired(2025, "2026-04-01")).toBe(true);
  });
});

describe("batas pengajuan ulang 6 bulan", () => {
  test.each([
    ["2026-10-21", "2027-04-21"],
    ["2026-08-31", "2027-02-28"],
    ["2027-08-31", "2028-02-29"],
    ["2026-01-15", "2026-07-15"],
    ["2026-12-31", "2027-06-30"],
  ])("ditolak %s → paling lambat %s", (rejected, deadline) => {
    expect(leaveResubmitDeadline(rejected)).toBe(deadline);
  });
});

describe("uang penggantian hak cuti", () => {
  test("8 hari × 7,2 jt ÷ 21 (5 hari) dan ÷ 25 (6 hari); minus → 0", () => {
    expect(leaveCompensation(8, 5_700_000, 1_500_000, "FIVE_DAY")).toBe(2_742_857);
    expect(leaveCompensation(8, 5_700_000, 1_500_000, "SIX_DAY")).toBe(2_304_000);
    expect(leaveCompensation(-2, 5_700_000, 1_500_000, "SIX_DAY")).toBe(0);
  });
});

// TM-D50: hutang cuti baru tidak dibolehkan.
describe("saldo cuti tidak cukup", () => {
  test("kekurangan = pemotongan − saldo positif; hutang dihitung 0", () => {
    expect(annualShortfall(3, 5)).toBe(0);
    expect(annualShortfall(3, 3)).toBe(0);
    expect(annualShortfall(3, 1)).toBe(2);
    expect(annualShortfall(2, -2)).toBe(2);
    expect(annualShortfall(0, -2)).toBe(0);
  });

  test("pesan cuti tahunan & kelebihan izin; saldo minus ditulis (hutang)", () => {
    expect(
      leaveShortfallMessage({ category: "ANNUAL", year: 2098, available: 1, required: 3 }),
    ).toBe(
      "Saldo cuti tahunan 2098 tidak cukup: sisa 1 hari, dibutuhkan 3 hari. Kurangi jumlah hari atau pilih jenis lain.",
    );
    expect(
      leaveShortfallMessage({ category: "ANNUAL", year: 2098, available: -2, required: 1 }),
    ).toContain("sisa -2 hari (hutang)");
    expect(
      leaveShortfallMessage({
        category: "PERMIT",
        year: 2098,
        available: 0,
        required: 2,
        maxDaysPerRequest: 1,
      }),
    ).toBe(
      "Izin melebihi jatah 1 hari; kelebihan 2 hari memotong cuti tahunan, tetapi sisa saldo 2098 hanya 0 hari.",
    );
  });
});
