import { Wallet } from "lucide-react";
import { Link } from "react-router";
import { FEATURES } from "@/app/feature-flags";
import {
  CompleteDataBanner,
  LeaveBalanceTile,
  PersonalTasksCard,
} from "@/features/time-management/components/home-insights";
import { TodayPanel, useMobileApp } from "@/features/time-management/pages/absen-page";
import { DecisionsCard } from "../components/portal-ui";

/** Beranda Portal Karyawan (ESS-D1): absen hari ini, saldo cuti, slip terakhir (E1), tugas & keputusan. */
export function PortalHomePage() {
  const { me } = useMobileApp();
  return (
    <>
      <CompleteDataBanner me={me} />
      <TodayPanel />
      {/* Kartu slip baru ada di E1; sebelum itu saldo cuti selebar penuh. */}
      <div className={FEATURES.payslip ? "grid grid-cols-2 gap-3" : "grid gap-3"}>
        <LeaveBalanceTile />
        {FEATURES.payslip ? (
          <Link
            to="/absen/slip"
            className="bg-card flex flex-col gap-1 rounded-2xl border p-3 shadow-xs"
          >
            <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Wallet className="size-4" /> Slip terakhir
            </span>
            <span className="text-sm font-semibold">Lihat slip</span>
          </Link>
        ) : null}
      </div>
      <PersonalTasksCard me={me} />
      <DecisionsCard me={me} />
    </>
  );
}
