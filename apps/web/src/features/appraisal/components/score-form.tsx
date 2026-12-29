import {
  APPRAISAL_RATING_LABELS,
  computeResult,
  formatPercent,
  missingCriteria,
  SCORE_VALUES,
  TEMPLATES,
} from "@hris/shared";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { isStale, laterVersion, STALE_TEXT, useAppraisalDecision } from "../api";
import type { Edits } from "../draft-store";
import type { AppraisalDetail } from "../schemas";
import { type ScoreDraft, serverEdits } from "../use-score-draft";
import { FormDialog, SubmitButton } from "./dialog-shell";
import { appraisalPeriod } from "./display";
import { FormError } from "./fields";

const TEXT_FIELDS = [
  ["notes", "Catatan"],
  ["developmentAreas", "Area pengembangan"],
] as const;

/** Yang disetujui pengguna di dialog konfirmasi: rekaman ditimpa isiannya sendiri. */
const contentOf = (row: AppraisalDetail, edits: Edits = {}) => {
  const server = serverEdits(row);
  const scores: Record<string, number> = { ...server.scores, ...edits.scores };
  return JSON.stringify([
    row.revision,
    row.superior?.id,
    row.templateCode,
    row.periodYear,
    row.periodSemester,
    edits.notes ?? server.notes,
    edits.developmentAreas ?? server.developmentAreas,
    Object.entries(scores).sort(),
  ]);
};

const criterionId = (code: string) => `pk-kriteria-${code}`;

function SaveState({ draft }: { draft: ScoreDraft }) {
  if (draft.blocked) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <p role="status" className="text-muted-foreground">
        {draft.status === "saving"
          ? "Menyimpan…"
          : draft.status === "failed"
            ? ""
            : draft.unsaved
              ? "Belum tersimpan"
              : draft.status === "saved"
                ? "Tersimpan"
                : "Perubahan disimpan otomatis."}
      </p>
      {draft.status === "failed" ? (
        <>
          <p role="alert" className="text-destructive">
            Gagal menyimpan. {draft.error} Isian Anda masih ada di layar.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void draft.flush()}>
            Coba lagi
          </Button>
        </>
      ) : null}
    </div>
  );
}

/** Form isi Penilai. Nilai tampil = data server ditimpa isian yang belum tersimpan. */
export function ScoreForm({ row, draft }: { row: AppraisalDetail; draft: ScoreDraft }) {
  const submit = useAppraisalDecision(row.id);
  /** Versi dan isi yang tampil saat konfirmasi dibuka; `null` = tertutup. */
  const [asking, setAsking] = useState<{ updatedAt: string; content: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [checked, setChecked] = useState(false);
  const [submitError, setSubmitError] = useState("");
  // Kode kriteria & pita predikat dari shared, sama dengan yang dipakai server.
  const template = TEMPLATES[row.templateCode];
  const scores: Record<string, number> = {};
  for (const item of row.scores) if (item.score !== null) scores[item.criterionCode] = item.score;
  Object.assign(scores, draft.edits.scores);
  const result = computeResult(row.templateCode, scores);
  const missing = missingCriteria(row.templateCode, scores);
  const missingTitles = template.criteria.filter((c) => missing.includes(c.code));
  const locked = Boolean(draft.blocked) || sending;

  function ask() {
    setSubmitError("");
    const first = missing[0];
    if (first === undefined)
      return setAsking({ updatedAt: row.updatedAt, content: contentOf(row, draft.edits) });
    setChecked(true);
    document.querySelector<HTMLInputElement>(`#${criterionId(first)} input`)?.focus();
  }

  async function confirm(opened: NonNullable<typeof asking>) {
    setSending(true);
    try {
      // Ajukan hanya setelah isian terakhir benar-benar diterima server.
      if (!(await draft.flush())) {
        setSubmitError("Isian belum tersimpan, jadi belum diajukan.");
        return;
      }
      const saved = draft.acknowledged.current;
      const expectedUpdatedAt = laterVersion(opened.updatedAt, saved?.updatedAt);
      if (saved && expectedUpdatedAt !== opened.updatedAt && contentOf(saved) !== opened.content) {
        const message =
          "Penilaian ini berubah di tempat lain, jadi belum diajukan. Periksa isi terbaru, lalu ajukan lagi.";
        setSubmitError(message);
        toast.error(message);
        return;
      }
      await submit.mutateAsync({ action: "submit", expectedUpdatedAt });
      toast.success("Penilaian diajukan ke Superior.");
    } catch (cause) {
      const message = isStale(cause)
        ? `${STALE_TEXT} Periksa isi terbaru sebelum mengajukan lagi.`
        : errorMessage(cause);
      setSubmitError(message);
      // Form bisa hilang setelah muat ulang (diganti/dihapus): pesannya tetap harus terlihat.
      toast.error(message);
    } finally {
      setSending(false);
      setAsking(null);
    }
  }

  return (
    <>
      {draft.blocked ? (
        <Alert variant="destructive">
          <AlertDescription className="grid gap-2">
            <p>
              {draft.status === "failed" ? "Penilaian ini tidak bisa disimpan lagi. " : ""}
              {draft.blocked.replace(" Muat ulang.", "")} Salin isian yang masih Anda perlukan
              sebelum memuat ulang.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={draft.discard}>
              Buang isian & muat ulang
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {draft.restored && !draft.blocked ? (
        <Alert>
          <AlertDescription>
            Isian yang belum tersimpan saat sesi berakhir sudah dipulihkan dan akan disimpan
            otomatis.
          </AlertDescription>
        </Alert>
      ) : null}

      <section aria-label="Kriteria penilaian" className="grid gap-3">
        {template.criteria.map((criterion, index) => {
          const invalid = checked && missing.includes(criterion.code);
          return (
            <fieldset
              key={criterion.code}
              id={criterionId(criterion.code)}
              disabled={locked}
              aria-describedby={invalid ? `${criterionId(criterion.code)}-galat` : undefined}
              className={cn(
                "bg-card min-w-0 rounded-2xl border p-3",
                invalid && "border-destructive",
              )}
            >
              <legend className="float-left mb-2 w-full text-sm font-semibold break-words">
                {index + 1}. {criterion.title}
              </legend>
              {invalid ? (
                <p
                  id={`${criterionId(criterion.code)}-galat`}
                  className="text-destructive clear-both mb-2 text-xs"
                >
                  Belum dinilai.
                </p>
              ) : null}
              <div className="clear-both grid gap-1.5">
                {SCORE_VALUES.map((value) => (
                  <label
                    key={value}
                    className="has-checked:border-brand has-checked:bg-brand-soft has-focus-visible:ring-ring/50 flex cursor-pointer items-start gap-2 rounded-xl border p-2 text-sm has-focus-visible:ring-[3px]"
                  >
                    <input
                      type="radio"
                      name={criterion.code}
                      value={value}
                      checked={scores[criterion.code] === value}
                      onChange={() =>
                        draft.change((current) => ({
                          ...current,
                          scores: { ...current.scores, [criterion.code]: value },
                        }))
                      }
                      className="accent-brand mt-1 shrink-0"
                    />
                    <span className="font-semibold tabular-nums">{value}</span>
                    <span className="min-w-0 flex-1">{criterion.descriptors[value - 1]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </section>

      <section
        aria-label="Catatan dan area pengembangan"
        className="bg-card grid gap-4 rounded-2xl border p-3"
      >
        {TEXT_FIELDS.map(([key, label]) => (
          <div key={key} className="grid gap-2">
            <Label htmlFor={`pk-${key}`}>{label}</Label>
            <Textarea
              id={`pk-${key}`}
              rows={4}
              maxLength={4000}
              readOnly={locked}
              value={draft.edits[key] ?? row[key]}
              onChange={(event) => {
                const value = event.target.value;
                draft.change((current) => ({ ...current, [key]: value }));
              }}
              onBlur={() => void draft.flush()}
            />
          </div>
        ))}
      </section>

      <section aria-label="Perkiraan hasil" className="bg-card grid gap-3 rounded-2xl border p-3">
        <p className="text-sm">
          Total <strong className="tabular-nums">{result.total}</strong> / {result.max} ·{" "}
          <span className="tabular-nums">{formatPercent(result.percent)}</span> · Predikat{" "}
          <strong>
            {result.rating ? APPRAISAL_RATING_LABELS[result.rating] : "menunggu semua nilai"}
          </strong>
        </p>
        <SaveState draft={draft} />
        {checked && missing.length ? (
          <FormError>
            {missing.length} kriteria belum dinilai: {missingTitles.map((c) => c.title).join(", ")}.
          </FormError>
        ) : null}
        <FormError>{submitError}</FormError>
        {row.can.submit ? (
          <Button type="button" className="h-11" disabled={locked} onClick={ask}>
            {sending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Ajukan
          </Button>
        ) : null}
      </section>

      {asking ? (
        <FormDialog
          title="Ajukan ke Superior?"
          description={`${row.employee.fullName ?? "Karyawan"} · ${appraisalPeriod(row)}. Setelah diajukan, nilai tidak bisa diubah kecuali Superior menolak.`}
          onClose={() => (sending ? null : setAsking(null))}
          onSubmit={() => void confirm(asking)}
          pending={sending}
          actions={<SubmitButton pending={sending}>Ya, ajukan</SubmitButton>}
        >
          <p className="text-sm">
            Total {result.total} / {result.max} ({formatPercent(result.percent)})
          </p>
        </FormDialog>
      ) : null}
    </>
  );
}
