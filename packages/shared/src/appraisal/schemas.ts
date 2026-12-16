import { z } from "zod";
import { paginationQuerySchema } from "../schemas/common.ts";
import { APPRAISAL_SEMESTERS } from "./scoring.ts";
import { APPRAISAL_STATUSES } from "./status.ts";
import { APPRAISAL_RATINGS, MAX_SCORE, TEMPLATE_CODES } from "./templates.ts";

const templateCodeSchema = z.enum(TEMPLATE_CODES);
const periodYearSchema = z.number().int().min(2000).max(2100);
const periodYearQuerySchema = z.coerce.number().pipe(periodYearSchema);
const periodSemesterSchema = z.enum(APPRAISAL_SEMESTERS);
const employeeIdSchema = z.uuid();
const draftPeople = {
  appraiserId: employeeIdSchema.nullish(),
  superiorId: employeeIdSchema.nullish(),
};
const draftDetails = {
  templateCode: templateCodeSchema,
  periodYear: periodYearSchema,
  periodSemester: periodSemesterSchema,
};

export const appraisalCreateInputSchema = z.strictObject({
  employeeId: employeeIdSchema,
  ...draftDetails,
  ...draftPeople,
  sendNow: z.boolean().optional(),
});
export type AppraisalCreateInput = z.infer<typeof appraisalCreateInputSchema>;

// N5: batas yang sama berlaku saat API memilih semua karyawan aktif.
export const APPRAISAL_BULK_MAX = 200;
export const appraisalBulkDraftInputSchema = z.strictObject({
  companyId: z.uuid(),
  ...draftDetails,
  employeeIds: z.array(employeeIdSchema).min(1).max(APPRAISAL_BULK_MAX).optional(),
  overrides: z
    .array(
      z.strictObject({
        employeeId: employeeIdSchema,
        templateCode: templateCodeSchema.optional(),
        ...draftPeople,
      }),
    )
    .max(APPRAISAL_BULK_MAX)
    .optional(),
  sendNow: z.boolean().optional(),
});
export type AppraisalBulkDraftInput = z.infer<typeof appraisalBulkDraftInputSchema>;

export const appraisalScorePatchSchema = z.strictObject({
  criterionCode: z.string().min(1).max(30),
  score: z.number().int().min(1).max(MAX_SCORE).nullable(),
});
export type AppraisalScorePatch = z.infer<typeof appraisalScorePatchSchema>;

const scorePatchesSchema = z
  .array(appraisalScorePatchSchema)
  .refine(
    (patches) => new Set(patches.map(({ criterionCode }) => criterionCode)).size === patches.length,
    "Kode kriteria tidak boleh ganda.",
  );

export const appraisalUpdateInputSchema = z
  .strictObject({
    ...draftDetails,
    ...draftPeople,
    scores: scorePatchesSchema,
    notes: z.string().max(4000),
    developmentAreas: z.string().max(4000),
  })
  .partial();
export type AppraisalUpdateInput = z.infer<typeof appraisalUpdateInputSchema>;

export const appraisalDecisionNoteSchema = z.strictObject({
  note: z.string().trim().max(2000).optional(),
});
export type AppraisalDecisionNote = z.infer<typeof appraisalDecisionNoteSchema>;

export const appraisalReassignInputSchema = z
  .strictObject({
    appraiserId: employeeIdSchema.optional(),
    superiorId: employeeIdSchema.optional(),
    reason: z.string().trim().min(1).max(2000),
  })
  .refine(
    ({ appraiserId, superiorId }) => appraiserId !== undefined || superiorId !== undefined,
    "Pilih penilai atau superior baru.",
  );
export type AppraisalReassignInput = z.infer<typeof appraisalReassignInputSchema>;

const statusFilterSchema = z
  .string()
  .transform((value) => value.split(",").map((status) => status.trim()))
  .pipe(z.array(z.enum(APPRAISAL_STATUSES)));

export const appraisalListQuerySchema = paginationQuerySchema.extend({
  // Cakupan bawaan bergantung pada peran aktor.
  scope: z.enum(["hr", "appraiser", "superior", "self"]).optional(),
  status: statusFilterSchema.optional(),
  companyId: z.uuid().optional(),
  employeeId: employeeIdSchema.optional(),
  periodYear: periodYearQuerySchema.optional(),
  periodSemester: periodSemesterSchema.optional(),
  templateCode: templateCodeSchema.optional(),
  rating: z.enum(APPRAISAL_RATINGS).optional(),
  q: z.string().trim().max(100).optional(),
  needsReassignment: z
    .literal("true")
    .transform(() => true as const)
    .optional(),
  sort: z
    .enum([
      "period:desc",
      "period:asc",
      "employeeName:asc",
      "employeeName:desc",
      "percentage:asc",
      "percentage:desc",
      "updatedAt:desc",
    ])
    .default("period:desc"),
});
export type AppraisalListQuery = z.infer<typeof appraisalListQuerySchema>;

export const appraisalRecapQuerySchema = z.object({
  companyId: z.uuid(),
  periodYear: periodYearQuerySchema,
  periodSemester: periodSemesterSchema,
});
export type AppraisalRecapQuery = z.infer<typeof appraisalRecapQuerySchema>;
