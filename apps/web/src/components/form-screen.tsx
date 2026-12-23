import { ChevronLeft, XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * ESS-D19: kerangka form pengajuan. Di HP (< 768 px) layar penuh: kepala ‹ Judul, isi bergulir, kaki tetap
 * [Kirim]. Di layar lebar tetap dialog di tengah dengan kepala & kaki tetap. Tata letak cukup CSS, jadi isi
 * form dan perilaku kirim sama di kedua ukuran.
 */
export function FormScreen({
  open,
  onClose,
  title,
  description,
  onSubmit,
  submitLabel,
  submitIcon,
  pending = false,
  width = "lg",
  bodyClassName,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  submitLabel: string;
  submitIcon?: ReactNode;
  pending?: boolean;
  /** Lebar dialog di layar lebar. */
  width?: "lg" | "2xl";
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "inset-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none",
          "md:inset-auto md:top-1/2 md:left-1/2 md:h-auto md:max-h-[85dvh] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border",
          width === "2xl" ? "md:max-w-2xl" : "md:max-w-lg",
        )}
      >
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <header className="flex items-start gap-1 border-b px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 md:px-6 md:pt-5 md:pb-4">
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Kembali"
                className="md:hidden"
              >
                <ChevronLeft />
              </Button>
            </DialogPrimitive.Close>
            <div className="min-w-0 flex-1 py-1.5 md:py-0">
              <DialogTitle className="text-base leading-snug md:text-lg">{title}</DialogTitle>
              {description ? (
                <DialogDescription className="mt-1 text-xs md:text-sm">
                  {description}
                </DialogDescription>
              ) : null}
            </div>
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Tutup"
                className="max-md:hidden"
              >
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>
          <div className={cn("min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6", bodyClassName)}>
            {children}
          </div>
          <footer className="bg-background flex md:rounded-b-lg justify-end gap-2 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6">
            <Button type="button" variant="ghost" onClick={onClose} className="max-md:hidden">
              Batal
            </Button>
            <Button
              type="submit"
              variant="brand"
              disabled={pending}
              className="max-md:h-11 max-md:w-full"
            >
              {submitIcon} {pending ? "Mengirim…" : submitLabel}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
