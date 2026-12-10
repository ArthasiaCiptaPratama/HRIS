import { ChevronRight, Download, Wallet } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { FEATURES } from "@/app/feature-flags";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { downloadPayrollFile, useMyPayslips } from "@/features/payroll/api";
import { versionLabel } from "@/features/payroll/components";
import { formatDate, formatMoney, formatMonth } from "@/features/payroll/format";
import type { MySlipSummary } from "@/features/payroll/schemas";
import { errorMessage } from "@/lib/errors";
import { PortalCard } from "../components/portal-ui";

/** Unduh PDF slip sendiri (PAY-D5, bersandi tanggal lahir). Nama berkas tanpa data pribadi. */
export async function downloadMyPdf(periodId: string, periodStart: string) {
  try {
    await downloadPayrollFile(
      `/payslips/me/${periodId}/pdf`,
      `Slip-Gaji_${periodStart.slice(0, 7)}.pdf`,
      "application/pdf",
    );
  } catch (error) {
    toast.error(errorMessage(error));
  }
}

function SoonCard() {
  return (
    <PortalCard className="flex flex-col items-center gap-2 py-8 text-center">
      <span className="bg-muted grid size-12 place-items-center rounded-full">
        <Wallet className="text-muted-foreground size-6" />
      </span>
      <p className="font-semibold">Slip gaji segera hadir</p>
      <p className="text-muted-foreground max-w-xs text-sm">
        Slip gaji bulanan akan tampil di sini setelah diterbitkan HR.
      </p>
    </PortalCard>
  );
}

function LatestCard({ slip }: { slip: MySlipSummary }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <PortalCard className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{formatMonth(slip.period.periodStart)}</p>
          <p className="text-muted-foreground text-xs">
            Cut-off {formatDate(slip.period.cutoffDate)}
          </p>
        </div>
        {slip.version > 1 ? <Badge variant="warning">{versionLabel(slip.version)}</Badge> : null}
      </div>
      <div>
        <p className="text-muted-foreground text-xs">Take Home Pay</p>
        {/* PAY-D28: THP tampil langsung (cukup login, PAY-D5). */}
        <p className="text-2xl font-semibold tabular-nums">{formatMoney(slip.takeHomePay)}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button className="h-12" onClick={() => void navigate(`/absen/slip/${slip.period.id}`)}>
          Lihat rincian
        </Button>
        <Button
          variant="outline"
          className="h-12"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await downloadMyPdf(slip.period.id, slip.period.periodStart);
            setBusy(false);
          }}
        >
          <Download /> PDF
        </Button>
      </div>
    </PortalCard>
  );
}

/** Tab Slip (ESS-D1, E1c): slip terbaru di atas, periode lama sebagai daftar. */
export function PortalPayslipPage() {
  const slips = useMyPayslips(FEATURES.payslip);
  if (!FEATURES.payslip) return <SoonCard />;
  if (slips.isError)
    return (
      <PortalCard className="py-6 text-center text-sm">
        <p role="alert">{errorMessage(slips.error)}</p>
      </PortalCard>
    );
  if (!slips.data)
    return (
      <div className="space-y-3">
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-12 rounded-2xl" />
      </div>
    );
  const [latest, ...older] = slips.data;
  if (!latest)
    return (
      <PortalCard className="py-8 text-center">
        <p className="text-muted-foreground text-sm">Belum ada slip yang terbit.</p>
      </PortalCard>
    );
  return (
    <>
      <LatestCard slip={latest} />
      {older.length ? (
        <PortalCard className="divide-y p-0">
          {older.map((s) => (
            <Link
              key={s.id}
              to={`/absen/slip/${s.period.id}`}
              className="hover:bg-muted flex min-h-12 items-center gap-3 px-4 py-3 transition"
            >
              <span className="flex-1">
                <span className="block text-sm font-medium">
                  {formatMonth(s.period.periodStart)}
                </span>
                {s.version > 1 ? (
                  <span className="text-muted-foreground text-xs">{versionLabel(s.version)}</span>
                ) : null}
              </span>
              <span className="text-sm tabular-nums">{formatMoney(s.takeHomePay)}</span>
              <ChevronRight className="text-muted-foreground size-4" aria-hidden />
            </Link>
          ))}
        </PortalCard>
      ) : null}
    </>
  );
}
