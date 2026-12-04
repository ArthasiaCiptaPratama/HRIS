import {
  COMPENSATION_COMPONENTS,
  PAYSLIP_COMPONENTS,
  payslipImportInputSchema,
} from "@hris/shared";
import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/features/employee/import/parse-file";
import { detectMonth, mapPayslipWorkbook } from "@/features/payroll/import";

import { reportWorkbook } from "./report-fixture";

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
    expect(mapped.input.format).toBe("TEMPLATE");
    expect(Object.keys(mapped.input.slip[0]?.values ?? {})).toHaveLength(14);
    expect(mapped.input.slip.map((r) => [r.employeeNumber, r.rowNumber])).toEqual([
      ["001", 2],
      ["002", 4],
    ]);
    expect(mapped.input.slip[0]?.values.BASIC_SALARY).toBe(1000);
    expect(mapped.input.slip[0]?.values.PPH21).toBeNull();
    expect(mapped.input.compensation[0]?.values.OVERTIME).toBeNull();
    expect(payslipImportInputSchema.safeParse(mapped.input).success).toBe(true);
  });
  it("judul kolom lama 'Pension' tetap diterima; judul baru 'Pensiun' (PAY-D36)", () => {
    const book = workbook();
    const header = book.sheets[0]?.grid[0];
    if (!header) throw new Error("fixture");
    expect(header).toContain("BPJS Ketenagakerjaan Pensiun (Employee)");
    expect(header).toContain("BPJS Ketenagakerjaan Pensiun (Company)");
    const legacy = header.map((cell) =>
      typeof cell === "string" ? cell.replace("Pensiun", "Pension") : cell,
    );
    book.sheets[0]?.grid.splice(0, 1, legacy);
    expect(mapPayslipWorkbook(book).issues).toEqual([]);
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

describe("pemetaan laporan payroll finance", () => {
  it("membaca header gabungan, angka mentah, rekening, Nett dan berhenti di GRAND TOTAL", () => {
    const { input, issues } = mapPayslipWorkbook(reportWorkbook());
    expect(issues).toEqual([]);
    expect(input.format).toBe("PAYROLL_REPORT");
    expect(input.compensation).toEqual([]);
    expect(input.slip).toHaveLength(2);
    expect(input.slip[0]).toEqual({
      rowNumber: 5,
      employeeNumber: "9901.TST.001",
      values: {
        BASIC_SALARY: 1234.56789,
        FIXED_ALLOWANCE_MEAL_TRANSPORT: 20,
        FIXED_ALLOWANCE_FUNCTIONAL: 30,
        ARREARS: 40,
        BPJS_HEALTH_EMPLOYEE: 1,
        BPJS_JHT_EMPLOYEE: 2,
        BPJS_PENSION_EMPLOYEE: 3,
        PPH21: 4,
        EMPLOYEE_LOAN: 5,
      },
      report: {
        gross: 1324.56789,
        nett: 1314.56789,
        thp: 1309.56789,
        scheme: "GROSS",
        accountNumber: "1234567890123456",
        changeNote: "Koreksi komponen",
      },
    });
    expect(input.slip[1]).toMatchObject({
      rowNumber: 6,
      values: {
        BPJS_HEALTH_EMPLOYEE: null,
        BPJS_JHT_EMPLOYEE: null,
        BPJS_PENSION_EMPLOYEE: null,
        PPH21: null,
      },
      report: { scheme: "NETT", accountNumber: "0012345678901234", changeNote: null },
    });
  });
  it("tidak bergantung pada urutan kolom", () => {
    const book = reportWorkbook();
    const sheet = book.sheets[0];
    if (!sheet) throw new Error("fixture");
    sheet.grid = sheet.grid.map((row, index) =>
      index >= 7 ? row : Array.from({ length: 24 }, (_, i) => row[23 - i] ?? null),
    );
    expect(mapPayslipWorkbook(book)).toEqual(mapPayslipWorkbook(reportWorkbook()));
  });
  it.each([
    [2, "NIP"],
    [4, "GP"],
    [8, "Upah Gross"],
    [13, "Upah Nett"],
    [15, "THP"],
    [19, "Keterangan Gaji"],
  ] as const)("melaporkan kolom wajib %s hilang", (index, column) => {
    const book = reportWorkbook();
    const grid = book.sheets[0]?.grid;
    const top = grid?.[2];
    const sub = grid?.[3];
    if (!top || !sub) throw new Error("fixture");
    // NIP tetap ada di header untuk mendeteksi laporan, tetapi subjudul menggantikannya.
    if (index === 2) sub[index] = "Tidak dikenal";
    else {
      top[index] = null;
      if (index === 4) sub[index] = null;
    }
    expect(mapPayslipWorkbook(book).issues).toContainEqual(
      expect.objectContaining({
        sheet: "Laporan",
        row: 3,
        column,
        message: "Kolom wajib tidak ditemukan.",
      }),
    );
  });
  it("memakai alias kolom, nilai null untuk komponen absen, dan rekening di luar safe integer", () => {
    const book = reportWorkbook();
    const top = book.sheets[0]?.grid[2];
    const sub = book.sheets[0]?.grid[3];
    const row = book.sheets[0]?.grid[4];
    if (!top || !sub || !row) throw new Error("fixture");
    sub[4] = "Gaji Pokok";
    sub[5] = "Makan & Transport";
    top[10] = "BPJS Ketenagakerjaan JHT 2%";
    top[11] = "BPJSTK Pensiun 1%";
    top[12] = "PPh21";
    top[13] = "Upah Net";
    top[15] = "Take Home Pay";
    top[17] = "No. Rekening";
    top[7] = null;
    row[17] = 10000000000000000;
    row[19] = "  Net  ";
    row[21] = "   ";
    const { input, issues } = mapPayslipWorkbook(book);
    expect(issues).toEqual([]);
    expect(input.slip[0]).toMatchObject({
      values: {
        BASIC_SALARY: 1234.56789,
        ARREARS: null,
        PPH21: 4,
        BPJS_JHT_EMPLOYEE: 2,
        BPJS_PENSION_EMPLOYEE: 3,
      },
      report: { scheme: "NETT", accountNumber: String(row[17]), changeNote: null },
    });
    row[17] = " 0012345678901234 ";
    row[19] = "Tidak dikenal";
    expect(mapPayslipWorkbook(book).input.slip[0]?.report).toMatchObject({
      accountNumber: " 0012345678901234 ",
      scheme: null,
    });
  });
  it("mencari header hingga baris 15 dan mempertahankan perilaku file tidak dikenal", () => {
    const book = reportWorkbook();
    const sheet = book.sheets[0];
    if (!sheet) throw new Error("fixture");
    sheet.grid.unshift(...Array.from({ length: 12 }, () => []));
    expect(mapPayslipWorkbook(book).input.slip[0]?.rowNumber).toBe(17);
    sheet.grid.unshift([]);
    expect(mapPayslipWorkbook(book).issues).toContainEqual(
      expect.objectContaining({
        sheet: "Slip",
        row: 1,
        column: "Sheet",
        message: "Sheet wajib tidak ditemukan.",
      }),
    );
  });
  it("menandai tipe angka tidak valid dan NIP panjang; teks angka diteruskan ke API", () => {
    const book = reportWorkbook();
    const row = book.sheets[0]?.grid[4];
    if (!row) throw new Error("fixture");
    row[4] = true;
    row[8] = new Date("2026-01-01");
    row[12] = "#REF!";
    const mapped = mapPayslipWorkbook(book);
    expect(mapped.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sheet: "Laporan",
          row: 5,
          column: "GP",
          message: "Sel harus berisi angka atau kosong.",
        }),
        expect.objectContaining({
          sheet: "Laporan",
          row: 5,
          column: "Upah Gross",
          message: "Sel harus berisi angka atau kosong.",
        }),
      ]),
    );
    expect(mapped.input.slip[0]?.values.PPH21).toBe("#REF!");
    row[2] = "x".repeat(51);
    expect(mapPayslipWorkbook(book).issues).toContainEqual(
      expect.objectContaining({ row: 5, column: "NIP" }),
    );
  });
});

describe("PAY-D38: siapa di tiap baris dan bulan file", () => {
  it("laporan: nama dari kolom Nama Karyawan per baris Excel; bulan dari judul sel atas", () => {
    const mapped = mapPayslipWorkbook(reportWorkbook());
    expect(mapped.fileMonth).toBe("2026-11");
    const first = mapped.input.slip[0];
    expect(mapped.people.get(`Laporan-${first?.rowNumber}`)).toEqual({
      employeeNumber: first?.employeeNumber,
      name: expect.any(String),
    });
    // Nama dari file tidak ikut dikirim ke API.
    expect(JSON.stringify(mapped.input)).not.toContain(
      mapped.people.get(`Laporan-${first?.rowNumber}`)?.name ?? "—",
    );
  });
  it("tabel massal: nama dari kolom Nama per sheet; bulan dari nama file bila ada", () => {
    const book = {
      fileName: "Slip-Gaji_ACP_Oktober_2026.xlsx",
      sha256: "",
      sheets: [
        {
          name: "Slip",
          grid: [
            ["NIP", "Nama", ...PAYSLIP_COMPONENTS.map((c) => c.label)],
            ["001", "Ani", 1],
          ],
        },
        {
          name: "Kompensasi",
          grid: [
            ["NIP", "Nama", ...COMPENSATION_COMPONENTS.map((c) => c.label)],
            ["001", "Ani"],
          ],
        },
      ],
    };
    const mapped = mapPayslipWorkbook(book);
    expect(mapped.people.get("Slip-2")).toEqual({ employeeNumber: "001", name: "Ani" });
    expect(mapped.people.get("Kompensasi-2")).toEqual({ employeeNumber: "001", name: "Ani" });
    expect(mapped.fileMonth).toBe("2026-10");
    expect(mapPayslipWorkbook({ ...book, fileName: "slip.xlsx" }).fileMonth).toBeNull();
  });
  it.each([
    [["Upah November 2026.xlsx"], "2026-11"],
    [["PERIODE DESEMBER 2026"], "2026-12"],
    [["gaji_mei-2027"], "2027-05"],
    [["Payroll Sept 2026"], "2026-09"],
    [["Judul tanpa bulan", "Upah Juni 2026.xlsx"], "2026-06"],
    [["Desain 2026", "rekap.xlsx"], null],
    [["Nomor 12345"], null],
  ])("detectMonth(%j) = %s", (texts, month) => {
    expect(detectMonth(texts)).toBe(month);
  });
});
