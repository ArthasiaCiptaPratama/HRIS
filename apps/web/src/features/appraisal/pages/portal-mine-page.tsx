import { TEMPLATES } from "@hris/shared";
import { ChevronRight, ClipboardList, SearchX } from "lucide-react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { RECHECK, useAppraisals } from "../api";
import { appraisalPeriod, ResultCell } from "../components/display";

const PAGE_SIZE = 10;

function MyList() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("halaman")) || 1);
  // `scope=self` selalu eksplisit: bawaan SA/HR_ADMIN adalah daftar HR.
  const list = useAppraisals({ page, pageSize: PAGE_SIZE, scope: "self" }, RECHECK);
  const total = list.data?.meta.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const beyond = Boolean(list.data) && !list.isPlaceholderData && page > lastPage;
  useEffect(() => {
    if (beyond) setParams({ halaman: String(lastPage) }, { replace: true });
  }, [beyond, lastPage, setParams]);
  const rows = list.data?.data ?? [];

  if (beyond || list.isPending) return <Skeleton className="h-40 rounded-2xl" />;
  if (list.isError)
    return (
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
    );
  if (rows.length === 0)
    return (
      <EmptyState
        icon={ClipboardList}
        title="Belum ada hasil"
        description="Hasil penilaian kinerja Anda muncul di sini setelah disetujui."
      />
    );
  return (
    <>
      <ul
        aria-label="Penilaian Kinerja Saya"
        aria-busy={list.isPlaceholderData}
        className="bg-card divide-y rounded-2xl border shadow-xs"
      >
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              to={`/absen/penilaian/${row.id}`}
              className="hover:bg-muted/50 flex items-center gap-3 px-4 py-3 transition"
            >
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block text-sm font-medium">{appraisalPeriod(row)}</span>
                <span className="text-muted-foreground block text-xs">
                  {TEMPLATES[row.templateCode].label}
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="tabular-nums">
                    {row.totalScore ?? "—"} / {row.maxScore}
                  </span>
                  <ResultCell row={row} />
                </span>
              </span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {total > PAGE_SIZE ? (
        <TablePagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={(next) => setParams({ halaman: String(next) }, { replace: true })}
        />
      ) : null}
    </>
  );
}

/** PK-D16: hasil milik sendiri yang sudah disetujui (PK-D10), semua role. */
export function PortalMyAppraisalsPage() {
  return (
    <>
      <h2 className="text-lg font-semibold">Penilaian Kinerja Saya</h2>
      <MyList />
    </>
  );
}
