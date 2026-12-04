import {
  COMPENSATION_COMPONENTS,
  type Grid,
  type GridCell,
  PAYSLIP_COMPONENTS,
  PAYSLIP_LABEL_ALIASES,
  type PayslipImportInput,
  type PayslipImportRow,
  payslipImportInputSchema,
} from "@hris/shared";
import type { ParsedWorkbook } from "@/features/employee/import/parse-file";
import type { ImportIssue } from "./schemas";

type LocalIssue = Pick<ImportIssue, "sheet" | "row" | "column" | "message">;
const toIssue = (issue: LocalIssue): ImportIssue => ({
  ...issue,
  code: "OTHER",
  fullName: null,
  employeeId: null,
});
/** PAY-D38: siapa di tiap baris file, dibaca di peramban saja (nama dari file tidak dikirim ke API). */
export interface FileRowPerson {
  employeeNumber: string;
  /** Isi kolom Nama / Nama Karyawan di file; null bila kosong. */
  name: string | null;
}
/** Kunci baris: `${sheet}-${row}` (sama dengan isu/peringatan dari API). */
export const rowKey = (issue: Pick<ImportIssue, "sheet" | "row">) => `${issue.sheet}-${issue.row}`;
export interface MappedWorkbook {
  input: PayslipImportInput;
  issues: ImportIssue[];
  people: Map<string, FileRowPerson>;
  /** PAY-D38: bulan file "YYYY-MM" dari judul sel atas atau nama file; null = tidak terdeteksi. */
  fileMonth: string | null;
}

/** PAY-D7: validasi struktur lokal; validasi nominal & cakupan tetap dilakukan API, tanpa nilai di pesan. */
export function mapPayslipWorkbook(book: ParsedWorkbook): MappedWorkbook {
  for (const sheet of book.sheets) {
    const headerIndex = sheet.grid.slice(0, 15).findIndex((row) => {
      const labels = row.map(normalizeLabel);
      return labels.includes("nip") && (labels.includes("thp") || labels.includes("upah gross"));
    });
    if (headerIndex !== -1) {
      const titles = sheet.grid
        .slice(0, headerIndex)
        .flat()
        .filter((c): c is string => typeof c === "string");
      return {
        ...mapPayrollReport(sheet.grid, headerIndex),
        fileMonth: detectMonth([...titles, book.fileName]),
      };
    }
  }
  const issues: LocalIssue[] = [];
  const people = new Map<string, FileRowPerson>();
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
    // Judul lama ("Pension") tetap diterima untuk tabel massal yang diunduh sebelum label diganti (PAY-D36).
    const aliases: readonly (readonly string[])[] = [
      [],
      [],
      ...components.map(
        (c) => PAYSLIP_LABEL_ALIASES[c.code as keyof typeof PAYSLIP_LABEL_ALIASES] ?? [],
      ),
    ];
    headers.forEach((label, i) => {
      const cell = sheet.grid[0]?.[i];
      if (cell !== label && !(typeof cell === "string" && aliases[i]?.includes(cell)))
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
      if (employeeNumber)
        people.set(`${name}-${rowNumber}`, { employeeNumber, name: textOf(row[1]) });
      return employeeNumber && employeeNumber.length <= 50
        ? [{ rowNumber, employeeNumber, values }]
        : [];
    });
  };
  const input: PayslipImportInput = {
    format: "TEMPLATE",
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
  const fileMonth = detectMonth([book.fileName]);
  // Jangan kirim payload yang melanggar batas input. Isu struktur tetap ditampilkan di panel lokal.
  if (!issues.length)
    return { input: payslipImportInputSchema.parse(input), issues: [], people, fileMonth };
  return { input, issues: issues.map(toIssue), people, fileMonth };
}

function textOf(cell: GridCell | undefined): string | null {
  return typeof cell === "string" ? cell.replace(/\s+/g, " ").trim() || null : null;
}

const MONTHS: Record<string, number> = {
  januari: 1,
  january: 1,
  jan: 1,
  februari: 2,
  pebruari: 2,
  february: 2,
  feb: 2,
  maret: 3,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  jun: 6,
  juli: 7,
  july: 7,
  jul: 7,
  agustus: 8,
  august: 8,
  agu: 8,
  agt: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  oktober: 10,
  october: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nopember: 11,
  nov: 11,
  desember: 12,
  december: 12,
  des: 12,
  dec: 12,
};
const MONTH_PATTERN = new RegExp(
  `(?:^|[^a-z])(${Object.keys(MONTHS).join("|")})[^a-z0-9]{0,3}(20\\d{2})(?!\\d)`,
  "i",
);
/** PAY-D38: "Upah November 2026" → "2026-11". Teks pertama yang cocok menang (judul sel lebih dulu dari nama file). */
export function detectMonth(texts: string[]): string | null {
  for (const text of texts) {
    const match = MONTH_PATTERN.exec(text.toLowerCase().replace(/[_]+/g, " "));
    if (match?.[1] && match[2]) return `${match[2]}-${String(MONTHS[match[1]]).padStart(2, "0")}`;
  }
  return null;
}

function normalizeLabel(cell: GridCell | undefined): string {
  return typeof cell === "string" ? cell.toLowerCase().replace(/\s+/g, " ").trim() : "";
}

const reportColumns = [
  { key: "employeeNumber", label: "NIP", prefixes: ["nip"], required: true },
  { key: "BASIC_SALARY", label: "GP", prefixes: ["gp", "gaji pokok"], required: true },
  {
    key: "FIXED_ALLOWANCE_MEAL_TRANSPORT",
    label: "TT. Makan & Transport",
    prefixes: ["tt. makan", "tunjangan makan", "makan & transport"],
  },
  {
    key: "FIXED_ALLOWANCE_FUNCTIONAL",
    label: "Tunjangan Fungsional",
    prefixes: ["tunjangan fungsional"],
  },
  { key: "ARREARS", label: "Rapel", prefixes: ["rapel"] },
  { key: "gross", label: "Upah Gross", prefixes: ["upah gross"], required: true },
  { key: "BPJS_HEALTH_EMPLOYEE", label: "BPJS Kesehatan", prefixes: ["bpjs kesehatan"] },
  {
    key: "BPJS_JHT_EMPLOYEE",
    label: "BPJSTK JHT",
    prefixes: ["bpjstk jht", "bpjs tk jht", "bpjs ketenagakerjaan jht"],
  },
  {
    key: "BPJS_PENSION_EMPLOYEE",
    label: "BPJSTK JP",
    prefixes: [
      "bpjstk jp",
      "bpjs tk jp",
      "bpjs ketenagakerjaan jp",
      "bpjstk pensiun",
      "bpjstk pension",
      "bpjs ketenagakerjaan pensiun",
      "bpjs ketenagakerjaan pension",
    ],
  },
  { key: "PPH21", label: "PPh 21", prefixes: ["pph 21", "pph21"] },
  { key: "nett", label: "Upah Nett", prefixes: ["upah nett", "upah net"], required: true },
  { key: "EMPLOYEE_LOAN", label: "Pinjaman Karyawan", prefixes: ["pinjaman karyawan"] },
  { key: "thp", label: "THP", prefixes: ["thp", "take home pay"], required: true },
  {
    key: "accountNumber",
    label: "Nomor Rekening",
    prefixes: ["nomor rekening", "no rekening", "no. rekening"],
  },
  { key: "scheme", label: "Keterangan Gaji", prefixes: ["keterangan gaji"], required: true },
  { key: "changeNote", label: "Keterangan Perubahan", prefixes: ["keterangan perubahan"] },
];

function mapPayrollReport(grid: Grid, headerIndex: number): Omit<MappedWorkbook, "fileMonth"> {
  const issues: LocalIssue[] = [];
  const people = new Map<string, FileRowPerson>();
  const issue = (row: number, column: string, message: string) =>
    issues.push({ sheet: "Laporan", row, column, message });
  const top = grid[headerIndex] ?? [];
  const sub = grid[headerIndex + 1] ?? [];
  const labels = Array.from(
    { length: Math.max(top.length, sub.length) },
    (_, i) => normalizeLabel(sub[i]) || normalizeLabel(top[i]),
  );
  const columns = new Map(
    reportColumns.map((column) => {
      const index = labels.findIndex((label) =>
        column.prefixes.some((prefix) => label.startsWith(prefix)),
      );
      if (column.required && index === -1)
        issue(headerIndex + 1, column.label, "Kolom wajib tidak ditemukan.");
      return [column.key, { index, label: column.label }];
    }),
  );
  // PAY-D38: kolom nama hanya untuk tampilan pratinjau (tidak dikirim ke API).
  const nameIndex = labels.findIndex(
    (label) => label === "nama" || label.startsWith("nama karyawan"),
  );
  const slip: PayslipImportRow[] = [];
  for (let i = headerIndex + 2; i < grid.length; i++) {
    const row = grid[i] ?? [];
    if (row.slice(0, 4).some((cell) => normalizeLabel(cell) === "grand total")) break;
    const cell = (key: string) => row[columns.get(key)?.index ?? -1] ?? null;
    const nip = cell("employeeNumber");
    const employeeNumber =
      typeof nip === "string" || typeof nip === "number" ? String(nip).trim() : "";
    if (!employeeNumber) continue;
    people.set(`Laporan-${i + 1}`, { employeeNumber, name: textOf(row[nameIndex]) });
    if (employeeNumber.length > 50) {
      issue(i + 1, "NIP", "NIP wajib diisi, maksimal 50 karakter.");
      continue;
    }
    const money = (key: string) => {
      const value = cell(key);
      if (typeof value === "boolean" || value instanceof Date) {
        issue(i + 1, columns.get(key)?.label ?? key, "Sel harus berisi angka atau kosong.");
        return null;
      }
      return value === "" ? null : value;
    };
    const account = cell("accountNumber");
    const scheme = normalizeLabel(cell("scheme"));
    const note = cell("changeNote");
    slip.push({
      rowNumber: i + 1,
      employeeNumber,
      values: Object.fromEntries(
        PAYSLIP_COMPONENTS.filter((c) => c.group !== "BENEFIT").map((c) => [c.code, money(c.code)]),
      ),
      report: {
        gross: money("gross"),
        nett: money("nett"),
        thp: money("thp"),
        scheme:
          scheme === "gross" ? "GROSS" : scheme === "nett" || scheme === "net" ? "NETT" : null,
        accountNumber:
          typeof account === "string"
            ? account
            : typeof account === "number"
              ? Number.isSafeInteger(account)
                ? BigInt(Math.round(account)).toString()
                : String(account)
              : null,
        changeNote: typeof note === "string" ? note.trim() || null : null,
      },
    });
  }
  if (slip.length > 5000) issue(headerIndex + 1, "Baris", "Maksimal 5000 baris per sheet.");
  // Nominal dan catatan diteruskan mentah; API menangani validasi dan pembulatan laporan.
  return {
    input: { format: "PAYROLL_REPORT", slip, compensation: [] },
    issues: issues.map(toIssue),
    people,
  };
}
