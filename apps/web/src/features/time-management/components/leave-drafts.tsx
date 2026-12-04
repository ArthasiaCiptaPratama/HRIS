import { LEAVE_DRAFT_INCOMPLETE, LEAVE_DRAFT_LIMIT, LEAVE_DRAFT_MAX } from "@hris/shared";
import { FilePen, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { type LeaveDraft, type LeaveType, useLeaveDraftActions } from "../leave-api";
import { workDateLabel } from "./display";
import { locationErrorMessage } from "./location-photo";

// TM-D81/D82/D84: draf pengajuan di server dan sinkron otomatis.

const FIELD_LABELS: Record<string, string> = {
  leaveTypeId: "jenis",
  startDate: "tanggal mulai",
  endDate: "tanggal selesai",
  reason: "alasan",
  attachmentPath: "lampiran",
};

function reasons(error: unknown): { reason?: string; fields?: unknown }[] {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return [];
  return error.details.filter((d): d is { reason?: string; fields?: unknown } => Boolean(d));
}

/** Galat draf berbahasa Indonesia; selebihnya (422 pengajuan biasa, foto lokasi) memakai pesan server. */
export function draftErrorMessage(error: unknown): string {
  const list = reasons(error);
  if (list.some((d) => d.reason === LEAVE_DRAFT_LIMIT))
    return `Maksimal ${LEAVE_DRAFT_MAX} draf. Hapus salah satu dulu.`;
  const incomplete = list.find((d) => d.reason === LEAVE_DRAFT_INCOMPLETE);
  if (incomplete) {
    const names = (Array.isArray(incomplete.fields) ? incomplete.fields : [])
      .map((f) => FIELD_LABELS[String(f)])
      .filter((n): n is string => Boolean(n));
    return names.length
      ? `Draf belum lengkap: ${[...new Set(names)].join(", ")}.`
      : "Draf belum lengkap, periksa isian.";
  }
  return locationErrorMessage(error);
}

const clock = (d: Date) => d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

function savedAgo(iso: string, now = Date.now()): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (min < 1) return "baru saja";
  if (min < 60) return `${min} menit lalu`;
  if (min < 1440) return `${Math.floor(min / 60)} jam lalu`;
  return `${Math.floor(min / 1440)} hari lalu`;
}

// ── Sinkron draf ─────────────────────────────────────────────────────────────────

export type DraftBody = {
  leaveTypeId: string | null;
  startDate: string;
  endDate: string;
  reason: string | null;
  attachmentPath: string | null;
  resubmitOfId: string | null;
};
type SyncStatus = "saved" | "saving" | "dirty" | "error";

/**
 * Satu antrean simpan: POST pertama selesai dulu (agar ada id), lalu PUT seluruh isi. Perubahan baru
 * menimpa yang menunggu; `getBody` dibaca saat simpan sungguhan (unggah lampiran ikut di sana).
 * Draf TIDAK dibuat otomatis: hanya `saveNow` yang membuatnya; setelah ada, perubahan disimpan ±2 dtk.
 */
export function useDraftSync(initial: LeaveDraft | null, getBody: () => Promise<DraftBody>) {
  const { create, update } = useLeaveDraftActions();
  const actions = useRef({ create: create.mutateAsync, update: update.mutateAsync });
  actions.current = { create: create.mutateAsync, update: update.mutateAsync };
  const bodyRef = useRef(getBody);
  bodyRef.current = getBody;
  const idRef = useRef(initial?.id ?? null);
  const dirty = useRef(false);
  const running = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [id, setId] = useState(initial?.id ?? null);
  const [status, setStatus] = useState<SyncStatus>("saved");
  const [savedAt, setSavedAt] = useState<Date | null>(initial ? new Date(initial.updatedAt) : null);

  const run = (): Promise<void> => {
    if (running.current) return running.current;
    const job = (async () => {
      try {
        while (dirty.current) {
          dirty.current = false;
          setStatus("saving");
          try {
            const body = await bodyRef.current();
            if (idRef.current === null) {
              const made = await actions.current.create(body);
              idRef.current = made.id;
              setId(made.id);
            } else {
              await actions.current.update({ id: idRef.current, body });
            }
            setSavedAt(new Date());
            setStatus(dirty.current ? "dirty" : "saved");
          } catch (e) {
            dirty.current = true;
            setStatus("error");
            throw e;
          }
        }
      } finally {
        running.current = null;
      }
    })();
    running.current = job;
    return job;
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    id,
    status,
    savedAt,
    /** Isi form berubah: bila draf sudah ada, simpan otomatis ±2 detik kemudian. */
    markDirty() {
      dirty.current = true;
      setStatus((s) => (s === "saving" ? s : "dirty"));
      if (idRef.current === null) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void run().catch(() => undefined), 2000);
    },
    /** Simpan sekarang (PUT seluruh isi, atau POST bila belum ada). Menolak bila gagal. */
    saveNow() {
      clearTimeout(timer.current);
      dirty.current = true;
      return run();
    },
    /** Selesaikan simpanan yang tertunda; tidak apa-apa bila tidak ada. */
    flush() {
      clearTimeout(timer.current);
      return dirty.current || running.current ? run() : Promise.resolve();
    },
    /** Dialog selesai (terkirim): jangan simpan apa pun lagi. */
    cancel() {
      clearTimeout(timer.current);
      dirty.current = false;
    },
  };
}

export function DraftStatus({ status, savedAt }: { status: SyncStatus; savedAt: Date | null }) {
  const text =
    status === "saving"
      ? "Menyimpan draf…"
      : status === "dirty"
        ? "Belum tersimpan"
        : status === "error"
          ? "Draf gagal tersimpan. Periksa koneksi, lalu coba lagi."
          : `Tersimpan sebagai draf${savedAt ? ` · ${clock(savedAt)}` : ""}`;
  return (
    <p
      role="status"
      className={status === "error" ? "text-destructive text-sm" : "text-muted-foreground text-sm"}
    >
      <FilePen className="mr-1 inline size-3.5" aria-hidden /> {text}
    </p>
  );
}

// ── Panel di dalam dialog pengajuan ──────────────────────────────────────────────

export function CloseConfirmPanel({
  busy,
  onSave,
  onDiscard,
  onBack,
}: {
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onBack: () => void;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Simpan sebagai draf?</DialogTitle>
        <DialogDescription>
          Isian Anda bisa dilanjutkan nanti dari daftar draf. Foto lokasi tidak ikut disimpan.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="ghost" className="min-h-12 md:min-h-9" onClick={onBack} disabled={busy}>
          Lanjut mengisi
        </Button>
        <Button
          variant="outline"
          className="min-h-12 md:min-h-9"
          onClick={onDiscard}
          disabled={busy}
        >
          Buang
        </Button>
        <Button variant="brand" className="min-h-12 md:min-h-9" onClick={onSave} disabled={busy}>
          {busy ? "Menyimpan…" : "Ya, simpan draf"}
        </Button>
      </DialogFooter>
    </>
  );
}

// ── Daftar draf (beranda cuti) ───────────────────────────────────────────────────

function DraftCard({
  draft,
  types,
  today,
  onResume,
}: {
  draft: LeaveDraft;
  types: LeaveType[];
  today: string;
  onResume: () => void;
}) {
  const { remove } = useLeaveDraftActions();
  const [confirming, setConfirming] = useState(false);
  const type = types.find((t) => t.id === draft.leaveTypeId);
  const typeGone = Boolean(draft.leaveTypeId) && !type?.isActive;
  const stale = Boolean(draft.startDate) && (draft.startDate as string) < today;
  const range = draft.startDate
    ? draft.endDate && draft.endDate !== draft.startDate
      ? `${workDateLabel(draft.startDate)} – ${workDateLabel(draft.endDate)}`
      : workDateLabel(draft.startDate)
    : "Tanggal belum diisi";
  const del = () =>
    remove.mutate(draft.id, {
      onSuccess: () => toast.success("Draf dihapus."),
      onError: (e) => toast.error(errorMessage(e)),
    });
  return (
    <li className="bg-card space-y-2 rounded-xl border p-4">
      <div className="min-w-0">
        <p className="text-base font-medium md:text-sm">
          Draf: {type && !typeGone ? type.name : "Belum pilih jenis"} · {range}
        </p>
        <p className="text-muted-foreground text-sm md:text-xs">
          disimpan {savedAgo(draft.updatedAt)}
        </p>
        {stale ? (
          <p className="text-destructive text-sm md:text-xs">Tanggal sudah lewat, pilih ulang.</p>
        ) : null}
        {typeGone ? (
          <p className="text-destructive text-sm md:text-xs">
            Jenis tidak aktif lagi, pilih jenis lain.
          </p>
        ) : null}
      </div>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Hapus draf ini?</span>
          <Button
            variant="destructive"
            className="min-h-12 md:min-h-9"
            disabled={remove.isPending}
            onClick={del}
          >
            Ya, hapus
          </Button>
          <Button
            variant="outline"
            className="min-h-12 md:min-h-9"
            onClick={() => setConfirming(false)}
          >
            Batal
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="brand" className="min-h-12 md:min-h-9" onClick={onResume}>
            Lanjutkan
          </Button>
          <Button
            variant="outline"
            className="min-h-12 md:min-h-9"
            aria-label={`Hapus draf ${type && !typeGone ? type.name : "tanpa jenis"}`}
            onClick={() => setConfirming(true)}
          >
            <Trash2 /> Hapus
          </Button>
        </div>
      )}
    </li>
  );
}

/** Daftar draf. Tidak tampil bila belum ada draf (atau gagal dimuat). */
export function LeaveDraftSection({
  drafts,
  types,
  today,
  onResume,
}: {
  drafts: LeaveDraft[];
  types: LeaveType[];
  today: string;
  onResume: (draft: LeaveDraft) => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <section aria-label="Draf saya" className="space-y-2">
      <h2 className="text-sm font-semibold">
        Draf saya
        <span className="text-muted-foreground ml-2 font-normal">
          {drafts.length}/{LEAVE_DRAFT_MAX} draf
        </span>
      </h2>
      <ul className="space-y-3">
        {drafts.map((d) => (
          <DraftCard
            key={d.id}
            draft={d}
            types={types}
            today={today}
            onResume={() => onResume(d)}
          />
        ))}
      </ul>
    </section>
  );
}
