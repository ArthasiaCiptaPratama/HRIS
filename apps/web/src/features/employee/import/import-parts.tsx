import { IMPORT_MAX_ROWS } from "@hris/shared";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { type DragEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ChoiceCard } from "../components/choice-card";

// Bagian halaman import yang dipakai alur karyawan (import-page) dan alur Vendor/Outsourcing (external-import).

export function Stepper<K extends string>({
  steps,
  current,
  processing,
}: {
  steps: { key: K; label: string }[];
  current: K;
  processing?: boolean;
}) {
  const index = steps.findIndex((s) => s.key === current);
  return (
    <ol className="mb-6 flex flex-wrap items-center gap-2 text-sm" aria-label="Langkah import">
      {steps.map((step, i) => (
        <li
          key={step.key}
          className="flex items-center gap-2"
          aria-current={i === index ? "step" : undefined}
        >
          <span
            className={cn(
              "grid size-6 place-items-center rounded-full border text-xs font-medium",
              i < index && "bg-brand border-brand text-brand-foreground",
              i === index && "border-foreground bg-foreground text-background",
              i > index && "text-muted-foreground",
            )}
          >
            {i + 1}
          </span>
          <span className={i === index ? "font-medium" : "text-muted-foreground"}>
            {step.key === "done" && processing ? "Memproses lampiran" : step.label}
          </span>
          {step.key === "done" && processing ? (
            <Loader2 className="text-brand size-3.5 animate-spin" aria-hidden />
          ) : null}
          {i < steps.length - 1 ? (
            <span className="bg-border mx-1 hidden h-px w-8 sm:block" aria-hidden />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function UploadBox({
  parsing,
  disabledReason,
  onFile,
}: {
  parsing: boolean;
  /** Terisi → file belum bisa dipilih; alasannya tampil di dalam kotak. */
  disabledReason?: string | undefined;
  onFile: (file: File | undefined) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const disabled = parsing || Boolean(disabledReason);
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) onFile(event.dataTransfer.files[0]);
  };
  return (
    <label
      htmlFor="import-file"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(!disabled);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn(
        "bg-card focus-within:ring-ring/50 flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center transition-colors focus-within:ring-[3px]",
        disabledReason ? "cursor-not-allowed" : "cursor-pointer",
        dragging ? "border-brand bg-brand-soft" : !disabledReason && "hover:border-foreground/30",
      )}
    >
      <span className="bg-muted grid size-12 place-items-center rounded-xl">
        {parsing ? (
          <Loader2 className="size-6 animate-spin" aria-hidden />
        ) : (
          <FileSpreadsheet className="size-6" aria-hidden />
        )}
      </span>
      <span className="text-sm font-medium" aria-live="polite">
        {parsing
          ? "Membaca & mengenali struktur file…"
          : (disabledReason ?? "Tarik file ke sini atau klik untuk memilih")}
      </span>
      <span className="text-muted-foreground text-xs">
        .xlsx atau .csv · maks 5 MB · maks {IMPORT_MAX_ROWS.toLocaleString("id-ID")} baris
      </span>
      <input
        id="import-file"
        type="file"
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sr-only"
        aria-label="Pilih file import"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          // File yang sama bisa dipilih lagi setelah diperbaiki.
          e.target.value = "";
        }}
        disabled={disabled}
      />
    </label>
  );
}

export type ImportKind = "INTERNAL" | "EXTERNAL";
const KINDS: { kind: ImportKind; title: string; description: string }[] = [
  {
    kind: "INTERNAL",
    title: "Karyawan internal",
    description: "Karyawan tetap, percobaan, PKWT, dan harian.",
  },
  {
    kind: "EXTERNAL",
    title: "Vendor / Outsourcing",
    description: "Tenaga dari perusahaan lain. Dicatat sebagai data saja, bukan sebagai karyawan.",
  },
];

/** EXT-D1: kartu pilihan di langkah Unggah; sesudah file dipilih satu baris dengan "Ganti" berkonfirmasi. */
export function KindSwitch({
  kind,
  onChange,
  atUpload,
  canImportExternal,
}: {
  kind: ImportKind;
  onChange: (kind: ImportKind) => void;
  atUpload: boolean;
  canImportExternal: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  if (atUpload)
    return (
      <div className="mb-4 space-y-2">
        <p id="import-kind-label" className="text-muted-foreground text-sm font-medium">
          Siapa yang diimpor?
        </p>
        <div
          role="radiogroup"
          aria-labelledby="import-kind-label"
          className="grid gap-2 md:grid-cols-2"
        >
          {KINDS.map((k) => {
            const locked = k.kind === "EXTERNAL" && !canImportExternal;
            return (
              <ChoiceCard
                key={k.kind}
                selected={kind === k.kind}
                disabled={locked}
                onSelect={() => onChange(k.kind)}
                title={k.title}
                description={
                  locked
                    ? "Butuh izin data pribadi karena NIK wajib diisi. Minta izinnya ke Super Admin."
                    : k.description
                }
              />
            );
          })}
        </div>
      </div>
    );

  const other = KINDS.find((k) => k.kind !== kind);
  if (!other || (other.kind === "EXTERNAL" && !canImportExternal)) return null;
  return (
    <>
      <p className="text-muted-foreground -mt-3 mb-4 text-sm">
        Yang diimpor: {KINDS.find((k) => k.kind === kind)?.title} ·{" "}
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="text-foreground font-medium underline-offset-4 hover:underline"
        >
          Ganti
        </button>
      </p>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ganti ke {other.title}?</DialogTitle>
            <DialogDescription>
              File dan semua isian di halaman ini akan dikosongkan, lalu Anda memilih file lagi.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Batal
            </Button>
            <Button variant="brand" onClick={() => onChange(other.kind)}>
              Ya, ganti
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
