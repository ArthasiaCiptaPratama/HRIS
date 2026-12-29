import type { AppraisalUpdateInput } from "@hris/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { appraisalKeys, laterVersion, putDetail, useAppraisalApi, usePatchScores } from "./api";
import { type Edits, type PendingEdits, readPendingEdits, writePendingEdits } from "./draft-store";
import type { AppraisalDetail } from "./schemas";

// Autosave Penilai. Yang disimpan di sini hanya isian yang BELUM diterima server; tampilan = data server
// ditimpa isian ini, jadi muat ulang di belakang layar tidak pernah menimpa ketikan.
// Satu PATCH berjalan pada satu waktu, jadi yang lama tidak bisa menimpa yang baru.
// Isian yang sama dicerminkan ke draft-store supaya bertahan bila sesi berakhir sendiri.

export type SaveStatus = "idle" | "saving" | "saved" | "failed";
export const AUTOSAVE_MS = 800;

/** Isian yang belum ikut terkirim (atau berubah lagi sejak dikirim). */
function remaining(current: Edits, sent: Edits): Edits {
  const next: Edits = {};
  const scores = Object.entries(current.scores ?? {}).filter(
    ([code, score]) => sent.scores?.[code] !== score,
  );
  if (scores.length) next.scores = Object.fromEntries(scores);
  for (const key of ["notes", "developmentAreas"] as const) {
    const value = current[key];
    if (value !== undefined && value !== sent[key]) next[key] = value;
  }
  return next;
}
const isEmpty = (edits: Edits) => Object.keys(edits).length === 0;

export const serverEdits = ({
  scores,
  notes,
  developmentAreas,
}: Pick<AppraisalDetail, "scores" | "notes" | "developmentAreas">) => ({
  scores: Object.fromEntries(
    scores.flatMap((s) => (s.score === null ? [] : [[s.criterionCode, s.score]])),
  ) as Record<string, number>,
  notes,
  developmentAreas,
});

/** Isian lama vs data server terbaru: yang masih perlu disimpan, dan apakah server berubah di isian itu. */
function reconcile(stored: PendingEdits, row: AppraisalDetail) {
  const server = serverEdits(row);
  const base = serverEdits(stored.base);
  const edits = remaining(stored.edits, server);
  const conflict =
    (edits.notes !== undefined && server.notes !== base.notes) ||
    (edits.developmentAreas !== undefined && server.developmentAreas !== base.developmentAreas) ||
    Object.keys(edits.scores ?? {}).some((code) => server.scores[code] !== base.scores[code]);
  return { edits, conflict };
}

const toBody = ({ scores, ...text }: Edits): AppraisalUpdateInput => ({
  ...text,
  ...(scores
    ? {
        scores: Object.entries(scores).map(([criterionCode, score]) => ({ criterionCode, score })),
      }
    : {}),
});

export function useScoreDraft(id: string, row: AppraisalDetail | undefined) {
  const queryClient = useQueryClient();
  const { userId } = useAppraisalApi();
  const patch = usePatchScores(id);
  const [edits, setEdits] = useState<Edits>({});
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState("");
  /** Rekaman tidak bisa lagi diisi (diganti, dihapus, sudah diajukan): berhenti menyimpan. */
  const [blocked, setBlocked] = useState("");
  const [restored, setRestored] = useState(false);
  const pending = useRef<Edits>({});
  const base = useRef<PendingEdits["base"]>(undefined);
  const stopped = useRef(false);
  const queue = useRef(Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Dibatalkan saat isian dibuang atau halaman ditutup: antrean berhenti, jawaban terlambat diabaikan. */
  const run = useRef(new AbortController());
  /** Jawaban terbaru simpan otomatis. */
  const acknowledged = useRef<AppraisalDetail>(undefined);

  const apply = (next: Edits) => {
    pending.current = next;
    writePendingEdits(
      userId,
      id,
      isEmpty(next) || !base.current ? null : { edits: next, base: base.current },
    );
    setEdits(next);
  };
  const stop = (reason: string) => {
    stopped.current = true;
    setBlocked(reason);
  };

  async function send(): Promise<boolean> {
    const { signal } = run.current;
    if (stopped.current || signal.aborted) return false;
    const sent = pending.current;
    if (isEmpty(sent)) return true;
    if (!base.current) return false;
    const { revision: expectedRevision, updatedAt: baseUpdatedAt } = base.current;
    setStatus("saving");
    try {
      const { data } = await patch.mutateAsync({
        body: { ...toBody(sent), expectedRevision, baseUpdatedAt },
        signal,
      });
      await queryClient.cancelQueries({ queryKey: appraisalKeys.detail(userId, id), exact: true });
      if (signal.aborted) return false;
      putDetail(queryClient, userId, data);
      if (laterVersion(data.updatedAt, acknowledged.current?.updatedAt) === data.updatedAt)
        acknowledged.current = data;
      base.current = data;
      apply(remaining(pending.current, sent));
      setStatus("saved");
      setError("");
      return isEmpty(pending.current);
    } catch (cause) {
      if (signal.aborted) return false;
      setStatus("failed");
      setError(errorMessage(cause));
      if (cause instanceof ApiError && [403, 404, 409, 422].includes(cause.status))
        stop(errorMessage(cause));
      return false;
    }
  }

  /** `true` = semua isian sudah diterima server. */
  function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    queue.current = queue.current.then(send);
    return queue.current;
  }

  function change(edit: (current: Edits) => Edits) {
    if (isEmpty(pending.current)) base.current = row;
    apply(edit(pending.current));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  /** Buang isian yang belum tersimpan dan batalkan kiriman yang antre. */
  function drop() {
    clearTimeout(timer.current);
    run.current.abort();
    run.current = new AbortController();
    stopped.current = false;
    apply({});
    // Kiriman yang dibatalkan bisa sudah diterima server: buka lagi = muat ulang.
    void queryClient.invalidateQueries({
      queryKey: appraisalKeys.detail(userId, id),
      exact: true,
      refetchType: "none",
    });
    setBlocked("");
    setError("");
    setStatus("idle");
    setRestored(false);
  }

  /** Buang isian lalu muat data terbaru. */
  function discard() {
    drop();
    void queryClient.resetQueries({ queryKey: appraisalKeys.detail(userId, id), exact: true });
  }

  // Isian yang tertahan sejak sesi berakhir: dipulihkan sekali, setelah data server terbaca.
  const waiting = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya saat data server pertama tiba.
  useEffect(() => {
    if (!row || !waiting.current) return;
    waiting.current = false;
    const stored = readPendingEdits(userId, id);
    if (!stored) return;
    const { edits: left, conflict } = reconcile(stored, row);
    base.current = stored.base;
    apply(left);
    if (isEmpty(left)) return;
    setRestored(true);
    if (!row.can.editScores)
      stop("Isian yang belum tersimpan dipulihkan, tetapi penilaian ini sudah tidak bisa diisi.");
    else if (conflict)
      stop("Isian yang belum tersimpan dipulihkan, tetapi data di server sudah berubah.");
    else void flush();
  }, [row]);

  useEffect(() => {
    if (run.current.signal.aborted) run.current = new AbortController();
    return () => {
      clearTimeout(timer.current);
      run.current.abort();
    };
  }, []);

  return {
    edits,
    unsaved: !isEmpty(edits),
    status,
    error,
    blocked,
    restored,
    acknowledged,
    change,
    flush,
    drop,
    discard,
  };
}
export type ScoreDraft = ReturnType<typeof useScoreDraft>;
