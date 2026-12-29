import type { ErrorCode } from "@hris/shared";
import type { ContentfulStatusCode } from "hono/utils/http-status";

// PROMPT §4: logika bisnis melempar turunan AppError, bukan Error mentah.
// `message` tampil ke pengguna (bahasa Indonesia) dan TIDAK boleh berisi data sensitif.
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: ErrorCode;
  readonly details: unknown[] | undefined;

  constructor(status: ContentfulStatusCode, code: ErrorCode, message: string, details?: unknown[]) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(details?: unknown[], message = "Data yang dikirim tidak valid.") {
    super(400, "VALIDATION_ERROR", message, details);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = "Sesi tidak valid atau sudah berakhir. Silakan masuk kembali.") {
    super(401, "UNAUTHENTICATED", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Anda tidak memiliki akses untuk tindakan ini.") {
    super(403, "FORBIDDEN", message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Data tidak ditemukan.") {
    super(404, "NOT_FOUND", message);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Data bentrok dengan data yang sudah ada.", details?: unknown[]) {
    super(409, "CONFLICT", message, details);
  }
}

export class BusinessRuleError extends AppError {
  constructor(message: string, details?: unknown[]) {
    super(422, "BUSINESS_RULE_VIOLATION", message, details);
  }
}

/** ONB-D7: batas frekuensi per akun terlampaui. `details[0].retryAfterSeconds` untuk klien. */
export class RateLimitedError extends AppError {
  constructor(retryAfterSeconds: number) {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    super(429, "RATE_LIMITED", `Terlalu sering, coba lagi dalam ${minutes} menit.`, [
      { retryAfterSeconds },
    ]);
  }
}

/** ONB-D11: sumber pernah ada tetapi tidak berlaku lagi (link pendaftaran ditutup/kedaluwarsa/penuh). */
export class GoneError extends AppError {
  constructor(message: string) {
    super(410, "GONE", message);
  }
}

export class AppUpdateRequiredError extends AppError {
  constructor(details: { minVersion: string; downloadUrl: string | null }) {
    super(
      426,
      "APP_UPDATE_REQUIRED",
      "Versi aplikasi sudah tidak didukung. Perbarui aplikasi untuk melanjutkan.",
      [details],
    );
  }
}

export const INTERNAL_ERROR_MESSAGE = "Terjadi kesalahan pada server. Silakan coba lagi.";
