import { Check, Minus } from "lucide-react";

/** Centang baris tabel, dengan keadaan sebagian untuk "pilih semua". */
export function SelectCheckbox({
  label,
  checked,
  indeterminate = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const Mark = indeterminate ? Minus : Check;
  return (
    // Area klik lebih besar dari kotaknya (mudah disentuh di HP) tanpa mengubah tata letak.
    <label className="relative -m-2.5 block w-fit cursor-pointer p-2.5">
      <input
        type="checkbox"
        ref={(node) => {
          if (node) node.indeterminate = indeterminate;
        }}
        aria-label={label}
        className="border-muted-foreground/50 bg-background checked:border-brand checked:bg-brand indeterminate:border-brand indeterminate:bg-brand focus-visible:ring-ring/50 block size-4 cursor-pointer appearance-none rounded-[5px] border outline-none focus-visible:ring-[3px]"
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
    </label>
  );
}
