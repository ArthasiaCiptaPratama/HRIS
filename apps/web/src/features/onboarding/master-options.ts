import { canOnboardCategory, type EmploymentCategory } from "@hris/shared";
import type { SelectOption } from "@/components/form-select";

interface PositionMaster {
  positions: { id: string; name: string; departmentId: string }[];
  departments: { id: string; name: string; companyId?: string | null | undefined }[];
}

export const positionOption = (p: { id: string; name: string; unit: string }): SelectOption => ({
  value: p.id,
  label: p.name,
  group: p.unit,
});

/** D-052: jabatan unit PT ini atau unit tanpa PT, dikelompokkan per unit (sama dengan API positionsForCompany). */
export function companyPositionOptions(
  master: PositionMaster | undefined,
  companyId: string,
): SelectOption[] {
  const units = new Map((master?.departments ?? []).map((d) => [d.id, d]));
  return (master?.positions ?? [])
    .flatMap((p) => {
      const unit = units.get(p.departmentId);
      return unit && (!unit.companyId || unit.companyId === companyId)
        ? [{ id: p.id, name: p.name, unit: unit.name }]
        : [];
    })
    .sort((a, b) => a.unit.localeCompare(b.unit, "id") || a.name.localeCompare(b.name, "id"))
    .map(positionOption);
}

/** ONB-D13: status yang boleh lewat onboarding (Internal & Magang). */
export const onboardingStatusOptions = (
  master:
    | { employmentStatuses: { id: string; name: string; category: EmploymentCategory | null }[] }
    | undefined,
): SelectOption[] =>
  (master?.employmentStatuses ?? [])
    .filter((s) => canOnboardCategory(s.category))
    .map((s) => ({ value: s.id, label: s.name }));
