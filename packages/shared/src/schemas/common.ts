import { z } from "zod";

// PROMPT §5: kode error API. Dipakai api (envelope) dan web (penanganan error).
export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "BUSINESS_RULE_VIOLATION",
  // MOB-D7: app mobile lebih lama dari versi minimum (426) → app menampilkan layar perbarui.
  "APP_UPDATE_REQUIRED",
  // 503: database aktif belum memuat migrasi yang dibutuhkan fitur (tabel/kolom belum ada).
  "SCHEMA_OUTDATED",
  // ONB-D7: terlalu sering dalam satu jam (429), dihitung per akun dari audit log.
  "RATE_LIMITED",
  // ONB-D11: link pendaftaran ditutup, kedaluwarsa, atau penuh (410).
  "GONE",
  "INTERNAL_ERROR",
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorBodySchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    details: z.array(z.unknown()).optional(),
    requestId: z.string(),
  }),
});
export type ErrorBody = z.infer<typeof errorBodySchema>;

export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 100;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const paginationMetaSchema = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type PaginationMeta = z.infer<typeof paginationMetaSchema>;
