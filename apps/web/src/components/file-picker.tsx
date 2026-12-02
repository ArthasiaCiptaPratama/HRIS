import { FileText, Paperclip, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/**
 * ESS-D19: pemilih berkas berbahasa Indonesia, pengganti teks bawaan browser ("Browse… No file selected").
 * Input asli tetap ada (tersembunyi) dan bertaut ke `id`, jadi `<Label htmlFor>` tetap membuka pemilih.
 */
export function FilePicker({
  id,
  accept,
  file,
  onChange,
  invalid,
  label = "Pilih foto/berkas",
}: {
  id: string;
  accept?: string;
  file: File | null;
  onChange: (file: File | null) => void;
  invalid?: boolean;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pick = () => input.current?.click();
  return (
    <div>
      <input
        ref={input}
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => {
          onChange(e.target.files?.[0] ?? null);
          // Kosongkan agar memilih berkas yang sama lagi tetap memicu onChange.
          e.target.value = "";
        }}
      />
      {file ? (
        <div
          className={cn(
            "flex items-center gap-2 rounded-md border px-3 py-2",
            invalid && "border-destructive",
          )}
        >
          <FileText className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{file.name}</p>
            <p className="text-muted-foreground text-xs">{sizeLabel(file.size)}</p>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={pick}>
            Ganti
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Hapus berkas"
            onClick={() => onChange(null)}
          >
            <X />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          onClick={pick}
          aria-invalid={invalid ? true : undefined}
          className="w-full justify-start font-normal"
        >
          <Paperclip aria-hidden /> {label}
        </Button>
      )}
    </div>
  );
}
