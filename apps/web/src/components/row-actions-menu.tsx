import { ChevronDown, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// UI Admin 2026-12-14 (kutipan pengguna: kolom Aksi cukup satu "Kelola"): deretan tombol aksi per baris
// diganti satu tombol "Kelola ▾" + menu. Aksi merusak (nonaktifkan, batalkan) dipisah garis & merah;
// konfirmasinya tetap di pemanggil.

export interface RowAction {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  /** Aksi merusak → di bagian bawah, merah. */
  destructive?: boolean;
  disabled?: boolean;
  /** Alasan aksi tidak bisa dipakai → nonaktif dengan alasan di bawah labelnya. */
  disabledReason?: string | null | undefined;
  /** false = tidak ditampilkan (aksi yang tidak berlaku untuk baris ini). */
  visible?: boolean;
}

export function RowActionsMenu({
  actions,
  label,
}: {
  actions: RowAction[];
  /** Konteks untuk pembaca layar, mis. email akun / nama calon. */
  label: string;
}) {
  const shown = actions.filter((a) => a.visible !== false);
  if (!shown.length) return null;
  const normal = shown.filter((a) => !a.destructive);
  const destructive = shown.filter((a) => a.destructive);
  const item = (a: RowAction) => (
    <DropdownMenuItem
      key={a.label}
      variant={a.destructive ? "destructive" : "default"}
      disabled={a.disabled || Boolean(a.disabledReason)}
      onSelect={a.onSelect}
    >
      {a.icon ? <a.icon aria-hidden /> : null}
      {a.disabledReason ? (
        <span className="max-w-56">
          {a.label}
          <span className="block text-xs">{a.disabledReason}</span>
        </span>
      ) : (
        a.label
      )}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          aria-label={`Kelola ${label}`}
          // Baris tabel bisa diklik → jangan ikut membuka detail baris.
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          Kelola <ChevronDown className="size-3.5 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {normal.map(item)}
        {normal.length && destructive.length ? <DropdownMenuSeparator /> : null}
        {destructive.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
