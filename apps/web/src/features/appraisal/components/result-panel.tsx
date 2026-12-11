import {
  APPRAISAL_RATING_LABELS,
  type AppraisalRating,
  formatPercent,
  type Result,
} from "@hris/shared";
import { Badge } from "@/components/ui/badge";

const TONE: Record<AppraisalRating, "destructive" | "warning" | "brand" | "success"> = {
  POOR: "destructive",
  AVERAGE: "warning",
  GOOD: "brand",
  EXCELLENT: "success",
};

export function PredikatBadge({ value }: { value: AppraisalRating | null }) {
  if (!value) return <span className="text-muted-foreground">-</span>;
  return <Badge variant={TONE[value]}>{APPRAISAL_RATING_LABELS[value]}</Badge>;
}

// Hasil dihitung langsung di layar (PK-D4): total, persen, predikat (predikat hanya bila lengkap).
export function ResultPanel({ result, missing }: { result: Result; missing: number }) {
  return (
    <section aria-label="Hasil penilaian" className="bg-muted/40 grid gap-3 rounded-xl border p-4">
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <dt className="text-muted-foreground text-xs">Total nilai</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="result-total">
            {result.total} / {result.max}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Persentase</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="result-percent">
            {formatPercent(result.percent)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Predikat</dt>
          <dd className="text-lg font-semibold" data-testid="result-predikat">
            <PredikatBadge value={result.rating} />
          </dd>
        </div>
      </dl>
      {missing > 0 ? (
        <p role="status" className="text-muted-foreground text-xs">
          {missing} kriteria belum dinilai. Predikat muncul setelah semua kriteria dinilai.
        </p>
      ) : null}
    </section>
  );
}
