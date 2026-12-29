import { ChevronRight, ClipboardList, SearchX } from "lucide-react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useAppraisals, useAppraisalTasks } from "../api";
import { appraisalPeriod } from "../components/display";

// PK-D16: antrean Penilai ("nilai") dan Superior ("setujui") di portal.
const QUEUES = {
  nilai: {
    label: "Perlu saya nilai",
    scope: "appraiser",
    status: "AWAITING_APPRAISER",
    count: "toAppraise",
    empty: "Tidak ada penilaian yang menunggu Anda nilai.",
  },
  setujui: {
    label: "Perlu saya setujui",
    scope: "superior",
    status: "AWAITING_SUPERIOR",
    count: "toApprove",
    empty: "Tidak ada penilaian yang menunggu persetujuan Anda.",
  },
} as const;
const PAGE_SIZE = 10;

export function PortalQueuePage() {
  const [params, setParams] = useSearchParams();
  const key = params.get("antrean") === "setujui" ? "setujui" : "nilai";
  const queue = QUEUES[key];
  const page = Math.max(1, Number(params.get("halaman")) || 1);
  const tasks = useAppraisalTasks(true).data;
  const list = useAppraisals({
    page,
    pageSize: PAGE_SIZE,
    scope: queue.scope,
    status: queue.status,
  });
  // Antrean menyusut (mis. semuanya sudah dinilai) → mundur ke halaman terakhir yang ada.
  const lastPage = Math.max(1, Math.ceil((list.data?.meta.total ?? 0) / PAGE_SIZE));
  const beyond = Boolean(list.data) && !list.isPlaceholderData && page > lastPage;
  useEffect(() => {
    if (beyond) setParams({ antrean: key, halaman: String(lastPage) }, { replace: true });
  }, [beyond, key, lastPage, setParams]);
  // `placeholderData` menahan baris antrean sebelumnya saat pindah tab: jangan tampilkan.
  const loading = beyond || list.isPending || (list.isPlaceholderData && list.isFetching);
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;

  return (
    <>
      <nav
        aria-label="Antrean penilaian"
        className="bg-card grid grid-cols-2 gap-1 rounded-2xl border p-1"
      >
        {(["nilai", "setujui"] as const).map((item) => (
          <Link
            key={item}
            to={`?antrean=${item}`}
            replace
            aria-current={item === key ? "page" : undefined}
            className={cn(
              "rounded-xl px-2 py-2 text-center text-sm",
              item === key ? "bg-brand-soft text-brand font-medium" : "text-muted-foreground",
            )}
          >
            {QUEUES[item].label}
            {tasks?.[QUEUES[item].count] ? ` (${tasks[QUEUES[item].count]})` : ""}
          </Link>
        ))}
      </nav>
      {loading ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : list.isError ? (
        <EmptyState
          icon={SearchX}
          title="Gagal memuat penilaian"
          description={errorMessage(list.error)}
          action={
            <Button variant="outline" onClick={() => void list.refetch()}>
              Coba lagi
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={ClipboardList} title="Antrean kosong" description={queue.empty} />
      ) : (
        <ul aria-label={queue.label} className="bg-card divide-y rounded-2xl border shadow-xs">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                to={`/absen/penilaian/${row.id}`}
                className="hover:bg-muted/50 flex items-center gap-3 px-4 py-3 transition"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {row.employee.fullName ?? "—"}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {row.employeePositionName} · {row.employeeDepartmentName}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {appraisalPeriod(row)}
                  </span>
                </span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {total > PAGE_SIZE ? (
        <TablePagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={(next) =>
            setParams({ antrean: key, halaman: String(next) }, { replace: true })
          }
        />
      ) : null}
    </>
  );
}
