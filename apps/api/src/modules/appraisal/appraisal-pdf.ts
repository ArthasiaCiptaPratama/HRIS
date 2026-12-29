import {
  APPRAISAL_RATING_LABELS,
  type AppraisalSemester,
  computeResult,
  periodLabel,
  type Scores,
  TEMPLATES,
  type TemplateCode,
} from "@hris/shared";
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import { BRAND_LOGO_PNG_BASE64 } from "../../core/brand-logo.ts";

// Rancangan PK §10: formulir RDA-FRM-HMC-06, dibuat saat diminta dan tidak disimpan. Fungsi murni.
// Susunan mengikuti §10 dan teks templat @hris/shared; belum dicocokkan dengan scan formulir kertas.

export interface AppraisalPdfInput {
  template: TemplateCode;
  templateRevision: string;
  companyName: string;
  period: { year: number; semester: AppraisalSemester };
  revision: number;
  approvedAt: Date | null;
  employee: { name: string; number: string; position: string; grade: string; department: string };
  appraiser: { name: string; position: string };
  superior: { name: string; position: string };
  scores: Scores;
  notes: string;
  developmentAreas: string;
}

const A4: [number, number] = [595.28, 841.89];
export const PDF_MARGIN = 36;
const LEFT = PDF_MARGIN;
const WIDTH = A4[0] - 2 * PDF_MARGIN;
const TOP = A4[1] - PDF_MARGIN;
const BOTTOM = 52;
const PAD = 3;
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.4, 0.4, 0.4);
const LINE = rgb(0.55, 0.55, 0.55);
const HEAD = rgb(0.9, 0.92, 0.95);
const PICKED = rgb(0.82, 0.88, 0.96);

const JAKARTA_DATE = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "long",
  timeZone: "Asia/Jakarta",
});

/** Font standar PDF hanya WinAnsi (cp1252); karakter lain (emoji, aksara lain) menjadi "?". */
function safe(text: string): string {
  return (
    text
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(/[^\S\n]/g, " ")
      // Penyambung emoji dan karakter lebar nol: tidak terlihat, jadi dibuang.
      .replace(/\p{Cf}|\p{Variation_Selector}/gu, "")
      .replace(/[^\n\x20-\x7E¡-ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu, "?")
  );
}

/** Lebar per karakter tanpa kerning, sama dengan yang digambar `drawText`. */
function measurer(font: PDFFont) {
  const cache = new Map<string, number>();
  return (text: string, size: number) => {
    let width = 0;
    for (const char of text) {
      let w = cache.get(char);
      if (w === undefined) {
        w = font.widthOfTextAtSize(char, 1);
        cache.set(char, w);
      }
      width += w;
    }
    return width * size;
  };
}
type Face = { font: PDFFont; measure: ReturnType<typeof measurer> };

/** Bungkus per kata; kata yang lebih lebar dari kolom dipotong per karakter, tidak pernah keluar batas. */
function wrap(text: string, { measure }: Face, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of safe(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ").filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      let used = 0;
      for (const char of word) {
        const w = measure(char, size);
        if (line && used + w > width) {
          lines.push(line);
          line = "";
          used = 0;
        }
        line += char;
        used += w;
      }
    }
    lines.push(line);
  }
  return lines;
}

interface Cell {
  text: string;
  width: number;
  bold?: boolean;
  size?: number;
  align?: "center";
  fill?: ReturnType<typeof rgb>;
  /** Tanda centang di bawah teks (tingkat/predikat terpilih). */
  checked?: boolean;
}

export async function buildAppraisalPdf(input: AppraisalPdfInput): Promise<Uint8Array> {
  const template = TEMPLATES[input.template];
  const result = computeResult(input.template, input.scores);
  const period = periodLabel(input.period);
  const pdf = await PDFDocument.create();
  pdf.setTitle(safe(`Penilaian Kinerja ${input.employee.number} ${period}`));
  pdf.setCreator("Akselerasi Arthasia HRIS");
  const face = async (name: StandardFonts): Promise<Face> => {
    const font = await pdf.embedFont(name);
    return { font, measure: measurer(font) };
  };
  const regular = await face(StandardFonts.Helvetica);
  const bold = await face(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(BRAND_LOGO_PNG_BASE64, "base64"));

  let page = pdf.addPage(A4);
  const pages: PDFPage[] = [page];
  let y = TOP;
  const newPage = () => {
    page = pdf.addPage(A4);
    pages.push(page);
    y = TOP;
  };
  /** Pindah halaman bila `height` tidak muat; `onBreak` menggambar ulang kepala tabel/judul. */
  const ensure = (height: number, onBreak?: () => void) => {
    if (y - height >= BOTTOM) return;
    newPage();
    onBreak?.();
  };
  const draw = (line: string, x: number, at: number, size: number, f: Face, color = INK) =>
    page.drawText(line, { x, y: at, size, font: f.font, color });
  const check = (x: number, at: number) => {
    const mark = { thickness: 1.4, color: INK };
    page.drawLine({ start: { x, y: at + 3 }, end: { x: x + 2.5, y: at }, ...mark });
    page.drawLine({ start: { x: x + 2.5, y: at }, end: { x: x + 7.5, y: at + 7 }, ...mark });
  };

  const lineHeight = (size: number) => size * 1.22;
  const layout = (cell: Cell) => {
    const size = cell.size ?? 8;
    const f = cell.bold ? bold : regular;
    const lines = wrap(cell.text, f, size, cell.width - 2 * PAD);
    return { cell, size, f, lines, height: lines.length * lineHeight(size) };
  };
  /** Satu baris tabel berbingkai; tinggi mengikuti sel terpanjang. */
  const row = (cells: Cell[], options: { x?: number; onBreak?: () => void } = {}) => {
    const laid = cells.map(layout);
    const height = Math.max(...laid.map((l) => l.height + (l.cell.checked ? 11 : 0))) + 2 * PAD + 1;
    ensure(height, options.onBreak);
    let x = options.x ?? LEFT;
    for (const { cell, size, f, lines } of laid) {
      page.drawRectangle({
        x,
        y: y - height,
        width: cell.width,
        height,
        borderColor: LINE,
        borderWidth: 0.6,
        ...(cell.fill ? { color: cell.fill } : {}),
      });
      for (const [i, line] of lines.entries()) {
        if (!line) continue;
        const indent = cell.align ? (cell.width - f.measure(line, size)) / 2 : PAD;
        draw(line, x + indent, y - PAD - size - i * lineHeight(size) + 1, size, f);
      }
      if (cell.checked) check(x + (cell.width - 8) / 2, y - height + PAD);
      x += cell.width;
    }
    y -= height;
  };

  // 1. Kepala: logo + PT | judul | no. dokumen.
  {
    const columns = [170, WIDTH - 340, 170] as const;
    const logoSize = 38;
    const company = wrap(
      input.companyName || "Akselerasi Arthasia",
      bold,
      9,
      columns[0] - logoSize - 16,
    );
    const height = Math.max(logoSize + 12, company.length * 11 + 12);
    let x = LEFT;
    for (const width of columns) {
      page.drawRectangle({ x, y: y - height, width, height, borderColor: LINE, borderWidth: 0.8 });
      x += width;
    }
    const middle = y - height / 2;
    page.drawImage(logo, {
      x: LEFT + 6,
      y: middle - logoSize / 2,
      width: logoSize,
      height: logoSize,
    });
    company.forEach((line, i) => {
      const at = middle + ((company.length - 1) * 11) / 2 - 3 - i * 11;
      draw(line, LEFT + logoSize + 11, at, 9, bold);
    });
    const titleX = LEFT + columns[0];
    for (const [text, size, f, at] of [
      ["PENILAIAN KINERJA", 12, bold, middle + 3],
      [safe(template.label), 9, regular, middle - 11],
    ] as const) {
      draw(text, titleX + (columns[1] - f.measure(text, size)) / 2, at, size, f);
    }
    const docX = titleX + columns[1] + 6;
    draw("No. dokumen", docX, middle + 5, 7, regular, MUTED);
    draw(safe(input.templateRevision), docX, middle - 6, 9, bold);
    y -= height + 10;
  }

  // 2. Identitas (snapshot).
  const label = 74;
  const value = WIDTH / 2 - label;
  const identity = [
    ["Nama", input.employee.name, "Periode", period],
    ["NIP", input.employee.number, "Penilai", input.appraiser.name],
    ["Jabatan", input.employee.position, "Jabatan Penilai", input.appraiser.position],
    ["Grade", input.employee.grade, "Superior", input.superior.name],
    ["Divisi", input.employee.department, "Jabatan Superior", input.superior.position],
  ] as const;
  for (const [k1, v1, k2, v2] of identity) {
    row([
      { text: k1, width: label, fill: HEAD },
      { text: v1, width: value, bold: true },
      { text: k2, width: label, fill: HEAD },
      { text: v2, width: value, bold: true },
    ]);
  }
  y -= 10;

  // 3. Kriteria: tingkat terpilih diarsir + dicentang.
  const no = 20;
  const title = 88;
  const scoreWidth = 34;
  const level = (WIDTH - no - title - scoreWidth) / 4;
  const criteriaHeader = () =>
    row(
      [
        { text: "No", width: no },
        { text: "Kriteria", width: title },
        ...["1", "2", "3", "4"].map((text) => ({ text, width: level })),
        { text: "Nilai", width: scoreWidth },
      ].map((cell) => ({ ...cell, bold: true, align: "center" as const, fill: HEAD })),
    );
  criteriaHeader();
  for (const [i, criterion] of template.criteria.entries()) {
    const score = input.scores[criterion.code];
    row(
      [
        { text: String(i + 1), width: no, align: "center" },
        { text: criterion.title, width: title, bold: true, size: 7.5 },
        ...criterion.descriptors.map((text, index): Cell => {
          const picked = score === index + 1;
          return {
            text,
            width: level,
            size: 7,
            checked: picked,
            ...(picked ? { fill: PICKED } : {}),
          };
        }),
        { text: String(score ?? "-"), width: scoreWidth, align: "center", bold: true, size: 11 },
      ],
      { onBreak: criteriaHeader },
    );
  }
  y -= 10;

  // 4. Hasil + batas predikat templat (tetap satu halaman).
  {
    ensure(110);
    const start = y;
    const half = (WIDTH - 14) / 2;
    const percent = result.percent.toFixed(2).replace(".", ",");
    const summary = [
      ["Total nilai", `${result.total} / ${result.max}`],
      ["Persentase", `${percent}%`],
      ["Predikat", result.rating ? APPRAISAL_RATING_LABELS[result.rating] : "-"],
    ] as const;
    row([{ text: "Hasil penilaian", width: half, bold: true, fill: HEAD }]);
    for (const [text, result] of summary) {
      row([
        { text, width: half / 2 },
        { text: result, width: half / 2, bold: true, size: 10 },
      ]);
    }
    const afterSummary = y;
    y = start;
    const x = LEFT + half + 14;
    row([{ text: "Batas predikat (total nilai)", width: half, bold: true, fill: HEAD }], { x });
    for (const band of template.bands) {
      const picked = band.rating === result.rating;
      const fill = picked ? { fill: PICKED } : {};
      const at = y;
      row(
        [
          { text: APPRAISAL_RATING_LABELS[band.rating], width: half / 2, bold: picked, ...fill },
          { text: `${band.min} - ${band.max}`, width: half / 2, bold: picked, ...fill },
        ],
        { x },
      );
      if (picked) check(x + half - 14, at - 12);
    }
    y = Math.min(y, afterSummary) - 10;
  }

  // 5. Teks bebas: boleh melewati beberapa halaman, tidak pernah dipotong.
  for (const [heading, text] of [
    ["Catatan", input.notes],
    ["Area Pengembangan", input.developmentAreas],
  ] as const) {
    const head = (suffix = "") =>
      row([{ text: heading + suffix, width: WIDTH, bold: true, fill: HEAD }]);
    ensure(40);
    head();
    y -= 3;
    // Deretan baris kosong diringkas supaya tidak menghasilkan halaman kosong.
    const body = safe(text)
      .replace(/ *\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    for (const line of wrap(body || "-", regular, 9, WIDTH - 2 * PAD)) {
      ensure(12, () => {
        head(" (lanjutan)");
        y -= 3;
      });
      if (line) draw(line, LEFT + PAD, y - 9, 9, regular);
      y -= 12;
    }
    y -= 8;
  }

  // 6. Tanda tangan (tetap satu halaman).
  {
    const columns = [
      ["Karyawan", input.employee.name, input.employee.position],
      ["Penilai", input.appraiser.name, input.appraiser.position],
      ["Superior", input.superior.name, input.superior.position],
    ] as const;
    const gap = 16;
    const width = (WIDTH - 2 * gap) / 3;
    const blocks = columns.map(([role, name, position]) => ({
      role,
      name: wrap(name, bold, 8.5, width),
      position: wrap(position, regular, 7.5, width),
    }));
    const tallest = Math.max(...blocks.map((b) => b.name.length * 10.5 + b.position.length * 9.5));
    ensure(92 + tallest);
    const status = [
      input.approvedAt
        ? `Disetujui secara elektronik pada ${JAKARTA_DATE.format(input.approvedAt)}`
        : "",
      input.revision > 1 ? `Revisi ke-${input.revision}` : "",
    ].filter(Boolean);
    if (status.length) draw(safe(status.join(" | ")), LEFT, y - 9, 8.5, regular);
    y -= 26;
    blocks.forEach(({ role, name, position }, i) => {
      const x = LEFT + i * (width + gap);
      draw(role, x, y, 9, regular);
      let at = y - 50;
      page.drawLine({
        start: { x, y: at },
        end: { x: x + width, y: at },
        thickness: 0.7,
        color: INK,
      });
      at -= 11;
      for (const line of name) {
        draw(line, x, at, 8.5, bold);
        at -= 10.5;
      }
      for (const line of position) {
        draw(line, x, at, 7.5, regular, MUTED);
        at -= 9.5;
      }
    });
  }

  pages.forEach((p, i) => {
    const line = `${input.templateRevision} | Dibuat oleh sistem Akselerasi Arthasia HRIS | hal. ${i + 1}/${pages.length}`;
    p.drawText(safe(line), { x: LEFT, y: 34, size: 7, font: regular.font, color: MUTED });
  });
  return pdf.save();
}
