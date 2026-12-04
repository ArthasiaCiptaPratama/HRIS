import type {
  LeaveRejectConsequenceInput,
  LeaveReportCompleteInput,
  LeaveReportInput,
} from "@hris/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { api } from "@/lib/api";
import {
  type CapturedLocationPhoto,
  leaveKeys,
  leaveRequestSchema,
  locationPhotoStateSchema,
  uploadAttachment,
  uploadedFix,
} from "./leave-api";

// TM-D38–D45 — lapor cepat "Saya tidak masuk", lonceng, konsekuensi penolakan.

const one = <T extends z.ZodType>(schema: T) => z.object({ data: schema });
const many = <T extends z.ZodType>(schema: T) => z.object({ data: z.array(schema) });

export const leaveReportSchema = z.object({
  id: z.string(),
  employee: z.object({
    id: z.string(),
    fullName: z.string(),
    employeeNumber: z.string().nullable(),
  }),
  startDate: z.string(),
  endDate: z.string(),
  workDates: z.array(z.string()),
  days: z.number(),
  leaveType: z
    .object({ id: z.string(), code: z.string(), name: z.string(), category: z.string() })
    .nullable(),
  status: z.string(),
  reportedAt: z.string(),
  /** Tanggal pengingat (hari ke-5) & keputusan otomatis (hari ke-7). */
  reminderOn: z.string(),
  dueOn: z.string(),
  completedAt: z.string().nullable(),
  autoDecidedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  leaveRequestId: z.string().nullable(),
  canComplete: z.boolean(),
  canCancel: z.boolean(),
  /** TM-D68/D69: foto lokasi lapor cepat (dibawa ke pengajuan saat dilengkapi). */
  locationPhoto: locationPhotoStateSchema,
});
export type LeaveReport = z.infer<typeof leaveReportSchema>;

const myReportsSchema = z.object({
  quota: z.object({ month: z.string(), limit: z.number(), used: z.number() }),
  reports: z.array(leaveReportSchema),
});

export const nudgeResultSchema = z.object({
  sentAt: z.string(),
  remainingToday: z.number(),
  nextAllowedAt: z.string().nullable(),
});
export type NudgeResult = z.infer<typeof nudgeResultSchema>;

export const reportKeys = {
  mine: ["leave", "reports", "me"] as const,
  list: (params: object) => ["leave", "reports", "list", params] as const,
};

function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: leaveKeys.all });
    void queryClient.invalidateQueries({ queryKey: ["time-management"] });
  };
}

export function useMyLeaveReports(enabled = true) {
  return useQuery({
    queryKey: reportKeys.mine,
    queryFn: ({ signal }) =>
      api("/leave-reports/me", { schema: one(myReportsSchema), signal }).then((r) => r.data),
    enabled,
    retry: false,
  });
}

/** TM-D45: daftar laporan (bawaan "Menunggu alasan") untuk atasan rantai, HR PT, SA. */
export function useLeaveReports(params: { companyId?: string | undefined }, enabled = true) {
  const search = new URLSearchParams({ status: "AWAITING_REASON" });
  if (params.companyId) search.set("companyId", params.companyId);
  return useQuery({
    queryKey: reportKeys.list(params),
    queryFn: ({ signal }) =>
      api(`/leave-reports?${search}`, { schema: many(leaveReportSchema), signal }).then(
        (r) => r.data,
      ),
    enabled,
    placeholderData: (previous) => previous,
  });
}

export function useLeaveReportActions() {
  const refresh = useRefresh();
  const create = useMutation({
    mutationFn: ({
      idempotencyKey,
      ...input
    }: LeaveReportInput & { idempotencyKey?: string | undefined }) =>
      api("/leave-reports", {
        method: "POST",
        ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
        body: input,
        schema: one(leaveReportSchema),
      }).then((r) => r.data),
    onSuccess: refresh,
  });
  const complete = useMutation({
    mutationFn: async ({
      id,
      file,
      locationPhoto,
      ...input
    }: Omit<LeaveReportCompleteInput, "attachmentPath" | "locationPhoto"> & {
      id: string;
      file?: File | null;
      locationPhoto?: CapturedLocationPhoto | null | undefined;
    }) => {
      const attachmentPath = file ? await uploadAttachment(file) : undefined;
      return api(`/leave-reports/${id}/complete`, {
        method: "POST",
        body: {
          ...input,
          attachmentPath,
          ...(locationPhoto ? { locationPhoto: await uploadedFix(locationPhoto) } : {}),
        },
        schema: one(leaveRequestSchema),
      }).then((r) => r.data);
    },
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (id: string) =>
      api(`/leave-reports/${id}/cancel`, { method: "POST", schema: one(leaveReportSchema) }),
    onSuccess: refresh,
  });
  return { create, complete, cancel };
}

/** TM-D44: lonceng ke approver yang menunggu (maks 2/hari, jarak ≥ 1 jam). */
export function useNudgeLeave() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (requestId: string) =>
      api(`/leave-requests/${requestId}/nudge`, {
        method: "POST",
        schema: one(nudgeResultSchema),
      }).then((r) => r.data),
    onSuccess: refresh,
  });
}

/** TM-D43: pilih/ubah konsekuensi penolakan lapor cepat (alasan wajib). */
export function useSetRejectConsequence() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ requestId, ...body }: LeaveRejectConsequenceInput & { requestId: string }) =>
      api(`/leave-requests/${requestId}/reject-consequence`, {
        method: "PUT",
        body,
        schema: one(leaveRequestSchema),
      }).then((r) => r.data),
    onSuccess: refresh,
  });
}
