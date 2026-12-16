import { Check, Filter, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";

// UI Admin 2026-12-14: satu pola filter untuk tabel daftar. Filter yang sama tampil di dua tempat:
// ikon corong di header kolom (DataTable `meta.filter`) dan tombol "Filter" di kanan toolbar (jalan
// di HP). Nilai disimpan di URL (`?status=…`) supaya tautan & tombol kembali membawa filter.

export interface FilterOption {
  value: string;
  label: string;
  /** Jumlah baris (opsional, mis. jumlah per status). */
  count?: number;
}

export type FilterSpec = {
  /** Nama parameter URL. */
  key: string;
  label: string;
  /** Nilai bila parameter tidak ada di URL ("" = semua). */
  defaultValue?: string;
} & (
  | { kind: "select"; options: FilterOption[]; allLabel?: string }
  | { kind: "multi"; options: FilterOption[] }
  | { kind: "text"; placeholder?: string }
  | {
      kind: "custom";
      /** Kontrol bebas (mis. pemilih akun); `format` = teks ringkas untuk chip filter aktif. */
      render: (value: string, onChange: (value: string) => void) => ReactNode;
      format: (value: string) => string;
    }
);

export interface TableFilters {
  specs: FilterSpec[];
  values: Record<string, string>;
  set: (key: string, value: string) => void;
  /** Kembali ke nilai bawaan semua filter. */
  reset: () => void;
  /** Jumlah filter yang sedang membatasi (nilai tidak kosong). */
  activeCount: number;
  /** Bisa di-reset (ada nilai yang berbeda dari bawaan). */
  dirty: boolean;
  /** Untuk `DataColumnMeta.filter` di kolom tabel. */
  column: (key: string) => ColumnFilterMeta;
}

export interface ColumnFilterMeta {
  label: string;
  active: boolean;
  content: ReactNode;
}

const MULTI_SEPARATOR = ",";

export function useTableFilters(
  specs: FilterSpec[],
  options: { onChange?: () => void } = {},
): TableFilters {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(
    specs.map((s) => [
      s.key,
      params.has(s.key) ? (params.get(s.key) ?? "") : (s.defaultValue ?? ""),
    ]),
  );
  const write = (next: Record<string, string>) => {
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        for (const spec of specs) {
          const value = next[spec.key] ?? "";
          if (value === (spec.defaultValue ?? "")) out.delete(spec.key);
          else out.set(spec.key, value);
        }
        return out;
      },
      { replace: true },
    );
    options.onChange?.();
  };
  const set = (key: string, value: string) => write({ ...values, [key]: value });
  const reset = () => write(Object.fromEntries(specs.map((s) => [s.key, s.defaultValue ?? ""])));
  const activeCount = specs.filter((s) => values[s.key]).length;
  const dirty = specs.some((s) => values[s.key] !== (s.defaultValue ?? ""));
  const column = (key: string): ColumnFilterMeta => {
    const spec = specs.find((s) => s.key === key);
    if (!spec) throw new Error(`filter tidak dikenal: ${key}`);
    return {
      label: spec.label,
      active: Boolean(values[key]),
      content: (
        <FilterControl spec={spec} value={values[key] ?? ""} onChange={(v) => set(key, v)} />
      ),
    };
  };
  return { specs, values, set, reset, activeCount, dirty, column };
}

/** Nilai multi-pilih dari URL ("a,b") → array; kosong → undefined. */
export function splitMulti(value: string | undefined): string[] | undefined {
  const list = (value ?? "").split(MULTI_SEPARATOR).filter(Boolean);
  return list.length ? list : undefined;
}

function OptionRow({
  selected,
  label,
  count,
  onClick,
  shape,
}: {
  selected: boolean;
  label: string;
  count?: number | undefined;
  onClick: () => void;
  shape: "radio" | "check";
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "hover:bg-muted flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
        selected && "font-medium",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-4 shrink-0 items-center justify-center border",
          shape === "radio" ? "rounded-full" : "rounded-[4px]",
          selected ? "border-foreground bg-foreground text-background" : "border-input",
        )}
      >
        {selected ? <Check className="size-3" /> : null}
      </span>
      <span className="flex-1">{label}</span>
      {count === undefined ? null : (
        <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
      )}
    </button>
  );
}

function TextFilter({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string | undefined;
  label: string;
}) {
  const [draft, setDraft] = useState(value);
  const debounced = useDebouncedValue(draft, 300);
  // biome-ignore lint/correctness/useExhaustiveDependencies: kirim hanya saat draf (tertunda) berubah
  useEffect(() => {
    if (debounced.trim() !== value) onChange(debounced.trim());
  }, [debounced]);
  return (
    <Input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      placeholder={placeholder}
      aria-label={label}
      className="h-8"
    />
  );
}

/** Kontrol satu filter (dipakai popover header & tombol Filter). */
export function FilterControl({
  spec,
  value,
  onChange,
}: {
  spec: FilterSpec;
  value: string;
  onChange: (value: string) => void;
}) {
  if (spec.kind === "text")
    return (
      <TextFilter
        value={value}
        onChange={onChange}
        placeholder={spec.placeholder}
        label={spec.label}
      />
    );
  if (spec.kind === "custom") return <>{spec.render(value, onChange)}</>;
  if (spec.kind === "select")
    return (
      <fieldset aria-label={spec.label} className="space-y-0.5">
        <OptionRow
          shape="radio"
          selected={value === ""}
          label={spec.allLabel ?? "Semua"}
          count={
            spec.options.every((o) => o.count !== undefined)
              ? spec.options.reduce((sum, o) => sum + (o.count ?? 0), 0)
              : undefined
          }
          onClick={() => onChange("")}
        />
        {spec.options.map((o) => (
          <OptionRow
            key={o.value}
            shape="radio"
            selected={value === o.value}
            label={o.label}
            count={o.count}
            onClick={() => onChange(o.value)}
          />
        ))}
      </fieldset>
    );
  const selected = splitMulti(value) ?? [];
  const toggle = (v: string) => {
    const next = selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v];
    onChange(next.join(MULTI_SEPARATOR));
  };
  return (
    <fieldset aria-label={spec.label} className="max-h-72 space-y-0.5 overflow-y-auto">
      {spec.options.map((o) => (
        <OptionRow
          key={o.value}
          shape="check"
          selected={selected.includes(o.value)}
          label={o.label}
          count={o.count}
          onClick={() => toggle(o.value)}
        />
      ))}
    </fieldset>
  );
}

/** Ikon corong + popover di header kolom (dirender oleh DataTable). */
export function ColumnFilterButton({ filter }: { filter: ColumnFilterMeta }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Filter ${filter.label}${filter.active ? " (aktif)" : ""}`}
          className={cn(
            "hover:bg-muted hover:text-foreground relative -my-1 inline-flex size-6 items-center justify-center rounded transition-colors",
            filter.active ? "text-foreground" : "opacity-60",
          )}
        >
          <Filter className={cn("size-3.5", filter.active && "fill-current")} aria-hidden />
          {filter.active ? (
            <span
              aria-hidden
              className="bg-brand absolute top-0.5 right-0.5 size-1.5 rounded-full"
            />
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <p className="text-muted-foreground px-2 pt-1 pb-1.5 text-xs font-medium">{filter.label}</p>
        {filter.content}
      </PopoverContent>
    </Popover>
  );
}

/** Tombol "Filter" di kanan toolbar: semua filter tabel dalam satu popover. */
export function FilterButton({ filters }: { filters: TableFilters }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-9 shrink-0"
          aria-label={
            filters.activeCount ? `Semua filter (${filters.activeCount} aktif)` : "Semua filter"
          }
        >
          <Filter aria-hidden />
          Filter
          {filters.activeCount ? (
            <span className="bg-foreground text-background ml-0.5 rounded-full px-1.5 text-xs tabular-nums">
              {filters.activeCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-[min(var(--radix-popover-content-available-height),32rem)] w-80 flex-col p-0"
      >
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {filters.specs.map((spec) => (
            <section key={spec.key} aria-label={spec.label} className="space-y-1">
              <p className="text-muted-foreground px-2 text-xs font-medium">{spec.label}</p>
              <FilterControl
                spec={spec}
                value={filters.values[spec.key] ?? ""}
                onChange={(v) => filters.set(spec.key, v)}
              />
            </section>
          ))}
        </div>
        <div className="flex justify-end border-t p-2">
          <Button variant="ghost" size="sm" disabled={!filters.dirty} onClick={filters.reset}>
            Reset filter
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function describe(spec: FilterSpec, value: string): string {
  if (spec.kind === "text") return `“${value}”`;
  if (spec.kind === "custom") return spec.format(value);
  const labels = new Map(spec.options.map((o) => [o.value, o.label]));
  return (splitMulti(value) ?? []).map((v) => labels.get(v) ?? v).join(", ");
}

/** Baris filter aktif di bawah toolbar (hanya tampil bila ada filter). */
export function ActiveFilters({ filters }: { filters: TableFilters }) {
  const active = filters.specs.filter((s) => filters.values[s.key]);
  if (!active.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2 sm:px-4">
      {active.map((spec) => (
        <span
          key={spec.key}
          className="bg-muted inline-flex max-w-full items-center gap-1 rounded-md py-0.5 pr-1 pl-2 text-xs"
        >
          <span className="text-muted-foreground">{spec.label}:</span>
          <span className="truncate font-medium">
            {describe(spec, filters.values[spec.key] ?? "")}
          </span>
          <button
            type="button"
            aria-label={`Hapus filter ${spec.label}`}
            onClick={() => filters.set(spec.key, "")}
            className="text-muted-foreground hover:text-foreground rounded p-0.5"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      {filters.dirty ? (
        <button
          type="button"
          onClick={filters.reset}
          className="text-muted-foreground hover:text-foreground ml-1 text-xs underline-offset-2 hover:underline"
        >
          Reset
        </button>
      ) : null}
    </div>
  );
}

/** Toolbar daftar: kotak cari (melebar, kiri) + satu tombol Filter (kanan), selalu sebaris. */
export function FilterToolbar({
  children,
  filters,
  actions,
}: {
  children: ReactNode;
  filters: TableFilters;
  /** Aksi tabel (mis. untuk baris tercentang) di samping Filter; di layar sempit turun ke baris kedua. */
  actions?: ReactNode;
}) {
  if (actions)
    return (
      <div className="flex w-full flex-col gap-2 lg:flex-row lg:items-center">
        <div className="flex min-w-0 lg:flex-1">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {actions}
          <FilterButton filters={filters} />
        </div>
      </div>
    );
  return (
    <div className="flex w-full items-center gap-2">
      {children}
      <FilterButton filters={filters} />
    </div>
  );
}
