import { describe, expect, test } from "bun:test";
import {
  allocateCharges,
  carryWindow,
  chargeShortfall,
  chargeYearOf,
  chargeYears,
  countLeaveDates,
  datesBetween,
  prorataDays,
  realBalance,
  settlementDays,
  summarize,
} from "../leave-engine.ts";

// D-072 + TM-D103/D104: jatah prorata, hitung hari roster, pembebanan (sisa tahun lalu dulu), hutang.

describe("prorata jatah (TM-D103)", () => {
  test("masuk sebelum tahun jatah → kuota penuh (prorata tidak dihitung dua kali)", () => {
    expect(prorataDays("2020-06-20", 2026, 12)).toBe(12);
    expect(prorataDays("2025-12-20", 2026, 12)).toBe(12);
  });
  test("masuk di tahun jatah → prorata langsung; tanggal 1–15 bulan itu dihitung, ≥ 16 mulai bulan berikutnya", () => {
    expect(prorataDays("2026-03-10", 2026, 12)).toBe(10);
    expect(prorataDays("2026-03-15", 2026, 12)).toBe(10);
    expect(prorataDays("2026-03-16", 2026, 12)).toBe(9);
    expect(prorataDays("2026-03-20", 2026, 12)).toBe(9);
    expect(prorataDays("2026-01-01", 2026, 12)).toBe(12);
    expect(prorataDays("2026-12-15", 2026, 12)).toBe(1);
    expect(prorataDays("2026-12-20", 2026, 12)).toBe(0);
  });
  test("masuk setelah tahun jatah → 0; kuota lebih kecil membatasi", () => {
    expect(prorataDays("2027-01-02", 2026, 12)).toBe(0);
    expect(prorataDays("2026-01-05", 2026, 6)).toBe(6);
    expect(prorataDays("2026-10-05", 2026, 6)).toBe(3);
    expect(prorataDays("2025-03-01", 2026, 6)).toBe(6);
  });
});

describe("hari terhitung", () => {
  const roster = new Map([
    ["2026-12-24", "WORK"],
    ["2026-12-25", "WORK"],
    ["2026-12-26", "OFF"],
  ] as const);
  const holidays = new Map([
    ["2026-12-24", "COLLECTIVE_LEAVE"],
    ["2026-12-25", "NATIONAL"],
  ] as const);
  test("cuti bersama di hari kerja roster dihitung; tanggal merah & OFF tidak", () => {
    expect(countLeaveDates(["2026-12-24", "2026-12-25", "2026-12-26"], roster, holidays)).toEqual([
      "2026-12-24",
    ]);
  });
  test("tanpa roster → Senin–Jumat bukan libur", () => {
    // 2026-12-28 Senin … 2027-01-03 Minggu; 1 Jan libur nasional.
    const dates = datesBetween("2026-12-28", "2027-01-03");
    expect(countLeaveDates(dates, new Map(), new Map([["2027-01-01", "NATIONAL"]]))).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ]);
  });
});

describe("pembebanan saldo (TM-D104: sisa tahun lalu dulu s.d. 31 Maret)", () => {
  const TODAY = "2027-01-10";
  test("Jan–Mar memakai sisa tahun lalu lebih dulu, sisanya saldo tahun berjalan", () => {
    const dates = ["2027-03-30", "2027-01-05", "2027-04-01"];
    expect(chargeYears(dates)).toEqual([2026, 2027]);
    const result = allocateCharges(
      dates,
      new Map([
        [2026, 1],
        [2027, 12],
      ]),
      TODAY,
    );
    expect(result.byYear).toEqual(
      new Map([
        [2026, 1],
        [2027, 2],
      ]),
    );
    expect(result.perDate).toEqual([
      { date: "2027-01-05", year: 2026 },
      { date: "2027-03-30", year: 2027 },
      { date: "2027-04-01", year: 2027 },
    ]);
  });
  test("cuti lintas tahun 29 Des – 3 Jan: Desember tahun itu, Januari dari sisanya selama masih ada", () => {
    const dates = ["2027-01-02", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
    expect(chargeYearOf(dates)).toBe(2026);
    const result = allocateCharges(
      dates,
      new Map([
        [2026, 4],
        [2027, 12],
      ]),
      "2026-12-01",
    );
    expect(result.byYear).toEqual(
      new Map([
        [2026, 4],
        [2027, 1],
      ]),
    );
  });
  test("sisa tahun lalu sudah hangus (lewat 31 Maret) atau tidak positif → saldo tahun berjalan", () => {
    const balances = new Map([
      [2026, 5],
      [2027, 12],
    ]);
    expect(allocateCharges(["2027-03-30"], balances, "2027-04-01").byYear).toEqual(
      new Map([[2027, 1]]),
    );
    expect(allocateCharges(["2027-02-01"], new Map([[2026, -1]]), TODAY).byYear).toEqual(
      new Map([[2027, 1]]),
    );
  });
  test("kekurangan saldo dijumlah per tahun beban", () => {
    const balances = new Map([
      [2026, 1],
      [2027, 1],
    ]);
    const { byYear } = allocateCharges(["2027-01-04", "2027-01-05", "2027-01-06"], balances, TODAY);
    expect(chargeShortfall(byYear, balances)).toBe(1);
  });
  test("TM-D108 saklar mati: semua hari ke tahun hari pertama (TM-D9), tanpa sisa tahun lalu", () => {
    const balances = new Map([
      [2026, 5],
      [2027, 12],
    ]);
    expect(chargeYears(["2027-01-05", "2027-03-30"], false)).toEqual([2027]);
    expect(allocateCharges(["2027-01-05"], balances, TODAY, false).byYear).toEqual(
      new Map([[2027, 1]]),
    );
    // Lintas tahun 29 Des – 4 Jan: seluruhnya saldo tahun mulai.
    expect(chargeYears(["2026-12-29", "2027-01-04"], false)).toEqual([2026]);
    expect(allocateCharges(["2027-01-04", "2026-12-29"], balances, TODAY, false).byYear).toEqual(
      new Map([[2026, 2]]),
    );
    expect(carryWindow("2027-03-31", false)).toBe(false);
    expect(carryWindow("2027-03-31", true)).toBe(true);
    expect(carryWindow("2027-04-01", true)).toBe(false);
  });
  test("tanpa hari terhitung → tanpa pembebanan", () => {
    expect(chargeYearOf([])).toBeNull();
    expect(allocateCharges([], new Map(), TODAY).byYear.size).toBe(0);
  });
  test("saldo nyata mengabaikan tahanan pengajuan yang masih menunggu", () => {
    expect(
      realBalance([
        { kind: "GRANT", days: 12 },
        { kind: "HOLD", days: -3 },
        { kind: "HOLD", days: -2 },
        { kind: "RELEASE", days: 2 },
        { kind: "USE", days: -2 },
      ]),
    ).toBe(10);
  });
  test("pelunasan hutang dari jatah baru, sebanyak yang tersedia", () => {
    expect(settlementDays(-3, 12)).toBe(3);
    expect(settlementDays(-5, 2)).toBe(2);
    expect(settlementDays(4, 12)).toBe(0);
  });
});

test("ringkasan buku besar", () => {
  const s = summarize(2026, [
    { kind: "GRANT", days: 12 },
    { kind: "HOLD", days: -3 },
    { kind: "RELEASE", days: 3 },
    { kind: "USE", days: -3 },
    { kind: "HOLD", days: -2 },
    { kind: "COLLECTIVE", days: -1 },
    { kind: "SETTLE", days: -1 },
  ]);
  expect(s).toMatchObject({
    granted: 12,
    used: 3,
    held: 2,
    collective: 1,
    settled: -1,
    balance: 5,
  });
});
