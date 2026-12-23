import {
  EXTERNAL_WORKER_TYPE_LABELS,
  EXTERNAL_WORKER_TYPES,
  type ExternalWorkerPersonal,
  type ExternalWorkerType,
  externalWorkerCreateSchema,
  externalWorkerDeactivateSchema,
  externalWorkerReactivateSchema,
  externalWorkerTransferSchema,
  externalWorkerUpdateSchema,
  GENDER_LABELS,
  GENDERS,
} from "@hris/shared";
import { cloneElement, type ReactElement, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import type { z } from "zod";
import { FormScreen } from "@/components/form-screen";
import { FormSelect } from "@/components/form-select";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useCompanyScope } from "../api";
import { todayIso } from "../labels";
import {
  type ExternalAction,
  type ExternalWorkerDetail,
  useExternalAction,
  useVendors,
} from "./api";

// EXT-D5: form tenaga Vendor/Outsourcing. Aturan isian dari skema shared yang sama dengan API.

type PersonalKey = keyof ExternalWorkerPersonal;
type FormKey =
  | PersonalKey
  | "type"
  | "companyId"
  | "vendorId"
  | "vendorName"
  | "fullName"
  | "jobTitle"
  | "joinDate"
  | "effectiveDate"
  | "reason"
  | "endDate"
  | "note";
type Values = Partial<Record<FormKey, string>>;
type FieldDef = [key: PersonalKey, label: string];

export const PERSONAL_SECTIONS: [title: string, fields: FieldDef[]][] = [
  [
    "Data pribadi",
    [
      ["nationalId", "NIK KTP"],
      ["gender", "Jenis kelamin"],
      ["birthPlace", "Tempat lahir"],
      ["birthDate", "Tanggal lahir"],
      ["phoneNumber", "No. HP"],
      ["email", "Email"],
    ],
  ],
  [
    "Alamat domisili",
    [
      ["domicileAddress", "Alamat domisili"],
      ["domicileVillage", "Kelurahan domisili"],
      ["domicileDistrict", "Kecamatan domisili"],
      ["domicileCity", "Kota/kabupaten domisili"],
      ["domicileProvince", "Provinsi domisili"],
    ],
  ],
  [
    "Alamat KTP",
    [
      ["ktpAddress", "Alamat KTP"],
      ["ktpVillage", "Kelurahan KTP"],
      ["ktpDistrict", "Kecamatan KTP"],
      ["ktpCity", "Kota/kabupaten KTP"],
      ["ktpProvince", "Provinsi KTP"],
    ],
  ],
  [
    "Kontak darurat",
    [
      ["emergencyContactName", "Nama kontak darurat"],
      ["emergencyContactRelationship", "Hubungan"],
      ["emergencyPhone", "No. HP darurat"],
    ],
  ],
];

const NEW_VENDOR = "NEW";
const TYPE_OPTIONS = EXTERNAL_WORKER_TYPES.map((value) => ({
  value,
  label: EXTERNAL_WORKER_TYPE_LABELS[value],
}));
const GENDER_OPTIONS = GENDERS.map((value) => ({ value, label: GENDER_LABELS[value] }));

function useForm(initial: Values) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: FormKey, value: string) => setValues((cur) => ({ ...cur, [key]: value }));
  /** Hasil valid, atau null setelah pesan per isian ditampilkan. */
  function validate<T extends z.ZodType>(schema: T, input: unknown): z.output<T> | null {
    const result = schema.safeParse(input);
    setErrors(
      Object.fromEntries(
        (result.error?.issues ?? []).toReversed().map((i) => [String(i.path[0]), i.message]),
      ),
    );
    return result.success ? result.data : null;
  }
  return { values, errors, set, validate };
}
type Form = ReturnType<typeof useForm>;

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string | undefined;
  required?: boolean;
  children: ReactElement<{ id?: string; "aria-invalid"?: boolean; "aria-describedby"?: string }>;
}) {
  const id = useId();
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {cloneElement(children, {
        id,
        ...(error ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {}),
      })}
      {error ? (
        <p id={`${id}-error`} className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TextField({
  form,
  name,
  label,
  required,
  inputMode,
}: {
  form: Form;
  name: FormKey;
  label: string;
  required?: boolean;
  inputMode?: "numeric" | "tel" | "email";
}) {
  return (
    <Field label={label} error={form.errors[name]} required={required ?? false}>
      <Input
        value={form.values[name] ?? ""}
        inputMode={inputMode}
        onChange={(e) => form.set(name, e.target.value)}
      />
    </Field>
  );
}

function DateField({
  form,
  name,
  label,
  required,
  years,
}: {
  form: Form;
  name: FormKey;
  label: string;
  required?: boolean;
  years?: [number, number];
}) {
  const error = form.errors[name];
  return (
    <Field label={label} error={error} required={required ?? false}>
      <DatePicker
        value={form.values[name] ?? ""}
        onChange={(v) => form.set(name, v)}
        invalid={Boolean(error)}
        {...(years ? { years } : {})}
      />
    </Field>
  );
}

const Grid = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-4 sm:grid-cols-2">{children}</div>
);

/** Jenis, PT, dan vendor: dipakai Tambah dan Pindahkan. */
function PlacementFields({ form }: { form: Form }) {
  const { companies } = useCompanyScope();
  const vendors = useVendors();
  return (
    <Grid>
      <Field label="Jenis" error={form.errors.type} required>
        <FormSelect
          value={form.values.type ?? ""}
          onChange={(v) => form.set("type", v)}
          placeholder="Pilih jenis"
          options={TYPE_OPTIONS}
        />
      </Field>
      <Field label="PT tempat bertugas" error={form.errors.companyId} required>
        <FormSelect
          value={form.values.companyId ?? ""}
          onChange={(v) => form.set("companyId", v)}
          placeholder="Pilih PT"
          options={companies.map((c) => ({ value: c.id, label: c.name, hint: c.code }))}
        />
      </Field>
      <Field label="Perusahaan vendor" error={form.errors.vendor} required>
        <FormSelect
          value={form.values.vendorId ?? ""}
          onChange={(v) => form.set("vendorId", v)}
          placeholder="Pilih perusahaan vendor"
          options={[
            { value: NEW_VENDOR, label: "+ Vendor baru" },
            ...(vendors.data ?? []).map((v) => ({ value: v.id, label: v.name })),
          ]}
        />
      </Field>
      {form.values.vendorId === NEW_VENDOR ? (
        <TextField form={form} name="vendorName" label="Nama vendor baru" required />
      ) : null}
    </Grid>
  );
}

const placementOf = ({ type, companyId, vendorId, vendorName }: Values) => ({
  type,
  companyId,
  vendor: vendorId === NEW_VENDOR ? { name: vendorName ?? "" } : { id: vendorId },
});

/** Pesan bawaan Zod untuk pilihan kosong tidak ramah → satu kalimat Indonesia. */
const withPlacementMessages = (form: Form): Form => ({
  ...form,
  errors: {
    ...form.errors,
    ...(form.errors.type ? { type: "Pilih jenis." } : {}),
    ...(form.errors.companyId ? { companyId: "Pilih PT tempat bertugas." } : {}),
    ...(form.errors.vendor ? { vendor: "Pilih vendor, atau isi nama vendor baru." } : {}),
    ...(form.errors.joinDate ? { joinDate: "Tanggal masuk wajib diisi." } : {}),
  },
});

function PersonalFields({ form }: { form: Form }) {
  return PERSONAL_SECTIONS.map(([title, fields]) => (
    <fieldset key={title} className="space-y-3">
      <legend className="text-sm font-semibold">{title}</legend>
      <Grid>
        {fields.map(([key, label]) =>
          key === "gender" ? (
            <Field key={key} label={label} error={form.errors[key]}>
              <FormSelect
                value={form.values.gender ?? ""}
                onChange={(v) => form.set("gender", v)}
                placeholder="Pilih jenis kelamin"
                noneLabel="Belum diisi"
                options={GENDER_OPTIONS}
              />
            </Field>
          ) : key === "birthDate" ? (
            <DateField
              key={key}
              form={form}
              name={key}
              label={label}
              years={[1940, new Date().getFullYear()]}
            />
          ) : (
            <TextField
              key={key}
              form={form}
              name={key}
              label={label}
              required={key === "nationalId"}
              {...(key === "nationalId"
                ? { inputMode: "numeric" as const }
                : key === "email"
                  ? { inputMode: "email" as const }
                  : key === "phoneNumber" || key === "emergencyPhone"
                    ? { inputMode: "tel" as const }
                    : {})}
            />
          ),
        )}
      </Grid>
    </fieldset>
  ));
}

function WorkFields({ form }: { form: Form }) {
  return (
    <Grid>
      <TextField form={form} name="fullName" label="Nama lengkap" required />
      <TextField form={form} name="jobTitle" label="Jabatan" required />
      <DateField form={form} name="joinDate" label="Tanggal masuk" required />
    </Grid>
  );
}

/** Kirim aksi; dialog ditutup hanya bila tersimpan. */
function useSubmit(onDone: (saved: ExternalWorkerDetail) => void, message: string) {
  const mutation = useExternalAction();
  const submit = async (input: ExternalAction) => {
    try {
      const saved = await mutation.mutateAsync(input);
      toast.success(message);
      onDone(saved);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return { submit, pending: mutation.isPending };
}

const PERSONAL_KEYS = PERSONAL_SECTIONS.flatMap(([, fields]) => fields.map(([key]) => key));
const orNull = (value: string | undefined) => value?.trim() || null;

export function CreateWorkerDialog({
  type,
  onClose,
}: {
  type?: ExternalWorkerType | undefined;
  onClose: () => void;
}) {
  const { companies, selectedId } = useCompanyScope();
  const form = useForm({
    type: type ?? "",
    companyId: selectedId ?? (companies.length === 1 ? companies[0]?.id : "") ?? "",
  });
  const { submit, pending } = useSubmit(onClose, "Tenaga eksternal tersimpan.");
  const shown = withPlacementMessages(form);
  return (
    <FormScreen
      open
      onClose={onClose}
      width="2xl"
      title="Tambah tenaga eksternal"
      description="Dicatat sebagai data saja: tidak mendapat akun, absensi, cuti, atau payroll."
      submitLabel="Simpan"
      pending={pending}
      bodyClassName="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        const { fullName = "", jobTitle = "", joinDate = "", nationalId = "" } = form.values;
        const body = form.validate(externalWorkerCreateSchema, {
          ...Object.fromEntries(PERSONAL_KEYS.map((key) => [key, orNull(form.values[key])])),
          ...placementOf(form.values),
          fullName,
          jobTitle,
          joinDate,
          nationalId,
        });
        if (body) void submit({ action: "create", body });
      }}
    >
      <PlacementFields form={shown} />
      <WorkFields form={shown} />
      <PersonalFields form={form} />
    </FormScreen>
  );
}

export type WorkerDialogProps = { worker: ExternalWorkerDetail; onClose: () => void };

export function EditWorkerDialog({ worker, onClose }: WorkerDialogProps) {
  const initial: Values = {
    fullName: worker.fullName,
    jobTitle: worker.jobTitle,
    joinDate: worker.joinDate,
    ...Object.fromEntries(PERSONAL_KEYS.map((key) => [key, worker.personal?.[key] ?? ""])),
  };
  const form = useForm(initial);
  const { submit, pending } = useSubmit(onClose, "Perubahan tersimpan.");
  return (
    <FormScreen
      open
      onClose={onClose}
      width="2xl"
      title={`Ubah data ${worker.fullName}`}
      description="Vendor, PT, dan jenis diubah lewat tombol Pindahkan."
      submitLabel="Simpan perubahan"
      pending={pending}
      bodyClassName="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        // Hanya yang berubah dikirim: isian yang tidak boleh dilihat akun ini tidak ikut terhapus.
        const changed = Object.entries(form.values).filter(
          ([key, value]) => value.trim() !== initial[key as FormKey],
        );
        if (changed.length === 0) return onClose();
        const required = ["fullName", "jobTitle", "joinDate", "nationalId"];
        const body = form.validate(
          externalWorkerUpdateSchema,
          Object.fromEntries(
            changed.map(([key, value]) => [key, required.includes(key) ? value : orNull(value)]),
          ),
        );
        if (body) void submit({ action: "update", id: worker.id, body });
      }}
    >
      <WorkFields form={form} />
      {worker.can.writePersonal ? (
        <>
          {worker.personal ? null : (
            <p className="text-muted-foreground text-sm">
              Akun Anda tidak bisa melihat data pribadi yang tersimpan. Isian yang dibiarkan kosong
              tidak diubah.
            </p>
          )}
          <PersonalFields form={form} />
        </>
      ) : null}
    </FormScreen>
  );
}

export function TransferWorkerDialog({ worker, onClose }: WorkerDialogProps) {
  const form = useForm({
    type: worker.type,
    companyId: worker.company.id,
    vendorId: worker.vendor.id,
    effectiveDate: todayIso(),
  });
  const { submit, pending } = useSubmit(onClose, "Penempatan baru tersimpan.");
  return (
    <FormScreen
      open
      onClose={onClose}
      title={`Pindahkan ${worker.fullName}`}
      description="Ganti jenis, PT, atau perusahaan vendor. Penempatan lama tetap tercatat."
      submitLabel="Pindahkan"
      pending={pending}
      bodyClassName="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const { effectiveDate = "", reason = "" } = form.values;
        const body = form.validate(externalWorkerTransferSchema, {
          ...placementOf(form.values),
          effectiveDate,
          reason,
        });
        if (body) void submit({ action: "transfer", id: worker.id, body });
      }}
    >
      <PlacementFields form={withPlacementMessages(form)} />
      <Grid>
        <DateField form={form} name="effectiveDate" label="Berlaku mulai" required />
        <TextField form={form} name="reason" label="Alasan" required />
      </Grid>
    </FormScreen>
  );
}

export function DeactivateWorkerDialog({ worker, onClose }: WorkerDialogProps) {
  const form = useForm({});
  const { submit, pending } = useSubmit(onClose, `${worker.fullName} dinonaktifkan.`);
  return (
    <FormScreen
      open
      onClose={onClose}
      title={`Nonaktifkan ${worker.fullName}?`}
      description="Datanya tetap tersimpan dan bisa diaktifkan kembali."
      submitLabel="Nonaktifkan"
      pending={pending}
      bodyClassName="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const { endDate = "", note } = form.values;
        const body = form.validate(externalWorkerDeactivateSchema, { endDate, note });
        if (body) void submit({ action: "deactivate", id: worker.id, body });
      }}
    >
      <DateField form={form} name="endDate" label="Tanggal selesai" required />
      <TextField form={form} name="note" label="Catatan (opsional)" />
    </FormScreen>
  );
}

export function ReactivateWorkerDialog({ worker, onClose }: WorkerDialogProps) {
  const form = useForm({});
  const { submit, pending } = useSubmit(onClose, `${worker.fullName} aktif kembali.`);
  return (
    <FormScreen
      open
      onClose={onClose}
      title={`Aktifkan kembali ${worker.fullName}?`}
      description={`Tanggal selesai ${formatDate(worker.endDate)} dihapus; vendor dan PT tetap sama.`}
      submitLabel="Aktifkan kembali"
      pending={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const body = form.validate(externalWorkerReactivateSchema, { note: form.values.note });
        if (body) void submit({ action: "reactivate", id: worker.id, body });
      }}
    >
      <TextField form={form} name="note" label="Catatan (opsional)" />
    </FormScreen>
  );
}
