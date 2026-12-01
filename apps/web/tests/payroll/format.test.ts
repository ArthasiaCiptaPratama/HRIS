import { describe, expect, it } from "vitest";
import { formatDate, formatMoney, formatMonth, sumMoney } from "@/features/payroll/format";

describe("sumMoney", () => {
  it("menjumlah nominal tepat tanpa float", () => {
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
    expect(sumMoney(["9999999999999.99", "0.01"])).toBe("10000000000000.00");
    expect(sumMoney(["-5.50", "1.25"])).toBe("-4.25");
    expect(sumMoney([])).toBe("0.00");
  });
  it("hasilnya bisa diformat rupiah", () => {
    expect(formatMoney(sumMoney(["7500000.00", "250000.00"]))).toBe("Rp 7.750.000");
  });
});

describe("tanggal Indonesia tanpa zona waktu", () => {
  it("bulan dan tanggal", () => {
    expect(formatMonth("2026-09-01")).toBe("September 2026");
    expect(formatDate("2026-09-25")).toBe("25 September 2026");
    expect(formatDate("2026-02-01T00:00:00.000Z")).toBe("1 Februari 2026");
  });
});
