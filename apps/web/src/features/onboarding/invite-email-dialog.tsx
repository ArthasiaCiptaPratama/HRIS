import { ORG_UNIT_TYPE_LABELS } from "@hris/shared";
import { ChevronDown } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { FormSelect } from "@/components/form-select";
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
import { useCompanyScope, useMasterData } from "@/features/employee/api";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useInviteByEmail } from "./api";

// ONB W3 (Q1a): HR mengundang satu calon lewat email dengan data kerja; calon memeriksanya di wizard.

interface FormState {
  fullName: string;
  personalEmail: string;
  companyId: string;
  employmentStatusId: string;
  departmentId: string;
  positionId: string;
  joinDate: string;
  employeeNumber: string;
  workLocationId: string;
}

const EMPTY: FormState = {
  fullName: "",
  personalEmail: "",
  companyId: "",
  employmentStatusId: "",
  departmentId: "",
  positionId: "",
  joinDate: "",
  employeeNumber: "",
  workLocationId: "",
};

type FieldKey = keyof FormState;
const REQUIRED: [FieldKey, string][] = [
  ["fullName", "Nama lengkap wajib diisi."],
  ["personalEmail", "Email pribadi wajib diisi."],
  ["companyId", "Pilih perusahaan."],
  ["employmentStatusId", "Pilih status kepegawaian."],
  ["positionId", "Pilih jabatan."],
  ["joinDate", "Isi tanggal masuk."],
];
/** Urutan fokus = urutan tampil. */
const ORDER: FieldKey[] = [
  "fullName",
  "personalEmail",
  "companyId",
  "employmentStatusId",
  "departmentId",
  "positionId",
  "joinDate",
  "employeeNumber",
  "workLocationId",
];

const INVITATION_TOAST = {
  SENT: "Email undangan terkirim.",
  QUEUED: "Kuota email per jam penuh; undangan dikirim dari antrean.",
  FAILED: "Email gagal dikirim; coba Kirim ulang dari daftar.",
} as const;

export function InviteEmailDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const master = useMasterData(open);
  const scope = useCompanyScope(open);
  const invite = useInviteByEmail();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  // Satu PT dalam cakupan → langsung terpilih.
  useEffect(() => {
    if (open && !form.companyId && scope.companies.length === 1) {
      setForm((f) => ({ ...f, companyId: scope.companies[0]?.id ?? "" }));
    }
  }, [open, scope.companies, form.companyId]);

  const set = (patch: Partial<FormState>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(patch) as FieldKey[]) delete next[key];
      return next;
    });
  };
  const close = (next: boolean) => {
    if (!next) {
      setForm(EMPTY);
      setErrors({});
      setFormError(null);
      setMoreOpen(false);
    }
    onOpenChange(next);
  };
  const focusFirst = (found: Partial<Record<FieldKey, string>>) => {
    const first = ORDER.find((key) => found[key]);
    if (first === "workLocationId") setMoreOpen(true);
    if (first) requestAnimationFrame(() => document.getElementById(`invite-${first}`)?.focus());
  };

  const positions = (master.data?.positions ?? []).filter(
    (p) => p.departmentId === form.departmentId,
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const found: Partial<Record<FieldKey, string>> = {};
    for (const [key, message] of REQUIRED) if (!form[key].trim()) found[key] = message;
    if (form.personalEmail.trim() && !/^\S+@\S+\.\S+$/.test(form.personalEmail.trim()))
      found.personalEmail = "Email pribadi tidak valid.";
    if (!form.positionId && !form.departmentId) found.departmentId = "Pilih unit organisasi.";
    if (Object.keys(found).length > 0) {
      setErrors(found);
      focusFirst(found);
      return;
    }
    try {
      const result = await invite.mutateAsync({
        fullName: form.fullName.trim(),
        personalEmail: form.personalEmail.trim().toLowerCase(),
        companyId: form.companyId,
        employmentStatusId: form.employmentStatusId,
        positionId: form.positionId,
        joinDate: form.joinDate,
        workLocationId: form.workLocationId || null,
        ...(form.employeeNumber.trim() ? { employeeNumber: form.employeeNumber.trim() } : {}),
      });
      toast.success(`${form.fullName.trim()} diundang (NIP ${result.employeeNumber}).`, {
        description: INVITATION_TOAST[result.invitation],
      });
      close(false);
    } catch (error) {
      const fromApi = fieldErrorsOf(error);
      if (Object.keys(fromApi).length > 0) {
        setErrors(fromApi);
        focusFirst(fromApi);
      }
      setFormError(errorMessage(error));
    }
  };

  const field = (key: FieldKey) => ({
    id: `invite-${key}`,
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `invite-${key}-error` : undefined,
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      {/* Footer selalu terlihat: hanya isi dialog yang bergulir. */}
      <DialogContent className="flex max-h-[92dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Undang karyawan baru lewat email</DialogTitle>
          <DialogDescription>
            Calon menerima email untuk mengatur kata sandi lalu mengisi data dirinya dan memeriksa
            data kerja di bawah. Ia tampil di Data Karyawan setelah datanya disetujui.
          </DialogDescription>
        </DialogHeader>
        <form
          id="invite-email-form"
          onSubmit={submit}
          noValidate
          className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-1"
        >
          {formError ? (
            <p role="alert" className="text-destructive text-sm">
              {formError}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nama lengkap" error={errors.fullName} htmlFor="invite-fullName">
              <Input
                {...field("fullName")}
                autoComplete="off"
                value={form.fullName}
                onChange={(e) => set({ fullName: e.target.value })}
              />
            </Field>
            <Field
              label="Email pribadi"
              error={errors.personalEmail}
              htmlFor="invite-personalEmail"
            >
              <Input
                {...field("personalEmail")}
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder="nama@gmail.com"
                value={form.personalEmail}
                onChange={(e) => set({ personalEmail: e.target.value })}
              />
            </Field>
            <Field label="Perusahaan" error={errors.companyId} htmlFor="invite-companyId">
              <FormSelect
                {...field("companyId")}
                value={form.companyId}
                onChange={(v) => set({ companyId: v })}
                placeholder="Pilih perusahaan"
                invalid={Boolean(errors.companyId)}
                options={scope.companies.map((c) => ({ value: c.id, label: c.code, hint: c.name }))}
              />
            </Field>
            <Field
              label="Status kepegawaian"
              error={errors.employmentStatusId}
              htmlFor="invite-employmentStatusId"
            >
              <FormSelect
                {...field("employmentStatusId")}
                value={form.employmentStatusId}
                onChange={(v) => set({ employmentStatusId: v })}
                placeholder="Pilih status"
                invalid={Boolean(errors.employmentStatusId)}
                options={(master.data?.employmentStatuses ?? []).map((s) => ({
                  value: s.id,
                  label: s.name,
                }))}
              />
            </Field>
            <Field
              label="Unit organisasi"
              error={errors.departmentId}
              htmlFor="invite-departmentId"
            >
              <FormSelect
                {...field("departmentId")}
                value={form.departmentId}
                onChange={(v) => set({ departmentId: v, positionId: "" })}
                placeholder="Pilih unit"
                invalid={Boolean(errors.departmentId)}
                options={(master.data?.departments ?? []).map((d) => ({
                  value: d.id,
                  label: d.name,
                  hint: ORG_UNIT_TYPE_LABELS[d.unitType],
                }))}
              />
            </Field>
            <Field label="Jabatan" error={errors.positionId} htmlFor="invite-positionId">
              <FormSelect
                {...field("positionId")}
                value={form.positionId}
                onChange={(v) => set({ positionId: v })}
                placeholder={form.departmentId ? "Pilih jabatan" : "Pilih unit dulu"}
                disabled={!form.departmentId}
                invalid={Boolean(errors.positionId)}
                options={positions.map((p) => ({ value: p.id, label: p.name }))}
              />
            </Field>
            <Field label="Tanggal masuk" error={errors.joinDate} htmlFor="invite-joinDate">
              <Input
                {...field("joinDate")}
                type="date"
                value={form.joinDate}
                onChange={(e) => set({ joinDate: e.target.value })}
              />
            </Field>
            <Field
              label="NIP"
              optional="kosongkan untuk usulan otomatis"
              error={errors.employeeNumber}
              htmlFor="invite-employeeNumber"
            >
              <Input
                {...field("employeeNumber")}
                autoComplete="off"
                placeholder="Otomatis"
                value={form.employeeNumber}
                onChange={(e) => set({ employeeNumber: e.target.value })}
              />
            </Field>
          </div>
          <div className="rounded-lg border">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
            >
              Data kerja lain (opsional)
              <ChevronDown
                className={cn("size-4 transition-transform", moreOpen && "rotate-180")}
              />
            </button>
            {moreOpen ? (
              <div className="grid gap-4 border-t p-3 sm:grid-cols-2">
                <Field
                  label="Lokasi kerja"
                  optional="opsional"
                  error={errors.workLocationId}
                  htmlFor="invite-workLocationId"
                >
                  <FormSelect
                    {...field("workLocationId")}
                    value={form.workLocationId}
                    onChange={(v) => set({ workLocationId: v })}
                    placeholder="Pilih lokasi"
                    noneLabel="Tidak diisi"
                    options={(master.data?.workLocations ?? []).map((l) => ({
                      value: l.id,
                      label: l.name,
                    }))}
                  />
                </Field>
                <p className="text-muted-foreground text-xs sm:self-end">
                  Atasan, grade, dan homebase bisa dilengkapi saat Anda menyetujui datanya.
                </p>
              </div>
            ) : null}
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => close(false)}>
            Batal
          </Button>
          <Button
            type="submit"
            form="invite-email-form"
            variant="brand"
            disabled={invite.isPending}
          >
            {invite.isPending ? "Mengundang…" : "Undang"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  htmlFor,
  error,
  optional,
  children,
}: {
  label: string;
  htmlFor: string;
  error: string | undefined;
  optional?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>
        {label}
        {optional ? <span className="text-muted-foreground font-normal"> ({optional})</span> : null}
      </Label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const API_FIELDS: Record<string, FieldKey> = {
  fullName: "fullName",
  personalEmail: "personalEmail",
  companyId: "companyId",
  employmentStatusId: "employmentStatusId",
  positionId: "positionId",
  joinDate: "joinDate",
  employeeNumber: "employeeNumber",
  workLocationId: "workLocationId",
};

/** Detail 400/422 API (`details[].path`) → pesan per field dialog. */
function fieldErrorsOf(error: unknown): Partial<Record<FieldKey, string>> {
  if (!(error instanceof ApiError) || !error.details?.length) return {};
  const found: Partial<Record<FieldKey, string>> = {};
  for (const item of error.details) {
    const detail = item as { path?: unknown; message?: unknown };
    const key = typeof detail.path === "string" ? API_FIELDS[detail.path] : undefined;
    if (key && typeof detail.message === "string" && !found[key]) found[key] = detail.message;
  }
  return found;
}
