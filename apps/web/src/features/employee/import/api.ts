import {
  type EmployeePopulation,
  IMPORT_FIELD_KEYS,
  type ImportFieldKey,
  ORG_UNIT_TYPES,
} from "@hris/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/api-client";
import { employeeKeys } from "../api";

// D-042: klien API import karyawan (subset respons; sumber kebenaran apps/api …/employee-import.schema.ts).

const fieldKey = z.enum(IMPORT_FIELD_KEYS as [ImportFieldKey, ...ImportFieldKey[]]);
const issueSchema = z.object({
  field: fieldKey.nullable(),
  code: z.string(),
  severity: z.enum(["ERROR", "WARNING"]),
});

const unitTypeSchema = z.enum(ORG_UNIT_TYPES);

/** D-064: pilihan HR untuk satu nilai Departemen/Divisi (kunci `unitKey`). */
export const unitChoiceSchema = z.union([
  z.object({ unitId: z.string() }),
  z.object({ sameAs: z.string() }),
  z.object({
    create: z.object({
      unitType: unitTypeSchema,
      parentUnitId: z.string().nullable().optional(),
      parentKey: z.string().nullable().optional(),
    }),
  }),
]);
export type UnitChoice = z.infer<typeof unitChoiceSchema>;

const unitPreviewSchema = z.object({
  key: z.string(),
  name: z.string(),
  companyId: z.string().nullable().default(null),
  companyCode: z.string().nullable().default(null),
  newName: z.string().nullable().default(null),
  columns: z.array(z.enum(["departmentName", "divisionName"])),
  rows: z.number(),
  status: z.enum(["MATCHED", "CHOSEN", "NEW", "NEEDS_REVIEW", "INVALID"]),
  unitId: z.string().nullable(),
  sameAs: z.string().nullable(),
  create: z
    .object({
      unitType: unitTypeSchema,
      parentUnitId: z.string().nullable(),
      parentKey: z.string().nullable(),
    })
    .nullable(),
  suggestions: z.array(
    z.object({
      unitId: z.string().nullable(),
      key: z.string().nullable(),
      name: z.string(),
      reason: z.enum(["SAME_NAME", "SPELLING", "ABBREVIATION", "CONTAINS"]),
    }),
  ),
});
export type UnitPreview = z.infer<typeof unitPreviewSchema>;

export const previewSchema = z.object({
  counts: z.object({
    total: z.number(),
    create: z.number(),
    update: z.number(),
    skip: z.number(),
    error: z.number(),
    blank: z.number(),
    attachments: z.number(),
  }),
  rows: z.array(
    z.object({
      sourceRow: z.number(),
      action: z.enum(["CREATE", "UPDATE", "SKIP", "ERROR"]),
      employeeNumber: z.string().nullable(),
      fullName: z.string().nullable(),
      companyCode: z.string().nullable(),
      companySource: z.enum(["FILE", "ROW", "DEFAULT", "EXISTING"]).nullable().default(null),
      newEmployee: z.boolean(),
      personalEmailFromForm: z.boolean().default(false),
      employmentStatusId: z.string().nullable(),
      changes: z.array(z.string()),
      /** IMP-D2 (mode FILL_EMPTY): field yang sudah berisi & berbeda dengan file → dibiarkan. */
      kept: z.array(z.string()).default([]),
      issues: z.array(issueSchema),
      attachments: z.number(),
      /** IMP-D1: null = cocok lewat NIP/NIK; selain itu saran & pilihan pemegang bagan. */
      chartHolder: z
        .object({
          candidates: z.array(z.object({ id: z.string(), match: z.enum(["NAME", "INITIALS"]) })),
          choice: z.string().nullable(),
        })
        .nullable()
        .default(null),
      /** IMP-D3: karyawan yang cocok & masih aktif akan dinonaktifkan (alasan + tanggal dari file). */
      deactivate: z
        .object({ reason: z.enum(["RESIGNATION", "TERMINATION", "OTHER"]), date: z.string() })
        .nullable()
        .default(null),
      dailyWage: z
        .object({ action: z.enum(["SET", "KEEP"]), amount: z.number(), effectiveFrom: z.string() })
        .nullable()
        .optional(),
      /** KTR-D12: kontrak dari kolom kontrak (baru / koreksi / dibiarkan); server lama → null. */
      contract: z
        .object({
          action: z.enum(["CREATE", "CORRECT", "KEEP"]),
          kind: z.enum(["PKWT", "PROBATION"]),
          sequence: z.number().nullable(),
          startDate: z.string(),
          endDate: z.string(),
          firstPkwtStartDate: z.string().nullable(),
          previous: z.object({ startDate: z.string(), endDate: z.string() }).nullable(),
        })
        .nullable()
        .default(null),
    }),
  ),
  units: z.array(unitPreviewSchema).default([]),
  /** IMP-D1: pemegang bagan yang masih ber-NIP sementara (ASLI-) di cakupan akun. */
  chartHolders: z
    .array(
      z.object({
        id: z.string(),
        fullName: z.string(),
        employeeNumber: z.string(),
        companyId: z.string(),
        postLabel: z.string().nullable(),
      }),
    )
    .default([]),
  masterData: z.object({
    departments: z.array(z.string()),
    positions: z.array(z.object({ department: z.string(), name: z.string() })),
    grades: z.array(z.string()),
    workLocations: z.array(z.string()),
    // EMP-D6: homebase baru (server lama tanpa field ini → kosong).
    homebases: z.array(z.string()).default([]),
  }),
  skippedFields: z.array(fieldKey),
  previewHash: z.string(),
});
export type ImportPreview = z.infer<typeof previewSchema>;

const mappingSchema = z.object({
  signature: z.string(),
  mapping: z.record(z.string(), fieldKey.nullable()),
  unitChoices: z.record(z.string(), unitChoiceSchema).default({}),
  updatedAt: z.string(),
});

export type ImportCell = string | number | boolean | null;

/** D-042 + IMP-D2: mode import (FILL_EMPTY = karyawan yang cocok hanya diisi field yang masih kosong). */
export type ImportMode = "CREATE_ONLY" | "UPSERT" | "FILL_EMPTY";

export interface ImportRequest {
  fileName: string;
  fileSha256: string;
  mode: ImportMode;
  /** EMP-D13: INTERNSHIP = Import Data Magang (status dipaksa Magang); bawaan EMPLOYEE. */
  population?: EmployeePopulation | undefined;
  companyId?: string | undefined;
  /** D-062: status bawaan & status per baris (nomor baris → id) untuk baris yang belum ada di sistem. */
  defaultEmploymentStatusId?: string | undefined;
  employmentStatusOverrides?: Record<string, string> | undefined;
  /** D-064: PT per baris (nomor baris → id PT) & pilihan unit organisasi. */
  companyOverrides?: Record<string, string> | undefined;
  unitMapping?: Record<string, UnitChoice> | undefined;
  /** IMP-D1: nomor baris → id pemegang bagan yang dilengkapi, atau "NEW". */
  chartHolderChoices?: Record<string, string> | undefined;
  rows: { sourceRow: number; raw: Partial<Record<ImportFieldKey, ImportCell>> }[];
  masterDataMapping?: {
    departments?: Record<string, string>;
    positions?: Record<string, string>;
    grades?: Record<string, string>;
    workLocations?: Record<string, string>;
    homebases?: Record<string, string>;
  };
}

const one = <T extends z.ZodType>(item: T) => z.object({ data: item });

export function usePreviewImport() {
  return useMutation({
    mutationFn: (body: ImportRequest) =>
      api("/employee-imports/preview", {
        method: "POST",
        body,
        schema: one(previewSchema),
      }).then((r) => r.data),
  });
}

export function useCommitImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      body: ImportRequest & {
        previewHash: string;
        /** IMP-D6: sel yang diubah di Pratinjau (tanpa nilai) — untuk audit. */
        editedCells?: { sourceRow: number; field: ImportFieldKey }[];
      },
    ) =>
      api("/employee-imports", {
        method: "POST",
        body,
        schema: one(z.object({ jobId: z.string(), counts: previewSchema.shape.counts })),
      }).then((r) => r.data),
    // Daftar, ringkasan (badge), struktur & master data (bisa ada jabatan/departemen baru) disegarkan.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: employeeKeys.all });
      void queryClient.invalidateQueries({ queryKey: employeeKeys.masterData });
    },
  });
}

/** Profil pemetaan tersimpan untuk susunan header; null bila belum ada. */
export async function fetchSavedMapping(signature: string) {
  try {
    const res = await api(`/employee-imports/mappings/${signature}`, {
      schema: one(mappingSchema),
    });
    return { mapping: res.data.mapping, unitChoices: res.data.unitChoices };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function saveMapping(
  signature: string,
  mapping: Record<string, ImportFieldKey | null>,
  unitChoices?: Record<string, UnitChoice>,
) {
  return api(`/employee-imports/mappings/${signature}`, {
    method: "PUT",
    body: { mapping, ...(unitChoices ? { unitChoices } : {}) },
    schema: one(mappingSchema),
  });
}

// ── D-060: lampiran Google Drive ─────────────────────────────────────────────

export const attachmentsSchema = z.object({
  jobId: z.string(),
  driveConfigured: z.boolean(),
  counts: z.object({
    total: z.number(),
    pending: z.number(),
    done: z.number(),
    skipped: z.number(),
    failed: z.number(),
  }),
  items: z.array(
    z.object({
      id: z.string(),
      sourceRow: z.number(),
      employeeNumber: z.string().nullable(),
      fullName: z.string(),
      field: z.string(),
      target: z.string(),
      fileCount: z.number(),
      status: z.enum(["PENDING", "PROCESSING", "DONE", "SKIPPED", "FAILED"]),
      reason: z.string().nullable(),
    }),
  ),
});
export type ImportAttachments = z.infer<typeof attachmentsSchema>;

const openJobsSchema = z.array(
  z.object({
    jobId: z.string(),
    fileName: z.string(),
    createdAt: z.string(),
    pending: z.number(),
    failed: z.number(),
  }),
);

export const importKeys = {
  attachments: (jobId: string) => ["employee-imports", jobId, "attachments"] as const,
  openAttachments: ["employee-imports", "attachments-open"] as const,
};

export function useImportAttachments(jobId: string) {
  return useQuery({
    queryKey: importKeys.attachments(jobId),
    queryFn: ({ signal }) =>
      api(`/employee-imports/${jobId}/attachments`, {
        schema: one(attachmentsSchema),
        signal,
      }).then((r) => r.data),
  });
}

export function useOpenAttachmentJobs() {
  return useQuery({
    queryKey: importKeys.openAttachments,
    queryFn: ({ signal }) =>
      api("/employee-imports/attachments/open", { schema: one(openJobsSchema), signal }).then(
        (r) => r.data,
      ),
  });
}

/**
 * BUG-003: batas waktu satu panggilan proses/ulangi. `fetch` peramban tidak punya batas waktu — koneksi
 * yang menggantung (Wi-Fi putus di tengah request) membuat panel menunggu selamanya. Server bekerja ±8 dtk
 * per panggilan (+ satu lampiran yang sedang diproses), jadi 60 dtk = jelas macet → dianggap gangguan
 * sementara (ApiError status 0) dan dicoba ulang oleh panel. Objek supaya test bisa memperpendek.
 */
export const PROCESS_TIMEOUT = { ms: 60_000 };

/** Proses / ulangi lampiran: hasil langsung menggantikan cache status lampiran import itu. */
export function useAttachmentActions(jobId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (data: ImportAttachments) => {
    queryClient.setQueryData(importKeys.attachments(jobId), data);
    void queryClient.invalidateQueries({ queryKey: importKeys.openAttachments });
  };
  const post = (action: "process" | "retry") =>
    api(`/employee-imports/${jobId}/attachments/${action}`, {
      method: "POST",
      schema: one(attachmentsSchema),
      // TimeoutError (bukan AbortError) → api-client melaporkannya sebagai gagal terhubung (status 0).
      signal: AbortSignal.timeout(PROCESS_TIMEOUT.ms),
    }).then((r) => r.data);
  return {
    process: useMutation({ mutationFn: () => post("process"), onSuccess }),
    retry: useMutation({ mutationFn: () => post("retry"), onSuccess }),
  };
}
