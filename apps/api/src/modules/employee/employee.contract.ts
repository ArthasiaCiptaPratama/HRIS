import type { z } from "@hono/zod-openapi";
import { assertExact } from "../../core/contract.ts";
import { employeeAccountRefSchema, employeeStatusChangeResultSchema } from "./employee.schema.ts";
import type { changeStatus, getEmployeeAccountRef } from "./employee.service.ts";

// Separate from schema.ts: repositories depend on input types there, so importing the service there creates a cycle.
assertExact<
  z.infer<typeof employeeStatusChangeResultSchema>,
  Awaited<ReturnType<typeof changeStatus>>
>(true);

assertExact<
  z.infer<typeof employeeAccountRefSchema>,
  Awaited<ReturnType<typeof getEmployeeAccountRef>>
>(true);

export { employeeAccountRefSchema, employeeStatusChangeResultSchema };
