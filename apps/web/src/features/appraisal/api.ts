import {
  APPRAISAL_STALE,
  type AppraisalBulkDraftInput,
  type AppraisalCreateInput,
  type AppraisalListQuery,
  type AppraisalReassignInput,
  type AppraisalUpdateInput,
} from "@hris/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useAuth } from "@/features/auth/auth-provider";
import { employeePageSchema } from "@/features/employee/schemas";
import { api as sharedApi } from "@/lib/api";
import { type ApiClient, ApiError, createApiClient } from "@/lib/api-client";
import { env } from "@/lib/env";
import { errorMessage } from "@/lib/errors";
import { supabase } from "@/lib/supabase";
import { downloadBytes } from "@/lib/xlsx-write";
import {
  type AppraisalDetail,
  appraisalBulkResultSchema,
  appraisalDetailSchema,
  appraisalEventSchema,
  appraisalPageSchema,
  appraisalRecapSchema,
  appraisalTasksSchema,
  appraisalTemplateSchema,
  appraisalWithWarningsSchema,
} from "./schemas";

// PK: hook TanStack Query modul appraisal (dipakai HR; antrean Penilai/Superior dan hasil karyawan
// memakai daftar/detail yang sama lewat `scope`). Semua mutasi menyegarkan cache "appraisals".

/** Semua kunci memuat id akun: data satu akun tidak pernah terbaca akun lain di tab yang sama. */
export const appraisalKeys = {
  all: (userId: string) => ["appraisals", userId] as const,
  list: (userId: string) => ["appraisals", userId, "list"] as const,
  tasks: (userId: string) => ["appraisals", userId, "tasks"] as const,
  detail: (userId: string, id: string) => ["appraisals", userId, "detail", id] as const,
  events: (userId: string, id: string) => ["appraisals", userId, "events", id] as const,
};

const sessionChanged = () =>
  new ApiError(0, "INTERNAL_ERROR", "Sesi sudah berganti. Masuk lagi, lalu ulangi.");

/**
 * API atas nama satu akun. Token diambil dari sesi yang sama dengan yang dicek, jadi permintaan tertunda
 * tidak pernah memakai token akun lain; jawaban yang datang setelah sesi berganti dibuang.
 */
function apiAs(userId: string): ApiClient {
  const token = async () => {
    const { session } = (await supabase.auth.getSession()).data;
    if (session?.user.id !== userId) throw sessionChanged();
    return session.access_token;
  };
  const client = createApiClient({ baseUrl: env.VITE_API_BASE_URL, getAccessToken: token });
  return async (path, options) => {
    const [result] = await Promise.allSettled([client(path, options)]);
    await token();
    if (result.status === "rejected") throw result.reason;
    return result.value;
  };
}

/** Akun sesi ini beserta API-nya. */
export function useAppraisalApi() {
  const userId = useAuth().session?.user.id ?? "";
  return useMemo(() => ({ userId, api: apiAs(userId) }), [userId]);
}

/** `details[0].reason` dari 409 (`APPRAISAL_STALE` / `APPRAISAL_PERIOD_EXISTS`). */
export const isStale = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 409 &&
  (error.details?.[0] as { reason?: unknown } | undefined)?.reason === APPRAISAL_STALE;

/** Akses dicabut, dihapus, atau sesi berakhir: isi yang masih ada di cache tidak boleh ditampilkan lagi. */
export const isGone = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404].includes(error.status);

/** Pengganti pesan API ("Muat ulang"): hook di bawah sudah memuat ulang. */
export const STALE_TEXT = "Penilaian ini baru saja berubah; data terbaru sudah dimuat.";

/** Yang lebih baru dari dua `updatedAt`. */
export const laterVersion = (a: string, b: string | undefined) =>
  b !== undefined && Date.parse(b) > Date.parse(a) ? b : a;

/** Isi cache detail dari respons, kecuali cache sudah memuat versi yang lebih baru. */
export function putDetail(client: QueryClient, userId: string, data: AppraisalDetail) {
  client.setQueryData<AppraisalDetail>(appraisalKeys.detail(userId, data.id), (cached) =>
    cached && laterVersion(data.updatedAt, cached.updatedAt) !== data.updatedAt ? cached : data,
  );
}
const one = <T extends z.ZodType>(schema: T) => z.object({ data: schema });

export type AppraisalListParams = {
  page: number;
  pageSize: number;
  scope?: AppraisalListQuery["scope"];
  sort?: AppraisalListQuery["sort"] | undefined;
  q?: string | undefined;
  /** Dipisah koma. */
  status?: string | undefined;
  companyId?: string | undefined;
  periodYear?: string | undefined;
  periodSemester?: string | undefined;
  templateCode?: string | undefined;
  rating?: string | undefined;
  needsReassignment?: string | undefined;
};

/**
 * PK-D15: hasil Disetujui bisa dibuka ulang dari sesi lain. Halaman yang masih terbuka memeriksa lagi saat
 * kembali aktif dan tiap menit; tidak disimpan di cache setelah ditutup.
 */
export const RECHECK = {
  gcTime: 0,
  refetchOnWindowFocus: "always",
  refetchInterval: 60_000,
} as const;

export function useAppraisals(params: AppraisalListParams, options?: typeof RECHECK) {
  const { userId, api } = useAppraisalApi();
  return useQuery({
    queryKey: [...appraisalKeys.list(userId), params],
    queryFn: ({ signal }) => {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== "") search.set(key, String(value));
      }
      return api(`/appraisals?${search}`, { schema: appraisalPageSchema, signal });
    },
    placeholderData: (previous) => previous,
    ...options,
  });
}

export function useAppraisalTasks(enabled: boolean) {
  const { userId, api } = useAppraisalApi();
  return useQuery({
    queryKey: appraisalKeys.tasks(userId),
    queryFn: ({ signal }) =>
      api("/appraisals/my-tasks", { schema: one(appraisalTasksSchema), signal }).then(
        (r) => r.data,
      ),
    enabled,
  });
}

export function useAppraisal(id: string) {
  const { userId, api } = useAppraisalApi();
  return useQuery({
    queryKey: appraisalKeys.detail(userId, id),
    queryFn: ({ signal }) =>
      api(`/appraisals/${id}`, { schema: one(appraisalDetailSchema), signal }).then((r) => r.data),
    gcTime: RECHECK.gcTime,
    // Hanya yang Disetujui: form Penilai yang sedang diisi tidak dimuat ulang di latar. Berhenti saat ditolak.
    refetchOnWindowFocus: ({ state }) =>
      state.data?.status === "APPROVED" && !isGone(state.error)
        ? RECHECK.refetchOnWindowFocus
        : false,
    refetchInterval: ({ state }) =>
      state.data?.status === "APPROVED" && !isGone(state.error) ? RECHECK.refetchInterval : false,
  });
}

export function useAppraisalEvents(id: string) {
  const { userId, api } = useAppraisalApi();
  return useQuery({
    queryKey: appraisalKeys.events(userId, id),
    queryFn: ({ signal }) =>
      api(`/appraisals/${id}/events`, {
        schema: one(z.array(appraisalEventSchema)),
        signal,
      }).then((r) => r.data),
  });
}

export function useAppraisalTemplates() {
  return useQuery({
    queryKey: ["appraisal-templates"],
    queryFn: ({ signal }) =>
      sharedApi("/appraisal-templates", {
        schema: one(z.array(appraisalTemplateSchema)),
        signal,
      }).then((r) => r.data),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** Semua karyawan aktif satu PT (pilihan draf massal; API daftar maks 100 per halaman). */
export function useCompanyEmployees(companyId: string) {
  return useQuery({
    queryKey: ["employees", "list", "appraisal-bulk", companyId],
    queryFn: async ({ signal }) => {
      const rows: z.infer<typeof employeePageSchema>["data"] = [];
      for (let page = 1; ; page++) {
        const result = await sharedApi(
          `/employees?page=${page}&pageSize=100&active=true&companyId=${companyId}&sort=fullName%3Aasc`,
          { schema: employeePageSchema, signal },
        );
        rows.push(...result.data);
        if (!result.data.length || rows.length >= result.meta.total) return rows;
      }
    },
    enabled: companyId !== "",
  });
}

// Offline: gagal seketika (`networkMode: "always"`), tidak ditahan lalu dikirim diam-diam saat tersambung lagi.
const networkMode = "always";

/** Versi basi (409 `APPRAISAL_STALE`) = data sudah berubah di server: muat ulang. */
function useAppraisalMutation<V, R>(
  mutationFn: (api: ApiClient, input: V) => Promise<R>,
  scope: "all" | "list" = "all",
) {
  const queryClient = useQueryClient();
  const { userId, api } = useAppraisalApi();
  return useMutation({
    networkMode,
    mutationFn: (input: V) => mutationFn(api, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: appraisalKeys[scope](userId) }),
    onError: (error) =>
      isStale(error)
        ? queryClient.invalidateQueries({ queryKey: appraisalKeys.all(userId) })
        : undefined,
  });
}

const detailResult = one(appraisalDetailSchema);
/** `updatedAt` yang dilihat pengguna saat dialog dibuka. */
type Expected = { expectedUpdatedAt: string };

export const useCreateAppraisal = () =>
  useAppraisalMutation((api, body: AppraisalCreateInput) =>
    api("/appraisals", { method: "POST", body, schema: appraisalWithWarningsSchema }),
  );

export const useBulkAppraisalDrafts = () =>
  useAppraisalMutation((api, body: AppraisalBulkDraftInput) =>
    api("/appraisals/bulk-drafts", {
      method: "POST",
      body,
      schema: one(appraisalBulkResultSchema),
    }).then((r) => r.data),
  );

export const useUpdateAppraisal = (id: string) =>
  useAppraisalMutation((api, body: AppraisalUpdateInput & Expected) =>
    api(`/appraisals/${id}`, { method: "PATCH", body, schema: appraisalWithWarningsSchema }),
  );

export const useSendAppraisal = (id: string) =>
  useAppraisalMutation((api, body: Expected) =>
    api(`/appraisals/${id}/send`, { method: "POST", body, schema: detailResult }),
  );

export const useReassignAppraisal = (id: string) =>
  useAppraisalMutation((api, body: AppraisalReassignInput & Expected) =>
    api(`/appraisals/${id}/reassign`, { method: "POST", body, schema: detailResult }),
  );

export const useReopenAppraisal = (id: string) =>
  useAppraisalMutation((api, body: { reason: string } & Expected) =>
    api(`/appraisals/${id}/reopen`, { method: "POST", body, schema: appraisalWithWarningsSchema }),
  );

// Hanya daftar yang disegarkan: menyegarkan detail yang baru dihapus menghasilkan 404.
export const useDeleteAppraisal = (id: string) =>
  useAppraisalMutation(
    (api, body: { reason?: string } & Expected) =>
      api(`/appraisals/${id}`, {
        method: "DELETE",
        body,
        schema: one(z.object({ id: z.string() })),
      }),
    "list",
  );

// Portal (Penilai/Superior). Detail diisi dari respons, tidak dimuat ulang: setelah tolak, Superior
// mendapat 404 untuk rekaman itu.

export function usePatchScores(id: string) {
  const { api } = useAppraisalApi();
  return useMutation({
    networkMode,
    mutationFn: ({
      body,
      signal,
    }: {
      /** Dasar isian: revisi dan versi isi yang disunting (dibuka ulang/ditolak sesudahnya → 409). */
      body: AppraisalUpdateInput & { expectedRevision: number; baseUpdatedAt: string };
      signal: AbortSignal;
    }) =>
      api(`/appraisals/${id}`, {
        method: "PATCH",
        body,
        schema: appraisalWithWarningsSchema,
        signal,
      }),
  });
}

export function useAppraisalDecision(id: string) {
  const queryClient = useQueryClient();
  const { userId, api } = useAppraisalApi();
  return useMutation({
    networkMode,
    mutationFn: ({
      action,
      ...body
    }: { action: "submit" | "approve" | "reject"; note?: string } & Expected) =>
      api(`/appraisals/${id}/${action}`, { method: "POST", body, schema: detailResult }),
    onSuccess: ({ data }) => {
      putDetail(queryClient, userId, data);
      for (const queryKey of [
        appraisalKeys.list(userId),
        appraisalKeys.tasks(userId),
        appraisalKeys.events(userId, id),
      ])
        void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) =>
      error instanceof ApiError && [404, 409, 422].includes(error.status)
        ? queryClient.invalidateQueries({ queryKey: appraisalKeys.all(userId) })
        : undefined,
  });
}

// T2b: rekap, ekspor Excel, dan PDF.

/** `query` = companyId + periode (query yang sama dipakai ekspor); `null` = PT belum dipilih. */
export function useAppraisalRecap(query: string | null) {
  const { userId, api } = useAppraisalApi();
  return useQuery({
    queryKey: [...appraisalKeys.all(userId), "recap", query],
    queryFn: ({ signal }) =>
      api(`/appraisal-recaps?${query}`, { schema: one(appraisalRecapSchema), signal }).then(
        (r) => r.data,
      ),
    enabled: query !== null,
  });
}

const fileResult = one(z.object({ fileName: z.string(), contentBase64: z.string() }));

/**
 * Berkas dari API. Mutasi, bukan query: hanya jalan saat tombol ditekan, tanpa prefetch dan tanpa diulang
 * sendiri (setiap ekspor tercatat di audit).
 */
export function useAppraisalDownload(path: string, mime: string) {
  const queryClient = useQueryClient();
  const { userId, api } = useAppraisalApi();
  return useMutation({
    networkMode,
    mutationFn: async () => {
      const { data } = await api(path, { schema: fileResult });
      const bytes = Uint8Array.from(atob(data.contentBase64), (c) => c.charCodeAt(0));
      downloadBytes(bytes, data.fileName, mime);
      return data.fileName;
    },
    onSuccess: (fileName) => toast.success(`${fileName} diunduh.`),
    onError: (error) => {
      toast.error(errorMessage(error));
      // Status/akses sudah berubah di server: muat ulang supaya tombolnya ikut benar.
      if (error instanceof ApiError && [404, 422].includes(error.status))
        void queryClient.invalidateQueries({ queryKey: appraisalKeys.all(userId) });
    },
  });
}
