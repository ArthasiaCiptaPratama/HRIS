import {
  APPRAISAL_RATING_LABELS,
  APPRAISAL_RATINGS,
  APPRAISAL_STATUS_LABELS,
  APPRAISAL_STATUSES,
  TEMPLATES,
} from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import { ChartColumn, ClipboardList, Plus, SearchX, Users } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  type DataColumn,
  DataTable,
  parseSort,
  type tableFeaturesNone,
} from "@/components/data-table";
import { ListPanel } from "@/components/list-panel";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
import { ActiveFilters, FilterToolbar, useTableFilters } from "@/components/table-filters";
import { TablePagination } from "@/components/table-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCompanyScope } from "@/features/employee/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { type AppraisalListParams, useAppraisals } from "../api";
import { BulkDialog } from "../components/bulk-dialog";
import { CreateDialog } from "../components/create-dialog";
import { appraisalPeriod, ResultCell, StatusBadge } from "../components/display";
import { SEMESTER_OPTIONS, TEMPLATE_OPTIONS, YEARS } from "../components/fields";
import type { Appraisal } from "../schemas";

// PK-D9: Personal Management › Pengelolaan Karyawan › Penilaian Kinerja (SA & HR_ADMIN, cakupan di API).

const col = createColumnHelper<typeof tableFeaturesNone, Appraisal>();
const c = (def: Parameters<typeof col.display>[0]) => col.display(def) as DataColumn<Appraisal>;
const wideOnly = { className: "hidden md:table-cell", headerClassName: "hidden md:table-cell" };

function Flags({ row }: { row: Appraisal }) {
  return (
    <>
      {row.needsReassignment ? (
        <Badge variant="destructive">Perlu ganti penilai atau superior</Badge>
      ) : null}
      {row.employeeInactive ? <Badge variant="muted">Karyawan nonaktif</Badge> : null}
    </>
  );
}

const columns: DataColumn<Appraisal>[] = [
  c({
    id: "employee",
    header: "Karyawan",
    meta: { sortKey: "employeeName" },
    cell: ({ row }) => (
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{row.original.employee.fullName ?? "—"}</p>
        <p className="text-muted-foreground text-xs">
          {row.original.employee.employeeNumber ?? "NIP belum ada"}
        </p>
        {/* Layar sempit: kolom lain disembunyikan, ringkasannya di sini. */}
        <div className="space-y-1 md:hidden">
          <p className="text-xs">{appraisalPeriod(row.original)}</p>
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge status={row.original.status} />
            <Flags row={row.original} />
          </div>
          {row.original.percentage === null ? null : <ResultCell row={row.original} />}
        </div>
      </div>
    ),
  }),
  c({
    id: "period",
    header: "Periode",
    meta: { ...wideOnly, sortKey: "period" },
    cell: ({ row }) => appraisalPeriod(row.original),
  }),
  c({
    id: "template",
    header: "Templat",
    meta: wideOnly,
    cell: ({ row }) => TEMPLATES[row.original.templateCode].label,
  }),
  c({
    id: "appraiser",
    header: "Penilai",
    meta: wideOnly,
    cell: ({ row }) => row.original.appraiser?.fullName ?? "—",
  }),
  c({
    id: "superior",
    header: "Superior",
    meta: wideOnly,
    cell: ({ row }) => row.original.superior?.fullName ?? "—",
  }),
  c({
    id: "status",
    header: "Status",
    meta: wideOnly,
    cell: ({ row }) => (
      <div className="flex flex-wrap gap-1">
        <StatusBadge status={row.original.status} />
        <Flags row={row.original} />
      </div>
    ),
  }),
  c({
    id: "result",
    header: "Hasil",
    meta: { ...wideOnly, sortKey: "percentage" },
    cell: ({ row }) => <ResultCell row={row.original} />,
  }),
];

export function AppraisalsPage() {
  const navigate = useNavigate();
  const scope = useCompanyScope();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [companyId, setCompanyId] = useState(scope.selectedId);
  if (companyId !== scope.selectedId) {
    setCompanyId(scope.selectedId);
    setPage(1);
  }
  const [dialog, setDialog] = useState<"create" | "bulk" | null>(null);
  const filters = useTableFilters(
    [
      {
        key: "status",
        label: "Status",
        kind: "multi",
        options: APPRAISAL_STATUSES.map((s) => ({ value: s, label: APPRAISAL_STATUS_LABELS[s] })),
      },
      {
        key: "year",
        label: "Tahun",
        kind: "select",
        options: YEARS.map((y) => ({ value: y, label: y })),
      },
      { key: "semester", label: "Semester", kind: "select", options: SEMESTER_OPTIONS },
      { key: "template", label: "Templat", kind: "select", options: TEMPLATE_OPTIONS },
      {
        key: "rating",
        label: "Predikat",
        kind: "select",
        options: APPRAISAL_RATINGS.map((r) => ({ value: r, label: APPRAISAL_RATING_LABELS[r] })),
      },
      {
        key: "reassign",
        label: "Penugasan",
        kind: "select",
        options: [{ value: "true", label: "Perlu ganti penilai atau superior" }],
      },
    ],
    { onChange: () => setPage(1) },
  );
  const search = params.get("q") ?? "";
  const q = useDebouncedValue(search.trim(), 300);
  const sort = params.get("sort") ?? "period:desc";
  const setParam = (key: string, value: string) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
    setPage(1);
  };
  const list = useAppraisals({
    page,
    pageSize,
    scope: "hr",
    sort: sort as AppraisalListParams["sort"],
    q: q || undefined,
    companyId: scope.selectedId,
    status: filters.values.status,
    periodYear: filters.values.year,
    periodSemester: filters.values.semester,
    templateCode: filters.values.template,
    rating: filters.values.rating,
    needsReassignment: filters.values.reassign,
  });
  const filtered = Boolean(q) || filters.activeCount > 0;
  const total = list.data?.meta.total ?? 0;
  // Baris habis di halaman terakhir (mis. baru dihapus) → mundur ke halaman yang ada.
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (list.data && !list.isPlaceholderData && page > lastPage) setPage(lastPage);

  return (
    <>
      <PageHeader
        title="Penilaian Kinerja"
        description="Buat draf penilaian per semester, kirim ke Penilai, dan pantau sampai disetujui Superior."
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/personal/penilaian-kinerja/rekap">
                <ChartColumn aria-hidden /> Rekap
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setDialog("bulk")}>
              <Users aria-hidden /> Draf massal
            </Button>
            <Button onClick={() => setDialog("create")}>
              <Plus aria-hidden /> Buat draf
            </Button>
          </>
        }
      />
      <ListPanel
        toolbar={
          <FilterToolbar filters={filters}>
            <SearchField
              value={search}
              onChange={(value) => setParam("q", value)}
              placeholder="Cari nama atau NIP karyawan…"
              aria-label="Cari penilaian"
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
          label="Daftar penilaian kinerja"
          columns={columns}
          data={list.data?.data ?? []}
          loading={list.isPending}
          fetching={list.isFetching}
          sort={parseSort(sort)}
          onSortChange={(next) =>
            // API tidak menyediakan `updatedAt:asc`; tiga kolom ini punya dua arah.
            setParam("sort", `${next.field}:${next.direction}`)
          }
          onRowClick={(row) =>
            navigate(`/personal/penilaian-kinerja/${row.id}`, {
              state: { list: params.toString() },
            })
          }
          empty={
            list.isError
              ? {
                  icon: SearchX,
                  title: "Gagal memuat penilaian",
                  description: errorMessage(list.error),
                  action: (
                    <Button variant="outline" onClick={() => void list.refetch()}>
                      Coba lagi
                    </Button>
                  ),
                }
              : filtered
                ? {
                    icon: SearchX,
                    title: "Tidak ada yang cocok",
                    description: "Ubah kata kunci atau filter.",
                  }
                : {
                    icon: ClipboardList,
                    title: "Belum ada penilaian",
                    description: "Buat draf satu karyawan atau draf massal per perusahaan.",
                  }
          }
        />
      </ListPanel>
      {dialog === "create" ? (
        <CreateDialog
          onClose={() => setDialog(null)}
          onCreated={(id) => navigate(`/personal/penilaian-kinerja/${id}`)}
        />
      ) : null}
      {dialog === "bulk" ? <BulkDialog onClose={() => setDialog(null)} /> : null}
    </>
  );
}
