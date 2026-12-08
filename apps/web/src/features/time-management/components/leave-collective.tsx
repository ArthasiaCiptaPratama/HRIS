import { LEAVE_COLLECTIVE_TYPE_CODE } from "@hris/shared";
import { CalendarOff } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useHolidays } from "../api";
import {
  type LeaveRequest,
  type LeaveType,
  useIdempotencyKey,
  useLeaveActions,
} from "../leave-api";
import type { Holiday } from "../schemas";
import { addDays, workDateLabel } from "./display";
import { locationErrorMessage } from "./location-photo";

// TM-D93–D97: cuti bersama = "tidak masuk saja" — jenis terkunci, tanpa alasan/lampiran/foto.

/** Banner & pilihan tanggal: cuti bersama dari hari ini sampai sekian hari ke depan. */
export const COLLECTIVE_WINDOW_DAYS = 14;

export const isCollectiveType = (t: { code: string }) => t.code === LEAVE_COLLECTIVE_TYPE_CODE;

const rangeText = (start: string, end: string) =>
  start === end ? workDateLabel(start) : `${workDateLabel(start)} – ${workDateLabel(end)}`;

/** Hari cuti bersama dari 14 hari lalu s.d. 14 hari ke depan (dua tahun bila melintas Januari). */
export function useCollectiveHolidays(today: string): Holiday[] {
  const y1 = Number(addDays(today, -COLLECTIVE_WINDOW_DAYS).slice(0, 4));
  const y2 = Number(addDays(today, COLLECTIVE_WINDOW_DAYS).slice(0, 4));
  const a = useHolidays(y1);
  const b = useHolidays(y2, y2 !== y1);
  return [...(a.data ?? []), ...(y2 !== y1 ? (b.data ?? []) : [])].filter(
    (h) => h.kind === "COLLECTIVE_LEAVE",
  );
}

export interface CollectiveBlock {
  start: string;
  end: string;
  names: string[];
}

/** Hari cuti bersama berurutan (tanggal kalender bersambung) = satu blok = satu rentang pengajuan. */
export function collectiveBlocks(holidays: Holiday[], from: string, to: string): CollectiveBlock[] {
  const days = holidays
    .filter((h) => h.date >= from && h.date <= to)
    .sort((x, y) => x.date.localeCompare(y.date));
  const out: CollectiveBlock[] = [];
  for (const h of days) {
    const last = out[out.length - 1];
    if (last && addDays(last.end, 1) === h.date) {
      last.end = h.date;
      if (!last.names.includes(h.name)) last.names.push(h.name);
    } else out.push({ start: h.date, end: h.date, names: [h.name] });
  }
  return out;
}

/** Blok yang masih punya hari belum tertutup pengajuan aktif (menunggu/disetujui). */
export function openBlocks(blocks: CollectiveBlock[], requests: LeaveRequest[]): CollectiveBlock[] {
  const active = requests.filter((r) => r.status === "PENDING" || r.status === "APPROVED");
  return blocks.filter((b) => {
    for (let d = b.start; d <= b.end; d = addDays(d, 1)) {
      if (!active.some((r) => r.startDate <= d && d <= r.endDate)) return true;
    }
    return false;
  });
}

/** Alasan bawaan sama dengan yang diisi server: `Cuti bersama: {nama hari}`. */
export function collectiveReason(holidays: Holiday[], from: string, to: string): string {
  const names = [
    ...new Set(holidays.filter((h) => h.date >= from && h.date <= to).map((h) => h.name)),
  ];
  return names.length ? `Cuti bersama: ${names.join(", ")}`.slice(0, 500) : "";
}

/** Rentang tanggal kalender seluruhnya hari cuti bersama? (lapor cepat → jenis otomatis) */
export function allCollective(holidays: Holiday[], from: string, to: string): boolean {
  if (to < from) return false;
  const set = new Set(holidays.map((h) => h.date));
  for (let d = from; d <= to; d = addDays(d, 1)) if (!set.has(d)) return false;
  return true;
}

/** Jenis untuk pemilih biasa: Cuti bersama hanya bila ada cuti bersama mendatang. */
export function pickableTypes(types: LeaveType[], hasUpcoming: boolean): LeaveType[] {
  return hasUpcoming ? types : types.filter((t) => !isCollectiveType(t));
}

export function CollectiveBanner({
  blocks,
  onStart,
}: {
  blocks: CollectiveBlock[];
  onStart: () => void;
}) {
  const first = blocks[0];
  if (!first) return null;
  return (
    <section
      aria-label="Cuti bersama"
      className="bg-card flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 p-4"
    >
      <CalendarOff className="size-6 shrink-0 text-amber-600" aria-hidden />
      <p className="min-w-0 flex-1 text-base">
        Cuti bersama <span className="font-medium">{first.names.join(", ")}</span>,{" "}
        {rangeText(first.start, first.end)}.
        {blocks.length > 1 ? ` Ada ${blocks.length - 1} cuti bersama lain.` : ""} Tidak masuk?
      </p>
      <Button variant="brand" className="min-h-12 w-full sm:w-auto md:min-h-8" onClick={onStart}>
        Ajukan
      </Button>
    </section>
  );
}

export function CollectiveDialog({
  blocks,
  type,
  onClose,
}: {
  blocks: CollectiveBlock[];
  type: LeaveType | undefined;
  onClose: () => void;
}) {
  const { create } = useLeaveActions();
  const [index, setIndex] = useState(0);
  const block = blocks[index];
  const idem = useIdempotencyKey(`${type?.id}|${block?.start}|${block?.end}`);
  const submit = async () => {
    if (!type || !block) return;
    try {
      await create.mutateAsync({
        leaveTypeId: type.id,
        startDate: block.start,
        endDate: block.end,
        idempotencyKey: idem.key(),
      });
      idem.renew();
      toast.success("Pengajuan cuti bersama dikirim ke Atasan & HR.");
      onClose();
    } catch (e) {
      toast.error(locationErrorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ajukan cuti bersama</DialogTitle>
          <DialogDescription>Tanpa alasan, lampiran, atau foto</DialogDescription>
        </DialogHeader>
        {blocks.length === 0 ? (
          <p className="text-sm">
            Tidak ada cuti bersama dalam {COLLECTIVE_WINDOW_DAYS} hari ke depan
          </p>
        ) : blocks.length === 1 && block ? (
          <p className="bg-muted/50 rounded-lg p-3 text-base">
            <span className="font-medium">{block.names.join(", ")}</span>
            <span className="block">{rangeText(block.start, block.end)}</span>
          </p>
        ) : (
          <div role="radiogroup" aria-label="Tanggal cuti bersama" className="space-y-2">
            {blocks.map((b, i) => (
              <label
                key={b.start}
                className="has-[:checked]:border-primary flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border p-3 md:min-h-10"
              >
                <input
                  type="radio"
                  name="collective-block"
                  checked={i === index}
                  onChange={() => setIndex(i)}
                />
                <span>
                  <span className="font-medium">{b.names.join(", ")}</span>
                  <span className="block text-sm">{rangeText(b.start, b.end)}</span>
                </span>
              </label>
            ))}
          </div>
        )}
        <Alert>
          <AlertDescription>Memotong saldo cuti tahunan, boleh sampai minus.</AlertDescription>
        </Alert>
        {!type ? (
          <p className="text-destructive text-sm">Jenis Cuti bersama belum tersedia</p>
        ) : null}
        <DialogFooter className="max-md:[&_button]:min-h-12 [&_button:disabled]:bg-muted [&_button:disabled]:text-muted-foreground [&_button:disabled]:opacity-100">
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="brand"
            disabled={!type || !block || create.isPending}
            onClick={() => void submit()}
          >
            {create.isPending ? "Mengirim…" : "Kirim"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
