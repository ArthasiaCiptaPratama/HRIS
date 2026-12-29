import type { AppraisalListQuery, AppraisalRecapQuery, AppraisalScorePatch } from "@hris/shared";
import { getPrisma } from "../../core/db.ts";
import { type Appraisal, Prisma } from "../../generated/prisma/client.ts";

export type AppraisalTx = Prisma.TransactionClient;
export const transaction = <T>(run: (tx: AppraisalTx) => Promise<T>) =>
  getPrisma().$transaction(run);
export const readSnapshot = <T>(run: (tx: AppraisalTx) => Promise<T>) =>
  getPrisma().$transaction(run, { isolationLevel: "RepeatableRead" });

export const find = (id: string, tx: AppraisalTx = getPrisma()) =>
  tx.appraisal.findFirst({ where: { id, deletedAt: null } });

/** Kolom untuk cek lihat (policy) atas penilaian yang sudah ada di periode itu. */
const existingSelect = {
  id: true,
  employeeId: true,
  companyId: true,
  appraiserId: true,
  superiorId: true,
  status: true,
} as const;

export const findPeriod = (key: Pick<Appraisal, "employeeId" | "periodYear" | "periodSemester">) =>
  getPrisma().appraisal.findFirst({
    where: {
      employeeId: key.employeeId,
      periodYear: key.periodYear,
      periodSemester: key.periodSemester,
      deletedAt: null,
    },
    select: existingSelect,
  });

export const create = (tx: AppraisalTx, data: Prisma.AppraisalUncheckedCreateInput) =>
  tx.appraisal.create({ data });

export type AppraisalChanges = Prisma.AppraisalUncheckedUpdateManyInput;

/**
 * N1: update bersyarat yang sekaligus mengunci baris. `matchUpdatedAt: false` hanya untuk simpan Penilai
 * (autosave paralel, superior diganti HR): status, penilai, revisi, dan hapus tetap dicocokkan.
 */
export async function updateIfCurrent(
  tx: AppraisalTx,
  row: Appraisal,
  accountId: string,
  changes: AppraisalChanges,
  matchUpdatedAt: boolean,
) {
  let previous = row.updatedAt;
  if (!matchUpdatedAt) {
    // `row` may be stale here, so wait for the lock first; otherwise updatedAt could stand still or go back.
    const [locked] = await tx.$queryRaw<{ updatedAt: Date }[]>`
      SELECT updated_at AS "updatedAt" FROM appraisal.appraisals WHERE id = ${row.id}::uuid FOR UPDATE`;
    if (locked) previous = locked.updatedAt;
  }
  return tx.appraisal.updateManyAndReturn({
    where: {
      id: row.id,
      status: row.status,
      appraiserId: row.appraiserId,
      revision: row.revision,
      deletedAt: null,
      ...(matchUpdatedAt ? { updatedAt: row.updatedAt } : {}),
    },
    data: {
      ...changes,
      updatedByAccountId: accountId,
      // Advance even when two writes occur in the same millisecond or their clocks disagree.
      updatedAt: new Date(Math.max(Date.now(), previous.getTime() + 2)),
    },
  });
}

export const finishLockedUpdate = (tx: AppraisalTx, id: string, data: AppraisalChanges) =>
  tx.appraisal.update({ where: { id }, data });

export const scores = (tx: AppraisalTx, appraisalId: string) =>
  tx.appraisalScore.findMany({
    where: { appraisalId },
    orderBy: { criterionCode: "asc" },
    select: { criterionCode: true, score: true },
  });

export async function patchScores(
  tx: AppraisalTx,
  appraisalId: string,
  patches: AppraisalScorePatch[],
) {
  for (const { criterionCode, score } of patches) {
    const key = { appraisalId, criterionCode };
    if (score === null) {
      await tx.appraisalScore.deleteMany({ where: key });
    } else {
      await tx.appraisalScore.upsert({
        where: { appraisalId_criterionCode: key },
        create: { ...key, score },
        update: { score },
      });
    }
  }
}

export const addEvent = (tx: AppraisalTx, data: Prisma.AppraisalEventUncheckedCreateInput) =>
  tx.appraisalEvent.create({ data, select: { id: true } });

/**
 * Putaran isian baru sesudah `since`: ditolak, atau penilai diganti (juga bila kembali ke orang yang sama).
 * `createdAt` event = `updatedAt` baris saat itu (`recordEvent`), jadi sebanding dengan versi klien.
 */
export const restartedSince = (tx: AppraisalTx, appraisalId: string, since: Date) =>
  tx.appraisalEvent.findFirst({
    where: {
      appraisalId,
      action: { in: ["REJECT", "REASSIGN_APPRAISER"] },
      createdAt: { gt: since },
    },
    select: { id: true },
  });

export const events = (tx: AppraisalTx, appraisalId: string) =>
  tx.appraisalEvent.findMany({
    where: { appraisalId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

/**
 * Cakupan daftar dari `appraisalListScope` (policy). Ditulis ulang secara struktural di sini karena
 * repository tidak boleh mengimpor policy (aturan `repository-is-lowest`); typecheck menjamin cocok.
 */
export type AppraisalListScope =
  | { kind: "all"; excludedEmployeeIds: string[] }
  | { kind: "companies"; companyIds: string[]; excludedEmployeeIds: string[] }
  | {
      kind: "appraiser" | "superior" | "self";
      employeeId: string;
      statuses: Appraisal["status"][];
      excludedEmployeeIds: string[];
    }
  | { kind: "empty" };

type Scope = Exclude<AppraisalListScope, { kind: "empty" }>;

type Filters = Partial<Omit<AppraisalListQuery, "page" | "pageSize" | "sort">>;

function filters(scope: Scope, query: Filters) {
  const conditions = [
    Prisma.sql`deleted_at IS NULL`,
    Prisma.sql`employee_id <> ALL(${scope.excludedEmployeeIds}::uuid[])`,
  ];
  if (scope.kind === "companies")
    conditions.push(Prisma.sql`company_id = ANY(${scope.companyIds}::uuid[])`);
  if (scope.kind === "appraiser" || scope.kind === "superior" || scope.kind === "self") {
    const column = {
      appraiser: Prisma.sql`appraiser_id`,
      superior: Prisma.sql`superior_id`,
      self: Prisma.sql`employee_id`,
    }[scope.kind];
    conditions.push(
      Prisma.sql`${column} = ${scope.employeeId}::uuid`,
      Prisma.sql`status = ANY(${scope.statuses}::appraisal."AppraisalStatus"[])`,
    );
  }
  if (query.status)
    conditions.push(Prisma.sql`status = ANY(${query.status}::appraisal."AppraisalStatus"[])`);
  if (query.companyId) conditions.push(Prisma.sql`company_id = ${query.companyId}::uuid`);
  if (query.employeeId) conditions.push(Prisma.sql`employee_id = ${query.employeeId}::uuid`);
  if (query.periodYear) conditions.push(Prisma.sql`period_year = ${query.periodYear}`);
  if (query.periodSemester)
    conditions.push(
      Prisma.sql`period_semester = ${query.periodSemester}::appraisal."AppraisalSemester"`,
    );
  if (query.templateCode) conditions.push(Prisma.sql`template_code = ${query.templateCode}`);
  if (query.rating)
    conditions.push(Prisma.sql`rating = ${query.rating}::appraisal."AppraisalRating"`);
  return Prisma.join(conditions, " AND ");
}

/** Bahan `needsReassignment`: siapa yang siap, dan siapa yang tidak bisa membuka karyawan HO (IAM-D3). */
export interface Assignability {
  /** Aktif + punya akun aktif. */
  readyIds: string[];
  restrictedIds: string[];
  headOfficeEmployeeIds: string[];
}

export const listPeople = (scope: Scope, query: AppraisalListQuery) =>
  getPrisma().$queryRaw<Pick<Appraisal, "employeeId" | "appraiserId" | "superiorId">[]>`
    SELECT DISTINCT employee_id AS "employeeId", appraiser_id AS "appraiserId", superior_id AS "superiorId"
    FROM appraisal.appraisals WHERE ${filters(scope, query)}
  `;

/** Peran yang sedang ditunggu tidak bisa bertindak. Dipakai daftar dan rekap. */
function needsReassignmentSql(people: Assignability) {
  const blocked = (person: Prisma.Sql) => Prisma.sql`(
        NOT COALESCE(${person} = ANY(${people.readyIds}::uuid[]), false)
        OR (${person} = ANY(${people.restrictedIds}::uuid[])
            AND employee_id = ANY(${people.headOfficeEmployeeIds}::uuid[]))
      )`;
  return Prisma.sql`(
        (status = 'AWAITING_APPRAISER' AND ${blocked(Prisma.sql`appraiser_id`)})
        OR (status IN ('AWAITING_APPRAISER', 'AWAITING_SUPERIOR')
            AND ${blocked(Prisma.sql`superior_id`)})
      )`;
}

type DirectoryFilters = {
  matchedEmployeeIds?: string[];
  orderedEmployeeIds?: string[];
  assignability?: Assignability;
};

export async function list(scope: Scope, query: AppraisalListQuery, directory: DirectoryFilters) {
  const { matchedEmployeeIds: matches, orderedEmployeeIds: names, assignability } = directory;
  const needsReassignment = assignability ? needsReassignmentSql(assignability) : Prisma.sql`false`;
  const where = Prisma.sql`${filters(scope, query)}
    ${matches ? Prisma.sql`AND employee_id = ANY(${matches}::uuid[])` : Prisma.empty}
    ${query.needsReassignment ? Prisma.sql`AND ${needsReassignment}` : Prisma.empty}`;

  const nameOrder = Prisma.sql`array_position(${names ?? []}::uuid[], employee_id)`;
  const order = {
    "period:desc": Prisma.sql`period_year DESC, period_semester DESC`,
    "period:asc": Prisma.sql`period_year ASC, period_semester ASC`,
    "employeeName:asc": Prisma.sql`${nameOrder} ASC NULLS LAST`,
    "employeeName:desc": Prisma.sql`${nameOrder} DESC NULLS LAST`,
    "percentage:asc": Prisma.sql`percentage ASC NULLS LAST`,
    "percentage:desc": Prisma.sql`percentage DESC NULLS LAST`,
    "updatedAt:desc": Prisma.sql`updated_at DESC`,
  }[query.sort];

  return readSnapshot(async (tx) => {
    const [page, counts] = await Promise.all([
      tx.$queryRaw<{ id: string; needsReassignment: boolean }[]>`
        SELECT id, ${needsReassignment} AS "needsReassignment"
        FROM appraisal.appraisals WHERE ${where} ORDER BY ${order}, id
        LIMIT ${query.pageSize} OFFSET ${BigInt(query.page - 1) * BigInt(query.pageSize)}
      `,
      tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM appraisal.appraisals WHERE ${where}
      `,
    ]);
    const rows = await tx.appraisal.findMany({
      where: { id: { in: page.map(({ id }) => id) } },
      omit: { notes: true, developmentAreas: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      rows: page.flatMap(({ id, needsReassignment }) => {
        const row = byId.get(id);
        return row ? [{ row, needsReassignment }] : [];
      }),
      total: counts[0]?.total ?? 0,
    };
  });
}

export async function taskCounts(appraiser: AppraisalListScope, superior: AppraisalListScope) {
  const count = (scope: AppraisalListScope, status: AppraisalListQuery["status"]) =>
    scope.kind === "empty"
      ? [{ total: 0 }]
      : getPrisma().$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS total FROM appraisal.appraisals
          WHERE ${filters(scope, { status })}
        `;
  const [[appraisals], [approvals]] = await Promise.all([
    count(appraiser, ["AWAITING_APPRAISER"]),
    count(superior, ["AWAITING_SUPERIOR"]),
  ]);
  return { toAppraise: appraisals?.total ?? 0, toApprove: approvals?.total ?? 0 };
}

export async function existingDrafts(
  employeeIds: string[],
  period: Pick<Appraisal, "periodYear" | "periodSemester">,
) {
  const rows = await getPrisma().appraisal.findMany({
    where: {
      employeeId: { in: employeeIds },
      periodYear: period.periodYear,
      periodSemester: period.periodSemester,
      deletedAt: null,
    },
    select: existingSelect,
  });
  return new Map(rows.map((row) => [row.employeeId, row]));
}

// --- Rekap per PT per periode (§11). `filters()` sama dengan daftar, jadi angkanya tidak bisa berbeda. ---

/** Penilai & superior dari penilaian yang masih berjalan di periode itu. */
export async function recapAssigneeIds(
  scope: Scope,
  period: AppraisalRecapQuery,
  tx: AppraisalTx = getPrisma(),
) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT person.id FROM appraisal.appraisals
    CROSS JOIN LATERAL (VALUES (appraiser_id), (superior_id)) AS person(id)
    WHERE ${filters(scope, { ...period, status: ["AWAITING_APPRAISER", "AWAITING_SUPERIOR"] })}
      AND person.id IS NOT NULL
  `;
  return rows.map(({ id }) => id);
}

/** Karyawan yang dinilai oleh salah satu `assigneeIds` di periode itu. */
export async function recapSubjectIds(
  scope: Scope,
  period: AppraisalRecapQuery,
  assigneeIds: string[],
  tx: AppraisalTx = getPrisma(),
) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT employee_id AS id FROM appraisal.appraisals WHERE ${filters(scope, period)}
      AND (appraiser_id = ANY(${assigneeIds}::uuid[]) OR superior_id = ANY(${assigneeIds}::uuid[]))
  `;
  return rows.map(({ id }) => id);
}

/** Paling banyak satu baris per (status, templat, predikat); persen dijumlah sebagai seperseratus bulat. */
export const recapGroups = (
  scope: Scope,
  period: AppraisalRecapQuery,
  assignability: Assignability,
  tx: AppraisalTx = getPrisma(),
) =>
  tx.$queryRaw<
    (Pick<Appraisal, "status" | "templateCode" | "rating"> & {
      count: number;
      hundredths: number;
      needsReassignment: number;
    })[]
  >`
    SELECT status, template_code AS "templateCode", rating, count(*)::int AS count,
      COALESCE(sum(percentage * 100), 0)::int AS hundredths,
      count(*) FILTER (WHERE ${needsReassignmentSql(assignability)})::int AS "needsReassignment"
    FROM appraisal.appraisals WHERE ${filters(scope, period)}
    GROUP BY status, template_code, rating
  `;

/** Berapa dari `employeeIds` yang belum punya penilaian aktif di periode itu, di PT mana pun (PK-D4). */
export async function countWithoutAppraisal(
  employeeIds: string[],
  { periodYear, periodSemester }: AppraisalRecapQuery,
  tx: AppraisalTx = getPrisma(),
) {
  const [row] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM unnest(${employeeIds}::uuid[]) AS employee(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM appraisal.appraisals
      WHERE employee_id = employee.id AND deleted_at IS NULL AND period_year = ${periodYear}
        AND period_semester = ${periodSemester}::appraisal."AppraisalSemester"
    )
  `;
  return row?.count ?? 0;
}

export async function recapRows(
  scope: Scope,
  period: AppraisalRecapQuery,
  tx: AppraisalTx = getPrisma(),
) {
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM appraisal.appraisals WHERE ${filters(scope, period)}
  `;
  return tx.appraisal.findMany({
    where: { id: { in: found.map(({ id }) => id) } },
    omit: { notes: true, developmentAreas: true },
  });
}
