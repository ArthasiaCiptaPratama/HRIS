import { linkJoinDateRange, onboardingLinkRegisterSchema } from "@hris/shared";
import { useState } from "react";
import { useParams } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthCard } from "@/features/auth/pages/login-page";
import { ApiError } from "@/lib/api-client";
import { errorMessage, fieldErrors } from "@/lib/errors";
import { usePublicOnboardingLink, useRegisterViaLink } from "../api";

type Form = {
  fullName: string;
  personalEmail: string;
  phoneNumber: string;
  joinDate: string;
  consent: boolean;
  website: string;
};
type Key = keyof Form;
const EMPTY: Form = {
  fullName: "",
  personalEmail: "",
  phoneNumber: "",
  joinDate: "",
  consent: false,
  website: "",
};
const labels: Record<Key, string> = {
  fullName: "Nama lengkap (sesuai KTP)",
  personalEmail: "Email pribadi",
  phoneNumber: "No. HP",
  joinDate: "Tanggal masuk",
  consent: "Persetujuan",
  website: "Situs web",
};
const invalidMessage =
  "Link pendaftaran ini tidak berlaku. Hubungi HR untuk mendapatkan link baru.";

export function PublicOnboardingLinkPage() {
  const token = useParams().token ?? "";
  const info = usePublicOnboardingLink(token);
  const register = useRegisterViaLink(token);
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [submitError, setSubmitError] = useState("");
  const set = (key: Key, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));
  const invalid = info.error instanceof ApiError && [404, 410].includes(info.error.status);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = onboardingLinkRegisterSchema.safeParse({
      ...form,
      joinDate: form.joinDate || info.data?.defaultJoinDate || "",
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
    setSubmitError("");
    try {
      await register.mutateAsync(parsed.data);
    } catch (error) {
      if (error instanceof ApiError && [404, 410].includes(error.status)) await info.refetch();
      else if (error instanceof ApiError && error.status === 429)
        setSubmitError("Terlalu sering, coba lagi nanti.");
      else {
        const fields = fieldErrors(error, Object.keys(labels) as Key[]);
        setErrors(fields);
        // Galat tanpa field yang dikenali (500, jaringan) tetap terlihat.
        if (Object.keys(fields).length === 0) setSubmitError(errorMessage(error));
      }
    }
  };
  if (info.isLoading)
    return (
      <AuthCard title="Daftar calon karyawan">
        <p>Memuat informasi link…</p>
      </AuthCard>
    );
  if (invalid || info.isError)
    return (
      <AuthCard title="Link tidak berlaku">
        <p>{invalid ? invalidMessage : errorMessage(info.error)}</p>
      </AuthCard>
    );
  if (register.isSuccess)
    return (
      <AuthCard title="Cek email Anda">
        <p>
          Bila data benar, tautan aktivasi dikirim ke email Anda. Bisa tiba hingga 1 jam. Buka
          tautan itu untuk membuat password.
        </p>
      </AuthCard>
    );
  const data = info.data;
  if (!data)
    return (
      <AuthCard title="Link tidak berlaku">
        <p>{invalidMessage}</p>
      </AuthCard>
    );
  const values = { ...form, joinDate: form.joinDate || data.defaultJoinDate || "" };
  return (
    <AuthCard
      title="Daftar calon karyawan"
      description={`${data.companyName} · ${data.employmentStatusName}`}
    >
      <form className="space-y-4" onSubmit={(event) => void submit(event)} noValidate>
        {submitError && (
          <Alert variant="destructive">
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        )}
        {(["fullName", "personalEmail", "phoneNumber", "joinDate"] as const).map((key) => (
          <div className="space-y-1.5" key={key}>
            <Label htmlFor={`register-${key}`}>{labels[key]}</Label>
            <Input
              id={`register-${key}`}
              type={key === "personalEmail" ? "email" : key === "joinDate" ? "date" : "text"}
              autoComplete={
                key === "personalEmail"
                  ? "email"
                  : key === "phoneNumber"
                    ? "tel"
                    : key === "fullName"
                      ? "name"
                      : "off"
              }
              inputMode={key === "phoneNumber" ? "tel" : undefined}
              {...(key === "joinDate" ? linkJoinDateRange() : {})}
              value={values[key]}
              onChange={(event) => set(key, event.target.value)}
              aria-invalid={Boolean(errors[key])}
            />
            {errors[key] && <p className="text-destructive text-xs">{errors[key]}</p>}
          </div>
        ))}
        <div className="flex items-start gap-2">
          <input
            id="register-consent"
            type="checkbox"
            checked={form.consent}
            onChange={(event) => set("consent", event.target.checked)}
            className="mt-1 size-4"
            aria-invalid={Boolean(errors.consent)}
          />
          <Label htmlFor="register-consent">
            Saya setuju data ini diproses PT untuk penerimaan karyawan.
          </Label>
        </div>
        {errors.consent && <p className="text-destructive text-xs">{errors.consent}</p>}
        <div className="sr-only" aria-hidden="true">
          <Label htmlFor="register-website">Situs web</Label>
          <Input
            id="register-website"
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={(event) => set("website", event.target.value)}
          />
        </div>
        <Button className="w-full" type="submit" disabled={register.isPending}>
          {register.isPending ? "Mengirim…" : "Daftar"}
        </Button>
      </form>
    </AuthCard>
  );
}
