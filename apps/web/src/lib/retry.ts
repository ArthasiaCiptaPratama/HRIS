import { ApiError } from "./api-client";

/**
 * Coba ulang otomatis untuk gangguan sementara (koneksi putus, server restart, gateway sibuk): jeda
 * eksponensial + jitter. Aman karena pemrosesan idempoten — berkas diklaim per baris & klaim yang
 * terputus kedaluwarsa sendiri di server. Error lain (403/404/422…) langsung ditampilkan.
 */
export const RETRY = { attempts: 4, baseMs: 2000, jitterMs: 500 };
const TRANSIENT_STATUS = new Set([0, 408, 429, 502, 503, 504]);
export const isTransient = (e: unknown) => e instanceof ApiError && TRANSIENT_STATUS.has(e.status);
export const retryDelay = (attempt: number) =>
  RETRY.baseMs * 2 ** attempt + Math.round(Math.random() * RETRY.jitterMs);
