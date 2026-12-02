import { ChevronRight, ClipboardCheck, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Me } from "@/features/auth/schemas";
import { tmAccess } from "@/features/time-management/access";
import { useTimeQueue } from "@/features/time-management/queue-api";
import { cn } from "@/lib/utils";

export function PortalCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("bg-card rounded-2xl border p-3 shadow-xs", className)}>
      {children}
    </section>
  );
}

/** Ubin menu portal. Tanpa `to` = fitur belum dibuka (ESS-D8): tampil "Segera", bukan tautan. */
export function PortalTile({
  to,
  icon: Icon,
  label,
  tone,
}: {
  to?: string | undefined;
  icon: LucideIcon;
  label: string;
  tone: string;
}) {
  const inner = (
    <>
      <span className={cn("grid size-11 place-items-center rounded-xl", tone)}>
        <Icon className="size-5" />
      </span>
      <span className="text-center text-[11px] leading-tight font-medium">{label}</span>
      {to ? null : <span className="text-muted-foreground text-[10px]">Segera</span>}
    </>
  );
  const cls = "flex flex-col items-center gap-1.5 rounded-xl p-2";
  return to ? (
    <Link to={to} className={cn(cls, "hover:bg-muted transition active:scale-95")}>
      {inner}
    </Link>
  ) : (
    <div aria-disabled="true" className={cn(cls, "opacity-60")}>
      {inner}
    </div>
  );
}

/** "Perlu keputusan Anda (n)" — atasan/HR yang punya antrean approval (inbox yang sudah ada). */
export function DecisionsCard({ me }: { me: Me }) {
  const approver = tmAccess.approvalInbox(me);
  const total = useTimeQueue(approver).data?.total ?? 0;
  if (!approver) return null;
  return (
    <Link
      to="/absen/approval"
      className="bg-card flex items-center gap-3 rounded-2xl border p-3 shadow-xs transition active:scale-[0.99]"
    >
      <span className="grid size-10 place-items-center rounded-xl bg-teal-100 text-teal-700">
        <ClipboardCheck className="size-5" />
      </span>
      <span className="min-w-0 flex-1 text-sm font-medium">Perlu keputusan Anda</span>
      {total > 0 ? (
        <span className="min-w-6 rounded-full bg-red-600 px-1.5 text-center text-xs leading-6 font-semibold text-white">
          {total > 99 ? "99+" : total}
        </span>
      ) : null}
      <ChevronRight className="text-muted-foreground size-4" aria-hidden />
    </Link>
  );
}
