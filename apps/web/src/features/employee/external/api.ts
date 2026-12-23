import {
  EXTERNAL_IMPORT_FIELD_KEYS,
  type ExternalWorkerCreate,
  type ExternalWorkerDeactivate,
  type ExternalWorkerTransfer,
  type ExternalWorkerType,
  type ExternalWorkerUpdate,
  externalWorkerPersonalSchema,
  externalWorkerTypeSchema,
} from "@hris/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useMe } from "@/features/auth/api";
import { access } from "@/lib/access";
import { api } from "@/lib/api";
import { useCompanyScope } from "../api";
import { one } from "../schemas";

// EXT-D1: klien API tenaga Vendor/Outsourcing (sumber kebenaran apps/api …/external-worker.schema.ts).

const BASE = "/external-workers";
const vendorSchema = z.object({ id: z.string(), name: z.string() });
const itemSchema = z.object({
  id: z.string(),
  type: externalWorkerTypeSchema,
  fullName: z.string(),
  jobTitle: z.string(),
  vendor: vendorSchema,
  company: z.object({ id: z.string(), code: z.string().nullable(), name: z.string() }),
  joinDate: z.string(),
  isActive: z.boolean(),
  endDate: z.string().nullable(),
});
export type ExternalWorkerItem = z.infer<typeof itemSchema>;

const detailSchema = itemSchema.extend({
  exitNote: z.string().nullable(),
  personal: z.record(externalWorkerPersonalSchema.keyof(), z.string().nullable()).nullable(),
  can: z.object({ manage: z.boolean(), writePersonal: z.boolean() }),
});
export type ExternalWorkerDetail = z.infer<typeof detailSchema>;

const countsSchema = z.object({ VENDOR: z.number(), OUTSOURCING: z.number() });
export type ExternalCounts = z.infer<typeof countsSchema>;

export interface ExternalListParams {
  page: number;
  pageSize: number;
  search?: string | undefined;
  type?: ExternalWorkerType | undefined;
  vendorId?: string | undefined;
  companyId?: string | undefined;
  status: "ACTIVE" | "INACTIVE";
}

const keys = {
  all: ["external-workers"] as const,
  list: (params: ExternalListParams) => ["external-workers", "list", params] as const,
  counts: (companyId: string | undefined) => ["external-workers", "counts", companyId] as const,
  vendors: ["external-workers", "vendors"] as const,
  detail: (id: string) => ["external-workers", "detail", id] as const,
};

/** Jumlah aktif per jenis; tidak diminta untuk akun yang tidak boleh melihatnya (Manager). */
export function useExternalCounts(enabled = true) {
  const me = useMe().data;
  const { selectedId } = useCompanyScope(enabled);
  return useQuery({
    queryKey: keys.counts(selectedId),
    queryFn: ({ signal }) =>
      api(`${BASE}/counts${selectedId ? `?companyId=${selectedId}` : ""}`, {
        schema: one(countsSchema),
        signal,
      }).then((r) => r.data),
    enabled: enabled && Boolean(me && access.viewExternalWorkers(me)),
    staleTime: 60_000,
  });
}

export function useExternalWorkers(params: ExternalListParams) {
  return useQuery({
    queryKey: keys.list(params),
    queryFn: ({ signal }) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) if (value) query.set(key, String(value));
      return api(`${BASE}?${query}`, {
        schema: z.object({
          data: z.array(itemSchema),
          meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }),
        }),
        signal,
      });
    },
    placeholderData: keepPreviousData,
  });
}

export function useVendors() {
  return useQuery({
    queryKey: keys.vendors,
    queryFn: ({ signal }) =>
      api(`${BASE}/vendors`, { schema: one(z.array(vendorSchema)), signal }).then((r) => r.data),
  });
}

/** Berisi data pribadi: tidak disimpan di cache setelah dialog ditutup. */
export function useExternalWorker(id: string) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: ({ signal }) =>
      api(`${BASE}/${id}`, { schema: one(detailSchema), signal }).then((r) => r.data),
    gcTime: 0,
  });
}

export type ExternalAction =
  | { action: "create"; body: ExternalWorkerCreate }
  | { action: "update"; id: string; body: ExternalWorkerUpdate }
  | { action: "transfer"; id: string; body: ExternalWorkerTransfer }
  | { action: "deactivate"; id: string; body: ExternalWorkerDeactivate }
  | { action: "reactivate"; id: string; body: { note?: string | undefined } };

export function useExternalAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ExternalAction) => {
      const path =
        input.action === "create"
          ? BASE
          : input.action === "update"
            ? `${BASE}/${input.id}`
            : `${BASE}/${input.id}/${input.action}`;
      return api(path, {
        method: input.action === "update" ? "PATCH" : "POST",
        body: input.body,
        schema: one(detailSchema),
      }).then((r) => r.data);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

// ── Import ──────────────────────────────────────────────────────────────────

export type ExternalFieldKey = (typeof EXTERNAL_IMPORT_FIELD_KEYS)[number];
const fieldKey = z.enum(EXTERNAL_IMPORT_FIELD_KEYS);
const countSchema = z.object({
  total: z.number(),
  create: z.number(),
  skip: z.number(),
  hold: z.number(),
});
const previewSchema = z.object({
  counts: countSchema,
  rows: z.array(
    z.object({
      sourceRow: z.number(),
      action: z.enum(["CREATE", "SKIP", "HOLD"]),
      issues: z.array(
        z.object({
          field: fieldKey.nullable(),
          code: z.string(),
          severity: z.enum(["ERROR", "WARNING"]),
          message: z.string(),
        }),
      ),
    }),
  ),
  vendors: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      status: z.enum(["EXISTING", "NEW", "CHOICE_REQUIRED"]),
      rowCount: z.number(),
      similar: z
        .object({ id: z.string().nullable(), key: z.string(), name: z.string() })
        .nullable(),
    }),
  ),
  skippedFields: z.array(fieldKey),
  previewHash: z.string(),
});
export type ExternalPreview = z.infer<typeof previewSchema>;
const resultSchema = z.object({ counts: countSchema, vendorsCreated: z.number() });
export type ExternalImportResult = z.infer<typeof resultSchema>;

export type VendorChoice = { vendorId: string } | { sameAs: string } | { create: true };
export interface ExternalImportBody {
  type: ExternalWorkerType;
  companyId: string;
  rows: {
    sourceRow: number;
    raw: Partial<Record<ExternalFieldKey, string | number | boolean | null>>;
  }[];
  vendorChoices: Record<string, VendorChoice>;
}

export function usePreviewExternalImport() {
  return useMutation({
    mutationFn: (body: ExternalImportBody) =>
      api(`${BASE}/import/preview`, { method: "POST", body, schema: one(previewSchema) }).then(
        (r) => r.data,
      ),
  });
}

export function useCommitExternalImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ExternalImportBody & { previewHash: string }) =>
      api(`${BASE}/import/commit`, { method: "POST", body, schema: one(resultSchema) }).then(
        (r) => r.data,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}
