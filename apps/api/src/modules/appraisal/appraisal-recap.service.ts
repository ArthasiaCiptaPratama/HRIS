import {
  APPRAISAL_RATING_LABELS,
  APPRAISAL_RATINGS,
  APPRAISAL_STATUS_LABELS,
  APPRAISAL_STATUSES,
  type AppraisalRating,
  type AppraisalRecapQuery,
  type AppraisalStatus,
  ARCHIVE_EXPORT_MAX_ROWS,
  buildWorkbook,
  periodLabel,
  TEMPLATE_CODES,
  TEMPLATES,
  type XlsxCell,
  type XlsxSheet,
} from "@hris/shared";
import { writeAudit } from "../../core/audit.ts";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.ts";
import { getEmployeeBriefs, listActiveEmployeeIds } from "../employee/index.ts";
import { companyExists, getMasterLookup } from "../organization/index.ts";
import * as policy from "./appraisal.policy.ts";
import * as repo from "./appraisal.repository.ts";
import { assignabilityOf, listItem, readAccounts, readPeople } from "./appraisal.service.ts";
import type { RequestContext } from "./appraisal-flow.service.ts";

// Rancangan PK §11: rekap per PT per periode. Cakupan dan orang yang dikecualikan sama dengan daftar
// `scope=hr`, jadi angkanya sama dengan GET /appraisals untuk aktor yang sama.

async function recapScope(ctx: RequestContext, companyId: string) {
  const access = policy.canViewAppraisalRecap(ctx.actor, companyId);
  if (access.decision === "forbidden") throw new ForbiddenError();
  if (access.decision !== "ok" || !(await companyExists(companyId))) throw new NotFoundError();
  return {
    kind: "companies" as const,
    companyIds: [companyId],
    excludedEmployeeIds: access.excludedEmployeeIds,
  };
}
type RecapScope = Awaited<ReturnType<typeof recapScope>>;

async function readAssignability(
  scope: RecapScope,
  period: AppraisalRecapQuery,
  tx: repo.AppraisalTx,
) {
  const ids = await repo.recapAssigneeIds(scope, period, tx);
  const accounts = await readAccounts(ids, tx);
  const subjects = accounts.restricted.size
    ? await repo.recapSubjectIds(scope, period, [...accounts.restricted], tx)
    : [];
  return assignabilityOf({
    employees: await getEmployeeBriefs([...ids, ...subjects], tx),
    ...accounts,
  });
}

/** Rata-rata 2 desimal setengah-naik dari jumlah seperseratus, dengan bilangan bulat. */
const average = (hundredths: number, count: number) =>
  count === 0 ? null : Math.floor((2 * hundredths + count) / (2 * count)) / 100;

/** Semua kueri lewat `tx` (satu snapshot, satu koneksi), berurutan. */
async function summarize(scope: RecapScope, period: AppraisalRecapQuery, tx: repo.AppraisalTx) {
  const assignability = await readAssignability(scope, period, tx);
  const groups = await repo.recapGroups(scope, period, assignability, tx);
  const employeeIds = await listActiveEmployeeIds(period.companyId, scope.excludedEmployeeIds, tx);
  const notCreated = await repo.countWithoutAppraisal(employeeIds, period, tx);
  const approved = groups.filter(({ status }) => status === "APPROVED");
  const sum = (rows: typeof groups, key: "count" | "hundredths" | "needsReassignment") =>
    rows.reduce((total, row) => total + row[key], 0);
  const mean = (rows: typeof groups) => average(sum(rows, "hundredths"), sum(rows, "count"));
  return {
    companyId: period.companyId,
    periodYear: period.periodYear,
    periodSemester: period.periodSemester,
    activeEmployees: employeeIds.length,
    notCreated,
    byStatus: Object.fromEntries(
      APPRAISAL_STATUSES.map((status) => [
        status,
        sum(
          groups.filter((group) => group.status === status),
          "count",
        ),
      ]),
    ) as Record<AppraisalStatus, number>,
    byRating: Object.fromEntries(
      APPRAISAL_RATINGS.map((rating) => [
        rating,
        sum(
          approved.filter((group) => group.rating === rating),
          "count",
        ),
      ]),
    ) as Record<AppraisalRating, number>,
    averagePercentage: mean(approved),
    byTemplate: TEMPLATE_CODES.map((templateCode) => {
      const rows = approved.filter((group) => group.templateCode === templateCode);
      return { templateCode, approved: sum(rows, "count"), averagePercentage: mean(rows) };
    }),
    needsReassignment: sum(groups, "needsReassignment"),
  };
}

export async function recap(ctx: RequestContext, query: AppraisalRecapQuery) {
  const scope = await recapScope(ctx, query.companyId);
  return repo.readSnapshot((tx) => summarize(scope, query, tx));
}

const JAKARTA_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });

/** Catatan dan Area Pengembangan tidak ikut (PK-OD27 a): tidak dibaca dari DB sama sekali. */
export async function exportRecap(
  ctx: RequestContext,
  query: AppraisalRecapQuery,
  now = new Date(),
) {
  const scope = await recapScope(ctx, query.companyId);
  const lookup = await getMasterLookup();
  // Satu snapshot: angka Ringkasan selalu sama dengan jumlah baris Detail. Workbook dibuat setelahnya.
  const { data, rows, directory } = await repo.readSnapshot(async (tx) => {
    const data = await summarize(scope, query, tx);
    if (Object.values(data.byStatus).reduce((a, b) => a + b, 0) > ARCHIVE_EXPORT_MAX_ROWS) {
      throw new BusinessRuleError(
        `Maksimal ${ARCHIVE_EXPORT_MAX_ROWS.toLocaleString("id-ID")} penilaian per ekspor.`,
      );
    }
    const rows = await repo.recapRows(scope, query, tx);
    return { data, rows, directory: await readPeople(rows, tx) };
  });
  const company = lookup.companies.get(query.companyId);
  const items = rows
    .map((row) => listItem(ctx, row, directory))
    .sort(
      (a, b) =>
        (a.employee.fullName ?? "").localeCompare(b.employee.fullName ?? "", "id-ID") ||
        a.id.localeCompare(b.id),
    );

  // Persen ditulis sebagai angka 2 desimal apa adanya (format `percent` xlsx hanya 1 desimal, PK-D3).
  const summary: XlsxCell[][] = [
    ["Uraian", "Jumlah"],
    ["Karyawan aktif", data.activeEmployees],
    ["Belum dibuat", data.notCreated],
    ...APPRAISAL_STATUSES.map((status) => [
      `Status ${APPRAISAL_STATUS_LABELS[status]}`,
      data.byStatus[status],
    ]),
    ["Perlu ganti penilai atau superior", data.needsReassignment],
    ...APPRAISAL_RATINGS.map((rating) => [
      `Predikat ${APPRAISAL_RATING_LABELS[rating]}`,
      data.byRating[rating],
    ]),
    ["Rata-rata persen (Disetujui)", data.averagePercentage],
    ...data.byTemplate.flatMap(({ templateCode, approved, averagePercentage }) => [
      [`${TEMPLATES[templateCode].label}: Disetujui`, approved],
      [`${TEMPLATES[templateCode].label}: rata-rata persen`, averagePercentage],
    ]),
  ];
  const detail: XlsxCell[][] = [
    [
      "NIP",
      "Nama",
      "Jabatan",
      "Divisi",
      "Templat",
      "Status",
      "Penilai",
      "Superior",
      "Total",
      "Maks",
      "Persen (%)",
      "Predikat",
      "Disetujui pada",
      "Revisi",
    ],
    ...items.map((item): XlsxCell[] => [
      item.employee.employeeNumber,
      item.employee.fullName,
      item.employeePositionName,
      item.employeeDepartmentName,
      TEMPLATES[item.templateCode].label,
      APPRAISAL_STATUS_LABELS[item.status],
      item.appraiser?.fullName,
      item.superior?.fullName,
      item.totalScore,
      item.maxScore,
      item.percentage,
      item.rating && APPRAISAL_RATING_LABELS[item.rating],
      // Tanggal kalender Jakarta; penulis xlsx membaca bagian UTC-nya.
      item.approvedAt && new Date(JAKARTA_DATE.format(new Date(item.approvedAt))),
      item.revision,
    ]),
  ];
  const info = [
    `${company?.name ?? ""} | ${periodLabel({ semester: query.periodSemester, year: query.periodYear })}`,
    `Data per ${now.toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" })} WIB. Rahasia, untuk keperluan HR.`,
  ];
  const sheets: XlsxSheet[] = [
    {
      name: "Ringkasan",
      title: "Rekap Penilaian Kinerja",
      info,
      rows: summary,
      autoFilter: false,
    },
    {
      name: "Detail",
      title: "Detail Penilaian Kinerja",
      info,
      rows: detail,
      formats: detail[0]?.map((_, column) => (column === 12 ? "date" : undefined)) ?? [],
    },
  ];
  const bytes = buildWorkbook(
    sheets,
    { title: "Rekap Penilaian Kinerja", creator: "HRIS Arthasia" },
    now,
  );
  await writeAudit({
    actorAccountId: ctx.actor.accountId,
    action: "appraisal.recap.export",
    entityType: "appraisal",
    entityId: null,
    after: {
      companyId: query.companyId,
      periodYear: query.periodYear,
      periodSemester: query.periodSemester,
      rows: items.length,
    },
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
  });
  const code = (company?.code ?? query.companyId).replace(/[^A-Za-z0-9-]+/g, "-");
  return {
    fileName: `rekap-penilaian-kinerja-${code}-${query.periodYear}${query.periodSemester}.xlsx`,
    contentBase64: Buffer.from(bytes).toString("base64"),
  };
}
