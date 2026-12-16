import { ONBOARDING_BULK_RESEND_MAX } from "@hris/shared";
import { MailPlus, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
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

// ONB-D9: mode pilih di tabel Penerimaan + kirim ulang undangan massal (masuk antrean, hasil per orang).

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
  /** Menambah sampai batas per kirim; selebihnya diberi tahu, bukan dipilih diam-diam. */
  const set = (rows: Pick<OnboardingCandidateRow, keyof Recipient>[], checked: boolean) => {
    const next = new Map(selected);
    let skipped = 0;
    for (const { id, fullName, email } of rows) {
      if (!checked) next.delete(id);
      else if (next.has(id) || next.size < ONBOARDING_BULK_RESEND_MAX)
        next.set(id, { id, fullName, email });
      else skipped += 1;
    }
    setSelected(next);
    if (skipped)
      toast.info(`Maksimal ${ONBOARDING_BULK_RESEND_MAX} orang per kirim.`, {
        description: `${skipped} orang belum terpilih. Kirim yang ini dulu, lalu pilih sisanya.`,
      });
  };
  const removeIds = (ids: string[]) =>
    setSelected((prev) => new Map([...prev].filter(([id]) => !ids.includes(id))));
  return { selected, set, removeIds, clear: () => setSelected(new Map()) };
}

/** Bar aksi untuk baris tercentang, di footer tabel. */
export function BulkResendBar({
  count,
  onOpen,
  onClear,
}: {
  count: number;
  onOpen: () => void;
  onClear: () => void;
}) {
  const button =
    "text-background hover:bg-background/15 hover:text-background dark:hover:bg-background/15 h-8 px-2.5";
  return (
    <section
      aria-label="Aksi untuk yang dipilih"
      className="bg-foreground text-background animate-in fade-in-0 slide-in-from-bottom-1 flex w-full items-center gap-1 rounded-lg py-1 pr-1 pl-3 text-sm shadow-md duration-150 motion-reduce:animate-none sm:w-auto"
    >
      <p aria-live="polite" className="mr-auto whitespace-nowrap tabular-nums sm:mr-2">
        {count} <span className="max-sm:sr-only">orang </span>dipilih
      </p>
      <span aria-hidden className="bg-background/25 hidden h-4 w-px sm:block" />
      <Button
        variant="ghost"
        size="sm"
        className={button}
        aria-label="Hapus pilihan"
        onClick={onClear}
      >
        <X aria-hidden />
        <span>
          Hapus<span className="max-sm:hidden"> pilihan</span>
        </span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className={button}
        aria-label="Kirim ulang undangan"
        onClick={onOpen}
      >
        <Send aria-hidden />
        <span>
          Kirim ulang<span className="max-sm:hidden"> undangan</span>
        </span>
      </Button>
    </section>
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
