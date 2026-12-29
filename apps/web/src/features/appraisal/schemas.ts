import {
  APPRAISAL_EVENT_ACTIONS,
  APPRAISAL_RATINGS,
  APPRAISAL_SEMESTERS,
  APPRAISAL_STATUSES,
  TEMPLATE_CODES,
} from "@hris/shared";
import { z } from "zod";

// PK: subset respons API modul appraisal (kontrak `appraisal.contract.ts`) yang dipakai web.

const status = z.enum(APPRAISAL_STATUSES);
const rating = z.enum(APPRAISAL_RATINGS);
const templateCode = z.enum(TEMPLATE_CODES);

const assigneeSchema = z.object({
  id: z.string(),
  fullName: z.string().nullable(),
  positionName: z.string().nullable(),
  isActive: z.boolean(),
  hasActiveAccount: z.boolean(),
});
export type AppraisalAssignee = z.infer<typeof assigneeSchema>;

export const appraisalSchema = z.object({
  id: z.string(),
  status,
  revision: z.number(),
  employee: z.object({
    id: z.string(),
    fullName: z.string().nullable(),
    employeeNumber: z.string().nullable(),
  }),
  companyId: z.string(),
  templateCode,
  templateRevision: z.string(),
  periodYear: z.number(),
  periodSemester: z.enum(APPRAISAL_SEMESTERS),
  employeePositionName: z.string(),
  employeeGradeName: z.string().nullable(),
  employeeDepartmentName: z.string(),
  appraiser: assigneeSchema.nullable(),
  superior: assigneeSchema.nullable(),
  maxScore: z.number(),
  totalScore: z.number().nullable(),
  percentage: z.number().nullable(),
  rating: rating.nullable(),
  submittedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  // Hanya ada di daftar cakupan HR.
  needsReassignment: z.boolean().optional(),
  employeeInactive: z.boolean().optional(),
});
export type Appraisal = z.infer<typeof appraisalSchema>;

export const appraisalPageSchema = z.object({
  data: z.array(appraisalSchema),
  meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }),
});

export const appraisalDetailSchema = appraisalSchema.extend({
  scores: z.array(z.object({ criterionCode: z.string(), score: z.number().nullable() })),
  notes: z.string(),
  developmentAreas: z.string(),
  can: z.object({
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
  }),
});
export type AppraisalDetail = z.infer<typeof appraisalDetailSchema>;

const warningCode = z.enum([
  "APPRAISER_MISSING",
  "APPRAISER_INACTIVE",
  "APPRAISER_NO_ACCOUNT",
  "SUPERIOR_MISSING",
  "SUPERIOR_INACTIVE",
  "SUPERIOR_NO_ACCOUNT",
]);
export type AppraisalWarning = z.infer<typeof warningCode>;

export const appraisalWithWarningsSchema = z.object({
  data: appraisalDetailSchema,
  warnings: z.array(z.object({ code: warningCode })),
});

export const appraisalTemplateSchema = z.object({
  code: templateCode,
  label: z.string(),
  revision: z.string(),
  maxScore: z.number(),
  criteria: z.array(
    z.object({ code: z.string(), title: z.string(), descriptors: z.array(z.string()) }),
  ),
});

export const appraisalEventSchema = z.object({
  id: z.string(),
  revision: z.number(),
  action: z.enum(APPRAISAL_EVENT_ACTIONS),
  fromStatus: status.nullable(),
  toStatus: status.nullable(),
  actor: z.object({ fullName: z.string().nullable() }),
  note: z.string().nullable(),
  details: z
    .union([
      z.object({ fromEmployeeId: z.string().nullable(), toEmployeeId: z.string().nullable() }),
      z.object({
        result: z.object({
          totalScore: z.number(),
          maxScore: z.number(),
          percentage: z.number(),
          rating,
        }),
      }),
    ])
    .nullable(),
  createdAt: z.string(),
});
export type AppraisalEvent = z.infer<typeof appraisalEventSchema>;

export const appraisalBulkResultSchema = z.object({
  created: z.number(),
  skipped: z.number(),
  results: z.array(
    z.object({
      employeeId: z.string(),
      outcome: z.enum(["CREATED", "EXISTS", "INACTIVE", "NOT_IN_COMPANY", "SELF", "SEND_BLOCKED"]),
      appraisalId: z.string().optional(),
      warnings: z.array(warningCode).optional(),
    }),
  ),
});
export type AppraisalBulkResult = z.infer<typeof appraisalBulkResultSchema>;

/** `GET /appraisals/my-tasks`. */
export const appraisalTasksSchema = z.object({ toAppraise: z.number(), toApprove: z.number() });

/** Subset GET /appraisal-recaps (T2b). */
export const appraisalRecapSchema = z.object({
  activeEmployees: z.number(),
  notCreated: z.number(),
  byStatus: z.record(z.enum(APPRAISAL_STATUSES), z.number()),
  byRating: z.record(z.enum(APPRAISAL_RATINGS), z.number()),
  averagePercentage: z.number().nullable(),
  byTemplate: z.array(
    z.object({
      templateCode: z.enum(TEMPLATE_CODES),
      approved: z.number(),
      averagePercentage: z.number().nullable(),
    }),
  ),
  needsReassignment: z.number(),
});
export type AppraisalRecap = z.infer<typeof appraisalRecapSchema>;
