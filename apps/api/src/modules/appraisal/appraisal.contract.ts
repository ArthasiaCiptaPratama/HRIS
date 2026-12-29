import { z } from "@hono/zod-openapi";
import {
  APPRAISAL_EVENT_ACTIONS,
  APPRAISAL_RATINGS,
  APPRAISAL_SEMESTERS,
  APPRAISAL_STATUSES,
  appraisalScorePatchSchema,
  TEMPLATE_CODES,
} from "@hris/shared";
import { assertExact, nullableRef } from "../../core/contract.ts";
import { dataEnvelope } from "../../core/response.ts";
import type * as service from "./appraisal.service.ts";
import { BULK_OUTCOMES } from "./appraisal.service.ts";
import { WARNING_CODES } from "./appraisal-flow.service.ts";
import type * as recapService from "./appraisal-recap.service.ts";

const status = z.enum(APPRAISAL_STATUSES);
const rating = z.enum(APPRAISAL_RATINGS);
const id = z.uuid();
const timestamp = z.iso.datetime();

const employee = z
  .object({
    id,
    fullName: z.string().nullable(),
    employeeNumber: z.string().nullable(),
  })
  .openapi("AppraisalEmployee");

const person = z
  .object({
    id,
    fullName: z.string().nullable(),
    positionName: z.string().nullable(),
    isActive: z.boolean(),
    hasActiveAccount: z.boolean(),
  })
  .openapi("AppraisalAssignee");

const item = z.object({
  id,
  status,
  revision: z.number().int(),
  employee,
  companyId: id,
  templateCode: z.enum(TEMPLATE_CODES),
  templateRevision: z.string(),
  periodYear: z.number().int(),
  periodSemester: z.enum(APPRAISAL_SEMESTERS),
  employeePositionName: z.string(),
  employeeGradeName: z.string().nullable(),
  employeeDepartmentName: z.string(),
  appraiser: nullableRef(person),
  superior: nullableRef(person),
  maxScore: z.number().int(),
  totalScore: z.number().int().nullable(),
  percentage: z.number().nullable(),
  rating: rating.nullable(),
  submittedAt: timestamp.nullable(),
  approvedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const listItem = item
  .extend({
    needsReassignment: z.boolean().optional(),
    employeeInactive: z.boolean().optional(),
  })
  .openapi("AppraisalListItem");
assertExact<z.infer<typeof listItem>, Awaited<ReturnType<typeof service.list>>["data"][number]>(
  true,
);

const actions = z
  .object({
    update: z.boolean(),
    editScores: z.boolean(),
    send: z.boolean(),
    submit: z.boolean(),
    approve: z.boolean(),
    reject: z.boolean(),
    reopen: z.boolean(),
    reassignAppraiser: z.boolean(),
    reassignSuperior: z.boolean(),
    delete: z.boolean(),
    pdf: z.boolean(),
  })
  .openapi("AppraisalActions");

export const detail = item
  .extend({
    scores: z.array(appraisalScorePatchSchema.extend({ score: z.number().int().min(1).max(4) })),
    notes: z.string(),
    developmentAreas: z.string(),
    can: actions,
  })
  .openapi("AppraisalDetail");
assertExact<z.infer<typeof detail>, Awaited<ReturnType<typeof service.get>>>(true);

const warning = z.enum(WARNING_CODES);
export const detailWithWarnings = dataEnvelope(detail)
  .extend({
    warnings: z.array(z.object({ code: warning })),
  })
  .openapi("AppraisalDetailWithWarnings");
assertExact<z.infer<typeof detailWithWarnings>, Awaited<ReturnType<typeof service.create>>>(true);

export const template = z
  .object({
    code: z.enum(TEMPLATE_CODES),
    label: z.string(),
    revision: z.string(),
    maxScore: z.number().int(),
    criteria: z.array(
      z.object({
        code: z.string(),
        title: z.string(),
        descriptors: z.tuple([z.string(), z.string(), z.string(), z.string()]),
      }),
    ),
    bands: z.array(z.object({ rating, min: z.number().int(), max: z.number().int() })),
  })
  .openapi("AppraisalTemplate");
assertExact<z.infer<typeof template>, ReturnType<typeof service.templates>[number]>(true);

export const tasks = z
  .object({
    toAppraise: z.number().int(),
    toApprove: z.number().int(),
  })
  .openapi("AppraisalTaskCounts");
assertExact<z.infer<typeof tasks>, Awaited<ReturnType<typeof service.myTasks>>>(true);

const result = z
  .object({
    totalScore: z.number().int(),
    maxScore: z.number().int(),
    percentage: z.number(),
    rating,
  })
  .openapi("AppraisalResult");

const eventDetails = z.union([
  z.object({ fromEmployeeId: id.nullable(), toEmployeeId: id.nullable() }),
  z.object({ result }),
  z.null(),
]);

export const event = z
  .object({
    id,
    revision: z.number().int(),
    action: z.enum(APPRAISAL_EVENT_ACTIONS),
    fromStatus: status.nullable(),
    toStatus: status.nullable(),
    actor: z.object({ accountId: id, employeeId: id.nullable(), fullName: z.string().nullable() }),
    note: z.string().nullable(),
    details: eventDetails,
    createdAt: timestamp,
  })
  .openapi("AppraisalEvent");
assertExact<z.infer<typeof event>, Awaited<ReturnType<typeof service.events>>[number]>(true);

export const bulk = z
  .object({
    created: z.number().int(),
    skipped: z.number().int(),
    results: z.array(
      z.object({
        employeeId: id,
        outcome: z.enum(BULK_OUTCOMES),
        appraisalId: id.optional(),
        warnings: z.array(warning).optional(),
      }),
    ),
  })
  .openapi("AppraisalBulkResult");
assertExact<z.infer<typeof bulk>, Awaited<ReturnType<typeof service.bulkDrafts>>>(true);

export const deleted = z.object({ id }).openapi("AppraisalDeleted");
assertExact<z.infer<typeof deleted>, Awaited<ReturnType<typeof service.remove>>>(true);

export const file = z
  .object({
    fileName: z.string(),
    contentBase64: z.string().openapi({ description: "Isi berkas (base64)" }),
  })
  .openapi("AppraisalFile");
assertExact<z.infer<typeof file>, Awaited<ReturnType<typeof service.pdf>>>(true);
assertExact<z.infer<typeof file>, Awaited<ReturnType<typeof recapService.exportRecap>>>(true);

const count = z.number().int();
export const recap = z
  .object({
    companyId: id,
    periodYear: z.number().int(),
    periodSemester: z.enum(APPRAISAL_SEMESTERS),
    activeEmployees: count,
    notCreated: count,
    byStatus: z.record(status, count),
    byRating: z.record(rating, count),
    averagePercentage: z.number().nullable(),
    byTemplate: z.array(
      z.object({
        templateCode: z.enum(TEMPLATE_CODES),
        approved: count,
        averagePercentage: z.number().nullable(),
      }),
    ),
    needsReassignment: count,
  })
  .openapi("AppraisalRecap");
assertExact<z.infer<typeof recap>, Awaited<ReturnType<typeof recapService.recap>>>(true);
