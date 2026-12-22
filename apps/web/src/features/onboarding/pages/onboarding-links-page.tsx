import {
  jakartaToday,
  ONBOARDING_LINK_MAX_DAYS,
  ONBOARDING_LINK_MAX_REGISTRATIONS,
  ONBOARDING_LINK_STATE_LABELS,
  onboardingLinkCreateSchema,
  shiftIsoDate,
} from "@hris/shared";
import { Check, Copy, Link2, Plus, TriangleAlert, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FormSelect } from "@/components/form-select";
import { LazySelect } from "@/components/lazy-select";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { FormField } from "@/features/employee/components/employee-work-fields";
import { errorMessage, fieldErrors } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useCloseOnboardingLink, useCreateOnboardingLink, useOnboardingLinks } from "../api";
import { companyPositionOptions } from "../position-options";

type Form = {
  name: string;
  companyId: string;
  employmentStatusId: string;
  positionId: string;
  defaultJoinDate: string;
  maxRegistrations: string;
  expiresOn: string;
};
type Key = keyof Form;
const datePlusDays = (days: number) => shiftIsoDate(jakartaToday(), days);
const EMPTY = (): Form => ({
  name: "",
  companyId: "",
  employmentStatusId: "",
  positionId: "",
  defaultJoinDate: "",
  maxRegistrations: "50",
  expiresOn: datePlusDays(30),
});
const LABELS: Record<Key, string> = {
  name: "Nama link",
  companyId: "Perusahaan",
  employmentStatusId: "Status kepegawaian",
  positionId: "Jabatan awal",
  defaultJoinDate: "Tanggal masuk bawaan",
  maxRegistrations: "Batas pendaftar",
  expiresOn: "Berlaku sampai",
};
// `expiresAt` = 00.00 WIB sesudah hari terakhir berlaku → tampilkan hari terakhirnya.
const lastValidDay = (expiresAt: string) =>
  formatDate(new Date(Date.parse(expiresAt) - 1).toISOString());

export function OnboardingLinksPage() {
  const list = useOnboardingLinks();
  const master = useMasterData();
  const scope = useCompanyScope();
  const create = useCreateOnboardingLink();
  const close = useCloseOnboardingLink();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [formError, setFormError] = useState("");
  const [createdUrl, setCreatedUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [closeTarget, setCloseTarget] = useState<{ id: string; name: string } | null>(null);
  const set = (key: Key, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const positionOptions = useMemo(
    () => companyPositionOptions(master.data, form.companyId),
    [master.data, form.companyId],
  );
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = onboardingLinkCreateSchema.safeParse({
      ...form,
      defaultJoinDate: form.defaultJoinDate || undefined,
      maxRegistrations: Number(form.maxRegistrations),
    });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
        ) as Partial<Record<Key, string>>,
      );
      return;
    }
    setErrors({});
    setFormError("");
    try {
      setCreatedUrl((await create.mutateAsync(parsed.data)).url);
    } catch (error) {
      setErrors(fieldErrors(error, Object.keys(LABELS) as Key[]));
      setFormError(errorMessage(error));
    }
  };
  const openCreate = () => {
    setForm(EMPTY());
    setErrors({});
    setFormError("");
    setCreatedUrl("");
    setCopied(false);
    setOpen(true);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
      toast.success("Link disalin");
    } catch {
      toast.error("Gagal menyalin; pilih teks URL lalu salin manual.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Link pendaftaran"
        description="Buat dan kelola link pendaftaran calon karyawan."
        actions={
          <Button onClick={openCreate}>
            <Plus />
            Buat link
          </Button>
        }
      />
      {list.isLoading ? (
        <p className="text-muted-foreground">Memuat link…</p>
      ) : list.isError ? (
        <p role="alert" className="text-destructive">
          {errorMessage(list.error)}
        </p>
      ) : list.data?.length ? (
        <div className="grid gap-3">
          {list.data.map((item) => (
            <section key={item.id} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">{item.name}</h2>
                  <p className="text-muted-foreground text-sm">
                    {item.companyName} · {item.employmentStatusName} · {item.positionName}
                  </p>
                  <p className="mt-2 text-sm">
                    Terpakai {item.registrationCount}/{item.maxRegistrations} · Berlaku s.d.{" "}
                    {lastValidDay(item.expiresAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={item.state === "ACTIVE" ? "success" : "muted"}>
                    {ONBOARDING_LINK_STATE_LABELS[item.state]}
                  </Badge>
                  {(item.state === "ACTIVE" || item.state === "FULL") && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCloseTarget({ id: item.id, name: item.name })}
                    >
                      <X />
                      Tutup
                    </Button>
                  )}
                </div>
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <Link2 className="mx-auto mb-2 size-6 text-muted-foreground" />
          <p>Belum ada link pendaftaran. Buat link untuk menerima pendaftar.</p>
          <Button className="mt-4" onClick={openCreate}>
            Buat link
          </Button>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {createdUrl ? "Link berhasil dibuat" : "Buat link pendaftaran"}
            </DialogTitle>
            <DialogDescription>
              {createdUrl
                ? "Bagikan URL ini ke calon karyawan."
                : "Tentukan perusahaan, status, jabatan, kuota, dan masa berlaku link."}
            </DialogDescription>
          </DialogHeader>
          {createdUrl ? (
            <div className="space-y-3">
              <Label htmlFor="created-url">URL link</Label>
              <div className="flex gap-2">
                <Input
                  id="created-url"
                  readOnly
                  value={createdUrl}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button type="button" variant="outline" onClick={() => void copy()}>
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {copied ? "Tersalin" : "Salin"}
                </Button>
              </div>
              <Alert>
                <TriangleAlert aria-hidden />
                <AlertDescription>
                  URL hanya ditampilkan sekali dan tidak bisa dibuka lagi dari daftar. Bila hilang,
                  tutup link ini lalu buat yang baru.
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            <form
              id="onboarding-link-form"
              onSubmit={(event) => void submit(event)}
              noValidate
              className="space-y-4"
            >
              {formError && (
                <p role="alert" className="text-destructive text-sm">
                  {formError}
                </p>
              )}
              <FormField htmlFor="link-name" label={LABELS.name} error={errors.name}>
                <Input
                  id="link-name"
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                />
              </FormField>
              <FormField htmlFor="link-company" label={LABELS.companyId} error={errors.companyId}>
                <FormSelect
                  id="link-company"
                  value={form.companyId}
                  onChange={(v) => setForm((f) => ({ ...f, companyId: v, positionId: "" }))}
                  placeholder="Pilih perusahaan"
                  options={scope.companies.map((c) => ({ value: c.id, label: c.name }))}
                />
              </FormField>
              <FormField
                htmlFor="link-status"
                label={LABELS.employmentStatusId}
                error={errors.employmentStatusId}
              >
                <FormSelect
                  id="link-status"
                  value={form.employmentStatusId}
                  onChange={(v) => set("employmentStatusId", v)}
                  placeholder="Pilih status"
                  options={(master.data?.employmentStatuses ?? []).map((s) => ({
                    value: s.id,
                    label: s.name,
                  }))}
                />
              </FormField>
              <FormField
                htmlFor="link-position"
                label={LABELS.positionId}
                error={errors.positionId}
                hint="Isian awal; calon bisa menggantinya di langkah Kepegawaian."
              >
                <LazySelect
                  id="link-position"
                  value={form.positionId}
                  onChange={(v) => set("positionId", v)}
                  placeholder={form.companyId ? "Pilih jabatan" : "Pilih perusahaan dulu"}
                  options={positionOptions}
                  searchable
                />
              </FormField>
              {(["defaultJoinDate", "maxRegistrations", "expiresOn"] as const).map((key) => (
                <FormField
                  key={key}
                  htmlFor={`link-${key}`}
                  label={LABELS[key]}
                  error={errors[key]}
                  optional={key === "defaultJoinDate"}
                >
                  <Input
                    id={`link-${key}`}
                    type={key === "maxRegistrations" ? "number" : "date"}
                    min={key === "maxRegistrations" ? 1 : undefined}
                    max={
                      key === "maxRegistrations"
                        ? ONBOARDING_LINK_MAX_REGISTRATIONS
                        : key === "expiresOn"
                          ? datePlusDays(ONBOARDING_LINK_MAX_DAYS)
                          : undefined
                    }
                    value={form[key]}
                    onChange={(e) => set(key, e.target.value)}
                  />
                </FormField>
              ))}
            </form>
          )}
          {!createdUrl && (
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Batal
              </Button>
              <Button type="submit" form="onboarding-link-form" disabled={create.isPending}>
                {create.isPending ? "Membuat…" : "Buat link"}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={closeTarget !== null} onOpenChange={(value) => !value && setCloseTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tutup link pendaftaran?</DialogTitle>
            <DialogDescription>
              {closeTarget?.name}. Link tidak bisa dibuka lagi; buat link baru bila perlu.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseTarget(null)}>
              Batal
            </Button>
            <Button
              variant="destructive"
              disabled={close.isPending}
              onClick={async () => {
                if (!closeTarget) return;
                try {
                  await close.mutateAsync(closeTarget.id);
                  setCloseTarget(null);
                } catch (error) {
                  toast.error(errorMessage(error));
                }
              }}
            >
              Tutup link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
