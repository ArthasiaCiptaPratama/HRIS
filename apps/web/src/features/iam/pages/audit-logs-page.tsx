import { createColumnHelper } from "@tanstack/react-table";
import { History, SearchX } from "lucide-react";
import { useState } from "react";
import { type DataColumn, DataTable, type tableFeaturesNone } from "@/components/data-table";
import { LazySelect } from "@/components/lazy-select";
import { ListPanel } from "@/components/list-panel";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
import { ActiveFilters, FilterToolbar, useTableFilters } from "@/components/table-filters";
import { TablePagination } from "@/components/table-pagination";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useAccounts, useAuditLogs } from "../api";
import { AUDIT_ACTION_LABELS, AUDIT_ENTITY_LABELS } from "../audit-labels";
import type { AuditLog } from "../schemas";

const helper = createColumnHelper<typeof tableFeaturesNone, AuditLog>();

const columnsFor = (filters: ReturnType<typeof useTableFilters>): DataColumn<AuditLog>[] => [
  helper.display({
    id: "occurredAt",
    header: "Waktu",
    meta: {
      className: "whitespace-nowrap tabular-nums align-top",
      filter: filters.column("waktu"),
    },
    cell: ({ row }) => formatDateTime(row.original.occurredAt),
  }) as DataColumn<AuditLog>,
  helper.display({
    id: "action",
    header: "Aksi",
    meta: { className: "align-top min-w-[180px]" },
    cell: ({ row }) => (
      <div>
        <p className="text-sm">{AUDIT_ACTION_LABELS[row.original.action] ?? row.original.action}</p>
        <p className="text-muted-foreground font-mono text-[11px]">{row.original.action}</p>
      </div>
    ),
  }) as DataColumn<AuditLog>,
  helper.display({
    id: "entity",
    header: "Entitas",
    meta: { className: "text-sm align-top min-w-[180px]", filter: filters.column("entitas") },
    cell: ({ row }) => (
      <div>
        <p>
          {row.original.entityLabel ??
            AUDIT_ENTITY_LABELS[row.original.entityType] ??
            row.original.entityType}
        </p>
        <p className="text-muted-foreground text-xs">
          {AUDIT_ENTITY_LABELS[row.original.entityType] ?? row.original.entityType}
          {row.original.entityLabel ? null : (
            <span className="font-mono"> · {row.original.entityId?.slice(0, 8)}</span>
          )}
        </p>
      </div>
    ),
  }) as DataColumn<AuditLog>,
  helper.display({
    id: "actor",
    header: "Aktor",
    meta: {
      headerClassName: "hidden md:table-cell",
      className: "hidden md:table-cell text-sm align-top",
      filter: filters.column("aktor"),
    },
    cell: ({ row }) =>
      row.original.actorEmail ??
      (row.original.actorAccountId ? (
        <span className="font-mono text-xs">{row.original.actorAccountId.slice(0, 8)}</span>
      ) : (
        <span className="text-muted-foreground">Sistem / script</span>
      )),
  }) as DataColumn<AuditLog>,
  helper.display({
    id: "detail",
    header: "Detail",
    meta: { className: "align-top" },
    cell: ({ row }) => (
      <details className="text-xs">
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer">
          Lihat
        </summary>
        <pre className="bg-muted mt-1 max-w-md overflow-auto rounded-md p-2">
          {JSON.stringify(
            { before: row.original.before, after: row.original.after, reason: row.original.reason },
            null,
            2,
          )}
        </pre>
      </details>
    ),
  }) as DataColumn<AuditLog>,
];

export function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState("");
  const action = useDebouncedValue(search, 300);
  const filters = useTableFilters(
    [
      {
        // API mencocokkan entityType persis → pilihan, bukan teks bebas.
        key: "entitas",
        label: "Entitas",
        kind: "select",
        options: Object.entries(AUDIT_ENTITY_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: "aktor",
        label: "Aktor",
        kind: "custom",
        render: (value, onChange) => (
          <LazySelect
            value={value}
            onChange={onChange}
            options={actorOptions}
            placeholder="Semua akun"
            aria-label="Pilih aktor"
          />
        ),
        format: (value) => actorOptions.find((o) => o.value === value)?.label ?? value,
      },
      {
        key: "waktu",
        label: "Waktu",
        kind: "custom",
        render: (value, onChange) => {
          const [from = "", to = ""] = value.split("~");
          return (
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="date"
                aria-label="Dari tanggal"
                value={from}
                onChange={(e) => {
                  const nextFrom = e.target.value;
                  onChange(nextFrom || to ? `${nextFrom}~${to}` : "");
                }}
              />
              <Input
                type="date"
                aria-label="Sampai tanggal"
                value={to}
                onChange={(e) => {
                  const nextTo = e.target.value;
                  onChange(from || nextTo ? `${from}~${nextTo}` : "");
                }}
              />
            </div>
          );
        },
        format: (value) => {
          const [from, to] = value.split("~");
          return `${from || "…"} – ${to || "…"}`;
        },
      },
    ],
    { onChange: () => setPage(1) },
  );
  const [from, to] = (filters.values.waktu ?? "~").split("~");
  const accounts = useAccounts({ page: 1, pageSize: 100 });
  const actorOptions = (accounts.data?.data ?? []).map((account) => ({
    value: account.id,
    label: account.email,
  }));
  const entityType = filters.values.entitas;
  const actorAccountId = filters.values.aktor;
  const logs = useAuditLogs({
    page,
    pageSize,
    action: action || undefined,
    entityType: entityType || undefined,
    actorAccountId: actorAccountId || undefined,
    from: from ? new Date(`${from}T00:00:00+07:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59+07:00`).toISOString() : undefined,
  });
  const filtered = Boolean(action || entityType || actorAccountId || from || to);
  const total = logs.data?.meta.total ?? 0;
  const columns = columnsFor(filters);

  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Jejak aksi sensitif. Nilai sensitif tidak pernah disimpan mentah."
      />
      <ListPanel
        toolbar={
          <FilterToolbar filters={filters}>
            <SearchField
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Aksi, mis. iam.grant"
              aria-label="Filter aksi"
            />
          </FilterToolbar>
        }
        footer={
          total > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          ) : null
        }
      >
        <ActiveFilters filters={filters} />
        <DataTable
          label="Daftar audit log"
          columns={columns}
          data={logs.data?.data ?? []}
          loading={logs.isPending}
          fetching={logs.isFetching}
          skeletonRows={Math.min(pageSize, 8)}
          skeletonAvatar={false}
          empty={
            logs.isError
              ? { icon: SearchX, title: "Gagal memuat data", description: errorMessage(logs.error) }
              : filtered
                ? {
                    icon: SearchX,
                    title: "Tidak ada yang cocok",
                    description: "Coba aksi atau rentang tanggal lain.",
                  }
                : { icon: History, title: "Belum ada entri audit" }
          }
        />
      </ListPanel>
    </div>
  );
}
