import { ONBOARDING_STATUS_LABELS, ONBOARDING_STATUSES, type OnboardingStatus } from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import {
  Ban,
  ClipboardCheck,
  FileUp,
  Link2,
  LockOpen,
  Mail,
  MailCheck,
  MailPlus,
  Pencil,
  RotateCcw,
  SearchX,
  Send,
  UserPlus,
  X,
} from "lucide-react";
import { type FormEvent, useDeferredValue, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  type DataColumn,
  DataTable,
  parseSort,
  type tableFeaturesNone,
} from "@/components/data-table";
import { ListPanel } from "@/components/list-panel";
import { PageHeader } from "@/components/page-header";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { SearchField } from "@/components/search-field";
import { SelectCheckbox } from "@/components/select-checkbox";
import { ActiveFilters, FilterToolbar, useTableFilters } from "@/components/table-filters";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMe } from "@/features/auth/api";
import { useEmployee } from "@/features/employee/api";
import { EmployeePicker } from "@/features/employee/components/employee-picker";
import { access } from "@/lib/access";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import {
  CANDIDATE_SORTS,
  useCancelInvitation,
  useChangeInvitationEmail,
  useInviteExisting,
  useOnboardingCandidates,
  useProcessInvitations,
  useResendInvitation,
  useResetIdentityCheck,
  useRestoreOnboarding,
} from "../api";
import { BulkResendBar, BulkResendDialog, useRecipientSelection } from "../bulk-resend";
import { InviteEmailDialog } from "../invite-email-dialog";
import type { OnboardingCandidateRow } from "../schemas";

// D-045 bagian a: Administrasi › Penerimaan Karyawan Baru — daftar calon per status + undangan.

const column = createColumnHelper<typeof tableFeaturesNone, OnboardingCandidateRow>();
const col = (def: Parameters<typeof column.display>[0]) =>
  column.display(def) as DataColumn<OnboardingCandidateRow>;

/** Tab yang ditampilkan (Disetujui hanya relevan untuk karyawan terdaftar yang diundang). */
const STATUS_VARIANT: Record<OnboardingStatus, "muted" | "warning" | "success" | "brand"> = {
  NOT_INVITED: "muted",
  INVITED: "brand",
  FILLING: "warning",
  SUBMITTED: "warning",
  REVISION_REQUESTED: "warning",
  APPROVED: "success",
  CANCELLED: "muted",
};

const INVITE_ERROR: Record<string, string> = {
  INVITE_FAILED: "gagal dikirim",
  EMAIL_HAS_ACCOUNT: "email sudah dipakai akun lain",
  EMPLOYEE_HAS_ACCOUNT: "sudah punya akun",
  EMAIL_MISMATCH: "email berbeda dengan akun — pakai Ubah email undangan",
  CANCELLED: "dibatalkan",
  EMAIL_CHANGED: "email diganti",
};

export function OnboardingPage() {
  const me = useMe().data;
  const canReview = me ? access.reviewOnboarding(me) : false;
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [emailInviteOpen, setEmailInviteOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get("status") as OnboardingStatus | null;
  const sort = CANDIDATE_SORTS.find((s) => s === searchParams.get("sort"));
  const selection = useRecipientSelection();
  const [bulkOpen, setBulkOpen] = useState(false);
  // ONB-D9: mode pilih (`?pilih=1`) = entri riwayat sendiri, jadi Back keluar dari mode. Pencarian &
  // halaman (bukan bagian URL) disimpan saat masuk dan dikembalikan saat keluar, lewat jalur mana pun.
  const selecting = searchParams.get("pilih") === "1";
  const [wasSelecting, setWasSelecting] = useState(selecting);
  const [before, setBefore] = useState<{ search: string; page: number } | null>(null);
  if (selecting !== wasSelecting) {
    setWasSelecting(selecting);
    setBefore(selecting ? { search, page } : null);
    setSearch(selecting ? "" : (before?.search ?? ""));
    setPage(selecting ? 1 : (before?.page ?? 1));
    if (!selecting) {
      selection.clear();
      setBulkOpen(false);
    }
  }
  const startSelecting = () => setSearchParams({ pilih: "1", sort: "invitation:asc" });
  const leaveSelecting = () => {
    // `before` kosong = halaman dimuat langsung dalam mode pilih: tidak ada entri asal untuk dituju.
    if (before) navigate(-1);
    else setSearchParams({}, { replace: true });
  };
  const list = useOnboardingCandidates({
    sort,
    resendable: selecting,
    status: status || undefined,
    q,
    page,
    pageSize,
  });
  const counts = list.data?.meta.counts;
  const filters = useTableFilters(
    [
      {
        key: "status",
        label: "Status",
        kind: "select",
        options: ONBOARDING_STATUSES.map((value) => ({
          value,
          label: ONBOARDING_STATUS_LABELS[value],
          count: counts?.[value] ?? 0,
        })),
      },
    ],
    { onChange: () => setPage(1) },
  );
  const process = useProcessInvitations();
  const resend = useResendInvitation();
  const restore = useRestoreOnboarding();
  const [restoreTarget, setRestoreTarget] = useState<OnboardingCandidateRow | null>(null);
  // ONB-D1: ubah email / batalkan undangan (akun belum pernah login).
  const [emailTarget, setEmailTarget] = useState<OnboardingCandidateRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<OnboardingCandidateRow | null>(null);
  const cancelInvite = useCancelInvitation();
  const resetIdentity = useResetIdentityCheck();
  const onResetIdentity = async (row: OnboardingCandidateRow) => {
    try {
      await resetIdentity.mutateAsync(row.id);
      toast.success(`Kunci verifikasi ${row.fullName} dibuka.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const onCancelInvite = async () => {
    if (!cancelTarget) return;
    try {
      await cancelInvite.mutateAsync(cancelTarget.id);
      toast.success(`Undangan untuk ${cancelTarget.fullName} dibatalkan.`);
      setCancelTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const onRestore = async () => {
    if (!restoreTarget) return;
    try {
      await restore.mutateAsync(restoreTarget.id);
      toast.success(`Penerimaan ${restoreTarget.fullName} dipulihkan.`);
      setRestoreTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const total = list.data?.meta.total ?? 0;
  // Baris habis di halaman terakhir (mis. semuanya baru masuk antrean) → mundur ke halaman yang ada.
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (list.data && !list.isPlaceholderData && page > lastPage) setPage(lastPage);
  const rows = list.data?.data ?? [];
  const selectedHere = rows.filter((r) => selection.selected.has(r.id)).length;
  const allSelected = rows.length > 0 && selectedHere === rows.length;
  const outsideCount = selection.selected.size - selectedHere;
  const queuedOnPage = rows.some((r) => r.invitation?.status === "QUEUED");

  const onProcess = async () => {
    try {
      const result = await process.mutateAsync();
      toast.success(
        `${result.sent} undangan terkirim${result.failed ? `, ${result.failed} gagal` : ""}.${
          result.remaining ? ` Sisa antrean ${result.remaining}.` : ""
        }`,
        result.rateLimited
          ? { description: "Batas kirim per jam tercapai; sisa dikirim nanti otomatis." }
          : undefined,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const onResend = async (row: OnboardingCandidateRow) => {
    try {
      await resend.mutateAsync(row.id);
      toast.success(`Undangan untuk ${row.fullName} masuk antrean.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const selectColumn = col({
    id: "select",
    header: () =>
      rows.length === 0 ? null : (
        <SelectCheckbox
          label="Pilih semua di halaman ini"
          checked={allSelected}
          indeterminate={selectedHere > 0 && !allSelected}
          onChange={() => selection.set(rows, !allSelected)}
        />
      ),
    // Header: bungkus `flex` supaya centang sejajar teks header, bukan menggantung di garis dasarnya.
    meta: { className: "w-10 pr-0", headerClassName: "w-10 pr-0 [&>span]:flex" },
    cell: ({ row }) => (
      <SelectCheckbox
        label={`Pilih ${row.original.fullName}`}
        checked={selection.selected.has(row.original.id)}
        onChange={(next) => selection.set([row.original], next)}
      />
    ),
  });
  const columns: DataColumn<OnboardingCandidateRow>[] = [
    col({
      id: "name",
      header: "Nama",
      meta: { className: "max-w-[230px] md:max-w-none md:min-w-[220px]" },
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{row.original.fullName}</p>
          <p className="text-muted-foreground font-mono text-xs">{row.original.employeeNumber}</p>
          {/* HP: kolom email/tanggal/status/undangan disembunyikan → status ringkas di sini. */}
          <p className="text-muted-foreground truncate text-xs md:hidden">
            {[
              ONBOARDING_STATUS_LABELS[row.original.onboardingStatus],
              row.original.identityCheck?.locked ? "Verifikasi terkunci" : null,
              row.original.cancellation
                ? daysLeftLabel(row.original.cancellation.restorableUntil)
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ),
    }),
    col({
      id: "email",
      header: "Email",
      meta: {
        className: "hidden md:table-cell min-w-[200px] text-muted-foreground",
        headerClassName: "hidden md:table-cell",
      },
      cell: ({ row }) => row.original.email ?? "—",
    }),
    col({
      id: "joinDate",
      header: "Tanggal masuk",
      meta: {
        sortKey: "joinDate",
        className: "hidden md:table-cell whitespace-nowrap tabular-nums",
        headerClassName: "hidden md:table-cell",
      },
      cell: ({ row }) => formatDate(row.original.joinDate),
    }),
    col({
      id: "status",
      header: "Status",
      meta: {
        filter: filters.column("status"),
        className: "hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          <Badge variant={STATUS_VARIANT[row.original.onboardingStatus]}>
            {ONBOARDING_STATUS_LABELS[row.original.onboardingStatus]}
          </Badge>
          {row.original.completionRequired ? (
            <Badge variant="secondary">Lengkapi data</Badge>
          ) : null}
          {row.original.identityCheck?.locked ? (
            <Badge variant="destructive">Verifikasi terkunci</Badge>
          ) : null}
          {row.original.cancellation ? (
            <span className="text-muted-foreground w-full text-xs">
              {daysLeftLabel(row.original.cancellation.restorableUntil)}
            </span>
          ) : null}
        </div>
      ),
    }),
    col({
      id: "invitation",
      header: "Undangan",
      meta: {
        sortKey: "invitation",
        className: "hidden md:table-cell whitespace-nowrap text-sm",
        headerClassName: "hidden md:table-cell",
      },
      cell: ({ row }) => {
        const inv = row.original.invitation;
        if (row.original.account?.hasLoggedIn) return <span>Sudah login</span>;
        if (!inv) return <span className="text-muted-foreground">Belum dikirim</span>;
        if (inv.status === "QUEUED") return <span>Dalam antrean</span>;
        if (inv.status === "FAILED")
          return (
            <span className="text-destructive">
              Gagal{inv.errorCode ? ` (${INVITE_ERROR[inv.errorCode] ?? inv.errorCode})` : ""}
            </span>
          );
        return (
          <span className="text-muted-foreground">
            Terkirim {inv.sentAt ? formatDate(inv.sentAt) : ""}
          </span>
        );
      },
    }),
    col({
      id: "actions",
      header: "Aksi",
      meta: { className: "text-right whitespace-nowrap", headerClassName: "text-right" },
      cell: ({ row }) => {
        const r = row.original;
        // UI Admin 2026-12-14 (kutipan pengguna): satu tombol "Kelola" berisi aksi yang berlaku.
        // D-045 c: review — data yang sudah/pernah diisi (Menunggu review, Perlu revisi, lengkapi data).
        const reviewable =
          canReview &&
          (["FILLING", "SUBMITTED", "REVISION_REQUESTED"].includes(r.onboardingStatus) ||
            (r.onboardingStatus === "APPROVED" && r.completionRequired));
        // D-045 d: pulihkan penerimaan yang dibatalkan (≤ 30 hari, SA / HR + grant review).
        const restorable =
          Boolean(r.cancellation) &&
          canReview &&
          daysLeft(r.cancellation?.restorableUntil ?? "") > 0;
        // ONB-D1: undangan yang sudah dikirim/antre dan akunnya belum pernah login.
        const canManage =
          !restorable &&
          !r.account?.hasLoggedIn &&
          (r.onboardingStatus === "INVITED" ||
            (r.onboardingStatus === "APPROVED" && r.completionRequired));
        return (
          <RowActionsMenu
            label={r.fullName}
            actions={[
              {
                label: "Pulihkan",
                icon: RotateCcw,
                visible: restorable,
                onSelect: () => setRestoreTarget(r),
              },
              {
                label: r.onboardingStatus === "SUBMITTED" ? "Periksa data" : "Lihat data",
                icon: ClipboardCheck,
                visible: !restorable && reviewable,
                onSelect: () => navigate(`/penerimaan/${r.id}`),
              },
              {
                // EMP-D11: verifikasi identitas terkunci → HR membuka (setelah memastikan email benar).
                label: "Buka kunci verifikasi",
                icon: LockOpen,
                visible: !restorable && Boolean(r.identityCheck?.locked),
                disabled: resetIdentity.isPending,
                onSelect: () => onResetIdentity(r),
              },
              {
                label: r.onboardingStatus === "NOT_INVITED" ? "Undang" : "Kirim ulang undangan",
                icon: Send,
                disabled: resend.isPending,
                disabledReason: r.resendBlocked?.message,
                onSelect: () => onResend(r),
              },
              {
                label: "Ubah email undangan",
                icon: Pencil,
                visible: canManage,
                onSelect: () => setEmailTarget(r),
              },
              {
                label: "Batalkan undangan",
                icon: Ban,
                destructive: true,
                visible: canManage,
                onSelect: () => setCancelTarget(r),
              },
            ]}
          />
        );
      },
    }),
  ];

  return (
    <div>
      <PageHeader
        title="Penerimaan Karyawan Baru"
        description="Undang calon lewat email atau impor dari portal, lalu kirim undangan aktivasi. Calon tampil di Data Karyawan setelah datanya disetujui."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to="/penerimaan/link">
                <Link2 />
                Link pendaftaran
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setInviteOpen(true)}>
              <UserPlus /> Undang Karyawan Terdaftar
            </Button>
            <Button variant="outline" onClick={() => setEmailInviteOpen(true)}>
              <Mail /> Undang lewat email
            </Button>
            <Button variant="brand" asChild>
              <Link to="/penerimaan/impor">
                <FileUp /> Impor calon
              </Link>
            </Button>
          </div>
        }
      />
      {queuedOnPage ? (
        <div className="bg-muted/60 mb-4 flex flex-col gap-2 rounded-lg border p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span>Ada undangan dalam antrean. Antrean juga dikirim otomatis sekali sehari.</span>
          <Button size="sm" onClick={onProcess} disabled={process.isPending}>
            <MailPlus /> {process.isPending ? "Mengirim…" : "Kirim antrean sekarang"}
          </Button>
        </div>
      ) : null}
      <ListPanel
        stickyFooter={selecting && selection.selected.size > 0}
        toolbar={
          <FilterToolbar
            filters={filters}
            actions={
              selecting ? (
                <Button variant="outline" className="h-9" onClick={leaveSelecting}>
                  <X aria-hidden /> Selesai memilih
                </Button>
              ) : (
                <Button variant="outline" className="h-9" onClick={startSelecting}>
                  <Send aria-hidden /> Kirim ulang undangan
                </Button>
              )
            }
          >
            <SearchField
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Cari nama, NIP, email…"
              aria-label="Cari calon"
            />
          </FilterToolbar>
        }
        footer={
          total > 0 || selection.selected.size > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              actionBar={
                selecting && selection.selected.size > 0 ? (
                  <BulkResendBar
                    count={selection.selected.size}
                    onOpen={() => setBulkOpen(true)}
                    onClear={selection.clear}
                  />
                ) : null
              }
            />
          ) : null
        }
      >
        <ActiveFilters filters={filters} />
        {selecting && !list.isError ? (
          <p
            role="status"
            className="bg-brand-soft text-brand-soft-foreground border-b px-4 py-2.5 text-sm"
          >
            {list.data ? (
              <>
                Menampilkan <span className="font-medium tabular-nums">{total} orang</span> yang
                bisa dikirim ulang.{total > 0 ? " Centang satu atau lebih." : null}
              </>
            ) : (
              "Memuat yang bisa dikirim ulang…"
            )}
          </p>
        ) : null}
        <DataTable
          label="Daftar calon karyawan"
          columns={selecting ? [selectColumn, ...columns] : columns}
          data={rows}
          sort={sort ? parseSort(sort) : undefined}
          onSortChange={({ field, direction }) => {
            setSearchParams(
              (prev) => {
                const next = new URLSearchParams(prev);
                next.set("sort", `${field}:${direction}`);
                return next;
              },
              { replace: true },
            );
            setPage(1);
          }}
          loading={list.isPending}
          fetching={list.isFetching}
          skeletonAvatar={false}
          empty={
            list.isError
              ? { icon: SearchX, title: "Gagal memuat data", description: errorMessage(list.error) }
              : selecting && !q && !status
                ? { icon: MailCheck, title: "Tidak ada yang perlu dikirim ulang" }
                : {
                    icon: UserPlus,
                    title: q || selecting ? "Tidak ada yang cocok" : "Belum ada calon",
                    ...(selecting
                      ? {}
                      : { description: "Mulai dengan Impor calon dari file portal (CSV/Excel)." }),
                  }
          }
        />
      </ListPanel>
      <BulkResendDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        recipients={[...selection.selected.values()]}
        outsideCount={outsideCount}
        onRemove={selection.removeIds}
        onProcess={onProcess}
        processing={process.isPending}
      />
      <InviteExistingDialog open={inviteOpen} onOpenChange={setInviteOpen} />
      <InviteEmailDialog open={emailInviteOpen} onOpenChange={setEmailInviteOpen} />
      <ChangeInvitationEmailDialog target={emailTarget} onClose={() => setEmailTarget(null)} />
      <Dialog open={cancelTarget !== null} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Batalkan undangan</DialogTitle>
            <DialogDescription>
              Tautan undangan yang sudah terkirim ke {cancelTarget?.email ?? "email ini"} tidak
              berlaku lagi dan akun yang belum pernah dipakai dihapus.{" "}
              {cancelTarget?.completionRequired
                ? `${cancelTarget.fullName} tetap tercatat sebagai karyawan dan bisa diundang lagi lewat Undang Karyawan Terdaftar.`
                : `${cancelTarget?.fullName ?? "Calon"} kembali ke status Belum diundang.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCancelTarget(null)}>
              Kembali
            </Button>
            <Button
              variant="destructive"
              disabled={cancelInvite.isPending}
              onClick={onCancelInvite}
            >
              Batalkan undangan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={restoreTarget !== null}
        onOpenChange={(open) => !open && setRestoreTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pulihkan penerimaan</DialogTitle>
            <DialogDescription>
              {restoreTarget?.fullName} kembali ke status sebelum dibatalkan dan akunnya aktif lagi.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRestoreTarget(null)}>
              Batal
            </Button>
            <Button variant="brand" disabled={restore.isPending} onClick={onRestore}>
              Pulihkan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// D-045 d: calon batal dihapus permanen setelah 30 hari kecuali dipulihkan.
function daysLeft(untilIso: string): number {
  return Math.ceil((new Date(untilIso).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}
function daysLeftLabel(untilIso: string): string {
  const days = daysLeft(untilIso);
  return days > 0 ? `Dihapus permanen dalam ${days} hari` : "Menunggu dihapus permanen";
}

// ── Ubah email undangan (ONB-D1) ─────────────────────────────────────────────────────────────────

function ChangeInvitationEmailDialog({
  target,
  onClose,
}: {
  target: OnboardingCandidateRow | null;
  onClose: () => void;
}) {
  const change = useChangeInvitationEmail();
  const [email, setEmail] = useState("");
  const close = () => {
    setEmail("");
    onClose();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const value = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      toast.error("Email tidak valid.");
      return;
    }
    try {
      await change.mutateAsync({ employeeId: target.id, email: value });
      toast.success(`Undangan ${target.fullName} dikirim ulang ke ${value} lewat antrean.`);
      close();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Ubah email undangan</DialogTitle>
            <DialogDescription>
              Tautan lama ke {target?.email ?? "email sebelumnya"} tidak berlaku lagi. Undangan baru
              masuk antrean ke email di bawah; email pribadi ikut diganti bila sama dengan email
              undangan lama.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="invitation-email">Email baru</Label>
            <Input
              id="invitation-email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@contoh.com"
              required
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              Batal
            </Button>
            <Button type="submit" variant="brand" disabled={change.isPending || !email.trim()}>
              Simpan & kirim ulang
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Undang karyawan terdaftar (D-045 poin 9) ──────────────────────────────────────────────────────

function InviteExistingDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const invite = useInviteExisting();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [items, setItems] = useState<{ employeeId: string; name: string; email: string }[]>([]);
  const selected = useEmployee(selectedId, "work", open && Boolean(selectedId));

  // Karyawan yang sudah punya akun login tidak perlu diundang (API juga melewatinya).
  const hasAccount = Boolean(selected.data?.account);
  const add = () => {
    const value = email.trim().toLowerCase();
    if (!selectedId || !selected.data || hasAccount) return;
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      toast.error("Email tidak valid.");
      return;
    }
    if (items.some((i) => i.employeeId === selectedId)) {
      toast.error("Karyawan ini sudah ada di daftar.");
      return;
    }
    setItems((list) => [
      ...list,
      { employeeId: selectedId, name: selected.data.fullName, email: value },
    ]);
    setSelectedId(null);
    setEmail("");
  };

  const submit = async () => {
    try {
      const result = await invite.mutateAsync(
        items.map(({ employeeId, email: e }) => ({ employeeId, email: e })),
      );
      toast.success(`${result.queued} undangan masuk antrean.`, {
        ...(result.skipped.length
          ? { description: result.skipped.map((s) => s.message).join(" ") }
          : {}),
      });
      setItems([]);
      onOpenChange(false);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Footer selalu terlihat: hanya isi dialog yang bergulir. */}
      <DialogContent className="flex max-h-[92dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Undang Karyawan Terdaftar</DialogTitle>
          <DialogDescription>
            Untuk karyawan aktif yang belum punya akun login. Pilih karyawan, isi email pribadinya,
            lalu tambahkan ke daftar. Setelah aktivasi, mereka diminta melengkapi data yang masih
            kosong; data mereka tetap tampil sebagai karyawan aktif.
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6">
          <EmployeePicker
            active
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              setEmail("");
            }}
            title="Pilih karyawan"
            className="max-h-72 min-h-0"
          />
          {selectedId && hasAccount ? (
            <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
              {selected.data?.fullName} sudah punya akun login — tidak perlu diundang. Bila
              undangannya salah alamat dan akun belum pernah login, pakai Ubah email / Batalkan
              undangan di daftar Penerimaan.
            </p>
          ) : null}
          {selectedId && !hasAccount ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-2">
                <Label htmlFor="invite-existing-email">
                  Email pribadi {selected.data ? `— ${selected.data.fullName}` : ""}
                </Label>
                <Input
                  id="invite-existing-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="nama@gmail.com"
                />
              </div>
              <Button type="button" variant="outline" onClick={add} disabled={!selected.data}>
                Tambah ke daftar
              </Button>
            </div>
          ) : null}
          {items.length > 0 ? (
            <ul className="divide-y rounded-lg border text-sm" aria-label="Akan diundang">
              {items.map((item) => (
                <li
                  key={item.employeeId}
                  className="flex items-center justify-between gap-2 px-3 py-2"
                >
                  <span>
                    <span className="font-medium">{item.name}</span>{" "}
                    <span className="text-muted-foreground">{item.email}</span>
                  </span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Hapus ${item.name}`}
                    onClick={() =>
                      setItems((list) => list.filter((i) => i.employeeId !== item.employeeId))
                    }
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            variant="brand"
            onClick={submit}
            disabled={items.length === 0 || invite.isPending}
          >
            Undang {items.length > 0 ? `${items.length} karyawan` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
