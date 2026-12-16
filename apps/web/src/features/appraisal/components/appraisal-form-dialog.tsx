import {
  type AppraisalSemester,
  computeResult,
  currentPeriod,
  findDuplicate,
  missingCriteria,
  type Period,
  periodLabel,
  SCORE_VALUES,
  SEMESTER_LABELS,
  TEMPLATE_CODES,
  TEMPLATE_REVISION,
  TEMPLATES,
  type TemplateCode,
  templateFromGrade,
} from "@hris/shared";
import { Loader2, UserRoundSearch } from "lucide-react";
import { type ReactNode, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { useEmployee } from "@/features/employee/api";
import type { PickerEmployee } from "@/features/employee/components/employee-picker";
import type { Appraisal, Person } from "../storage";
import { PersonPickerDialog } from "./person-picker-dialog";
import { ResultPanel } from "./result-panel";

// Form tambah/ubah penilaian (PK-D3–D8). Penilai & superior mengikuti atasan langsung dari data HRIS
// sampai pengguna memilih orang lain lewat daftar karyawan.

type Employee = Appraisal["employee"] & { id: string };
type PickTarget = "employee" | "appraiser" | "superior" | null;

const SEMESTER_OPTIONS = (Object.keys(SEMESTER_LABELS) as AppraisalSemester[]).map((value) => ({
  value,
  label: SEMESTER_LABELS[value],
}));
const TEMPLATE_OPTIONS = TEMPLATE_CODES.map((code) => ({
  value: code,
  label: TEMPLATES[code].label,
}));

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function ReadOnly({ id, label, value }: { id: string; label: string; value: string | null }) {
  return (
    <Field label={label} htmlFor={id}>
      <Input id={id} value={value ?? "-"} readOnly className="bg-muted/50" />
    </Field>
  );
}

const toPerson = (row: PickerEmployee): Person => ({
  id: row.id,
  name: row.fullName,
  position: row.position.name,
});

export function AppraisalFormDialog({
  existing,
  records,
  onClose,
  onSave,
}: {
  /** null = tambah baru. */
  existing: Appraisal | null;
  records: readonly Appraisal[];
  onClose: () => void;
  onSave: (record: Appraisal) => void;
}) {
  const [employee, setEmployee] = useState<Employee | null>(
    existing ? { id: existing.employeeId, ...existing.employee } : null,
  );
  const [templateManual, setTemplateManual] = useState<TemplateCode | null>(
    existing?.templateCode ?? null,
  );
  const [period, setPeriod] = useState<Period>(existing?.period ?? currentPeriod());
  const [yearText, setYearText] = useState(String(period.year));
  // null = ikuti atasan dari HRIS; objek (atau {name:""}) = dipilih/tersimpan.
  const [appraiserPick, setAppraiserPick] = useState<Person | null>(existing?.appraiser ?? null);
  const [superiorPick, setSuperiorPick] = useState<Person | null>(existing?.superior ?? null);
  const [scores, setScores] = useState<Record<string, number>>(existing?.scores ?? {});
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [developmentAreas, setDevelopmentAreas] = useState(existing?.developmentAreas ?? "");
  const [picking, setPicking] = useState<PickTarget>(null);
  const [errors, setErrors] = useState<string[]>([]);

  // Rantai atasan dari data HRIS: karyawan → atasan (penilai) → atasan penilai (superior).
  const employeeQuery = useEmployee(employee && !appraiserPick ? employee.id : null);
  const defaultAppraiser = employeeQuery.data?.manager ?? null;
  const appraiserId = appraiserPick?.id ?? defaultAppraiser?.id ?? null;
  const appraiserQuery = useEmployee(appraiserId, "work", appraiserPick === null || !superiorPick);
  const defaultSuperior = appraiserQuery.data?.manager ?? null;
  const superiorId = superiorPick?.id ?? defaultSuperior?.id ?? null;
  const superiorQuery = useEmployee(superiorId, "work", superiorPick === null);

  const appraiser: Person | null =
    appraiserPick ??
    (defaultAppraiser
      ? {
          id: defaultAppraiser.id,
          name: defaultAppraiser.name,
          position: appraiserQuery.data?.position.name ?? null,
        }
      : null);
  const superior: Person | null =
    superiorPick ??
    (defaultSuperior
      ? {
          id: defaultSuperior.id,
          name: defaultSuperior.name,
          position: superiorQuery.data?.position.name ?? null,
        }
      : null);
  const resolvingChain =
    (employee !== null && !appraiserPick && employeeQuery.isPending) ||
    (appraiserId !== null && !superiorPick && appraiserQuery.isPending);

  const autoTemplate = templateFromGrade(employee?.grade);
  const templateCode: TemplateCode | null = templateManual ?? autoTemplate;
  const result = templateCode ? computeResult(templateCode, scores) : null;
  const missing = templateCode ? missingCriteria(templateCode, scores) : [];

  const year = Number(yearText);
  const yearValid = /^\d{4}$/.test(yearText) && year >= 2000 && year <= 2100;
  const candidatePeriod: Period = { semester: period.semester, year };
  const duplicate =
    employee && yearValid
      ? findDuplicate(records, { employeeId: employee.id, period: candidatePeriod }, existing?.id)
      : undefined;

  function pick(row: PickerEmployee) {
    if (picking === "employee") {
      setEmployee({
        id: row.id,
        name: row.fullName,
        position: row.position.name,
        grade: row.grade?.name ?? null,
        department: row.department?.name ?? null,
      });
      // Karyawan baru → penilai/superior kembali ke atasan dari HRIS; template ikut grade.
      setAppraiserPick(null);
      setSuperiorPick(null);
      setTemplateManual(null);
    } else if (picking === "appraiser") {
      setAppraiserPick(toPerson(row));
      setSuperiorPick(null);
    } else if (picking === "superior") {
      setSuperiorPick(toPerson(row));
    }
    setPicking(null);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const problems: string[] = [];
    if (!employee) problems.push("Pilih karyawan yang dinilai.");
    if (!templateCode) problems.push("Pilih templat penilaian (Grade 1&2 atau Grade 3).");
    if (!yearValid) problems.push("Tahun periode harus 4 digit (2000–2100).");
    if (duplicate && employee)
      problems.push(
        `Penilaian ${employee.name} untuk periode ${periodLabel(candidatePeriod)} sudah ada. Ubah penilaian yang sudah ada, atau pilih periode lain.`,
      );
    if (templateCode && missing.length > 0)
      problems.push(`Masih ada ${missing.length} kriteria yang belum dinilai.`);
    setErrors(problems);
    if (problems.length > 0 || !employee || !templateCode) return;

    const now = new Date().toISOString();
    const finalScores = Object.fromEntries(
      TEMPLATES[templateCode].criteria.map((c) => [c.code, scores[c.code] as number]),
    );
    onSave({
      id: existing?.id ?? crypto.randomUUID(),
      employeeId: employee.id,
      employee: {
        name: employee.name,
        position: employee.position,
        grade: employee.grade,
        department: employee.department,
      },
      templateCode,
      templateRevision: existing?.templateRevision ?? TEMPLATE_REVISION,
      period: candidatePeriod,
      scores: finalScores,
      appraiser,
      superior,
      notes: notes.trim(),
      developmentAreas: developmentAreas.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  const personRow = (
    label: string,
    person: Person | null,
    target: Exclude<PickTarget, null>,
    pending: boolean,
  ) => (
    <div className="grid content-start gap-2">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <div className="bg-muted/50 min-h-9 min-w-0 flex-1 rounded-md border px-3 py-1.5 text-sm">
          {person ? (
            <>
              <span className="block truncate font-medium">{person.name}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {person.position ?? "-"}
              </span>
            </>
          ) : pending ? (
            <span className="text-muted-foreground">Memuat…</span>
          ) : (
            <span className="text-muted-foreground">-</span>
          )}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setPicking(target)}>
          <UserRoundSearch aria-hidden /> Ubah
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <Dialog open onOpenChange={(next) => (next ? null : onClose())}>
        <DialogContent className="flex max-h-[min(92dvh,900px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
            <DialogHeader className="border-b px-6 pt-6 pr-12 pb-4">
              <DialogTitle>
                {existing ? "Ubah penilaian kinerja" : "Tambah penilaian kinerja"}
              </DialogTitle>
              <DialogDescription>
                Prototipe: data disimpan di peramban ini saja. Skala 1–4 (1 terendah). Templat{" "}
                {TEMPLATE_REVISION}.
              </DialogDescription>
            </DialogHeader>
            <div className="grid min-h-0 flex-1 content-start gap-6 overflow-y-auto px-6 py-5">
              <section aria-label="Data karyawan" className="grid gap-4 sm:grid-cols-2">
                <div className="grid content-start gap-2 sm:col-span-2">
                  <Label>Karyawan yang dinilai</Label>
                  <div className="flex items-center gap-2">
                    <div className="bg-muted/50 min-h-9 min-w-0 flex-1 rounded-md border px-3 py-1.5 text-sm">
                      {employee ? (
                        <span className="font-medium">{employee.name}</span>
                      ) : (
                        <span className="text-muted-foreground">Belum dipilih</span>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPicking("employee")}
                    >
                      <UserRoundSearch aria-hidden /> {employee ? "Ganti" : "Pilih"}
                    </Button>
                  </div>
                </div>
                <ReadOnly id="pk-jabatan" label="Jabatan" value={employee?.position ?? null} />
                <ReadOnly id="pk-grade" label="Grade" value={employee?.grade ?? null} />
                <ReadOnly id="pk-divisi" label="Divisi" value={employee?.department ?? null} />
                <Field label="Templat penilaian" htmlFor="pk-template">
                  <FormSelect
                    id="pk-template"
                    value={templateCode ?? ""}
                    onChange={(value) => setTemplateManual(value ? (value as TemplateCode) : null)}
                    options={TEMPLATE_OPTIONS}
                    placeholder="Pilih templat"
                  />
                  <p className="text-muted-foreground text-xs">
                    {autoTemplate
                      ? `Otomatis dari grade (${TEMPLATES[autoTemplate].label}); boleh diubah.`
                      : "Grade tidak dikenali atau kosong: pilih templat secara manual."}
                  </p>
                </Field>
                <Field label="Semester" htmlFor="pk-semester">
                  <FormSelect
                    id="pk-semester"
                    value={period.semester}
                    onChange={(value) =>
                      setPeriod({ ...period, semester: value as AppraisalSemester })
                    }
                    options={SEMESTER_OPTIONS}
                    placeholder="Pilih semester"
                  />
                </Field>
                <Field label="Tahun" htmlFor="pk-year">
                  <Input
                    id="pk-year"
                    inputMode="numeric"
                    maxLength={4}
                    value={yearText}
                    onChange={(event) => setYearText(event.target.value)}
                    aria-invalid={!yearValid || undefined}
                  />
                </Field>
                {personRow("Penilai", appraiser, "appraiser", resolvingChain)}
                {personRow("Superior", superior, "superior", resolvingChain)}
              </section>

              {duplicate ? (
                <p
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
                >
                  Penilaian karyawan ini untuk periode {periodLabel(candidatePeriod)} sudah ada.
                </p>
              ) : null}

              {templateCode ? (
                <section aria-label="Kriteria penilaian" className="grid gap-4">
                  {TEMPLATES[templateCode].criteria.map((criterion, index) => {
                    const groupId = `pk-${criterion.code}`;
                    return (
                      <fieldset key={criterion.code} className="grid gap-2 rounded-xl border p-4">
                        <legend className="px-1 text-sm font-semibold">
                          {index + 1}. {criterion.title}
                        </legend>
                        {SCORE_VALUES.map((value) => (
                          <label
                            key={value}
                            className="has-[:checked]:border-brand has-[:checked]:bg-brand-soft hover:bg-accent/50 flex cursor-pointer items-start gap-3 rounded-lg border border-transparent p-2 text-sm"
                          >
                            <input
                              type="radio"
                              name={groupId}
                              value={value}
                              checked={scores[criterion.code] === value}
                              onChange={() => setScores({ ...scores, [criterion.code]: value })}
                              className="mt-1"
                            />
                            <span>
                              <span className="font-semibold tabular-nums">{value}.</span>{" "}
                              {criterion.descriptors[value - 1]}
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    );
                  })}
                </section>
              ) : (
                <p className="text-muted-foreground text-sm">
                  Pilih karyawan atau templat untuk menampilkan kriteria penilaian.
                </p>
              )}

              {result ? <ResultPanel result={result} missing={missing.length} /> : null}

              <Field label="Catatan" htmlFor="pk-notes">
                <Textarea
                  id="pk-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={3}
                />
              </Field>
              <Field label="Area Pengembangan" htmlFor="pk-development">
                <Textarea
                  id="pk-development"
                  value={developmentAreas}
                  onChange={(event) => setDevelopmentAreas(event.target.value)}
                  rows={3}
                />
              </Field>

              {errors.length > 0 ? (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
                >
                  <ul className="list-disc pl-4">
                    {errors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
            <DialogFooter className="border-t px-6 py-4">
              <Button type="button" variant="ghost" onClick={onClose}>
                Batal
              </Button>
              <Button type="submit">
                {resolvingChain ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Simpan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PersonPickerDialog
        open={picking !== null}
        title={
          picking === "employee"
            ? "Pilih karyawan yang dinilai"
            : picking === "appraiser"
              ? "Pilih penilai"
              : "Pilih superior"
        }
        selectedId={
          picking === "employee"
            ? (employee?.id ?? null)
            : picking === "appraiser"
              ? (appraiser?.id ?? null)
              : (superior?.id ?? null)
        }
        onClose={() => setPicking(null)}
        onPick={pick}
      />
    </>
  );
}
