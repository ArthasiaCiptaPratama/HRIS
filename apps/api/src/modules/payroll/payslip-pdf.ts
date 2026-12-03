import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "@cantoo/pdf-lib";
import type { z } from "@hono/zod-openapi";
import {
  COMPENSATION_COMPONENTS,
  PAYSLIP_BENEFIT_NOTE,
  PAYSLIP_COMPONENTS,
  payslipVisibleSections,
  SALARY_SCHEME_NETT_NOTE,
} from "@hris/shared";
import { BRAND_LOGO_PNG_BASE64 } from "../../core/brand-logo.ts";
import type { mySlipSchema } from "./payroll.schema.ts";

type PdfInput = Omit<z.infer<typeof mySlipSchema>, "versions" | "pdfAvailable">;

const MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];
/** "2026-06-01" → "Juni 2026": label "Periode" di kepala slip = bulan periode, bukan tanggal cut-off (PAY-D36). */
export function formatPayslipMonth(value: string) {
  const [y, m] = value.slice(0, 10).split("-");
  return `${MONTHS[Number(m) - 1] ?? ""} ${y}`;
}
/**
 * Angka gaya template (`#,##0;(#,##0);-` dan `"Rp" #,##0;…;-`): pemisah ribuan titik, tanpa desimal kecuali
 * ada sen, nol = "-". Tidak melewati `number` supaya tepat sampai batas Decimal(15,2).
 */
export function formatPayslipMoney(value: string, rp = false) {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = "00"] = (negative ? value.slice(1) : value).split(".");
  const cents = fraction.padEnd(2, "0");
  if (/^0*$/.test(whole) && cents === "00") return "-";
  const body = `${(whole.replace(/^0+(?=\d)/, "") || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${cents === "00" ? "" : `,${cents}`}`;
  const text = rp ? `Rp ${body}` : body;
  return negative ? `(${text})` : text;
}

// Grid = template `Template_Kosong_Slip_Gaji.xlsx` (sheet1) persis: pageSetup A4 potret skala 64%, margin kiri/kanan
// 0,25 in, atas 0,35 in; lebar kolom A–H 4·34·15·17·4·38·15·17 karakter (piksel Excel = w·7+5, 1 px = 0,75 pt);
// tinggi baris 19 pt, kecuali baris 2–3 dan 11–22 = 22 pt. Baris > 35 (Kompensasi, tambahan) = 19 pt.
// PAY-D36 (2026-12-02): satu baris kosong (5) disisipkan antara logo dan kepala, sehingga semua baris template ≥ 5
// bergeser +1 (kepala 6–9, kotak 11–22, THP 24, Benefits 27–35).
const PAGE: [number, number] = [595.28, 841.89];
const SCALE = 0.64;
const TOP = PAGE[1] - 25.2;
const WIDTHS = [4, 34, 15, 17, 4, 38, 15, 17].map((w) => (w * 7 + 5) * 0.75 * SCALE);
// PAY-D36: isi slip (kolom B–H; kolom A hanya spasi untuk logo) dipusatkan horizontal di halaman — celah kiri =
// celah kanan, seperti "Center on page: Horizontally" di Excel.
const MARGIN_X = (PAGE[0] - WIDTHS.slice(1).reduce((a, b) => a + b, 0)) / 2 - (WIDTHS[0] ?? 0);
const TALL = new Set([2, 3, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
const height = (r: number) => (TALL.has(r) ? 22 : 19) * SCALE;
const pt = (excelSize: number) => excelSize * SCALE;
const COL = "ABCDEFGH";
const left = (c: string) => MARGIN_X + WIDTHS.slice(0, COL.indexOf(c)).reduce((a, b) => a + b, 0);
const right = (c: string) => left(c) + (WIDTHS[COL.indexOf(c)] ?? 0);
const rowTop = (r: number) => {
  let y = TOP;
  for (let i = 1; i < r; i++) y -= height(i);
  return y;
};
const ink = rgb(0, 0, 0);
const GRAY = rgb(0xd9 / 255, 0xd9 / 255, 0xd9 / 255);
const YELLOW = rgb(1, 0xf2 / 255, 0);
const RED = rgb(1, 0, 0);
const MEDIUM = 1.5 * SCALE;
const THIN = 0.75 * SCALE;

interface Cell {
  from: string;
  to?: string;
  row: number;
  text: string;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  align?: "left" | "center" | "right";
  color?: ReturnType<typeof rgb>;
  font?: PDFFont;
  /** Jarak kanan tambahan (pt), mis. label Earnings sebelum kolom "Rp". */
  gap?: number;
  /** Boleh dibungkus dua baris bila terlalu panjang (nilai kepala). */
  wrap?: boolean;
  /** Teks berbagian dengan tebal berbeda (menggantikan `text` saat diisi). */
  parts?: { text: string; bold?: boolean }[];
}

function painter(page: PDFPage, fonts: Record<"regular" | "bold" | "italic", PDFFont>) {
  const safe = (value: string) => value.replace(/[^\x20-\x7e\xa0-\xff·]/g, "-");
  const cell = (c: Cell) => {
    const font = c.font ?? (c.bold ? fonts.bold : c.italic ? fonts.italic : fonts.regular);
    let size = c.size ?? pt(10);
    const x0 = left(c.from) + 2;
    const x1 = right(c.to ?? c.from) - 2.5 - (c.gap ?? 0);
    // Teks = kata-kata berfont masing-masing (mis. ID/Name: NIP biasa, nama tebal — PAY-D36).
    type Word = { text: string; font: PDFFont };
    const words: Word[] = (c.parts ?? [{ text: c.text }]).flatMap((part) =>
      safe(part.text)
        .split(" ")
        .filter(Boolean)
        .map((text) => ({ text, font: part.bold ? fonts.bold : font })),
    );
    // Kata berurutan dengan font sama digabung jadi satu run, supaya lebar & spasi sama persis dengan teks utuh.
    const runs = (line: Word[]) =>
      line.reduce<Word[]>((acc, w) => {
        const last = acc[acc.length - 1];
        if (last && last.font === w.font) last.text += ` ${w.text}`;
        else acc.push({ ...w });
        return acc;
      }, []);
    const space = (s: number) => fonts.regular.widthOfTextAtSize(" ", s);
    const width = (line: Word[], s: number) =>
      runs(line).reduce(
        (sum, r, i) => sum + r.font.widthOfTextAtSize(r.text, s) + (i ? space(s) : 0),
        0,
      );
    const fits = (line: Word[], s: number) => width(line, s) <= x1 - x0;
    const at = (line: Word[], s: number, y: number) => {
      const w = width(line, s);
      let x = c.align === "right" ? x1 - w : c.align === "center" ? (x0 + x1 - w) / 2 : x0;
      for (const r of runs(line)) {
        page.drawText(r.text, { x, y, size: s, font: r.font, color: c.color ?? ink });
        x += r.font.widthOfTextAtSize(r.text, s) + space(s);
      }
    };
    const mid = rowTop(c.row) - height(c.row) / 2;
    // Teks panjang dikecilkan dulu sampai ±5 pt. Masih terlalu panjang → dibungkus dua baris (nilai kepala seperti
    // "Unit · PT …", PAY-D36), baru dipotong bila tetap tidak muat — tidak pernah meluber ke sel lain.
    while (!fits(words, size) && size > pt(8)) size -= 0.25;
    if (!fits(words, size) && c.wrap) {
      for (let small = Math.min(size, pt(9)); small >= pt(7); small -= 0.25) {
        for (let i = words.length - 1; i > 0; i--) {
          const a = words.slice(0, i);
          const b = words.slice(i);
          if (fits(a, small) && fits(b, small)) {
            at(a, small, mid + small * 0.55 - small * 0.35);
            at(b, small, mid - small * 0.6 - small * 0.35);
            return;
          }
        }
      }
    }
    const shown = [...words];
    while (shown.length && !fits(shown, size)) {
      const last = shown[shown.length - 1] as Word;
      if (last.text.length > 1) shown[shown.length - 1] = { ...last, text: last.text.slice(0, -1) };
      else shown.pop();
    }
    at(shown, size, mid - size * 0.35);
  };
  const fill = (from: string, to: string, r1: number, r2: number, color: ReturnType<typeof rgb>) =>
    page.drawRectangle({
      x: left(from),
      y: rowTop(r2 + 1),
      width: right(to) - left(from),
      height: rowTop(r1) - rowTop(r2 + 1),
      color,
    });
  const hline = (from: string, to: string, y: number, thickness = MEDIUM) =>
    page.drawLine({ start: { x: left(from), y }, end: { x: right(to), y }, thickness, color: ink });
  const vline = (x: number, r1: number, r2: number) =>
    page.drawLine({
      start: { x, y: rowTop(r1) },
      end: { x, y: rowTop(r2 + 1) },
      thickness: MEDIUM,
      color: ink,
    });
  /** Kotak Earnings/Deduction: baris 10 (kepala abu-abu) s/d 21 (total abu-abu), garis medium. */
  const box = (from: string, to: string, r1: number, r2: number) => {
    hline(from, to, rowTop(r1));
    hline(from, to, rowTop(r2 + 1));
    vline(left(from), r1, r2);
    vline(right(to), r1, r2);
  };
  return { cell, fill, hline, box };
}

export async function buildPayslipPdf(slip: PdfInput, userPassword: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Slip Gaji ${slip.header.employeeNumber ?? ""}`.trim());
  const page = doc.addPage(PAGE);
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const { cell, fill, hline, box } = painter(page, fonts);
  const values = new Map<string, string>(
    slip.items.map((item) => [item.componentCode, item.amount]),
  );
  const amount = (code: string) => formatPayslipMoney(values.get(code) ?? "0.00");
  const h = slip.header;

  // Logo: anchor drawing1.xml (kolom A +242453 EMU, baris 1 → baris 5; 1 pt = 12700 EMU), rasio dijaga. Logo
  // berhenti di atas baris 5 supaya baris 5 kosong penuh (PAY-D36).
  const logo = await doc.embedPng(Buffer.from(BRAND_LOGO_PNG_BASE64, "base64"));
  const logoTop = rowTop(1);
  const logoBottom = rowTop(5);
  const logoH = logoTop - logoBottom;
  page.drawImage(logo, {
    x: left("A") + (242453 / 12700) * SCALE,
    y: logoBottom,
    width: (logoH * logo.width) / logo.height,
    height: logoH,
  });
  // F2:H2 CONFIDENTIAL (Arial tebal 12, merah, rata kanan). Penanda revisi kecil di bawahnya.
  cell({
    from: "F",
    to: "H",
    row: 2,
    text: "CONFIDENTIAL",
    bold: true,
    size: pt(12),
    align: "right",
    color: RED,
  });
  if (slip.version > 1)
    cell({
      from: "F",
      to: "H",
      row: 3,
      text: `Revisi ${slip.version - 1}`,
      size: pt(8),
      align: "right",
      color: rgb(0.35, 0.35, 0.35),
    });

  // Baris 6–9: kepala dua kolom; nilai di C:D dan G:H bergaris bawah tipis. "Periode" = bulan periode (PAY-D36).
  const head: [string, string, string, string][] = [
    ["Periode:", formatPayslipMonth(slip.period.periodStart), "Grade / Level:", h.gradeLevel],
    ["ID/Name:", `${h.employeeNumber ?? "-"} / ${h.fullName}`, "PTKP:", h.ptkp ?? "-"],
    ["Job Position:", h.jobPosition, "NPWP:", h.npwp ?? "-"],
    [
      "Organization:",
      `${h.organization} · ${h.companyName}`,
      "Bank / Account Number:",
      `${h.bankName ?? "-"} / ${h.accountNumber ?? "-"}`,
    ],
  ];
  head.forEach(([l1, v1, l2, v2], i) => {
    const row = 6 + i;
    cell({ from: "B", row, text: l1, bold: true });
    // ID/Name: NIP biasa, nama karyawan tebal (PAY-D36).
    const parts =
      i === 1
        ? [{ text: `${h.employeeNumber ?? "-"} /` }, { text: h.fullName, bold: true }]
        : undefined;
    cell({ from: "C", to: "D", row, text: v1, parts, wrap: true });
    hline("C", "D", rowTop(row + 1), THIN);
    cell({ from: "F", row, text: l2, bold: true });
    cell({ from: "G", to: "H", row, text: v2, wrap: true });
    hline("G", "H", rowTop(row + 1), THIN);
  });

  // Baris 11–22: kotak Earnings (B:D) dan Deduction (F:H), simetris: label | "Rp" (C/G) | nominal rata kanan (D/H),
  // termasuk Total in IDR (PAY-D36).
  fill("B", "D", 11, 11, GRAY);
  fill("F", "H", 11, 11, GRAY);
  fill("B", "D", 22, 22, GRAY);
  fill("F", "H", 22, 22, GRAY);
  box("B", "D", 11, 22);
  box("F", "H", 11, 22);
  cell({
    from: "B",
    to: "D",
    row: 11,
    text: "Earnings",
    bold: true,
    size: pt(11),
    align: "center",
  });
  cell({
    from: "F",
    to: "H",
    row: 11,
    text: "Deduction",
    bold: true,
    size: pt(11),
    align: "center",
  });
  const moneyRows = (
    group: "EARNING" | "DEDUCTION",
    [label, rp, value]: [string, string, string],
  ) =>
    PAYSLIP_COMPONENTS.filter((c) => c.group === group).forEach((c, i) => {
      // Label terpanjang Deduction (Pensiun) sudah mepet kolom F; jarak ekstra hanya untuk Earnings (kolom B lebih sempit).
      cell({
        from: label,
        row: 12 + i,
        text: c.label,
        size: pt(11),
        gap: group === "EARNING" ? 4 : 0,
      });
      cell({ from: rp, row: 12 + i, text: "Rp", size: pt(11) });
      cell({ from: value, row: 12 + i, text: amount(c.code), size: pt(11), align: "right" });
    });
  moneyRows("EARNING", ["B", "C", "D"]);
  moneyRows("DEDUCTION", ["F", "G", "H"]);
  const totalRow = ([label, rp, value]: [string, string, string], total: string) => {
    cell({ from: label, row: 22, text: "Total in IDR", bold: true, size: pt(11) });
    cell({ from: rp, row: 22, text: "Rp", bold: true, size: pt(11) });
    cell({
      from: value,
      row: 22,
      text: formatPayslipMoney(total),
      bold: true,
      size: pt(11),
      align: "right",
    });
  };
  totalRow(["B", "C", "D"], slip.totalEarnings);
  totalRow(["F", "G", "H"], slip.totalDeductions);

  // Baris 23 (PAY-D33): catatan kecil skema Nett di bawah kotak Deduction; Gross tanpa catatan.
  if (slip.salaryScheme === "NETT")
    cell({ from: "F", to: "H", row: 23, text: SALARY_SCHEME_NETT_NOTE, italic: true, size: pt(9) });

  // Baris 24: TAKE HOME PAY di bawah kolom Deduction; nilai H24 berlatar kuning.
  fill("H", "H", 24, 24, YELLOW);
  cell({
    from: "F",
    to: "G",
    row: 24,
    text: "TAKE HOME PAY",
    bold: true,
    size: pt(11),
    align: "right",
  });
  cell({
    from: "H",
    row: 24,
    text: formatPayslipMoney(slip.takeHomePay, true),
    bold: true,
    size: pt(11),
    align: "right",
  });

  // Baris 27–32: Benefits * (judul bergaris bawah, nilai rata tengah di D), catatan miring baris 35.
  const section = (title: string, row: number) => {
    cell({ from: "B", to: "D", row, text: title, bold: true });
    hline("B", "D", rowTop(row + 1));
  };
  // PAY-D32: bagian Benefits / Kompensasi tidak dicetak bila semua komponennya nol (mis. laporan payroll finance
  // tidak memuatnya); bila Benefits disembunyikan, Kompensasi naik ke baris 27.
  const visible = payslipVisibleSections(slip.items);
  const benefits = PAYSLIP_COMPONENTS.filter((c) => c.group === "BENEFIT");
  const showBenefits = visible.benefits;
  if (showBenefits) {
    section("Benefits *", 27);
    benefits.forEach((c, i) => {
      cell({ from: "B", to: "C", row: 28 + i, text: c.label, size: pt(11) });
      cell({ from: "D", row: 28 + i, text: amount(c.code), size: pt(11), align: "center" });
    });
    cell({ from: "B", to: "H", row: 35, text: PAYSLIP_BENEFIT_NOTE, italic: true, size: pt(9) });
  }
  if (!visible.compensation) return encrypt(doc, userPassword);

  // Tambahan di luar template (PAY-D6): Kompensasi dengan gaya bagian Benefits + info pendukung tanpa rupiah.
  const k = showBenefits ? 37 : 27;
  section("Kompensasi", k);
  COMPENSATION_COMPONENTS.forEach((c, i) => {
    cell({ from: "B", to: "C", row: k + 1 + i, text: c.label, size: pt(11) });
    cell({ from: "D", row: k + 1 + i, text: amount(c.code), size: pt(11), align: "center" });
  });
  const total = k + 1 + COMPENSATION_COMPONENTS.length;
  cell({
    from: "B",
    to: "C",
    row: total,
    text: "Total bersih Kompensasi",
    bold: true,
    size: pt(11),
  });
  cell({
    from: "D",
    row: total,
    text: formatPayslipMoney(slip.compensationNet, true),
    bold: true,
    size: pt(11),
    align: "center",
  });
  cell({
    from: "B",
    to: "H",
    row: total + 1,
    text: `${slip.overtimeHours.toLocaleString("id-ID")} jam lembur disetujui · ${slip.alphaDays} hari tidak hadir (Alpha) pada periode ini. Kompensasi tidak termasuk take home pay.`,
    italic: true,
    size: pt(9),
  });

  return encrypt(doc, userPassword);
}

async function encrypt(doc: PDFDocument, userPassword: string) {
  await doc.encrypt({
    userPassword,
    ownerPassword: crypto.randomUUID(),
    permissions: { printing: "highResolution", modifying: false, copying: false },
  });
  return doc.save();
}
