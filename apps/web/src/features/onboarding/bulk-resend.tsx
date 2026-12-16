import { MailPlus, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ReasonTooltip } from "@/components/reason-tooltip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useStoredCompanyId } from "@/features/employee/company-scope";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useResendInvitations } from "./api";
import type { OnboardingCandidateRow } from "./schemas";

// ONB-D9: centang baris + kirim ulang undangan massal (masuk antrean, hasil per orang).

/** Sama dengan batas server (BULK_RESEND_MAX). */
const MAX = 100;

export interface Recipient {
  id: string;
  fullName: string;
  email: string | null;
}

/** Pilihan bertahan lintas halaman/urutan/filter; hilang saat PT di top bar diganti. */
export function useRecipientSelection() {
  const [selected, setSelected] = useState<ReadonlyMap<string, Recipient>>(new Map());
  const companyId = useStoredCompanyId();
  const lastCompany = useRef(companyId);
  useEffect(() => {
    if (lastCompany.current === companyId) return;
    lastCompany.current = companyId;
    setSelected(new Map());
  }, [companyId]);
  const set = (rows: Pick<OnboardingCandidateRow, keyof Recipient>[], checked: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const { id, fullName, email } of rows) {
        if (checked) next.set(id, { id, fullName, email });
        else next.delete(id);
      }
      return next;
    });
  const removeIds = (ids: string[]) =>
    setSelected((prev) => new Map([...prev].filter(([id]) => !ids.includes(id))));
  return { selected, set, removeIds, clear: () => setSelected(new Map()) };
}

/** Aksi di toolbar tabel, di samping Filter: selalu terlihat, nonaktif sebelum ada pilihan. */
export function BulkResendActions({
  count,
  onOpen,
  onClear,
}: {
  count: number;
  onOpen: () => void;
  onClear: () => void;
}) {
  const reason =
    count === 0
      ? "Centang karyawan dulu"
      : count > MAX
        ? `Maksimal ${MAX} orang per kirim. Kurangi pilihan dulu.`
        : null;
  return (
    <>
      {count > 0 ? (
        <Button
          variant="ghost"
          className="h-9 px-2.5 sm:px-3"
          aria-label="Hapus pilihan"
          onClick={onClear}
        >
          {/* HP: ikon saja supaya toolbar tetap satu baris dan tabel tidak bergeser. */}
          <X aria-hidden /> <span className="hidden sm:inline">Hapus pilihan</span>
        </Button>
      ) : null}
      <ReasonTooltip reason={reason}>
        <Button
          variant="outline"
          className="h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={reason ? true : undefined}
          aria-label={
            count > 0 ? `Kirim ulang undangan (${count} dipilih)` : "Kirim ulang undangan"
          }
          onClick={reason ? undefined : onOpen}
        >
          <Send aria-hidden />
          <span>
            Kirim ulang<span className="hidden sm:inline"> undangan</span>
          </span>
          {count > 0 ? (
            <span className="bg-foreground text-background ml-0.5 rounded-full px-1.5 text-xs tabular-nums">
              {count}
            </span>
          ) : null}
        </Button>
      </ReasonTooltip>
    </>
  );
}

type ResultRow = Recipient & { message?: string };
interface Result {
  queued: ResultRow[];
  alreadyQueued: ResultRow[];
  /** Gangguan sesaat → tetap terpilih. */
  retry: ResultRow[];
  /** Tidak (lagi) layak → dilepas dari pilihan. */
  ineligible: ResultRow[];
  limits: { perRun: number; perHour: number };
}

function ResultList({ title, rows, tone }: { title: string; rows: ResultRow[]; tone?: "error" }) {
  if (!rows.length) return null;
  return (
    <section aria-label={title} className="space-y-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="divide-y rounded-lg border">
        {rows.map((r) => (
          <li key={r.id} className="px-3 py-2 text-sm">
            <p className="font-medium">{r.fullName}</p>
            <p
              className={cn(
                "text-xs",
                tone ? "text-destructive" : "text-muted-foreground truncate",
              )}
            >
              {r.message ?? r.email}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function resultSummary({ queued, alreadyQueued, retry, ineligible, limits }: Result): string {
  const failed = retry.length + ineligible.length;
  const parts = [
    `${queued.length} undangan masuk antrean`,
    alreadyQueued.length ? `${alreadyQueued.length} sudah dalam antrean` : null,
    failed ? `${failed} gagal` : null,
  ].filter(Boolean);
  const next =
    queued.length || alreadyQueued.length
      ? " Email belum keluar sampai antrean dikirim; tekan Kirim antrean sekarang, atau tunggu pengiriman otomatis harian."
      : "";
  const limit =
    queued.length > limits.perRun
      ? ` Maksimal ${limits.perRun} email per klik dan ${limits.perHour} per jam.`
      : "";
  return `${parts.join(", ")}.${next}${limit}`;
}

export function BulkResendDialog({
  open,
  onOpenChange,
  recipients,
  outsideCount,
  onRemove,
  onProcess,
  processing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipients: Recipient[];
  /** Terpilih tetapi tidak tampil di halaman/filter sekarang. */
  outsideCount: number;
  onRemove: (ids: string[]) => void;
  onProcess: () => Promise<void>;
  processing: boolean;
}) {
  const resend = useResendInvitations();
  const [result, setResult] = useState<Result | null>(null);
  const busy = useRef(false);

  const close = (next: boolean) => {
    if (busy.current) return;
    onOpenChange(next);
    if (!next) setResult(null);
  };
  const submit = async () => {
    // Klik ganda sebelum render berikutnya: `isPending` belum berubah, ref sudah.
    if (busy.current) return;
    busy.current = true;
    try {
      const { queued, alreadyQueued, failed, sendLimits } = await resend.mutateAsync(
        recipients.map((r) => r.id),
      );
      const byId = new Map(recipients.map((r) => [r.id, r]));
      const failedRows = (retryable: boolean) =>
        failed.flatMap((f) => {
          const person = byId.get(f.employeeId);
          return person && f.retryable === retryable ? [{ ...person, message: f.message }] : [];
        });
      const next: Result = {
        queued: queued.flatMap((id) => byId.get(id) ?? []),
        alreadyQueued: alreadyQueued.flatMap((id) => byId.get(id) ?? []),
        retry: failedRows(true),
        ineligible: failedRows(false),
        limits: sendLimits,
      };
      setResult(next);
      // Hanya gangguan sesaat yang tetap terpilih; mengulang yang lain pasti ditolak lagi.
      const keep = new Set(next.retry.map((r) => r.id));
      onRemove(recipients.map((r) => r.id).filter((id) => !keep.has(id)));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      busy.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[85dvh] flex-col">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>Hasil kirim ulang undangan</DialogTitle>
              <DialogDescription>{resultSummary(result)}</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 space-y-4 overflow-y-auto">
              <ResultList title="Gagal, masih terpilih" rows={result.retry} tone="error" />
              <ResultList
                title="Tidak bisa dikirimi undangan"
                rows={result.ineligible}
                tone="error"
              />
              <ResultList title="Masuk antrean" rows={result.queued} />
              <ResultList title="Sudah dalam antrean" rows={result.alreadyQueued} />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => close(false)}>
                Tutup
              </Button>
              {result.queued.length || result.alreadyQueued.length ? (
                <Button
                  disabled={processing}
                  onClick={async () => {
                    await onProcess();
                    close(false);
                  }}
                >
                  <MailPlus aria-hidden /> {processing ? "Mengirim…" : "Kirim antrean sekarang"}
                </Button>
              ) : null}
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Kirim ulang undangan</DialogTitle>
              <DialogDescription>
                Undangan untuk {recipients.length} orang akan masuk antrean.
                {outsideCount
                  ? ` ${outsideCount} di antaranya tidak tampil di tabel sekarang.`
                  : ""}
              </DialogDescription>
            </DialogHeader>
            <ul
              aria-label="Penerima"
              className="min-h-0 divide-y overflow-y-auto rounded-lg border"
            >
              {recipients.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-2 pr-2 pl-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{r.fullName}</p>
                    <p className="text-muted-foreground truncate text-xs">
                      {r.email ?? "Belum punya email"}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Keluarkan ${r.fullName}`}
                    disabled={resend.isPending}
                    onClick={() => {
                      onRemove([r.id]);
                      if (recipients.length === 1) close(false);
                    }}
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="ghost" disabled={resend.isPending} onClick={() => close(false)}>
                Batal
              </Button>
              <Button disabled={resend.isPending || recipients.length === 0} onClick={submit}>
                {resend.isPending ? "Memasukkan…" : `Masukkan ${recipients.length} ke antrean`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
