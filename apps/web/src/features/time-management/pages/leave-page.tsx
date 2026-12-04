import {
  LEAVE_ATTACHMENT_TYPES,
  LEAVE_CATEGORY_LABELS,
  LEAVE_LEDGER_KIND_LABELS,
  type LeaveCategory,
  type LeaveLedgerKind,
  leaveBalanceLastDay,
  QUICK_REPORT_MAX_DAYS,
  QUICK_REPORT_WINDOW_DAYS,
} from "@hris/shared";
import {
  AlertTriangle,
  Bell,
  CalendarPlus,
  Camera,
  FileText,
  Inbox,
  Paperclip,
  RotateCcw,
  UserX,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { FormSelect } from "@/components/form-select";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTimezone } from "../api";
import { ApprovalSteps, addDays, todayIn, workDateLabel } from "../components/display";
import { LeaveConsequenceBadge, LeaveStatusBadge } from "../components/leave-status";
import {
  inLeavePeriod,
  LocationPhotoField,
  LocationPhotoStatusBadge,
  locationErrorMessage,
  SendLocationPhotoDialog,
  useLocationRule,
} from "../components/location-photo";
import {
  type BalanceSummary,
  type CapturedLocationPhoto,
  type LeaveRequest,
  type LocationPhotoTarget,
  useLeaveActions,
  useLeavePreview,
  useLeaveTypes,
  useMyLeave,
} from "../leave-api";
import {
  type LeaveReport,
  type NudgeResult,
  useLeaveReportActions,
  useMyLeaveReports,
  useNudgeLeave,
} from "../leave-report-api";

// D-072/TM-D50: cuti tahunan (memotong saldo; tanpa hutang baru — saldo tidak cukup = tidak bisa dikirim), izin & sakit (tidak memotong). Approval paralel
// Atasan + HR. TM-D9: mulai saldo 2026 sisa cuti hangus 31 Desember tahun itu (tidak dibawa ke tahun
// berikutnya); pengajuan yang ditolak boleh diajukan ulang ≤ 6 bulan, hanya untuk tanggal ke depan.

/** Aturan lampiran sebuah jenis untuk ditampilkan ke karyawan (null = tidak pernah wajib). */
function documentRule(requiredAfterDays: number | null): string {
  if (requiredAfterDays === null) return "opsional";
  if (requiredAfterDays === 0) return "wajib dilampirkan";
  return `wajib bila lebih dari ${requiredAfterDays} hari, selain itu opsional`;
}

// Dipertahankan agar import lama tetap jalan; sumber tunggal ada di components/leave-status.tsx.
export { LeaveStatusBadge };

export function dateRange(start: string, end: string) {
  return start === end ? workDateLabel(start) : `${workDateLabel(start)} – ${workDateLabel(end)}`;
}

function BalanceCard({
  summary,
  title,
  hint,
}: {
  summary: BalanceSummary;
  title: string;
  hint?: string;
}) {
  return (
    <div className="bg-card rounded-xl border p-4">
      <p className="text-muted-foreground text-xs">{title}</p>
      <p
        className={cn(
          "text-3xl font-semibold tabular-nums",
          summary.balance < 0 && "text-destructive",
        )}
      >
        {summary.balance}
        <span className="text-muted-foreground ml-1 text-sm font-normal">hari</span>
      </p>
      {summary.balance < 0 ? (
        <p className="text-destructive text-xs">
          Hutang cuti — dilunasi dari jatah tahun berikutnya.
        </p>
      ) : null}
      <p className="text-muted-foreground mt-2 text-xs">
        Jatah {summary.granted + summary.adjusted} · terpakai {summary.used} · ditahan{" "}
        {summary.held}
        {summary.collective ? ` · cuti bersama ${summary.collective}` : ""}
        {summary.expired ? ` · hangus ${summary.expired}` : ""}
      </p>
      {hint ? <p className="text-muted-foreground mt-1 text-xs">{hint}</p> : null}
    </div>
  );
}

export function LeavePage() {
  const mine = useMyLeave();
  const { cancel } = useLeaveActions();
  // TM-D38: laporan "Saya tidak masuk"; gagal memuat tidak boleh merusak halaman cuti.
  const reportsQuery = useMyLeaveReports();
  const reportActions = useLeaveReportActions();
  const [reportDialog, setReportDialog] = useState(false);
  const [completing, setCompleting] = useState<LeaveReport | null>(null);
  // TM-D68: kirim/ganti bukti lokasi pada pengajuan/laporan yang sudah ada (selama masa cuti).
  const [sending, setSending] = useState<{
    target: LocationPhotoTarget;
    title: string;
    retake: boolean;
  } | null>(null);
  const today = todayIn(useTimezone());
  // null = tertutup; { resubmit } = form pengajuan ulang dari pengajuan yang ditolak.
  const [dialog, setDialog] = useState<{ resubmit?: LeaveRequest } | null>(null);
  const awaiting = (reportsQuery.data?.reports ?? []).filter((r) => r.status === "AWAITING_REASON");
  const data = mine.data;
  const carry = data?.balances.find((b) => b.year === data.year - 1);
  const current = data?.balances.find((b) => b.year === data.year);
  // TM-D9: sisa tahun lalu hanya tampil selama masih berlaku (aturan lama, saldo sebelum 2026).
  const carryUntil = data?.carryUntil ?? null;
  const carryOpen = carryUntil !== null && todayIn() <= carryUntil;

  return (
    <div>
      <PageHeader
        title="Cuti, Izin & Sakit"
        description="Hanya hari kerja jadwal yang dihitung. Cuti tahunan memotong saldo; izin dan sakit tidak. Persetujuan oleh Atasan dan HR."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => setReportDialog(true)}
              disabled={!data || !reportsQuery.data}
            >
              <UserX /> Saya tidak masuk
            </Button>
            <Button variant="brand" onClick={() => setDialog({})} disabled={!data}>
              <CalendarPlus /> Ajukan
            </Button>
          </div>
        }
      />
      {mine.isPending ? (
        <Skeleton className="h-60" />
      ) : mine.isError || !data ? (
        <EmptyState icon={Inbox} title="Gagal memuat" description={errorMessage(mine.error)} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2">
            {current ? (
              <BalanceCard
                summary={current}
                title={`Saldo cuti ${data.year}`}
                hint={
                  data.expiresOn
                    ? `Hangus ${formatDate(data.expiresOn)} — sisa tidak dibawa ke tahun berikutnya.`
                    : undefined
                }
              />
            ) : null}
            {carry && carryOpen ? (
              <BalanceCard
                summary={carry}
                title={`Sisa ${data.year - 1}`}
                hint={`Berlaku s.d. ${formatDate(carryUntil)} dan dipakai lebih dulu.`}
              />
            ) : carry && carry.balance < 0 ? (
              // Hutang cuti tahun lalu tetap terlihat sampai dilunasi akhir Januari (D-072).
              <BalanceCard
                summary={carry}
                title={`Hutang cuti ${data.year - 1}`}
                hint="Dilunasi akhir Januari dari jatah tahun ini; sisa hutang dicatat HR."
              />
            ) : null}
          </div>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Pengajuan saya</h2>
            {data.requests.length === 0 && awaiting.length === 0 ? (
              <EmptyState icon={FileText} title="Belum ada pengajuan" />
            ) : (
              <ul className="space-y-3">
                {awaiting.map((r) => (
                  <ReportCard
                    key={r.id}
                    report={r}
                    cancelling={reportActions.cancel.isPending}
                    onComplete={() => setCompleting(r)}
                    onSendPhoto={
                      r.locationPhoto.applicable &&
                      r.status === "AWAITING_REASON" &&
                      inLeavePeriod(today, r.startDate, r.endDate)
                        ? () =>
                            setSending({
                              target: { kind: "report", id: r.id },
                              title: `Laporan tidak masuk ${dateRange(r.startDate, r.endDate)}`,
                              retake: r.locationPhoto.status === "PRESENT",
                            })
                        : undefined
                    }
                    onCancel={
                      r.canCancel
                        ? () =>
                            reportActions.cancel.mutate(r.id, {
                              onSuccess: () => toast.success("Laporan dibatalkan."),
                              onError: (e) => toast.error(errorMessage(e)),
                            })
                        : undefined
                    }
                  />
                ))}
                {data.requests.map((r) => (
                  <RequestCard
                    key={r.id}
                    request={r}
                    onCancel={
                      r.canCancel
                        ? () =>
                            cancel.mutate(r.id, {
                              onSuccess: () => toast.success("Pengajuan dibatalkan."),
                              onError: (e) => toast.error(errorMessage(e)),
                            })
                        : undefined
                    }
                    onResubmit={r.canResubmit ? () => setDialog({ resubmit: r }) : undefined}
                  >
                    {r.canNudge ? <NudgeButton requestId={r.id} /> : null}
                    {r.locationPhoto.applicable &&
                    (r.status === "PENDING" || r.status === "APPROVED") &&
                    inLeavePeriod(today, r.startDate, r.endDate) ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setSending({
                            target: { kind: "request", id: r.id },
                            title: `${r.type.name} ${dateRange(r.startDate, r.endDate)}`,
                            retake: r.locationPhoto.status === "PRESENT",
                          })
                        }
                      >
                        <Camera />{" "}
                        {r.locationPhoto.status === "PRESENT"
                          ? "Ambil ulang foto lokasi"
                          : "Kirim bukti lokasi"}
                      </Button>
                    ) : null}
                  </RequestCard>
                ))}
              </ul>
            )}
          </section>

          {data.ledger.length > 0 ? (
            <section>
              <h2 className="mb-2 text-sm font-semibold">Riwayat saldo</h2>
              <ul className="bg-card divide-y rounded-xl border text-sm">
                {data.ledger.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-4 py-2">
                    <span className="text-muted-foreground w-12 text-xs tabular-nums">
                      {e.year}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {LEAVE_LEDGER_KIND_LABELS[e.kind as LeaveLedgerKind] ?? e.kind}
                      {e.note ? <span className="text-muted-foreground"> · {e.note}</span> : null}
                    </span>
                    <span
                      className={cn(
                        "font-mono tabular-nums",
                        e.days < 0 ? "text-destructive" : "text-success",
                      )}
                    >
                      {e.days > 0 ? `+${e.days}` : e.days}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
      {dialog ? <RequestDialog resubmit={dialog.resubmit} onClose={() => setDialog(null)} /> : null}
      {reportDialog && reportsQuery.data ? (
        <ReportDialog quota={reportsQuery.data.quota} onClose={() => setReportDialog(false)} />
      ) : null}
      {completing ? (
        <CompleteDialog report={completing} onClose={() => setCompleting(null)} />
      ) : null}
      {sending ? (
        <SendLocationPhotoDialog
          target={sending.target}
          title={sending.title}
          retake={sending.retake}
          onClose={() => setSending(null)}
        />
      ) : null}
    </div>
  );
}

export function RequestCard({
  request,
  onCancel,
  onResubmit,
  children,
}: {
  request: LeaveRequest;
  onCancel?: (() => void) | undefined;
  /** TM-D9: tampilkan tombol "Ajukan ulang" (pengajuan ditolak, masih dalam batas). */
  onResubmit?: (() => void) | undefined;
  children?: React.ReactNode;
}) {
  return (
    <li className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            {request.type.name} · {request.days} hari
            {request.type.category !== "ANNUAL" && request.annualDays > 0
              ? ` (${request.annualDays} hari memotong cuti tahunan)`
              : ""}
          </p>
          <p className="text-sm">{dateRange(request.startDate, request.endDate)}</p>
          <p className="text-muted-foreground text-xs">
            Diajukan {formatDateTime(request.createdAt)} · “{request.reason}”
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {request.resubmittedFrom ? <Badge variant="brand">Pengajuan ulang</Badge> : null}
          <LocationPhotoStatusBadge state={request.locationPhoto} />
          <LeaveStatusBadge status={request.status} />
        </div>
      </div>
      {request.resubmittedFrom ? <ResubmittedFromNote request={request} /> : null}
      {request.status === "REJECTED" && request.rejectionNote ? (
        <p className="bg-destructive/10 text-destructive rounded-md px-2.5 py-1.5 text-xs">
          Alasan penolakan: {request.rejectionNote}
        </p>
      ) : null}
      {request.rejectConsequence ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Konsekuensi penolakan:</span>
          <LeaveConsequenceBadge consequence={request.rejectConsequence} />
          {request.rejectConsequenceChangedAt ? (
            <span className="text-muted-foreground">
              diubah {formatDateTime(request.rejectConsequenceChangedAt)}
            </span>
          ) : null}
        </p>
      ) : null}
      {request.rejectConsequenceNote ? (
        <p className="text-muted-foreground text-xs">
          Catatan konsekuensi: {request.rejectConsequenceNote}
        </p>
      ) : null}
      {request.report ? (
        <p className="text-muted-foreground text-xs">
          Berasal dari laporan “Saya tidak masuk” {formatDateTime(request.report.reportedAt)}.
        </p>
      ) : null}
      <ApprovalSteps approval={request.approval} />
      {children}
      {onCancel ? (
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Batalkan pengajuan
        </Button>
      ) : null}
      {onResubmit ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={onResubmit}>
            <RotateCcw /> Ajukan ulang
          </Button>
          {request.resubmitUntil ? (
            <span className="text-muted-foreground text-xs">
              s.d. {formatDate(request.resubmitUntil)}
            </span>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** TM-D44: lonceng ke approver yang menunggu; sisa jatah & jeda tampil setelah dibunyikan. */
function NudgeButton({ requestId }: { requestId: string }) {
  const nudge = useNudgeLeave();
  const [last, setLast] = useState<NudgeResult | null>(null);
  const exhausted = last !== null && last.remainingToday <= 0;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={nudge.isPending || exhausted}
        onClick={() =>
          nudge.mutate(requestId, {
            onSuccess: (r) => {
              setLast(r);
              toast.success(`Pengingat terkirim ke approver. Sisa hari ini: ${r.remainingToday}.`);
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      >
        <Bell /> Ingatkan approver
      </Button>
      {last ? (
        <span className="text-muted-foreground text-xs">
          {exhausted
            ? "Jatah lonceng hari ini habis."
            : `Sisa ${last.remainingToday} kali hari ini${
                last.nextAllowedAt ? `; berikutnya ${formatDateTime(last.nextAllowedAt)}` : ""
              }.`}
        </span>
      ) : (
        <span className="text-muted-foreground text-xs">
          Maksimal 2 kali per hari, jarak 1 jam.
        </span>
      )}
    </div>
  );
}

/** TM-D38/D41: laporan "Saya tidak masuk" yang belum dilengkapi alasannya. */
function ReportCard({
  report,
  cancelling,
  onComplete,
  onSendPhoto,
  onCancel,
}: {
  report: LeaveReport;
  cancelling: boolean;
  onComplete: () => void;
  /** TM-D68: tampil selama masa laporan berlangsung (jenis memakai foto lokasi). */
  onSendPhoto?: (() => void) | undefined;
  onCancel?: (() => void) | undefined;
}) {
  return (
    <li className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            Laporan tidak masuk · {report.days} hari kerja
            {report.leaveType ? ` · draf ${report.leaveType.name}` : ""}
          </p>
          <p className="text-sm">{dateRange(report.startDate, report.endDate)}</p>
          <p className="text-muted-foreground text-xs">
            Dilaporkan {formatDateTime(report.reportedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <LocationPhotoStatusBadge state={report.locationPhoto} />
          <LeaveStatusBadge status={report.status} />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        Lengkapi alasan sebelum {formatDate(report.dueOn)}; lewat dari itu laporan diputuskan
        otomatis.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {report.canComplete ? (
          <Button size="sm" variant="brand" onClick={onComplete}>
            Lengkapi
          </Button>
        ) : null}
        {onSendPhoto ? (
          <Button size="sm" variant="outline" onClick={onSendPhoto}>
            <Camera />{" "}
            {report.locationPhoto.status === "PRESENT"
              ? "Ambil ulang foto lokasi"
              : "Kirim bukti lokasi"}
          </Button>
        ) : null}
        {onCancel ? (
          <Button size="sm" variant="ghost" disabled={cancelling} onClick={onCancel}>
            Batalkan
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** TM-D38/D39/D40: lapor cepat tanpa jenis — rentang ≤ 7 hari, mulai paling jauh 7 hari ke belakang. */
function ReportDialog({
  quota,
  onClose,
}: {
  quota: { month: string; limit: number; used: number };
  onClose: () => void;
}) {
  const types = useLeaveTypes();
  const { create } = useLeaveReportActions();
  const today = todayIn();
  const earliest = addDays(today, -QUICK_REPORT_WINDOW_DAYS);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [typeId, setTypeId] = useState("");
  const left = Math.max(0, quota.limit - quota.used);
  const active = (types.data ?? []).filter((t) => t.isActive);
  const tooEarly = startDate < earliest;
  const tooLong = endDate > addDays(startDate, QUICK_REPORT_MAX_DAYS - 1);
  const valid = left > 0 && !tooEarly && !tooLong && endDate >= startDate;
  const submit = async () => {
    try {
      await create.mutateAsync({ startDate, endDate, ...(typeId ? { leaveTypeId: typeId } : {}) });
      toast.success("Laporan terkirim. Lengkapi alasan agar diproses Atasan & HR.");
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Saya tidak masuk</DialogTitle>
          <DialogDescription>
            Lapor dulu, lengkapi alasan dan jenisnya setelah itu. Belum diputuskan sampai alasan
            dilengkapi.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <AlertTriangle />
            <AlertDescription className="text-current">
              Sisa kuota lapor cepat bulan ini: <b>{left}</b> dari {quota.limit}. Laporan yang
              dibatalkan tetap dihitung. Boleh mulai {QUICK_REPORT_WINDOW_DAYS} hari ke belakang
              sampai hari mendatang, maksimal {QUICK_REPORT_MAX_DAYS} hari kalender.
            </AlertDescription>
          </Alert>
          {left === 0 ? (
            <Alert variant="destructive">
              <AlertDescription className="text-destructive/90">
                Kuota lapor cepat bulan ini habis. Gunakan “Ajukan” untuk cuti, izin, atau sakit.
              </AlertDescription>
            </Alert>
          ) : null}
          <DateRangePicker
            idPrefix="lr"
            fromLabel="Mulai"
            toLabel="Selesai"
            maxDays={QUICK_REPORT_MAX_DAYS}
            invalid={tooEarly || tooLong}
            value={{ from: startDate, to: endDate }}
            onChange={(r) => {
              setStartDate(r.from);
              setEndDate(r.to < r.from ? r.from : r.to);
            }}
          />
          {tooEarly ? (
            <p className="text-destructive text-xs">
              Paling awal {formatDate(earliest)} ({QUICK_REPORT_WINDOW_DAYS} hari ke belakang).
            </p>
          ) : null}
          {tooLong ? (
            <p className="text-destructive text-xs">
              Satu laporan maksimal {QUICK_REPORT_MAX_DAYS} hari kalender.
            </p>
          ) : null}
          <div className="space-y-1.5">
            <Label>Jenis (opsional)</Label>
            <FormSelect
              value={typeId}
              onChange={setTypeId}
              placeholder="Pilih nanti"
              noneLabel="Pilih nanti"
              options={active.map((t) => ({
                value: t.id,
                label: `${t.name} (${LEAVE_CATEGORY_LABELS[t.category as LeaveCategory]})`,
              }))}
            />
            <p className="text-muted-foreground text-xs">
              Hanya draf; jenis final dipilih saat melengkapi.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="brand"
            disabled={!valid || create.isPending}
            onClick={() => void submit()}
          >
            {create.isPending ? "Mengirim…" : "Kirim laporan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** TM-D38/D56: melengkapi laporan (jenis + alasan + lampiran) → pengajuan berjenjang. */
function CompleteDialog({ report, onClose }: { report: LeaveReport; onClose: () => void }) {
  const types = useLeaveTypes();
  const preview = useLeavePreview();
  const { complete } = useLeaveReportActions();
  const [typeId, setTypeId] = useState(report.leaveType?.id ?? "");
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [photo, setPhoto] = useState<CapturedLocationPhoto | null>(null);
  const active = (types.data ?? []).filter((t) => t.isActive);
  const type = active.find((t) => t.id === typeId);
  const p = preview.data;
  const carried = report.locationPhoto.status === "PRESENT";
  const rule = useLocationRule(
    Boolean(type?.requiresLocationPhoto),
    report.startDate,
    report.endDate,
    carried,
  );

  useEffect(() => {
    if (!typeId) return;
    preview.mutate({ leaveTypeId: typeId, startDate: report.startDate, endDate: report.endDate });
  }, [typeId, report.startDate, report.endDate, preview.mutate]);

  const submit = async () => {
    try {
      await complete.mutateAsync({
        id: report.id,
        leaveTypeId: typeId,
        reason,
        file,
        locationPhoto: rule.phase === "DURING" ? photo : null,
      });
      toast.success("Alasan dilengkapi. Pengajuan dikirim ke Atasan & HR.");
      onClose();
    } catch (e) {
      toast.error(locationErrorMessage(e));
    }
  };
  const valid =
    Boolean(type) &&
    reason.trim().length >= 3 &&
    (!p?.documentRequired || file !== null) &&
    (!rule.required || photo !== null) &&
    (p?.expiredYear ?? null) === null;
  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Lengkapi laporan</DialogTitle>
          <DialogDescription>
            {dateRange(report.startDate, report.endDate)} · {report.days} hari kerja. Setelah
            dilengkapi, pengajuan diputuskan Atasan & HR.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Jenis</Label>
            <FormSelect
              value={typeId}
              onChange={setTypeId}
              placeholder="Pilih jenis"
              options={active.map((t) => ({
                value: t.id,
                label: `${t.name} (${LEAVE_CATEGORY_LABELS[t.category as LeaveCategory]})`,
              }))}
            />
            {type?.documentLabel ? (
              <p className="text-muted-foreground text-xs">
                Berkas: <span className="text-foreground">{type.documentLabel}</span> —{" "}
                {documentRule(type.documentRequiredAfterDays)}
              </p>
            ) : null}
          </div>
          {preview.isPending ? <Skeleton className="h-10" /> : null}
          {preview.isError ? (
            <p className="text-destructive text-sm">{errorMessage(preview.error)}</p>
          ) : null}
          {p && type ? (
            <p className="bg-muted/50 rounded-lg p-3 text-sm">
              <b>{p.days}</b> hari kerja terhitung
              {type.category === "ANNUAL" ? ", dipotong dari saldo cuti." : "."}
            </p>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="lc-reason">Alasan</Label>
            <Textarea
              id="lc-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lc-file">
              Lampiran{type?.documentLabel ? ` — ${type.documentLabel}` : ""}{" "}
              {p?.documentRequired ? (
                <span className="text-destructive">* wajib</span>
              ) : (
                <span className="text-muted-foreground font-normal">(opsional)</span>
              )}
            </Label>
            <Input
              id="lc-file"
              type="file"
              accept={LEAVE_ATTACHMENT_TYPES.join(",")}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <LocationPhotoField rule={rule} value={photo} onChange={setPhoto} carried={carried} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="brand"
            disabled={!valid || complete.isPending}
            onClick={() => void submit()}
          >
            {complete.isPending ? "Mengirim…" : "Kirim"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** TM-D9: rujukan pengajuan lama yang ditolak (badge di kartu & tabel persetujuan). */
export function ResubmittedFromNote({ request }: { request: LeaveRequest }) {
  const from = request.resubmittedFrom;
  if (!from) return null;
  return (
    <p className="text-muted-foreground text-xs">
      Pengajuan ulang dari {dateRange(from.startDate, from.endDate)}.{" "}
      {from.rejectionNote ? (
        <span className="text-foreground">Sebelumnya ditolak: {from.rejectionNote}</span>
      ) : (
        "Sebelumnya ditolak."
      )}
    </p>
  );
}

/**
 * Detail pengajuan (baca saja) di panel samping, seperti detail karyawan. Isi (`children`) ditaruh di
 * dalam kartu; keputusan (`footer`) memakai Dialog sendiri untuk yang butuh isian/konfirmasi.
 */
export function RequestDetailSheet({
  request,
  onClose,
  footer,
  children,
}: {
  request: LeaveRequest;
  onClose: () => void;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent aria-describedby="leave-detail-desc">
        <SheetHeader className="pr-14">
          <SheetTitle>Detail pengajuan</SheetTitle>
          <SheetDescription id="leave-detail-desc">
            {request.type.name} · {dateRange(request.startDate, request.endDate)}
          </SheetDescription>
        </SheetHeader>
        <ul className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          <RequestCard request={request}>{children}</RequestCard>
        </ul>
        {footer ? <div className="bg-background border-t px-6 py-4">{footer}</div> : null}
      </SheetContent>
    </Sheet>
  );
}

function RequestDialog({
  onClose,
  resubmit,
}: {
  onClose: () => void;
  /** TM-D9: pengajuan ditolak yang diajukan ulang — jenis & alasan terisi, mulai minimal besok. */
  resubmit?: LeaveRequest | undefined;
}) {
  const types = useLeaveTypes();
  const preview = useLeavePreview();
  const { create } = useLeaveActions();
  const tomorrow = addDays(todayIn(), 1);
  const [typeId, setTypeId] = useState(resubmit?.type.id ?? "");
  const [startDate, setStartDate] = useState(tomorrow);
  const [endDate, setEndDate] = useState(tomorrow);
  const [reason, setReason] = useState(resubmit?.reason ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [photo, setPhoto] = useState<CapturedLocationPhoto | null>(null);
  const active = (types.data ?? []).filter((t) => t.isActive);
  const type = active.find((t) => t.id === typeId);
  const p = preview.data;
  const rule = useLocationRule(Boolean(type?.requiresLocationPhoto), startDate, endDate);

  // Pratinjau ulang setiap kali jenis/rentang berubah.
  useEffect(() => {
    if (!typeId || !startDate || !endDate || endDate < startDate) return;
    preview.mutate({ leaveTypeId: typeId, startDate, endDate });
  }, [typeId, startDate, endDate, preview.mutate]);

  const submit = async () => {
    try {
      await create.mutateAsync({
        leaveTypeId: typeId,
        startDate,
        endDate,
        reason,
        file,
        locationPhoto: rule.phase === "DURING" ? photo : null,
        ...(resubmit ? { resubmitOfId: resubmit.id } : {}),
      });
      toast.success(
        resubmit ? "Pengajuan ulang dikirim ke Atasan & HR." : "Pengajuan dikirim ke Atasan & HR.",
      );
      onClose();
    } catch (e) {
      toast.error(locationErrorMessage(e));
    }
  };
  // Izin boleh melebihi batas (kelebihan memotong cuti tahunan); batas hanya mengikat untuk sakit.
  const tooMany = Boolean(
    type?.category === "SICK" && type.maxDaysPerRequest && p && p.days > type.maxDaysPerRequest,
  );
  // TM-D9: pengajuan ulang hanya untuk tanggal ke depan (besok atau setelahnya).
  const startTooEarly = Boolean(resubmit) && startDate < tomorrow;
  const expired = p?.expiredYear ?? null;
  // TM-D50: saldo cuti tahunan tidak cukup → tidak bisa dikirim (tanpa hutang baru).
  const shortfall = p?.shortfallDays ?? 0;
  const chargeYear = p?.charges[0]?.year;
  const available = p?.balances.find((b) => b.year === chargeYear)?.balance ?? 0;
  const valid =
    Boolean(type && p && p.days > 0 && p.conflicts.length === 0 && !tooMany) &&
    expired === null &&
    shortfall === 0 &&
    !startTooEarly &&
    reason.trim().length >= 3 &&
    (!p?.documentRequired || file !== null) &&
    (!rule.required || photo !== null);

  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {resubmit ? "Ajukan ulang pengajuan yang ditolak" : "Ajukan cuti, izin, atau sakit"}
          </DialogTitle>
          <DialogDescription>
            {resubmit
              ? `Pengajuan ${dateRange(resubmit.startDate, resubmit.endDate)} ditolak. Pilih tanggal baru mulai besok; pengajuan ulang diputuskan lagi oleh Atasan & HR.`
              : "Hari OFF jadwal dan tanggal merah tidak dihitung."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Jenis</Label>
            <FormSelect
              value={typeId}
              onChange={setTypeId}
              placeholder="Pilih jenis"
              options={active.map((t) => ({
                value: t.id,
                label: `${t.name} (${LEAVE_CATEGORY_LABELS[t.category as LeaveCategory]})`,
              }))}
            />
            {type?.description || type?.documentLabel ? (
              <div className="bg-muted/50 space-y-0.5 rounded-md px-2.5 py-2 text-xs">
                {type.description ? <p>{type.description}</p> : null}
                {type.documentLabel ? (
                  <p className="text-muted-foreground">
                    Berkas: <span className="text-foreground">{type.documentLabel}</span> —{" "}
                    {documentRule(type.documentRequiredAfterDays)}
                  </p>
                ) : null}
              </div>
            ) : null}
            {type?.category === "PERMIT" && type.maxDaysPerRequest === 0 ? (
              <p className="text-muted-foreground text-xs">
                Semua hari memotong cuti tahunan (tidak ada jatah sendiri).
              </p>
            ) : type?.maxDaysPerRequest ? (
              <p className="text-muted-foreground text-xs">
                {type.category === "PERMIT"
                  ? `Jatah ${type.maxDaysPerRequest} hari per pengajuan; kelebihannya memotong cuti tahunan.`
                  : `Maksimal ${type.maxDaysPerRequest} hari per pengajuan.`}
              </p>
            ) : null}
          </div>
          <DateRangePicker
            idPrefix="lv"
            fromLabel="Mulai"
            toLabel="Selesai"
            invalid={startTooEarly}
            value={{ from: startDate, to: endDate }}
            onChange={(r) => {
              setStartDate(r.from);
              setEndDate(r.to < r.from ? r.from : r.to);
            }}
          />
          {startTooEarly ? (
            <p className="text-destructive text-xs">
              Pengajuan ulang hanya untuk tanggal ke depan — mulai paling cepat{" "}
              {formatDate(tomorrow)}.
            </p>
          ) : null}
          {preview.isPending ? <Skeleton className="h-14" /> : null}
          {preview.isError ? (
            <p className="text-destructive text-sm">{errorMessage(preview.error)}</p>
          ) : null}
          {p && type ? (
            <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm">
              <p>
                <b>{p.days}</b> hari kerja terhitung
                {p.dates.length ? `: ${p.dates.map((d) => d.slice(8)).join(", ")}` : ""}
              </p>
              {type.category === "ANNUAL" ? (
                <p className="text-muted-foreground text-xs">
                  Dipotong dari{" "}
                  {p.charges.map((c) => `${c.days} hari saldo ${c.year}`).join(" + ") || "—"}.
                </p>
              ) : p.annualDays > 0 ? (
                <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                  <AlertTriangle />
                  <AlertDescription className="text-current">
                    {type.maxDaysPerRequest === 0 ? (
                      <>
                        Semua hari {type.name} memotong cuti tahunan: <b>{p.annualDays} hari</b> (
                        {p.charges.map((c) => `saldo ${c.year}`).join(" + ")}).
                      </>
                    ) : (
                      <>
                        <b>{p.days - p.annualDays}</b> hari {type.name} +{" "}
                        <b>{p.annualDays} hari memotong cuti tahunan</b> (
                        {p.charges.map((c) => `saldo ${c.year}`).join(" + ")}) karena melebihi jatah{" "}
                        {type.maxDaysPerRequest} hari.
                      </>
                    )}
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-muted-foreground text-xs">Tidak memotong saldo cuti tahunan.</p>
              )}
              {shortfall > 0 && expired === null ? (
                <Alert variant="destructive">
                  <AlertDescription className="text-destructive/90">
                    Saldo cuti tahunan {chargeYear} tidak cukup: sisa {available} hari
                    {available < 0 ? " (hutang)" : ""}, dibutuhkan{" "}
                    {p.charges.reduce((n, c) => n + c.days, 0)} hari. Kurangi jumlah hari atau pilih
                    jenis lain.
                  </AlertDescription>
                </Alert>
              ) : null}
              {expired !== null ? (
                <Alert variant="destructive">
                  <AlertDescription className="text-destructive/90">
                    Saldo cuti {expired} sudah hangus (berlaku s.d.{" "}
                    {formatDate(leaveBalanceLastDay(expired))}). Cuti tahunan untuk tanggal ini
                    tidak dapat diajukan.
                  </AlertDescription>
                </Alert>
              ) : null}
              {p.days === 0 ? (
                <Alert variant="destructive">
                  <AlertDescription className="text-destructive/90">
                    Tidak ada hari kerja jadwal di rentang ini.
                  </AlertDescription>
                </Alert>
              ) : null}
              {tooMany ? (
                <Alert variant="destructive">
                  <AlertDescription className="text-destructive/90">
                    Melebihi kuota jenis ini.
                  </AlertDescription>
                </Alert>
              ) : null}
              {p.conflicts.length ? (
                <Alert variant="destructive">
                  <AlertDescription className="text-destructive/90">
                    Sudah ada absen pada: {p.conflicts.join(", ")}.
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="lv-reason">Alasan</Label>
            <Textarea
              id="lv-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lv-file">
              Lampiran{type?.documentLabel ? ` — ${type.documentLabel}` : ""}{" "}
              {p?.documentRequired ? (
                <span className="text-destructive">* wajib</span>
              ) : (
                <span className="text-muted-foreground font-normal">(opsional)</span>
              )}
            </Label>
            <Input
              id="lv-file"
              type="file"
              accept={LEAVE_ATTACHMENT_TYPES.join(",")}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {file ? (
              <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Paperclip className="size-3" /> {file.name}
              </p>
            ) : null}
          </div>
          <LocationPhotoField rule={rule} value={photo} onChange={setPhoto} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="brand"
            disabled={!valid || create.isPending}
            onClick={() => void submit()}
          >
            {create.isPending ? "Mengirim…" : "Kirim"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
