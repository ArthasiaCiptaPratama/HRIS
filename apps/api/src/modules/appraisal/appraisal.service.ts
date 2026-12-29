import {
  APPRAISAL_BULK_MAX,
  APPRAISAL_PERIOD_EXISTS,
  type AppraisalBulkDraftInput,
  type AppraisalCreateInput,
  type AppraisalListQuery,
  type AppraisalReassignInput,
  type AppraisalUpdateInput,
  maxScore,
  ROLE,
  TEMPLATE_CODES,
  TEMPLATE_REVISION,
  TEMPLATES,
} from "@hris/shared";
import { isHiddenEmployee } from "../../core/access/index.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import type { Appraisal } from "../../generated/prisma/client.ts";
import {
  type EmployeeBrief,
  getCandidateEmployeeIds,
  getEmployeeBriefs,
  listEmployeeBriefs,
} from "../employee/index.ts";
import { getEmployeeAccountStates } from "../iam/index.ts";
import { companyExists, getMasterLookup, type MasterLookup } from "../organization/index.ts";
import * as policy from "./appraisal.policy.ts";
import * as repo from "./appraisal.repository.ts";
import {
  type AppraisalWarning,
  type AssigneeIssue,
  applyTransition,
  audit,
  auditReassignment,
  auditState,
  enforce,
  enforcePeople,
  type FlowAction,
  lock,
  type PeopleDirectory,
  publicWarnings,
  type RequestContext,
  recordEvent,
  requireReadyPeople,
  type resultOf,
  scoringTemplate,
  templateCode,
  warningsFor,
} from "./appraisal-flow.service.ts";
import {
  notifyBulkSent,
  notifyReassigned,
  notifyTransition,
  type SentAppraisal,
} from "./appraisal-notify.service.ts";
import { buildAppraisalPdf } from "./appraisal-pdf.ts";

type PersonIds = Pick<Appraisal, "employeeId" | "appraiserId" | "superiorId">;
type Score = { criterionCode: string; score: number };
type ScoredAppraisal = { row: Appraisal; scores: Score[] };
type Expected = { expectedUpdatedAt?: string | undefined };
type UpdateInput = AppraisalUpdateInput &
  Expected & { expectedRevision?: number | undefined; baseUpdatedAt?: string | undefined };

const uniqueIds = (ids: (string | null | undefined)[]) => [
  ...new Set(ids.filter((id): id is string => Boolean(id))),
];

function assignees(rows: PersonIds[]) {
  return uniqueIds(rows.flatMap(({ appraiserId, superiorId }) => [appraiserId, superiorId]));
}

export async function readAccounts(assigneeIds: string[], tx?: repo.AppraisalTx) {
  const active = (await getEmployeeAccountStates(assigneeIds, tx)).filter((a) => a.isActive);
  return {
    accounts: new Set(active.map((a) => a.employeeId)),
    restricted: new Set(active.filter((a) => a.restrictHeadOffice).map((a) => a.employeeId)),
  };
}

export async function readPeople(
  rows: PersonIds[],
  tx?: repo.AppraisalTx,
): Promise<PeopleDirectory> {
  const assignedIds = assignees(rows);
  const employees = await getEmployeeBriefs(
    uniqueIds([...rows.map(({ employeeId }) => employeeId), ...assignedIds]),
    tx,
  );
  return { employees, ...(await readAccounts(assignedIds, tx)) };
}

/** Bahan `needsReassignment` di SQL; aturannya sama dengan `warningsFor`. */
export const assignabilityOf = (directory: PeopleDirectory): repo.Assignability => ({
  readyIds: [...directory.accounts].filter((id) => directory.employees.get(id)?.isActive),
  restrictedIds: [...directory.restricted],
  headOfficeEmployeeIds: directory.restricted.size
    ? [...directory.employees.values()].filter((e) => e.isHeadOffice).map(({ id }) => id)
    : [],
});

function assertHr(ctx: RequestContext) {
  if (ctx.actor.role !== ROLE.SUPER_ADMIN && ctx.actor.role !== ROLE.HR_ADMIN) {
    throw new ForbiddenError();
  }
}

function personForHr(ctx: RequestContext, directory: Map<string, EmployeeBrief>, id: string) {
  const person = directory.get(id);
  if (!person || isHiddenEmployee(ctx.actor, id)) throw new NotFoundError();
  return person;
}

type PersonRole = "employee" | "appraiser" | "superior";
const PERSON_RULES: Record<PersonRole, { candidate: string; inactive: string }> = {
  employee: {
    candidate: "Calon karyawan belum bisa dinilai.",
    inactive: "Karyawan yang dinilai harus aktif.",
  },
  appraiser: {
    candidate: "Calon karyawan tidak bisa menjadi penilai.",
    inactive: "Penilai harus karyawan aktif.",
  },
  superior: {
    candidate: "Calon karyawan tidak bisa menjadi superior.",
    inactive: "Superior harus karyawan aktif.",
  },
};

/**
 * PK-T2 (1): calon onboarding & karyawan nonaktif ditolak (422) sebagai karyawan/penilai/superior.
 * Calon tidak pernah tercatat di appraisal, jadi batal calon (hapus-keras) tidak kena FK RESTRICT.
 * `directory` hanya berisi karyawan resmi; id di luar itu dicek apakah calon, selain itu 404.
 */
async function assertAssignable(
  ctx: RequestContext,
  directory: Map<string, EmployeeBrief>,
  people: readonly (readonly [PersonRole, string | null | undefined])[],
) {
  const named = people.flatMap(([role, id]) => (id ? [[role, id] as const] : []));
  if (named.some(([, id]) => isHiddenEmployee(ctx.actor, id))) throw new NotFoundError();
  const missing = named.filter(([, id]) => !directory.has(id)).map(([, id]) => id);
  const candidates = missing.length ? await getCandidateEmployeeIds(missing) : new Set<string>();
  for (const [role, id] of named) {
    const person = directory.get(id);
    if (!person && candidates.has(id)) throw new BusinessRuleError(PERSON_RULES[role].candidate);
    if (!person) throw new NotFoundError();
    if (!person.isActive) throw new BusinessRuleError(PERSON_RULES[role].inactive);
  }
}

async function loadVisible(ctx: RequestContext, id: string, tx?: repo.AppraisalTx) {
  const row = await repo.find(id, tx);
  if (!row || !policy.canViewAppraisal(ctx.actor, row)) throw new NotFoundError();
  return row;
}

const withScores = async (tx: repo.AppraisalTx, row: Appraisal): Promise<ScoredAppraisal> => ({
  row,
  scores: await repo.scores(tx, row.id),
});

export function listItem(
  ctx: RequestContext,
  row: Omit<Appraisal, "notes" | "developmentAreas">,
  directory: PeopleDirectory,
) {
  const person = (id: string | null, positionName: string | null) => {
    if (!id || isHiddenEmployee(ctx.actor, id)) return null;
    const current = directory.employees.get(id);
    return {
      id,
      fullName: current?.fullName ?? null,
      positionName,
      isActive: current?.isActive ?? false,
      hasActiveAccount: directory.accounts.has(id),
    };
  };
  const employee = directory.employees.get(row.employeeId);

  return {
    id: row.id,
    status: row.status,
    revision: row.revision,
    employee: {
      id: row.employeeId,
      fullName: employee?.fullName ?? null,
      employeeNumber: employee?.employeeNumber ?? null,
    },
    companyId: row.companyId,
    templateCode: templateCode(row.templateCode),
    templateRevision: row.templateRevision,
    periodYear: row.periodYear,
    periodSemester: row.periodSemester,
    employeePositionName: row.employeePositionName,
    employeeGradeName: row.employeeGradeName,
    employeeDepartmentName: row.employeeDepartmentName,
    appraiser: person(row.appraiserId, row.appraiserPositionName),
    superior: person(row.superiorId, row.superiorPositionName),
    maxScore: row.maxScore,
    totalScore: row.totalScore,
    percentage: row.percentage === null ? null : Number(row.percentage),
    rating: row.rating,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function detail(
  ctx: RequestContext,
  { row, scores }: ScoredAppraisal,
  directory = readPeople([row]),
) {
  return {
    ...listItem(ctx, row, await directory),
    scores,
    notes: row.notes,
    developmentAreas: row.developmentAreas,
    can: policy.appraisalActions(ctx.actor, row),
  };
}

const withWarnings = async (ctx: RequestContext, snapshot: ScoredAppraisal) => {
  const directory = await readPeople([snapshot.row]);
  return {
    data: await detail(ctx, snapshot, Promise.resolve(directory)),
    warnings: publicWarnings(warningsFor(snapshot.row, directory)).map((code) => ({ code })),
  };
};

export function templates(ctx: RequestContext) {
  if (!policy.canViewAppraisalTemplates(ctx.actor)) throw new ForbiddenError();
  return TEMPLATE_CODES.map((code) => ({
    ...TEMPLATES[code],
    revision: TEMPLATE_REVISION,
    maxScore: maxScore(code),
    criteria: TEMPLATES[code].criteria.map((criterion) => ({
      ...criterion,
      descriptors: [...criterion.descriptors] as [string, string, string, string],
    })),
    bands: [...TEMPLATES[code].bands],
  }));
}

export async function list(ctx: RequestContext, query: AppraisalListQuery) {
  const scope = policy.appraisalListScope(ctx.actor, query.scope);
  if (!scope) throw new ForbiddenError();
  const isHr = scope.kind === "all" || scope.kind === "companies";
  if (query.needsReassignment && !isHr) throw new ForbiddenError();
  const meta = { page: query.page, pageSize: query.pageSize, total: 0 };
  if (scope.kind === "empty") return { data: [], meta };

  const byName = query.sort.startsWith("employeeName:");
  const candidates = isHr || query.q || byName ? await repo.listPeople(scope, query) : [];
  const directory = candidates.length ? await readPeople(candidates) : undefined;
  const q = query.q?.toLocaleLowerCase("id-ID");
  const subjects = [...new Set(candidates.map(({ employeeId }) => employeeId))].flatMap((id) => {
    const employee = directory?.employees.get(id);
    return employee ? [employee] : [];
  });

  const result = await repo.list(scope, query, {
    ...(q
      ? {
          matchedEmployeeIds: subjects
            .filter(
              ({ fullName, employeeNumber }) =>
                fullName.toLocaleLowerCase("id-ID").includes(q) ||
                employeeNumber?.toLocaleLowerCase("id-ID").includes(q),
            )
            .map(({ id }) => id),
        }
      : {}),
    ...(byName
      ? {
          orderedEmployeeIds: subjects
            .sort(
              (a, b) => a.fullName.localeCompare(b.fullName, "id-ID") || a.id.localeCompare(b.id),
            )
            .map(({ id }) => id),
        }
      : {}),
    ...(isHr
      ? {
          assignability: assignabilityOf(
            directory ?? { employees: new Map(), accounts: new Set(), restricted: new Set() },
          ),
        }
      : {}),
  });
  const pagePeople = await readPeople(result.rows.map(({ row }) => row));
  return {
    data: result.rows.map(({ row, needsReassignment }) => ({
      ...listItem(ctx, row, pagePeople),
      ...(isHr
        ? {
            needsReassignment,
            employeeInactive: pagePeople.employees.get(row.employeeId)?.isActive === false,
          }
        : {}),
    })),
    meta: { ...meta, total: result.total },
  };
}

export async function myTasks(ctx: RequestContext) {
  const appraiser = policy.appraisalListScope(ctx.actor, "appraiser");
  const superior = policy.appraisalListScope(ctx.actor, "superior");
  if (!appraiser || !superior) throw new ForbiddenError();
  return repo.taskCounts(appraiser, superior);
}

export async function get(ctx: RequestContext, id: string) {
  return detail(
    ctx,
    await repo.readSnapshot(async (tx) => withScores(tx, await loadVisible(ctx, id, tx))),
  );
}

function position(lookup: MasterLookup, employee: EmployeeBrief) {
  const result = lookup.positions.get(employee.positionId);
  if (!result) throw new BusinessRuleError("Data jabatan tidak tersedia.");
  return result;
}

function draftPlan(
  ctx: RequestContext,
  employee: EmployeeBrief,
  input: AppraisalCreateInput,
  directory: Map<string, EmployeeBrief>,
  lookup: MasterLookup,
) {
  const defaultPerson = (id: string | null | undefined, exclude: (string | null)[]) =>
    id && !exclude.includes(id) && directory.get(id)?.isActive && !isHiddenEmployee(ctx.actor, id)
      ? id
      : null;
  const appraiserId =
    input.appraiserId === undefined
      ? defaultPerson(employee.managerId, [employee.id, input.superiorId ?? null])
      : input.appraiserId;
  const superiorId =
    input.superiorId === undefined
      ? defaultPerson(appraiserId ? directory.get(appraiserId)?.managerId : null, [
          employee.id,
          appraiserId,
        ])
      : input.superiorId;
  const people = { employeeId: employee.id, appraiserId, superiorId };
  enforcePeople(policy.appraisalPeopleViolation(people, { actorEmployeeId: ctx.actor.employeeId }));
  // N3: `input`, bukan `people`; penilai/superior bawaan yang kebetulan aktor tetap boleh.
  enforcePeople(policy.appraisalSelfAssignViolation(ctx.actor.employeeId, input));
  const job = position(lookup, employee);
  const department = lookup.departments.get(job.departmentId);
  if (!department) throw new BusinessRuleError("Data divisi tidak tersedia.");
  return {
    ...people,
    companyId: employee.companyId,
    employeePositionName: job.name,
    employeeDepartmentName: department.name,
    employeeGradeName: employee.gradeId
      ? (lookup.grades.get(employee.gradeId)?.name ?? null)
      : null,
    appraiserPositionName: appraiserId
      ? position(lookup, personForHr(ctx, directory, appraiserId)).name
      : null,
    superiorPositionName: superiorId
      ? position(lookup, personForHr(ctx, directory, superiorId)).name
      : null,
    templateCode: input.templateCode,
    templateRevision: TEMPLATE_REVISION,
    maxScore: maxScore(input.templateCode),
    periodYear: input.periodYear,
    periodSemester: input.periodSemester,
    createdByAccountId: ctx.actor.accountId,
    updatedByAccountId: ctx.actor.accountId,
  };
}

async function draftDirectory(employees: EmployeeBrief[], inputs: AppraisalCreateInput[]) {
  const seed = uniqueIds(
    inputs
      .flatMap(({ appraiserId, superiorId }) => [appraiserId, superiorId])
      .concat(employees.map(({ managerId }) => managerId)),
  );
  const people = await getEmployeeBriefs(seed);
  const managerIds = uniqueIds([...people.values()].map(({ managerId }) => managerId)).filter(
    (id) => !people.has(id),
  );
  for (const [id, person] of await getEmployeeBriefs(managerIds)) people.set(id, person);
  // Karyawan yang dinilai ikut: `warningsFor` perlu tahu ia HO atau bukan.
  for (const employee of employees) people.set(employee.id, employee);
  return people;
}

/** `sent` terisi bila langsung dikirim; pemanggil memberi tahu Penilai (satuan atau sekali per massal). */
async function insertDraft(
  ctx: RequestContext,
  plan: ReturnType<typeof draftPlan>,
  sendNow: boolean,
  warnings: AssigneeIssue[],
) {
  return repo.transaction(async (tx): Promise<{ row: Appraisal; sent?: SentAppraisal }> => {
    const row = await repo.create(tx, plan);
    await recordEvent(tx, ctx, row, "CREATE", null);
    await audit(tx, ctx, "create", row.id, auditState(row));
    if (!sendNow) return { row };
    const sent = await applyTransition(tx, ctx, row, "SEND_TO_APPRAISER", { warnings });
    return { row: sent.row, sent };
  });
}

const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
const duplicate = () =>
  new ConflictError("Penilaian untuk periode ini sudah ada.", [
    { reason: APPRAISAL_PERIOD_EXISTS },
  ]);

export async function create(ctx: RequestContext, input: AppraisalCreateInput) {
  assertHr(ctx);
  const employees = await getEmployeeBriefs([input.employeeId]);
  // Calon tidak ada di `employees` → 422; tidak ditemukan → 404 (personForHr).
  if (!employees.has(input.employeeId)) {
    await assertAssignable(ctx, employees, [["employee", input.employeeId]]);
  }
  const employee = personForHr(ctx, employees, input.employeeId);
  if (
    !policy.isAppraisalHr(ctx.actor, { companyId: employee.companyId, employeeId: employee.id })
  ) {
    throw new ForbiddenError();
  }
  if (!employee.isActive) throw new BusinessRuleError(PERSON_RULES.employee.inactive);
  enforcePeople(
    policy.appraisalPeopleViolation(
      { employeeId: employee.id, appraiserId: null, superiorId: null },
      { actorEmployeeId: ctx.actor.employeeId },
    ),
  );
  if (await repo.findPeriod(input)) throw duplicate();
  const [people, lookup] = await Promise.all([
    draftDirectory([employee], [input]),
    getMasterLookup(),
  ]);
  await assertAssignable(ctx, people, [
    ["appraiser", input.appraiserId],
    ["superior", input.superiorId],
  ]);
  const plan = draftPlan(ctx, employee, input, people, lookup);
  const accounts = await readAccounts(assignees([plan]));
  const codes = warningsFor(plan, { employees: people, ...accounts });
  let created: Awaited<ReturnType<typeof insertDraft>>;
  try {
    created = await insertDraft(ctx, plan, input.sendNow === true, codes);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate();
    throw error;
  }
  if (created.sent) await notifyTransition("SEND_TO_APPRAISER", created.sent);
  return withWarnings(ctx, { row: created.row, scores: [] });
}

export const BULK_OUTCOMES = [
  "CREATED",
  "EXISTS",
  "INACTIVE",
  "NOT_IN_COMPANY",
  "SELF",
  "SEND_BLOCKED",
] as const;
type BulkResult = {
  employeeId: string;
  outcome: (typeof BULK_OUTCOMES)[number];
  appraisalId?: string;
  warnings?: AppraisalWarning[];
};

/** PT snapshot bisa di luar cakupan HR (karyawan pindah PT): id hanya bila aktor boleh melihatnya. */
const existsResult = (
  ctx: RequestContext,
  employeeId: string,
  row: Awaited<ReturnType<typeof repo.findPeriod>>,
): BulkResult => ({
  employeeId,
  outcome: "EXISTS",
  ...(row && policy.canViewAppraisal(ctx.actor, row) ? { appraisalId: row.id } : {}),
});

export async function bulkDrafts(ctx: RequestContext, input: AppraisalBulkDraftInput) {
  assertHr(ctx);
  const access = policy.canViewAppraisalRecap(ctx.actor, input.companyId);
  if (access.decision !== "ok" || !(await companyExists(input.companyId)))
    throw new NotFoundError();

  const employeeIds = input.employeeIds ? uniqueIds(input.employeeIds) : undefined;
  const people = employeeIds
    ? await getEmployeeBriefs(employeeIds)
    : new Map(
        (
          await listEmployeeBriefs({
            actor: ctx.actor,
            companyIds: [input.companyId],
            isActive: true,
            limit: APPRAISAL_BULK_MAX + 1,
          })
        ).map((employee) => [employee.id, employee]),
      );
  const ids = employeeIds ?? [...people.keys()];
  if (ids.length > APPRAISAL_BULK_MAX) throw bulkLimit();

  const overrides = new Map(input.overrides?.map((override) => [override.employeeId, override]));
  const candidates: { employee: EmployeeBrief; draft: AppraisalCreateInput; index: number }[] = [];
  const results: BulkResult[] = Array.from({ length: ids.length });
  for (const [index, employeeId] of ids.entries()) {
    const employee = people.get(employeeId);
    if (
      !employee ||
      employee.companyId !== input.companyId ||
      isHiddenEmployee(ctx.actor, employeeId)
    ) {
      results[index] = { employeeId, outcome: "NOT_IN_COMPANY" };
    } else if (!employee.isActive) {
      results[index] = { employeeId, outcome: "INACTIVE" };
    } else if (employeeId === ctx.actor.employeeId) {
      results[index] = { employeeId, outcome: "SELF" };
    } else {
      const override = overrides.get(employeeId);
      candidates.push({
        employee,
        draft: {
          employeeId,
          periodYear: input.periodYear,
          periodSemester: input.periodSemester,
          templateCode: override?.templateCode ?? input.templateCode,
          appraiserId: override?.appraiserId,
          superiorId: override?.superiorId,
        },
        index,
      });
    }
  }

  const existing = await repo.existingDrafts(
    candidates.map(({ employee }) => employee.id),
    input,
  );
  const pending = candidates.filter(({ employee, index }) => {
    const row = existing.get(employee.id);
    if (row) results[index] = existsResult(ctx, employee.id, row);
    return !row;
  });
  const [directory, lookup] = await Promise.all([
    draftDirectory(
      pending.map(({ employee }) => employee),
      pending.map(({ draft }) => draft),
    ),
    getMasterLookup(),
  ]);
  await assertAssignable(
    ctx,
    directory,
    pending.flatMap(({ draft }) => [
      ["appraiser", draft.appraiserId] as const,
      ["superior", draft.superiorId] as const,
    ]),
  );
  const plans = pending.map(({ employee, draft, index }) => ({
    index,
    plan: draftPlan(ctx, employee, draft, directory, lookup),
  }));
  const accounts = await readAccounts(assignees(plans.map(({ plan }) => plan)));

  const sent: SentAppraisal[] = [];
  let failure: PromiseRejectedResult | undefined;
  // Leave a connection available for other API requests while processing the batch.
  for (let start = 0; start < plans.length && !failure; start += 4) {
    // `allSettled`: yang sekelompok dengan baris gagal bisa saja tetap commit; tunggu supaya ikut teraudit.
    const settled = await Promise.allSettled(
      plans.slice(start, start + 4).map(async ({ index, plan }) => {
        const employeeId = plan.employeeId;
        const codes = warningsFor(plan, { employees: directory, ...accounts });
        const sendBlocked = input.sendNow === true && codes.length > 0;
        try {
          const created = await insertDraft(
            ctx,
            plan,
            input.sendNow === true && !sendBlocked,
            codes,
          );
          results[index] = {
            employeeId,
            outcome: sendBlocked ? "SEND_BLOCKED" : "CREATED",
            appraisalId: created.row.id,
            warnings: publicWarnings(codes),
          };
          if (created.sent) sent.push(created.sent);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          results[index] = existsResult(ctx, employeeId, await repo.findPeriod(plan));
        }
      }),
    );
    failure = settled.find((result) => result.status === "rejected");
  }
  // Error di tengah: draf sebelumnya sudah commit, jadi tetap diaudit dan Penilainya tetap diberi tahu.
  // Baris yang belum diproses kosong di `results`; permintaan yang diulang menjawab EXISTS untuk yang sudah.
  const done = results.filter((result) => result !== undefined);
  const made = done.filter(({ outcome }) => outcome === "CREATED" || outcome === "SEND_BLOCKED");
  const [audited] = await Promise.allSettled([
    repo.transaction((tx) =>
      audit(tx, ctx, "bulk_create", null, {
        companyId: input.companyId,
        periodYear: input.periodYear,
        periodSemester: input.periodSemester,
        templateCode: input.templateCode,
        outcomes: Object.fromEntries(
          BULK_OUTCOMES.map((code) => [
            code,
            done.filter(({ outcome }) => outcome === code).length,
          ]),
        ),
        appraisalIds: made.map(({ appraisalId }) => appraisalId),
        ...(failure ? { incomplete: true } : {}),
      }),
    ),
  ]);
  await notifyBulkSent(sent);
  if (failure) throw failure.reason;
  if (audited.status === "rejected") throw audited.reason;
  return { created: made.length, skipped: results.length - made.length, results };
}

export const bulkLimit = () =>
  new BusinessRuleError(`Draf massal dibatasi ${APPRAISAL_BULK_MAX} karyawan per permintaan.`);

function assigneeChanges(
  ctx: RequestContext,
  row: Appraisal,
  input: { appraiserId?: string | null | undefined; superiorId?: string | null | undefined },
) {
  const next = {
    employeeId: row.employeeId,
    appraiserId: input.appraiserId === undefined ? row.appraiserId : input.appraiserId,
    superiorId: input.superiorId === undefined ? row.superiorId : input.superiorId,
  };
  const changed = {
    appraiser: next.appraiserId !== row.appraiserId,
    superior: next.superiorId !== row.superiorId,
  };
  return {
    next,
    changed,
    assigned: {
      appraiserId: changed.appraiser ? next.appraiserId : undefined,
      superiorId: changed.superior ? next.superiorId : undefined,
    },
    snapshot: async (employees: Map<string, EmployeeBrief>) => {
      if (!changed.appraiser && !changed.superior) return {};
      await assertAssignable(ctx, employees, [
        ["appraiser", changed.appraiser ? next.appraiserId : null],
        ["superior", changed.superior ? next.superiorId : null],
      ]);
      const lookup = await getMasterLookup();
      const job = (id: string | null) =>
        id ? position(lookup, personForHr(ctx, employees, id)).name : null;
      return {
        ...(changed.appraiser
          ? {
              appraiserId: next.appraiserId,
              appraiserPositionName: job(next.appraiserId),
            }
          : {}),
        ...(changed.superior
          ? {
              superiorId: next.superiorId,
              superiorPositionName: job(next.superiorId),
            }
          : {}),
      };
    },
  };
}

export async function patch(ctx: RequestContext, id: string, input: UpdateInput) {
  const { expectedUpdatedAt, expectedRevision, baseUpdatedAt, ...body } = input;
  const row = await loadVisible(ctx, id);
  const fields = Object.keys(body);
  enforce(policy.checkAppraisalPatch(ctx.actor, row, fields), row);
  const { scores, notes, developmentAreas, templateCode, periodYear, periodSemester } = body;
  const changes: repo.AppraisalChanges = { notes, developmentAreas, periodYear, periodSemester };

  if (row.status === "DRAFT") {
    const people = assigneeChanges(ctx, row, body);
    enforcePeople(policy.appraisalPeopleViolation(people.next));
    enforcePeople(policy.appraisalSelfAssignViolation(ctx.actor.employeeId, people.assigned));
    if (people.changed.appraiser || people.changed.superior) {
      const directory = await getEmployeeBriefs(assignees([people.next]));
      Object.assign(changes, await people.snapshot(directory));
    }
    if (templateCode && templateCode !== row.templateCode) {
      Object.assign(changes, {
        templateCode,
        templateRevision: TEMPLATE_REVISION,
        maxScore: maxScore(templateCode),
      });
    }
  }
  if (scores?.length) {
    const codes = new Set(TEMPLATES[scoringTemplate(row)].criteria.map(({ code }) => code));
    if (scores.some(({ criterionCode }) => !codes.has(criterionCode))) {
      throw new ValidationError(undefined, "Kode kriteria tidak berlaku untuk templat penilaian.");
    }
  }
  let snapshot: ScoredAppraisal;
  try {
    snapshot = await repo.transaction(async (tx) => {
      const updated = await lock(tx, ctx, row, changes, {
        expectedUpdatedAt,
        expectedRevision,
        baseUpdatedAt,
        allowParallelEdits: row.status === "AWAITING_APPRAISER",
      });
      if (scores?.length) await repo.patchScores(tx, id, scores);
      if (row.status === "DRAFT") {
        await audit(
          tx,
          ctx,
          "update",
          id,
          {
            ...auditState(updated),
            changedFields: fields.filter((field) =>
              policy.APPRAISAL_HR_PATCH_FIELDS.some(
                (key) => key === field && row[key] !== updated[key],
              ),
            ),
          },
          auditState(row),
        );
      }
      return withScores(tx, updated);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate();
    throw error;
  }
  return withWarnings(ctx, snapshot);
}

export async function transition(
  ctx: RequestContext,
  id: string,
  action: Exclude<FlowAction, "DELETE">,
  options: Expected & { note?: string | undefined; now?: Date } = {},
) {
  const row = await loadVisible(ctx, id);
  const ready =
    action === "SEND_TO_APPRAISER" || action === "SUBMIT"
      ? warningsFor(row, await readPeople([row]))
      : undefined;
  const { sent, snapshot } = await repo.transaction(async (tx) => {
    const sent = await applyTransition(tx, ctx, row, action, {
      ...options,
      ...(ready ? { warnings: ready } : {}),
    });
    return { sent, snapshot: await withScores(tx, sent.row) };
  });
  await notifyTransition(action, sent);
  return detail(ctx, snapshot);
}

export async function reopen(
  ctx: RequestContext,
  id: string,
  { reason, expectedUpdatedAt }: Expected & { reason: string },
) {
  const { sent, snapshot } = await repo.transaction(async (tx) => {
    const row = await loadVisible(ctx, id, tx);
    const sent = await applyTransition(tx, ctx, row, "REOPEN", { note: reason, expectedUpdatedAt });
    return { sent, snapshot: await withScores(tx, sent.row) };
  });
  await notifyTransition("REOPEN", sent);
  return withWarnings(ctx, snapshot);
}

export async function reassign(
  ctx: RequestContext,
  id: string,
  { expectedUpdatedAt, ...input }: AppraisalReassignInput & Expected,
) {
  const row = await loadVisible(ctx, id);
  if (input.appraiserId !== undefined)
    enforce(
      policy.checkAppraisalAction(ctx.actor, row, "reassignAppraiser"),
      row,
      expectedUpdatedAt,
    );
  if (input.superiorId !== undefined)
    enforce(
      policy.checkAppraisalAction(ctx.actor, row, "reassignSuperior"),
      row,
      expectedUpdatedAt,
    );
  const people = assigneeChanges(ctx, row, input);
  if (
    (input.appraiserId && !people.changed.appraiser) ||
    (input.superiorId && !people.changed.superior)
  ) {
    throw new BusinessRuleError("Pilih penilai atau superior yang berbeda.");
  }
  enforcePeople(
    policy.appraisalReassignViolation(people.next, ctx.actor.employeeId, people.assigned),
  );
  const directory = await readPeople([people.next]);
  const changes = await people.snapshot(directory.employees);
  // Review Oatse T2a (1): hanya orang yang DIGANTI yang wajib aktif + berakun. Peran yang tidak diganti boleh
  // tetap bermasalah (ditandai `needsReassignment`; hanya SEND dan SUBMIT yang menolaknya, approve tidak).
  // Bila keduanya dicek, penilaian di AWAITING_SUPERIOR dengan penilai & superior nonaktif macet permanen
  // (ganti penilai ditolak policy).
  requireReadyPeople(
    warningsFor(people.next, directory).filter((warning) =>
      warning.startsWith("APPRAISER_") ? people.changed.appraiser : people.changed.superior,
    ),
  );
  const { snapshot, eventIds } = await repo.transaction(async (tx) => {
    const updated = await lock(tx, ctx, row, changes, { expectedUpdatedAt });

    const appraiser =
      people.changed.appraiser &&
      (await recordEvent(tx, ctx, updated, "REASSIGN_APPRAISER", row.status, {
        note: input.reason,
        details: { fromEmployeeId: row.appraiserId, toEmployeeId: updated.appraiserId },
      }));
    const superior =
      people.changed.superior &&
      (await recordEvent(tx, ctx, updated, "REASSIGN_SUPERIOR", row.status, {
        note: input.reason,
        details: { fromEmployeeId: row.superiorId, toEmployeeId: updated.superiorId },
        sequence: Number(people.changed.appraiser),
      }));
    await auditReassignment(tx, ctx, row, updated);
    return {
      snapshot: await withScores(tx, updated),
      eventIds: {
        appraiser: appraiser ? appraiser.id : undefined,
        superior: superior ? superior.id : undefined,
      },
    };
  });
  await notifyReassigned(snapshot.row, eventIds);
  return detail(ctx, snapshot);
}

export async function remove(
  ctx: RequestContext,
  id: string,
  { reason, expectedUpdatedAt }: Expected & { reason?: string | undefined } = {},
) {
  const sent = await repo.transaction(async (tx) => {
    const row = await loadVisible(ctx, id, tx);
    return applyTransition(tx, ctx, row, "DELETE", { note: reason, expectedUpdatedAt });
  });
  await notifyTransition("DELETE", sent);
  return { id };
}

// Penilai/Superior HO yang tersembunyi dari aktor (IAM-D3), sama dengan `null` di detail.
const HIDDEN_PERSON = "(tidak ditampilkan)";

/** §10: dibuat saat diminta, tidak disimpan. Tidak terlihat → 404; belum Disetujui → 422. */
export async function pdf(ctx: RequestContext, id: string) {
  const { row, scores } = await repo.readSnapshot(async (tx) => {
    const row = await loadVisible(ctx, id, tx);
    enforce(policy.checkAppraisalAction(ctx.actor, row, "pdf"), row);
    return withScores(tx, row);
  });
  const [directory, lookup] = await Promise.all([readPeople([row]), getMasterLookup()]);
  const item = listItem(ctx, row, directory);
  const template = scoringTemplate(row);
  const person = (assignee: typeof item.appraiser) => ({
    name: assignee ? (assignee.fullName ?? "-") : HIDDEN_PERSON,
    position: assignee?.positionName ?? "-",
  });
  const { employeeNumber, fullName } = item.employee;
  const bytes = await buildAppraisalPdf({
    template,
    templateRevision: row.templateRevision,
    companyName: lookup.companies.get(row.companyId)?.name ?? "",
    period: { year: row.periodYear, semester: row.periodSemester },
    revision: row.revision,
    approvedAt: row.approvedAt,
    employee: {
      name: fullName ?? "-",
      number: employeeNumber ?? "-",
      position: row.employeePositionName,
      grade: row.employeeGradeName ?? "-",
      department: row.employeeDepartmentName,
    },
    appraiser: person(item.appraiser),
    superior: person(item.superior),
    scores: Object.fromEntries(scores.map(({ criterionCode, score }) => [criterionCode, score])),
    notes: row.notes,
    developmentAreas: row.developmentAreas,
  });
  const number = (employeeNumber ?? row.id.slice(0, 8)).replace(/[^A-Za-z0-9-]+/g, "-");
  return {
    fileName: `PK-${number}-${row.periodYear}${row.periodSemester}.pdf`,
    contentBase64: Buffer.from(bytes).toString("base64"),
  };
}

export async function events(ctx: RequestContext, id: string) {
  const { row, history } = await repo.readSnapshot(async (tx) => {
    const row = await loadVisible(ctx, id, tx);
    if (!policy.canViewAppraisalEvents(ctx.actor, row)) throw new NotFoundError();
    return { row, history: await repo.events(tx, id) };
  });
  const hr = policy.isAppraisalHr(ctx.actor, row);
  const people = await getEmployeeBriefs(
    uniqueIds(history.map(({ actorEmployeeId }) => actorEmployeeId)).filter(
      (id) => !isHiddenEmployee(ctx.actor, id),
    ),
  );
  return history.map((event) => {
    const { id, revision, action, fromStatus, toStatus, actorAccountId, actorEmployeeId, note } =
      event;
    const details = eventDetails(event.details, hr);
    return {
      id,
      revision,
      action,
      fromStatus,
      toStatus,
      actor: {
        accountId: actorAccountId,
        employeeId: actorEmployeeId,
        fullName: actorEmployeeId ? (people.get(actorEmployeeId)?.fullName ?? null) : null,
      },
      note,
      details,
      createdAt: event.createdAt.toISOString(),
    };
  });
}

function eventDetails(
  value: Awaited<ReturnType<typeof repo.events>>[number]["details"],
  hr: boolean,
):
  | { fromEmployeeId: string | null; toEmployeeId: string | null }
  | { result: NonNullable<ReturnType<typeof resultOf>> }
  | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { fromEmployeeId, toEmployeeId, result } = value;
  if (
    (typeof fromEmployeeId === "string" || fromEmployeeId === null) &&
    (typeof toEmployeeId === "string" || toEmployeeId === null)
  ) {
    return { fromEmployeeId, toEmployeeId };
  }
  if (hr && result && typeof result === "object" && !Array.isArray(result)) {
    const { totalScore, maxScore, percentage, rating } = result;
    if (
      typeof totalScore === "number" &&
      typeof maxScore === "number" &&
      typeof percentage === "number" &&
      (rating === "POOR" || rating === "AVERAGE" || rating === "GOOD" || rating === "EXCELLENT")
    ) {
      const typed: NonNullable<ReturnType<typeof resultOf>> = {
        totalScore,
        maxScore,
        percentage,
        rating,
      };
      return { result: typed };
    }
  }
  return null;
}
