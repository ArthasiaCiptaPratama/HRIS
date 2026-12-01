import {
  COMPENSATION_COMPONENTS,
  PAYSLIP_COMPONENTS,
  payslipImportInputSchema,
} from "@hris/shared";
import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/features/employee/import/parse-file";
import { mapPayslipWorkbook } from "@/features/payroll/import";

const workbook = (): ParsedWorkbook => ({
  fileName: "slip.xlsx",
  sha256: "",
  sheets: [
    {
      name: "Slip",
      grid: [
        ["NIP", "Nama", ...PAYSLIP_COMPONENTS.map((c) => c.label)],
        ["001", "Ani", 1000],
        [],
        ["002", "Budi", null],
      ],
    },
    {
      name: "Kompensasi",
      grid: [
        ["NIP", "Nama", ...COMPENSATION_COMPONENTS.map((c) => c.label)],
        ["001", "Ani", null],
      ],
    },
  ],
});
describe("pemetaan tabel massal slip", () => {
  it("mempertahankan NIP, baris Excel, kode komponen, dan sel kosong", () => {
    const mapped = mapPayslipWorkbook(workbook());
    expect(mapped.issues).toEqual([]);
    expect(mapped.input.slip.map((r) => [r.employeeNumber, r.rowNumber])).toEqual([
      ["001", 2],
      ["002", 4],
    ]);
    expect(mapped.input.slip[0]?.values.BASIC_SALARY).toBe(1000);
    expect(mapped.input.slip[0]?.values.PPH21).toBeNull();
    expect(mapped.input.compensation[0]?.values.OVERTIME).toBeNull();
    expect(payslipImportInputSchema.safeParse(mapped.input).success).toBe(true);
  });
  it("melaporkan sheet hilang", () => {
    const book = workbook();
    book.sheets.pop();
    expect(mapPayslipWorkbook(book).issues).toContainEqual(
      expect.objectContaining({ sheet: "Kompensasi", row: 1 }),
    );
  });
  it("menolak header salah urutan/label dan kolom tambahan", () => {
    const book = workbook();
    const header = book.sheets[0]?.grid[0];
    if (!header) throw new Error("fixture");
    header[2] = "Gaji";
    header.push("Total");
    const result = mapPayslipWorkbook(book);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ sheet: "Slip", row: 1, column: "Gaji Pokok" }),
    );
    expect(result.issues.length).toBeGreaterThan(1);
  });
  it("menandai NIP kosong dan tipe sel yang tidak bisa dikirim tanpa memuat nilainya", () => {
    const book = workbook();
    book.sheets[0]?.grid.push([null, "Ani", true]);
    const result = mapPayslipWorkbook(book);
    expect(result.issues).toContainEqual(expect.objectContaining({ row: 5, column: "NIP" }));
    expect(result.issues).toContainEqual(expect.objectContaining({ row: 5, column: "Gaji Pokok" }));
  });
});
