import {
  COMPENSATION_COMPONENTS,
  PAYSLIP_COMPONENTS,
  type PayslipImportInput,
  payslipImportInputSchema,
} from "@hris/shared";
import type { ParsedWorkbook } from "@/features/employee/import/parse-file";
import type { ImportIssue } from "./schemas";

/** PAY-D7: validasi struktur lokal; validasi nominal & cakupan tetap dilakukan API, tanpa nilai di pesan. */
export function mapPayslipWorkbook(book: ParsedWorkbook): {
  input: PayslipImportInput;
  issues: ImportIssue[];
} {
  const issues: ImportIssue[] = [];
  const mapSheet = (
    name: "Slip" | "Kompensasi",
    components: readonly { code: string; label: string }[],
  ) => {
    const sheet = book.sheets.find((s) => s.name === name);
    const issue = (row: number, column: string, message: string) =>
      issues.push({ sheet: name, row, column, message });
    if (!sheet) {
      issue(1, "Sheet", "Sheet wajib tidak ditemukan.");
      return [];
    }
    if (book.sheets.filter((s) => s.name === name).length !== 1)
      issue(1, "Sheet", "Nama sheet ganda.");
    const headers = ["NIP", "Nama", ...components.map((c) => c.label)];
    headers.forEach((label, i) => {
      if (sheet.grid[0]?.[i] !== label)
        issue(1, label, "Label atau urutan kolom tidak sesuai tabel massal.");
    });
    if ((sheet.grid[0]?.length ?? 0) > headers.length)
      issue(1, "Kolom", "Ada kolom tambahan di luar tabel massal.");
    return sheet.grid.slice(1).flatMap((row, index) => {
      if (row.every((cell) => cell === null || cell === "")) return [];
      const rowNumber = index + 2;
      const nip = row[0];
      const employeeNumber =
        typeof nip === "string" || typeof nip === "number" ? String(nip).trim() : "";
      if (!employeeNumber || employeeNumber.length > 50)
        issue(rowNumber, "NIP", "NIP wajib diisi, maksimal 50 karakter.");
      const values = Object.fromEntries(
        components.map((c, i) => {
          const cell = row[i + 2] ?? null;
          if (typeof cell === "boolean" || cell instanceof Date) {
            issue(rowNumber, c.label, "Sel harus berisi angka atau kosong.");
            return [c.code, null];
          }
          return [c.code, cell === "" ? null : cell];
        }),
      );
      if (row.slice(headers.length).some((cell) => cell !== null && cell !== ""))
        issue(rowNumber, "Kolom", "Ada isi di luar kolom tabel massal.");
      return employeeNumber && employeeNumber.length <= 50
        ? [{ rowNumber, employeeNumber, values }]
        : [];
    });
  };
  const input = {
    slip: mapSheet("Slip", PAYSLIP_COMPONENTS),
    compensation: mapSheet("Kompensasi", COMPENSATION_COMPONENTS),
  };
  for (const key of ["slip", "compensation"] as const) {
    if (input[key].length > 5000)
      issues.push({
        sheet: key === "slip" ? "Slip" : "Kompensasi",
        row: 1,
        column: "Baris",
        message: "Maksimal 5000 baris per sheet.",
      });
  }
  // Jangan kirim payload yang melanggar batas input. Isu struktur tetap ditampilkan di panel lokal.
  if (!issues.length) return { input: payslipImportInputSchema.parse(input), issues };
  return { input, issues };
}
