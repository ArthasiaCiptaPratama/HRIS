import { Wallet } from "lucide-react";
import { Link } from "react-router";
import { FEATURES } from "@/app/feature-flags";
import { useMyPayslips } from "@/features/payroll/api";
import { versionLabel } from "@/features/payroll/components";
import { formatMonth } from "@/features/payroll/format";
import {
  CompleteDataBanner,
  LeaveBalanceTile,
  PersonalTasksCard,
} from "@/features/time-management/components/home-insights";
import { TodayPanel, useMobileApp } from "@/features/time-management/pages/absen-page";
import { DecisionsCard } from "../components/portal-ui";

/** Kartu Beranda (E1c): bulan slip terakhir (+ "Revisi n"); tanpa angka rupiah di beranda. */
function LatestSlipTile() {
  const slips = useMyPayslips();
  const latest = slips.data?.[0];
  return (
    <Link
      to={latest ? `/absen/slip/${latest.period.id}` : "/absen/slip"}
      className="bg-card flex flex-col gap-1 rounded-2xl border p-3 shadow-xs"
    >
      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Wallet className="size-4" /> Slip terakhir
      </span>
      <span className="text-sm font-semibold">
        {slips.isPending ? "…" : latest ? formatMonth(latest.period.periodStart) : "Belum ada"}
      </span>
      {latest && latest.version > 1 ? (
        <span className="text-muted-foreground text-[11px]">{versionLabel(latest.version)}</span>
      ) : null}
    </Link>
  );
}

/** Beranda Portal Karyawan (ESS-D1): absen hari ini, saldo cuti, slip terakhir (E1), tugas & keputusan. */
export function PortalHomePage() {
  const { me } = useMobileApp();
  return (
    <>
      <CompleteDataBanner me={me} />
      <TodayPanel />
      {/* Kartu slip terakhir (E1c) di samping saldo cuti; saklar mati → saldo cuti selebar penuh. */}
      <div className={FEATURES.payslip ? "grid grid-cols-2 gap-3" : "grid gap-3"}>
        <LeaveBalanceTile />
        {FEATURES.payslip ? <LatestSlipTile /> : null}
      </div>
      <PersonalTasksCard me={me} />
      <DecisionsCard me={me} />
    </>
  );
}
