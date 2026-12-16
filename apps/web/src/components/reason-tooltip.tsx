import { type ReactElement, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * Petunjuk untuk kontrol `aria-disabled`: terbaca lewat hover, fokus keyboard, dan ketukan (layar sentuh,
 * yang tidak membuka tooltip biasa). `reason` kosong → kontrol dirender apa adanya.
 */
export function ReasonTooltip({
  reason,
  children,
}: {
  reason?: string | null | undefined;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  if (!reason) return children;
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{reason}</TooltipContent>
    </Tooltip>
  );
}
