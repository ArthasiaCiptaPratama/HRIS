import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { activeTrail, visibleGroups } from "@/app/navigation";
import { useMe } from "@/features/auth/api";
import type { Me } from "@/features/auth/schemas";

// Judul halaman + breadcrumb otomatis (kelompok besar → kelompok kecil → isi) dari navigation.ts.
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  leading,
  breadcrumb = true,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
  /** Di kiri judul, mis. tombol kembali halaman detail. */
  leading?: ReactNode;
  /** false = tanpa breadcrumb (halaman detail yang punya tombol kembali sendiri — satu cara kembali saja). */
  breadcrumb?: boolean;
}) {
  const me = useMe().data as Me;
  const { pathname } = useLocation();
  const trail = activeTrail(visibleGroups(me), pathname);

  return (
    <header className="animate-fade-up mb-6 flex flex-col gap-4 md:mb-8 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0 space-y-1.5">
        {breadcrumb && trail ? (
          <nav
            aria-label="Breadcrumb"
            className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs"
          >
            <Link to={trail.group.to} className="hover:text-foreground transition-colors">
              {trail.group.label}
            </Link>
            {/* Seksi yang namanya sama dengan kelompok besar (mis. "Akun Saya") tidak diulang. */}
            {trail.section.label !== trail.group.label ? (
              <>
                <ChevronRight className="size-3" aria-hidden />
                <span>{trail.section.label}</span>
              </>
            ) : null}
            {trail.child ? (
              <>
                <ChevronRight className="size-3" aria-hidden />
                <Link to={trail.item.to} className="hover:text-foreground transition-colors">
                  {trail.item.label}
                </Link>
              </>
            ) : null}
          </nav>
        ) : null}
        {eyebrow}
        {leading ? (
          <div className="flex items-center gap-3">
            {leading}
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-balance md:text-[1.75rem]">
              {title}
            </h1>
          </div>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight text-balance md:text-[1.75rem]">
            {title}
          </h1>
        )}
        {description ? (
          <p className="text-muted-foreground max-w-[65ch] text-sm leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
