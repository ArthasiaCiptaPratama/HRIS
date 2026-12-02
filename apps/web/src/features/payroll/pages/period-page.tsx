import type { PayslipImportInput } from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import {
  ArrowLeft,
  Download,
  FileSpreadsheet,
  MoreHorizontal,
  Pencil,
  SearchX,
  Send,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import {
  type DataColumn,
  DataTable,
  type SortState,
  type tableFeaturesNone,
} from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ListPanel } from "@/components/list-panel";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCompanyScope } from "@/features/employee/api";
import { ImportFileError, parseImportFile } from "@/features/employee/import/parse-file";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  downloadPayrollFile,
  usePayrollMutations,
  usePayslipPeriod,
  usePayslips,
  usePayslipVersions,
} from "../api";
import { PeriodStatusBadge, versionLabel } from "../components";
import { EditSlipDialog } from "../edit-slip-dialog";
import { formatDate, formatMoney, formatMonth, isZeroMoney, sumMoney } from "../format";
import { mapPayslipWorkbook } from "../import";
import { ImportPreview } from "../import-preview";
import type { AdminPayslip, ImportResult, PayslipPeriod } from "../schemas";
import { SlipDetails } from "../slip-details";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function PayslipPeriodPage() {
  const { id = "" } = useParams();
  // Perpindahan periode membuang pilihan slip dan hasil pembacaan file sebelumnya.
  return <PeriodContent key={id} id={id} />;
}

function BackLink() {
  return (
    <Link
      to="/payroll/slip"
      className="text-muted-foreground hover:text-foreground mb-3 inline-flex items-center gap-1 text-xs"
    >
      <ArrowLeft className="size-3" /> Kembali ke Periode Slip Gaji
    </Link>
  );
}

function PeriodContent({ id }: { id: string }) {
  const navigate = useNavigate();
  const period = usePayslipPeriod(id);
  const slips = usePayslips(id);
  const { companies } = useCompanyScope();
  const { preview, commit, publish, remove } = usePayrollMutations();
  const input = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [upload, setUpload] = useState<{ input: PayslipImportInput; result: ImportResult } | null>(
    null,
  );
  const [reason, setReason] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<{ slip: AdminPayslip; tab: "detail" | "history" } | null>(
    null,
  );
  const [editing, setEditing] = useState<AdminPayslip | null>(null);
  const [confirm, setConfirm] = useState<"publish" | "remove" | null>(null);
  const p = period.data;
  const busy =
    parsing || preview.isPending || commit.isPending || publish.isPending || remove.isPending;
  const company = companies.find((c) => c.id === p?.companyId);
  const month = p?.periodStart.slice(0, 7) ?? "";

  const readFile = async (file: File) => {
    setUpload(null);
    setReason("");
    setParsing(true);
    try {
      const mapped = mapPayslipWorkbook(await parseImportFile(file));
      const result = mapped.issues.length
        ? {
            issues: mapped.issues,
            warnings: [],
            revisionReasonRequired: false,
            summary: { new: 0, changed: 0, unchanged: 0, skipped: 0 },
            changes: [],
          }
        : await preview.mutateAsync({ id, body: mapped.input });
      setUpload({ input: mapped.input, result });
    } catch (error) {
      toast.error(error instanceof ImportFileError ? error.message : errorMessage(error));
    } finally {
      setParsing(false);
    }
  };
  const save = async () => {
    const published = p?.status === "PUBLISHED";
    if (!upload || upload.result.issues.length) return;
    const reasonRequired = published && upload.result.revisionReasonRequired;
    const trimmedReason = reason.trim();
    if (reasonRequired && (trimmedReason.length < 5 || trimmedReason.length > 300)) return;
    try {
      const result = await commit.mutateAsync({
        id,
        body: { ...upload.input, ...(trimmedReason ? { revisionReason: trimmedReason } : {}) },
      });
      if (result.issues.length) {
        setUpload({ ...upload, result });
        return;
      }
      const n = result.changes.length;
      // M4: toast menyebut hasil + langkah berikutnya.
      if (!n) toast.success("Tidak ada perubahan untuk disimpan.");
      else if (published)
        toast.success(`${n} slip direvisi. Karyawan terkait menerima notifikasi.`);
      else toast.success(`${n} slip disimpan sebagai draf. Periksa, lalu Terbitkan.`);
      setUpload(null);
      setReason("");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const download = async (path: string, name: string, mime: string) => {
    setDownloading(true);
    try {
      await downloadPayrollFile(path, name, mime);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDownloading(false);
    }
  };
  // S1: nama berkas jelas (PT-bulan / NIP-bulan, + revisi bila ada).
  const downloadTemplate = () =>
    void download(
      `/payslip-periods/${id}/template`,
      `Slip-Gaji_${company?.code ?? "PT"}_${month}.xlsx`,
      XLSX,
    );
  const downloadPdf = (s: AdminPayslip) =>
    void download(
      `/payslips/${s.id}/pdf`,
      `Slip-Gaji_${s.header.employeeNumber ?? s.employeeId}_${month}${s.version > 1 ? `_revisi-${s.version - 1}` : ""}.pdf`,
      "application/pdf",
    );
  const confirmed = async () => {
    try {
      if (confirm === "publish") {
        const n = slips.data?.length ?? 0;
        await publish.mutateAsync(id);
        toast.success(`${n} slip terbit. Karyawan menerima notifikasi.`);
        setUpload(null);
      } else if (confirm === "remove") {
        await remove.mutateAsync(id);
        toast.success("Draf periode dihapus.");
        void navigate("/payroll/slip");
      }
      setConfirm(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  if (period.isError)
    return (
      <div>
        <BackLink />
        <EmptyState
          icon={FileSpreadsheet}
          title="Periode tidak dapat dibuka"
          description={errorMessage(period.error)}
        />
      </div>
    );
  if (!p)
    return (
      <div className="space-y-4">
        <BackLink />
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-5 w-96" />
        <Skeleton className="h-64" />
      </div>
    );

  const draft = p.status === "DRAFT";
  const published = p.status === "PUBLISHED";
  const importable = p.source === "IMPORT" && (draft || published);
  const all = slips.data ?? [];
  const q = query.trim().toLowerCase();
  const rows = q
    ? all.filter(
        (s) =>
          s.header.fullName.toLowerCase().includes(q) ||
          (s.header.employeeNumber ?? "").toLowerCase().includes(q),
      )
    : all;
  const missing = all.filter((s) => s.missingBirthDate).length;
  const totalThp = sumMoney(all.map((s) => s.takeHomePay));
  const empty = slips.data !== undefined && all.length === 0;
  const withoutSlip = p.employeeCount === null ? 0 : Math.max(0, p.employeeCount - all.length);
  const uploadLabel = parsing || preview.isPending ? "Memeriksa…" : null;

  const facts = slips.data ? (
    <p className="text-muted-foreground mb-4 flex flex-wrap gap-x-2 text-sm">
      {published && p.publishedAt ? (
        <span>
          Terbit {formatDateTime(p.publishedAt)}
          {p.publishedByName ? ` oleh ${p.publishedByName}` : ""} ·
        </span>
      ) : null}
      <span>
        <span className="text-foreground font-medium tabular-nums">{all.length}</span>
        {p.employeeCount !== null ? ` dari ${p.employeeCount} karyawan aktif` : " slip"} ·
      </span>
      <span>
        Total THP{" "}
        <span className="text-foreground font-medium tabular-nums">{formatMoney(totalThp)}</span>
      </span>
      {missing ? (
        <span className="text-warning-soft-foreground inline-flex items-center gap-1">
          · <TriangleAlert className="size-3.5" aria-hidden /> {missing} tanpa tanggal lahir (PDF
          ditahan)
        </span>
      ) : null}
    </p>
  ) : (
    <Skeleton className="mb-4 h-5 w-96" />
  );

  return (
    <div>
      <BackLink />
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            Slip Gaji {formatMonth(p.periodStart)}
            <PeriodStatusBadge status={p.status} />
          </span>
        }
        description={`${company?.name ?? "—"} · Periode ${formatMonth(p.periodStart)} · Cut-off ${formatDate(p.cutoffDate)}`}
        actions={
          draft ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Aksi lain periode">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  disabled={busy}
                  onSelect={() => setConfirm("remove")}
                >
                  <Trash2 /> Hapus draf
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null
        }
      />
      <input
        ref={input}
        aria-label="File tabel massal"
        type="file"
        accept=".xlsx"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void readFile(file);
        }}
      />
      {empty ? null : facts}
      {/* H2: satu aksi utama per status — Draf berisi = Terbitkan; Terbit = tanpa tombol utama. */}
      {!empty && importable ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {draft ? (
            <Button disabled={busy || !all.length} onClick={() => setConfirm("publish")}>
              <Send /> Terbitkan
            </Button>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            <Upload /> {uploadLabel ?? (published ? "Unggah revisi" : "Unggah ulang")}
          </Button>
          <Button variant="outline" disabled={downloading || busy} onClick={downloadTemplate}>
            <Download /> Tabel massal
          </Button>
          <p className="text-muted-foreground text-xs">
            Tabel massal atau laporan payroll finance (.xlsx)
          </p>
        </div>
      ) : null}
      <div className="space-y-4">
        {upload ? (
          <ImportPreview
            result={upload.result}
            published={published}
            reason={reason}
            onReasonChange={setReason}
            pending={busy}
            onSave={() => void save()}
            onCancel={() => setUpload(null)}
          />
        ) : null}
        {empty && !upload ? (
          <div className="bg-card rounded-xl border">
            <EmptyState
              icon={FileSpreadsheet}
              title="Belum ada slip"
              description="Tabel massal atau laporan payroll finance (.xlsx)"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button disabled={downloading || busy} onClick={downloadTemplate}>
                    <Download /> Unduh tabel massal
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || !importable}
                    onClick={() => input.current?.click()}
                  >
                    <Upload /> {uploadLabel ?? "Unggah tabel"}
                  </Button>
                </div>
              }
            />
          </div>
        ) : null}
        {empty ? null : (
          <SlipTable
            rows={rows}
            loading={!slips.data && !slips.isError}
            {...(slips.isError ? { error: errorMessage(slips.error) } : {})}
            filtered={!!q}
            canEdit={importable && !busy}
            downloading={downloading}
            query={query}
            onQuery={setQuery}
            showSearch={all.length > 10}
            onOpen={(slip, tab) => setDetail({ slip, tab })}
            onEdit={setEditing}
            onPdf={downloadPdf}
          />
        )}
      </div>
      <SlipDialog
        period={p}
        state={detail}
        onTab={(tab) => setDetail((s) => (s ? { ...s, tab } : s))}
        onClose={() => setDetail(null)}
        footer={
          detail ? (
            <>
              <Button
                variant="outline"
                disabled={downloading || detail.slip.missingBirthDate}
                onClick={() => downloadPdf(detail.slip)}
              >
                <Download />
                {detail.slip.missingBirthDate ? "PDF — tanggal lahir kosong" : "Unduh PDF"}
              </Button>
              {importable ? (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setEditing(detail.slip);
                    setDetail(null);
                  }}
                >
                  <Pencil /> Ubah
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      {editing ? (
        <EditSlipDialog
          key={editing.id}
          slip={editing}
          published={published}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {confirm === "publish"
                ? `Terbitkan slip ${formatMonth(p.periodStart)}?`
                : "Hapus draf periode?"}
            </DialogTitle>
            <DialogDescription>
              {confirm === "publish"
                ? `${all.length} karyawan langsung bisa melihat slipnya dan menerima notifikasi. Perubahan setelah ini tercatat sebagai revisi.`
                : `Periode ${formatMonth(p.periodStart)} beserta ${all.length} slip draf di dalamnya dihapus permanen.`}
            </DialogDescription>
          </DialogHeader>
          {confirm === "publish" ? (
            <dl className="divide-y rounded-lg border text-sm">
              <ConfirmRow label="Slip" value={String(all.length)} />
              <ConfirmRow label="Total Take Home Pay" value={formatMoney(totalThp)} />
              {missing ? (
                <ConfirmRow label="Tanpa tanggal lahir (PDF ditahan)" value={String(missing)} />
              ) : null}
              {withoutSlip ? (
                <ConfirmRow label="Karyawan aktif tanpa slip" value={String(withoutSlip)} />
              ) : null}
            </dl>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>
              Batal
            </Button>
            <Button
              variant={confirm === "remove" ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void confirmed()}
            >
              {confirm === "publish" ? "Terbitkan" : "Hapus draf"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ConfirmRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 px-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

const slipCol = createColumnHelper<typeof tableFeaturesNone, AdminPayslip>();
const cents = (v: string) => BigInt(v.replace(".", ""));
const compareBy: Record<string, (a: AdminPayslip, b: AdminPayslip) => number> = {
  employeeNumber: (a, b) =>
    (a.header.employeeNumber ?? "").localeCompare(b.header.employeeNumber ?? ""),
  fullName: (a, b) => a.header.fullName.localeCompare(b.header.fullName, "id"),
  takeHomePay: (a, b) => Number(cents(a.takeHomePay) - cents(b.takeHomePay)),
  compensationNet: (a, b) => Number(cents(a.compensationNet) - cents(b.compensationNet)),
  version: (a, b) => a.version - b.version,
};
/** Urut klien (seluruh slip satu periode sudah dimuat); seri → NIP. */
export function sortSlips(rows: AdminPayslip[], sort: SortState): AdminPayslip[] {
  const primary = compareBy[sort.field] ?? compareBy.employeeNumber;
  const tie = compareBy.employeeNumber as (a: AdminPayslip, b: AdminPayslip) => number;
  const dir = sort.direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => dir * ((primary as typeof tie)(a, b) || tie(a, b)));
}

function SlipTable({
  rows,
  loading,
  error,
  filtered,
  canEdit,
  downloading,
  query,
  onQuery,
  showSearch,
  onOpen,
  onEdit,
  onPdf,
}: {
  rows: AdminPayslip[];
  loading: boolean;
  error?: string;
  filtered: boolean;
  canEdit: boolean;
  downloading: boolean;
  query: string;
  onQuery: (value: string) => void;
  showSearch: boolean;
  onOpen: (slip: AdminPayslip, tab: "detail" | "history") => void;
  onEdit: (slip: AdminPayslip) => void;
  onPdf: (slip: AdminPayslip) => void;
}) {
  const [sort, setSort] = useState<SortState>({ field: "employeeNumber", direction: "asc" });
  const sorted = useMemo(() => sortSlips(rows, sort), [rows, sort]);
  const money = (v: string) => (
    <span className={cn("tabular-nums", isZeroMoney(v) && "text-muted-foreground")}>
      {formatMoney(v)}
    </span>
  );
  const columns: DataColumn<AdminPayslip>[] = [
    slipCol.display({
      id: "employeeNumber",
      header: "NIP",
      meta: { sortKey: "employeeNumber", className: "font-mono text-xs whitespace-nowrap" },
      cell: ({ row }) => row.original.header.employeeNumber ?? "—",
    }),
    slipCol.display({
      id: "fullName",
      header: "Karyawan",
      meta: { sortKey: "fullName", className: "min-w-32" },
      cell: ({ row }) => (
        <span className="group-hover:text-brand inline-flex items-center gap-1.5 font-medium transition-colors">
          {row.original.header.fullName}
          {row.original.missingBirthDate ? (
            <TriangleAlert
              className="text-warning-soft-foreground size-3.5"
              aria-label="Tanggal lahir kosong"
            />
          ) : null}
        </span>
      ),
    }),
    slipCol.display({
      id: "takeHomePay",
      header: "Take Home Pay",
      meta: {
        sortKey: "takeHomePay",
        className: "text-right whitespace-nowrap",
        headerClassName: "text-right",
      },
      cell: ({ row }) => money(row.original.takeHomePay),
    }),
    slipCol.display({
      id: "compensationNet",
      header: "Kompensasi",
      meta: {
        sortKey: "compensationNet",
        className: "text-right whitespace-nowrap",
        headerClassName: "text-right",
      },
      cell: ({ row }) => money(row.original.compensationNet),
    }),
    slipCol.display({
      id: "version",
      header: "Versi",
      meta: { sortKey: "version", className: "whitespace-nowrap" },
      cell: ({ row }) =>
        row.original.version === 1 ? (
          <span className="text-muted-foreground">1</span>
        ) : (
          <Badge variant="warning">{versionLabel(row.original.version)}</Badge>
        ),
    }),
    slipCol.display({
      id: "actions",
      header: () => <span className="sr-only">Aksi</span>,
      meta: { className: "w-12 text-right", headerClassName: "w-12" },
      cell: ({ row }) => {
        const s = row.original;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: hanya menahan klik/tombol agar baris tidak ikut terbuka
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={`Aksi slip ${s.header.fullName}`}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onOpen(s, "detail")}>Rincian</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onOpen(s, "history")}>
                  Riwayat versi
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={downloading || s.missingBirthDate}
                  onSelect={() => onPdf(s)}
                >
                  {s.missingBirthDate ? "Unduh PDF — tanggal lahir kosong" : "Unduh PDF"}
                </DropdownMenuItem>
                {canEdit ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => onEdit(s)}>Ubah</DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    }),
  ];
  return (
    <ListPanel
      toolbar={
        showSearch ? (
          <div className="w-full sm:max-w-xs">
            <SearchField
              value={query}
              onChange={onQuery}
              placeholder="Cari nama atau NIP…"
              aria-label="Cari slip"
            />
          </div>
        ) : undefined
      }
    >
      <DataTable
        label="Slip gaji periode"
        columns={columns}
        data={sorted}
        loading={loading}
        sort={sort}
        onSortChange={setSort}
        onRowClick={(row) => onOpen(row, "detail")}
        skeletonRows={6}
        skeletonAvatar={false}
        empty={
          error
            ? { icon: FileSpreadsheet, title: "Gagal memuat slip", description: error }
            : {
                icon: filtered ? SearchX : FileSpreadsheet,
                title: filtered ? "Tidak ada slip yang cocok" : "Belum ada slip",
              }
        }
      />
    </ListPanel>
  );
}

/** Rincian + riwayat versi di dialog tengah (kutipan pengguna 10:3x: bukan panel samping); kepala & kaki tetap. */
function SlipDialog({
  period,
  state,
  onTab,
  onClose,
  footer,
}: {
  period: PayslipPeriod;
  state: { slip: AdminPayslip; tab: "detail" | "history" } | null;
  onTab: (tab: "detail" | "history") => void;
  onClose: () => void;
  footer: ReactNode;
}) {
  const slip = state?.slip;
  return (
    <Dialog
      open={!!state}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex h-[min(90dvh,760px)] flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b p-6 pb-4">
          <DialogTitle>{slip ? slip.header.fullName : "Rincian slip"}</DialogTitle>
          <DialogDescription>
            {slip
              ? `${slip.header.employeeNumber ?? "—"} · Slip ${formatMonth(period.periodStart)} · ${versionLabel(slip.version)}`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {slip && state ? (
          <Tabs
            value={state.tab}
            onValueChange={(v) => onTab(v as "detail" | "history")}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <TabsList className="mx-6 mt-4 w-fit">
              <TabsTrigger value="detail">Rincian</TabsTrigger>
              <TabsTrigger value="history">Riwayat versi</TabsTrigger>
            </TabsList>
            <TabsContent value="detail" className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              {/* S-6: layar admin tersamar tanpa izin baca; PDF serah tetap utuh (PAY-D25) — katakan terang. */}
              {`${slip.header.npwp ?? ""}${slip.header.accountNumber ?? ""}`.includes("•") ? (
                <p className="text-muted-foreground mb-3 text-xs">
                  NPWP & rekening disamarkan di layar ini. PDF untuk karyawan memuat data lengkap.
                </p>
              ) : null}
              <SlipDetails slip={slip} periodStart={period.periodStart} />
            </TabsContent>
            <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <VersionHistory id={slip.id} />
            </TabsContent>
          </Tabs>
        ) : null}
        <DialogFooter className="items-center border-t px-6 py-4 sm:justify-between">
          {/* Nama bisa kembar (mis. dua "Hendra Gunawan"): sebut NIP pemilik; tanggal lahirnya tidak ditampilkan. */}
          {slip ? (
            <p className="text-muted-foreground text-xs">
              Sandi PDF: tanggal lahir {slip.header.employeeNumber ?? "—"} · {slip.header.fullName}{" "}
              (DDMMYYYY)
            </p>
          ) : null}
          <div className="flex gap-2">{footer}</div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VersionHistory({ id }: { id: string }) {
  const versions = usePayslipVersions(id);
  if (versions.isError)
    return (
      <p role="alert" className="text-destructive text-sm">
        {errorMessage(versions.error)}
      </p>
    );
  if (versions.isPending)
    return (
      <div className="space-y-2" role="status" aria-label="Memuat riwayat">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    );
  return (
    <ol className="divide-y rounded-lg border">
      {versions.data.map((v) => (
        <li key={v.id} className="p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">
              {v.version === 1 ? "Versi 1" : `Revisi ${v.version - 1} (versi ${v.version})`}
              {v.supersededAt ? null : (
                <Badge variant="success" className="ml-2">
                  Berlaku
                </Badge>
              )}
            </p>
            <p className="text-muted-foreground text-xs">
              {v.publishedAt ? `Terbit ${formatDateTime(v.publishedAt)}` : "Draf"}
            </p>
          </div>
          <p className="text-muted-foreground mt-1">{v.revisionReason ?? "Versi awal"}</p>
          <p className="mt-1 text-xs tabular-nums">Take Home Pay {formatMoney(v.takeHomePay)}</p>
        </li>
      ))}
    </ol>
  );
}
