import {
  DOCUMENT_MIME_TYPES,
  type DocumentType,
  documentMaxSizeMb,
  type IdentityCheckInput,
  type OnboardingBatchInput,
  type OnboardingCandidateInput,
  type OnboardingDecisionInput,
  type OnboardingEmailInviteInput,
  type OnboardingLinkCreateInput,
  type OnboardingLinkRegisterInput,
  type OnboardingStatus,
  type OnboardingWorkCheckInput,
  type WizardSaveSection,
} from "@hris/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { authKeys } from "@/features/auth/api";
import { api } from "@/lib/api";
import { prepareDocumentFile } from "@/lib/image";
import { supabase } from "@/lib/supabase";
import {
  batchSchema,
  bulkResendResultSchema,
  candidatePageSchema,
  documentUploadUrlSchema,
  emailInviteResultSchema,
  inviteExistingResultSchema,
  type MyOnboarding,
  myOnboardingSchema,
  onboardingLinkCreateResultSchema,
  onboardingLinkSchema,
  onboardingReviewSchema,
  one,
  previewSchema,
  processResultSchema,
  publicOnboardingLinkSchema,
} from "./schemas";

// D-045 bagian a: hook Penerimaan Karyawan Baru.

export const onboardingKeys = {
  all: ["onboarding"] as const,
  list: (params: Record<string, unknown>) => ["onboarding", "list", params] as const,
  batch: (id: string) => ["onboarding", "batch", id] as const,
  review: (employeeId: string) => ["onboarding", "review", employeeId] as const,
  links: ["onboarding", "links"] as const,
  publicLink: (token: string) => ["onboarding", "public-link", token] as const,
};

export function useOnboardingLinks() {
  return useQuery({
    queryKey: onboardingKeys.links,
    queryFn: ({ signal }) =>
      api("/onboarding-links", { schema: one(z.array(onboardingLinkSchema)), signal }).then(
        (r) => r.data,
      ),
  });
}

export function useCreateOnboardingLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: OnboardingLinkCreateInput) =>
      api("/onboarding-links", {
        method: "POST",
        body,
        schema: one(onboardingLinkCreateResultSchema),
      }).then((r) => r.data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: onboardingKeys.links }),
  });
}

export function useCloseOnboardingLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api(`/onboarding-links/${id}/close`, {
        method: "POST",
        schema: one(onboardingLinkSchema),
      }).then((r) => r.data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: onboardingKeys.links }),
  });
}

export function usePublicOnboardingLink(token: string) {
  return useQuery({
    queryKey: onboardingKeys.publicLink(token),
    queryFn: ({ signal }) =>
      api(`/public/onboarding-links/${encodeURIComponent(token)}`, {
        schema: one(publicOnboardingLinkSchema),
        signal,
      }).then((r) => r.data),
    retry: false,
  });
}

export function useRegisterViaLink(token: string) {
  return useMutation({
    mutationFn: (body: OnboardingLinkRegisterInput) =>
      api(`/public/onboarding-links/${encodeURIComponent(token)}/register`, {
        method: "POST",
        body,
        schema: one(z.object({ accepted: z.literal(true) })),
      }).then((r) => r.data),
  });
}

export const CANDIDATE_SORTS = [
  "joinDate:asc",
  "joinDate:desc",
  "invitation:asc",
  "invitation:desc",
] as const;
export type CandidateSort = (typeof CANDIDATE_SORTS)[number];

export interface CandidateListParams {
  sort?: CandidateSort | undefined;
  /** Hanya yang bisa dikirimi ulang undangan (mode pilih). */
  resendable?: boolean | undefined;
  status?: OnboardingStatus | undefined;
  batchId?: string | undefined;
  q?: string | undefined;
  page: number;
  pageSize: number;
}

export function useOnboardingCandidates(params: CandidateListParams) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
  });
  if (params.status) search.set("status", params.status);
  if (params.sort) search.set("sort", params.sort);
  if (params.resendable) search.set("resendable", "true");
  if (params.batchId) search.set("batchId", params.batchId);
  if (params.q?.trim()) search.set("q", params.q.trim());
  return useQuery({
    queryKey: onboardingKeys.list({ ...params }),
    queryFn: ({ signal }) => api(`/onboarding?${search}`, { schema: candidatePageSchema, signal }),
    // Masuk/keluar mode pilih: jangan menahan baris mode sebelumnya (bisa memuat yang tidak layak).
    placeholderData: (previous, query) =>
      Boolean((query?.queryKey[2] as CandidateListParams | undefined)?.resendable) ===
      Boolean(params.resendable)
        ? previous
        : undefined,
  });
}

export function useOnboardingBatch(id: string | null) {
  return useQuery({
    queryKey: onboardingKeys.batch(id ?? "-"),
    queryFn: ({ signal }) =>
      api(`/onboarding-batches/${id}`, { schema: one(batchSchema), signal }).then((r) => r.data),
    enabled: Boolean(id),
  });
}

export function usePreviewOnboarding() {
  return useMutation({
    mutationFn: (candidates: OnboardingCandidateInput[]) =>
      api("/onboarding-batches/preview", {
        method: "POST",
        body: { candidates },
        schema: one(previewSchema),
      }).then((r) => r.data),
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: onboardingKeys.all });
    void queryClient.invalidateQueries({ queryKey: ["employees"] });
  };
}

export function useCreateOnboardingBatch() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: OnboardingBatchInput) =>
      api("/onboarding-batches", { method: "POST", body, schema: one(batchSchema) }).then(
        (r) => r.data,
      ),
    onSuccess: invalidate,
  });
}

export function useProcessInvitations() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () =>
      api("/onboarding-invitations/process", {
        method: "POST",
        schema: one(processResultSchema),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

export function useResendInvitation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employeeId: string) =>
      api(`/onboarding/${employeeId}/resend-invitation`, {
        method: "POST",
        schema: one(z.object({ employeeId: z.string(), queued: z.boolean() })),
      }),
    onSuccess: invalidate,
  });
}

export function useResendInvitations() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employeeIds: string[]) =>
      api("/onboarding/resend-invitations", {
        method: "POST",
        body: { employeeIds },
        schema: one(bulkResendResultSchema),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

// ONB-D1: ubah email / batalkan undangan akun yang belum pernah login.
export function useChangeInvitationEmail() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ employeeId, email }: { employeeId: string; email: string }) =>
      api(`/onboarding/${employeeId}/invitation-email`, {
        method: "PUT",
        body: { email },
        schema: one(
          z.object({
            employeeId: z.string(),
            email: z.string(),
            queued: z.boolean(),
            authUserRetired: z.boolean(),
          }),
        ),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

export function useCancelInvitation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employeeId: string) =>
      api(`/onboarding/${employeeId}/invitation`, {
        method: "DELETE",
        schema: one(
          z.object({
            employeeId: z.string(),
            cancelled: z.boolean(),
            authUserRetired: z.boolean(),
          }),
        ),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

// EMP-D11: HR membuka kunci verifikasi identitas (penghitung gagal kembali 0).
export function useResetIdentityCheck() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employeeId: string) =>
      api(`/onboarding/${employeeId}/identity-reset`, {
        method: "POST",
        schema: one(z.object({ employeeId: z.string(), reset: z.boolean() })),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

/** ONB W3: undang satu calon lewat email (data kerja dari HR), email langsung dicoba kirim. */
export function useInviteByEmail() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: OnboardingEmailInviteInput) =>
      api("/onboarding/invite-email", {
        method: "POST",
        body,
        schema: one(emailInviteResultSchema),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

export function useInviteExisting() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employees: { employeeId: string; email: string }[]) =>
      api("/onboarding/invite-existing", {
        method: "POST",
        body: { employees },
        schema: one(inviteExistingResultSchema),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

// ── D-045 d: pulihkan calon batal ─────────────────────────────────────────────────────────────

export function useRestoreOnboarding() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (employeeId: string) =>
      api(`/onboarding/${employeeId}/restore`, {
        method: "POST",
        schema: one(z.object({ employeeId: z.string(), status: z.string() })),
      }).then((r) => r.data),
    onSuccess: invalidate,
  });
}

// ── D-045 c: review ─────────────────────────────────────────────────────────────────────────────

export function useOnboardingReview(employeeId: string) {
  return useQuery({
    queryKey: onboardingKeys.review(employeeId),
    queryFn: ({ signal }) =>
      api(`/onboarding/${employeeId}`, { schema: one(onboardingReviewSchema), signal }).then(
        (r) => r.data,
      ),
    // Data sensitif: jangan disimpan lama di cache.
    gcTime: 0,
  });
}

export function useDecideOnboarding(employeeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: OnboardingDecisionInput) =>
      api(`/onboarding/${employeeId}/decision`, {
        method: "POST",
        body,
        schema: one(z.object({ employeeId: z.string(), decision: z.string() })),
      }).then((r) => r.data),
    onSuccess: () => {
      // Data review tidak dimuat ulang: setelah disetujui calon bukan lagi objek onboarding (404).
      queryClient.removeQueries({ queryKey: onboardingKeys.review(employeeId) });
      void queryClient.invalidateQueries({
        queryKey: onboardingKeys.all,
        predicate: (query) => query.queryKey[1] !== "review",
      });
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
  });
}

// ── D-045 b: wizard milik sendiri ───────────────────────────────────────────────────────────────
// Kunci di bawah "employees" supaya unggah/hapus foto profil (useUploadPhoto) ikut menyegarkannya.
export const myOnboardingKey = ["employees", "onboarding-me"] as const;

export function useMyOnboarding() {
  return useQuery({
    queryKey: myOnboardingKey,
    queryFn: ({ signal }) =>
      api("/onboarding/me", { schema: one(myOnboardingSchema), signal }).then((r) => r.data),
  });
}

function useRefreshMine() {
  const queryClient = useQueryClient();
  return (data?: MyOnboarding) => {
    if (data) queryClient.setQueryData(myOnboardingKey, data);
    else void queryClient.invalidateQueries({ queryKey: myOnboardingKey });
    void queryClient.invalidateQueries({ queryKey: authKeys.me });
    void queryClient.invalidateQueries({ queryKey: ["employees"] });
  };
}

/** EMP-D11: verifikasi identitas (NIP atau tanggal lahir) sebelum data pribadi tampil. */
export function useVerifyIdentity() {
  const refresh = useRefreshMine();
  return useMutation({
    mutationFn: (body: IdentityCheckInput) =>
      api("/onboarding/me/verify-identity", {
        method: "POST",
        body,
        schema: one(myOnboardingSchema),
      }).then((r) => r.data),
    onSuccess: (data) => refresh(data),
    // Gagal tetap menyegarkan status (sisa percobaan / terkunci).
    onError: () => refresh(),
  });
}

export function useSaveOnboardingSection() {
  const refresh = useRefreshMine();
  return useMutation({
    mutationFn: ({ section, body }: { section: WizardSaveSection; body: unknown }) =>
      api(`/onboarding/me/${section}`, {
        method: "PUT",
        body,
        schema: one(myOnboardingSchema),
      }).then((r) => r.data),
    onSuccess: (data) => refresh(data),
  });
}

export class DocumentUploadError extends Error {}

export function useUploadDocument() {
  const refresh = useRefreshMine();
  return useMutation({
    mutationFn: async ({
      type,
      file: picked,
      licenseType,
      trainingId,
    }: {
      type: DocumentType;
      file: File;
      /** ONB-D7 W2b: berkas SIM jenis ini / sertifikat baris sertifikasi ini. */
      licenseType?: string;
      trainingId?: string;
    }) => {
      if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(picked.type)) {
        throw new DocumentUploadError("Format harus PDF, JPG, atau PNG.");
      }
      // ONB-D7: gambar dikompres & dibersihkan dari EXIF/GPS dulu (server tetap memeriksa ulang).
      const file = await prepareDocumentFile(picked).catch((error: unknown) => {
        throw new DocumentUploadError(
          error instanceof Error ? error.message : "Gambar tidak dapat dibaca.",
        );
      });
      const maxSizeMb = documentMaxSizeMb(licenseType || trainingId ? "OTHER" : type);
      if (file.size > maxSizeMb * 1024 * 1024) {
        throw new DocumentUploadError(`Ukuran maksimal ${maxSizeMb} MB.`);
      }
      const { data: upload } = await api("/onboarding/me/documents/upload-url", {
        method: "POST",
        body: { type, contentType: file.type },
        schema: one(documentUploadUrlSchema),
      });
      const { error } = await supabase.storage
        .from(upload.bucket)
        .uploadToSignedUrl(upload.path, upload.token, file, { contentType: file.type });
      if (error)
        throw new DocumentUploadError("Dokumen gagal diunggah. Periksa koneksi lalu coba lagi.");
      return api("/onboarding/me/documents", {
        method: "POST",
        body: {
          type,
          path: upload.path,
          ...(licenseType ? { licenseType } : {}),
          ...(trainingId ? { trainingId } : {}),
        },
        schema: one(z.object({ id: z.string() })),
      });
    },
    onSuccess: () => refresh(),
  });
}

export function useDeleteDocument() {
  const refresh = useRefreshMine();
  return useMutation({
    mutationFn: (id: string) =>
      api(`/onboarding/me/documents/${id}`, {
        method: "DELETE",
        schema: one(z.object({ id: z.string() })),
      }),
    onSuccess: () => refresh(),
  });
}

/** ONB W3: jawab kartu "Data kerja" (sudah benar / perlu dikoreksi). */
export function useSaveWorkCheck() {
  const refresh = useRefreshMine();
  return useMutation({
    mutationFn: (body: OnboardingWorkCheckInput) =>
      api("/onboarding/me/work-check", {
        method: "PUT",
        body,
        schema: one(myOnboardingSchema),
      }).then((r) => r.data),
    onSuccess: (data) => refresh(data),
  });
}

export function useSubmitOnboarding() {
  const refresh = useRefreshMine();
  return useMutation({
    mutationFn: () =>
      api("/onboarding/me/submit", { method: "POST", schema: one(myOnboardingSchema) }).then(
        (r) => r.data,
      ),
    onSuccess: (data) => refresh(data),
  });
}
