import { describe, expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { TEMPLATE_CODES, TEMPLATE_REVISION, TEMPLATES } from "@hris/shared";
import { PDFArray, PDFDocument, PDFRawStream, StandardFonts } from "pdf-lib";
import { type AppraisalPdfInput, buildAppraisalPdf, PDF_MARGIN } from "../appraisal-pdf.ts";

const input = (patch: Partial<AppraisalPdfInput> = {}): AppraisalPdfInput => {
  const template = patch.template ?? "G12";
  return {
    template,
    templateRevision: TEMPLATE_REVISION,
    companyName: "PT Uji __test",
    period: { year: 2026, semester: "S2" },
    revision: 1,
    approvedAt: new Date("2026-12-28T18:00:00.000Z"),
    employee: {
      name: "Karyawan Uji",
      number: "T-001",
      position: "Operator",
      grade: "Grade 2",
      department: "Produksi",
    },
    appraiser: { name: "Penilai Uji", position: "Foreman" },
    superior: { name: "Superior Uji", position: "Manajer" },
    scores: Object.fromEntries(TEMPLATES[template].criteria.map(({ code }) => [code, 3])),
    notes: "Catatan uji",
    developmentAreas: "Area uji",
    ...patch,
  };
};

const CP1252 = new TextDecoder("windows-1252");
/** Teks per halaman dengan posisi & lebar, dibaca balik dari content stream. */
async function read(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  const fonts = [
    await pdf.embedFont(StandardFonts.Helvetica),
    await pdf.embedFont(StandardFonts.HelveticaBold),
  ] as const;
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    const source = refs
      .map((ref) => {
        const stream = ref && pdf.context.lookup(ref);
        if (!(stream instanceof PDFRawStream)) throw new Error("content stream tidak terbaca");
        return inflateSync(stream.contents).toString("latin1");
      })
      .join("\n");
    const texts = [
      ...source.matchAll(/\/(\S+) ([\d.]+) Tf[\s\S]*?1 0 0 1 (\S+) (\S+) Tm\s*<([0-9A-F]*)> Tj/g),
    ].map(([, name = "", size, x, y, hex = ""]) => {
      const text = CP1252.decode(Buffer.from(hex, "hex"));
      const font = name.includes("Bold") ? fonts[1] : fonts[0];
      const width = [...text].reduce((sum, c) => sum + font.widthOfTextAtSize(c, Number(size)), 0);
      return { text, x: Number(x), y: Number(y), right: Number(x) + width };
    });
    return { texts, all: texts.map(({ text }) => text).join(" ") };
  });
}
type Pages = Awaited<ReturnType<typeof read>>;
const joined = (pages: Pages) => pages.map(({ all }) => all).join(" ");
function expectInside(pages: Pages) {
  for (const { texts } of pages) {
    expect(texts.length).toBeGreaterThan(0);
    for (const { x, y, right } of texts) {
      expect(x).toBeGreaterThanOrEqual(PDF_MARGIN - 0.01);
      expect(right).toBeLessThanOrEqual(595.28 - PDF_MARGIN + 0.01);
      expect(y).toBeGreaterThanOrEqual(30);
      expect(y).toBeLessThan(841.89 - PDF_MARGIN);
    }
  }
}

describe("PDF RDA-FRM-HMC-06", () => {
  test.each([
    ["G12", "33 / 44", "75,00%", "Good"],
    ["G3", "39 / 52", "75,00%", "Good"],
  ] as const)(
    "%s: kepala, identitas, kriteria, hasil, tanda tangan",
    async (template, total, percent, rating) => {
      const bytes = await buildAppraisalPdf(input({ template }));
      expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
      const pages = await read(bytes);
      const text = joined(pages);
      for (const part of [
        TEMPLATE_REVISION,
        TEMPLATES[template].label,
        "PT Uji __test",
        "Juli s/d Desember 2026",
        "Karyawan Uji",
        "Penilai Uji",
        "Superior Uji",
        total,
        percent,
        rating,
        "Catatan uji",
        "Area uji",
        // 18.00 UTC = 29 Desember di Jakarta.
        "Disetujui secara elektronik pada 29 Desember 2026",
        ...TEMPLATES[template].bands.map(({ min, max }) => `${min} - ${max}`),
      ]) {
        expect(text).toContain(part);
      }
      for (const { title, descriptors } of TEMPLATES[template].criteria) {
        for (const words of [title, ...descriptors]) expect(text).toContain(words);
      }
      expect(text).not.toContain("Revisi ke-");
      expectInside(pages);
    },
  );

  test("revisi > 1 ditulis", async () => {
    expect(joined(await read(await buildAppraisalPdf(input({ revision: 3 }))))).toContain(
      "Revisi ke-3",
    );
  });

  test("teks panjang tanpa spasi, banyak baris, dan nama panjang: utuh, di dalam halaman", async () => {
    const solid = "Wm".repeat(2000);
    const lines = Array.from({ length: 300 }, (_, i) => `baris${i}`).join("\n");
    const pages = await read(
      await buildAppraisalPdf(
        input({
          template: "G3",
          companyName: "PT ".concat("Panjang".repeat(20)),
          employee: {
            name: "N".repeat(150),
            number: "9".repeat(50),
            position: "Jabatan ".repeat(12),
            grade: "G".repeat(100),
            department: "D".repeat(100),
          },
          notes: solid,
          developmentAreas: lines,
        }),
      ),
    );
    expectInside(pages);
    const all = pages.flatMap(({ texts }) => texts.map(({ text }) => text));
    expect(all.filter((t) => /^[Wm]+$/.test(t)).join("")).toBe(solid);
    expect(all.filter((t) => /^baris\d+$/.test(t))).toEqual(lines.split("\n"));
    expect(joined(pages)).toContain("Catatan (lanjutan)");
    expect(joined(pages)).toContain("Superior Uji");
  });

  test("emoji, aksara lain, karakter kontrol, dan seluruh rentang BMP tidak membuat error", async () => {
    const every = Array.from({ length: 0x3000 }, (_, i) => String.fromCodePoint(i)).join("");
    const text = joined(
      await read(
        await buildAppraisalPdf(
          input({
            notes: `Bagus 👍🏽 “rapi” – 100€ • 漢字\u0000\ttab\r\nbaris\u200Bdua \uD800`,
            developmentAreas: every,
          }),
        ),
      ),
    );
    expect(text).toContain("“rapi” – 100€ • ??");
    expect(text).toContain("barisdua");
  });

  test("teks kosong ditulis '-'; ribuan baris kosong tidak menambah halaman", async () => {
    const plain = await read(await buildAppraisalPdf(input({ notes: "", developmentAreas: " " })));
    const blank = await read(
      await buildAppraisalPdf(input({ notes: "\n".repeat(4000), developmentAreas: "a\n\n\n\nb" })),
    );
    expect(blank.length).toBe(plain.length);
  });

  test("semua templat punya PDF", async () => {
    for (const template of TEMPLATE_CODES) {
      expect((await buildAppraisalPdf(input({ template }))).length).toBeGreaterThan(1000);
    }
  });
});
