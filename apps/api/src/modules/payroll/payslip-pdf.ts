import { PDFDocument, rgb, StandardFonts } from "@cantoo/pdf-lib";
import type { z } from "@hono/zod-openapi";
import { COMPENSATION_COMPONENTS, PAYSLIP_BENEFIT_NOTE, PAYSLIP_COMPONENTS } from "@hris/shared";
import type { mySlipSchema } from "./payroll.schema.ts";

type PdfInput = Omit<z.infer<typeof mySlipSchema>, "versions">;
/** Exact decimal formatting without converting money to a JS number. */
export function formatPayslipMoney(value: string) {
  const [whole = "0", fraction = "00"] = value.split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction.padEnd(2, "0")}`;
}
export async function buildPayslipPdf(slip: PdfInput, userPassword: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.12, 0.12);
  const text = (value: string, x: number, y: number, size = 9, strong = false, maxWidth = 500) => {
    const font = strong ? bold : regular;
    let safe = value.replace(/[^\x20-\x7e\xa0-\xff]/g, "-");
    while (font.widthOfTextAtSize(safe, size) > maxWidth && safe.length) safe = safe.slice(0, -1);
    page.drawText(safe, { x, y, size, font, color: ink });
  };
  const line = (y: number) =>
    page.drawLine({ start: { x: 32, y }, end: { x: 563, y }, thickness: 0.5, color: ink });
  const amount = (value: string, right: number, y: number, strong = false) => {
    const label = formatPayslipMoney(value);
    const font = strong ? bold : regular;
    text(label, right - font.widthOfTextAtSize(label, 9), y, 9, strong);
  };
  const values = new Map(slip.items.map((item) => [item.componentCode, item.amount]));
  text("CONFIDENTIAL", 444, 810, 12, true);
  text(slip.header.companyName, 32, 788, 13, true);
  text(
    `PAYSLIP / ${slip.period.periodStart.slice(0, 7)} / Version ${slip.version}`,
    32,
    768,
    11,
    true,
  );
  const headers = [
    ["Payroll CutOff", slip.period.cutoffDate],
    ["ID / Name", `${slip.header.employeeNumber ?? "-"} / ${slip.header.fullName}`],
    ["Job Position", slip.header.jobPosition],
    ["Organization", slip.header.organization],
    ["Grade / Level", slip.header.gradeLevel],
    ["PTKP", slip.header.ptkp ?? "-"],
    ["NPWP", slip.header.npwp ?? "-"],
    [
      "Bank / Account Number",
      `${slip.header.bankName ?? "-"} / ${slip.header.accountNumber ?? "-"}`,
    ],
  ];
  let y = 741;
  for (const [label, value] of headers) {
    text(label ?? "", 32, y);
    text(`: ${value}`, 165, y, 9, false, 395);
    y -= 17;
  }
  y -= 9;
  line(y);
  y -= 19;
  text("Earnings", 32, y, 11, true);
  text("Deduction", 305, y, 11, true);
  y -= 23;
  const earnings = PAYSLIP_COMPONENTS.filter((c) => c.group === "EARNING");
  const deductions = PAYSLIP_COMPONENTS.filter((c) => c.group === "DEDUCTION");
  for (let i = 0; i < Math.max(earnings.length, deductions.length); i++) {
    const e = earnings[i];
    const d = deductions[i];
    if (e) {
      text(e.label, 32, y, 8, false, 170);
      amount(values.get(e.code) ?? "0.00", 285, y);
    }
    if (d) {
      text(d.label, 305, y, 8, false, 172);
      amount(values.get(d.code) ?? "0.00", 563, y);
    }
    y -= 25;
  }
  text("Total in IDR", 32, y, 9, true);
  amount(slip.totalEarnings, 285, y, true);
  text("Total in IDR", 305, y, 9, true);
  amount(slip.totalDeductions, 563, y, true);
  y -= 23;
  line(y);
  y -= 22;
  text("TAKE HOME PAY", 32, y, 12, true);
  amount(slip.takeHomePay, 563, y, true);
  y -= 33;
  text("Benefits *", 32, y, 11, true);
  y -= 20;
  for (const c of PAYSLIP_COMPONENTS.filter((c) => c.group === "BENEFIT")) {
    text(c.label, 32, y, 8);
    amount(values.get(c.code) ?? "0.00", 563, y);
    y -= 17;
  }
  text(PAYSLIP_BENEFIT_NOTE, 32, y, 7);
  y -= 27;
  line(y);
  y -= 20;
  text("Kompensasi", 32, y, 11, true);
  y -= 20;
  for (const c of COMPENSATION_COMPONENTS) {
    text(c.label, 32, y, 9);
    amount(values.get(c.code) ?? "0.00", 563, y);
    y -= 17;
  }
  text("Total Bersih Kompensasi", 32, y, 9, true);
  amount(slip.compensationNet, 563, y, true);
  y -= 24;
  text(
    `Info pendukung: ${slip.overtimeHours.toLocaleString("id-ID")} jam lembur disetujui | ${slip.alphaDays} hari Alpha`,
    32,
    y,
    8,
  );
  await doc.encrypt({
    userPassword,
    ownerPassword: crypto.randomUUID(),
    permissions: { printing: "highResolution", modifying: false, copying: false },
  });
  return doc.save();
}
