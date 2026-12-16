import { Check, Minus } from "lucide-react";
import { ReasonTooltip } from "@/components/reason-tooltip";
import { cn } from "@/lib/utils";

const BOX = "block size-4 rounded-[5px] border";

/** Centang baris tabel. `blockedReason` → tidak bisa dicentang, alasannya terbaca (hover/fokus/ketuk). */
export function SelectCheckbox({
  label,
  checked,
  indeterminate = false,
  blockedReason,
  onChange,
}: {
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  blockedReason?: string | null | undefined;
  onChange: (checked: boolean) => void;
}) {
  const Mark = indeterminate ? Minus : Check;
  if (blockedReason)
    return (
      <ReasonTooltip reason={blockedReason}>
        {/* Bukan input `disabled`: tetap bisa difokus & diketuk supaya alasannya terbaca. */}
        {/* biome-ignore lint/a11y/useSemanticElements: input asli ikut tercentang saat kliknya dibatalkan */}
        <button
          type="button"
          role="checkbox"
          aria-checked={false}
          aria-disabled
          aria-label={`${label} (tidak bisa: ${blockedReason})`}
          className={cn(BOX, "border-muted-foreground/30 bg-muted cursor-not-allowed")}
        />
      </ReasonTooltip>
    );
  return (
    <span className="relative block size-4">
      <input
        type="checkbox"
        ref={(node) => {
          if (node) node.indeterminate = indeterminate;
        }}
        aria-label={label}
        className={cn(
          BOX,
          "border-muted-foreground/50 bg-background checked:border-brand checked:bg-brand indeterminate:border-brand indeterminate:bg-brand focus-visible:ring-ring/50 cursor-pointer appearance-none outline-none focus-visible:ring-[3px]",
        )}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {checked || indeterminate ? (
        <Mark
          className="text-brand-foreground pointer-events-none absolute inset-0 m-auto size-3"
          strokeWidth={3.5}
          aria-hidden
        />
      ) : null}
    </span>
  );
}
