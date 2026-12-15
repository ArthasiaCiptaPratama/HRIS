import { GENDER_LABELS, ORG_UNIT_TYPE_LABELS } from "@hris/shared";
import { Info } from "lucide-react";
import { type ReactNode, useEffect, useMemo } from "react";
import { Controller, type UseFormReturn } from "react-hook-form";
import { FormSelect } from "@/components/form-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOrgPosts } from "@/features/organization/api";
import { cn } from "@/lib/utils";
import { type EmployeeWriteBody, useCompanyScope, useManagerOptions, useMasterData } from "../api";
import { todayIso } from "../labels";
import type { EmployeeDetail, EmployeeForm } from "../schemas";

// Field data kerja karyawan (identitas, penempatan, kontak kerja) — dipakai dialog Ubah data karyawan
// dan langkah pertama Tambah karyawan bertahap (EMP-D2).

export const EMPTY_EMPLOYEE_FORM: EmployeeForm = {
  employeeNumber: "",
  fullName: "",
  workEmail: "",
  phoneNumber: "",
  emergencyPhone: "",
  emergencyContactName: "",
  emergencyContactRelationship: "",
  gender: "",
  joinDate: todayIso(),
  companyId: "",
  employmentStatusId: "",
  departmentId: "",
  positionId: "",
  workLocationId: "",
  homebaseId: "",
  homebaseEffectiveFrom: "",
  homebaseDecreeNumber: "",
  managerId: "",
  orgPostId: "",
  managerManual: false,
};

const orNull = (value: string) => (value.trim() === "" ? null : value.trim());

/**
 * Nilai form → body API (POST/PATCH /employees). EMP-D6: `homebaseId` hanya dikirim saat tambah
 * (`create`); PATCH tidak menerimanya — homebase baru dari Ubah data dikirim ke riwayat homebase
 * (`homebaseChangeFromForm`). Ubah data (`initialOrgPostId`): pos yang tidak diganti tidak dikirim, jadi
 * PATCH tidak mengubahnya (server tetap melepas pos bila jabatan/PT diganti, D-052).
 */
export function toEmployeeWriteBody(
  values: EmployeeForm,
  options: { create?: boolean; initialOrgPostId?: string } = {},
): EmployeeWriteBody {
  const placed = values.orgPostId !== "";
  const postUnchanged =
    options.initialOrgPostId !== undefined && values.orgPostId === options.initialOrgPostId;
  return {
    ...(options.create && values.homebaseId ? { homebaseId: values.homebaseId } : {}),
    employeeNumber: orNull(values.employeeNumber),
    fullName: values.fullName.trim(),
    workEmail: orNull(values.workEmail),
    phoneNumber: orNull(values.phoneNumber),
    emergencyPhone: orNull(values.emergencyPhone),
    emergencyContactName: orNull(values.emergencyContactName),
    emergencyContactRelationship: orNull(values.emergencyContactRelationship),
    gender: values.gender === "" ? null : values.gender,
    joinDate: values.joinDate,
    companyId: values.companyId,
    positionId: values.positionId,
    workLocationId: orNull(values.workLocationId),
    ...(postUnchanged ? {} : { orgPostId: orNull(values.orgPostId) }),
    // D-053: dengan pos & mode otomatis, atasan dihitung server dari pos.
    ...(placed && !values.managerManual
      ? { managerOverride: false }
      : { managerId: orNull(values.managerId), ...(placed ? { managerOverride: true } : {}) }),
  };
}

/** EMP-D6: Ubah data mengganti homebase → perlu baris riwayat baru (berlaku mulai + no. SK). */
export function homebaseChangeFromForm(
  employee: EmployeeDetail | null | undefined,
  homebaseId: string,
): boolean {
  return Boolean(employee && homebaseId && homebaseId !== (employee.homebase?.id ?? ""));
}

export function EmployeeWorkFields({
  form,
  employee,
  enabled = true,
  showEmergency = true,
}: {
  form: UseFormReturn<EmployeeForm>;
  /** Ada = mode ubah (status lewat menu Ubah Status, nilai lama yang diarsipkan tetap tampil). */
  employee?: EmployeeDetail | null;
  /** Muat pilihan atasan hanya saat form terlihat. */
  enabled?: boolean;
  /** Tambah bertahap: kontak darurat punya langkah sendiri. */
  showEmergency?: boolean;
}) {
  const editing = Boolean(employee);
  const master = useMasterData();
  const scope = useCompanyScope();
  const managers = useManagerOptions(enabled);
  // D-051: pilihan pos jabatan (SA/HR); difilter per jabatan & PT di bawah.
  const posts = useOrgPosts("active", "", "");
  const { register, control, watch, setValue, formState } = form;
  const errors = formState.errors;

  const departmentId = watch("departmentId");
  const positions = useMemo(
    () => (master.data?.positions ?? []).filter((p) => p.departmentId === departmentId),
    [master.data, departmentId],
  );

  const positionId = watch("positionId");
  const companyId = watch("companyId");
  const orgPostId = watch("orgPostId");
  const managerManual = watch("managerManual");
  const managerId = watch("managerId");
  const selectedManager = managers.data?.find((manager) => manager.id === managerId);
  const postOptions = useMemo(
    () =>
      (posts.data ?? []).filter(
        (p) => p.positionId === positionId && (p.companyId === null || p.companyId === companyId),
      ),
    [posts.data, positionId, companyId],
  );
  // Ubah data: pos karyawan sekarang bisa tidak cocok dengan jabatannya (data lama/tidak konsisten, pos
  // diarsipkan). Selama jabatan & PT tidak diganti, pos itu dipertahankan dan tetap jadi pilihan — tidak
  // dikosongkan diam-diam (temuan staging 2026-12-15).
  const initialPostId = employee?.orgPostId ?? "";
  const placementChanged =
    editing &&
    (positionId !== (employee?.position.id ?? "") || companyId !== (employee?.company.id ?? ""));
  const keepInitialPost =
    initialPostId !== "" && !placementChanged && !postOptions.some((p) => p.id === initialPostId);
  const initialPost = (posts.data ?? []).find((p) => p.id === initialPostId);
  // Ganti jabatan/PT (atau tambah) → pos yang tidak cocok dilepas, dengan peringatan di bawah.
  useEffect(() => {
    const current = form.getValues("orgPostId");
    if (!current || !posts.data || postOptions.some((p) => p.id === current)) return;
    if (current === initialPostId && keepInitialPost) return;
    setValue("orgPostId", "");
  }, [postOptions, posts.data, form, setValue, initialPostId, keepInitialPost]);
  const keptPostSelected = keepInitialPost && orgPostId === initialPostId;
  const releasedPost = editing && initialPostId !== "" && placementChanged && orgPostId === "";
  const selectedPost = postOptions.find((p) => p.id === orgPostId);
  const postSelected = Boolean(selectedPost) || keptPostSelected;
  const postLabel = (p: { positionName: string; departmentName: string } | undefined) =>
    p ? `${p.positionName} · ${p.departmentName}` : "pos saat ini";
  const homebaseId = watch("homebaseId");
  const homebaseChanged = Boolean(employee) && homebaseChangeFromForm(employee, homebaseId);

  // D-049: nilai lama yang sudah diarsipkan tetap ditampilkan (tidak bisa dipilih untuk data lain).
  const keepCurrent = <O extends { value: string; label: string }>(
    options: O[],
    current: { id: string; name: string } | null | undefined,
  ): (O | { value: string; label: string })[] =>
    editing && current && !options.some((o) => o.value === current.id)
      ? [...options, { value: current.id, label: `${current.name} (diarsipkan)` }]
      : options;
  const statusOptions = (master.data?.employmentStatuses ?? []).map((s) => ({
    value: s.id,
    label: s.name,
  }));

  return (
    <div className="space-y-7">
      <FormSection title="Identitas">
        <FormField
          label="NIP (nomor induk pegawai)"
          error={errors.employeeNumber?.message}
          htmlFor="f-number"
        >
          <Input
            id="f-number"
            placeholder="ACP-2026-0022 (kosongkan bila belum ada)"
            className="font-mono"
            aria-invalid={Boolean(errors.employeeNumber)}
            {...register("employeeNumber")}
          />
        </FormField>
        <FormField label="Nama lengkap" error={errors.fullName?.message} htmlFor="f-name">
          <Input id="f-name" aria-invalid={Boolean(errors.fullName)} {...register("fullName")} />
        </FormField>
        <FormField label="Jenis kelamin" htmlFor="f-gender" optional>
          <Controller
            control={control}
            name="gender"
            render={({ field }) => (
              <FormSelect
                id="f-gender"
                value={field.value}
                onChange={field.onChange}
                placeholder="Pilih"
                noneLabel="Tidak diisi"
                options={(["MALE", "FEMALE"] as const).map((g) => ({
                  value: g,
                  label: GENDER_LABELS[g],
                }))}
              />
            )}
          />
        </FormField>
        <FormField label="Tanggal masuk" error={errors.joinDate?.message} htmlFor="f-join">
          <Input
            id="f-join"
            type="date"
            aria-invalid={Boolean(errors.joinDate)}
            {...register("joinDate")}
          />
        </FormField>
      </FormSection>

      <FormSection title="Penempatan">
        {scope.showCompany || !scope.companies.some((c) => c.id === watch("companyId")) ? (
          <FormField label="Perusahaan" error={errors.companyId?.message} htmlFor="f-company">
            <Controller
              control={control}
              name="companyId"
              render={({ field }) => (
                <FormSelect
                  id="f-company"
                  value={field.value}
                  onChange={field.onChange}
                  placeholder="Pilih perusahaan"
                  options={keepCurrent(
                    scope.companies.map((c) => ({
                      value: c.id,
                      label: c.code,
                      hint: c.name,
                    })),
                    employee ? { id: employee.company.id, name: employee.company.code } : null,
                  )}
                  invalid={Boolean(errors.companyId)}
                />
              )}
            />
          </FormField>
        ) : null}
        {editing ? (
          <div className="sm:col-span-2">
            <Alert>
              <Info />
              <AlertDescription>
                <p>
                  Status saat ini: <strong>{employee?.employmentStatus.name}</strong>. Ubah lewat
                  menu Ubah Status Karyawan.
                </p>
              </AlertDescription>
            </Alert>
          </div>
        ) : (
          <FormField
            label="Status kepegawaian"
            error={errors.employmentStatusId?.message}
            htmlFor="f-status"
          >
            <Controller
              control={control}
              name="employmentStatusId"
              render={({ field }) => (
                <FormSelect
                  id="f-status"
                  value={field.value}
                  onChange={field.onChange}
                  placeholder="Pilih status"
                  options={statusOptions}
                  invalid={Boolean(errors.employmentStatusId)}
                />
              )}
            />
          </FormField>
        )}
        <FormField label="Unit organisasi" error={errors.departmentId?.message} htmlFor="f-dept">
          <Controller
            control={control}
            name="departmentId"
            render={({ field }) => (
              <FormSelect
                id="f-dept"
                value={field.value}
                onChange={(value) => {
                  field.onChange(value);
                  setValue("positionId", "", { shouldValidate: false });
                }}
                placeholder="Pilih unit"
                options={keepCurrent(
                  (master.data?.departments ?? []).map((d) => ({
                    value: d.id,
                    label: d.name,
                    hint: ORG_UNIT_TYPE_LABELS[d.unitType],
                  })),
                  employee?.department,
                )}
                invalid={Boolean(errors.departmentId)}
              />
            )}
          />
        </FormField>
        <FormField label="Jabatan" error={errors.positionId?.message} htmlFor="f-position">
          <Controller
            control={control}
            name="positionId"
            render={({ field }) => (
              <FormSelect
                id="f-position"
                value={field.value}
                onChange={field.onChange}
                placeholder={departmentId ? "Pilih jabatan" : "Pilih unit dulu"}
                disabled={!departmentId}
                options={keepCurrent(
                  positions.map((p) => ({ value: p.id, label: p.name })),
                  employee && departmentId === employee.department?.id ? employee.position : null,
                )}
                invalid={Boolean(errors.positionId)}
              />
            )}
          />
        </FormField>
        <FormField
          label="Pos jabatan"
          htmlFor="f-post"
          optional
          hint={
            !positionId
              ? "Pilih jabatan dulu."
              : posts.isPending
                ? "Memuat pos…"
                : postOptions.length === 0
                  ? "Belum ada pos untuk jabatan ini (Master Data › Pos jabatan)."
                  : "Kursi di bagan organisasi; atasan bisa dihitung otomatis dari pos."
          }
        >
          <Controller
            control={control}
            name="orgPostId"
            render={({ field }) => (
              <FormSelect
                id="f-post"
                value={field.value}
                onChange={field.onChange}
                placeholder="Pilih pos"
                noneLabel="Belum ditempatkan"
                disabled={!positionId || (postOptions.length === 0 && !keepInitialPost)}
                options={[
                  ...(keepInitialPost
                    ? [
                        {
                          value: initialPostId,
                          label: `${postLabel(initialPost)} (pos saat ini)`,
                          hint: "tidak cocok dengan jabatan",
                        },
                      ]
                    : []),
                  ...postOptions.map((p) => {
                    const isCurrent = p.id === employee?.orgPostId;
                    const free = p.headcount - p.holderCount + (isCurrent ? 1 : 0);
                    return {
                      value: p.id,
                      label: `${p.positionName}${p.reportsToLabel ? ` → ${p.reportsToLabel.split(" · ")[0]}` : ""}`,
                      hint: free > 0 ? `${free} slot kosong` : "penuh",
                    };
                  }),
                ]}
              />
            )}
          />
          {keptPostSelected ? (
            <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
              Pos saat ini ({postLabel(initialPost)}) bukan milik jabatan karyawan. Pos tetap
              tersimpan seperti sekarang; pilih pos yang cocok atau "Belum ditempatkan" untuk
              melepasnya.
            </p>
          ) : null}
          {releasedPost ? (
            <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">
              Jabatan/perusahaan diganti: pos lama ({postLabel(initialPost)}) tidak cocok lagi dan
              akan dilepas saat disimpan. Pilih pos baru bila ada.
            </p>
          ) : null}
        </FormField>
        <FormField label="Lokasi kerja" htmlFor="f-location" optional>
          <Controller
            control={control}
            name="workLocationId"
            render={({ field }) => (
              <FormSelect
                id="f-location"
                value={field.value}
                onChange={field.onChange}
                placeholder="Pilih lokasi"
                noneLabel="Belum ditentukan"
                options={keepCurrent(
                  (master.data?.workLocations ?? []).map((l) => ({
                    value: l.id,
                    label: l.name,
                    ...(l.city ? { hint: l.city } : {}),
                  })),
                  employee?.workLocation,
                )}
              />
            )}
          />
        </FormField>
        {!employee || employee.access.manage ? (
          // EMP-D6: tambah = homebase awal; ubah data (SA/HR sesuai PT) = homebase baru berlaku per tanggal.
          <FormField
            label="Homebase (POH)"
            htmlFor="f-homebase"
            optional
            hint={
              editing
                ? "Kota/daerah asal rekrut. Mengganti homebase menambah riwayat baru (lihat tab Riwayat)."
                : "Kota/daerah asal rekrut; berlaku mulai tanggal masuk."
            }
          >
            <Controller
              control={control}
              name="homebaseId"
              render={({ field }) => (
                <FormSelect
                  id="f-homebase"
                  value={field.value}
                  onChange={field.onChange}
                  placeholder="Pilih homebase"
                  // Menghapus homebase yang sudah ada hanya lewat riwayat (tab Riwayat).
                  {...(employee?.homebase ? {} : { noneLabel: "Belum ditentukan" })}
                  options={keepCurrent(
                    (master.data?.homebases ?? []).map((h) => ({
                      value: h.id,
                      label: h.name,
                      ...(h.city ? { hint: h.city } : {}),
                    })),
                    employee?.homebase,
                  )}
                />
              )}
            />
          </FormField>
        ) : null}
        {homebaseChanged ? (
          <>
            <FormField
              label="Homebase berlaku mulai"
              htmlFor="f-homebase-from"
              error={errors.homebaseEffectiveFrom?.message}
              hint="Boleh mundur, tidak boleh di masa depan."
            >
              <Input
                id="f-homebase-from"
                type="date"
                max={todayIso()}
                aria-invalid={Boolean(errors.homebaseEffectiveFrom)}
                {...register("homebaseEffectiveFrom")}
              />
            </FormField>
            <FormField
              label="No. SK homebase"
              htmlFor="f-homebase-sk"
              optional
              error={errors.homebaseDecreeNumber?.message}
            >
              <Input
                id="f-homebase-sk"
                maxLength={60}
                aria-invalid={Boolean(errors.homebaseDecreeNumber)}
                {...register("homebaseDecreeNumber")}
              />
            </FormField>
          </>
        ) : null}
        {postSelected ? (
          <div className="sm:col-span-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-brand mt-0.5 size-4"
                checked={managerManual}
                onChange={(event) => setValue("managerManual", event.target.checked)}
              />
              <span>
                Atur atasan langsung secara manual
                <span className="text-muted-foreground block text-xs">
                  Tanpa centang: atasan = pemegang pos tepat di atasnya di bagan (ikut berubah
                  otomatis bila struktur berubah).
                </span>
              </span>
            </label>
          </div>
        ) : null}
        <FormField
          label="Atasan langsung"
          htmlFor="f-manager"
          optional
          hint={
            postSelected && !managerManual
              ? "Otomatis dari pos jabatan."
              : "Karyawan aktif mana pun."
          }
        >
          <Controller
            control={control}
            name="managerId"
            render={({ field }) => (
              <FormSelect
                id="f-manager"
                value={field.value}
                onChange={field.onChange}
                placeholder={managers.isPending ? "Memuat…" : "Pilih atasan"}
                noneLabel="Tanpa atasan"
                disabled={postSelected && !managerManual}
                options={(managers.data ?? [])
                  .filter((m) => m.id !== employee?.id)
                  .map((m) => ({ value: m.id, label: m.fullName, hint: m.position }))}
              />
            )}
          />
          {selectedManager?.hasActiveAccount === false && (!postSelected || managerManual) ? (
            <p
              role="alert"
              className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300"
            >
              Atasan ini belum punya akun aktif. Pengajuan bawahannya langsung diputus HR PT (tanpa
              langkah atasan) sampai atasan diundang.
            </p>
          ) : null}
        </FormField>
      </FormSection>

      <FormSection title="Kontak kerja">
        <FormField
          label="Email kantor"
          error={errors.workEmail?.message}
          htmlFor="f-email"
          optional
        >
          <Input
            id="f-email"
            type="email"
            autoComplete="off"
            placeholder="nama@arthasia.co.id"
            aria-invalid={Boolean(errors.workEmail)}
            {...register("workEmail")}
          />
        </FormField>
        <FormField label="No. HP" error={errors.phoneNumber?.message} htmlFor="f-phone" optional>
          <Input
            id="f-phone"
            inputMode="tel"
            className="font-mono"
            aria-invalid={Boolean(errors.phoneNumber)}
            {...register("phoneNumber")}
          />
        </FormField>
        {showEmergency ? (
          <>
            <FormField label="Nama kontak darurat" htmlFor="f-emergency-name" optional>
              <Input id="f-emergency-name" {...register("emergencyContactName")} />
            </FormField>
            <FormField label="Hubungan kontak darurat" htmlFor="f-emergency-rel" optional>
              <Input
                id="f-emergency-rel"
                placeholder="Mis. Istri, Ayah"
                {...register("emergencyContactRelationship")}
              />
            </FormField>
            <FormField
              label="No. telepon kontak darurat"
              error={errors.emergencyPhone?.message}
              htmlFor="f-emergency"
              optional
            >
              <Input
                id="f-emergency"
                inputMode="tel"
                className="font-mono"
                aria-invalid={Boolean(errors.emergencyPhone)}
                {...register("emergencyPhone")}
              />
            </FormField>
          </>
        ) : null}
      </FormSection>
    </div>
  );
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="text-muted-foreground mb-4 text-[11px] font-medium tracking-wider uppercase">
        {title}
      </legend>
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function FormField({
  label,
  htmlFor,
  error,
  hint,
  optional,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string | undefined;
  hint?: string;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid content-start gap-2", className)}>
      <Label htmlFor={htmlFor} className="text-[13px]">
        {label}
        {optional ? <span className="text-muted-foreground font-normal">(opsional)</span> : null}
      </Label>
      {children}
      {error ? (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-muted-foreground text-xs">{hint}</p>
      ) : null}
    </div>
  );
}
