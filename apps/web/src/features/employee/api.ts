import type {
  CorrectContractInput,
  CreateContractInput,
  DailyWageInput,
  EmployeeHomebaseInput,
  EmployeeHomebaseUpdate,
  EmployeeLocationGroup,
  EmployeePopulation,
  EmployeeProfileInput,
  EmployeeProfileUpdateInput,
  EmploymentCategory,
  EmploymentCategoryGroup,
  ExitReason,
  ExtendContractInput,
  PromoteEmployeeInput,
} from "@hris/shared";
import {
  type OrgChartChangeBatch,
  orgChartChangePreviewSchema,
  orgChartChangeResultSchema,
} from "@hris/shared";
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { z } from "zod";
import { api } from "@/lib/api";
import { prepareProfilePhoto } from "@/lib/image";
import { supabase } from "@/lib/supabase";
import { downloadBytes } from "@/lib/xlsx-write";
import { useStoredCompanyId } from "./company-scope";
import { contractActionResultSchema, employeeContractsSchema, thlSchema } from "./contract-schemas";
import {
  dashboardSchema,
  employeeDetailSchema,
  employeeHomebaseEntrySchema,
  employeeListItemSchema,
  employeePageSchema,
  fieldChangesPageSchema,
  managerOptionSchema,
  masterDataSchema,
  one,
  orgChartSchema,
  orgPersonCardSchema,
  orgStructureSchema,
  summarySchema,
} from "./schemas";

// Strategi cache (TanStack Query, memori saja — API mengirim Cache-Control: no-store):
// - master data jarang berubah → staleTime 5 menit, satu request untuk semua pilihan;
// - daftar & ringkasan → 30 detik + keepPreviousData supaya pindah halaman tidak berkedip;
// - detail (bisa berisi data sensitif) → 15 detik, dibuang dari memori 1 menit setelah ditutup;
// - setiap mutasi meng-invalidasi semua kunci "employees" (daftar, ringkasan, detail, struktur).

export const employeeKeys = {
  all: ["employees"] as const,
  list: (params: EmployeeListParams) => ["employees", "list", params] as const,
  summary: (companyId: string | undefined) => ["employees", "summary", companyId ?? "all"] as const,
  dashboard: ["employees", "dashboard"] as const,
  detail: (id: string, view: DetailView) => ["employees", "detail", id, view] as const,
  fieldChanges: (id: string) => ["employees", "field-changes", id] as const,
  structure: ["employees", "structure"] as const,
  chart: (companyId: string | null) => ["employees", "org-chart", companyId ?? "default"] as const,
  card: (id: string) => ["employees", "org-chart", "card", id] as const,
  managerOptions: ["employees", "manager-options"] as const,
  masterData: ["master-data"] as const,
};

export interface EmployeeListParams {
  page: number;
  pageSize: number;
  active: boolean;
  q?: string | undefined;
  category?: EmploymentCategory | undefined;
  thlStatus?: "APPROACHING" | "REQUIRED" | undefined;
  pkwtStage?: "1" | "2" | "3" | "NONE" | undefined;
  /** KTR-D5 (K2): kontrak aktif berakhir ≤ N hari lagi, termasuk yang sudah lewat. */
  contractEndsWithin?: number | undefined;
  group?: EmploymentCategoryGroup | undefined;
  /** EMP-D12: sembunyikan kategori Magang (opt-in, hanya Semua Karyawan Aktif). */
  excludeInternship?: boolean | undefined;
  /** D-040: perusahaan terpilih di top bar (tanpa = semua dalam cakupan). */
  companyId?: string | undefined;
  departmentId?: string | undefined;
  workLocationId?: string | undefined;
  /** EMP-D6: homebase (POH) yang berlaku sekarang. */
  homebaseId?: string | undefined;
  /** D-063: hanya karyawan tanpa NIP. */
  missingNumber?: boolean | undefined;
  managerWithoutAccount?: boolean | undefined;
  noRosterToday?: boolean | undefined;
  withoutManager?: boolean | undefined;
  missingKtp?: boolean | undefined;
  sort: string;
}

function toQuery(params: object) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.toString();
}

const fetchEmployees = (params: EmployeeListParams, signal?: AbortSignal) =>
  api(`/employees?${toQuery(params)}`, { schema: employeePageSchema, signal });

export function useEmployees(params: EmployeeListParams, enabled = true) {
  return useQuery({
    queryKey: employeeKeys.list(params),
    queryFn: ({ signal }) => fetchEmployees(params, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Prefetch halaman pertama saat kursor di atas menu (navigasi terasa instan). */
export function prefetchEmployees(queryClient: QueryClient, params: EmployeeListParams) {
  return queryClient.prefetchQuery({
    queryKey: employeeKeys.list(params),
    queryFn: ({ signal }) => fetchEmployees(params, signal),
    staleTime: 30_000,
  });
}

export function useEmployeeSummary(enabled = true) {
  const { selectedId } = useCompanyScope(enabled);
  return useQuery({
    queryKey: employeeKeys.summary(selectedId),
    queryFn: ({ signal }) =>
      api(`/employees/summary${selectedId ? `?companyId=${selectedId}` : ""}`, {
        schema: one(summarySchema),
        signal,
      }).then((r) => r.data),
    enabled,
    staleTime: 60_000,
  });
}

/** Dashboard SA/HR (cakupan PT aktor, D-040); kunci di bawah "employees" sehingga ikut segar setelah mutasi/import. */
export function useDashboard(enabled = true) {
  return useQuery({
    queryKey: employeeKeys.dashboard,
    queryFn: ({ signal }) =>
      api("/dashboard", { schema: one(dashboardSchema), signal }).then((r) => r.data),
    enabled,
    staleTime: 60_000,
  });
}

/**
 * D-040: perusahaan yang boleh dilihat (dari /master-data, sudah disaring API) + pilihan top bar.
 * `showCompany` = pengguna melihat > 1 perusahaan → kolom/label perusahaan ditampilkan.
 */
export function useCompanyScope(enabled = true) {
  const master = useMasterData(enabled);
  const stored = useStoredCompanyId();
  const companies = master.data?.companies ?? [];
  const selectedId = stored && companies.some((c) => c.id === stored) ? stored : undefined;
  return { companies, selectedId, showCompany: companies.length > 1 };
}

export type DetailView = "work" | "full";

/**
 * "work" = data kerja (tanpa data sensitif, tanpa audit). "full" hanya diminta saat tab
 * sensitif dibuka (need-to-know): setiap pembacaan data sensitif tercatat di audit log.
 */
export function useEmployee(id: string | null, view: DetailView = "work", enabled = true) {
  return useQuery({
    queryKey: employeeKeys.detail(id ?? "", view),
    queryFn: ({ signal }) =>
      api(`/employees/${id}?view=${view}`, { schema: one(employeeDetailSchema), signal }).then(
        (r) => r.data,
      ),
    enabled: enabled && id !== null,
    staleTime: view === "full" ? 0 : 15_000,
    gcTime: view === "full" ? 0 : 60_000,
  });
}

/** Riwayat sensitif dibaca saat tab dibuka dan dibuang saat tab ditutup. */
export function useEmployeeFieldChanges(id: string) {
  return useInfiniteQuery({
    queryKey: employeeKeys.fieldChanges(id),
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) =>
      api(`/employees/${id}/field-changes?page=${pageParam}&pageSize=50`, {
        schema: fieldChangesPageSchema,
        signal,
      }),
    getNextPageParam: (last) =>
      last.meta.page * last.meta.pageSize < last.meta.total ? last.meta.page + 1 : undefined,
    staleTime: 0,
    gcTime: 0,
  });
}

/**
 * Bahan formulir cetak (.xlsx): selalu diambil baru (tidak di-cache) karena setiap unduhan
 * tercatat di audit log (`employee.printed`). API menolak (403) selain SA/HR.
 */
const employeeFormFileSchema = one(
  z.object({
    fileName: z.string(),
    contentType: z.string(),
    contentBase64: z.string(),
    photo: z.enum(["included", "none", "unsupported", "failed"]),
  }),
);

/**
 * Print data: Formulir Data Karyawan (PDF dari template HR, dibuat server, tercatat di audit).
 * `photoBase64` = pas foto JPEG yang disiapkan browser (foto profil tersimpan WebP).
 */
export function fetchEmployeeForm(id: string, photoBase64: string | null) {
  return api(`/employees/${id}/print`, {
    method: "POST",
    body: { photoBase64 },
    schema: employeeFormFileSchema,
  }).then((r) => r.data);
}

export function useMasterData(enabled = true) {
  return useQuery({
    queryKey: employeeKeys.masterData,
    queryFn: ({ signal }) =>
      api("/master-data", { schema: one(masterDataSchema), signal }).then((r) => r.data),
    enabled,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
}

export function useOrgStructure() {
  return useQuery({
    queryKey: employeeKeys.structure,
    queryFn: ({ signal }) =>
      api("/org-structure", { schema: one(orgStructureSchema), signal }).then((r) => r.data),
    staleTime: 60_000,
  });
}

/** D-051: bagan organisasi per PT (kolom direktori; foto URL bertanda tangan berlaku singkat). */
export function useOrgChart(companyId: string | null) {
  return useQuery({
    queryKey: employeeKeys.chart(companyId),
    queryFn: ({ signal }) =>
      api(`/org-chart${companyId ? `?companyId=${companyId}` : ""}`, {
        schema: one(orgChartSchema),
        signal,
      }).then((r) => r.data),
    placeholderData: (previous) => previous,
    staleTime: 60_000,
  });
}

/** ORG-D2: pratinjau dampak draf bagan (dry-run di server, tidak menyimpan). */
export function useOrgChartPreview() {
  return useMutation({
    mutationFn: (body: OrgChartChangeBatch) =>
      api("/org-chart/changes/preview", {
        method: "POST",
        body,
        schema: one(orgChartChangePreviewSchema),
      }).then((r) => r.data),
  });
}

/** ORG-D2: simpan draf bagan dalam satu transaksi (409 = bagan sudah diubah editor lain). */
export function useApplyOrgChartChanges() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: OrgChartChangeBatch) =>
      api("/org-chart/changes", {
        method: "POST",
        body,
        schema: one(orgChartChangeResultSchema),
      }).then((r) => r.data),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
        queryClient.invalidateQueries({ queryKey: employeeKeys.masterData }),
      ]),
  });
}

/** D-051: kartu profil kerja untuk role yang tidak membuka detail karyawan lengkap. */
export function useOrgPersonCard(id: string | null) {
  return useQuery({
    queryKey: employeeKeys.card(id ?? ""),
    queryFn: ({ signal }) =>
      api(`/org-chart/people/${id}`, { schema: one(orgPersonCardSchema), signal }).then(
        (r) => r.data,
      ),
    enabled: id !== null,
    staleTime: 60_000,
  });
}

export function useManagerOptions(enabled = true) {
  return useQuery({
    queryKey: employeeKeys.managerOptions,
    queryFn: ({ signal }) =>
      api("/employees/manager-options", {
        schema: one(managerOptionSchema.array()),
        signal,
      }).then((r) => r.data),
    enabled,
    staleTime: 60_000,
  });
}

// ── Mutasi ──────────────────────────────────────────────────────────────────

function useEmployeeMutation<TInput, TResult>(request: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
  });
}

const item = one(employeeListItemSchema);

export interface EmployeeWriteBody {
  employeeNumber: string | null;
  fullName: string;
  workEmail: string | null;
  phoneNumber: string | null;
  emergencyPhone: string | null;
  emergencyContactName: string | null;
  emergencyContactRelationship: string | null;
  gender: "MALE" | "FEMALE" | null;
  joinDate: string;
  /** D-039: wajib saat tambah; saat ubah = pindah perusahaan bila berbeda. */
  companyId: string;
  employmentStatusId?: string;
  positionId: string;
  workLocationId: string | null;
  /** ORG-D8: grade tidak lagi diisi dari form (level ikut jabatan); tanpa field = tidak diubah. */
  gradeId?: string | null;
  /** Tanpa field = tidak diubah (mode atasan otomatis dari pos, D-053). */
  managerId?: string | null;
  /** D-051: pos jabatan; null = lepas dari pos. */
  orgPostId?: string | null;
  /** D-053: true = atasan manual; false = otomatis dari pos. */
  managerOverride?: boolean;
  /** EMP-D6: homebase awal, berlaku mulai tanggal masuk (hanya POST; ubah lewat riwayat homebase). */
  homebaseId?: string | null;
  /** EMP-D2: data profil lengkap saat tambah (hanya POST). */
  profile?: EmployeeProfileInput;
}

export const useCreateEmployee = () =>
  useEmployeeMutation((body: EmployeeWriteBody) =>
    api("/employees", { method: "POST", body, schema: item }),
  );

export const useUpdateEmployee = () =>
  useEmployeeMutation(({ id, body }: { id: string; body: Partial<EmployeeWriteBody> }) =>
    api(`/employees/${id}`, { method: "PATCH", body, schema: item }),
  );

/** EMP-D4: ubah data pribadi / keluarga / rekening langsung (bagian yang dikirim diganti utuh). */
export function useUpdateEmployeeProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: EmployeeProfileUpdateInput }) =>
      api(`/employees/${id}/profile`, {
        method: "PATCH",
        body,
        schema: one(employeeDetailSchema),
      }).then((r) => r.data),
    // Detail terbaru langsung dari respons: dialog yang segera dibuka lagi tidak memakai data lama.
    onSuccess: (detail) => {
      queryClient.setQueryData(employeeKeys.detail(detail.id, "full"), detail);
      return queryClient.invalidateQueries({ queryKey: employeeKeys.all });
    },
  });
}

// ── EMP-D6: riwayat homebase (POH) ─────────────────────────────────────────
// Mutasi menyegarkan semua kunci "employees": detail (nilai sekarang + riwayat), daftar (kolom & filter),
// dan riwayat perubahan data (fieldChanges). Jumlah karyawan per homebase di Master Data ikut segar.

const homebaseEntry = one(employeeHomebaseEntrySchema);

function useHomebaseMutation<TInput>(request: (input: TInput) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["organization"] }),
      ]),
  });
}

export const useAddEmployeeHomebase = () =>
  useHomebaseMutation(({ employeeId, body }: { employeeId: string; body: EmployeeHomebaseInput }) =>
    api(`/employees/${employeeId}/homebases`, { method: "POST", body, schema: homebaseEntry }),
  );

export const useUpdateEmployeeHomebase = () =>
  useHomebaseMutation(
    ({
      employeeId,
      entryId,
      body,
    }: {
      employeeId: string;
      entryId: string;
      body: EmployeeHomebaseUpdate;
    }) =>
      api(`/employees/${employeeId}/homebases/${entryId}`, {
        method: "PATCH",
        body,
        schema: homebaseEntry,
      }),
  );

export const useDeleteEmployeeHomebase = () =>
  useHomebaseMutation(({ employeeId, entryId }: { employeeId: string; entryId: string }) =>
    api(`/employees/${employeeId}/homebases/${entryId}`, {
      method: "DELETE",
      schema: one(z.object({ id: z.string() })),
    }),
  );

export const useChangeStatus = () =>
  useEmployeeMutation(
    ({
      id,
      ...body
    }: {
      id: string;
      employmentStatusId: string;
      effectiveDate: string;
      note?: string;
      contract?: Omit<CreateContractInput, "kind" | "note">;
    }) =>
      api(`/employees/${id}/status-change`, {
        method: "POST",
        body,
        schema: one(employeeListItemSchema.extend({ warnings: z.array(z.string()).default([]) })),
      }),
  );

export function useEmployeeContracts(id: string, enabled = true) {
  return useQuery({
    queryKey: ["employees", "contracts", id],
    queryFn: ({ signal }) =>
      api(`/employees/${id}/contracts`, {
        schema: one(employeeContractsSchema),
        signal,
      }).then((r) => r.data),
    enabled,
    staleTime: 15_000,
    gcTime: 60_000,
  });
}

export type ContractAction =
  | { action: "create"; body: CreateContractInput }
  | { action: "extend"; contractId: string; body: ExtendContractInput }
  | { action: "promote"; body: PromoteEmployeeInput }
  | { action: "fail"; body: PromoteEmployeeInput }
  | { action: "end"; contractId: string; body: PromoteEmployeeInput }
  | { action: "correct"; contractId: string; body: CorrectContractInput };

export function useContractAction(employeeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ContractAction) => {
      const path =
        input.action === "create"
          ? "contracts"
          : input.action === "promote"
            ? "promote"
            : input.action === "fail"
              ? "probation/fail"
              : `contracts/${input.contractId}/${input.action}`;
      return api(`/employees/${employeeId}/${path}`, {
        method: "POST",
        body: input.body,
        schema: one(contractActionResultSchema),
      }).then((r) => r.data);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
  });
}

export const useDeactivateEmployee = () =>
  useEmployeeMutation(
    ({
      id,
      ...body
    }: {
      id: string;
      effectiveDate: string;
      exitReason: ExitReason;
      note?: string;
    }) => api(`/employees/${id}/deactivate`, { method: "POST", body, schema: item }),
  );

// ── Foto profil (D-037) ─────────────────────────────────────────────────────
// Alur: minta URL unggah (API) → unggah langsung ke Supabase Storage dengan token sekali pakai →
// konfirmasi (API memeriksa tipe & ukuran, menyimpan path, menghapus foto lama).

const uploadUrlSchema = one(
  z.object({
    bucket: z.string(),
    path: z.string(),
    token: z.string(),
    signedUrl: z.string(),
    maxBytes: z.number(),
  }),
);
const photoResultSchema = one(z.object({ photoUrl: z.string().nullable() }));

export class PhotoUploadError extends Error {}

export const useUploadPhoto = () =>
  useEmployeeMutation(async ({ id, file }: { id: string; file: File }) => {
    const { blob, contentType } = await prepareProfilePhoto(file);
    const { data: upload } = await api(`/employees/${id}/photo/upload-url`, {
      method: "POST",
      body: { contentType },
      schema: uploadUrlSchema,
    });
    if (blob.size > upload.maxBytes) {
      throw new PhotoUploadError("Foto masih terlalu besar setelah dikompres (maks 2 MB).");
    }
    const { error } = await supabase.storage
      .from(upload.bucket)
      .uploadToSignedUrl(upload.path, upload.token, blob, { contentType });
    if (error) throw new PhotoUploadError("Foto gagal diunggah. Periksa koneksi lalu coba lagi.");
    return api(`/employees/${id}/photo`, {
      method: "POST",
      body: { path: upload.path },
      schema: photoResultSchema,
    });
  });

export const useDeletePhoto = () =>
  useEmployeeMutation(({ id }: { id: string }) =>
    api(`/employees/${id}/photo`, { method: "DELETE", schema: photoResultSchema }),
  );

export const useReactivateEmployee = () =>
  useEmployeeMutation(
    ({
      id,
      ...body
    }: {
      id: string;
      effectiveDate: string;
      employmentStatusId?: string;
      note?: string;
    }) => api(`/employees/${id}/reactivate`, { method: "POST", body, schema: item }),
  );

export type EmployeeExportSection =
  | "identity"
  | "contact"
  | "personal"
  | "bank"
  | "family"
  | "education"
  | "training"
  | "experience"
  | "employment";
export type EmployeeExportBody = (
  | { filter: Omit<EmployeeListParams, "page" | "pageSize"> }
  | { employeeIds: string[] }
) & {
  sections: EmployeeExportSection[];
  population?: EmployeePopulation;
  locationGroups?: EmployeeLocationGroup[];
};

/** EMP-D7: data sensitif tidak disimpan ke cache TanStack Query. */
export async function exportEmployees(body: EmployeeExportBody) {
  const payload =
    "filter" in body
      ? {
          ...body,
          filter: {
            ...body.filter,
            // EMP-D13: pemisahan magang ditentukan `population` di server, bukan filter ini.
            excludeInternship: undefined,
            active: true,
            missingNumber:
              body.filter.missingNumber === undefined
                ? undefined
                : String(body.filter.missingNumber),
          },
        }
      : body;
  const { data } = await api("/employees/export", {
    method: "POST",
    body: payload,
    schema: one(
      z.object({ fileName: z.string(), rows: z.number().int(), contentBase64: z.string() }),
    ),
  });
  downloadBytes(
    Uint8Array.from(atob(data.contentBase64), (c) => c.charCodeAt(0)),
    data.fileName,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  return data;
}

export function useSetDailyWage(employeeId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: DailyWageInput) =>
      api(`/employees/${employeeId}/daily-wage`, {
        method: "PUT",
        body,
        schema: one(z.object({ thl: thlSchema.nullable() })),
      }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: employeeKeys.all }),
        client.invalidateQueries({ queryKey: ["reports", "thl-attendance-wage"] }),
      ]),
  });
}
