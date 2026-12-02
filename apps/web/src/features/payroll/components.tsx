import { PAYROLL_PERIOD_STATUS_LABELS } from "@hris/shared";
import { CircleCheck, CircleDashed, Lock, type LucideIcon, PencilLine } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { PayslipPeriod } from "./schemas";

// Status periode harus mudah terlihat (kutipan pengguna 2026-12-02 "kurang ke notice"): warna semantik dari token
// tema (kontras AA) + ikon, bukan hanya warna. Draf = kuning lembut + pensil, Terbit = hijau + centang.
const STATUS_TONE: Record<
  PayslipPeriod["status"],
  { variant: "warning" | "success" | "muted"; icon: LucideIcon; hint?: string }
> = {
  DRAFT: { variant: "warning", icon: PencilLine, hint: "Draf · belum terlihat karyawan" },
  CALCULATED: { variant: "muted", icon: CircleDashed },
  LOCKED: { variant: "muted", icon: Lock },
  PUBLISHED: {
    variant: "success",
    icon: CircleCheck,
    hint: "Terbit · terlihat di portal karyawan",
  },
};

export function PeriodStatusBadge({
  status,
  size = "default",
}: {
  status: PayslipPeriod["status"];
  /** "lg" = di samping judul halaman (teks sm, tinggi ±24 px) dengan tooltip penjelas. */
  size?: "default" | "lg";
}) {
  const tone = STATUS_TONE[status];
  const Icon = tone.icon;
  const badge = (
    <Badge
      variant={tone.variant}
      className={cn(
        "border-current/15 font-medium",
        size === "lg" && "h-6 gap-1.5 px-2.5 text-sm [&>svg]:size-3.5",
      )}
    >
      <Icon aria-hidden />
      {PAYROLL_PERIOD_STATUS_LABELS[status]}
    </Badge>
  );
  if (size !== "lg" || !tone.hint) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          {badge}
          <span className="sr-only"> ({tone.hint})</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{tone.hint}</TooltipContent>
    </Tooltip>
  );
}

/** "Versi 1" / "Revisi n" (PAY-D4). */
export const versionLabel = (version: number) =>
  version === 1 ? "Versi 1" : `Revisi ${version - 1}`;
