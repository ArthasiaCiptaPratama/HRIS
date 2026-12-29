import {
  type AppraisalCreateInput,
  currentPeriod,
  TEMPLATES,
  type TemplateCode,
  templateFromGrade,
} from "@hris/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useEmployee } from "@/features/employee/api";
import type { PickerEmployee } from "@/features/employee/components/employee-picker";
import { errorMessage } from "@/lib/errors";
import { useCreateAppraisal } from "../api";
import { FormDialog, SubmitButton } from "./dialog-shell";
import { warningsText } from "./display";
import { FormError, PeriodFields, PersonField, TemplateField, validYear } from "./fields";
import { PersonPickerDialog } from "./person-picker-dialog";

type Picked = { id: string; name: string };
const picked = (row: PickerEmployee): Picked => ({ id: row.id, name: row.fullName });

/**
 * Draf satu karyawan. Penilai/Superior bawaan dihitung API dari struktur atasan; `appraiserId` dan
 * `superiorId` hanya dikirim bila diganti (menunjuk diri sendiri secara eksplisit ditolak 422).
 */
export function CreateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const create = useCreateAppraisal();
  const [employee, setEmployee] = useState<PickerEmployee | null>(null);
  const [template, setTemplate] = useState<TemplateCode | null>(null);
  const [semester, setSemester] = useState(() => currentPeriod().semester);
  const [year, setYear] = useState(() => String(currentPeriod().year));
  const [appraiser, setAppraiser] = useState<Picked | null>(null);
  const [superior, setSuperior] = useState<Picked | null>(null);
  const [picking, setPicking] = useState<"employee" | "appraiser" | "superior" | null>(null);
  const [error, setError] = useState("");

  // Pratinjau bawaan: karyawan → atasan (penilai) → atasan penilai (superior).
  const employeeDetail = useEmployee(employee?.id ?? null);
  const defaultAppraiser = employeeDetail.data?.manager ?? null;
  const appraiserDetail = useEmployee(appraiser?.id ?? defaultAppraiser?.id ?? null);
  const defaultSuperior = appraiserDetail.data?.manager ?? null;

  const autoTemplate = templateFromGrade(employee?.grade?.name);
  const templateCode = template ?? autoTemplate;

  async function submit(sendNow: boolean) {
    if (!employee) return setError("Pilih karyawan yang dinilai.");
    if (!templateCode) return setError("Pilih templat penilaian.");
    if (!validYear(year)) return setError("Tahun periode harus 4 digit (2000–2100).");
    setError("");
    const body: AppraisalCreateInput = {
      employeeId: employee.id,
      templateCode,
      periodYear: Number(year),
      periodSemester: semester,
      ...(appraiser && appraiser.id !== defaultAppraiser?.id ? { appraiserId: appraiser.id } : {}),
      ...(superior && superior.id !== defaultSuperior?.id ? { superiorId: superior.id } : {}),
      ...(sendNow ? { sendNow: true } : {}),
    };
    try {
      const { data, warnings } = await create.mutateAsync(body);
      toast.success(sendNow ? "Penilaian dibuat dan dikirim ke Penilai." : "Draf dibuat.");
      if (warnings.length) toast.warning(warningsText(warnings.map((w) => w.code)));
      onCreated(data.id);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  const pickPerson = (row: PickerEmployee) => {
    if (picking === "employee") {
      setEmployee(row);
      setTemplate(null);
      setAppraiser(null);
      setSuperior(null);
    } else if (picking === "appraiser") setAppraiser(picked(row));
    else setSuperior(picked(row));
    setError("");
    setPicking(null);
  };

  return (
    <>
      <FormDialog
        title="Buat draf penilaian"
        description="Draf hanya terlihat oleh HR sampai dikirim ke Penilai."
        onClose={onClose}
        onSubmit={() => void submit(false)}
        pending={create.isPending}
        wide
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={create.isPending}
              onClick={() => void submit(true)}
            >
              Buat dan kirim
            </Button>
            <SubmitButton pending={create.isPending}>Simpan draf</SubmitButton>
          </>
        }
      >
        <PersonField
          label="Karyawan yang dinilai"
          name={employee?.fullName ?? null}
          detail={
            employee
              ? [employee.position.name, employee.grade?.name, employee.department?.name]
                  .filter(Boolean)
                  .join(" · ")
              : null
          }
          onPick={() => setPicking("employee")}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <PeriodFields semester={semester} onSemester={setSemester} year={year} onYear={setYear} />
        </div>
        <TemplateField
          value={templateCode ?? ""}
          onChange={setTemplate}
          hint={
            autoTemplate
              ? `Bawaan dari grade: ${TEMPLATES[autoTemplate].label}.`
              : employee
                ? "Grade kosong atau tidak dikenali: pilih templat secara manual."
                : null
          }
        />
        {employee ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <PersonField
              label="Penilai"
              name={appraiser?.name ?? defaultAppraiser?.name ?? null}
              detail={
                appraiser ? "Dipilih manual" : defaultAppraiser ? "Bawaan: atasan langsung" : null
              }
              onPick={() => setPicking("appraiser")}
              onClear={appraiser ? () => setAppraiser(null) : undefined}
              clearLabel="Pakai penilai bawaan"
            />
            <PersonField
              label="Superior"
              name={superior?.name ?? defaultSuperior?.name ?? null}
              detail={
                superior ? "Dipilih manual" : defaultSuperior ? "Bawaan: atasan penilai" : null
              }
              onPick={() => setPicking("superior")}
              onClear={superior ? () => setSuperior(null) : undefined}
              clearLabel="Pakai superior bawaan"
            />
          </div>
        ) : null}
        <FormError>{error}</FormError>
      </FormDialog>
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
        onPick={pickPerson}
      />
    </>
  );
}
