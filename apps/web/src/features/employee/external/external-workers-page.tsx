import { EXTERNAL_WORKER_TYPE_LABELS, type ExternalWorkerType } from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import { FileUp, SearchX, UserPlus, Users } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { type DataColumn, DataTable, type tableFeaturesNone } from "@/components/data-table";
import { FormSelect } from "@/components/form-select";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
import { TablePagination } from "@/components/table-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useMe } from "@/features/auth/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { access } from "@/lib/access";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import type { ActiveView } from "../active-views";
import { useCompanyScope } from "../api";
import { ActiveViewChips } from "../components/active-view-chips";
import { useListParams } from "../components/employee-list-view";
import { type ExternalWorkerItem, useExternalWorkers, useVendors } from "./api";
import { ExternalWorkerSheet, useExternalSheet } from "./external-worker-sheet";
import { FileQueuePanel } from "./worker-files";
import { CreateWorkerDialog } from "./worker-form";

// EXT-D1: daftar tenaga Vendor/Outsourcing (data saja) pada rute lama /personal/pegawai-aktif/{eksternal,…}.

const helper = createColumnHelper<typeof tableFeaturesNone, ExternalWorkerItem>();
const column = (
  id: string,
  header: string,
  cell: (row: ExternalWorkerItem) => ReactNode,
  className = "whitespace-nowrap",
) =>
  helper.display({
    id,
    header,
    meta: { className },
    cell: ({ row }) => cell(row.original),
  }) as DataColumn<ExternalWorkerItem>;

function ActiveBadge({ worker }: { worker: Pick<ExternalWorkerItem, "isActive"> }) {
  return worker.isActive ? (
    <Badge variant="success">Aktif</Badge>
  ) : (
    <Badge variant="muted">Nonaktif</Badge>
  );
}

const COLUMNS = [
  column("name", "Nama", (w) => <span className="font-medium">{w.fullName}</span>, "min-w-[180px]"),
  column("vendor", "Vendor", (w) => w.vendor.name, "min-w-[160px]"),
  column("type", "Jenis", (w) => EXTERNAL_WORKER_TYPE_LABELS[w.type]),
  column("jobTitle", "Jabatan", (w) => w.jobTitle, "min-w-[140px]"),
  column("company", "PT", (w) => <span title={w.company.name}>{w.company.code}</span>),
  column("joinDate", "Tanggal masuk", (w) => formatDate(w.joinDate)),
  column("status", "Status", (w) => <ActiveBadge worker={w} />),
];

export function ExternalWorkersPage({ view }: { view: ActiveView }) {
  const type = view.filter.category as ExternalWorkerType | undefined;
  const me = useMe().data;
  const canManage = Boolean(me && access.manageEmployees(me));
  // NIK wajib diisi, jadi menambah orang selalu butuh izin tulis data pribadi.
  const canAdd = Boolean(me && access.writePersonalOnCreate(me));
  const { selectedId: companyId } = useCompanyScope();
  const list = useListParams({ sort: "" });
  const [params] = useSearchParams();
  const vendorId = params.get("vendor") ?? "";
  const status = params.get("status") === "nonaktif" ? "INACTIVE" : "ACTIVE";
  const [search, setSearch] = useState(list.q);
  const debounced = useDebouncedValue(search, 300);
  const sheet = useExternalSheet();
  const [creating, setCreating] = useState(false);
  const vendors = useVendors();
  const query = useExternalWorkers({
    page: list.page,
    pageSize: list.pageSize,
    search: list.q || undefined,
    type,
    vendorId: vendorId || undefined,
    companyId,
    status,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya bereaksi pada nilai debounce
  useEffect(() => {
    if (debounced !== list.q) list.update({ q: debounced });
  }, [debounced]);

  const actions = canAdd ? (
    <>
      <Button variant="outline" asChild>
        <Link to={`/personal/import?dari=${view.slug}`}>
          <FileUp /> Import
        </Link>
      </Button>
      <Button onClick={() => setCreating(true)}>
        <UserPlus /> Tambah
      </Button>
    </>
  ) : null;
  const filtered = Boolean(list.q || vendorId || status === "INACTIVE");

  return (
    <>
      <PageHeader title={view.label} description={view.description} actions={actions} />
      {canManage && !canAdd ? (
        <p className="text-muted-foreground mb-4 text-sm">
          Menambah dan mengimpor tenaga eksternal butuh izin data pribadi. Minta izinnya ke Super
          Admin.
        </p>
      ) : null}
      <ActiveViewChips view={view} />
      {canManage ? <FileQueuePanel /> : null}

      <div className="bg-card animate-fade-up overflow-hidden rounded-2xl border">
        <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center sm:p-4">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Cari nama, vendor, jabatan…"
            aria-label="Cari tenaga eksternal"
          />
          <FormSelect
            aria-label="Filter vendor"
            className="h-9 sm:w-56"
            value={vendorId}
            onChange={(v) => list.update({ vendor: v })}
            placeholder="Semua vendor"
            noneLabel="Semua vendor"
            options={(vendors.data ?? []).map((v) => ({ value: v.id, label: v.name }))}
          />
          <FormSelect
            aria-label="Filter status"
            className="h-9 sm:w-36"
            value={status}
            onChange={(v) => list.update({ status: v === "INACTIVE" ? "nonaktif" : null })}
            placeholder="Status"
            options={[
              { value: "ACTIVE", label: "Aktif" },
              { value: "INACTIVE", label: "Nonaktif" },
            ]}
          />
        </div>
        <DataTable
          label="Daftar tenaga eksternal"
          columns={COLUMNS}
          data={query.data?.data ?? []}
          loading={query.isPending}
          fetching={query.isFetching}
          skeletonAvatar={false}
          onRowClick={(row) => sheet.open(row.id)}
          empty={
            query.isError
              ? { icon: SearchX, title: errorMessage(query.error) }
              : filtered
                ? { icon: SearchX, title: "Tidak ada yang cocok dengan pencarian atau filter ini." }
                : {
                    icon: Users,
                    title: "Belum ada tenaga eksternal yang tercatat di sini.",
                    action: canAdd ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link to={`/personal/import?dari=${view.slug}`}>
                          <FileUp /> Import dari Excel
                        </Link>
                      </Button>
                    ) : null,
                  }
          }
        />
        {query.data && query.data.meta.total > 0 ? (
          <TablePagination
            page={list.page}
            pageSize={list.pageSize}
            total={query.data.meta.total}
            onPageChange={(page) => list.update({ page })}
            onPageSizeChange={(size) => list.update({ size })}
          />
        ) : null}
      </div>

      {creating ? <CreateWorkerDialog type={type} onClose={() => setCreating(false)} /> : null}
      <ExternalWorkerSheet />
    </>
  );
}
