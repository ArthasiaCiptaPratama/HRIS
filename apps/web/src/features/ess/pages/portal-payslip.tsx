import { Wallet } from "lucide-react";
import { PortalCard } from "../components/portal-ui";

/** Tab Slip (ESS-D1). E1 (PAY-D1–D12) mengisi daftar periode & rincian; sampai itu tampil "segera". */
export function PortalPayslipPage() {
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
