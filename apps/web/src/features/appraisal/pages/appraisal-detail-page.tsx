import { APPRAISAL_EVENT_LABELS, formatPercent, TEMPLATES } from "@hris/shared";
import { ArrowLeft, Pencil, RotateCcw, SearchX, Send, Trash2, UserRoundCog } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useEmployee } from "@/features/employee/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { isGone, useAppraisal, useAppraisalEvents, useAppraisalTemplates } from "../api";
import { ActionDialog, type ActionKind } from "../components/action-dialogs";
import { appraisalPeriod, RatingBadge, StatusBadge } from "../components/display";
import { DownloadButton } from "../components/download-button";
import type { AppraisalAssignee, AppraisalDetail, AppraisalEvent } from "../schemas";

const LIST = "/personal/penilaian-kinerja";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="bg-card min-w-0 rounded-2xl border p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

function Assignee({ person, status }: { person: AppraisalAssignee | null; status: string }) {
  if (!person) return <span className="text-muted-foreground">Belum ditentukan</span>;
  const open = status !== "APPROVED";
  return (
    <>
      <span className="block">{person.fullName ?? "—"}</span>
      <span className="text-muted-foreground block text-xs font-normal">
        {person.positionName ?? "—"}
      </span>
      {open && !person.isActive ? <Badge variant="destructive">Nonaktif</Badge> : null}
      {open && person.isActive && !person.hasActiveAccount ? (
        <Badge variant="warning">Belum punya akun aktif</Badge>
      ) : null}
    </>
  );
}

export function Result({ row }: { row: AppraisalDetail }) {
  if (row.percentage === null)
    return (
      <p className="text-muted-foreground text-sm">
        Hasil dihitung setelah Penilai mengajukan penilaian.
      </p>
    );
  return (
    <dl className="grid grid-cols-3 gap-3">
      <Info label="Total nilai">
        {row.totalScore ?? "—"} / {row.maxScore}
      </Info>
      <Info label="Persentase">{formatPercent(row.percentage)}</Info>
      <Info label="Predikat">{row.rating ? <RatingBadge value={row.rating} /> : "—"}</Info>
    </dl>
  );
}

export function Criteria({ row }: { row: AppraisalDetail }) {
  const templates = useAppraisalTemplates();
  if (templates.isPending) return <Skeleton className="h-40" />;
  if (templates.isError)
    return <p className="text-destructive text-sm">{errorMessage(templates.error)}</p>;
  const template = templates.data.find((t) => t.code === row.templateCode);
  const scores = new Map(row.scores.map((s) => [s.criterionCode, s.score]));
  return (
    <ol className="divide-y">
      {template?.criteria.map((criterion, index) => {
        const score = scores.get(criterion.code) ?? null;
        return (
          <li key={criterion.code} className="space-y-1 py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-medium">
                {index + 1}. {criterion.title}
              </h3>
              <Badge variant={score === null ? "muted" : "secondary"}>
                {score === null ? "Belum dinilai" : `Nilai ${score}`}
              </Badge>
            </div>
            {score === null ? null : <p className="text-sm">{criterion.descriptors[score - 1]}</p>}
            <details className="text-muted-foreground text-xs">
              <summary className="hover:text-foreground cursor-pointer">Uraian nilai 1–4</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                {criterion.descriptors.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ol>
            </details>
          </li>
        );
      })}
    </ol>
  );
}

function EmployeeName({ id }: { id: string | null }) {
  const employee = useEmployee(id);
  if (!id) return <>—</>;
  return <>{employee.data?.fullName ?? (employee.isPending ? "…" : "karyawan lain")}</>;
}

function EventDetails({ event }: { event: AppraisalEvent }) {
  if (!event.details) return null;
  if ("result" in event.details) {
    const { totalScore, maxScore, percentage } = event.details.result;
    return (
      <p className="text-muted-foreground text-xs">
        Hasil: {totalScore}/{maxScore} ({formatPercent(percentage)})
      </p>
    );
  }
  return (
    <p className="text-muted-foreground text-xs">
      <EmployeeName id={event.details.fromEmployeeId} /> →{" "}
      <EmployeeName id={event.details.toEmployeeId} />
    </p>
  );
}

function History({ id }: { id: string }) {
  const events = useAppraisalEvents(id);
  if (events.isPending) return <Skeleton className="h-24" />;
  if (events.isError)
    return <p className="text-destructive text-sm">{errorMessage(events.error)}</p>;
  return (
    <ol className="space-y-3">
      {events.data.map((event) => (
        <li key={event.id} className="border-l-2 pl-3 text-sm">
          <p className="font-medium">{APPRAISAL_EVENT_LABELS[event.action]}</p>
          <p className="text-muted-foreground text-xs">
            {formatDateTime(event.createdAt)} · {event.actor.fullName ?? "Akun tanpa data karyawan"}
            {event.revision > 1 ? ` · revisi ${event.revision}` : ""}
          </p>
          {event.note ? <p className="break-words whitespace-pre-line">{event.note}</p> : null}
          <EventDetails event={event} />
        </li>
      ))}
    </ol>
  );
}

export function AppraisalDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const listSearch = (location.state as { list?: string } | null)?.list;
  const back = listSearch ? `${LIST}?${listSearch}` : LIST;
  const query = useAppraisal(id);
  const [action, setAction] = useState<{ kind: ActionKind; row: AppraisalDetail } | null>(null);
  /** Alasan per aksi; tetap ada bila versinya basi dan isi harus diperiksa lagi. */
  const [reasons, setReasons] = useState<Partial<Record<ActionKind, string>>>({});
  const row = query.data;

  const backLink = (
    <Button asChild variant="ghost" size="icon" aria-label="Kembali ke daftar penilaian">
      <Link to={back}>
        <ArrowLeft aria-hidden />
      </Link>
    </Button>
  );

  if (!row || isGone(query.error))
    return (
      <>
        <PageHeader title="Penilaian Kinerja" leading={backLink} breadcrumb={false} />
        {query.isError ? (
          <EmptyState
            icon={SearchX}
            title="Penilaian tidak bisa dibuka"
            description={errorMessage(query.error)}
            action={
              <Button variant="outline" onClick={() => void query.refetch()}>
                Coba lagi
              </Button>
            }
          />
        ) : (
          <Skeleton className="h-64" />
        )}
      </>
    );

  const { can } = row;
  const button = (
    kind: ActionKind,
    label: string,
    Icon: typeof Send,
    variant: "default" | "outline" | "ghost" = "outline",
  ) => (
    <Button
      variant={variant}
      className={kind === "delete" ? "text-destructive" : undefined}
      onClick={() => setAction({ kind, row })}
    >
      <Icon aria-hidden /> {label}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={row.employee.fullName ?? "Penilaian Kinerja"}
        description={`Penilaian Kinerja · ${appraisalPeriod(row)} · Templat ${TEMPLATES[row.templateCode].label} (${row.templateRevision})`}
        leading={backLink}
        breadcrumb={false}
        actions={
          <>
            {can.pdf ? (
              <DownloadButton
                path={`/appraisals/${row.id}/pdf`}
                mime="application/pdf"
                label="Unduh PDF"
              />
            ) : null}
            {can.send ? button("send", "Kirim ke Penilai", Send, "default") : null}
            {can.update ? button("edit", "Ubah draf", Pencil) : null}
            {can.reassignAppraiser || can.reassignSuperior
              ? button("reassign", "Ganti penilai/superior", UserRoundCog)
              : null}
            {can.reopen ? button("reopen", "Buka ulang", RotateCcw) : null}
            {can.delete ? button("delete", "Hapus", Trash2, "ghost") : null}
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <Section title="Data penilaian">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Info label="Status">
                <StatusBadge status={row.status} />
                {row.revision > 1 ? (
                  <span className="block text-muted-foreground text-xs">Revisi {row.revision}</span>
                ) : null}
              </Info>
              <Info label="NIP">{row.employee.employeeNumber ?? "—"}</Info>
              <Info label="Jabatan">{row.employeePositionName}</Info>
              <Info label="Grade">{row.employeeGradeName ?? "—"}</Info>
              <Info label="Divisi">{row.employeeDepartmentName}</Info>
              <Info label="Penilai">
                <Assignee person={row.appraiser} status={row.status} />
              </Info>
              <Info label="Superior">
                <Assignee person={row.superior} status={row.status} />
              </Info>
            </dl>
          </Section>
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
        </div>
        <Section title="Riwayat">
          <History id={row.id} />
        </Section>
      </div>
      {action ? (
        <ActionDialog
          {...action}
          reason={reasons[action.kind] ?? ""}
          onReason={(reason) => setReasons({ ...reasons, [action.kind]: reason })}
          onClose={() => {
            setAction(null);
            setReasons({});
          }}
          onStale={() => setAction(null)}
          onDeleted={() => navigate(back, { replace: true })}
        />
      ) : null}
    </>
  );
}
