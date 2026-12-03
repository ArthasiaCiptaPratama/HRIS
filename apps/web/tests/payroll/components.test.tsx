import { PAYSLIP_BENEFIT_NOTE } from "@hris/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { formatMoney, formatTemplateMoney } from "@/features/payroll/format";
import { groupWarnings, ImportPreview } from "@/features/payroll/import-preview";
import type { Payslip } from "@/features/payroll/schemas";
import { SlipDetails } from "@/features/payroll/slip-details";

const slip: Payslip = {
  id: "00000000-0000-4000-8000-000000000001",
  periodId: "00000000-0000-4000-8000-000000000002",
  employeeId: "00000000-0000-4000-8000-000000000003",
  version: 1,
  salaryScheme: "GROSS",
  header: {
    employeeNumber: "001",
    fullName: "Ani Uji",
    jobPosition: "Staff",
    organization: "Operasional",
    companyName: "PT Uji",
    gradeLevel: "L1",
    ptkp: "TK/0",
    npwp: "••••0001",
    bankName: "Bank Uji",
    accountNumber: "••••0002",
  },
  // Benefits & Kompensasi berisi supaya kedua bagian tampil (bagian kosong disembunyikan, PAY-D32).
  items: [
    { componentCode: "BASIC_SALARY", group: "EARNING", amount: "1500000.00" },
    { componentCode: "BPJS_JKM_COMPANY", group: "BENEFIT", amount: "100000.00" },
    { componentCode: "ATTENDANCE_DEDUCTION", group: "COMPENSATION", amount: "1000.25" },
  ],
  totalEarnings: "1500000.00",
  totalDeductions: "100000.50",
  takeHomePay: "1399999.50",
  totalBenefits: "100000.00",
  compensationNet: "-1000.25",
  revisionReason: null,
  publishedAt: null,
  supersededAt: null,
};
const summary = { new: 1, changed: 2, unchanged: 3, skipped: 0 };
const changes = [
  {
    employeeNumber: "001",
    fullName: "Ani Uji",
    kind: "CHANGED" as const,
    takeHomePayBefore: "1000000.00",
    takeHomePayAfter: "1250000.00",
  },
];
describe("pratinjau impor", () => {
  it("menampilkan isu lengkap dan tidak mengizinkan simpan", () => {
    const save = vi.fn();
    render(
      <ImportPreview
        result={{
          warnings: [],
          revisionReasonRequired: false,
          summary,
          changes: [],
          issues: [{ sheet: "Slip", row: 2, column: "Gaji Pokok", message: "Angka tidak valid" }],
        }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={save}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Berubah 2/)).not.toBeInTheDocument();
    expect(screen.getByText("Baris Excel")).toBeInTheDocument();
    expect(screen.getByText("Perbaiki di Excel, lalu unggah ulang.")).toBeInTheDocument();
    expect(screen.getByText("Angka tidak valid")).toBeInTheDocument();
    expect(screen.getByText("Gaji Pokok")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(save).not.toHaveBeenCalled();
  });
  it("mewajibkan alasan revisi untuk periode Terbit", () => {
    const props = {
      result: { summary, warnings: [], revisionReasonRequired: true, issues: [], changes },
      published: true,
      reason: "",
      onReasonChange: vi.fn(),
      pending: false,
      onSave: vi.fn(),
      onCancel: vi.fn(),
    };
    const { rerender } = render(<ImportPreview {...props} />);
    expect(screen.getByLabelText("Alasan revisi")).toBeRequired();
    expect(screen.getByRole("button", { name: "Simpan revisi" })).toBeDisabled();
    rerender(<ImportPreview {...props} reason="abc" />);
    expect(screen.getByRole("button", { name: "Simpan revisi" })).toBeDisabled();
    rerender(<ImportPreview {...props} reason="Koreksi angka" />);
    expect(screen.getByRole("button", { name: "Simpan revisi" })).toBeEnabled();
    // H3: siapa yang berubah + THP sebelum → sesudah.
    const table = screen.getByRole("table", { name: "Perubahan slip" });
    expect(table).toHaveTextContent("Ani Uji");
    expect(table).toHaveTextContent("Rp 1.000.000");
    expect(table).toHaveTextContent("Rp 1.250.000");
  });
  it.each([false, true])(
    "peringatan tidak memblok simpan; alasan opsional saat terbit=%s",
    (published) => {
      const save = vi.fn();
      render(
        <ImportPreview
          result={{
            summary,
            issues: [],
            changes,
            revisionReasonRequired: false,
            warnings: [{ sheet: "Laporan", row: 5, column: "THP", message: "Selisih pembulatan" }],
          }}
          published={published}
          reason=""
          onReasonChange={vi.fn()}
          pending={false}
          onSave={save}
          onCancel={vi.fn()}
        />,
      );
      const table = screen.getByRole("list", { name: "Peringatan impor" });
      expect(table).toHaveTextContent("Laporan payroll");
      expect(table).toHaveTextContent("5");
      expect(table).toHaveTextContent("THP");
      expect(table).toHaveTextContent("Selisih pembulatan");
      expect(screen.queryByRole("table", { name: "Masalah impor" })).not.toBeInTheDocument();
      if (published) {
        expect(screen.getByLabelText("Alasan revisi")).not.toBeRequired();
        expect(
          screen.getByText(
            "Keterangan Perubahan di file dipakai sebagai alasan revisi per karyawan.",
          ),
        ).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole("button", { name: published ? "Simpan revisi" : "Simpan" }));
      expect(save).toHaveBeenCalledOnce();
    },
  );
  it("draf tanpa masalah dapat disimpan tanpa alasan", () => {
    const save = vi.fn();
    render(
      <ImportPreview
        result={{
          summary: { ...summary, skipped: 131 },
          warnings: [],
          revisionReasonRequired: false,
          issues: [],
          changes,
        }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={save}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/Dilewati 131 \(semua angka kosong\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(save).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Alasan revisi")).not.toBeInTheDocument();
  });
});
describe("peringatan digabung per jenis", () => {
  it("satu baris per jenis + jumlah baris; rincian bermasking dalam kurung tidak memecah grup", () => {
    const acct = (row: number, msg: string) => ({
      sheet: "Laporan" as const,
      row,
      column: "Nomor Rekening",
      message: msg,
    });
    const warnings = [
      acct(5, "Rekening belum ada di sistem; slip tanpa nomor rekening."),
      acct(6, "Rekening belum ada di sistem; slip tanpa nomor rekening."),
      acct(
        7,
        "Berbeda dengan rekening di sistem (sistem ••••0001, file ••••0002); slip memakai rekening sistem.",
      ),
      acct(
        8,
        "Berbeda dengan rekening di sistem (sistem ••••0003, file ••••0004); slip memakai rekening sistem.",
      ),
      ...["Upah Gross", "Upah Nett", "THP"].map((column) => ({
        sheet: "Laporan" as const,
        row: 9,
        column,
        message: "Selisih pembulatan ke sen (≤ Rp1); slip memakai hasil hitung ulang.",
      })),
    ];
    expect(groupWarnings(warnings).map((g) => [g.title, g.rows, g.items.length])).toEqual([
      ["Rekening belum ada di sistem; slip tanpa nomor rekening.", 2, 2],
      ["Berbeda dengan rekening di sistem; slip memakai rekening sistem.", 2, 2],
      ["Selisih pembulatan ke sen; slip memakai hasil hitung ulang.", 1, 3],
    ]);
    render(
      <ImportPreview
        result={{ summary, issues: [], changes, revisionReasonRequired: false, warnings }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const list = screen.getByRole("list", { name: "Peringatan impor" });
    expect(list.querySelectorAll(":scope > li")).toHaveLength(3);
    expect(screen.getAllByText("Lihat daftar")).toHaveLength(3);
    expect(screen.getAllByText("2 baris")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Simpan" })).toBeEnabled();
  });
});
describe("pratinjau tanpa perubahan", () => {
  it("Simpan nonaktif dengan alasan", () => {
    render(
      <ImportPreview
        result={{
          warnings: [],
          revisionReasonRequired: false,
          summary: { new: 0, changed: 0, unchanged: 3, skipped: 0 },
          issues: [],
          changes: [],
        }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
    expect(screen.getByText("Tidak ada perubahan untuk disimpan.")).toBeInTheDocument();
  });
});
describe("rincian template slip", () => {
  it("mengikuti template: label sel, kotak Earnings/Deduction, THP, Benefits, Kompensasi", () => {
    render(
      <SlipDetails
        slip={slip}
        periodStart="2026-11-01"
        support={{ overtimeHours: 12.5, alphaDays: 2 }}
      />,
    );
    for (const label of [
      "CONFIDENTIAL",
      "Periode:",
      "ID/Name:",
      "Job Position:",
      "Organization:",
      "Grade / Level:",
      "PTKP:",
      "NPWP:",
      "Bank / Account Number:",
      "Earnings",
      "Deduction",
      "TAKE HOME PAY",
      "Benefits *",
      "Kompensasi",
      PAYSLIP_BENEFIT_NOTE,
    ])
      expect(screen.getByText(label)).toBeInTheDocument();
    // PAY-D36: "Periode" = bulan + tahun saja (bukan tanggal cut-off).
    expect(screen.getByText("November 2026")).toBeInTheDocument();
    expect(screen.queryByText("Payroll CutOff")).not.toBeInTheDocument();
    // Nama karyawan tebal di nilai ID/Name.
    expect(screen.getByText("Ani Uji").tagName).toBe("STRONG");
    expect(screen.getAllByText("Total in IDR")).toHaveLength(2);
    // THP memakai "Rp"; Earnings & Deduction sama-sama berkolom "Rp" (baris komponen + Total in IDR); nol = "-".
    expect(screen.getByText("Rp 1.399.999,50")).toBeInTheDocument();
    expect(screen.getByText("(Rp 1.000,25)")).toBeInTheDocument();
    const earnings = screen.getByRole("region", { name: "Earnings" });
    expect(earnings).toHaveTextContent("Gaji PokokRp1.500.000");
    const deduction = screen.getByRole("region", { name: "Deduction" });
    expect(deduction).toHaveTextContent("PPh 21Rp-");
    expect(deduction).toHaveTextContent("Total in IDRRp100.000,50");
    expect(earnings).toHaveTextContent("Total in IDRRp1.500.000");
    expect(screen.getByText(/12,5 jam lembur disetujui · 2 hari tidak hadir/)).toBeInTheDocument();
  });
  it("format template: nol '-', negatif dalam kurung, sen hanya bila ada", () => {
    expect(formatTemplateMoney("0.00")).toBe("-");
    expect(formatTemplateMoney("0.00", true)).toBe("-");
    expect(formatTemplateMoney("12910000.00", true)).toBe("Rp 12.910.000");
    expect(formatTemplateMoney("750000.50")).toBe("750.000,50");
    expect(formatTemplateMoney("-1000.25", true)).toBe("(Rp 1.000,25)");
  });
  it("format id-ID tepat hingga batas nilai Decimal", () => {
    expect(formatMoney("9999999999999.99")).toBe("Rp 9.999.999.999.999,99");
    expect(formatMoney("1000.00")).toBe("Rp 1.000");
    expect(formatMoney("0.50")).toBe("Rp 0,50");
    expect(formatMoney("-1000.25")).toBe("-Rp 1.000,25");
  });
});
