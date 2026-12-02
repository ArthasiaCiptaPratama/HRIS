import { describe, expect, test } from "bun:test";
import { formatPayslipMoney, formatPayslipMonth } from "../payslip-pdf.ts";

describe("format PDF = template slip", () => {
  test("angka #,##0: titik ribuan, nol '-', negatif dalam kurung, sen hanya bila ada", () => {
    expect(formatPayslipMoney("12000000.00")).toBe("12.000.000");
    expect(formatPayslipMoney("0.00")).toBe("-");
    expect(formatPayslipMoney("0.00", true)).toBe("-");
    expect(formatPayslipMoney("12910000.00", true)).toBe("Rp 12.910.000");
    expect(formatPayslipMoney("750000.50")).toBe("750.000,50");
    expect(formatPayslipMoney("-1000.25", true)).toBe("(Rp 1.000,25)");
    expect(formatPayslipMoney("9999999999999.99")).toBe("9.999.999.999.999,99");
  });
  test("periode = bulan + tahun tanpa tanggal, tanpa geser zona waktu (PAY-D36)", () => {
    expect(formatPayslipMonth("2026-12-01")).toBe("Desember 2026");
    expect(formatPayslipMonth("2026-02-01")).toBe("Februari 2026");
  });
});
