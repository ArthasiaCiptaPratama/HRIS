// Nama hari/bulan Indonesia tetap (tidak bergantung ICU runtime), dan tanggal kalender biasa
// `YYYY-MM-DD` <-> Date lokal tanpa pergeseran zona waktu. Sengaja terpisah dari `components/ui/calendar`
// supaya modul yang hanya butuh nama bulan (mis. format slip di Beranda portal) tidak ikut memuat
// react-day-picker (muat dingin beberapa detik; flake test web 2026-12-04).
const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
export const MONTHS = [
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
] as const;

/** Header kolom: Sen, Sel, Rab, Kam, Jum, Sab, Min. */
export const weekdayShort = (date: Date): string => (DAYS[date.getDay()] ?? "").slice(0, 3);

/** "Senin, 24 November 2026" (label aksesibel sel kalender). */
export const dayLabel = (d: Date): string =>
  `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** "Senin, 24 Nov 2026" (teks tombol pemicu). */
export const dayLabelShort = (d: Date): string =>
  `${DAYS[d.getDay()]}, ${d.getDate()} ${(MONTHS[d.getMonth()] ?? "").slice(0, 3)} ${d.getFullYear()}`;

const pad = (n: number) => String(n).padStart(2, "0");

export const toIso = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** `YYYY-MM-DD` -> Date lokal tengah malam; undefined bila kosong/tidak valid. */
export function fromIso(iso: string | undefined): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return toIso(d) === iso ? d : undefined;
}

export const addDaysLocal = (d: Date, n: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
