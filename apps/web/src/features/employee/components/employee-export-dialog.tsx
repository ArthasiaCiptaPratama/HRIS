import {
  EMPLOYEE_LOCATION_GROUP_LABELS,
  EMPLOYEE_LOCATION_GROUPS,
  type EmployeeLocationGroup,
  type EmployeePopulation,
  type EmploymentCategory,
  type EmploymentCategoryGroup,
} from "@hris/shared";
import { useMutation } from "@tanstack/react-query";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Me } from "@/features/auth/schemas";
import { access } from "@/lib/access";
import { type EmployeeExportSection, exportEmployees, useCompanyScope, useEmployees } from "../api";
import { employeeListFilter, useListParams } from "./employee-list-view";
import { EmployeePicker } from "./employee-picker";

const SECTIONS: readonly [EmployeeExportSection, string][] = [
  ["identity", "Identitas & kepegawaian"],
  ["contact", "Kontak"],
  ["personal", "Data pribadi"],
  ["bank", "Rekening"],
  ["family", "Keluarga"],
  ["education", "Pendidikan"],
  ["training", "Pelatihan"],
  ["experience", "Pengalaman kerja"],
  ["employment", "Riwayat jabatan/status"],
];

export function EmployeeExportDialog({
  me,
  category,
  group,
}: {
  me: Me;
  category?: EmploymentCategory | undefined;
  group?: EmploymentCategoryGroup | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("filter");
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [sections, setSections] = useState<EmployeeExportSection[]>(["identity"]);
  const [locationGroups, setLocationGroups] = useState<EmployeeLocationGroup[]>([
    ...EMPLOYEE_LOCATION_GROUPS,
  ]);
  const list = useListParams({ sort: "fullName:asc" });
  const { selectedId: companyId } = useCompanyScope();
  // EMP-D13: Data Magang = populasi INTERNSHIP; semua tampilan lain = karyawan tanpa magang.
  const population: EmployeePopulation = category === "INTERNSHIP" ? "INTERNSHIP" : "EMPLOYEE";
  const noun = population === "INTERNSHIP" ? "peserta magang" : "karyawan";
  const filter = employeeListFilter(list, {
    active: true,
    category,
    group,
    companyId,
    ...(population === "EMPLOYEE" ? { excludeInternship: true } : {}),
  });
  const query = useEmployees({ ...filter, page: list.page, pageSize: list.pageSize }, open);
  const mutation = useMutation({
    mutationFn: () =>
      exportEmployees({
        ...(mode === "filter" ? { filter } : { employeeIds }),
        sections,
        population,
        locationGroups,
      }),
    onSuccess: ({ rows }) => {
      toast.success(`${rows} ${noun} berhasil diekspor.`);
      setOpen(false);
    },
    onError: (error) => toast.error(error.message || `Ekspor ${noun} gagal.`),
  });
  const total = query.data?.meta.total;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setMode("filter");
          setEmployeeIds([]);
          setSections(["identity"]);
          setLocationGroups([...EMPLOYEE_LOCATION_GROUPS]);
          setOpen(true);
        }}
      >
        <FileDown /> {population === "INTERNSHIP" ? "Ekspor Data Magang" : "Ekspor"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!mutation.isPending) setOpen(value);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {population === "INTERNSHIP" ? "Ekspor Data Magang" : "Ekspor data karyawan"}
            </DialogTitle>
            <DialogDescription>Pilih {noun} dan kelompok kolom untuk file Excel.</DialogDescription>
          </DialogHeader>
          <fieldset disabled={mutation.isPending} className="space-y-3">
            <legend className="mb-2 text-sm font-semibold">Karyawan</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="export-mode"
                checked={mode === "filter"}
                onChange={() => setMode("filter")}
              />
              Sesuai filter halaman ini ({query.isFetching || total === undefined ? "…" : total}{" "}
              {noun})
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="export-mode"
                checked={mode === "ids"}
                onChange={() => setMode("ids")}
              />
              Pilih {noun} tertentu
            </label>
            {mode === "ids" ? (
              <>
                <EmployeePicker
                  active
                  selectedId={null}
                  selectedIds={employeeIds}
                  multiple
                  population={population}
                  title={`Pilih ${noun}`}
                  className="min-h-0 max-h-64"
                  onSelect={(id) =>
                    setEmployeeIds((prev) =>
                      prev.includes(id)
                        ? prev.filter((value) => value !== id)
                        : prev.length < 5000
                          ? [...prev, id]
                          : prev,
                    )
                  }
                />
                <p className="text-muted-foreground text-xs">
                  {employeeIds.length} {noun} dipilih (maksimal 5.000).
                </p>
              </>
            ) : null}
          </fieldset>
          <fieldset disabled={mutation.isPending} className="space-y-2">
            <legend className="mb-2 text-sm font-semibold">Kelompok lokasi</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {EMPLOYEE_LOCATION_GROUPS.map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={locationGroups.includes(value)}
                    onChange={(event) =>
                      setLocationGroups((prev) =>
                        EMPLOYEE_LOCATION_GROUPS.filter((item) =>
                          item === value ? event.target.checked : prev.includes(item),
                        ),
                      )
                    }
                  />
                  {EMPLOYEE_LOCATION_GROUP_LABELS[value]}
                </label>
              ))}
            </div>
            {locationGroups.length === 0 ? (
              <p role="alert" className="text-destructive text-xs">
                Pilih minimal satu kelompok lokasi.
              </p>
            ) : locationGroups.length === EMPLOYEE_LOCATION_GROUPS.length ? (
              <p className="text-muted-foreground text-xs">
                Head Office dan Site diekspor di sheet terpisah dalam satu file.
              </p>
            ) : null}
          </fieldset>
          <fieldset disabled={mutation.isPending} className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">Kelompok kolom</legend>
            {SECTIONS.map(([section, label]) => {
              const personal = section === "personal" || section === "family";
              const denied =
                (personal && !access.readFamilyArchive(me)) ||
                (section === "bank" && !access.readBankArchive(me));
              return (
                <div key={section} className="space-y-1">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={sections.includes(section)}
                      disabled={section === "identity" || denied}
                      onChange={(event) =>
                        setSections((prev) =>
                          event.target.checked
                            ? [...prev, section]
                            : prev.filter((value) => value !== section),
                        )
                      }
                    />
                    {label}
                  </label>
                  {denied ? (
                    <p className="text-muted-foreground pl-6 text-xs">
                      {personal ? "butuh izin baca data pribadi" : "butuh izin baca rekening"}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </fieldset>
          {mode === "filter" && total !== undefined && total > 5000 ? (
            <p className="text-destructive text-sm">
              Maksimal 5.000 karyawan; persempit filter halaman ini.
            </p>
          ) : null}
          {mode === "filter" && query.isError ? (
            <p role="alert" className="text-destructive text-sm">
              Jumlah karyawan gagal dimuat. Tutup dialog lalu coba lagi.
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button
              disabled={
                mutation.isPending ||
                locationGroups.length === 0 ||
                (mode === "ids"
                  ? employeeIds.length === 0
                  : query.isFetching || query.isError || total === undefined || total > 5000)
              }
              onClick={() => mutation.mutate()}
            >
              <FileDown />
              {mutation.isPending ? "Menyiapkan Excel…" : "Unduh Excel"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
