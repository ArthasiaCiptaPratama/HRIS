import {
  LEAVE_LOCATION_STATUSES,
  type LeaveAdjustInput,
  type LeaveBalanceImportInput,
  type LeaveDraftInput,
  type LeaveLocationPhotoInput,
  type LeavePreviewInput,
  type LeaveRequestInput,
  type LeaveTypeInput,
  type LeaveYearInput,
} from "@hris/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { z } from "zod";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { approvalSchema } from "./schemas";

// Tahap E — cuti tahunan, izin, sakit (D-072).

const one = <T extends z.ZodType>(schema: T) => z.object({ data: schema });
const many = <T extends z.ZodType>(schema: T) => z.object({ data: z.array(schema) });

export const leaveTypeSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  category: z.enum(["ANNUAL", "PERMIT", "SICK"]),
  maxDaysPerRequest: z.number().nullable(),
  documentRequiredAfterDays: z.number().nullable(),
  /** Keterangan untuk karyawan & berkas yang diperlukan (API lama → null). */
  description: z.string().nullable().default(null),
  documentLabel: z.string().nullable().default(null),
  /** TM-D66: wajib foto lokasi selama masa cuti (API lama → false). */
  requiresLocationPhoto: z.boolean().default(false),
  isActive: z.boolean(),
  sortOrder: z.number(),
});
export type LeaveType = z.infer<typeof leaveTypeSchema>;

export const leaveYearSchema = z.object({
  year: z.number(),
  quota: z.number(),
  isActive: z.boolean(),
  grantedAt: z.string().nullable(),
  settledAt: z.string().nullable(),
  expiredAt: z.string().nullable(),
});
export type LeaveYear = z.infer<typeof leaveYearSchema>;

const summarySchema = z.object({
  year: z.number(),
  granted: z.number(),
  adjusted: z.number(),
  used: z.number(),
  held: z.number(),
  collective: z.number(),
  expired: z.number(),
  settled: z.number(),
  balance: z.number(),
});
export type BalanceSummary = z.infer<typeof summarySchema>;

/** TM-D66–D73: status foto lokasi (tanpa koordinat; API lama → tidak berlaku). */
export const locationPhotoStateSchema = z
  .object({
    applicable: z.boolean(),
    required: z.boolean(),
    status: z.enum(LEAVE_LOCATION_STATUSES),
    capturedAt: z.string().nullable(),
  })
  .default({ applicable: false, required: false, status: "NOT_APPLICABLE", capturedAt: null });
export type LocationPhotoState = z.infer<typeof locationPhotoStateSchema>;

/** TM-D70/D71: foto + koordinat; dimuat hanya saat diminta (setiap pemuatan diaudit server). */
export const locationPhotoSchema = z.object({
  id: z.string(),
  url: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
  accuracyM: z.number(),
  altitudeM: z.number().nullable(),
  isMock: z.boolean(),
  capturedAt: z.string(),
  workDate: z.string(),
  mapUrl: z.string(),
  purged: z.boolean(),
});
export type LocationPhoto = z.infer<typeof locationPhotoSchema>;

export const leaveRequestSchema = z.object({
  id: z.string(),
  employee: z.object({
    id: z.string(),
    fullName: z.string(),
    employeeNumber: z.string().nullable(),
  }),
  type: z.object({ id: z.string(), code: z.string(), name: z.string(), category: z.string() }),
  startDate: z.string(),
  endDate: z.string(),
  workDates: z.array(z.string()),
  days: z.number(),
  /** Bagian hari yang memotong cuti tahunan (izin melebihi jatah). API lama → 0. */
  annualDays: z.number().default(0),
  reason: z.string(),
  attachmentUrl: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  approval: approvalSchema.nullable(),
  canCancel: z.boolean(),
  /** TM-D9 — catatan pemutus yang menolak (API lama → null). */
  rejectionNote: z.string().nullable().default(null),
  /** TM-D9 — pengajuan ini adalah pengajuan ulang dari pengajuan yang ditolak. */
  resubmittedFrom: z
    .object({
      id: z.string(),
      startDate: z.string(),
      endDate: z.string(),
      rejectionNote: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
  /** TM-D9 — batas ajukan ulang (YYYY-MM-DD) & boleh diajukan ulang sekarang. */
  resubmitUntil: z.string().nullable().default(null),
  canResubmit: z.boolean().default(false),
  /** TM-D38 — laporan "Saya tidak masuk" asal pengajuan (API lama → null). */
  report: z
    .object({ id: z.string(), reportedAt: z.string(), dueOn: z.string() })
    .nullable()
    .default(null),
  /** TM-D43 — konsekuensi penolakan lapor cepat (ANNUAL | UNPAID) & riwayat perubahannya. */
  rejectConsequence: z.string().nullable().default(null),
  rejectConsequenceNote: z.string().nullable().default(null),
  rejectConsequenceChangedAt: z.string().nullable().default(null),
  /** TM-D44 — pemilik boleh membunyikan lonceng; TM-D43 — boleh mengubah konsekuensi. */
  canNudge: z.boolean().default(false),
  canSetConsequence: z.boolean().default(false),
  locationPhoto: locationPhotoStateSchema,
});
export type LeaveRequest = z.infer<typeof leaveRequestSchema>;

const ledgerEntrySchema = z.object({
  id: z.string(),
  year: z.number().optional(),
  kind: z.string(),
  days: z.number(),
  workDate: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

const myLeaveSchema = z.object({
  year: z.number(),
  balances: z.array(summarySchema),
  /** TM-D104: sisa tahun lalu berlaku s.d. tanggal ini (31 Maret). API lama bisa null. */
  carryUntil: z.string().nullable(),
  /** TM-D104 — saldo tahun berjalan berlaku s.d. tanggal ini (31 Maret tahun depan; API lama → null). */
  expiresOn: z.string().nullable().default(null),
  ledger: z.array(ledgerEntrySchema),
  requests: z.array(leaveRequestSchema),
});

const previewSchema = z.object({
  dates: z.array(z.string()),
  days: z.number(),
  /** Hari yang memotong cuti tahunan (izin: kelebihan dari batas jenisnya). API lama → 0. */
  annualDays: z.number().default(0),
  charges: z.array(z.object({ year: z.number(), days: z.number() })),
  balances: z.array(z.object({ year: z.number(), balance: z.number() })),
  documentRequired: z.boolean(),
  conflicts: z.array(z.string()),
  /** TM-D9 — saldo cuti tahun ini sudah hangus; cuti tahunan ditolak server. API lama → null. */
  expiredYear: z.number().nullable().default(null),
  /** TM-D50 — hari potong cuti tahunan yang tidak tertutup saldo; > 0 → pengajuan ditolak server. API lama → 0. */
  shortfallDays: z.number().default(0),
});
export type LeavePreview = z.infer<typeof previewSchema>;

export const balanceRowSchema = summarySchema.extend({
  employee: z.object({
    id: z.string(),
    fullName: z.string(),
    employeeNumber: z.string().nullable(),
  }),
  carryBalance: z.number(),
});
export type BalanceRow = z.infer<typeof balanceRowSchema>;

export const leaveKeys = {
  all: ["leave"] as const,
  types: ["leave", "types"] as const,
  years: ["leave", "years"] as const,
  mine: ["leave", "me"] as const,
  requests: (params: object) => ["leave", "requests", params] as const,
  request: (id: string) => ["leave", "request", id] as const,
  drafts: ["leave", "drafts"] as const,
  balances: (companyId: string, year: number, q: string) =>
    ["leave", "balances", companyId, year, q] as const,
  ledger: (employeeId: string, year: number) => ["leave", "ledger", employeeId, year] as const,
  exits: (companyId: string) => ["leave", "exits", companyId] as const,
};

function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: leaveKeys.all });
    void queryClient.invalidateQueries({ queryKey: ["time-management"] });
  };
}

export function useLeaveTypes() {
  return useQuery({
    queryKey: leaveKeys.types,
    queryFn: ({ signal }) =>
      api("/leave-types", { schema: many(leaveTypeSchema), signal }).then((r) => r.data),
    staleTime: 5 * 60_000,
  });
}

export function useLeaveYears() {
  return useQuery({
    queryKey: leaveKeys.years,
    queryFn: ({ signal }) =>
      api("/leave-years", { schema: many(leaveYearSchema), signal }).then((r) => r.data),
  });
}

export function useLeaveMaster() {
  const refresh = useRefresh();
  const saveType = useMutation({
    mutationFn: ({ id, ...body }: LeaveTypeInput & { id?: string | undefined }) =>
      api(id ? `/leave-types/${id}` : "/leave-types", {
        method: id ? "PUT" : "POST",
        body,
        schema: one(leaveTypeSchema),
      }),
    onSuccess: refresh,
  });
  const saveYear = useMutation({
    mutationFn: (body: LeaveYearInput) =>
      api("/leave-years", { method: "PUT", body, schema: one(leaveYearSchema) }),
    onSuccess: refresh,
  });
  return { saveType, saveYear };
}

export function useMyLeave(enabled = true) {
  return useQuery({
    queryKey: leaveKeys.mine,
    queryFn: ({ signal }) =>
      api("/leave/me", { schema: one(myLeaveSchema), signal }).then((r) => r.data),
    enabled,
    retry: false,
  });
}

export function useLeavePreview() {
  return useMutation({
    mutationFn: (input: LeavePreviewInput) =>
      api("/leave/preview", { method: "POST", body: input, schema: one(previewSchema) }).then(
        (r) => r.data,
      ),
  });
}

export class AttachmentUploadError extends Error {}

export async function uploadAttachment(file: File) {
  const { data: upload } = await api("/leave/attachment-upload", {
    method: "POST",
    body: { contentType: file.type },
    schema: one(
      z.object({
        bucket: z.string(),
        path: z.string(),
        token: z.string(),
        signedUrl: z.string(),
        maxBytes: z.number(),
      }),
    ),
  });
  if (file.size > upload.maxBytes) {
    throw new AttachmentUploadError(
      `Ukuran maksimal ${Math.round(upload.maxBytes / 1024 / 1024)} MB.`,
    );
  }
  const { error } = await supabase.storage
    .from(upload.bucket)
    .uploadToSignedUrl(upload.path, upload.token, file, { contentType: file.type });
  if (error)
    throw new AttachmentUploadError("Lampiran gagal diunggah. Periksa koneksi lalu coba lagi.");
  return upload.path;
}

export class LocationPhotoUploadError extends Error {}

/** Hasil kamera + GPS di perangkat; diunggah baru saat dikirim (tanpa sisa unggahan bila dibatalkan). */
export interface CapturedLocationPhoto {
  blob: Blob;
  fix: Omit<LeaveLocationPhotoInput, "photoPath">;
}

/** TM-D70: unggah foto lokasi (JPEG hasil kamera) ke bucket privat lewat URL bertanda tangan. */
export async function uploadLocationPhoto(blob: Blob) {
  const { data: upload } = await api("/leave/location-photo-upload", {
    method: "POST",
    body: { contentType: "image/jpeg" },
    schema: one(
      z.object({
        bucket: z.string(),
        path: z.string(),
        token: z.string(),
        signedUrl: z.string(),
        maxBytes: z.number(),
      }),
    ),
  });
  if (blob.size > upload.maxBytes) {
    throw new LocationPhotoUploadError("Foto terlalu besar. Ambil ulang.");
  }
  const { error } = await supabase.storage
    .from(upload.bucket)
    .uploadToSignedUrl(upload.path, upload.token, blob, { contentType: "image/jpeg" });
  if (error) {
    throw new LocationPhotoUploadError("Foto gagal diunggah. Periksa koneksi lalu coba lagi.");
  }
  return upload.path;
}

export async function uploadedFix(photo: CapturedLocationPhoto): Promise<LeaveLocationPhotoInput> {
  return { ...photo.fix, photoPath: await uploadLocationPhoto(photo.blob) };
}

/** Kunci idempotensi (cocok ^[A-Za-z0-9_-]{8,64}$); UUID bila tersedia. */
export function newIdempotencyKey(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
  );
}

/**
 * Satu kunci per percobaan kirim: sama saat retry, baru saat `signature` (isi form) berubah atau
 * setelah `renew()` (kirim sukses) — server tidak membandingkan isi, jadi kunci lama + isi baru salah.
 */
export function useIdempotencyKey(signature: string) {
  const state = useRef({ signature, key: newIdempotencyKey() });
  if (state.current.signature !== signature) {
    state.current = { signature, key: newIdempotencyKey() };
  }
  return {
    key: () => state.current.key,
    renew: () => {
      state.current = { signature, key: newIdempotencyKey() };
    },
  };
}

/** Pengajuan cuti; `resubmitOfId` (TM-D9) = pengajuan ulang dari pengajuan DITOLAK milik sendiri. */
export function useLeaveActions() {
  const refresh = useRefresh();
  const create = useMutation({
    mutationFn: async ({
      file,
      locationPhoto,
      idempotencyKey,
      ...input
    }: Omit<LeaveRequestInput, "attachmentPath" | "locationPhoto"> & {
      idempotencyKey?: string | undefined;
      file?: File | null;
      locationPhoto?: CapturedLocationPhoto | null | undefined;
    }) => {
      const attachmentPath = file ? await uploadAttachment(file) : undefined;
      return api("/leave-requests", {
        method: "POST",
        ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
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
      api(`/leave-requests/${id}/cancel`, { method: "POST", schema: one(leaveRequestSchema) }),
    onSuccess: refresh,
  });
  return { create, cancel };
}

export interface LeaveListParams {
  scope: "inbox" | "all";
  companyId?: string | undefined;
  status?: string | undefined;
}

export function useLeaveRequests(params: LeaveListParams, enabled = true) {
  const search = new URLSearchParams({ scope: params.scope });
  if (params.companyId) search.set("companyId", params.companyId);
  if (params.status) search.set("status", params.status);
  return useQuery({
    queryKey: leaveKeys.requests(params),
    queryFn: ({ signal }) =>
      api(`/leave-requests?${search}`, { schema: many(leaveRequestSchema), signal }).then(
        (r) => r.data,
      ),
    enabled,
    placeholderData: (previous) => previous,
  });
}

export function useLeaveRequest(id: string | null) {
  return useQuery({
    queryKey: leaveKeys.request(id ?? ""),
    queryFn: ({ signal }) =>
      api(`/leave-requests/${id}`, { schema: one(leaveRequestSchema), signal }).then((r) => r.data),
    enabled: id !== null,
    staleTime: 5 * 60_000,
  });
}

export function useLeaveBalances(companyId: string | undefined, year: number, q: string) {
  const search = new URLSearchParams({ companyId: companyId ?? "", year: String(year) });
  if (q) search.set("q", q);
  return useQuery({
    queryKey: leaveKeys.balances(companyId ?? "", year, q),
    queryFn: ({ signal }) =>
      api(`/leave-balances?${search}`, { schema: many(balanceRowSchema), signal }).then(
        (r) => r.data,
      ),
    enabled: Boolean(companyId),
    placeholderData: (previous) => previous,
  });
}

export function useEmployeeLedger(employeeId: string | null, year: number) {
  return useQuery({
    queryKey: leaveKeys.ledger(employeeId ?? "", year),
    queryFn: ({ signal }) =>
      api(`/leave-balances/employees/${employeeId}?year=${year}`, {
        schema: one(z.object({ summary: summarySchema, entries: z.array(ledgerEntrySchema) })),
        signal,
      }).then((r) => r.data),
    enabled: employeeId !== null,
  });
}

export function useBalanceActions() {
  const refresh = useRefresh();
  const adjust = useMutation({
    mutationFn: (input: LeaveAdjustInput) =>
      api("/leave-balances/adjust", { method: "POST", body: input, schema: one(z.unknown()) }),
    onSuccess: refresh,
  });
  const importResult = one(
    z.object({
      total: z.number(),
      changed: z.number(),
      saved: z.number(),
      issues: z.array(
        z.object({ index: z.number(), employeeNumber: z.string(), message: z.string() }),
      ),
    }),
  );
  const previewImport = useMutation({
    mutationFn: (input: LeaveBalanceImportInput) =>
      api("/leave-balances/import/preview", {
        method: "POST",
        body: input,
        schema: importResult,
      }).then((r) => r.data),
  });
  const commitImport = useMutation({
    mutationFn: (input: LeaveBalanceImportInput) =>
      api("/leave-balances/import/commit", {
        method: "POST",
        body: input,
        schema: importResult,
      }).then((r) => r.data),
    onSuccess: refresh,
  });
  return { adjust, previewImport, commitImport };
}

// ── TM-D9: hak cuti karyawan keluar ──────────────────────────────────────────

export const exitSettlementSchema = z.object({
  id: z.string(),
  employee: z.object({
    id: z.string(),
    fullName: z.string(),
    employeeNumber: z.string().nullable(),
  }),
  companyId: z.string(),
  exitDate: z.string(),
  exitReason: z.string().nullable(),
  year: z.number(),
  remainingDays: z.number(),
  debtDays: z.number(),
  pendingDays: z.number(),
  formula: z.enum(["SIX_DAY", "FIVE_DAY"]),
  divisor: z.number(),
  status: z.enum(["OPEN", "PAID", "CANCELLED"]),
  note: z.string().nullable(),
  decidedAt: z.string().nullable(),
  /** Rupiah null bila penanya tidak punya grant labor.cost.read. */
  dailyWage: z.number().nullable(),
  payAmount: z.number().nullable(),
  debtAmount: z.number().nullable(),
  wageMissing: z.boolean(),
});
export type ExitSettlement = z.infer<typeof exitSettlementSchema>;

export function useExitSettlements(companyId: string | undefined, enabled = true) {
  const search = companyId ? `?${new URLSearchParams({ companyId })}` : "";
  return useQuery({
    queryKey: leaveKeys.exits(companyId ?? ""),
    queryFn: ({ signal }) =>
      api(`/leave-exit-settlements${search}`, {
        schema: many(exitSettlementSchema),
        signal,
      }).then((r) => r.data),
    enabled,
    placeholderData: (previous) => previous,
  });
}

export function useRecalculateExit() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) =>
      api(`/leave-exit-settlements/${id}/recalculate`, {
        method: "POST",
        schema: one(exitSettlementSchema),
      }).then((r) => r.data),
    onSuccess: refresh,
  });
}

export function useMarkExitPaid() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string | undefined }) =>
      api(`/leave-exit-settlements/${id}/paid`, {
        method: "POST",
        body: note ? { note } : {},
        schema: one(exitSettlementSchema),
      }).then((r) => r.data),
    onSuccess: refresh,
  });
}

/** Foto lokasi melekat pada pengajuan (`request`) atau laporan lapor cepat (`report`). */
export type LocationPhotoTarget = { kind: "request" | "report"; id: string };
const photoPath = (t: LocationPhotoTarget) =>
  `/${t.kind === "request" ? "leave-requests" : "leave-reports"}/${t.id}/location-photo`;

/** TM-D71: dimuat hanya saat `enabled` (klik pengguna) — tiap pemuatan tercatat di audit server. */
export function useLocationPhoto(target: LocationPhotoTarget, enabled: boolean) {
  return useQuery({
    queryKey: ["leave", "location-photo", target.kind, target.id] as const,
    queryFn: ({ signal }) =>
      api(photoPath(target), { schema: one(locationPhotoSchema), signal }).then((r) => r.data),
    enabled,
    staleTime: 4 * 60_000,
    retry: false,
  });
}

/** TM-D68: kirim/ganti foto lokasi (unggah → simpan); foto ulang sampai hari terakhir. */
export function useSetLocationPhoto() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({
      target,
      photo,
    }: {
      target: LocationPhotoTarget;
      photo: CapturedLocationPhoto;
    }) =>
      api(photoPath(target), {
        method: "PUT",
        body: await uploadedFix(photo),
        schema: z.unknown(),
      }),
    onSuccess: refresh,
  });
}

// TM-D79/D81/D82/D84: draf pengajuan (server). Foto lokasi TIDAK pernah ada di draf.

export const leaveDraftSchema = z.object({
  id: z.string(),
  leaveTypeId: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  reason: z.string().nullable(),
  /** Hanya path (tanpa URL pratinjau). */
  attachmentPath: z.string().nullable(),
  resubmitOfId: z.string().nullable(),
  expiresAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LeaveDraft = z.infer<typeof leaveDraftSchema>;

export function useLeaveDrafts() {
  return useQuery({
    queryKey: leaveKeys.drafts,
    queryFn: ({ signal }) =>
      api("/leave-drafts", { schema: many(leaveDraftSchema), signal }).then((r) => r.data),
    retry: false,
  });
}

/** PUT mengganti SELURUH isi draf: selalu kirim semua field. */
export function useLeaveDraftActions() {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const drafts = () => void queryClient.invalidateQueries({ queryKey: leaveKeys.drafts });
  const create = useMutation({
    mutationFn: (body: LeaveDraftInput) =>
      api("/leave-drafts", { method: "POST", body, schema: one(leaveDraftSchema) }).then(
        (r) => r.data,
      ),
    onSuccess: drafts,
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: LeaveDraftInput }) =>
      api(`/leave-drafts/${id}`, { method: "PUT", body, schema: one(leaveDraftSchema) }).then(
        (r) => r.data,
      ),
    onSuccess: drafts,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/leave-drafts/${id}`, { method: "DELETE", schema: one(z.object({ id: z.string() })) }),
    onSuccess: drafts,
  });
  const submit = useMutation({
    mutationFn: async ({
      id,
      locationPhoto,
      idempotencyKey,
    }: {
      id: string;
      locationPhoto?: CapturedLocationPhoto | null | undefined;
      idempotencyKey?: string | undefined;
    }) =>
      api(`/leave-drafts/${id}/submit`, {
        method: "POST",
        ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
        body: locationPhoto ? { locationPhoto: await uploadedFix(locationPhoto) } : {},
        schema: one(leaveRequestSchema),
      }).then((r) => r.data),
    onSuccess: refresh,
  });
  return { create, update, remove, submit };
}
