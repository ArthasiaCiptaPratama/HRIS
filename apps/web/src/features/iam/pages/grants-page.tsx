import { PERMISSION_LABELS, PERMISSIONS, type Permission, ROLE_LABELS } from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import { ChevronRight, KeyRound, Plus, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { type DataColumn, DataTable, type tableFeaturesNone } from "@/components/data-table";
import { ListPanel } from "@/components/list-panel";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
import {
  ActiveFilters,
  type FilterSpec,
  FilterToolbar,
  useTableFilters,
} from "@/components/table-filters";
import { TablePagination } from "@/components/table-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCompanyScope } from "@/features/employee/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAccounts, useGrantAccounts, useGrants, useRevokeGrantBatch } from "../api";
import { GrantBatchDialog } from "../components/grant-batch-dialog";
import type { Grant, GrantAccount, GrantAccountStatus } from "../schemas";

// UI Admin 2026-12-14 (kutipan pengguna "setuju" atas sketsa tahap 1): Grant izin 1 baris per akun;
// daftar izin lengkap + cabut per izin di dialog Kelola (tengah layar, kepala & kaki tetap).

/** Kelompok izin untuk ringkasan kolom "Izin" & pengelompokan di dialog Kelola. */
const PERMISSION_GROUPS: { label: string; permissions: Permission[] }[] = [
  { label: "Data pribadi", permissions: ["employee.personal.read", "employee.personal.write"] },
  { label: "Rekening", permissions: ["employee.bank.read", "employee.bank.write"] },
  { label: "Dokumen", permissions: ["employee.documents.read", "employee.documents.write"] },
  {
    label: "Onboarding & pengajuan",
    permissions: ["employee.onboarding.review", "employee.changes.review"],
  },
  { label: "Kontrak", permissions: ["contract.manage"] },
  { label: "Disiplin", permissions: ["employee.discipline.read", "employee.discipline.write"] },
  {
    label: "Gaji & biaya",
    permissions: ["payroll.period.prepare", "payroll.payslip.manage", "labor.cost.read"],
  },
  { label: "Aset", permissions: ["asset.manage"] },
  { label: "Organisasi", permissions: ["org.structure.manage"] },
];
const GROUP_OF = new Map(
  PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p, g.label] as const)),
);

const STATUS_LABEL: Record<GrantAccountStatus, string> = {
  ACTIVE: "Aktif",
  EXPIRED: "Kedaluwarsa",
  REVOKED: "Dicabut",
};

/** HP: status grant di bawah email — eksplisit "Izin …" agar tidak terbaca sebagai status akun. */
const MOBILE_STATUS_LABEL: Record<GrantAccountStatus, string> = {
  ACTIVE: "Izin aktif",
  EXPIRED: "Izin kedaluwarsa",
  REVOKED: "Izin dicabut",
};

function groupSummary(permissions: Permission[]) {
  const groups = [...new Set(permissions.map((p) => GROUP_OF.get(p) ?? p))];
  const shown = groups.slice(0, 3).join(", ");
  return groups.length > 3 ? `${shown} +${groups.length - 3}` : shown;
}

/** Baris tabel: DataTable butuh `id` (= id akun). */
type AccountRow = GrantAccount & { id: string };
const columnHelper = createColumnHelper<typeof tableFeaturesNone, AccountRow>();

const FILTERS: FilterSpec[] = [
  {
    key: "status",
    label: "Status",
    kind: "select",
    defaultValue: "ACTIVE",
    options: (Object.keys(STATUS_LABEL) as GrantAccountStatus[]).map((s) => ({
      value: s,
      label: s === "ACTIVE" ? "Punya izin aktif" : `Semua izin ${STATUS_LABEL[s].toLowerCase()}`,
    })),
  },
  {
    key: "izin",
    label: "Izin",
    kind: "multi",
    options: PERMISSIONS.map((p) => ({ value: p, label: PERMISSION_LABELS[p] })),
  },
];

export function GrantsPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 300);
  const filters = useTableFilters(FILTERS, { onChange: () => setPage(1) });
  const status = (filters.values.status || undefined) as GrantAccountStatus | undefined;
  const list = useGrantAccounts({
    page,
    pageSize,
    q: q || undefined,
    status,
    permissions: filters.values.izin || undefined,
  });
  const scope = useCompanyScope();
  // Penerima grant baru hanya HR_ADMIN/MANAGER aktif (PLAN §4.2).
  const hr = useAccounts({ page: 1, pageSize: 100, role: "HR_ADMIN", isActive: true });
  const managers = useAccounts({ page: 1, pageSize: 100, role: "MANAGER", isActive: true });
  const recipients = useMemo(
    () => [...(hr.data?.data ?? []), ...(managers.data?.data ?? [])],
    [hr.data, managers.data],
  );
  const [batch, setBatch] = useState<{ open: boolean; accountIds?: string[] }>({ open: false });
  const [managing, setManaging] = useState<GrantAccount | null>(null);
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;

  const columns: DataColumn<AccountRow>[] = [
    columnHelper.display({
      id: "account",
      header: "Akun",
      meta: { className: "max-w-[136px] md:max-w-none md:min-w-[220px]" },
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{row.original.email}</p>
          <p className="text-muted-foreground text-xs">
            {ROLE_LABELS[row.original.role]}
            {row.original.accountActive ? "" : " · akun nonaktif"}
            {/* HP: kolom Status disembunyikan → status ringkas di bawah email. */}
            <span className="md:hidden">
              {" · "}
              <span
                className={row.original.status === "ACTIVE" ? "text-success-soft-foreground" : ""}
              >
                {MOBILE_STATUS_LABEL[row.original.status]}
              </span>
            </span>
          </p>
        </div>
      ),
    }) as DataColumn<AccountRow>,
    columnHelper.display({
      id: "permissions",
      header: "Izin",
      meta: {
        className: "md:min-w-[220px] whitespace-nowrap md:whitespace-normal",
        filter: filters.column("izin"),
      },
      cell: ({ row }) => {
        const active = row.original.activePermissions;
        return active.length ? (
          <span>
            <span className="font-medium tabular-nums">{active.length} izin</span>
            <span className="text-muted-foreground hidden md:inline">
              {" "}
              · {groupSummary(active)}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">
            <span className="md:hidden">0 izin</span>
            <span className="hidden md:inline">Tidak ada izin aktif</span>
          </span>
        );
      },
    }) as DataColumn<AccountRow>,
    columnHelper.display({
      id: "expiry",
      header: "Berlaku sampai",
      // HP: disembunyikan supaya Status & Kelola tetap dekat (detail ada di dialog Kelola).
      meta: {
        className: "hidden whitespace-nowrap tabular-nums text-muted-foreground md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      cell: ({ row }) =>
        row.original.status !== "ACTIVE"
          ? "—"
          : row.original.nearestExpiry
            ? `${formatDate(row.original.nearestExpiry)} (terdekat)`
            : "Tanpa batas",
    }) as DataColumn<AccountRow>,
    columnHelper.display({
      id: "status",
      header: "Status",
      meta: {
        filter: filters.column("status"),
        className: "hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      cell: ({ row }) => (
        <Badge variant={row.original.status === "ACTIVE" ? "success" : "muted"}>
          {STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    }) as DataColumn<AccountRow>,
    columnHelper.display({
      id: "action",
      header: () => <span className="sr-only">Aksi</span>,
      meta: { className: "text-right" },
      cell: ({ row }) => (
        <Button
          size="sm"
          variant="outline"
          onClick={(event) => {
            event.stopPropagation();
            setManaging(row.original);
          }}
        >
          Kelola
        </Button>
      ),
    }) as DataColumn<AccountRow>,
  ];

  return (
    <div>
      <PageHeader
        title="Grant izin"
        description="Izin tambahan untuk HR Admin & Manager, berbatas waktu dan diaudit. Data gaji hanya lewat izin Kelola slip gaji (HR Admin, per PT) dan upah harian THL."
        actions={
          <Button variant="brand" onClick={() => setBatch({ open: true })}>
            <KeyRound /> Beri grant
          </Button>
        }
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
              placeholder="Cari email akun…"
              aria-label="Cari akun"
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
          label="Grant per akun"
          columns={columns}
          data={rows.map((r) => ({ ...r, id: r.accountId }))}
          loading={list.isPending}
          fetching={list.isFetching}
          skeletonRows={Math.min(pageSize, 8)}
          skeletonAvatar={false}
          onRowClick={(row) => setManaging(row)}
          empty={
            list.isError
              ? {
                  icon: SearchX,
                  title: "Gagal memuat data",
                  description: errorMessage(list.error),
                }
              : {
                  icon: KeyRound,
                  title: filters.activeCount || q ? "Tidak ada akun yang cocok" : "Belum ada grant",
                  description: "Grant memberi HR Admin/Manager akses data sensitif sementara.",
                }
          }
        />
      </ListPanel>
      <GrantBatchDialog
        open={batch.open}
        onOpenChange={(open) => setBatch(open ? { ...batch, open } : { open: false })}
        recipients={recipients}
        companies={scope.companies}
        initialAccountIds={batch.accountIds}
      />
      {managing ? (
        <ManageGrantsDialog
          account={managing}
          canAdd={managing.accountActive && recipients.some((r) => r.id === managing.accountId)}
          onAdd={() => {
            const accountIds = [managing.accountId];
            setManaging(null);
            setBatch({ open: true, accountIds });
          }}
          onClose={() => setManaging(null)}
        />
      ) : null}
    </div>
  );
}

/** Dialog Kelola: semua izin satu akun, dikelompokkan; cabut per izin atau terpilih (dengan alasan). */
function ManageGrantsDialog({
  account,
  canAdd,
  onAdd,
  onClose,
}: {
  account: GrantAccount;
  canAdd: boolean;
  onAdd: () => void;
  onClose: () => void;
}) {
  const grants = useGrants({ page: 1, pageSize: 100, accountIds: account.accountId });
  const [selected, setSelected] = useState<string[]>([]);
  const [revoking, setRevoking] = useState<string[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const all = grants.data?.data ?? [];
  const active = all.filter((g) => g.isActive);
  const history = all.filter((g) => !g.isActive);
  const groups = PERMISSION_GROUPS.map((group) => ({
    label: group.label,
    grants: active
      .filter((g) => group.permissions.includes(g.permission))
      .sort(
        (a, b) => group.permissions.indexOf(a.permission) - group.permissions.indexOf(b.permission),
      ),
  })).filter((g) => g.grants.length);
  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const describe = (id: string) => {
    const grant = all.find((g) => g.id === id);
    return grant ? PERMISSION_LABELS[grant.permission] : id;
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 p-0 sm:max-w-2xl">
          <DialogHeader className="border-b p-5 pr-12">
            <DialogTitle className="truncate">Kelola izin — {account.email}</DialogTitle>
            <DialogDescription>
              {ROLE_LABELS[account.role]}
              {account.accountActive ? "" : " · akun nonaktif"} · {active.length} izin aktif
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {grants.isPending ? (
              <p className="text-muted-foreground text-sm">Memuat izin…</p>
            ) : grants.isError ? (
              <p className="text-destructive text-sm">{errorMessage(grants.error)}</p>
            ) : (
              <div className="space-y-5">
                {groups.length === 0 ? (
                  <p className="text-muted-foreground text-sm">Tidak ada izin aktif.</p>
                ) : (
                  groups.map((group) => (
                    <section key={group.label} aria-label={group.label}>
                      <h3 className="text-muted-foreground mb-1.5 text-xs font-medium">
                        {group.label}
                      </h3>
                      <ul className="divide-y rounded-lg border">
                        {group.grants.map((g) => (
                          <GrantRow
                            key={g.id}
                            grant={g}
                            checked={selected.includes(g.id)}
                            onToggle={() => toggle(g.id)}
                            onRevoke={() => setRevoking([g.id])}
                          />
                        ))}
                      </ul>
                    </section>
                  ))
                )}
                {history.length ? (
                  <section aria-label="Riwayat">
                    <button
                      type="button"
                      aria-expanded={showHistory}
                      onClick={() => setShowHistory((v) => !v)}
                      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-medium"
                    >
                      <ChevronRight
                        className={cn("size-3.5 transition-transform", showHistory && "rotate-90")}
                        aria-hidden
                      />
                      Riwayat (dicabut / kedaluwarsa) {history.length}
                    </button>
                    {showHistory ? (
                      <ul className="mt-1.5 divide-y rounded-lg border">
                        {history.map((g) => (
                          <li key={g.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                            <span className="text-muted-foreground min-w-0 flex-1">
                              {PERMISSION_LABELS[g.permission]}
                            </span>
                            <span className="text-muted-foreground text-xs whitespace-nowrap">
                              {g.revokedAt
                                ? `Dicabut ${formatDate(g.revokedAt)}`
                                : `Kedaluwarsa ${formatDate(g.expiresAt)}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </section>
                ) : null}
              </div>
            )}
          </div>
          <DialogFooter className="border-t p-4 sm:justify-between">
            {canAdd ? (
              <Button variant="outline" onClick={onAdd}>
                <Plus /> Tambah izin
              </Button>
            ) : (
              <span />
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="ghost" onClick={onClose}>
                Tutup
              </Button>
              <Button
                variant="outline"
                className="text-destructive"
                disabled={selected.length === 0}
                onClick={() => setRevoking(selected)}
              >
                Cabut terpilih ({selected.length})
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {revoking ? (
        <RevokeBatchDialog
          ids={revoking}
          describe={describe}
          onClose={(done) => {
            if (done) setSelected((prev) => prev.filter((id) => !revoking.includes(id)));
            setRevoking(null);
          }}
        />
      ) : null}
    </>
  );
}

function GrantRow({
  grant,
  checked,
  onToggle,
  onRevoke,
}: {
  grant: Grant;
  checked: boolean;
  onToggle: () => void;
  onRevoke: () => void;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <input
        type="checkbox"
        aria-label={`Pilih ${PERMISSION_LABELS[grant.permission]}`}
        className="accent-brand size-4 shrink-0"
        checked={checked}
        onChange={onToggle}
      />
      <span className="min-w-0 flex-1 text-sm">{PERMISSION_LABELS[grant.permission]}</span>
      <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
        {grant.expiresAt ? formatDate(grant.expiresAt) : "Tanpa batas"}
      </span>
      <Button size="sm" variant="ghost" className="text-destructive" onClick={onRevoke}>
        Cabut
      </Button>
    </li>
  );
}

/** IAM-D2: konfirmasi cabut (satu atau terpilih) + alasan untuk semua; yang sudah tidak aktif dilewati. */
function RevokeBatchDialog({
  ids,
  describe,
  onClose,
}: {
  ids: string[];
  describe: (id: string) => string;
  onClose: (done: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const revoke = useRevokeGrantBatch();
  const submit = async () => {
    try {
      const res = await revoke.mutateAsync({
        ids,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success(
        `${res.data.revoked} grant dicabut${res.data.skipped ? `; ${res.data.skipped} dilewati (sudah tidak aktif)` : ""}. Berlaku di request berikutnya.`,
      );
      onClose(true);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !revoke.isPending && onClose(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cabut {ids.length} izin?</DialogTitle>
          <DialogDescription>
            Izin hilang di request berikutnya. Pemilik grant mendapat satu notifikasi.
          </DialogDescription>
        </DialogHeader>
        <ul className="bg-muted/40 max-h-48 space-y-1 overflow-y-auto rounded-md p-3 text-sm">
          {ids.map((id) => (
            <li key={id} className="break-words">
              {describe(id)}
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <Label htmlFor="revoke-reason">Alasan (opsional, berlaku untuk semua)</Label>
          <Textarea
            id="revoke-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={revoke.isPending} onClick={() => onClose(false)}>
            Batal
          </Button>
          <Button variant="destructive" disabled={revoke.isPending} onClick={() => void submit()}>
            {revoke.isPending ? "Mencabut…" : `Cabut ${ids.length} izin`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
