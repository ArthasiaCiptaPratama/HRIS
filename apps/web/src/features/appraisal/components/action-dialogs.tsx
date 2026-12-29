import type { AppraisalUpdateInput } from "@hris/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import {
  isStale,
  STALE_TEXT,
  useDeleteAppraisal,
  useReassignAppraisal,
  useReopenAppraisal,
  useSendAppraisal,
  useUpdateAppraisal,
} from "../api";
import type { AppraisalDetail } from "../schemas";
import { FormDialog, SubmitButton } from "./dialog-shell";
import { appraisalPeriod, warningsText } from "./display";
import { FormError, PeriodFields, PersonField, TemplateField, validYear } from "./fields";
import { PersonPickerDialog } from "./person-picker-dialog";

export type ActionKind = "edit" | "send" | "reassign" | "reopen" | "delete";
type Props = {
  /** Isi yang dilihat saat dialog dibuka; `updatedAt`-nya menjadi acuan konflik. */
  row: AppraisalDetail;
  onClose: () => void;
  /** Versi basi: dialog ditutup, alasan yang sudah diketik tetap disimpan halaman. */
  onStale: () => void;
};
type ReasonProps = Props & { reason: string; onReason: (reason: string) => void };
type Picked = { id: string; name: string };
type Target = "appraiser" | "superior";

const subject = (row: AppraisalDetail) =>
  `${row.employee.fullName ?? "Karyawan"} · ${appraisalPeriod(row)}`;

/**
 * Versi basi: data sudah dimuat ulang oleh hook, dialog ditutup supaya pengguna memeriksa data terbaru.
 * Galat lain (termasuk periode yang sudah terisi) tampil di dialog, isian tetap ada.
 */
function useFailure(onStale: () => void) {
  const [error, setError] = useState("");
  const fail = (cause: unknown) => {
    if (isStale(cause)) {
      toast.error(`${STALE_TEXT} Periksa isi terbaru, lalu ulangi bila masih perlu.`);
      onStale();
    } else setError(errorMessage(cause));
  };
  return { error, setError, fail };
}

function EditDialog({ row: initial, onClose, onStale }: Props) {
  const update = useUpdateAppraisal(initial.id);
  const { error, setError, fail } = useFailure(onStale);
  const [template, setTemplate] = useState(initial.templateCode);
  const [semester, setSemester] = useState(initial.periodSemester);
  const [year, setYear] = useState(String(initial.periodYear));
  const [people, setPeople] = useState<Partial<Record<Target, Picked>>>({});
  const [picking, setPicking] = useState<Target | null>(null);

  async function submit() {
    if (!validYear(year)) return setError("Tahun periode harus 4 digit (2000–2100).");
    const body: AppraisalUpdateInput = {
      ...(template !== initial.templateCode ? { templateCode: template } : {}),
      ...(semester !== initial.periodSemester ? { periodSemester: semester } : {}),
      ...(Number(year) !== initial.periodYear ? { periodYear: Number(year) } : {}),
      ...(people.appraiser && people.appraiser.id !== initial.appraiser?.id
        ? { appraiserId: people.appraiser.id }
        : {}),
      ...(people.superior && people.superior.id !== initial.superior?.id
        ? { superiorId: people.superior.id }
        : {}),
    };
    if (Object.keys(body).length === 0) return onClose();
    try {
      const { warnings } = await update.mutateAsync({
        ...body,
        expectedUpdatedAt: initial.updatedAt,
      });
      toast.success("Draf diperbarui.");
      if (warnings.length) toast.warning(warningsText(warnings.map((w) => w.code)));
      onClose();
    } catch (cause) {
      fail(cause);
    }
  }

  return (
    <>
      <FormDialog
        title="Ubah draf"
        description={subject(initial)}
        onClose={onClose}
        onSubmit={() => void submit()}
        pending={update.isPending}
        wide
        actions={<SubmitButton pending={update.isPending}>Simpan perubahan</SubmitButton>}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <PeriodFields semester={semester} onSemester={setSemester} year={year} onYear={setYear} />
        </div>
        <TemplateField value={template} onChange={setTemplate} />
        <div className="grid gap-4 sm:grid-cols-2">
          <PersonField
            label="Penilai"
            name={people.appraiser?.name ?? initial.appraiser?.fullName ?? null}
            onPick={() => setPicking("appraiser")}
          />
          <PersonField
            label="Superior"
            name={people.superior?.name ?? initial.superior?.fullName ?? null}
            onPick={() => setPicking("superior")}
          />
        </div>
        <FormError>{error}</FormError>
      </FormDialog>
      <PersonPickerDialog
        open={picking !== null}
        title={picking === "superior" ? "Pilih superior" : "Pilih penilai"}
        selectedId={picking ? (people[picking]?.id ?? initial[picking]?.id ?? null) : null}
        onClose={() => setPicking(null)}
        onPick={(person) => {
          if (picking)
            setPeople({ ...people, [picking]: { id: person.id, name: person.fullName } });
          setPicking(null);
        }}
      />
    </>
  );
}

function ReasonField({
  value,
  onChange,
  required,
}: {
  value: string;
  onChange: (value: string) => void;
  required: boolean;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor="pk-reason">{required ? "Alasan (wajib)" : "Alasan (opsional)"}</Label>
      <Textarea
        id="pk-reason"
        rows={3}
        maxLength={2000}
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function ReassignDialog({ row, reason, onReason, onClose, onStale }: ReasonProps) {
  const reassign = useReassignAppraisal(row.id);
  const { error, setError, fail } = useFailure(onStale);
  const [people, setPeople] = useState<Partial<Record<Target, Picked>>>({});
  const [picking, setPicking] = useState<Target | null>(null);

  async function submit() {
    if (!people.appraiser && !people.superior) return setError("Pilih penilai atau superior baru.");
    if (!reason.trim()) return setError("Alasan wajib diisi.");
    try {
      await reassign.mutateAsync({
        ...(people.appraiser ? { appraiserId: people.appraiser.id } : {}),
        ...(people.superior ? { superiorId: people.superior.id } : {}),
        reason: reason.trim(),
        expectedUpdatedAt: row.updatedAt,
      });
      toast.success("Penugasan diubah.");
      onClose();
    } catch (cause) {
      fail(cause);
    }
  }

  const field = (target: Target, label: string) => (
    <PersonField
      label={label}
      name={people[target]?.name ?? row[target]?.fullName ?? null}
      detail={people[target] ? `Pengganti ${row[target]?.fullName ?? "-"}` : "Saat ini"}
      onPick={() => setPicking(target)}
    />
  );

  return (
    <>
      <FormDialog
        title="Ganti penilai atau superior"
        description={subject(row)}
        onClose={onClose}
        onSubmit={() => void submit()}
        pending={reassign.isPending}
        wide
        actions={<SubmitButton pending={reassign.isPending}>Ganti</SubmitButton>}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {row.can.reassignAppraiser ? field("appraiser", "Penilai") : null}
          {row.can.reassignSuperior ? field("superior", "Superior") : null}
        </div>
        <ReasonField value={reason} onChange={onReason} required />
        <FormError>{error}</FormError>
      </FormDialog>
      <PersonPickerDialog
        open={picking !== null}
        title={picking === "superior" ? "Pilih superior" : "Pilih penilai"}
        selectedId={picking ? (people[picking]?.id ?? null) : null}
        onClose={() => setPicking(null)}
        onPick={(person) => {
          if (picking)
            setPeople({ ...people, [picking]: { id: person.id, name: person.fullName } });
          setError("");
          setPicking(null);
        }}
      />
    </>
  );
}

function SendDialog({ row, onClose, onStale }: Props) {
  const send = useSendAppraisal(row.id);
  const { error, fail } = useFailure(onStale);
  return (
    <FormDialog
      title="Kirim ke Penilai?"
      description={`${subject(row)}. Setelah dikirim, draf tidak bisa diubah lagi.`}
      onClose={onClose}
      pending={send.isPending}
      onSubmit={() =>
        void send.mutateAsync({ expectedUpdatedAt: row.updatedAt }).then(() => {
          toast.success("Penilaian dikirim ke Penilai.");
          onClose();
        }, fail)
      }
      actions={<SubmitButton pending={send.isPending}>Kirim</SubmitButton>}
    >
      <p className="text-sm">Penilai: {row.appraiser?.fullName ?? "Belum ditentukan"}</p>
      <p className="text-sm">Superior: {row.superior?.fullName ?? "Belum ditentukan"}</p>
      <FormError>{error}</FormError>
    </FormDialog>
  );
}

function ReopenDialog({ row, reason, onReason, onClose, onStale }: ReasonProps) {
  const reopen = useReopenAppraisal(row.id);
  const { error, setError, fail } = useFailure(onStale);
  async function submit() {
    if (!reason.trim()) return setError("Alasan wajib diisi.");
    try {
      const { warnings } = await reopen.mutateAsync({
        reason: reason.trim(),
        expectedUpdatedAt: row.updatedAt,
      });
      toast.success("Penilaian dibuka ulang.");
      if (warnings.length) toast.warning(warningsText(warnings.map((w) => w.code)));
      onClose();
    } catch (cause) {
      fail(cause);
    }
  }
  return (
    <FormDialog
      title="Buka ulang penilaian?"
      description={`${subject(row)}. Kembali ke Penilai sebagai revisi ${row.revision + 1} dan harus disetujui Superior lagi. Hasil saat ini dikosongkan.`}
      onClose={onClose}
      onSubmit={() => void submit()}
      pending={reopen.isPending}
      actions={<SubmitButton pending={reopen.isPending}>Buka ulang</SubmitButton>}
    >
      <ReasonField value={reason} onChange={onReason} required />
      <FormError>{error}</FormError>
    </FormDialog>
  );
}

function DeleteDialog({
  row,
  reason,
  onReason,
  onClose,
  onStale,
  onDeleted,
}: ReasonProps & { onDeleted: () => void }) {
  const remove = useDeleteAppraisal(row.id);
  const { error, setError, fail } = useFailure(onStale);
  const required = row.status !== "DRAFT";
  async function submit() {
    if (required && !reason.trim()) return setError("Alasan wajib diisi.");
    try {
      await remove.mutateAsync({
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        expectedUpdatedAt: row.updatedAt,
      });
      toast.success("Penilaian dihapus.");
      onDeleted();
    } catch (cause) {
      fail(cause);
    }
  }
  return (
    <FormDialog
      title="Hapus penilaian?"
      description={`${subject(row)} akan dihapus dan tidak bisa dikembalikan.`}
      onClose={onClose}
      onSubmit={() => void submit()}
      pending={remove.isPending}
      actions={
        <SubmitButton pending={remove.isPending} destructive>
          Hapus
        </SubmitButton>
      }
    >
      <ReasonField value={reason} onChange={onReason} required={required} />
      <FormError>{error}</FormError>
    </FormDialog>
  );
}

export function ActionDialog({
  kind,
  onDeleted,
  ...props
}: ReasonProps & { kind: ActionKind; onDeleted: () => void }) {
  if (kind === "edit") return <EditDialog {...props} />;
  if (kind === "send") return <SendDialog {...props} />;
  if (kind === "reassign") return <ReassignDialog {...props} />;
  if (kind === "reopen") return <ReopenDialog {...props} />;
  return <DeleteDialog {...props} onDeleted={onDeleted} />;
}
