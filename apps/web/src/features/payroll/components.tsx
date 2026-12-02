import { PAYROLL_PERIOD_STATUS_LABELS } from "@hris/shared";
import { Badge } from "@/components/ui/badge";
import type { PayslipPeriod } from "./schemas";

// Draf = secondary (sama dengan draf SP), Terbit = success; status jalur hitung (Fase 8) tetap netral.
const STATUS_VARIANT: Record<PayslipPeriod["status"], "secondary" | "success" | "muted"> = {
  DRAFT: "secondary",
  CALCULATED: "muted",
  LOCKED: "muted",
  PUBLISHED: "success",
};
export function PeriodStatusBadge({ status }: { status: PayslipPeriod["status"] }) {
  return <Badge variant={STATUS_VARIANT[status]}>{PAYROLL_PERIOD_STATUS_LABELS[status]}</Badge>;
}

/** "Versi 1" / "Revisi n" (PAY-D4). */
export const versionLabel = (version: number) =>
  version === 1 ? "Versi 1" : `Revisi ${version - 1}`;
