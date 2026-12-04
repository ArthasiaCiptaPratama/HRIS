import { describe, expect, it } from "bun:test";
import {
  COMPENSATION_COMPONENTS,
  checkReportTotals,
  computePayslipTotals,
  fromCents,
  importMoneySchema,
  PAYSLIP_COMPONENTS,
  PERMISSIONS,
  payslipImportInputSchema,
  payslipPdfPassword,
  payslipPeriodInputSchema,
  payslipVisibleSections,
  reportMoneySchema,
  sameAccountIgnoringLeadingZeros,
  toCents,
} from "../src/index.ts";

// E1 slip gaji impor — rumus A1–A5, A9–A11 (docs/features/payroll/rumus.md).

describe("komponen slip = template pengguna (PAY-D3)", () => {
  it("14 komponen: 4 earnings (+Rapel), 5 deductions (+Pinjaman Karyawan), 5 benefits; 4 kompensasi (PAY-D31)", () => {
    const count = (g: string) => PAYSLIP_COMPONENTS.filter((c) => c.group === g).length;
    expect([count("EARNING"), count("DEDUCTION"), count("BENEFIT")]).toEqual([4, 5, 5]);
    expect(PAYSLIP_COMPONENTS.map((c) => c.label)).toContain("Rapel");
    expect(PAYSLIP_COMPONENTS.find((c) => c.code === "EMPLOYEE_LOAN")?.group).toBe("DEDUCTION");
    expect(COMPENSATION_COMPONENTS.map((c) => c.label)).toEqual([
      "Lembur",
      "THR",
      "Bonus",
      "Potongan Absen",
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
      ARREARS: "250000",
      EMPLOYEE_LOAN: "100000",
    });
    expect(totals).toEqual({
      totalEarnings: "6750000.50",
      totalDeductions: "460000.25",
      takeHomePay: "6290000.25",
      totalBenefits: "500500.00",
      compensationNet: "450000.00",
    });
  });
  it("kosong semua → nol", () => {
    expect(computePayslipTotals({}).takeHomePay).toBe("0.00");
  });
  it("kompensasi bersih boleh negatif", () => {
    expect(computePayslipTotals({ ATTENDANCE_DEDUCTION: "10" }).compensationNet).toBe("-10.00");
  });
});

describe("laporan payroll finance (PAY-D30, PAY-D35, rumus A12)", () => {
  const parse = (v: unknown) => reportMoneySchema.safeParse(v);
  it("angka dibulatkan ke sen setengah ke atas, tanpa float", () => {
    expect(parse((1625000 / 21) * 12).data).toBe("928571.43");
    expect(parse("1.005").data).toBe("1.01");
    expect(parse(1.005).data).toBe("1.01");
    expect(parse(1295366.7200000002).data).toBe("1295366.72");
    expect(parse(3049975).data).toBe("3049975.00");
    expect(parse(null).data).toBe("0");
    expect(parse("").data).toBe("0");
    expect(parse("0.004").data).toBe("0.00");
  });
  it("negatif, teks, dan #REF! ditolak", () => {
    for (const v of [-1, "abc", "#REF!", "1,5", Number.NaN]) expect(parse(v).success).toBe(false);
  });
  it("hitung ulang Gross/Nett/THP: sama → kosong; selisih ≤ Rp1 = pembulatan; lebih = tidak cocok", () => {
    const values = {
      BASIC_SALARY: "5000000.00",
      FIXED_ALLOWANCE_MEAL_TRANSPORT: "928571.43",
      ARREARS: "100000.00",
      BPJS_HEALTH_EMPLOYEE: "50000.00",
      PPH21: "25000.00",
      EMPLOYEE_LOAN: "200000.00",
    };
    expect(
      checkReportTotals(values, { gross: "6028571.43", nett: "5953571.43", thp: "5753571.43" }),
    ).toEqual([]);
    expect(
      checkReportTotals(values, { gross: "6028571.42", nett: "5953571.43", thp: "5753572.43" }),
    ).toEqual([
      { key: "gross", kind: "rounding" },
      { key: "thp", kind: "rounding" },
    ]);
    expect(
      checkReportTotals(values, { gross: "6028571.43", nett: "5953570.42", thp: "5753571.43" }),
    ).toEqual([{ key: "nett", kind: "mismatch" }]);
  });
  it("format bawaan TEMPLATE; baris laporan membawa skema & rekening", () => {
    const base = { slip: [], compensation: [] };
    expect(payslipImportInputSchema.parse(base).format).toBe("TEMPLATE");
    const row = {
      rowNumber: 5,
      employeeNumber: "9901.TST.001",
      values: {},
      report: { gross: 1, nett: 1, thp: 1, scheme: "NETT", accountNumber: "123", changeNote: null },
    };
    expect(
      payslipImportInputSchema.parse({ ...base, format: "PAYROLL_REPORT", slip: [row] }).slip[0]
        ?.report?.scheme,
    ).toBe("NETT");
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

describe("bagian tampil bila ada isi (PAY-D32)", () => {
  it("Benefits/Kompensasi nol semua → disembunyikan; salah satu terisi → tampil", () => {
    const items = (codes: Record<string, string>) =>
      Object.entries(codes).map(([componentCode, amount]) => ({ componentCode, amount }));
    expect(
      payslipVisibleSections(items({ BASIC_SALARY: "100.00", BPJS_JHT_COMPANY: "0.00" })),
    ).toEqual({
      benefits: false,
      compensation: false,
    });
    expect(
      payslipVisibleSections(items({ BPJS_JKM_COMPANY: "1.00", ATTENDANCE_DEDUCTION: "0.01" })),
    ).toEqual({ benefits: true, compensation: true });
  });
});

describe("PAY-D38: rekening sama bila nol di depan diabaikan", () => {
  it("nol depan hilang di salah satu sisi = sama; beda angka / identik / kosong = bukan", () => {
    expect(sameAccountIgnoringLeadingZeros("0123456789012", "123456789012")).toBe(true);
    expect(sameAccountIgnoringLeadingZeros("123456789012", "00123456789012")).toBe(true);
    expect(sameAccountIgnoringLeadingZeros("0123456789012", "0123456789012")).toBe(false);
    expect(sameAccountIgnoringLeadingZeros("0123456789012", "123456789013")).toBe(false);
    expect(sameAccountIgnoringLeadingZeros("000", "0")).toBe(false);
    expect(sameAccountIgnoringLeadingZeros("", "")).toBe(false);
  });
});
