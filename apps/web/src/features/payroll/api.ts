import {
  errorBodySchema,
  type PayslipEditInput,
  type PayslipImportInput,
  type PayslipPeriodInput,
  payslipEditInputSchema,
  payslipImportInputSchema,
  payslipPeriodInputSchema,
} from "@hris/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/api-client";
import { env } from "@/lib/env";
import { supabase } from "@/lib/supabase";
import { downloadBytes } from "@/lib/xlsx-write";
import {
  adminSlipSchema,
  importResultSchema,
  mySlipSchema,
  mySlipSummarySchema,
  periodSchema,
  slipSchema,
} from "./schemas";

const all = ["payroll"] as const;
const one = <T extends z.ZodType>(schema: T) => z.object({ data: schema });
// Nominal hanya berada di memori halaman aktif, tidak dipertahankan setelah halaman ditutup.
const sensitive = { staleTime: 0, gcTime: 0 };
export function usePayslipPeriods(companyId: string | undefined) {
  return useQuery({
    queryKey: [...all, "periods", companyId],
    enabled: !!companyId,
    queryFn: ({ signal }) =>
      api(`/payslip-periods?companyId=${companyId}`, {
        schema: one(periodSchema.array()),
        signal,
      }).then((r) => r.data),
  });
}
export function usePayslipPeriod(id: string) {
  return useQuery({
    queryKey: [...all, "period", id],
    queryFn: ({ signal }) =>
      api(`/payslip-periods/${id}`, { schema: one(periodSchema), signal }).then((r) => r.data),
  });
}
export function usePayslips(id: string) {
  return useQuery({
    queryKey: [...all, "slips", id],
    ...sensitive,
    queryFn: ({ signal }) =>
      api(`/payslip-periods/${id}/payslips`, { schema: one(adminSlipSchema.array()), signal }).then(
        (r) => r.data,
      ),
  });
}
export function usePayslipVersions(id: string) {
  return useQuery({
    queryKey: [...all, "versions", id],
    ...sensitive,
    queryFn: ({ signal }) =>
      api(`/payslips/${id}/versions`, { schema: one(slipSchema.array()), signal }).then(
        (r) => r.data,
      ),
  });
}
// Portal (E1c): slip milik sendiri; nominal tidak disimpan setelah halaman ditutup.
export function useMyPayslips(enabled = true) {
  return useQuery({
    queryKey: [...all, "me"],
    enabled,
    ...sensitive,
    queryFn: ({ signal }) =>
      api("/payslips/me", { schema: one(mySlipSummarySchema.array()), signal }).then((r) => r.data),
  });
}
export function useMyPayslip(periodId: string) {
  return useQuery({
    queryKey: [...all, "me", periodId],
    ...sensitive,
    queryFn: ({ signal }) =>
      api(`/payslips/me/${periodId}`, { schema: one(mySlipSchema), signal }).then((r) => r.data),
  });
}
export function usePayrollMutations() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: all });
  return {
    create: useMutation({
      mutationFn: (body: PayslipPeriodInput) =>
        api("/payslip-periods", {
          method: "POST",
          body: payslipPeriodInputSchema.parse(body),
          schema: one(periodSchema),
        }).then((r) => r.data),
      onSuccess,
    }),
    preview: useMutation({
      mutationFn: ({ id, body }: { id: string; body: PayslipImportInput }) =>
        api(`/payslip-periods/${id}/import/preview`, {
          method: "POST",
          body: payslipImportInputSchema.parse(body),
          schema: one(importResultSchema),
        }).then((r) => r.data),
    }),
    commit: useMutation({
      mutationFn: ({ id, body }: { id: string; body: PayslipImportInput }) =>
        api(`/payslip-periods/${id}/import/commit`, {
          method: "POST",
          body: payslipImportInputSchema.parse(body),
          schema: one(importResultSchema),
        }).then((r) => r.data),
      onSuccess,
    }),
    publish: useMutation({
      mutationFn: (id: string) =>
        api(`/payslip-periods/${id}/publish`, { method: "POST", schema: one(periodSchema) }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        api(`/payslip-periods/${id}`, { method: "DELETE", schema: z.unknown() }),
      onSuccess,
    }),
    edit: useMutation({
      mutationFn: ({ id, body }: { id: string; body: PayslipEditInput }) =>
        api(`/payslips/${id}`, {
          method: "PUT",
          body: payslipEditInputSchema.parse(body),
          schema: one(slipSchema),
        }).then((r) => r.data),
      onSuccess,
    }),
  };
}

/** Endpoint berkas mengembalikan byte; envelope JSON api() hanya dipakai untuk respons galat. */
export async function downloadPayrollFile(path: string, fileName: string, mime: string) {
  const session = await supabase.auth.getSession();
  const headers = new Headers({ Accept: mime });
  if (session.data.session?.access_token)
    headers.set("Authorization", `Bearer ${session.data.session.access_token}`);
  let response: Response;
  try {
    response = await fetch(`${env.VITE_API_BASE_URL}${path}`, { headers });
  } catch {
    throw new ApiError(0, "INTERNAL_ERROR", "Tidak dapat terhubung ke server.");
  }
  if (!response.ok) {
    const parsed = errorBodySchema.safeParse(await response.json().catch(() => null));
    if (parsed.success) {
      const { code, message, requestId, details } = parsed.data.error;
      throw new ApiError(response.status, code, message, requestId, details);
    }
    throw new ApiError(response.status, "INTERNAL_ERROR", "Berkas gagal diunduh.");
  }
  downloadBytes(new Uint8Array(await response.arrayBuffer()), fileName, mime);
}
