import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ONBOARDING_LINK_STATES,
  onboardingLinkCreateSchema,
  onboardingLinkRegisterSchema,
} from "@hris/shared";
import type { Context, MiddlewareHandler } from "hono";
import { ValidationError } from "../../core/errors.ts";
import { API_BASE_PATH, BEARER_SCHEME } from "../../core/openapi.ts";
import { dataEnvelope, ERROR_RESPONSES, ok } from "../../core/response.ts";
import type { InvitationDeps, OnboardingContext } from "./onboarding.service.ts";
import * as service from "./onboarding-link.service.ts";

// ONB-D11 (design §17.3/§17.5): kelola link pendaftaran (HR) + rute publik tanpa login.

const P = API_BASE_PATH;
const TAGS = ["Onboarding"];
const security = [{ [BEARER_SCHEME]: [] }];
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const errors = (...codes: (keyof typeof ERROR_RESPONSES)[]) =>
  Object.fromEntries(codes.map((code) => [code, ERROR_RESPONSES[code]]));

const linkSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  companyId: z.uuid(),
  companyName: z.string(),
  employmentStatusId: z.uuid(),
  employmentStatusName: z.string(),
  positionId: z.uuid(),
  positionName: z.string(),
  defaultJoinDate: z.string().nullable(),
  maxRegistrations: z.number().int(),
  registrationCount: z.number().int(),
  expiresAt: z.string(),
  closedAt: z.string().nullable(),
  createdAt: z.string(),
  state: z.enum(ONBOARDING_LINK_STATES),
});
const idParam = z.object({ id: z.uuid() });
const tokenParam = z.object({ token: z.string().min(16).max(128) });

const routes = {
  list: createRoute({
    method: "get",
    path: `${P}/onboarding-links`,
    tags: TAGS,
    security,
    summary: "Daftar link pendaftaran publik dalam cakupan PT (ONB-D11)",
    responses: {
      200: json("Link", dataEnvelope(z.array(linkSchema))),
      ...errors(401, 403, 500),
    },
  }),
  create: createRoute({
    method: "post",
    path: `${P}/onboarding-links`,
    tags: TAGS,
    security,
    summary: "Buat link pendaftaran; `url` berisi token dan hanya dikembalikan sekali",
    request: {
      body: {
        content: { "application/json": { schema: onboardingLinkCreateSchema } },
        required: true,
      },
    },
    responses: {
      201: json("Link dibuat", dataEnvelope(linkSchema.extend({ url: z.string() }))),
      ...errors(400, 401, 403, 422, 500),
    },
  }),
  close: createRoute({
    method: "post",
    path: `${P}/onboarding-links/{id}/close`,
    tags: TAGS,
    security,
    summary: "Tutup link (tidak bisa dibuka lagi)",
    request: { params: idParam },
    responses: {
      200: json("Link ditutup", dataEnvelope(linkSchema)),
      ...errors(400, 401, 403, 404, 500),
    },
  }),
  publicView: createRoute({
    method: "get",
    path: `${P}/public/onboarding-links/{token}`,
    tags: TAGS,
    summary: "Publik: info link pendaftaran (404 tidak dikenal, 410 ditutup/kedaluwarsa/penuh)",
    request: { params: tokenParam },
    responses: {
      200: json(
        "Info link",
        dataEnvelope(
          z.object({
            companyName: z.string(),
            employmentStatusName: z.string(),
            defaultJoinDate: z.string().nullable(),
          }),
        ),
      ),
      ...errors(400, 404, 410, 429, 500),
    },
  }),
  publicRegister: createRoute({
    method: "post",
    path: `${P}/public/onboarding-links/{token}/register`,
    tags: TAGS,
    summary:
      "Publik: daftar lewat link → tautan aktivasi ke email. Respons selalu sama (tanpa enumerasi email)",
    request: {
      params: tokenParam,
      body: {
        content: { "application/json": { schema: onboardingLinkRegisterSchema } },
        required: true,
      },
    },
    responses: {
      202: json("Diterima", dataEnvelope(z.object({ accepted: z.literal(true) }))),
      ...errors(400, 404, 410, 429, 500),
    },
  }),
};

export function registerOnboardingLinkRoutes(
  app: OpenAPIHono,
  deps: { protect: MiddlewareHandler[]; invitations: InvitationDeps; appUrl: string },
): void {
  const guard = <R extends object>(route: R) => ({ ...route, middleware: deps.protect });
  const ip = (c: Context) => service.clientIp((name) => c.req.header(name));
  const ctx = (c: Context): OnboardingContext => ({
    actor: c.get("actor"),
    requestId: c.get("requestId"),
    ip: ip(c),
  });

  app.openapi(guard(routes.list), async (c) => c.json(ok(await service.listLinks(ctx(c))), 200));
  app.openapi(guard(routes.create), async (c) =>
    c.json(ok(await service.createLink(ctx(c), c.req.valid("json"), deps.appUrl)), 201),
  );
  app.openapi(guard(routes.close), async (c) =>
    c.json(ok(await service.closeLink(ctx(c), c.req.valid("param").id)), 200),
  );
  // Publik: tanpa `protect` (tidak ada token/aktor).
  app.openapi(routes.publicView, async (c) =>
    c.json(ok(await service.getPublicLink(c.req.valid("param").token, ip(c))), 200),
  );
  app.openapi(
    routes.publicRegister,
    async (c) => {
      await service.registerViaLink(
        c.req.valid("param").token,
        c.req.valid("json"),
        ip(c),
        deps.invitations,
      );
      return c.json(ok({ accepted: true as const }), 202);
    },
    // Body tidak valid juga dihitung sebagai percobaan gagal per IP+link (rate limit), lalu 400 biasa.
    (result, c) => {
      if (result.success) return undefined;
      const error = new ValidationError(
        result.error.issues.map((issue) => ({
          path: issue.path.join("."),
          code: issue.code,
          message: issue.message,
        })),
      );
      return service
        .rejectInvalidRegistration(c.req.param("token") ?? "", ip(c))
        .then((): never => {
          throw error;
        });
    },
  );
}
