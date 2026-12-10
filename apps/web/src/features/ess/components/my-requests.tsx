import {
  CORRECTION_STATUS_LABELS,
  DATA_CHANGE_SECTION_LABELS,
  DATA_CHANGE_STATUS_LABELS,
  LEAVE_REQUEST_STATUS_LABELS,
  OVERTIME_CLAIM_STATUS_LABELS,
} from "@hris/shared";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { FEATURES, tmOn } from "@/app/feature-flags";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyDataChanges } from "@/features/data-changes/api";
import { useTimezone } from "@/features/time-management/api";
import { addDays, todayIn, workDateLabel } from "@/features/time-management/components/display";
import { useMyLeave } from "@/features/time-management/leave-api";
import { useOvertimeClaims } from "@/features/time-management/overtime-api";
import { useCorrections } from "@/features/time-management/period-api";
import { cn } from "@/lib/utils";
import { PortalCard } from "./portal-ui";

// ESS-D1: "Pengajuan saya" di tab Pengajuan — gabungan pengajuan milik sendiri dari endpoint yang sudah ada
// (cuti, koreksi absen, lembur 30 hari, ubah data), terbaru dulu. Tidak ada endpoint baru.

const SHOWN = 10;

type Status = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
interface MyRequest {
  key: string;
  kind: string;
  title: string;
  status: Status;
  statusLabel: string;
  createdAt: string;
  to: string;
}

const TONE: Record<Status, string> = {
  PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  APPROVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  REJECTED: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  CANCELLED: "bg-muted text-muted-foreground",
};

const asStatus = (value: string): Status =>
  value === "APPROVED" || value === "REJECTED" || value === "CANCELLED" ? value : "PENDING";
const label = (labels: Record<string, string>, value: string) => labels[value] ?? value;

export function MyRequestsCard() {
  const tz = useTimezone();
  const today = todayIn(tz);
  const leaveOn = tmOn("tmLeave");
  const correctionsOn = tmOn("tmCorrections");
  const leave = useMyLeave(leaveOn);
  const corrections = useCorrections("mine", correctionsOn);
  const overtime = useOvertimeClaims({ scope: "me", from: addDays(today, -30), to: today });
  const dataChanges = useMyDataChanges();

  const pending =
    (leaveOn && leave.isPending) ||
    (correctionsOn && corrections.isPending) ||
    overtime.isPending ||
    dataChanges.isPending;
  const items: MyRequest[] = [
    ...(leaveOn ? (leave.data?.requests ?? []) : []).map((r) => ({
      key: `leave-${r.id}`,
      kind: r.type.name,
      title:
        r.startDate === r.endDate
          ? workDateLabel(r.startDate)
          : `${workDateLabel(r.startDate)} – ${workDateLabel(r.endDate)}`,
      status: asStatus(r.status),
      statusLabel: label(LEAVE_REQUEST_STATUS_LABELS, r.status),
      createdAt: r.createdAt,
      to: "/absen/cuti",
    })),
    ...(correctionsOn ? (corrections.data ?? []) : []).map((r) => ({
      key: `correction-${r.id}`,
      kind: "Koreksi absen",
      title: workDateLabel(r.workDate),
      status: asStatus(r.status),
      statusLabel: label(CORRECTION_STATUS_LABELS, r.status),
      createdAt: r.createdAt,
      to: "/absen/koreksi",
    })),
    ...(overtime.data ?? []).map((r) => ({
      key: `overtime-${r.id}`,
      kind: "Lembur",
      title: workDateLabel(r.workDate),
      status: asStatus(r.status),
      statusLabel: label(OVERTIME_CLAIM_STATUS_LABELS, r.status),
      createdAt: r.createdAt,
      to: "/absen/lembur",
    })),
    ...(FEATURES.selfService ? (dataChanges.data ?? []) : []).map((r) => ({
      key: `data-${r.id}`,
      kind: "Ubah data",
      title: DATA_CHANGE_SECTION_LABELS[r.section],
      status: asStatus(r.status),
      statusLabel: label(DATA_CHANGE_STATUS_LABELS, r.status),
      createdAt: r.createdAt,
      to: "/absen/pengajuan/ubah-data",
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <PortalCard>
      <h2 id="pengajuan-saya" className="mb-2 px-1 text-sm font-semibold">
        Pengajuan saya
      </h2>
      {pending && items.length === 0 ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground px-1 pb-1 text-sm">Belum ada pengajuan.</p>
      ) : (
        <ul aria-labelledby="pengajuan-saya" className="divide-y">
          {items.slice(0, SHOWN).map((item) => (
            <li key={item.key}>
              <Link to={item.to} className="flex min-h-12 items-center gap-3 px-1 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-muted-foreground text-xs">{item.kind}</p>
                  <p className="truncate text-sm font-medium">{item.title}</p>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                    TONE[item.status],
                  )}
                >
                  {item.statusLabel}
                </span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PortalCard>
  );
}
