import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudDownload, Eye, Loader2, RotateCcw, Upload } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { openInNewTab } from "@/features/documents/api";
import { errorMessage } from "@/lib/errors";
import { PhotoControl } from "../components/employee-photo-control";
import { Locked } from "../components/profile-panel";
import { ATTACHMENT_STATUS } from "../import/labels";
import {
  type ExternalWorkerDetail,
  FileUploadError,
  fetchFileQueue,
  fetchFileUrl,
  fileQueueKey,
  processFileQueue,
  useFileActions,
} from "./api";

// EXT-D9: KTP & foto tenaga eksternal. Diambil dari Google Drive setelah import, atau diunggah HR di sini.

const KIND_LABELS = { KTP: "KTP", PHOTO: "Foto" } as const;
const ACCEPT = {
  KTP: "application/pdf,image/jpeg,image/png",
  PHOTO: "image/jpeg,image/png,image/webp",
} as const;
type WorkerFile = ExternalWorkerDetail["files"][number];

const showError = (error: unknown) =>
  toast.error(error instanceof FileUploadError ? error.message : errorMessage(error));

export function WorkerFiles({ worker }: { worker: ExternalWorkerDetail }) {
  // Foto tampil di header; di sini hanya bila belum berhasil diambil, supaya alasannya terlihat.
  const files = worker.files.filter(
    (f) => f.kind === "KTP" || (f.status !== null && f.status !== "DONE"),
  );
  return (
    <div className="space-y-4">
      {files.length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {files.map((file) => (
            <FileRow key={file.kind} workerId={worker.id} file={file} />
          ))}
        </ul>
      ) : null}
      {worker.files.some((f) => f.kind === "KTP") ? null : <Locked what="KTP" />}
    </div>
  );
}

export function WorkerPhoto({
  worker,
  className,
}: {
  worker: ExternalWorkerDetail;
  className?: string;
}) {
  const { upload } = useFileActions(worker.id, "PHOTO");
  return (
    <PhotoControl
      name={worker.fullName}
      photoUrl={worker.photoUrl}
      inactive={!worker.isActive}
      canEdit={worker.files.some((f) => f.kind === "PHOTO" && f.canUpload)}
      shape="portrait"
      zoomable
      {...(className ? { className } : {})}
      busy={upload.isPending}
      onFile={(file) =>
        upload.mutate(file, {
          onSuccess: () => toast.success("Foto tersimpan."),
          onError: showError,
        })
      }
    />
  );
}

function FileRow({ workerId, file }: { workerId: string; file: WorkerFile }) {
  const { kind } = file;
  const label = KIND_LABELS[kind];
  const input = useRef<HTMLInputElement>(null);
  const { upload, retry } = useFileActions(workerId, kind);
  const busy = upload.isPending || retry.isPending;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          {label}
          {file.status === null ? (
            <span className="text-muted-foreground font-normal">Belum ada</span>
          ) : file.status === "DONE" ? null : (
            <Badge variant={ATTACHMENT_STATUS[file.status].variant}>
              {ATTACHMENT_STATUS[file.status].label}
            </Badge>
          )}
        </p>
        {file.reason ? <p className="text-muted-foreground text-xs">{file.reason}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {file.canOpen ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Lihat ${label}`}
            onClick={() => openInNewTab(() => fetchFileUrl(workerId, kind)).catch(showError)}
          >
            <Eye /> Lihat
          </Button>
        ) : null}
        {file.canRetry ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Ambil ulang ${label}`}
            disabled={busy}
            onClick={() =>
              retry.mutate(undefined, {
                onSuccess: (next) => {
                  const result = next.files.find((f) => f.kind === kind);
                  if (result?.status === "DONE") toast.success(`${label} sudah diambil.`);
                  else toast.warning(result?.reason ?? `${label} belum bisa diambil.`);
                },
                onError: showError,
              })
            }
          >
            <RotateCcw /> {retry.isPending ? "Mengambil…" : "Ambil ulang"}
          </Button>
        ) : null}
        {file.canUpload ? (
          <>
            <input
              ref={input}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label={`Pilih file ${label}`}
              accept={ACCEPT[kind]}
              onChange={(event) => {
                const picked = event.target.files?.[0];
                // Dikosongkan supaya file yang sama bisa dipilih lagi.
                event.target.value = "";
                if (picked)
                  upload.mutate(picked, {
                    onSuccess: () => toast.success(`${label} tersimpan.`),
                    onError: showError,
                  });
              }}
            />
            <Button
              size="sm"
              variant="outline"
              aria-label={`${file.stored ? "Ganti" : "Unggah"} ${label}`}
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              <Upload /> {upload.isPending ? "Mengunggah…" : file.stored ? "Ganti" : "Unggah"}
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}

/**
 * Antrean berkas Google Drive. `auto` (langkah Selesai): langsung diambil. Di daftar: hanya tampil bila
 * masih ada yang menunggu atau gagal, supaya pengambilan yang terputus bisa dilanjutkan.
 */
export function FileQueuePanel({ auto = false }: { auto?: boolean }) {
  const queryClient = useQueryClient();
  const { data: queue } = useQuery({ queryKey: fileQueueKey, queryFn: fetchFileQueue });
  const abort = useRef<AbortController>(null);
  const run = useMutation({
    mutationFn: (retryFailed: boolean) => {
      abort.current = new AbortController();
      return processFileQueue(retryFailed, abort.current.signal, (next) =>
        queryClient.setQueryData(fileQueueKey, next),
      );
    },
  });
  // Pindah halaman: panggilan berikutnya tidak dikirim; sisanya tetap di antrean server.
  useEffect(() => () => abort.current?.abort(), []);
  const start = auto && run.isIdle && Boolean(queue?.driveConfigured && queue.pending > 0);
  const { mutate } = run;
  useEffect(() => {
    if (start) mutate(false);
  }, [start, mutate]);

  if (!queue || (queue.pending === 0 && queue.failed === 0 && !run.isSuccess)) return null;
  return (
    <section
      aria-label="Berkas dari Google Drive"
      className="bg-card mb-4 max-w-2xl space-y-3 rounded-2xl border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm" aria-live="polite">
          {run.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <CloudDownload className="size-4" aria-hidden />
          )}
          {run.isPending
            ? `Mengambil KTP dan foto dari Google Drive, sisa ${queue.pending}. Biarkan halaman ini terbuka.`
            : queue.pending > 0
              ? queue.driveConfigured
                ? `${queue.pending} KTP/foto menunggu diambil dari Google Drive.`
                : `${queue.pending} KTP/foto menunggu. Google Drive belum tersambung di server; hubungi admin HRIS.`
              : queue.failed > 0
                ? `${queue.failed} KTP/foto gagal diambil dari Google Drive.`
                : "Pengambilan selesai. Berkas yang dilewati dan alasannya ada di detail orangnya."}
        </p>
        {queue.driveConfigured && !run.isPending && (queue.pending > 0 || queue.failed > 0) ? (
          <Button size="sm" variant="outline" onClick={() => mutate(queue.pending === 0)}>
            {queue.pending > 0 ? "Ambil sekarang" : "Coba lagi"}
          </Button>
        ) : null}
      </div>
      {run.isError && !run.isPending ? (
        <p className="text-destructive text-sm">{errorMessage(run.error)}</p>
      ) : null}
      {queue.problems.length > 0 ? (
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {queue.problems.map((p) => (
            <li key={`${p.workerId}-${p.kind}`}>
              <span className="font-medium">
                {p.fullName} · {KIND_LABELS[p.kind]}
              </span>
              <span className="text-muted-foreground">: {p.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
