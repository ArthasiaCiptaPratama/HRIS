import {
  LEAVE_EXIT_STATUS_LABELS,
  LEAVE_REQUEST_STATUS_LABELS,
  type LeaveExitStatus,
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

export function LeaveStatusBadge({ status }: { status: string }) {
  const key = status as LeaveRequestStatus;
  return (
    <Badge variant={LEAVE_STATUS_VARIANT[key] ?? "muted"}>
      {LEAVE_REQUEST_STATUS_LABELS[key] ?? status}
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
