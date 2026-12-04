import { type PayslipImportInput, ROLE_LABELS } from "@hris/shared";
import { createColumnHelper } from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Building2,
  CalendarDays,
  CircleCheck,
  Clock,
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
import { Fragment, type ReactNode, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import {
  type DataColumn,
  DataTable,
  type SortState,
  type tableFeaturesNone,
} from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCompanyScope } from "@/features/employee/api";
import {
  EmployeeDetailSheet,
  useEmployeeSheet,
} from "@/features/employee/components/employee-detail-sheet";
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
import {
  divideMoney,
  formatDate,
  formatDateTimeWib,
  formatMoney,
  formatMonth,
  isZeroMoney,
  sumMoney,
} from "../format";
import { type FileRowPerson, mapPayslipWorkbook } from "../import";
import { ImportPreview } from "../import-preview";
import { PAYROLL_PAGE_SIZES, usePageSize } from "../page-size";
import type { AdminPayslip, ImportResult, PayslipPeriod } from "../schemas";
import { SlipDetails } from "../slip-details";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function PayslipPeriodPage() {
  const { id = "" } = useParams();
  // Perpindahan periode membuang pilihan slip dan hasil pembacaan file sebelumnya.
  return <PeriodContent key={id} id={id} />;
}

/** Satu-satunya jalan kembali di halaman ini (breadcrumb dimatikan): tombol seukuran tombol lain, kiri judul. */
function BackButton() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="icon" asChild>
          <Link to="/payroll/slip" aria-label="Kembali ke Periode Slip Gaji">
            <ArrowLeft />
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>Kembali ke Periode Slip Gaji</TooltipContent>
    </Tooltip>
  );
}

const PANEL =
  "bg-card overflow-hidden rounded-2xl border shadow-[0_1px_2px_rgb(24_24_27/0.04),0_12px_32px_-16px_rgb(24_24_27/0.08)]";

/** Siapa yang menerbitkan: nama karyawan (bertaut) atau peran akun; email hanya di tooltip (PAY-D37). */
function Publisher({ publisher }: { publisher: NonNullable<PayslipPeriod["publisher"]> }) {
  const name = publisher.employeeName ?? ROLE_LABELS[publisher.role];
  const label = publisher.employeeName ? (
    <Link
      to={`/personal/pegawai-aktif/semua?pegawai=${publisher.employeeId}`}
      className="text-foreground font-medium underline-offset-4 hover:underline"
    >
      {name}
    </Link>
  ) : (
    <span className="text-foreground font-medium">{name}</span>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{label}</TooltipTrigger>
      <TooltipContent>{publisher.email}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Fakta periode sebagai pasangan label–nilai (PAY-D37, menggantikan satu kalimat abu): PT, Cut-off, Diterbitkan.
 * HP: PT selebar kartu, Cut-off & Diterbitkan berdampingan.
 */
function PeriodFacts({ period, companyName }: { period: PayslipPeriod; companyName: string }) {
  const published = period.status === "PUBLISHED" && period.publishedAt;
  const facts = [
    { key: "pt", icon: Building2, label: "Perusahaan", value: companyName, wide: true },
    { key: "cutoff", icon: CalendarDays, label: "Cut-off", value: formatDate(period.cutoffDate) },
    {
      key: "published",
      icon: published ? CircleCheck : Clock,
      label: "Diterbitkan",
      value: published ? (
        // Tanggal & jam masing-masing tidak dipotong; di HP jam turun utuh ke baris kedua.
        formatDateTimeWib(period.publishedAt as string)
          .split(" · ")
          .map((part, i) => (
            <Fragment key={part}>
              {i ? " · " : null}
              <span className="whitespace-nowrap">{part}</span>
            </Fragment>
          ))
      ) : (
        <span className="text-muted-foreground">Belum diterbitkan</span>
      ),
      sub: published ? (
        period.publisher ? (
          <>
            oleh <Publisher publisher={period.publisher} />
          </>
        ) : period.publishedByName ? (
          `oleh ${period.publishedByName}`
        ) : null
      ) : (
        "Karyawan belum melihat slip"
      ),
    },
  ];
  return (
    // 4 kolom seperti StatGrid (Perusahaan selebar 2) supaya garis pembatas segaris.
    <dl className="grid grid-cols-2 md:grid-cols-4">
      {facts.map((f, i) => (
        <div
          key={f.key}
          className={cn(
            "min-w-0 px-5 py-4",
            f.wide && "col-span-2",
            i === 1 && "max-md:border-t md:border-l",
            i === 2 && "border-l max-md:border-t",
          )}
        >
          <dt className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
            <f.icon className="size-3.5" aria-hidden />
            {f.label}
          </dt>
          <dd className="text-foreground mt-1.5 text-sm font-medium tabular-nums">{f.value}</dd>
          {"sub" in f && f.sub ? (
            <dd className="text-muted-foreground mt-0.5 text-xs">{f.sub}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

interface Stat {
  label: string;
  value: string;
  suffix?: string | undefined;
  tone?: "warning" | "muted";
}

/** Angka kunci di dalam kartu: label kecil di atas, nilai besar; pemisah vertikal antar-kolom (2×2 di HP). */
function StatGrid({ items, loading }: { items: Stat[]; loading: boolean }) {
  return (
    <dl className="grid grid-cols-2 border-t md:grid-cols-4">
      {items.map((item, i) => (
        <div
          key={item.label}
          className={cn(
            "min-w-0 px-5 py-4",
            i % 2 === 1 && "border-l",
            i >= 2 && "border-t md:border-t-0",
            i === 2 && "md:border-l",
          )}
        >
          <dt className="text-muted-foreground text-xs font-medium">{item.label}</dt>
          <dd className="mt-1.5">
            {loading ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              <span className="flex flex-wrap items-baseline gap-x-1.5">
                <span
                  className={cn(
                    "text-lg font-semibold tracking-tight whitespace-nowrap tabular-nums md:text-2xl",
                    item.tone === "warning" && "text-warning-soft-foreground",
                    item.tone === "muted" && "text-muted-foreground",
                  )}
                >
                  {item.value}
                </span>
                {item.suffix ? (
                  <span className="text-muted-foreground text-sm">{item.suffix}</span>
                ) : null}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SlipCardTitle({ total, children }: { total: number; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
      <h2 className="text-sm font-semibold">
        Slip karyawan{" "}
        <span className="text-muted-foreground font-normal tabular-nums">({total})</span>
      </h2>
      {children}
    </div>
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
  const [upload, setUpload] = useState<{
    input: PayslipImportInput;
    result: ImportResult;
    /** PAY-D38: siapa di tiap baris file + bulan file (hanya di peramban). */
    people: Map<string, FileRowPerson>;
    fileMonth: string | null;
  } | null>(null);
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
  // PAY-D38: "Buka profil" di peringatan rekening memakai panel profil bersama (?pegawai=).
  const employeeSheet = useEmployeeSheet();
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
      setUpload({
        input: mapped.input,
        result,
        people: mapped.people,
        fileMonth: mapped.fileMonth,
      });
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
        <PageHeader breadcrumb={false} leading={<BackButton />} title="Slip Gaji" />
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
        <div className="flex items-center gap-3">
          <BackButton />
          <Skeleton className="h-9 w-72" />
        </div>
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

  const average = all.length ? divideMoney(totalThp, all.length) : null;

  const statItems: Stat[] = [
    {
      label: "Slip terisi",
      value: String(all.length),
      suffix: p.employeeCount !== null ? `/ ${p.employeeCount} karyawan aktif` : undefined,
    },
    { label: "Total THP", value: all.length ? formatMoney(totalThp) : "—" },
    { label: "Rata-rata THP", value: average ? formatMoney(average) : "—" },
    {
      label: "Tanpa tanggal lahir",
      value: String(missing),
      tone: missing ? "warning" : "muted",
    },
  ];
  const warning = missing ? (
    <p className="text-warning-soft-foreground bg-warning-soft/60 flex items-start gap-2 px-5 py-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {missing} karyawan belum punya tanggal lahir, jadi PDF slipnya ditahan sampai data dilengkapi.
    </p>
  ) : null;
  const loadingSummary = !slips.data && !slips.isError;

  const uploadButton = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <Upload /> {uploadLabel ?? (published ? "Unggah revisi" : "Unggah ulang")}
        </Button>
      </TooltipTrigger>
      <TooltipContent>Tabel massal atau laporan payroll finance (.xlsx)</TooltipContent>
    </Tooltip>
  );
  const publishButton = draft ? (
    <Button disabled={busy || !all.length} onClick={() => setConfirm("publish")}>
      <Send /> Terbitkan
    </Button>
  ) : null;
  // H2: satu aksi utama per status (Draf berisi = Terbitkan), paling kanan. Draf kosong: aksi ada di kartu slip.
  const actions =
    !empty && importable ? (
      <>
        <Button variant="outline" disabled={downloading || busy} onClick={downloadTemplate}>
          <Download /> Unduh template
        </Button>
        {uploadButton}
        {publishButton}
      </>
    ) : null;

  const emptySlips = (
    <EmptyState
      icon={FileSpreadsheet}
      title="Belum ada slip"
      description="Unduh template, isi, lalu unggah. Laporan payroll finance (.xlsx) juga bisa langsung diunggah."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button disabled={downloading || busy} onClick={downloadTemplate}>
            <Download /> Unduh template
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
  );
  const slipTable = (
    <SlipTable
      total={all.length}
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
  );
  const preview_ = upload ? (
    <ImportPreview
      result={upload.result}
      people={upload.people}
      fileMonth={upload.fileMonth}
      periodMonth={month}
      onOpenEmployee={employeeSheet.open}
      published={published}
      reason={reason}
      onReasonChange={setReason}
      pending={busy}
      onSave={() => void save()}
      onCancel={() => setUpload(null)}
    />
  ) : null;

  return (
    <div>
      <PageHeader
        breadcrumb={false}
        leading={<BackButton />}
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            Slip Gaji {formatMonth(p.periodStart)}
            <PeriodStatusBadge status={p.status} size="lg" />
          </span>
        }
        actions={actions}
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
      <div className="space-y-6">
        <section aria-label="Ringkasan periode" className={PANEL}>
          <PeriodFacts period={p} companyName={company?.name ?? "—"} />
          <StatGrid items={statItems} loading={loadingSummary} />
          {warning ? <div className="border-t">{warning}</div> : null}
        </section>
        {preview_}
        {empty && !upload ? (
          <section aria-label="Slip karyawan" className={PANEL}>
            <SlipCardTitle total={0} />
            <div className="border-t">{emptySlips}</div>
          </section>
        ) : empty ? null : (
          slipTable
        )}
        {draft ? (
          <section
            aria-label="Zona berbahaya"
            className="border-destructive/25 flex flex-col gap-3 rounded-2xl border px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-medium">Hapus draf periode</p>
              <p className="text-muted-foreground text-sm">
                Periode dan semua slip drafnya dihapus. Karyawan tidak melihat apa pun karena belum
                terbit.
              </p>
            </div>
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive border-destructive/40 hover:bg-destructive/5 shrink-0"
              disabled={busy}
              onClick={() => setConfirm("remove")}
            >
              <Trash2 /> Hapus draf
            </Button>
          </section>
        ) : null}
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
      <EmployeeDetailSheet />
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
  total,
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
  total: number;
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
  const [page, setPage] = useState(1);
  const sorted = useMemo(() => sortSlips(rows, sort), [rows, sort]);
  const [pageSize, setPageSize] = usePageSize("payslips");
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages);
  const visible = sorted.slice((current - 1) * pageSize, current * pageSize);
  const changeSort = (next: SortState) => {
    setSort(next);
    setPage(1);
  };
  const sortButton = (field: string, label: string) => {
    const active = sort.field === field ? sort.direction : null;
    const Icon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : null;
    return (
      <button
        type="button"
        aria-label={`Urutkan menurut ${label}`}
        className={cn(
          "hover:text-foreground -mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors",
          active && "text-foreground",
        )}
        onClick={() => changeSort({ field, direction: active === "asc" ? "desc" : "asc" })}
      >
        {label}
        {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
      </button>
    );
  };
  const money = (v: string, zeroDash = false) =>
    zeroDash && isZeroMoney(v) ? (
      <span className="text-muted-foreground/60">
        —<span className="sr-only">Rp 0</span>
      </span>
    ) : (
      <span className={cn("tabular-nums", isZeroMoney(v) && "text-muted-foreground")}>
        {formatMoney(v)}
      </span>
    );
  const columns: DataColumn<AdminPayslip>[] = [
    slipCol.display({
      id: "employee",
      // Satu kolom orang: nama + NIP; urut menurut nama atau NIP dari kepala kolom.
      header: () => (
        <span className="inline-flex items-center gap-2">
          {sortButton("fullName", "Karyawan")}
          <span aria-hidden className="text-border">
            /
          </span>
          {sortButton("employeeNumber", "NIP")}
        </span>
      ),
      meta: { className: "min-w-48 py-2" },
      cell: ({ row }) => {
        const s = row.original;
        return (
          <div className="min-w-0">
            <p className="group-hover:text-brand flex items-center gap-1.5 truncate text-sm font-medium transition-colors">
              {s.header.fullName}
              {s.missingBirthDate ? (
                <TriangleAlert
                  className="text-warning-soft-foreground size-3.5 shrink-0"
                  aria-label="Tanggal lahir kosong"
                />
              ) : null}
              {s.version > 1 ? (
                <Badge variant="warning" className="ml-1">
                  {versionLabel(s.version)}
                </Badge>
              ) : null}
            </p>
            <p className="text-muted-foreground font-mono text-xs">
              {s.header.employeeNumber ?? "—"}
            </p>
          </div>
        );
      },
    }),
    slipCol.display({
      id: "takeHomePay",
      header: "Take Home Pay",
      meta: {
        sortKey: "takeHomePay",
        className: "w-44 py-2 text-right whitespace-nowrap",
        headerClassName: "w-44 text-right",
      },
      cell: ({ row }) => money(row.original.takeHomePay),
    }),
    slipCol.display({
      id: "compensationNet",
      header: "Kompensasi",
      meta: {
        sortKey: "compensationNet",
        className: "w-40 py-2 text-right whitespace-nowrap max-sm:hidden",
        headerClassName: "w-40 text-right max-sm:hidden",
      },
      cell: ({ row }) => money(row.original.compensationNet, true),
    }),
    slipCol.display({
      id: "actions",
      header: () => <span className="sr-only">Aksi</span>,
      // HP: kolom aksi disembunyikan; baris membuka rincian yang memuat Riwayat, PDF, dan Ubah.
      meta: {
        className: "w-16 py-2 pr-4 text-right max-sm:hidden",
        headerClassName: "w-16 max-sm:hidden",
      },
      cell: ({ row }) => {
        const s = row.original;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: hanya menahan klik/tombol agar baris tidak ikut terbuka
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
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
                </TooltipTrigger>
                <TooltipContent>
                  Aksi slip: rincian, riwayat, PDF{canEdit ? ", ubah" : ""}
                </TooltipContent>
              </Tooltip>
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
  const head = (
    <SlipCardTitle total={total}>
      {showSearch ? (
        <div className="w-full sm:max-w-xs">
          <SearchField
            value={query}
            onChange={(value) => {
              onQuery(value);
              setPage(1);
            }}
            placeholder="Cari nama atau NIP…"
            aria-label="Cari slip"
          />
        </div>
      ) : null}
    </SlipCardTitle>
  );
  const table = (
    <DataTable
      label="Slip gaji periode"
      columns={columns}
      data={visible}
      loading={loading}
      sort={sort}
      onSortChange={changeSort}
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
  );
  // Selalu dipaginasi (bawaan 10 baris); cari & urut berlaku untuk seluruh data, lalu kembali ke halaman 1.
  const footer =
    sorted.length > 0 ? (
      <div className="border-t">
        <TablePagination
          page={current}
          pageSize={pageSize}
          total={sorted.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          sizes={PAYROLL_PAGE_SIZES}
        />
      </div>
    ) : null;
  return (
    <section aria-label="Slip karyawan" className={PANEL}>
      {head}
      <div className="border-t">{table}</div>
      {footer}
    </section>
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
