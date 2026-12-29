import {
  APPRAISAL_BULK_MAX,
  currentPeriod,
  TEMPLATES,
  type TemplateCode,
  templateFromGrade,
} from "@hris/shared";
import { useState } from "react";
import { Link } from "react-router";
import { FormSelect } from "@/components/form-select";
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
import { useCompanyScope } from "@/features/employee/api";
import { errorMessage } from "@/lib/errors";
import { useBulkAppraisalDrafts, useCompanyEmployees } from "../api";
import type { AppraisalBulkResult } from "../schemas";
import { FormDialog, SubmitButton } from "./dialog-shell";
import { warningsText } from "./display";
import { Field, FormError, PeriodFields, TemplateField, validYear } from "./fields";

type Outcome = AppraisalBulkResult["results"][number]["outcome"];
const OUTCOME: Record<Outcome, { label: string; tone: "success" | "warning" | "muted" }> = {
  CREATED: { label: "Dibuat", tone: "success" },
  SEND_BLOCKED: { label: "Draf dibuat, belum terkirim", tone: "warning" },
  EXISTS: { label: "Dilewati: sudah ada penilaian periode ini", tone: "muted" },
  INACTIVE: { label: "Dilewati: karyawan nonaktif", tone: "muted" },
  NOT_IN_COMPANY: { label: "Dilewati: bukan karyawan PT ini", tone: "muted" },
  SELF: { label: "Dilewati: data Anda sendiri", tone: "muted" },
};

/** Draf massal satu PT per periode. Templat per karyawan mengikuti grade, selainnya templat bawaan. */
export function BulkDialog({ onClose }: { onClose: () => void }) {
  const scope = useCompanyScope();
  const bulk = useBulkAppraisalDrafts();
  const [companyChoice, setCompanyChoice] = useState("");
  const companyId =
    companyChoice ||
    scope.selectedId ||
    (scope.companies.length === 1 ? (scope.companies[0]?.id ?? "") : "");
  const [semester, setSemester] = useState(() => currentPeriod().semester);
  const [year, setYear] = useState(() => String(currentPeriod().year));
  const [template, setTemplate] = useState<TemplateCode>("G12");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [capped, setCapped] = useState("");
  const [search, setSearch] = useState("");
  const [sendNow, setSendNow] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AppraisalBulkResult | null>(null);
  const employees = useCompanyEmployees(companyId);
  const all = employees.data ?? [];
  const q = search.trim().toLocaleLowerCase("id-ID");
  const shown = q
    ? all.filter((e) =>
        `${e.fullName} ${e.employeeNumber ?? ""}`.toLocaleLowerCase("id-ID").includes(q),
      )
    : all;
  const tooMany = selected.size > APPRAISAL_BULK_MAX;

  async function submit() {
    if (!companyId) return setError("Pilih perusahaan.");
    if (!validYear(year)) return setError("Tahun periode harus 4 digit (2000–2100).");
    if (!selected.size) return setError("Pilih minimal satu karyawan.");
    setError("");
    const chosen = all.filter((e) => selected.has(e.id));
    const overrides = chosen.flatMap((e) => {
      const code = templateFromGrade(e.grade?.name);
      return code && code !== template ? [{ employeeId: e.id, templateCode: code }] : [];
    });
    try {
      setResult(
        await bulk.mutateAsync({
          companyId,
          templateCode: template,
          periodYear: Number(year),
          periodSemester: semester,
          employeeIds: chosen.map((e) => e.id),
          ...(overrides.length ? { overrides } : {}),
          ...(sendNow ? { sendNow: true } : {}),
        }),
      );
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  const select = (next: Set<string>) => {
    setSelected(next);
    setCapped("");
  };
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    select(next);
  };
  const selectAll = () => {
    const next = new Set([...selected, ...shown.map((e) => e.id)].slice(0, APPRAISAL_BULK_MAX));
    const chosen = shown.filter((e) => next.has(e.id)).length;
    select(next);
    if (chosen < shown.length)
      setCapped(
        `Hanya ${chosen} dari ${shown.length} karyawan yang cocok terpilih (maksimal ${APPRAISAL_BULK_MAX} per permintaan). Buat draf untuk sisanya setelah ini.`,
      );
  };

  if (result) {
    const byId = new Map(all.map((e) => [e.id, e]));
    return (
      <Dialog open onOpenChange={(next) => (next ? null : onClose())}>
        <DialogContent className="flex max-h-[min(90dvh,860px)] flex-col gap-3 sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Hasil draf massal</DialogTitle>
            <DialogDescription role="status">
              {result.created} dibuat, {result.skipped} dilewati.
            </DialogDescription>
          </DialogHeader>
          <ul
            aria-label="Hasil per karyawan"
            className="min-h-0 flex-1 divide-y overflow-y-auto rounded-xl border"
          >
            {result.results.map((r) => (
              <li key={r.employeeId} className="space-y-1 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {byId.get(r.employeeId)?.fullName ?? "Karyawan tidak dikenal"}
                  </span>
                  <Badge variant={OUTCOME[r.outcome].tone} className="whitespace-normal">
                    {OUTCOME[r.outcome].label}
                  </Badge>
                </div>
                {r.warnings?.length ? (
                  <p className="text-warning-soft-foreground text-xs">
                    Peringatan: {warningsText(r.warnings)}
                  </p>
                ) : null}
                {r.appraisalId ? (
                  <Link
                    to={`/personal/penilaian-kinerja/${r.appraisalId}`}
                    className="text-xs underline underline-offset-2"
                  >
                    Buka penilaian
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button onClick={onClose}>Selesai</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <FormDialog
      title="Draf massal"
      description={`Satu perusahaan, satu periode, maksimal ${APPRAISAL_BULK_MAX} karyawan per permintaan. Penilai dan Superior mengikuti struktur atasan.`}
      onClose={onClose}
      onSubmit={() => void submit()}
      pending={bulk.isPending}
      wide
      actions={
        <SubmitButton pending={bulk.isPending} disabled={tooMany}>
          Buat {selected.size || ""} draf
        </SubmitButton>
      }
    >
      <Field label="Perusahaan" htmlFor="pk-bulk-company">
        <FormSelect
          id="pk-bulk-company"
          value={companyId}
          onChange={(value) => {
            setCompanyChoice(value);
            select(new Set());
          }}
          options={scope.companies.map((c) => ({ value: c.id, label: c.name }))}
          placeholder="Pilih perusahaan"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <PeriodFields semester={semester} onSemester={setSemester} year={year} onYear={setYear} />
      </div>
      <TemplateField
        value={template}
        onChange={setTemplate}
        hint="Dipakai untuk karyawan tanpa grade 1–3; yang lain mengikuti grade."
      />
      {companyId ? (
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 text-sm font-medium">
            Karyawan aktif ({selected.size} dipilih dari {all.length})
          </legend>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama atau NIP…"
            aria-label="Cari karyawan untuk draf massal"
          />
          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!shown.length}
              onClick={selectAll}
            >
              Pilih semua
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!selected.size}
              onClick={() => select(new Set())}
            >
              Kosongkan
            </Button>
          </div>
          <p role="status" className="text-warning-soft-foreground text-sm empty:hidden">
            {capped}
          </p>
          <div className="max-h-64 overflow-y-auto rounded-xl border p-1">
            {employees.isPending ? (
              <p className="text-muted-foreground p-3 text-sm">Memuat karyawan…</p>
            ) : employees.isError ? (
              <p role="alert" className="text-destructive p-3 text-sm">
                {errorMessage(employees.error)}
              </p>
            ) : shown.length === 0 ? (
              <p className="text-muted-foreground p-3 text-sm">Tidak ada karyawan.</p>
            ) : (
              shown.map((e) => {
                const code = templateFromGrade(e.grade?.name) ?? template;
                return (
                  <label
                    key={e.id}
                    className="hover:bg-muted/60 flex cursor-pointer items-center gap-3 rounded-lg p-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={selected.has(e.id)}
                      onChange={() => toggle(e.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{e.fullName}</span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {e.position.name} · Templat {TEMPLATES[code].label}
                      </span>
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </fieldset>
      ) : null}
      {tooMany ? <FormError>Maksimal {APPRAISAL_BULK_MAX} karyawan.</FormError> : null}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={sendNow}
          onChange={(event) => setSendNow(event.target.checked)}
        />
        Langsung kirim ke Penilai
      </label>
      <FormError>{error}</FormError>
    </FormDialog>
  );
}
