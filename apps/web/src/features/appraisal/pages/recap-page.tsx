import {
  APPRAISAL_RATING_LABELS,
  APPRAISAL_RATINGS,
  APPRAISAL_SEMESTERS,
  APPRAISAL_STATUS_LABELS,
  APPRAISAL_STATUSES,
  type AppraisalSemester,
  currentPeriod,
  formatPercent,
  TEMPLATES,
} from "@hris/shared";
import { ArrowLeft, Building2, ClipboardList, SearchX } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { FormSelect } from "@/components/form-select";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyScope, useMasterData } from "@/features/employee/api";
import { setSelectedCompany } from "@/features/employee/company-scope";
import { errorMessage } from "@/lib/errors";
import { useAppraisalRecap } from "../api";
import { DownloadButton } from "../components/download-button";
import { SEMESTER_OPTIONS, YEARS } from "../components/fields";
import type { AppraisalRecap } from "../schemas";
import { Section } from "./appraisal-detail-page";

// PK T2b (rancangan §11): rekap satu PT satu periode (SA & HR_ADMIN; cakupan di API).

const LIST = "/personal/penilaian-kinerja";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const percent = (value: number | null) => (value === null ? "—" : formatPercent(value));

/** Satu baris angka; `filter` = parameter daftar yang menampilkan baris yang sama. */
function Count({ label, value, to }: { label: string; value: number; to?: string }) {
  const linked = to && value > 0;
  const body = (
    <>
      <span className={`min-w-0 break-words ${linked ? "underline underline-offset-4" : ""}`}>
        {label}
      </span>
      <span className="font-semibold tabular-nums">{value}</span>
    </>
  );
  const row = "flex min-h-11 items-center justify-between gap-3 text-sm";
  return (
    <li>
      {linked ? (
        <Link to={to} className={`${row} hover:bg-muted -mx-2 rounded-md px-2`}>
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

function Numbers({ data, period }: { data: AppraisalRecap; period: string }) {
  const list = (filter: string) => `${LIST}?${period}&${filter}`;
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Section title="Ringkasan">
        <ul className="divide-y">
          <Count label="Karyawan aktif" value={data.activeEmployees} />
          <Count label="Belum dibuat" value={data.notCreated} />
          <Count
            label="Perlu ganti penilai atau superior"
            value={data.needsReassignment}
            to={list("reassign=true")}
          />
          <li className="flex min-h-11 items-center justify-between gap-3 text-sm">
            <span>Rata-rata persen (disetujui)</span>
            <span className="font-semibold tabular-nums">{percent(data.averagePercentage)}</span>
          </li>
        </ul>
      </Section>
      <Section title="Status">
        <ul className="divide-y">
          {APPRAISAL_STATUSES.map((status) => (
            <Count
              key={status}
              label={APPRAISAL_STATUS_LABELS[status]}
              value={data.byStatus[status]}
              to={list(`status=${status}`)}
            />
          ))}
        </ul>
      </Section>
      <Section title="Predikat">
        <p className="text-muted-foreground mb-1 text-xs">Hanya penilaian yang sudah disetujui.</p>
        <ul className="divide-y">
          {APPRAISAL_RATINGS.map((rating) => (
            <Count
              key={rating}
              label={APPRAISAL_RATING_LABELS[rating]}
              value={data.byRating[rating]}
              to={list(`status=APPROVED&rating=${rating}`)}
            />
          ))}
        </ul>
      </Section>
      <Section title="Per templat">
        <p className="text-muted-foreground mb-1 text-xs">
          Jumlah yang disetujui dan rata-rata persennya.
        </p>
        <ul className="divide-y">
          {data.byTemplate.map((row) => (
            <li key={row.templateCode}>
              <ul>
                <Count
                  label={TEMPLATES[row.templateCode].label}
                  value={row.approved}
                  to={list(`status=APPROVED&template=${row.templateCode}`)}
                />
              </ul>
              <p className="text-muted-foreground pb-2 text-xs">
                Rata-rata {percent(row.averagePercentage)}
              </p>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

export function AppraisalRecapPage() {
  const master = useMasterData();
  const scope = useCompanyScope();
  const [params, setParams] = useSearchParams();
  const current = currentPeriod();
  const year = YEARS.find((y) => y === params.get("year")) ?? String(current.year);
  const semester: AppraisalSemester =
    APPRAISAL_SEMESTERS.find((s) => s === params.get("semester")) ?? current.semester;
  const companyId =
    scope.selectedId ?? (scope.companies.length === 1 ? scope.companies[0]?.id : undefined);
  const query = companyId
    ? `companyId=${companyId}&periodYear=${year}&periodSemester=${semester}`
    : null;
  const recap = useAppraisalRecap(query);
  const setParam = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const content = () => {
    if (master.isError || recap.isError)
      return (
        <EmptyState
          icon={SearchX}
          title="Gagal memuat rekap"
          description={errorMessage(master.error ?? recap.error)}
          action={
            <Button
              variant="outline"
              onClick={() => void (master.isError ? master.refetch() : recap.refetch())}
            >
              Coba lagi
            </Button>
          }
        />
      );
    if (master.isPending) return <Skeleton className="h-64 rounded-2xl" />;
    if (!query)
      return (
        <EmptyState
          icon={Building2}
          title="Pilih perusahaan dulu"
          description="Rekap dihitung per perusahaan."
        />
      );
    if (!recap.data) return <Skeleton className="h-64 rounded-2xl" />;
    const made = APPRAISAL_STATUSES.reduce((sum, s) => sum + recap.data.byStatus[s], 0);
    if (!recap.data.activeEmployees && !made)
      return (
        <EmptyState
          icon={ClipboardList}
          title="Belum ada data"
          description="Tidak ada karyawan aktif maupun penilaian pada perusahaan dan periode ini."
        />
      );
    return <Numbers data={recap.data} period={`year=${year}&semester=${semester}`} />;
  };

  return (
    <>
      <PageHeader
        title="Rekap Penilaian Kinerja"
        breadcrumb={false}
        leading={
          <Button asChild variant="ghost" size="icon" aria-label="Kembali ke daftar penilaian">
            <Link to={LIST}>
              <ArrowLeft aria-hidden />
            </Link>
          </Button>
        }
        actions={
          query ? (
            <DownloadButton
              key={query}
              path={`/appraisal-recaps/export?${query}`}
              mime={XLSX}
              label="Unduh Excel"
            />
          ) : null
        }
      />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {scope.companies.length > 1 ? (
          <FormSelect
            aria-label="Perusahaan"
            className="sm:w-72"
            value={companyId ?? ""}
            onChange={setSelectedCompany}
            placeholder="Pilih perusahaan"
            options={scope.companies.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
          />
        ) : null}
        <FormSelect
          aria-label="Semester"
          className="sm:w-56"
          value={semester}
          onChange={(value) => setParam("semester", value)}
          options={SEMESTER_OPTIONS}
          placeholder="Pilih semester"
        />
        <FormSelect
          aria-label="Tahun"
          className="sm:w-32"
          value={year}
          onChange={(value) => setParam("year", value)}
          options={YEARS.map((y) => ({ value: y, label: y }))}
          placeholder="Pilih tahun"
        />
      </div>
      {content()}
    </>
  );
}
