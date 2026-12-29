import {
  APPRAISAL_RATING_LABELS,
  APPRAISAL_STATUS_LABELS,
  type AppraisalRating,
  type AppraisalStatus,
  formatPercent,
  periodLabel,
} from "@hris/shared";
import { Badge } from "@/components/ui/badge";
import type { Appraisal, AppraisalWarning } from "../schemas";

const RATING_TONE: Record<AppraisalRating, "destructive" | "warning" | "brand" | "success"> = {
  POOR: "destructive",
  AVERAGE: "warning",
  GOOD: "brand",
  EXCELLENT: "success",
};
const STATUS_TONE: Record<AppraisalStatus, "muted" | "warning" | "brand" | "success"> = {
  DRAFT: "muted",
  AWAITING_APPRAISER: "warning",
  AWAITING_SUPERIOR: "brand",
  APPROVED: "success",
};

export const WARNING_TEXT: Record<AppraisalWarning, string> = {
  APPRAISER_MISSING: "Penilai belum diisi",
  APPRAISER_INACTIVE: "Penilai nonaktif",
  APPRAISER_NO_ACCOUNT: "Penilai belum punya akun aktif atau tidak punya akses ke karyawan ini",
  SUPERIOR_MISSING: "Superior belum diisi",
  SUPERIOR_INACTIVE: "Superior nonaktif",
  SUPERIOR_NO_ACCOUNT: "Superior belum punya akun aktif atau tidak punya akses ke karyawan ini",
};
export const warningsText = (codes: AppraisalWarning[]) =>
  codes.map((code) => WARNING_TEXT[code]).join(", ");

export const appraisalPeriod = (a: Pick<Appraisal, "periodSemester" | "periodYear">) =>
  periodLabel({ semester: a.periodSemester, year: a.periodYear });

export function StatusBadge({ status }: { status: AppraisalStatus }) {
  return <Badge variant={STATUS_TONE[status]}>{APPRAISAL_STATUS_LABELS[status]}</Badge>;
}

export function RatingBadge({ value }: { value: AppraisalRating }) {
  return <Badge variant={RATING_TONE[value]}>{APPRAISAL_RATING_LABELS[value]}</Badge>;
}

/** Hasil hanya ada setelah diajukan; sebelum itu jangan tampilkan angka nol. */
export function ResultCell({ row }: { row: Pick<Appraisal, "percentage" | "rating"> }) {
  if (row.percentage === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="font-medium tabular-nums">{formatPercent(row.percentage)}</span>
      {row.rating ? <RatingBadge value={row.rating} /> : null}
    </span>
  );
}
