import type { EmployeePopulation } from "@hris/shared";
import { Check, Search, SearchX } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";
import { useCompanyScope, useEmployees } from "../api";
import { EmployeeAvatar } from "./employee-avatar";
import { StatusBadge } from "./status-badge";

export type PickerEmployee = NonNullable<ReturnType<typeof useEmployees>["data"]>["data"][number];

// Daftar pilih pegawai (aktif/nonaktif) dengan pencarian; dipakai menu Ubah Status & Pengaktifan.
// `multiple` = baris bercentang (mis. SP massal, ARS-D20); pemanggil menyimpan daftar terpilih.
export function EmployeePicker({
  active,
  selectedId,
  selectedIds,
  multiple = false,
  onSelect,
  title,
  className,
  population,
}: {
  active: boolean;
  selectedId: string | null;
  /** Mode `multiple`: semua id terpilih. */
  selectedIds?: string[];
  multiple?: boolean;
  onSelect: (id: string, row: PickerEmployee) => void;
  title: string;
  /** Mis. tinggi lebih pendek saat dipakai di dalam dialog. */
  className?: string;
  /** EMP-D13: INTERNSHIP = hanya peserta magang; EMPLOYEE = tanpa magang; kosong = semua. */
  population?: EmployeePopulation;
}) {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 250);
  const { selectedId: companyId } = useCompanyScope();
  const query = useEmployees({
    page: 1,
    pageSize: 50,
    active,
    companyId,
    ...(population === "INTERNSHIP" ? { category: "INTERNSHIP" as const } : {}),
    ...(population === "EMPLOYEE" ? { excludeInternship: true } : {}),
    q: q || undefined,
    sort: "fullName:asc",
  });
  const rows = query.data?.data ?? [];
  const total = query.data?.meta.total ?? 0;

  return (
    <div
      className={cn(
        "bg-card flex max-h-[calc(100dvh-13rem)] min-h-[420px] flex-col overflow-hidden rounded-2xl border",
        className,
      )}
    >
      <div className="space-y-3 border-b p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium">{title}</h2>
          <span className="text-muted-foreground font-mono text-xs tabular-nums">{total}</span>
        </div>
        <div className="relative">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama atau NIP…"
            aria-label="Cari karyawan"
            className="h-9 pl-9"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {query.isPending ? (
          <div className="space-y-1 p-1">
            {Array.from({ length: 7 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: kerangka statis
              <div key={i} className="flex items-center gap-3 p-2">
                <Skeleton className="size-9 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-3/5" />
                  <Skeleton className="h-3 w-2/5" />
                </div>
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={q ? "Tidak ada yang cocok" : "Belum ada data"}
            className="py-10"
          />
        ) : (
          <ul className="space-y-0.5" aria-label={title}>
            {rows.map((row, index) => {
              const selected = multiple
                ? (selectedIds ?? []).includes(row.id)
                : row.id === selectedId;
              return (
                <li
                  key={row.id}
                  style={{ "--i": Math.min(index, 10) } as React.CSSProperties}
                  className="animate-fade-up"
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelect(row.id, row)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      selected ? "bg-brand-soft" : "hover:bg-muted/70",
                    )}
                  >
                    {multiple ? (
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded border",
                          selected
                            ? "bg-primary border-primary text-primary-foreground"
                            : "border-input bg-background",
                        )}
                      >
                        {selected ? <Check className="size-3" /> : null}
                      </span>
                    ) : null}
                    <EmployeeAvatar
                      name={row.fullName}
                      photoUrl={row.photoUrl}
                      inactive={!row.isActive}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate text-sm font-medium",
                          selected && "text-brand-soft-foreground",
                        )}
                      >
                        {row.fullName}
                      </span>
                      {/* Nomor induk membedakan karyawan bernama sama sebelum menonaktifkan dsb. */}
                      <span className="text-muted-foreground block truncate text-xs">
                        <span className="font-mono">{row.employeeNumber ?? "—"}</span> ·{" "}
                        {row.position.name}
                      </span>
                    </span>
                    <StatusBadge
                      name={row.employmentStatus.name}
                      category={row.employmentStatus.category}
                      stage={row.isActive ? row.contractStage : undefined}
                      className="hidden sm:inline-flex"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {total > rows.length ? (
          <p className="text-muted-foreground px-3 py-3 text-center text-xs">
            Menampilkan {rows.length} dari {total}. Persempit dengan pencarian.
          </p>
        ) : null}
      </div>
    </div>
  );
}
