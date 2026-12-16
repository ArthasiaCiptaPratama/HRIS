import { type AppraisalRating, MAX_SCORE, TEMPLATES, type TemplateCode } from "./templates.ts";

// PK-D3/PK-D4: hitung total, persen, predikat. Semua fungsi murni (tanpa React/localStorage).

export type Scores = Readonly<Record<string, number | undefined>>;
export const APPRAISAL_SEMESTERS = ["S1", "S2"] as const;
export type AppraisalSemester = (typeof APPRAISAL_SEMESTERS)[number];

export const SEMESTER_LABELS: Record<AppraisalSemester, string> = {
  S1: "Januari s/d Juni",
  S2: "Juli s/d Desember",
};

export function maxScore(code: TemplateCode): number {
  return TEMPLATES[code].criteria.length * MAX_SCORE;
}

const isValidScore = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SCORE;

/** Kode kriteria templat yang belum bernilai (atau bernilai di luar 1–4). */
export function missingCriteria(code: TemplateCode, scores: Scores): string[] {
  return TEMPLATES[code].criteria.filter((c) => !isValidScore(scores[c.code])).map((c) => c.code);
}

export const isComplete = (code: TemplateCode, scores: Scores): boolean =>
  missingCriteria(code, scores).length === 0;

/** Jumlah nilai kriteria templat ini yang valid (kriteria templat lain diabaikan). */
export function totalScore(code: TemplateCode, scores: Scores): number {
  let total = 0;
  for (const c of TEMPLATES[code].criteria) {
    const value = scores[c.code];
    if (isValidScore(value)) total += value;
  }
  return total;
}

/** total ÷ max × 100, dibulatkan 2 desimal setengah-naik, dengan bilangan bulat (tanpa float). */
export function percentage(total: number, max: number): number {
  if (max <= 0) return 0;
  const hundredths = Math.floor((total * 20000 + max) / (2 * max));
  return hundredths / 100;
}

export const formatPercent = (value: number): string => `${value.toFixed(2)}%`;

/** Predikat dari TOTAL; null bila total di bawah batas terendah (belum lengkap). */
export function rating(code: TemplateCode, total: number): AppraisalRating | null {
  const band = TEMPLATES[code].bands.find((b) => total >= b.min && total <= b.max);
  return band?.rating ?? null;
}

export interface Result {
  total: number;
  max: number;
  percent: number;
  complete: boolean;
  /** Hanya terisi bila semua kriteria bernilai. */
  rating: AppraisalRating | null;
}

export function computeResult(code: TemplateCode, scores: Scores): Result {
  const total = totalScore(code, scores);
  const max = maxScore(code);
  const complete = isComplete(code, scores);
  return {
    total,
    max,
    percent: percentage(total, max),
    complete,
    rating: complete ? rating(code, total) : null,
  };
}

/** PK-D5: angka pertama pada nama grade; 1/2 → G12, 3 → G3, selainnya → null (pilih manual). */
export function templateFromGrade(gradeName: string | null | undefined): TemplateCode | null {
  const digits = gradeName?.match(/\d+/)?.[0];
  if (digits === undefined) return null;
  const level = Number(digits);
  if (level === 1 || level === 2) return "G12";
  if (level === 3) return "G3";
  return null;
}

export interface Period {
  semester: AppraisalSemester;
  year: number;
}

export const periodLabel = ({ semester, year }: Period): string =>
  `${SEMESTER_LABELS[semester]} ${year}`;

export function currentPeriod(now = new Date()): Period {
  return { semester: now.getMonth() < 6 ? "S1" : "S2", year: now.getFullYear() };
}

/** Tanggal kalender (YYYY-MM-DD) untuk dibandingkan dengan hari ini di Asia/Jakarta. */
export function periodStartDate({ semester, year }: Period): string {
  const month = semester === "S1" ? "01" : "07";
  return `${year}-${month}-01`;
}

/** PK-D4: satu penilaian per karyawan per periode; `ignoreId` = rekaman yang sedang diubah. */
export function findDuplicate<T extends { id: string; employeeId: string; period: Period }>(
  records: readonly T[],
  candidate: { employeeId: string; period: Period },
  ignoreId?: string | null,
): T | undefined {
  return records.find(
    (r) =>
      r.id !== ignoreId &&
      r.employeeId === candidate.employeeId &&
      r.period.semester === candidate.period.semester &&
      r.period.year === candidate.period.year,
  );
}
