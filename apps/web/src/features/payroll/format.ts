import { MONTHS } from "@/components/ui/calendar";

// Nominal API = string desimal "1234567.89". Format tanpa melewati `number` (PROMPT §4) supaya
// tepat sampai batas Decimal(15,2); tampil seperti uang lain di app (PROMPT §7): "Rp 1.234.567".
const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
export function formatMoney(value: string): string {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = "00"] = (negative ? value.slice(1) : value).split(".");
  const cents = fraction.padEnd(2, "0");
  return `${negative ? "-" : ""}Rp ${rupiah.format(BigInt(whole))}${cents === "00" ? "" : `,${cents}`}`;
}
export const isZeroMoney = (value: string) => /^-?0+(\.0+)?$/.test(value);

/** Jumlah nominal "-123.45" tanpa float: dihitung dalam sen memakai bigint. */
export function sumMoney(values: readonly string[]): string {
  const cents = values.reduce((acc, v) => acc + BigInt(v.replace(".", "")), 0n);
  const negative = cents < 0n;
  const abs = (negative ? -cents : cents).toString().padStart(3, "0");
  return `${negative ? "-" : ""}${abs.slice(0, -2)}.${abs.slice(-2)}`;
}

/** "2026-09-01" → "September 2026" (nama bulan tetap Indonesia, tanpa zona waktu). */
export function formatMonth(value: string): string {
  const [year, month] = value.split("-");
  return `${MONTHS[Number(month) - 1] ?? ""} ${year}`;
}
/** "2026-09-25" → "25 September 2026". */
export function formatDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ""} ${year}`;
}

/**
 * Angka gaya template slip (`#,##0;(#,##0);-`, total `"Rp" #,##0`): titik ribuan, tanpa desimal kecuali ada sen,
 * nol = "-", negatif dalam kurung. Sama dengan `formatPayslipMoney` di PDF (api).
 */
export function formatTemplateMoney(value: string, rp = false): string {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = "00"] = (negative ? value.slice(1) : value).split(".");
  const cents = fraction.padEnd(2, "0");
  if (/^0*$/.test(whole) && cents === "00") return "-";
  const body = `${rupiah.format(BigInt(whole || "0"))}${cents === "00" ? "" : `,${cents}`}`;
  const text = rp ? `Rp ${body}` : body;
  return negative ? `(${text})` : text;
}
