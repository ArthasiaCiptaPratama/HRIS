import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { POSITION_LEVEL_LABELS } from "@hris/shared";
import type { MiddlewareHandler } from "hono";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok } from "../../core/response.ts";
import { registerOrgPostRoutes } from "./org-post.routes.ts";
import {
  companySchema,
  departmentSchema,
  employmentStatusSchema,
  gradeSchema,
  homebaseSchema,
  positionSchema,
  workLocationSchema,
} from "./organization.schema.ts";
import * as service from "./organization.service.ts";
import { registerOrganizationAdminRoutes } from "./organization-admin.routes.ts";

export interface OrganizationRouteDeps {
  protect: MiddlewareHandler[];
}

const masterDataSchema = z
  .object({
    companies: z.array(companySchema),
    departments: z.array(departmentSchema),
    positions: z.array(
      positionSchema.extend({ levelLabel: z.string().nullable() }).openapi("MasterDataPosition"),
    ),
    employmentStatuses: z.array(employmentStatusSchema),
    grades: z.array(gradeSchema),
    workLocations: z.array(workLocationSchema),
    // EMP-D6: Homebase / Point of Hire.
    homebases: z.array(homebaseSchema),
  })
  .openapi("MasterData");

// Satu request untuk semua pilihan form & filter (tabel kecil) supaya web cukup satu cache.
const masterDataRoute = createRoute({
  method: "get",
  path: `${API_BASE_PATH}/master-data`,
  tags: ["Organization"],
  summary:
    "Master data organisasi yang aktif: perusahaan (sesuai cakupan PT), departemen, jabatan, status, grade, lokasi, homebase (semua role)",
  security: [{ [BEARER_SCHEME]: [] }],
  responses: {
    200: {
      description: "Master data",
      content: { "application/json": { schema: dataEnvelope(masterDataSchema) } },
    },
    401: ERROR_RESPONSES[401],
    403: ERROR_RESPONSES[403],
    500: ERROR_RESPONSES[500],
  },
});

export function registerOrganizationRoutes(app: OpenAPIHono, deps: OrganizationRouteDeps): void {
  app.openapi({ ...masterDataRoute, middleware: deps.protect }, async (c) => {
    const master = await service.listMasterData(c.get("actor"));
    return c.json(
      ok({
        ...master,
        positions: master.positions.map((position) => ({
          ...position,
          levelLabel: position.level ? POSITION_LEVEL_LABELS[position.level] : null,
        })),
      }),
      200,
    );
  });
  registerOrganizationAdminRoutes(app, deps.protect);
  registerOrgPostRoutes(app, deps.protect);
}
