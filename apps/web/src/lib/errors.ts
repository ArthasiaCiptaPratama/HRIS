import { ApiError } from "./api-client";

// PROMPT §7: 403 ditampilkan dengan pesan jelas; pesan API sudah berbahasa Indonesia.
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.status === 403 && !error.message
      ? "Anda tidak memiliki akses untuk tindakan ini."
      : error.message;
  }
  return "Terjadi kesalahan. Coba lagi.";
}

/** `details[].path` galat 400/422 → pesan per field (hanya kunci yang dikenal form). */
export function fieldErrors<K extends string>(
  error: unknown,
  keys: readonly K[],
): Partial<Record<K, string>> {
  if (!(error instanceof ApiError) || ![400, 422].includes(error.status)) return {};
  const found: Partial<Record<K, string>> = {};
  for (const detail of error.details ?? []) {
    if (!detail || typeof detail !== "object" || !("path" in detail) || !("message" in detail))
      continue;
    const path = String(detail.path) as K;
    if (keys.includes(path)) found[path] = String(detail.message);
  }
  return found;
}
