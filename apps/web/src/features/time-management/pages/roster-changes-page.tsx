import { OFF_CODE } from "@hris/shared";
import { ArrowRightLeft, Check, Inbox, Plus, Repeat, X } from "lucide-react";
import { useState } from "react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { FormSelect } from "@/components/form-select";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/features/auth/api";
import type { Me } from "@/features/auth/schemas";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { tmAccess } from "../access";
import {
  useCrews,
  useDecideApproval,
  useRosterChangeActions,
  useRosterChanges,
  useShifts,
} from "../api";
import {
  ApprovalSteps,
  addDays,
  ChangeStatusBadge,
  todayIn,
  workDateLabel,
} from "../components/display";
import { RosterEditList, useRosterEditInbox } from "../components/roster-edit-list";
import type { RosterChange } from "../schemas";
import { useRosterCompany } from "./roster-page";

// D-069: pengajuan perubahan / tukar shift. Tukar: rekan setuju dulu, lalu Atasan + HR paralel; saat
// disetujui roster diperbarui otomatis (sumber "perubahan disetujui").

export function RosterChangesPage() {
  const me = useMe().data as Me;
  const canRequest = me.employeeId !== null;
  const canDecide = tmAccess.decideRosterChanges(me);
  const canSubmitEdits = tmAccess.manageRoster(me);
  const edits = useRosterEditInbox(canDecide);
  const mine = useRosterChanges("mine", canRequest);
  const inbox = useRosterChanges("inbox", canDecide);
  const [createOpen, setCreateOpen] = useState(false);
  // Bingkai HP /absen: tombol di bawah judul, lebar penuh 48 px (header PageHeader memakai breakpoint layar).
  const absen = useLocation().pathname.startsWith("/absen");
  const createButton = canRequest ? (
    <Button
      variant="brand"
      className={absen ? "mb-4 h-12 w-full" : undefined}
      onClick={() => setCreateOpen(true)}
    >
      <Plus /> Ajukan perubahan
    </Button>
  ) : null;
  const consents = (mine.data ?? []).filter((c) => c.awaitingMyConsent);
  const own = (mine.data ?? []).filter((c) => !c.awaitingMyConsent);
  const defaultTab =
    canDecide && (inbox.data?.length ?? 0) > 0
      ? "inbox"
      : canDecide && (edits.data?.length ?? 0) > 0
        ? "hr-edits"
        : canRequest
          ? "mine"
          : "inbox";

  return (
    <div>
      <PageHeader
        title="Perubahan Jadwal"
        description="Ganti shift atau tukar dengan rekan. Tukar perlu persetujuan rekan, lalu Atasan dan HR."
        actions={absen ? null : createButton}
      />
      {absen ? createButton : null}
      <Tabs defaultValue={defaultTab}>
        <TabsList>
          {canRequest ? <TabsTrigger value="mine">Pengajuan saya</TabsTrigger> : null}
          {canRequest ? (
            <TabsTrigger value="consent">
              Permintaan tukar{consents.length ? ` (${consents.length})` : ""}
            </TabsTrigger>
          ) : null}
          {canDecide ? (
            <TabsTrigger value="inbox">
              Perlu keputusan{inbox.data?.length ? ` (${inbox.data.length})` : ""}
            </TabsTrigger>
          ) : null}
          {canDecide ? (
            <TabsTrigger value="hr-edits">
              Perubahan dari HR{edits.data?.length ? ` (${edits.data.length})` : ""}
            </TabsTrigger>
          ) : null}
          {canSubmitEdits ? <TabsTrigger value="my-edits">Diajukan saya (HR)</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="mine" className="mt-4">
          <ChangeList query={mine} rows={own} empty="Belum ada pengajuan." mode="mine" />
        </TabsContent>
        <TabsContent value="consent" className="mt-4">
          <ChangeList
            query={mine}
            rows={consents}
            empty="Tidak ada permintaan tukar shift."
            mode="consent"
          />
        </TabsContent>
        <TabsContent value="inbox" className="mt-4">
          <ChangeList
            query={inbox}
            rows={inbox.data ?? []}
            empty="Tidak ada yang perlu diputuskan."
            mode="inbox"
          />
        </TabsContent>
        <TabsContent value="hr-edits" className="mt-4">
          <RosterEditList scope="inbox" enabled={canDecide} />
        </TabsContent>
        <TabsContent value="my-edits" className="mt-4">
          <RosterEditList scope="mine" enabled={canSubmitEdits} />
        </TabsContent>
      </Tabs>
      {createOpen ? <CreateDialog me={me} onClose={() => setCreateOpen(false)} /> : null}
    </div>
  );
}

function ChangeList({
  query,
  rows,
  empty,
  mode,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown };
  rows: RosterChange[];
  empty: string;
  mode: "mine" | "consent" | "inbox";
}) {
  if (query.isPending) return <Skeleton className="h-40" />;
  if (query.isError)
    return <EmptyState icon={Inbox} title="Gagal memuat" description={errorMessage(query.error)} />;
  if (rows.length === 0) return <EmptyState icon={Inbox} title={empty} />;
  return (
    <ul className="@container space-y-3">
      {rows.map((row) => (
        <ChangeCard key={row.id} row={row} mode={mode} />
      ))}
    </ul>
  );
}

// Wadah sempit (bingkai HP): tombol 48 px berbagi lebar; wadah ≥ 448 px: ukuran sm seperti admin.
const TOUCH = "h-12 flex-1 @md:h-8 @md:flex-none";

function ChangeCard({ row, mode }: { row: RosterChange; mode: "mine" | "consent" | "inbox" }) {
  const { respond, cancel } = useRosterChangeActions();
  const decide = useDecideApproval();
  const [note, setNote] = useState("");
  const approval = row.approval;
  const canAct =
    mode === "inbox" &&
    approval?.status === "PENDING" &&
    (approval.canDecide || approval.canOverride);
  const overrideOnly = Boolean(approval && !approval.canDecide && approval.canOverride);
  const run = (decision: "APPROVED" | "REJECTED") => {
    if (!approval) return;
    if ((decision === "REJECTED" || overrideOnly) && !note.trim()) {
      toast.error(
        decision === "REJECTED" ? "Tulis alasan penolakan." : "Tulis alasan pengambilalihan.",
      );
      return;
    }
    decide.mutate(
      { requestId: approval.id, decision, note: note.trim() || undefined },
      {
        onSuccess: () =>
          toast.success(decision === "APPROVED" ? "Perubahan disetujui." : "Perubahan ditolak."),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };
  return (
    <li className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {row.employee.fullName}{" "}
            <span className="text-muted-foreground font-mono text-xs">
              {row.employee.employeeNumber ?? ""}
            </span>
          </p>
          <p className="text-sm">
            {workDateLabel(row.date)} ·{" "}
            {row.peer ? (
              <>
                <Repeat className="inline size-3.5" aria-hidden /> tukar dengan{" "}
                <b>{row.peer.fullName}</b> ({row.fromCode} ⇄ {row.toCode})
              </>
            ) : (
              <>
                <span className="font-mono">{row.fromCode}</span>{" "}
                <ArrowRightLeft className="inline size-3.5" aria-label="menjadi" />{" "}
                <span className="font-mono">{row.toCode}</span>
              </>
            )}
          </p>
          <p className="text-muted-foreground text-xs">
            Diajukan {formatDateTime(row.createdAt)} · “{row.reason}”
          </p>
        </div>
        <ChangeStatusBadge status={row.status} />
      </div>
      {approval ? <ApprovalSteps approval={approval} /> : null}
      {mode === "consent" ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className={TOUCH}
            disabled={respond.isPending}
            onClick={() =>
              respond.mutate(
                { id: row.id, accept: false },
                {
                  onSuccess: () => toast.success("Permintaan tukar ditolak."),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            <X /> Tolak
          </Button>
          <Button
            size="sm"
            variant="brand"
            className={TOUCH}
            disabled={respond.isPending}
            onClick={() =>
              respond.mutate(
                { id: row.id, accept: true },
                {
                  onSuccess: () => toast.success("Anda setuju; menunggu Atasan & HR."),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            <Check /> Setuju tukar
          </Button>
        </div>
      ) : null}
      {mode === "mine" && row.canCancel ? (
        <Button
          size="sm"
          variant="ghost"
          className="h-12 w-full @md:h-8 @md:w-auto"
          disabled={cancel.isPending}
          onClick={() =>
            cancel.mutate(row.id, {
              onSuccess: () => toast.success("Pengajuan dibatalkan."),
              onError: (e) => toast.error(errorMessage(e)),
            })
          }
        >
          Batalkan pengajuan
        </Button>
      ) : null}
      {canAct ? (
        <div className="space-y-2">
          <Textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              overrideOnly ? "Alasan pengambilalihan (wajib)" : "Catatan (wajib bila ditolak)"
            }
            aria-label="Catatan keputusan"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              className={TOUCH}
              disabled={decide.isPending}
              onClick={() => run("REJECTED")}
            >
              <X /> Tolak
            </Button>
            <Button
              size="sm"
              variant="brand"
              className={TOUCH}
              disabled={decide.isPending}
              onClick={() => run("APPROVED")}
            >
              <Check /> Setujui
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function CreateDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const { create } = useRosterChangeActions();
  const { companyId } = useRosterCompany();
  const shifts = useShifts(companyId || undefined);
  const crews = useCrews(companyId || undefined);
  const [mode, setMode] = useState<"change" | "swap">("change");
  const [date, setDate] = useState(addDays(todayIn(), 1));
  const [toCode, setToCode] = useState("");
  const [peerId, setPeerId] = useState("");
  const [reason, setReason] = useState("");
  const peers = (crews.data ?? [])
    .flatMap((c) => c.members.map((m) => ({ ...m, crew: c.name })))
    .filter((m) => m.employeeId !== me.employeeId);
  const submit = async () => {
    try {
      await create.mutateAsync({
        date,
        reason,
        ...(mode === "change" ? { toCode } : { peerEmployeeId: peerId }),
      });
      toast.success(
        mode === "swap"
          ? "Permintaan tukar dikirim ke rekan."
          : "Pengajuan dikirim ke Atasan & HR.",
      );
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const valid =
    reason.trim().length >= 3 && (mode === "change" ? Boolean(toCode) : Boolean(peerId));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ajukan perubahan jadwal</DialogTitle>
          <DialogDescription>
            Hari yang absennya sudah disetujui tidak bisa diubah.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Tabs value={mode} onValueChange={(v) => setMode(v as "change" | "swap")}>
            <TabsList className="w-full">
              <TabsTrigger value="change" className="flex-1">
                Ganti shift
              </TabsTrigger>
              <TabsTrigger value="swap" className="flex-1">
                Tukar dengan rekan
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="space-y-1.5">
            <Label htmlFor="rc-date">Tanggal</Label>
            <Input
              id="rc-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          {mode === "change" ? (
            <div className="space-y-1.5">
              <Label htmlFor="rc-to">Shift tujuan</Label>
              <FormSelect
                id="rc-to"
                value={toCode}
                onChange={setToCode}
                placeholder="Pilih shift"
                options={[
                  ...(shifts.data ?? [])
                    .filter((s) => !s.archived)
                    .map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })),
                  { value: OFF_CODE, label: "OFF · Libur" },
                ]}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="rc-peer">Rekan</Label>
              <FormSelect
                id="rc-peer"
                value={peerId}
                onChange={setPeerId}
                placeholder={peers.length ? "Pilih rekan" : "Tidak ada rekan di crew"}
                options={peers.map((p) => ({
                  value: p.employeeId,
                  label: `${p.fullName}${p.employeeNumber ? ` (${p.employeeNumber})` : ""} · ${p.crew}`,
                }))}
              />
              <p className="text-muted-foreground text-xs">
                Shift Anda dan rekan pada tanggal itu saling ditukar.
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="rc-reason">Alasan</Label>
            <Textarea
              id="rc-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="brand"
            // Nonaktif tetap terbaca (bukan hanya pudar).
            className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
            disabled={!valid || create.isPending}
            onClick={() => void submit()}
          >
            Kirim
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
