import { BusinessRuleError, ConflictError } from "../../core/errors.ts";

// ONB W3 "Undang lewat email": NIP usulan otomatis bisa direbut HR lain di antara usulan, cek ulang, dan
// simpan. Tabrakan itu (409 saat simpan, atau NUMBER_TAKEN saat cek ulang) memicu satu percobaan lagi
// dengan usulan baru. NIP isian manual dan masalah lain (email terpakai, cakupan PT, ...) tidak diulang.

export interface InviteIssue {
  field: string | null;
  code: string;
  message: string;
}

/**
 * Error untuk masalah pada cek ulang NIP final. NIP hasil usulan yang hanya bermasalah `NUMBER_TAKEN`
 * berarti baru saja dipakai data lain → `ConflictError` (boleh dicoba ulang); selain itu 422 per field.
 */
export function finalCheckError(issues: InviteIssue[], suggested: boolean): Error {
  const onlyNumberTaken =
    issues.length > 0 &&
    issues.every((i) => i.code === "NUMBER_TAKEN" && i.field === "employeeNumber");
  if (suggested && onlyNumberTaken)
    return new ConflictError("NIP usulan baru saja dipakai data lain.");
  return new BusinessRuleError(
    "Data undangan belum valid.",
    issues.map((i) => ({ path: i.field ?? "", code: i.code, message: i.message })),
  );
}

/**
 * Jalankan `attempt` (usulkan NIP → cek ulang → simpan). NIP otomatis: `ConflictError` pertama diulang
 * sekali; tabrakan kedua atau NIP manual → 409 dengan pesan yang bisa ditindaklanjuti HR.
 */
export async function saveWithFreshNumber<T>(
  autoNumber: boolean,
  attempt: () => Promise<T>,
  button = "Undang",
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      if (autoNumber && i === 0) continue;
      throw new ConflictError(
        autoNumber
          ? `NIP usulan atau email baru saja dipakai data lain. Tekan ${button} sekali lagi.`
          : `NIP atau email baru saja dipakai data lain. Periksa lalu tekan ${button} lagi.`,
      );
    }
  }
}
