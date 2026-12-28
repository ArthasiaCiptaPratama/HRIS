import { FileUp, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useMe } from "@/features/auth/api";
import type { Me } from "@/features/auth/schemas";
import { access } from "@/lib/access";
import {
  ACTIVE_BASE,
  type ActiveView,
  ALL_ACTIVE_VIEW,
  findActiveView,
  isExternalFilter,
  LEGACY_SLUGS,
} from "../active-views";
import { useCompanyScope, useMasterData } from "../api";
import { ActiveViewChips } from "../components/active-view-chips";
import { EmployeeDetailSheet, useEmployeeSheet } from "../components/employee-detail-sheet";
import { EmployeeExportDialog } from "../components/employee-export-dialog";
import { EmployeeFormDialog } from "../components/employee-form-dialog";
import { EmployeeListView, employeeColumns } from "../components/employee-list-view";
import { ExternalWorkersPage } from "../external/external-workers-page";
import type { EmployeeDetail } from "../schemas";

export function ActiveEmployeesPage() {
  const { category: slug = "semua" } = useParams();
  const me = useMe().data as Me;
  const view = findActiveView(slug);
  const external = view && isExternalFilter(view.filter);
  if (!view || (external && !access.viewExternalWorkers(me)))
    return <Navigate to={`${ACTIVE_BASE}/${LEGACY_SLUGS[slug] ?? ALL_ACTIVE_VIEW.slug}`} replace />;
  return external ? (
    <ExternalWorkersPage key={slug} view={view} />
  ) : (
    <InternalEmployeesPage view={view} />
  );
}

function InternalEmployeesPage({ view }: { view: ActiveView }) {
  const { slug } = view;
  const me = useMe().data as Me;
  const canManage = access.manageEmployees(me);
  const master = useMasterData();
  const sheet = useEmployeeSheet();
  const [form, setForm] = useState<{ open: boolean; employee: EmployeeDetail | null }>({
    open: false,
    employee: null,
  });

  const { showCompany } = useCompanyScope();
  const columns = useMemo(
    () => employeeColumns("active", undefined, { showCompany, showPkwt: slug === "pkwt" }),
    [showCompany, slug],
  );
  const { category, group, excludeInternship } = view.filter;
  const title = view.label;
  const defaultStatusId = category
    ? master.data?.employmentStatuses.find((s) => s.category === category)?.id
    : undefined;

  return (
    <>
      <PageHeader
        title={title}
        description={view.description}
        actions={
          canManage ? (
            <>
              <Button variant="outline" asChild>
                <Link
                  to={`${category === "INTERNSHIP" ? "/personal/import-magang" : "/personal/import"}?dari=${view.slug}`}
                >
                  <FileUp /> {category === "INTERNSHIP" ? "Import Data Magang" : "Import"}
                </Link>
              </Button>
              <EmployeeExportDialog key={view.slug} me={me} category={category} group={group} />
              <Button asChild>
                <Link to={`/personal/tambah-karyawan?dari=${view.slug}`}>
                  <UserPlus /> Tambah karyawan
                </Link>
              </Button>
            </>
          ) : null
        }
      />

      <ActiveViewChips view={view} />

      <EmployeeListView
        key={slug}
        variant="active"
        category={category}
        group={group}
        excludeInternship={excludeInternship}
        columns={columns}
        onRowClick={(row) => sheet.open(row.id)}
        emptyTitle={
          category ? `Belum ada data ${title}` : "Belum ada karyawan aktif di kelompok ini"
        }
        emptyDescription={
          canManage
            ? "Tambahkan karyawan baru atau ubah status karyawan yang sudah ada."
            : "Belum ada anggota tim pada kategori ini."
        }
        emptyAction={
          canManage ? (
            <Button size="sm" variant="outline" asChild>
              <Link to={`/personal/tambah-karyawan?dari=${view.slug}`}>
                <UserPlus /> Tambah karyawan
              </Link>
            </Button>
          ) : null
        }
      />

      <EmployeeDetailSheet
        {...(canManage
          ? { onEdit: (employee: EmployeeDetail) => setForm({ open: true, employee }) }
          : {})}
      />
      {canManage ? (
        <EmployeeFormDialog
          open={form.open}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
          employee={form.employee}
          defaultStatusId={defaultStatusId}
          onSaved={(id) => sheet.open(id)}
        />
      ) : null}
    </>
  );
}
