import {
  COMPENSATION_COMPONENTS,
  computePayslipTotals,
  PAYSLIP_COMPONENTS,
  payslipEditInputSchema,
} from "@hris/shared";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { usePayrollMutations } from "./api";
import { formatMoney } from "./format";
import type { Payslip } from "./schemas";

const SECTIONS: { title: string; components: readonly { code: string; label: string }[] }[] = [
  { title: "Earnings", components: PAYSLIP_COMPONENTS.filter((c) => c.group === "EARNING") },
  { title: "Deduction", components: PAYSLIP_COMPONENTS.filter((c) => c.group === "DEDUCTION") },
  { title: "Benefits *", components: PAYSLIP_COMPONENTS.filter((c) => c.group === "BENEFIT") },
  { title: "Kompensasi", components: COMPENSATION_COMPONENTS },
];
const ALL = SECTIONS.flatMap((s) => s.components);

export function EditSlipDialog({
  slip,
  published,
  onClose,
}: {
  slip: Payslip;
  published: boolean;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      ALL.map((c) => [
        c.code,
        (slip.items.find((i) => i.componentCode === c.code)?.amount ?? "0").replace(/\.00$/, ""),
      ]),
    ),
  );
  const [reason, setReason] = useState("");
  const { edit } = usePayrollMutations();
  const parsed = payslipEditInputSchema.safeParse({
    values,
    ...(published ? { revisionReason: reason } : {}),
  });
  // Total dihitung dari angka saja, supaya tetap tampil selama alasan revisi belum diisi.
  const numbers = payslipEditInputSchema.safeParse({ values });
  const totals = numbers.success ? computePayslipTotals(numbers.data.values) : null;
  const valid = parsed.success && !!totals && !totals.takeHomePay.startsWith("-");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !parsed.success) return;
    try {
      await edit.mutateAsync({ id: slip.id, body: parsed.data });
      toast.success(published ? "Revisi disimpan." : "Slip disimpan.");
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !edit.isPending) onClose();
      }}
    >
      {/* Kepala & kaki tetap; hanya isian yang digulir. */}
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b p-6 pb-4">
          <DialogTitle>Ubah slip · {slip.header.fullName}</DialogTitle>
          <DialogDescription>
            Angka tanpa pemisah ribuan, titik untuk desimal (mis. 7500000 atau 1250.50). Kosong = 0.
          </DialogDescription>
        </DialogHeader>
        <form
          id="edit-slip"
          className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6"
          onSubmit={submit}
        >
          {SECTIONS.map((section) => (
            <fieldset key={section.title} className="space-y-3">
              <legend className="mb-3 text-xs font-semibold tracking-wide uppercase">
                {section.title}
              </legend>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                {section.components.map((c) => (
                  <div className="space-y-1.5" key={c.code}>
                    <Label htmlFor={`edit-${c.code}`} className="text-xs font-normal">
                      {c.label}
                    </Label>
                    <div className="relative">
                      <span className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm">
                        Rp
                      </span>
                      <Input
                        id={`edit-${c.code}`}
                        inputMode="decimal"
                        className="pl-9 text-right tabular-nums"
                        value={values[c.code] ?? ""}
                        disabled={edit.isPending}
                        onChange={(e) => setValues((v) => ({ ...v, [c.code]: e.target.value }))}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          ))}
          {published ? (
            <div className="space-y-1.5">
              <Label htmlFor="edit-reason">Alasan revisi</Label>
              <Textarea
                id="edit-reason"
                required
                minLength={5}
                maxLength={300}
                rows={2}
                value={reason}
                disabled={edit.isPending}
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                Wajib 5–300 karakter, ditampilkan kepada karyawan.
              </p>
            </div>
          ) : null}
        </form>
        <DialogFooter className="items-center border-t px-6 py-4 sm:justify-between">
          <div className="text-sm" aria-live="polite">
            {totals ? (
              <p>
                <span className="text-muted-foreground">Take Home Pay </span>
                <span className="font-semibold tabular-nums">
                  {formatMoney(totals.takeHomePay)}
                </span>
                <span className="text-muted-foreground"> · Kompensasi </span>
                <span className="tabular-nums">{formatMoney(totals.compensationNet)}</span>
              </p>
            ) : (
              <p role="alert" className="text-destructive">
                Periksa angka: ≥ 0, maks. 13 digit + 2 desimal.
              </p>
            )}
            {published && totals && !parsed.success ? (
              <p className="text-muted-foreground text-xs">Isi alasan revisi di bagian bawah.</p>
            ) : null}
            {totals?.takeHomePay.startsWith("-") ? (
              <p role="alert" className="text-destructive">
                Take Home Pay tidak boleh negatif.
              </p>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={edit.isPending} onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" form="edit-slip" disabled={!valid || edit.isPending}>
              Simpan
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
