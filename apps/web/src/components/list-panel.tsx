import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Kartu daftar bersama (gaya daftar pegawai): bilah filter di atas, tabel, paginasi di bawah. */
export function ListPanel({
  toolbar,
  footer,
  children,
  className,
  stickyFooter = false,
}: {
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Footer menempel di bawah layar selama kartu digulir (mis. memuat aksi baris tercentang). */
  stickyFooter?: boolean;
}) {
  return (
    <div
      className={cn(
        "bg-card animate-fade-up overflow-hidden rounded-2xl border shadow-[0_1px_2px_rgb(24_24_27/0.04),0_12px_32px_-16px_rgb(24_24_27/0.08)]",
        // `clip`, bukan `hidden`: `hidden` membuat wadah gulir sendiri sehingga sticky tidak jalan.
        stickyFooter && "overflow-clip",
        className,
      )}
    >
      {toolbar ? (
        <div className="flex flex-col gap-3 border-b p-3 sm:p-4 lg:flex-row lg:items-center">
          {toolbar}
        </div>
      ) : null}
      {children}
      {footer ? (
        <div
          className={cn(
            "border-t",
            // Layar sangat pendek (HP mendatar): tidak menempel supaya baris tetap terlihat.
            stickyFooter &&
              "bg-card z-10 [@media(min-height:600px)]:sticky [@media(min-height:600px)]:bottom-0",
          )}
        >
          {footer}
        </div>
      ) : null}
    </div>
  );
}
