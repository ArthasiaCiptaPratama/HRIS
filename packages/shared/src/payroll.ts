import { z } from "zod";
import type { PayrollPeriodStatus } from "./enums.ts";

// Slip gaji jalur impor (E1, PAY-D1–D12, PAY-D21–D24). Rumus lengkap: docs/features/payroll/rumus.md.
// Satu skema dengan jalur hitung Fase 8 (PAY-D24): komponen disimpan sebagai `payslip_items` (kode + kelompok).

export const PAYSLIP_ITEM_GROUPS = ["EARNING", "DEDUCTION", "BENEFIT", "COMPENSATION"] as const;
export type PayslipItemGroup = (typeof PAYSLIP_ITEM_GROUPS)[number];

/**
 * 14 komponen slip = kolom tetap template pengguna (PAY-D3) + Rapel & Pinjaman Karyawan dari laporan payroll finance
 * (PAY-D31). Urutan = urutan tampil di template.
 */
export const PAYSLIP_COMPONENTS = [
  { code: "BASIC_SALARY", group: "EARNING", label: "Gaji Pokok" },
  { code: "FIXED_ALLOWANCE_FUNCTIONAL", group: "EARNING", label: "Tunjangan Tetap Fungsional" },
  {
    code: "FIXED_ALLOWANCE_MEAL_TRANSPORT",
    group: "EARNING",
    label: "Tunjangan Tetap Makan & Transport",
  },
  { code: "ARREARS", group: "EARNING", label: "Rapel" },
  { code: "BPJS_HEALTH_EMPLOYEE", group: "DEDUCTION", label: "BPJS Kesehatan (Employee)" },
  {
    code: "BPJS_PENSION_EMPLOYEE",
    group: "DEDUCTION",
    label: "BPJS Ketenagakerjaan Pensiun (Employee)",
  },
  { code: "BPJS_JHT_EMPLOYEE", group: "DEDUCTION", label: "BPJS Ketenagakerjaan JHT (Employee)" },
  { code: "PPH21", group: "DEDUCTION", label: "PPh 21" },
  { code: "EMPLOYEE_LOAN", group: "DEDUCTION", label: "Pinjaman Karyawan" },
  { code: "BPJS_JHT_COMPANY", group: "BENEFIT", label: "BPJS Ketenagakerjaan JHT (Company)" },
  { code: "BPJS_JKK_COMPANY", group: "BENEFIT", label: "BPJS Ketenagakerjaan JKK (Company)" },
  { code: "BPJS_JKM_COMPANY", group: "BENEFIT", label: "BPJS Ketenagakerjaan JKM (Company)" },
  {
    code: "BPJS_PENSION_COMPANY",
    group: "BENEFIT",
    label: "BPJS Ketenagakerjaan Pensiun (Company)",
  },
  { code: "BPJS_HEALTH_COMPANY", group: "BENEFIT", label: "BPJS Kesehatan (Company)" },
] as const satisfies readonly { code: string; group: PayslipItemGroup; label: string }[];

/**
 * Judul kolom lama yang masih diterima saat mengunggah tabel massal yang diunduh sebelum label diganti
 * ("Pension" → "Pensiun", PAY-D36). Kode komponen tidak berubah.
 */
export const PAYSLIP_LABEL_ALIASES: Partial<Record<PayslipComponentCode, readonly string[]>> = {
  BPJS_PENSION_EMPLOYEE: ["BPJS Ketenagakerjaan Pension (Employee)"],
  BPJS_PENSION_COMPANY: ["BPJS Ketenagakerjaan Pension (Company)"],
};

/**
 * Kompensasi (sheet kedua, PAY-D6). `sign` = tanda di total bersih (PAY-D21, rumus A5). Cicilan kasbon tidak lagi di
 * sini: potongan pinjaman masuk Deduction "Pinjaman Karyawan" supaya tidak dobel (PAY-D31).
 */
export const COMPENSATION_COMPONENTS = [
  { code: "OVERTIME", label: "Lembur", sign: 1 },
  { code: "THR", label: "THR", sign: 1 },
  { code: "BONUS", label: "Bonus", sign: 1 },
  { code: "ATTENDANCE_DEDUCTION", label: "Potongan Absen", sign: -1 },
] as const satisfies readonly { code: string; label: string; sign: 1 | -1 }[];

export type PayslipComponentCode = (typeof PAYSLIP_COMPONENTS)[number]["code"];
export type CompensationCode = (typeof COMPENSATION_COMPONENTS)[number]["code"];
export const PAYSLIP_COMPONENT_CODES = PAYSLIP_COMPONENTS.map(
  (c) => c.code,
) as PayslipComponentCode[];
export const COMPENSATION_CODES = COMPENSATION_COMPONENTS.map((c) => c.code) as CompensationCode[];

/** Catatan kaki template (Benefits* di luar THP). */
export const PAYSLIP_BENEFIT_NOTE =
  "* the benefits that entitled for employee were not included in employee's take home pay";

/** Skema gaji per slip (PAY-D33): Nett = PPh 21 & BPJS karyawan ditanggung perusahaan. */
export const SALARY_SCHEMES = ["GROSS", "NETT"] as const;
export type SalaryScheme = (typeof SALARY_SCHEMES)[number];
export const SALARY_SCHEME_LABELS: Record<SalaryScheme, string> = { GROSS: "Gross", NETT: "Nett" };
/** Catatan kecil di bawah Deduction untuk slip Nett (layar & PDF); Gross tanpa catatan. */
export const SALARY_SCHEME_NETT_NOTE =
  "Skema gaji: Nett — PPh 21 & BPJS karyawan ditanggung perusahaan";

/** Nama sheet & kolom tetap tabel massal (PAY-D7). */
export const PAYSLIP_IMPORT_SHEETS = { slip: "Slip", compensation: "Kompensasi" } as const;
export const PAYSLIP_IMPORT_KEY_COLUMNS = ["NIP", "Nama"] as const;

// ── Uang: string desimal ≤ 2 angka di belakang koma, dihitung sebagai sen (bigint) — tanpa float (PROMPT §4) ──

/** Maks 13 digit sebelum koma = Decimal(15,2). */
export const MONEY_PATTERN = /^\d{1,13}(\.\d{1,2})?$/;

/** Sen (bigint) dari string uang yang sudah lolos `MONEY_PATTERN`. */
export function toCents(value: string): bigint {
  const [whole, frac = ""] = value.split(".");
  return BigInt(whole ?? "0") * 100n + BigInt(frac.padEnd(2, "0"));
}

/** String uang 2 desimal (boleh negatif) dari sen. */
export function fromCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const text = `${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
  return negative ? `-${text}` : text;
}

/**
 * Sel impor → string uang. Kosong/null = "0" (PAY-D7). Angka Excel boleh number. Koma desimal Indonesia tidak
 * diterima (ambigu dengan pemisah ribuan) → pengguna mengisi angka polos.
 */
export const importMoneySchema = z
  .union([z.string(), z.number(), z.null(), z.undefined()])
  .transform((value, ctx) => {
    if (value === null || value === undefined) return "0";
    const text = typeof value === "number" ? numberToText(value) : value.trim();
    if (text === "") return "0";
    if (!MONEY_PATTERN.test(text)) {
      ctx.addIssue({
        code: "custom",
        message: "Harus angka ≥ 0, maksimal 2 angka di belakang titik desimal",
      });
      return z.NEVER;
    }
    return text;
  });

function numberToText(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "invalid";
  // Angka Excel (float) dibulatkan ke 2 desimal hanya untuk mengubah ke teks; nilai > 2 desimal ditolak.
  const fixed = value.toFixed(2);
  return Math.abs(Number(fixed) - value) > 1e-9 ? "invalid" : fixed.replace(/\.00$/, "");
}

/**
 * Angka laporan payroll finance (PAY-D30, PAY-D35): sel boleh berpecahan > 2 desimal (rumus prorata) → dibulatkan ke
 * sen, setengah ke atas, lewat teks desimal (tanpa aritmetika float). Kosong = "0"; negatif/teks ditolak.
 */
export const reportMoneySchema = z
  .union([z.string(), z.number(), z.null(), z.undefined()])
  .transform((value, ctx) => {
    if (value === null || value === undefined) return "0";
    const text = typeof value === "number" ? numberToPlain(value) : value.trim();
    if (text === "") return "0";
    const rounded = /^\d{1,13}(\.\d+)?$/.test(text) ? roundTextToCents(text) : null;
    if (!rounded || !MONEY_PATTERN.test(rounded)) {
      ctx.addIssue({ code: "custom", message: "Harus angka ≥ 0" });
      return z.NEVER;
    }
    return rounded;
  });

/** Angka JS → teks desimal biasa (tanpa notasi e), 15 digit bermakna = presisi aman double. */
function numberToPlain(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "invalid";
  const text = value.toPrecision(15);
  if (!/e/i.test(text)) return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
  return value.toFixed(10).replace(/\.?0+$/, "");
}

/** "123.455" → "123.46" (setengah ke atas). Input sudah lolos pola digit[.digit+]. */
function roundTextToCents(text: string): string {
  const [whole = "0", frac = ""] = text.split(".");
  const cents = BigInt(whole) * 100n + BigInt(frac.slice(0, 2).padEnd(2, "0"));
  const up = (frac[2] ?? "0") >= "5" ? 1n : 0n;
  return fromCents(cents + up);
}

export interface PayslipTotals {
  totalEarnings: string;
  totalDeductions: string;
  takeHomePay: string;
  totalBenefits: string;
  compensationNet: string;
}

/** Rumus A1–A5 (docs/features/payroll/rumus.md). `values` = kode komponen → string uang. */
export function computePayslipTotals(values: Partial<Record<string, string>>): PayslipTotals {
  const sum = (group: PayslipItemGroup) =>
    PAYSLIP_COMPONENTS.filter((c) => c.group === group).reduce(
      (acc, c) => acc + toCents(values[c.code] ?? "0"),
      0n,
    );
  const earnings = sum("EARNING");
  const deductions = sum("DEDUCTION");
  const compensation = COMPENSATION_COMPONENTS.reduce(
    (acc, c) => acc + BigInt(c.sign) * toCents(values[c.code] ?? "0"),
    0n,
  );
  return {
    totalEarnings: fromCents(earnings),
    totalDeductions: fromCents(deductions),
    takeHomePay: fromCents(earnings - deductions),
    totalBenefits: fromCents(sum("BENEFIT")),
    compensationNet: fromCents(compensation),
  };
}

/** Toleransi selisih pembulatan terhadap total di laporan payroll (PAY-D35): ≤ Rp1 = peringatan, lebih = masalah. */
export const REPORT_ROUNDING_TOLERANCE_CENTS = 100n;

export const REPORT_TOTAL_LABELS = { gross: "Upah Gross", nett: "Upah Nett", thp: "THP" } as const;
export type ReportTotalKey = keyof typeof REPORT_TOTAL_LABELS;

/**
 * Rumus A12 (rumus.md): hitung ulang total laporan payroll dari komponen yang sudah dibulatkan ke sen lalu bandingkan
 * dengan nilai di file (juga dibulatkan ke sen). `values` & `reported` = string uang hasil `reportMoneySchema`.
 * Gross = Σ Earnings; Nett = Gross − (BPJS Kes + JHT + JP + PPh 21); THP = Nett − Pinjaman Karyawan (= THP slip A3).
 */
export function checkReportTotals(
  values: Partial<Record<string, string>>,
  reported: Record<ReportTotalKey, string>,
): { key: ReportTotalKey; kind: "rounding" | "mismatch" }[] {
  const c = (code: string) => toCents(values[code] ?? "0");
  const earnings = PAYSLIP_COMPONENTS.filter((x) => x.group === "EARNING").reduce(
    (acc, x) => acc + c(x.code),
    0n,
  );
  const statutory = PAYSLIP_COMPONENTS.filter(
    (x) => x.group === "DEDUCTION" && x.code !== "EMPLOYEE_LOAN",
  ).reduce((acc, x) => acc + c(x.code), 0n);
  const computed: Record<ReportTotalKey, bigint> = {
    gross: earnings,
    nett: earnings - statutory,
    thp: earnings - statutory - c("EMPLOYEE_LOAN"),
  };
  return (Object.keys(REPORT_TOTAL_LABELS) as ReportTotalKey[]).flatMap((key) => {
    const diff = computed[key] - toCents(reported[key]);
    const abs = diff < 0n ? -diff : diff;
    if (abs === 0n) return [];
    return [
      { key, kind: abs <= REPORT_ROUNDING_TOLERANCE_CENTS ? "rounding" : "mismatch" } as const,
    ];
  });
}

/**
 * PAY-D32: bagian Benefits* / Kompensasi hanya tampil (layar & PDF) bila ada komponen bernilai ≠ 0 — laporan payroll
 * finance tidak memuat keduanya. Earnings/Deduction/THP selalu tampil.
 */
export function payslipVisibleSections(
  items: readonly { componentCode: string; amount: string }[],
): {
  benefits: boolean;
  compensation: boolean;
} {
  const nonZero = new Set(
    items.filter((i) => toCents(i.amount.replace(/^-/, "")) !== 0n).map((i) => i.componentCode),
  );
  return {
    benefits: PAYSLIP_COMPONENTS.some((c) => c.group === "BENEFIT" && nonZero.has(c.code)),
    compensation: COMPENSATION_COMPONENTS.some((c) => nonZero.has(c.code)),
  };
}

/** Sandi PDF slip = tanggal lahir DDMMYYYY (PAY-D5). `birthDate` = "YYYY-MM-DD"; kosong → null (PAY-D11). */
export function payslipPdfPassword(birthDate: string | null | undefined): string | null {
  const match = birthDate ? /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate) : null;
  return match ? `${match[3]}${match[2]}${match[1]}` : null;
}

// ── Input API ──

export const PAYROLL_PERIOD_KINDS = ["REGULAR", "THR"] as const;
export const PAYROLL_PERIOD_SOURCES = ["IMPORT", "CALCULATED"] as const;
/** Status periode: `payrollPeriodStatusSchema` (enums.ts); jalur impor hanya DRAFT → PUBLISHED. */
export const PAYROLL_PERIOD_STATUS_LABELS: Record<PayrollPeriodStatus, string> = {
  DRAFT: "Draf",
  CALCULATED: "Dihitung",
  LOCKED: "Dikunci",
  PUBLISHED: "Terbit",
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal YYYY-MM-DD");

/** Periode slip impor = PT + bulan kalender (PAY-D23) + tanggal cut-off tampilan. */
export const payslipPeriodInputSchema = z.object({
  companyId: z.uuid(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Format bulan YYYY-MM"),
  cutoffDate: isoDate,
});
export type PayslipPeriodInput = z.infer<typeof payslipPeriodInputSchema>;

/** Format file impor (PAY-D30): tabel massal buatan sistem atau laporan payroll finance apa adanya. */
export const PAYSLIP_IMPORT_FORMATS = ["TEMPLATE", "PAYROLL_REPORT"] as const;
export type PayslipImportFormat = (typeof PAYSLIP_IMPORT_FORMATS)[number];
/**
 * PAY-D38: jenis masalah/peringatan impor untuk pengelompokan di pratinjau. Penyebab NIP di luar daftar periode
 * dibedakan; `NOT_IN_PERIOD` = pesan generik (karyawan tersembunyi dari aktor, IAM-D3). `OTHER` = kelompok per pesan.
 */
export const PAYSLIP_IMPORT_ISSUE_CODES = [
  "OTHER",
  "NIP_UNKNOWN",
  "NOT_IN_PERIOD",
  "NOT_APPROVED",
  "OTHER_COMPANY",
  "ENDED_BEFORE",
  "JOINED_AFTER",
  "ROUNDING",
  "ACCOUNT_LEADING_ZERO",
  "ACCOUNT_DIFFERENT",
  "ACCOUNT_MISSING",
  "ACCOUNT_LENGTH",
] as const;
export type PayslipImportIssueCode = (typeof PAYSLIP_IMPORT_ISSUE_CODES)[number];
/** Nomor rekening sama bila angka 0 di depan diabaikan (mis. hilang saat data HRIS diimpor sebagai angka). */
export function sameAccountIgnoringLeadingZeros(a: string, b: string): boolean {
  const strip = (v: string) => v.replace(/\D/g, "").replace(/^0+/, "");
  return a !== b && strip(a) !== "" && strip(a) === strip(b);
}

/**
 * Data tambahan baris laporan payroll (PAY-D30, PAY-D34): total di file (dicek ulang sistem), skema gaji, nomor
 * rekening (hanya dibandingkan dengan data sistem, tidak disimpan) dan keterangan perubahan (alasan revisi bawaan).
 */
export const payslipReportRowSchema = z.object({
  gross: z.union([z.string(), z.number(), z.null()]),
  nett: z.union([z.string(), z.number(), z.null()]),
  thp: z.union([z.string(), z.number(), z.null()]),
  scheme: z.enum(SALARY_SCHEMES).nullable(),
  accountNumber: z.string().trim().max(60).nullable(),
  changeNote: z.string().trim().max(300).nullable(),
});
export type PayslipReportRow = z.infer<typeof payslipReportRowSchema>;

/** Satu baris tabel massal yang sudah dibaca web (nomor baris Excel untuk pesan galat). */
export const payslipImportRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  employeeNumber: z.string().trim().min(1).max(50),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  /** Hanya format `PAYROLL_REPORT`. */
  report: payslipReportRowSchema.optional(),
});
export type PayslipImportRow = z.infer<typeof payslipImportRowSchema>;

export const payslipImportInputSchema = z.object({
  format: z.enum(PAYSLIP_IMPORT_FORMATS).default("TEMPLATE"),
  slip: z.array(payslipImportRowSchema).max(5000),
  compensation: z.array(payslipImportRowSchema).max(5000),
  /**
   * Wajib saat periode sudah terbit (Revisi n, PAY-D4) untuk baris berubah yang tidak punya "Keterangan Perubahan"
   * sendiri (PAY-D34).
   */
  revisionReason: z.string().trim().min(5).max(300).optional(),
});
export type PayslipImportInput = z.infer<typeof payslipImportInputSchema>;

/** Ubah satu karyawan (draf atau Revisi n). Kode tak dikenal ditolak di API. */
export const payslipEditInputSchema = z.object({
  values: z.record(z.string(), importMoneySchema),
  revisionReason: z.string().trim().min(5).max(300).optional(),
});
export type PayslipEditInput = z.infer<typeof payslipEditInputSchema>;
