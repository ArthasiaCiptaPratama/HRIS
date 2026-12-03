import {
  LEAVE_EXIT_STATUS_LABELS,
  LEAVE_REJECT_CONSEQUENCE_LABELS,
  LEAVE_REPORT_STATUS_LABELS,
  LEAVE_REQUEST_STATUS_LABELS,
  type LeaveExitStatus,
  type LeaveRejectConsequence,
  type LeaveReportStatus,
  type LeaveRequestStatus,
} from "@hris/shared";
import { Badge } from "@/components/ui/badge";

type BadgeVariant = "warning" | "success" | "destructive" | "muted";

/** Satu peta status pengajuan cuti → varian badge, dipakai halaman karyawan & halaman admin. */
export const LEAVE_STATUS_VARIANT: Record<LeaveRequestStatus, BadgeVariant> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "destructive",
  CANCELLED: "muted",
};

/** TM-D38: status laporan "Saya tidak masuk" — peta yang sama dengan status pengajuan. */
export const LEAVE_REPORT_STATUS_VARIANT: Record<LeaveReportStatus, BadgeVariant> = {
  AWAITING_REASON: "warning",
  COMPLETED: "success",
  AUTO_DECIDED: "muted",
  CANCELLED: "muted",
};

/** TM-D43: konsekuensi penolakan lapor cepat. */
export const LEAVE_CONSEQUENCE_VARIANT: Record<LeaveRejectConsequence, BadgeVariant> = {
  ANNUAL: "warning",
  UNPAID: "destructive",
};

export function LeaveStatusBadge({ status }: { status: string }) {
  const request = status as LeaveRequestStatus;
  const report = status as LeaveReportStatus;
  // CANCELLED ada di kedua peta (label pengajuan: "Dibatalkan"), jadi peta pengajuan didahulukan.
  const variant = LEAVE_STATUS_VARIANT[request] ?? LEAVE_REPORT_STATUS_VARIANT[report] ?? "muted";
  const label =
    LEAVE_REQUEST_STATUS_LABELS[request] ?? LEAVE_REPORT_STATUS_LABELS[report] ?? status;
  return <Badge variant={variant}>{label}</Badge>;
}

export function LeaveConsequenceBadge({ consequence }: { consequence: string }) {
  const key = consequence as LeaveRejectConsequence;
  return (
    <Badge variant={LEAVE_CONSEQUENCE_VARIANT[key] ?? "muted"}>
      {LEAVE_REJECT_CONSEQUENCE_LABELS[key] ?? consequence}
    </Badge>
  );
}

/** Status hak cuti karyawan keluar (tab Saldo Cuti › Karyawan keluar). */
export const LEAVE_EXIT_STATUS_VARIANT: Record<LeaveExitStatus, "warning" | "success" | "muted"> = {
  OPEN: "warning",
  PAID: "success",
  CANCELLED: "muted",
};

export function LeaveExitStatusBadge({ status }: { status: LeaveExitStatus }) {
  return (
    <Badge variant={LEAVE_EXIT_STATUS_VARIANT[status]}>{LEAVE_EXIT_STATUS_LABELS[status]}</Badge>
  );
}
