import type { z } from "@hono/zod-openapi";
import { assertExact } from "../../core/contract.ts";
import type {
  adminSlipSchema,
  importResultSchema,
  mySlipSchema,
  mySlipSummarySchema,
  periodSchema,
  slipSchema,
} from "./payroll.schema.ts";
import type * as service from "./payroll.service.ts";

export * from "./payroll.schema.ts";

assertExact<z.infer<typeof periodSchema>, Awaited<ReturnType<typeof service.getPeriod>>>(true);
assertExact<z.infer<typeof slipSchema>, Awaited<ReturnType<typeof service.editPayslip>>>(true);
assertExact<z.infer<typeof adminSlipSchema>[], Awaited<ReturnType<typeof service.listPayslips>>>(
  true,
);
assertExact<z.infer<typeof importResultSchema>, Awaited<ReturnType<typeof service.previewImport>>>(
  true,
);
assertExact<
  z.infer<typeof mySlipSummarySchema>[],
  Awaited<ReturnType<typeof service.listMyPayslips>>
>(true);
assertExact<z.infer<typeof mySlipSchema>, Awaited<ReturnType<typeof service.getMyPayslip>>>(true);
