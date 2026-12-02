import { payslipPeriodInputSchema } from "@hris/shared";
import { ChevronRight, FileSpreadsheet, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { FormSelect } from "@/components/form-select";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { MONTHS } from "@/components/ui/calendar";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyScope, useMasterData } from "@/features/employee/api";
import { setSelectedCompany } from "@/features/employee/company-scope";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { usePayrollMutations, usePayslipPeriods } from "../api";
import { PeriodStatusBadge } from "../components";
import { formatDate, formatMonth } from "../format";

export function PayslipPeriodsPage() {
  const navigate = useNavigate();
  const scope = useCompanyScope();
  const master = useMasterData();
  const companyId = scope.selectedId ?? scope.companies[0]?.id;
  const list = usePayslipPeriods(companyId);
  const [creating, setCreating] = useState(false);
  const create = (
    <Button disabled={!companyId} onClick={() => setCreating(true)}>
      <Plus /> Periode baru
    </Button>
  );
  return (
    <div>
      <PageHeader
        title="Periode Slip Gaji"
        description="Slip gaji per bulan dan PT, diimpor dari tabel massal Excel."
        actions={create}
      />
      {scope.companies.length > 1 ? (
        <div className="mb-4">
          <FormSelect
            aria-label="Perusahaan"
            className="h-9 sm:w-72"
            value={companyId ?? ""}
            onChange={setSelectedCompany}
            placeholder="Pilih perusahaan"
            options={scope.companies.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
          />
        </div>
      ) : null}
      {!companyId && master.isSuccess ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="Belum ada PT dalam cakupan Anda"
          description="Hubungi Super Admin untuk akses kelola slip gaji PT."
        />
      ) : list.isError ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="Gagal memuat periode"
          description={errorMessage(list.error)}
        />
      ) : list.data && list.data.length === 0 ? (
        <div className="bg-card rounded-xl border">
          <EmptyState
            icon={FileSpreadsheet}
            title="Belum ada periode"
            description="Buat periode untuk bulan gaji, lalu unggah tabel massal slip."
            action={create}
          />
        </div>
      ) : (
        <div className="bg-card overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" aria-label="Periode Slip Gaji">
            <thead className="text-muted-foreground border-b text-xs">
              <tr>
                <th className="px-4 py-2.5 text-left font-medium">Bulan</th>
                <th className="px-4 py-2.5 text-left font-medium">Cut-off</th>
                <th className="px-4 py-2.5 text-left font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Slip</th>
                <th className="w-10 px-2 py-2.5">
                  <span className="sr-only">Buka</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.data
                ? list.data.map((p) => (
                    <tr
                      key={p.id}
                      className="hover:bg-muted/50 cursor-pointer"
                      onClick={() => void navigate(`/payroll/slip/${p.id}`)}
                    >
                      <td className="px-4 py-3 font-medium">
                        {/* Tautan = jalur keyboard; baris yang dapat diklik hanya kemudahan tetikus. */}
                        <a
                          href={`/payroll/slip/${p.id}`}
                          className="focus-visible:ring-ring/50 rounded-sm outline-none focus-visible:ring-[3px]"
                          onClick={(e) => e.preventDefault()}
                        >
                          {formatMonth(p.periodStart)}
                        </a>
                      </td>
                      <td className="text-muted-foreground px-4 py-3">
                        {formatDate(p.cutoffDate)}
                      </td>
                      <td className="px-4 py-3">
                        <PeriodStatusBadge status={p.status} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.slipCount}</td>
                      <td className="text-muted-foreground px-2 py-3">
                        <ChevronRight className="size-4" aria-hidden />
                      </td>
                    </tr>
                  ))
                : [0, 1, 2].map((i) => (
                    <tr key={i}>
                      <td colSpan={5} className="px-4 py-3">
                        <Skeleton className="h-5" />
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && companyId ? (
        <CreatePeriod companyId={companyId} onClose={() => setCreating(false)} />
      ) : null}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (year: number, month: number) => new Date(year, month, 0).getDate();

function CreatePeriod({ companyId, onClose }: { companyId: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { create } = usePayrollMutations();
  const [now] = useState(() => {
    const [y, m] = new Date()
      .toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" })
      .split("-")
      .map(Number);
    return { year: y ?? 2026, month: m ?? 1 };
  });
  const [year, setYear] = useState(now.year);
  const [month, setMonth] = useState(now.month);
  // Bawaan cut-off tanggal 25 (atau hari terakhir bila bulan lebih pendek).
  const defaultCutoff = (y: number, m: number) =>
    `${y}-${pad(m)}-${pad(Math.min(25, lastDay(y, m)))}`;
  const [cutoffDate, setCutoffDate] = useState(() => defaultCutoff(now.year, now.month));
  const pick = (y: number, m: number) => {
    setYear(y);
    setMonth(m);
    setCutoffDate(defaultCutoff(y, m));
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = payslipPeriodInputSchema.safeParse({
      companyId,
      month: `${year}-${pad(month)}`,
      cutoffDate,
    });
    if (!parsed.success) {
      toast.error("Periksa bulan dan tanggal cut-off.");
      return;
    }
    try {
      const period = await create.mutateAsync(parsed.data);
      toast.success("Periode dibuat.");
      onClose();
      void navigate(`/payroll/slip/${period.id}`);
    } catch (error) {
      toast.error(
        error instanceof ApiError && error.status === 409
          ? "Periode bulan ini sudah ada untuk PT tersebut."
          : errorMessage(error),
      );
    }
  };
  const years = [now.year - 1, now.year, now.year + 1];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !create.isPending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Periode baru</DialogTitle>
          <DialogDescription>
            Satu periode = satu bulan kalender untuk PT terpilih. Slip baru terlihat karyawan
            setelah diterbitkan.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="period-month">Bulan</Label>
              <FormSelect
                id="period-month"
                value={String(month)}
                onChange={(v) => pick(year, Number(v))}
                placeholder="Pilih bulan"
                options={MONTHS.map((label, i) => ({ value: String(i + 1), label }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="period-year">Tahun</Label>
              <FormSelect
                id="period-year"
                value={String(year)}
                onChange={(v) => pick(Number(v), month)}
                placeholder="Tahun"
                options={years.map((y) => ({ value: String(y), label: String(y) }))}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="period-cutoff">Tanggal cut-off</Label>
            <DatePicker
              id="period-cutoff"
              value={cutoffDate}
              onChange={setCutoffDate}
              defaultMonth={`${year}-${pad(month)}-01`}
            />
            <p className="text-muted-foreground text-xs">
              Catatan admin; slip mencetak bulan periode, bukan tanggal ini.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" disabled={create.isPending}>
              Buat periode
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
