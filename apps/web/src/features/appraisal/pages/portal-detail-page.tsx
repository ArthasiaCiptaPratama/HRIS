import { TEMPLATES } from "@hris/shared";
import { SearchX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import {
  isStale,
  STALE_TEXT,
  useAppraisal,
  useAppraisalApi,
  useAppraisalDecision,
  useAppraisalEvents,
} from "../api";
import { FormDialog, SubmitButton } from "../components/dialog-shell";
import { appraisalPeriod, StatusBadge } from "../components/display";
import { DownloadButton } from "../components/download-button";
import { FormError } from "../components/fields";
import { ScoreForm } from "../components/score-form";
import { type PendingEdits, readPendingEdits } from "../draft-store";
import type { AppraisalDetail } from "../schemas";
import { type ScoreDraft, useScoreDraft } from "../use-score-draft";
import { Criteria, Info, Result, Section } from "./appraisal-detail-page";

/** Alasan penolakan / buka ulang yang masih berlaku (belum diajukan lagi sesudahnya). */
function ReturnReason({ id }: { id: string }) {
  const events = useAppraisalEvents(id);
  if (events.isError)
    return (
      <p className="text-destructive text-sm">Riwayat gagal dimuat: {errorMessage(events.error)}</p>
    );
  const last = events.data?.findLast((e) => ["SUBMIT", "REJECT", "REOPEN"].includes(e.action));
  if (!last || last.action === "SUBMIT" || !last.note) return null;
  return (
    <Alert>
      <AlertDescription>
        <p className="font-medium">
          {last.action === "REJECT" ? "Ditolak Superior" : "Dibuka ulang oleh HR"}
          {last.actor.fullName ? ` (${last.actor.fullName})` : ""}
        </p>
        <p className="break-words whitespace-pre-line">{last.note}</p>
      </AlertDescription>
    </Alert>
  );
}

/** Pindah halaman saat ada isian belum tersimpan: simpan dulu; bila gagal, tanyakan. */
function LeaveGuard({ draft }: { draft: ScoreDraft }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      draft.unsaved &&
      currentLocation.pathname !== nextLocation.pathname &&
      nextLocation.pathname !== "/login",
  );
  const blocked = blocker.state === "blocked";
  // Hasil simpan bisa datang setelah pengguna memilih tetap di halaman: baca keadaan terbaru.
  const current = useRef(blocker);
  current.current = blocker;
  // biome-ignore lint/correctness/useExhaustiveDependencies: sekali per percobaan pindah halaman.
  useEffect(() => {
    if (blocked)
      void draft.flush().then((saved) => {
        if (saved && current.current.state === "blocked") current.current.proceed();
      });
  }, [blocked]);
  useEffect(() => {
    if (!draft.unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft.unsaved]);
  if (!blocked) return null;
  return (
    <FormDialog
      title="Perubahan belum tersimpan"
      description={
        draft.status === "saving"
          ? "Isian akan hilang bila Anda keluar sekarang, tetapi simpan yang sedang berjalan mungkin tetap tersimpan di server."
          : "Isian akan hilang bila Anda keluar sekarang."
      }
      onClose={() => blocker.reset?.()}
      onSubmit={() => {
        draft.drop();
        blocker.proceed?.();
      }}
      actions={
        <SubmitButton pending={false} destructive>
          Keluar tanpa menyimpan
        </SubmitButton>
      }
    >
      <p className="text-sm">{draft.status === "saving" ? "Menyimpan…" : draft.error}</p>
    </FormDialog>
  );
}

/** Penilaian sudah tidak bisa dibuka: hanya isian pengguna sendiri, supaya masih bisa disalin. */
function UnsavedText({ edits, base, onDrop }: PendingEdits & { onDrop: () => void }) {
  const text = (value: string) => (
    <span className="font-normal whitespace-pre-line">{value || "—"}</span>
  );
  return (
    <Section title="Isian Anda yang belum tersimpan">
      <p className="text-muted-foreground mb-3 text-sm">
        Isian ini tidak bisa disimpan lagi. Salin yang masih Anda perlukan.
      </p>
      <dl className="mb-4 grid gap-4">
        {edits.notes === undefined ? null : <Info label="Catatan">{text(edits.notes)}</Info>}
        {edits.developmentAreas === undefined ? null : (
          <Info label="Area pengembangan">{text(edits.developmentAreas)}</Info>
        )}
        {TEMPLATES[base.templateCode].criteria.map(({ code, title }) =>
          edits.scores?.[code] === undefined ? null : (
            <Info key={code} label={title}>
              {edits.scores[code]}
            </Info>
          ),
        )}
      </dl>
      <Button variant="outline" onClick={onDrop}>
        Buang isian
      </Button>
    </Section>
  );
}

type Decision = "approve" | "reject";

/** `row` = isi yang dilihat saat dialog dibuka; versinya yang diputuskan, bukan versi terbaru. */
function DecisionDialog({
  row,
  action,
  note,
  onNote,
  onClose,
  onStale,
}: {
  row: AppraisalDetail;
  action: Decision;
  note: string;
  onNote: (note: string) => void;
  onClose: () => void;
  onStale: () => void;
}) {
  const navigate = useNavigate();
  const decide = useAppraisalDecision(row.id);
  const [error, setError] = useState("");
  const reject = action === "reject";

  async function submit() {
    const text = note.trim();
    if (reject && !text) return setError("Catatan penolakan wajib diisi.");
    try {
      await decide.mutateAsync({
        action,
        expectedUpdatedAt: row.updatedAt,
        ...(text ? { note: text } : {}),
      });
      toast.success(reject ? "Penilaian dikembalikan ke Penilai." : "Penilaian disetujui.");
      // Setelah ditolak, Superior tidak lagi boleh melihat rekaman ini.
      if (reject) navigate("/absen/penilaian?antrean=setujui", { replace: true });
      else onClose();
    } catch (cause) {
      // Hook sudah memuat ulang; 404 = penilaian kembali ke Penilai atau Superior diganti.
      const gone = cause instanceof ApiError && cause.status === 404;
      if (!gone && !isStale(cause)) return setError(errorMessage(cause));
      toast.error(
        gone
          ? "Penilaian ini tidak lagi menunggu persetujuan Anda."
          : `${STALE_TEXT} Periksa isi terbaru sebelum memutuskan.`,
      );
      onStale();
    }
  }

  return (
    <FormDialog
      title={reject ? "Tolak penilaian?" : "Setujui penilaian?"}
      description={`${row.employee.fullName ?? "Karyawan"} · ${appraisalPeriod(row)}.${reject ? " Dikembalikan ke Penilai." : ""}`}
      onClose={onClose}
      onSubmit={() => void submit()}
      pending={decide.isPending}
      actions={
        <SubmitButton pending={decide.isPending} destructive={reject}>
          {reject ? "Tolak" : "Setujui"}
        </SubmitButton>
      }
    >
      <div className="grid gap-2">
        <Label htmlFor="pk-note">{reject ? "Catatan (wajib)" : "Catatan (opsional)"}</Label>
        <Textarea
          id="pk-note"
          rows={4}
          maxLength={2000}
          required={reject}
          value={note}
          onChange={(event) => {
            onNote(event.target.value);
            setError("");
          }}
        />
      </div>
      <FormError>{error}</FormError>
    </FormDialog>
  );
}

function Detail({ id }: { id: string }) {
  const { userId } = useAppraisalApi();
  const query = useAppraisal(id);
  const draft = useScoreDraft(id, query.data);
  const [decision, setDecision] = useState<{ action: Decision; row: AppraisalDetail } | null>(null);
  /** Catatan per keputusan, tetap ada bila versinya basi dan isi harus diperiksa lagi. */
  const [notes, setNotes] = useState<Partial<Record<Decision, string>>>({});
  const [changed, setChanged] = useState(false);
  const row = query.data;
  // Isian yang belum tersimpan tidak boleh hilang walau server sudah menolak akses.
  const holding = draft.unsaved || Boolean(draft.blocked);
  const gone = query.error instanceof ApiError && query.error.status === 404;

  const stored = gone ? readPendingEdits(userId, id) : null;

  if (!row || (gone && !holding))
    return query.isError ? (
      <>
        <EmptyState
          icon={SearchX}
          title="Penilaian tidak bisa dibuka"
          description={
            gone
              ? "Penilaian ini sedang tidak tersedia untuk Anda. Bila sedang dibuka ulang, hasilnya muncul lagi setelah disetujui."
              : errorMessage(query.error)
          }
          action={
            <Button variant="outline" onClick={() => void query.refetch()}>
              Coba lagi
            </Button>
          }
        />
        {stored ? <UnsavedText {...stored} onDrop={draft.drop} /> : null}
      </>
    ) : (
      <Skeleton className="h-64 rounded-2xl" />
    );

  const decide = (action: Decision) => {
    setChanged(false);
    setDecision({ action, row });
  };
  const editing = row.can.editScores || holding;
  return (
    <>
      <Section title="Data penilaian">
        <p className="mb-3 text-base font-semibold break-words">{row.employee.fullName ?? "—"}</p>
        <dl className="grid grid-cols-2 gap-3">
          <Info label="Status">
            <StatusBadge status={row.status} />
          </Info>
          <Info label="Periode">{appraisalPeriod(row)}</Info>
          <Info label="NIP">{row.employee.employeeNumber ?? "—"}</Info>
          <Info label="Jabatan">{row.employeePositionName}</Info>
          <Info label="Divisi">{row.employeeDepartmentName}</Info>
          <Info label="Templat">{TEMPLATES[row.templateCode].label}</Info>
          <Info label="Penilai">{row.appraiser?.fullName ?? "—"}</Info>
          <Info label="Superior">{row.superior?.fullName ?? "—"}</Info>
        </dl>
      </Section>
      {editing ? (
        <>
          <ReturnReason id={row.id} />
          <ScoreForm row={row} draft={draft} />
        </>
      ) : (
        <>
          {changed && (row.can.approve || row.can.reject) ? (
            <Alert variant="destructive">
              <AlertDescription>
                Penilaian ini berubah setelah Anda membukanya, jadi keputusan Anda belum dikirim.
                Periksa isi terbaru sebelum memutuskan.
              </AlertDescription>
            </Alert>
          ) : null}
          {row.can.pdf ? (
            <DownloadButton
              path={`/appraisals/${row.id}/pdf`}
              mime="application/pdf"
              label="Unduh PDF"
              className="h-11"
            />
          ) : null}
          <Section title="Hasil">
            <Result row={row} />
          </Section>
          <Section title="Kriteria penilaian">
            <Criteria row={row} />
          </Section>
          <Section title="Catatan dan area pengembangan">
            <dl className="grid gap-4">
              <Info label="Catatan">
                <span className="font-normal whitespace-pre-line">{row.notes || "—"}</span>
              </Info>
              <Info label="Area pengembangan">
                <span className="font-normal whitespace-pre-line">
                  {row.developmentAreas || "—"}
                </span>
              </Info>
            </dl>
          </Section>
          {row.can.approve || row.can.reject ? (
            <div className="grid grid-cols-2 gap-3">
              {row.can.reject ? (
                <Button variant="outline" className="h-11" onClick={() => decide("reject")}>
                  Tolak
                </Button>
              ) : null}
              {row.can.approve ? (
                <Button className="h-11" onClick={() => decide("approve")}>
                  Setujui
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      <LeaveGuard draft={draft} />
      {decision ? (
        <DecisionDialog
          {...decision}
          note={notes[decision.action] ?? ""}
          onNote={(note) => setNotes({ ...notes, [decision.action]: note })}
          onClose={() => {
            setDecision(null);
            setNotes({});
          }}
          onStale={() => {
            setDecision(null);
            setChanged(true);
          }}
        />
      ) : null}
    </>
  );
}

export function PortalDetailPage() {
  const { id = "" } = useParams();
  const { userId } = useAppraisalApi();
  return <Detail key={`${userId}:${id}`} id={id} />;
}
