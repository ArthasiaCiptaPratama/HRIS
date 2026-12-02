import { SALARY_SCHEME_NETT_NOTE } from "@hris/shared";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Payslip } from "@/features/payroll/schemas";
import { SlipDetails } from "@/features/payroll/slip-details";

// E1d: laporan payroll finance tidak memuat Benefits/Kompensasi → bagian kosong disembunyikan (PAY-D32); slip Nett
// diberi catatan kecil di bawah Deduction (PAY-D33); Rapel & Pinjaman Karyawan tampil di kotak masing-masing (PAY-D31).
const base: Payslip = {
  id: "00000000-0000-4000-8000-000000000011",
  periodId: "00000000-0000-4000-8000-000000000012",
  employeeId: "00000000-0000-4000-8000-000000000013",
  version: 1,
  header: {
    employeeNumber: "9901.TST.001",
    fullName: "Karyawan Uji A",
    jobPosition: "Staff",
    organization: "Operasional",
    companyName: "PT Uji",
    gradeLevel: "L1",
    ptkp: "TK/0",
    npwp: null,
    bankName: "Bank Uji",
    accountNumber: "••••0002",
  },
  items: [
    { componentCode: "BASIC_SALARY", group: "EARNING", amount: "3000000.00" },
    { componentCode: "ARREARS", group: "EARNING", amount: "150000.00" },
    { componentCode: "EMPLOYEE_LOAN", group: "DEDUCTION", amount: "50000.00" },
    { componentCode: "BPJS_JHT_COMPANY", group: "BENEFIT", amount: "0.00" },
    { componentCode: "OVERTIME", group: "COMPENSATION", amount: "0.00" },
  ],
  totalEarnings: "3150000.00",
  totalDeductions: "50000.00",
  takeHomePay: "3100000.00",
  totalBenefits: "0.00",
  compensationNet: "0.00",
  salaryScheme: "NETT",
  revisionReason: null,
  publishedAt: null,
  supersededAt: null,
};

describe("rincian slip dari laporan payroll (E1d)", () => {
  it("Nett: catatan skema; Rapel & Pinjaman tampil; Benefits/Kompensasi kosong disembunyikan", () => {
    render(<SlipDetails slip={base} periodStart="2026-11-01" />);
    expect(screen.getByText(SALARY_SCHEME_NETT_NOTE)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Earnings" })).toHaveTextContent("RapelRp150.000");
    expect(screen.getByRole("region", { name: "Deduction" })).toHaveTextContent(
      "Pinjaman KaryawanRp50.000",
    );
    expect(screen.queryByRole("region", { name: "Benefits" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Kompensasi" })).toBeNull();
    expect(screen.queryByText(/the benefits that entitled/)).toBeNull();
  });

  it("Gross tanpa catatan; bagian yang berisi tetap tampil", () => {
    render(
      <SlipDetails
        slip={{
          ...base,
          salaryScheme: "GROSS",
          items: [
            ...base.items,
            { componentCode: "BPJS_JKM_COMPANY", group: "BENEFIT", amount: "9000.00" },
          ],
          totalBenefits: "9000.00",
        }}
        periodStart="2026-11-01"
      />,
    );
    expect(screen.queryByText(SALARY_SCHEME_NETT_NOTE)).toBeNull();
    expect(screen.getByRole("region", { name: "Benefits" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Kompensasi" })).toBeNull();
  });
});
