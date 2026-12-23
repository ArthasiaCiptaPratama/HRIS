import { describe, expect, test } from "bun:test";
import { BusinessRuleError, ConflictError } from "../../../core/errors.ts";
import {
  finalCheckError,
  type InviteIssue,
  saveWithFreshNumber,
} from "../onboarding-invite-retry.ts";

// ONB W3: tabrakan NIP usulan antar-HR diuji tanpa timing — stub percobaan yang bentrok lebih dulu.

const numberTaken: InviteIssue = {
  field: "employeeNumber",
  code: "NUMBER_TAKEN",
  message: "NIP sudah dipakai.",
};
const emailTaken: InviteIssue = {
  field: "personalEmail",
  code: "EMAIL_TAKEN",
  message: "Email sudah dipakai karyawan atau akun lain.",
};
const outOfScope: InviteIssue = {
  field: "workLocationId",
  code: "LOCATION_OUT_OF_SCOPE",
  message: "Lokasi kerja di luar cakupan.",
};

/** Percobaan yang melempar `errors` berurutan, lalu berhasil dengan NIP ke-n. */
function stubAttempt(errors: Error[]) {
  let calls = 0;
  const attempt = async () => {
    const error = errors[calls];
    calls++;
    if (error) throw error;
    return { employeeNumber: `25.11.ACP.00${calls}` };
  };
  return { attempt, calls: () => calls };
}

describe("finalCheckError", () => {
  test("NIP usulan yang hanya NUMBER_TAKEN → ConflictError (boleh diulang)", () => {
    expect(finalCheckError([numberTaken], true)).toBeInstanceOf(ConflictError);
  });

  test("NIP isian manual yang NUMBER_TAKEN → 422 per field", () => {
    const error = finalCheckError([numberTaken], false);
    expect(error).toBeInstanceOf(BusinessRuleError);
    expect((error as BusinessRuleError).details).toEqual([
      { path: "employeeNumber", code: "NUMBER_TAKEN", message: "NIP sudah dipakai." },
    ]);
  });

  test.each([
    ["email terpakai", [emailTaken]],
    ["di luar cakupan", [outOfScope]],
    ["NIP + email terpakai", [numberTaken, emailTaken]],
  ])("masalah lain pada NIP usulan (%s) → tetap 422", (_label, issues) => {
    expect(finalCheckError(issues, true)).toBeInstanceOf(BusinessRuleError);
  });
});

describe("saveWithFreshNumber", () => {
  test("NIP otomatis: 409 saat simpan → satu percobaan lagi lalu berhasil", async () => {
    const stub = stubAttempt([new ConflictError()]);
    expect(await saveWithFreshNumber(true, stub.attempt)).toEqual({
      employeeNumber: "25.11.ACP.002",
    });
    expect(stub.calls()).toBe(2);
  });

  test("NIP otomatis: NUMBER_TAKEN saat cek ulang → satu percobaan lagi lalu berhasil", async () => {
    const stub = stubAttempt([finalCheckError([numberTaken], true)]);
    expect(await saveWithFreshNumber(true, stub.attempt)).toEqual({
      employeeNumber: "25.11.ACP.002",
    });
    expect(stub.calls()).toBe(2);
  });

  test("NIP otomatis bentrok dua kali → 409 dengan ajakan menekan Undang lagi", async () => {
    const stub = stubAttempt([new ConflictError(), finalCheckError([numberTaken], true)]);
    const error = await saveWithFreshNumber(true, stub.attempt).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toContain("Tekan Undang sekali lagi");
    expect(stub.calls()).toBe(2);
  });

  test("pesan bentrok menyebut tombol yang ditekan (Setujui)", async () => {
    const stub = stubAttempt([new ConflictError(), new ConflictError()]);
    const error = await saveWithFreshNumber(true, stub.attempt, "Setujui").catch((e: unknown) => e);
    expect((error as Error).message).toContain("Tekan Setujui sekali lagi");
  });

  test("NIP manual: 409 tidak diulang", async () => {
    const stub = stubAttempt([new ConflictError()]);
    const error = await saveWithFreshNumber(false, stub.attempt).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toContain("Periksa lalu tekan Undang lagi");
    expect(stub.calls()).toBe(1);
  });

  test("NIP manual: NUMBER_TAKEN tetap 422, tidak diulang", async () => {
    const stub = stubAttempt([finalCheckError([numberTaken], false)]);
    const error = await saveWithFreshNumber(false, stub.attempt).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BusinessRuleError);
    expect(stub.calls()).toBe(1);
  });

  test("422 lain (email terpakai) pada NIP otomatis tidak ditelan", async () => {
    const stub = stubAttempt([finalCheckError([emailTaken], true)]);
    const error = await saveWithFreshNumber(true, stub.attempt).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BusinessRuleError);
    expect(stub.calls()).toBe(1);
  });
});
