import {
  APPRAISAL_SEMESTERS,
  type AppraisalSemester,
  SEMESTER_LABELS,
  TEMPLATE_CODES,
  TEMPLATES,
  type TemplateCode,
} from "@hris/shared";
import { UserRoundSearch } from "lucide-react";
import { type ReactNode, useId } from "react";
import { FormSelect } from "@/components/form-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const SEMESTER_OPTIONS = APPRAISAL_SEMESTERS.map((value) => ({
  value,
  label: SEMESTER_LABELS[value],
}));
export const TEMPLATE_OPTIONS = TEMPLATE_CODES.map((value) => ({
  value,
  label: TEMPLATES[value].label,
}));

export const YEARS = Array.from({ length: 6 }, (_, i) => String(new Date().getFullYear() + 1 - i));

export const validYear = (text: string) =>
  /^\d{4}$/.test(text) && Number(text) >= 2000 && Number(text) <= 2100;

export function Field({
  label,
  htmlFor,
  children,
  hint,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="bg-destructive/10 text-destructive rounded-lg p-3 text-sm">
      {children}
    </p>
  ) : null;
}

export function PeriodFields({
  semester,
  onSemester,
  year,
  onYear,
}: {
  semester: AppraisalSemester;
  onSemester: (value: AppraisalSemester) => void;
  year: string;
  onYear: (value: string) => void;
}) {
  const id = useId();
  return (
    <>
      <Field label="Semester" htmlFor={`${id}-semester`}>
        <FormSelect
          id={`${id}-semester`}
          value={semester}
          onChange={(value) => onSemester(value as AppraisalSemester)}
          options={SEMESTER_OPTIONS}
          placeholder="Pilih semester"
        />
      </Field>
      <Field label="Tahun" htmlFor={`${id}-year`}>
        <Input
          id={`${id}-year`}
          inputMode="numeric"
          maxLength={4}
          value={year}
          onChange={(event) => onYear(event.target.value)}
          aria-invalid={!validYear(year) || undefined}
        />
      </Field>
    </>
  );
}

export function TemplateField({
  value,
  onChange,
  hint,
}: {
  value: TemplateCode | "";
  onChange: (value: TemplateCode) => void;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <Field label="Templat penilaian" htmlFor={id} hint={hint}>
      <FormSelect
        id={id}
        value={value}
        onChange={(next) => onChange(next as TemplateCode)}
        options={TEMPLATE_OPTIONS}
        placeholder="Pilih templat"
      />
    </Field>
  );
}

/** Satu orang (karyawan/penilai/superior) + tombol pilih; pemanggil yang membuka daftar karyawan. */
export function PersonField({
  label,
  name,
  detail,
  onPick,
  onClear,
  clearLabel,
}: {
  label: string;
  name: string | null;
  detail?: ReactNode;
  onPick: () => void;
  onClear?: (() => void) | undefined;
  clearLabel?: string;
}) {
  return (
    <fieldset className="grid min-w-0 content-start gap-2">
      <legend className="mb-2 text-sm leading-none font-medium">{label}</legend>
      <div className="flex items-center gap-2">
        <div className="bg-muted/50 min-h-9 min-w-0 flex-1 rounded-md border px-3 py-1.5 text-sm">
          <span className={name ? "block truncate font-medium" : "text-muted-foreground"}>
            {name ?? "Belum dipilih"}
          </span>
          {detail ? <span className="text-muted-foreground block text-xs">{detail}</span> : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`${name ? "Ganti" : "Pilih"} ${label.toLowerCase()}`}
          onClick={onPick}
        >
          <UserRoundSearch aria-hidden /> {name ? "Ganti" : "Pilih"}
        </Button>
      </div>
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="text-muted-foreground hover:text-foreground w-fit text-xs underline underline-offset-2"
        >
          {clearLabel}
        </button>
      ) : null}
    </fieldset>
  );
}
