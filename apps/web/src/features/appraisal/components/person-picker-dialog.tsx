import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  EmployeePicker,
  type PickerEmployee,
} from "@/features/employee/components/employee-picker";

// Pilih karyawan dari data HRIS (karyawan yang dinilai, penilai, atau superior).
export function PersonPickerDialog({
  open,
  title,
  selectedId,
  onClose,
  onPick,
}: {
  open: boolean;
  title: string;
  selectedId: string | null;
  onClose: () => void;
  onPick: (row: PickerEmployee) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="flex max-h-[min(90dvh,640px)] flex-col gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Cari lalu pilih karyawan aktif dari data HRIS.</DialogDescription>
        </DialogHeader>
        <EmployeePicker
          active
          selectedId={selectedId}
          onSelect={(_, row) => onPick(row)}
          title="Daftar karyawan"
          className="min-h-0 flex-1"
        />
      </DialogContent>
    </Dialog>
  );
}
