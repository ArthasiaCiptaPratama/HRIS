import { Download } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyPayslip } from "@/features/payroll/api";
import { versionLabel } from "@/features/payroll/components";
import { formatMonth } from "@/features/payroll/format";
import { SlipDetails } from "@/features/payroll/slip-details";
import { errorMessage } from "@/lib/errors";
import { PortalCard } from "../components/portal-ui";
import { downloadMyPdf } from "./portal-payslip";

/**
 * Rincian slip di portal (E1c): layar penuh di dalam bingkai HP (judul + tombol kembali dari shell), isi = template
 * slip (`SlipDetails`, satu kolom di HP), kaki tetap berisi sandi PDF + Unduh PDF. Karyawan melihat versi berlaku
 * + alasan revisinya saja (PAY-D29).
 */
export function PortalPayslipDetailPage() {
  const { periodId = "" } = useParams();
  const query = useMyPayslip(periodId);
  const [busy, setBusy] = useState(false);
  const slip = query.data;
  if (query.isError)
    return (
      <PortalCard className="py-6 text-center text-sm">
        <p role="alert">{errorMessage(query.error)}</p>
      </PortalCard>
    );
  if (!slip)
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 rounded-xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  const reason = slip.versions.find((v) => v.version === slip.version)?.revisionReason;
  return (
    <>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Slip {formatMonth(slip.period.periodStart)}</h2>
          {slip.version > 1 ? <Badge variant="warning">{versionLabel(slip.version)}</Badge> : null}
        </div>
        {reason ? <p className="text-muted-foreground text-sm">{reason}</p> : null}
      </div>
      <PortalCard className="p-4">
        <SlipDetails
          slip={slip}
          periodStart={slip.period.periodStart}
          support={{ overtimeHours: slip.overtimeHours, alphaDays: slip.alphaDays }}
        />
      </PortalCard>
      {/* Kaki tetap di atas bilah navigasi bawah. */}
      <div className="bg-card sticky bottom-[calc(3.35rem+env(safe-area-inset-bottom))] -mx-4 flex items-center gap-3 border-t px-4 py-3">
        {slip.pdfAvailable ? (
          <p className="text-muted-foreground flex-1 text-xs">
            Sandi PDF: tanggal lahir Anda (DDMMYYYY).
          </p>
        ) : (
          <p className="text-muted-foreground flex-1 text-xs">
            Lengkapi tanggal lahir lewat{" "}
            <Link to="/absen/profil/data" className="text-foreground underline">
              Ubah data
            </Link>{" "}
            untuk mengunduh PDF (bila Anda diminta verifikasi identitas, selesaikan dulu).
          </p>
        )}
        <Button
          className="h-12"
          disabled={busy || !slip.pdfAvailable}
          onClick={async () => {
            setBusy(true);
            await downloadMyPdf(slip.period.id, slip.period.periodStart);
            setBusy(false);
          }}
        >
          <Download /> Unduh PDF
        </Button>
      </div>
    </>
  );
}
