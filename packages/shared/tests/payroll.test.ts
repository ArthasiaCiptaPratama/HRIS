import { describe, expect, it } from "bun:test";
import {
  COMPENSATION_COMPONENTS,
  computePayslipTotals,
  fromCents,
  importMoneySchema,
  PAYSLIP_COMPONENTS,
  PERMISSIONS,
  payslipPdfPassword,
  payslipPeriodInputSchema,
  toCents,
} from "../src/index.ts";

// E1 slip gaji impor — rumus A1–A5, A9–A11 (docs/features/payroll/rumus.md).

describe("komponen slip = template pengguna (PAY-D3)", () => {
  it("12 komponen: 3 earnings, 4 deductions, 5 benefits; 5 kompensasi", () => {
    const count = (g: string) => PAYSLIP_COMPONENTS.filter((c) => c.group === g).length;
    expect([count("EARNING"), count("DEDUCTION"), count("BENEFIT")]).toEqual([3, 4, 5]);
    expect(COMPENSATION_COMPONENTS.map((c) => c.label)).toEqual([
      "Lembur",
      "THR",
      "Bonus",
      "Potongan Absen",
      "Cicilan Kasbon",
    ]);
  });
  it("grant payroll.payslip.manage ada di daftar izin (PAY-D2)", () => {
    expect(PERMISSIONS).toContain("payroll.payslip.manage");
  });
});

describe("uang sebagai sen (tanpa float)", () => {
  it("toCents / fromCents bolak-balik", () => {
    expect(toCents("0")).toBe(0n);
    expect(toCents("12.5")).toBe(1250n);
    expect(toCents("9999999999999.99")).toBe(999999999999999n);
    expect(fromCents(1250n)).toBe("12.50");
    expect(fromCents(-5n)).toBe("-0.05");
  });

  it.each([
    [null, "0"],
    [undefined, "0"],
    ["", "0"],
    ["  ", "0"],
    ["1500000", "1500000"],
    ["1500000.5", "1500000.5"],
    [1500000, "1500000"],
    [1500000.25, "1500000.25"],
  ])("sel %p → %p (kosong = 0, PAY-D7)", (input, expected) => {
    expect(importMoneySchema.parse(input)).toBe(expected);
  });

  it.each([["-1"], ["1,5"], ["1.234"], ["abc"], ["1.000.000"], [-3], [0.001], ["99999999999999"]])(
    "sel %p ditolak",
    (input) => {
      expect(importMoneySchema.safeParse(input).success).toBe(false);
    },
  );
});

describe("total slip (rumus A1–A5)", () => {
  it("THP = Earnings − Deduction; Benefits di luar THP; Kompensasi bersih bertanda", () => {
    const totals = computePayslipTotals({
      BASIC_SALARY: "5000000",
      FIXED_ALLOWANCE_FUNCTIONAL: "1000000.50",
      FIXED_ALLOWANCE_MEAL_TRANSPORT: "500000",
      BPJS_HEALTH_EMPLOYEE: "65000",
      BPJS_PENSION_EMPLOYEE: "65000",
      BPJS_JHT_EMPLOYEE: "130000",
      PPH21: "100000.25",
      BPJS_JHT_COMPANY: "240500",
      BPJS_HEALTH_COMPANY: "260000",
      OVERTIME: "300000",
      THR: "0",
      BONUS: "200000",
      ATTENDANCE_DEDUCTION: "50000",
      CASH_ADVANCE_INSTALLMENT: "100000",
    });
    expect(totals).toEqual({
      totalEarnings: "6500000.50",
      totalDeductions: "360000.25",
      takeHomePay: "6140000.25",
      totalBenefits: "500500.00",
      compensationNet: "350000.00",
    });
  });
  it("kosong semua → nol", () => {
    expect(computePayslipTotals({}).takeHomePay).toBe("0.00");
  });
  it("kompensasi bersih boleh negatif", () => {
    expect(computePayslipTotals({ CASH_ADVANCE_INSTALLMENT: "10" }).compensationNet).toBe("-10.00");
  });
});

describe("sandi PDF (PAY-D5, PAY-D11)", () => {
  it("YYYY-MM-DD → DDMMYYYY; kosong → null", () => {
    expect(payslipPdfPassword("1990-08-17")).toBe("17081990");
    expect(payslipPdfPassword("1990-08-17T00:00:00.000Z")).toBe("17081990");
    expect(payslipPdfPassword(null)).toBeNull();
    expect(payslipPdfPassword("")).toBeNull();
  });
});

describe("input periode (PAY-D23)", () => {
  it("bulan YYYY-MM + cut-off", () => {
    const ok = payslipPeriodInputSchema.safeParse({
      companyId: "4b4f0f2e-7c1f-4c58-9f3e-0e2f4f6b9a11",
      month: "2026-11",
      cutoffDate: "2026-11-25",
    });
    expect(ok.success).toBe(true);
    expect(
      payslipPeriodInputSchema.safeParse({ companyId: "x", month: "2026-13", cutoffDate: "x" })
        .success,
    ).toBe(false);
  });
});
