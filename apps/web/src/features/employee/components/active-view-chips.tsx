import { NavLink } from "react-router";
import { useMe } from "@/features/auth/api";
import { access } from "@/lib/access";
import { cn } from "@/lib/utils";
import {
  ACTIVE_BASE,
  type ActiveView,
  activeCount,
  isExternalFilter,
  siblingViews,
} from "../active-views";
import { useEmployeeSummary } from "../api";
import { useExternalCounts } from "../external/api";

/** Chip saudara dalam grup yang sama + jumlahnya (D-038). */
export function ActiveViewChips({ view }: { view: ActiveView }) {
  const me = useMe().data;
  const summary = useEmployeeSummary().data;
  const external = useExternalCounts().data;
  const chips = siblingViews(view).filter(
    (chip) => !isExternalFilter(chip.filter) || (me && access.viewExternalWorkers(me)),
  );
  if (chips.length < 2) return null;
  return (
    <nav
      aria-label="Kategori karyawan"
      className="animate-fade-up -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0"
    >
      {chips.map((chip) => (
        <NavLink
          key={chip.slug}
          to={`${ACTIVE_BASE}/${chip.slug}`}
          className={({ isActive }) =>
            cn(
              "inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-sm transition-all active:scale-[0.98]",
              isActive
                ? "border-foreground bg-foreground text-background"
                : "bg-card text-muted-foreground hover:text-foreground hover:border-foreground/30",
            )
          }
        >
          {chip.label}
          <span className="font-mono text-xs tabular-nums">
            {activeCount(summary, external, chip.filter) ?? "·"}
          </span>
        </NavLink>
      ))}
    </nav>
  );
}
