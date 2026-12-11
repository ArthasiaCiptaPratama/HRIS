import type { EmploymentCategory, EmploymentCategoryGroup } from "@hris/shared";
import { ORG_UNIT_TYPE_LABELS } from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import { Search, SearchX, Users, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { FEATURES } from "@/app/feature-flags";
import {
  type DataColumn,
  DataTable,
  parseSort,
  type tableFeaturesNone,
} from "@/components/data-table";
import { FormSelect } from "@/components/form-select";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe } from "@/features/auth/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { access } from "@/lib/access";
import { formatDate } from "@/lib/format";
import {
  type EmployeeListParams,
  useCompanyScope,
  useEmployeeSummary,
  useEmployees,
  useMasterData,
} from "../api";
import { tenure, todayIso } from "../labels";
import type { EmployeeListItem } from "../schemas";
import { EmployeeAvatar } from "./employee-avatar";
import { ExitReasonBadge, StatusBadge } from "./status-badge";
import { thlColumns } from "./thl-list-columns";

const helper = createColumnHelper<typeof tableFeaturesNone, EmployeeListItem>();

export type ListVariant = "active" | "inactive";

/** Kolom pegawai; `action` = kolom tombol paling kanan (mis. "Aktifkan"). */
export function employeeColumns(
  variant: ListVariant,
  action?: (row: EmployeeListItem) => ReactNode,
  options: { showCompany?: boolean; showPkwt?: boolean; showRemaining?: boolean } = {},
): DataColumn<EmployeeListItem>[] {
  const columns: DataColumn<EmployeeListItem>[] = [
    helper.display({
      id: "name",
      header: "Karyawan",
      meta: { sortKey: "fullName", className: "min-w-[220px]" },
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <EmployeeAvatar
            name={row.original.fullName}
            photoUrl={row.original.photoUrl}
            inactive={!row.original.isActive}
          />
          <div className="min-w-0">
            <p className="group-hover:text-brand truncate font-medium transition-colors">
              {row.original.fullName}
            </p>
            {row.original.employeeNumber ? (
              <p className="text-muted-foreground font-mono text-xs">
                {row.original.employeeNumber}
              </p>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-400">NIP belum ada</p>
            )}
          </div>
        </div>
      ),
    }) as DataColumn<EmployeeListItem>,
    helper.display({
      id: "position",
      header: "Jabatan",
      meta: { className: "min-w-[180px]" },
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="truncate">{row.original.position.name}</p>
          <p className="text-muted-foreground truncate text-xs">
            {row.original.department?.name ?? "—"}
          </p>
        </div>
      ),
    }) as DataColumn<EmployeeListItem>,
    // Masukan pengguna 2026-11-26: Status + Tahap jadi satu badge ("PKWT 1"); daftar nonaktif tanpa tahap.
    helper.display({
      id: "status",
      header: "Status",
      meta:
        variant === "active" && options.showPkwt
          ? { sortKey: "contractStage", className: "whitespace-nowrap" }
          : { className: "whitespace-nowrap" },
      cell: ({ row }) => (
        <StatusBadge
          name={row.original.employmentStatus.name}
          category={row.original.employmentStatus.category}
          stage={variant === "active" ? row.original.contractStage : undefined}
        />
      ),
    }) as DataColumn<EmployeeListItem>,
  ];

  if (variant === "active" && options.showPkwt) {
    columns.push(
      helper.display({
        id: "contractEndDate",
        header: "Akhir kontrak",
        meta: { sortKey: "contractEndDate", className: "whitespace-nowrap" },
        cell: ({ row }) => {
          const endDate = row.original.contractEndDate;
          const days = endDate
            ? Math.round((Date.parse(endDate) - Date.parse(todayIso())) / 86_400_000)
            : null;
          return (
            <span
              className={
                days === null
                  ? "text-muted-foreground"
                  : days <= 30
                    ? "text-red-700"
                    : days <= 60
                      ? "text-amber-700"
                      : "text-green-700"
              }
            >
              {formatDate(endDate)}
              {/* KTR-D5 (K2): sisa hari & tanda lewat di daftar "Kontrak akan habis". */}
              {options.showRemaining && days !== null ? (
                <span className="block text-xs">
                  {days < 0
                    ? row.original.employmentStatus.category === "PROBATION"
                      ? `Masa percobaan lewat ${-days} hari`
                      : `Kontrak lewat ${-days} hari`
                    : days === 0
                      ? "Berakhir hari ini"
                      : `${days} hari lagi`}
                </span>
              ) : null}
            </span>
          );
        },
      }) as DataColumn<EmployeeListItem>,
    );
  }

  // D-040: kolom perusahaan hanya bila pengguna melihat lebih dari satu PT.
  if (options.showCompany) {
    columns.push(
      helper.display({
        id: "company",
        header: "Perusahaan",
        cell: ({ row }) => (
          <span
            className="bg-muted rounded-md px-1.5 py-0.5 font-mono text-xs"
            title={row.original.company.name}
          >
            {row.original.company.code}
          </span>
        ),
      }) as DataColumn<EmployeeListItem>,
    );
  }

  if (variant === "active") {
    columns.push(
      helper.display({
        id: "location",
        header: "Lokasi",
        meta: { headerClassName: "hidden lg:table-cell", className: "hidden lg:table-cell" },
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.workLocation?.name ?? "—"}</span>
        ),
      }) as DataColumn<EmployeeListItem>,
      // EMP-D6: homebase (POH) yang berlaku sekarang; muncul di layar lebar seperti kolom Atasan.
      helper.display({
        id: "homebase",
        header: "Homebase",
        meta: { headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell" },
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.homebase?.name ?? "—"}</span>
        ),
      }) as DataColumn<EmployeeListItem>,
      helper.display({
        id: "joinDate",
        header: "Masuk",
        meta: { sortKey: "joinDate", className: "whitespace-nowrap" },
        cell: ({ row }) => (
          <div>
            <p className="tabular-nums">{formatDate(row.original.joinDate)}</p>
            <p className="text-muted-foreground text-xs">{tenure(row.original.joinDate)}</p>
          </div>
        ),
      }) as DataColumn<EmployeeListItem>,
      helper.display({
        id: "manager",
        header: "Atasan",
        meta: { headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell" },
        cell: ({ row }) =>
          row.original.manager ? (
            <div className="flex items-center gap-2">
              <EmployeeAvatar name={row.original.manager.name} size="sm" />
              <span className="truncate text-sm">{row.original.manager.name}</span>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      }) as DataColumn<EmployeeListItem>,
    );
  } else {
    columns.push(
      helper.display({
        id: "endDate",
        header: "Tanggal keluar",
        meta: { sortKey: "endDate", className: "whitespace-nowrap" },
        cell: ({ row }) => (
          <div>
            <p className="tabular-nums">{formatDate(row.original.endDate)}</p>
            <p className="text-muted-foreground text-xs">
              Masa kerja {tenure(row.original.joinDate, row.original.endDate)}
            </p>
          </div>
        ),
      }) as DataColumn<EmployeeListItem>,
      helper.display({
        id: "reason",
        header: "Alasan",
        cell: ({ row }) => <ExitReasonBadge reason={row.original.exitReason} />,
      }) as DataColumn<EmployeeListItem>,
    );
  }

  if (action) {
    columns.push(
      helper.display({
        id: "action",
        header: () => <span className="sr-only">Aksi</span>,
        meta: { className: "text-right" },
        cell: ({ row }) => action(row.original),
      }) as DataColumn<EmployeeListItem>,
    );
  }
  return columns;
}

/** Filter & paginasi disimpan di URL: bisa dibagikan, Back/Forward bekerja, refresh tidak hilang. */
export function useListParams(defaults: { sort: string }) {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const update = (changes: Record<string, string | number | null>, resetPage = true) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null || value === "") next.delete(key);
          else next.set(key, String(value));
        }
        if (resetPage && !("page" in changes)) next.delete("page");
        return next;
      },
      { replace: true },
    );
  return {
    q: get("q"),
    page: Math.max(1, Number(get("page")) || 1),
    pageSize: [10, 20, 50, 100].includes(Number(get("size"))) ? Number(get("size")) : 20,
    departmentId: get("dept"),
    workLocationId: get("loc"),
    homebaseId: get("hb"),
    missingNumber: get("nip") === "kosong",
    managerWithoutAccount: get("managerWithoutAccount") === "true",
    noRosterToday: get("noRosterToday") === "true",
    withoutManager: get("withoutManager") === "true",
    missingKtp: get("missingKtp") === "true",
    pkwtStage: parsePkwtStage(get("tahap")),
    thlStatus: (get("thlStatus") === "APPROACHING" || get("thlStatus") === "REQUIRED"
      ? get("thlStatus")
      : undefined) as EmployeeListParams["thlStatus"],
    sort: get("sort") || defaults.sort,
    update,
  };
}

function parsePkwtStage(value: string): EmployeeListParams["pkwtStage"] {
  if (value === "belum") return "NONE";
  return value === "1" || value === "2" || value === "3" ? value : undefined;
}

/** EMP-D7: filter yang sama untuk tabel dan ekspor; paginasi bukan bagian cakupan. */
export function employeeListFilter(
  list: Pick<
    ReturnType<typeof useListParams>,
    "q" | "departmentId" | "workLocationId" | "homebaseId" | "missingNumber" | "sort"
  > &
    Partial<Pick<ReturnType<typeof useListParams>, "pkwtStage" | "thlStatus">>,
  view: Pick<
    EmployeeListParams,
    "active" | "category" | "group" | "companyId" | "excludeInternship"
  > &
    Partial<Pick<EmployeeListParams, "contractEndsWithin">>,
): Omit<EmployeeListParams, "page" | "pageSize"> {
  return {
    ...view,
    q: list.q || undefined,
    departmentId: list.departmentId || undefined,
    workLocationId: list.workLocationId || undefined,
    homebaseId: list.homebaseId || undefined,
    missingNumber: list.missingNumber || undefined,
    pkwtStage: view.active && view.category === "PKWT" ? list.pkwtStage : undefined,
    thlStatus:
      FEATURES.thlEvaluation && view.active && view.category === "DAILY_WORKER"
        ? list.thlStatus
        : undefined,
    sort: list.sort,
  };
}

export function EmployeeListView({
  variant,
  category,
  group,
  excludeInternship,
  columns,
  onRowClick,
  emptyTitle,
  emptyDescription,
  emptyAction,
  toolbarExtra,
  contractEndsWithin,
  defaultSort,
}: {
  variant: ListVariant;
  category?: EmploymentCategory | undefined;
  group?: EmploymentCategoryGroup | undefined;
  excludeInternship?: boolean | undefined;
  columns: DataColumn<EmployeeListItem>[];
  onRowClick?: (row: EmployeeListItem) => void;
  emptyTitle: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  toolbarExtra?: ReactNode;
  /** KTR-D5 (K2): hanya kontrak aktif yang berakhir ≤ N hari lagi (termasuk yang lewat). */
  contractEndsWithin?: number | undefined;
  defaultSort?: string | undefined;
}) {
  const list = useListParams({
    sort: defaultSort ?? (variant === "active" ? "fullName:asc" : "endDate:desc"),
  });
  const me = useMe().data;
  const master = useMasterData();
  const isPkwt = variant === "active" && category === "PKWT";
  const isThl = FEATURES.thlEvaluation && variant === "active" && category === "DAILY_WORKER";
  const summary = useEmployeeSummary(isPkwt || isThl);
  const { selectedId: companyId } = useCompanyScope();
  const [search, setSearch] = useState(list.q);
  const debounced = useDebouncedValue(search, 300);
  const searchRef = useRef<HTMLInputElement>(null);

  // Ketikan → URL (setelah jeda); URL berubah dari luar (Back) → kotak pencarian ikut.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya bereaksi pada nilai debounce
  useEffect(() => {
    if (debounced !== list.q) list.update({ q: debounced });
  }, [debounced]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sinkron dari URL saja
  useEffect(() => {
    if (list.q !== debounced) setSearch(list.q);
  }, [list.q]);

  // "/" memfokuskan pencarian (kecuali sedang mengetik di input lain).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const params: EmployeeListParams = useMemo(
    () => ({
      page: list.page,
      pageSize: list.pageSize,
      managerWithoutAccount: variant === "active" && list.managerWithoutAccount ? true : undefined,
      noRosterToday: variant === "active" && list.noRosterToday ? true : undefined,
      withoutManager: variant === "active" && list.withoutManager ? true : undefined,
      missingKtp: variant === "active" && list.missingKtp ? true : undefined,
      ...employeeListFilter(
        {
          q: list.q,
          departmentId: list.departmentId,
          workLocationId: list.workLocationId,
          homebaseId: list.homebaseId,
          missingNumber: list.missingNumber,
          pkwtStage: list.pkwtStage,
          thlStatus: list.thlStatus,
          sort: list.sort,
        },
        {
          active: variant === "active",
          category,
          group,
          excludeInternship,
          companyId,
          contractEndsWithin,
        },
      ),
    }),
    [
      list.page,
      list.pageSize,
      list.q,
      list.departmentId,
      list.workLocationId,
      list.homebaseId,
      list.missingNumber,
      list.pkwtStage,
      list.thlStatus,
      list.managerWithoutAccount,
      list.noRosterToday,
      list.withoutManager,
      list.missingKtp,
      list.sort,
      category,
      group,
      excludeInternship,
      companyId,
      contractEndsWithin,
      variant,
    ],
  );
  const query = useEmployees(params);
  // Opsi C (pilihan pengguna 2026-11-26): badge Status gabungan + satu kolom hari hadir per bulan.
  const displayColumns = isThl ? thlColumns(columns) : columns;
  const rows = query.data?.data ?? [];
  const total = query.data?.meta.total ?? 0;
  const filtered = Boolean(
    list.q ||
      list.departmentId ||
      list.workLocationId ||
      list.homebaseId ||
      list.missingNumber ||
      list.managerWithoutAccount ||
      list.noRosterToday ||
      list.withoutManager ||
      list.missingKtp,
  );

  // Halaman di luar jangkauan (mis. setelah filter) → kembali ke halaman terakhir yang ada.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cukup saat total berubah
  useEffect(() => {
    const last = Math.max(1, Math.ceil(total / list.pageSize));
    if (query.data && list.page > last) list.update({ page: last }, false);
  }, [total]);

  return (
    <div className="bg-card animate-fade-up overflow-hidden rounded-2xl border shadow-[0_1px_2px_rgb(24_24_27/0.04),0_12px_32px_-16px_rgb(24_24_27/0.08)]">
      <div className="flex flex-col gap-3 border-b p-3 sm:p-4 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            ref={searchRef}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama, NIP, email…"
            aria-label="Cari karyawan"
            className="h-9 pr-9 pl-9 sm:pr-16"
          />
          {search ? (
            <button
              type="button"
              aria-label="Hapus pencarian"
              onClick={() => setSearch("")}
              className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded p-1"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd className="text-muted-foreground bg-muted pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border px-1.5 font-mono text-[10px] sm:inline">
              /
            </kbd>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:flex">
          <FormSelect
            aria-label="Filter unit organisasi"
            className="h-9 sm:w-52"
            value={list.departmentId}
            onChange={(value) => list.update({ dept: value })}
            placeholder="Semua unit"
            noneLabel="Semua unit"
            options={(master.data?.departments ?? []).map((d) => ({
              value: d.id,
              label: d.name,
              hint: ORG_UNIT_TYPE_LABELS[d.unitType],
            }))}
          />
          <FormSelect
            aria-label="Filter lokasi"
            className="h-9 sm:w-48"
            value={list.workLocationId}
            onChange={(value) => list.update({ loc: value })}
            placeholder="Semua lokasi"
            noneLabel="Semua lokasi"
            options={(master.data?.workLocations ?? []).map((l) => ({
              value: l.id,
              label: l.name,
            }))}
          />
          {/* EMP-D6: filter homebase (POH); disembunyikan bila master belum berisi. */}
          {(master.data?.homebases ?? []).length > 0 || list.homebaseId ? (
            <FormSelect
              aria-label="Filter homebase"
              className="h-9 sm:w-48"
              value={list.homebaseId}
              onChange={(value) => list.update({ hb: value })}
              placeholder="Semua homebase"
              noneLabel="Semua homebase"
              options={(master.data?.homebases ?? []).map((h) => ({
                value: h.id,
                label: h.name,
              }))}
            />
          ) : null}
          <Button
            variant={list.missingNumber ? "secondary" : "outline"}
            size="sm"
            className="h-9"
            aria-pressed={list.missingNumber}
            onClick={() => list.update({ nip: list.missingNumber ? null : "kosong" })}
          >
            NIP belum ada
          </Button>
          {variant === "active" ? (
            <Button
              variant={list.managerWithoutAccount ? "secondary" : "outline"}
              size="sm"
              className="h-9"
              aria-pressed={list.managerWithoutAccount}
              onClick={() =>
                list.update({ managerWithoutAccount: list.managerWithoutAccount ? null : "true" })
              }
            >
              Atasan tanpa akun
            </Button>
          ) : null}
          {/* EMP-D11 (T9): filter dari kartu "Data belum lengkap" di dashboard — chip hanya tampil saat
              aktif (untuk melepasnya), supaya baris filter yang ada tidak bertambah sesak. */}
          {variant === "active"
            ? (
                [
                  ["noRosterToday", "Tanpa jadwal hari ini", list.noRosterToday],
                  ["withoutManager", "Tanpa atasan", list.withoutManager],
                  ["missingKtp", "Tanpa NIK KTP", list.missingKtp],
                ] as const
              )
                .filter(([, , active]) => active)
                .map(([key, label]) => (
                  <Button
                    key={key}
                    variant="secondary"
                    size="sm"
                    className="h-9"
                    aria-pressed
                    onClick={() => list.update({ [key]: null })}
                  >
                    {label} <X aria-hidden />
                  </Button>
                ))
            : null}
          {filtered ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-9"
              onClick={() => {
                setSearch("");
                list.update({
                  q: null,
                  dept: null,
                  loc: null,
                  hb: null,
                  nip: null,
                  managerWithoutAccount: null,
                  noRosterToday: null,
                  withoutManager: null,
                  missingKtp: null,
                  tahap: null,
                });
              }}
            >
              <X /> Reset
            </Button>
          ) : null}
          {toolbarExtra}
        </div>
      </div>

      {isPkwt ? (
        // KTR-D2 revisi: filter tahap PKWT dari kontrak aktif; jumlah dari summary `pkwtStages`.
        <fieldset
          aria-label="Filter Tahap"
          className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 border-b p-3 sm:px-4"
        >
          <legend className="sr-only">Filter Tahap</legend>
          <span className="text-muted-foreground text-sm">Tahap</span>
          {(
            [
              { value: undefined, label: "Semua", count: summary.data?.active.byCategory.PKWT },
              { value: "1", label: "PKWT 1", count: summary.data?.active.pkwtStages.stage1 },
              { value: "2", label: "PKWT 2", count: summary.data?.active.pkwtStages.stage2 },
              { value: "3", label: "PKWT 3", count: summary.data?.active.pkwtStages.stage3 },
              {
                value: "NONE",
                label: "Tahap belum diisi",
                count: summary.data?.active.pkwtStages.none,
              },
            ] as const
          ).map((chip) => (
            <Button
              key={chip.label}
              size="sm"
              variant={list.pkwtStage === chip.value ? "brand" : "outline"}
              aria-pressed={list.pkwtStage === chip.value}
              className="rounded-full"
              onClick={() =>
                list.update({ tahap: chip.value === "NONE" ? "belum" : (chip.value ?? null) })
              }
            >
              {chip.label}{" "}
              <span className="font-mono text-xs tabular-nums">{chip.count ?? "·"}</span>
            </Button>
          ))}
        </fieldset>
      ) : null}

      {isThl ? (
        <fieldset
          aria-label="Filter status THL"
          className="m-0 flex flex-wrap gap-2 border-0 border-b p-3"
        >
          <legend className="sr-only">Filter status THL</legend>
          {(
            [
              {
                value: undefined,
                label: "Semua",
                count: summary.data?.active.byCategory.DAILY_WORKER,
              },
              {
                value: "APPROACHING",
                label: "Mendekati batas",
                count: summary.data?.active.thlStatuses.APPROACHING,
              },
              {
                value: "REQUIRED",
                label: "Wajib diangkat PKWTT",
                count: summary.data?.active.thlStatuses.REQUIRED,
              },
            ] as const
          ).map((chip) => (
            <Button
              key={chip.label}
              size="sm"
              className="rounded-full"
              variant={list.thlStatus === chip.value ? "brand" : "outline"}
              aria-pressed={list.thlStatus === chip.value}
              onClick={() => list.update({ thlStatus: chip.value ?? null })}
            >
              {chip.label} ({chip.count ?? "·"})
            </Button>
          ))}
        </fieldset>
      ) : null}
      <DataTable
        label="Daftar karyawan"
        columns={
          variant === "active" &&
          list.managerWithoutAccount &&
          me &&
          access.inviteRoles(me).includes("EMPLOYEE")
            ? [
                ...displayColumns,
                helper.display({
                  id: "invite",
                  header: "Akun",
                  cell: ({ row }) => (
                    <Link
                      className="text-brand underline"
                      onClick={(event) => event.stopPropagation()}
                      to={`/akun?invite=${encodeURIComponent(row.original.id)}`}
                    >
                      Undang akun
                    </Link>
                  ),
                }) as DataColumn<EmployeeListItem>,
              ]
            : displayColumns
        }
        data={rows}
        loading={query.isPending}
        fetching={query.isFetching}
        sort={parseSort(list.sort)}
        onSortChange={(sort) => list.update({ sort: `${sort.field}:${sort.direction}` })}
        {...(onRowClick ? { onRowClick } : {})}
        skeletonRows={Math.min(list.pageSize, 8)}
        empty={
          query.isError
            ? { icon: SearchX, title: "Gagal memuat data", description: query.error.message }
            : filtered
              ? {
                  icon: SearchX,
                  title: "Tidak ada yang cocok",
                  description: "Coba kata kunci lain atau hapus filter.",
                }
              : {
                  icon: Users,
                  title: emptyTitle,
                  description: emptyDescription,
                  action: emptyAction,
                }
        }
      />

      {total > 0 ? (
        <div className="border-t">
          <TablePagination
            page={list.page}
            pageSize={list.pageSize}
            total={total}
            onPageChange={(page) => list.update({ page }, false)}
            onPageSizeChange={(size) => list.update({ size })}
          />
        </div>
      ) : null}
    </div>
  );
}
