import { describe, expect, it } from "bun:test";
import {
  accountLengthMessage,
  accountLengthWarning,
  IMPORT_ISSUE_MESSAGES,
  normalizeImportRow,
  payslipAccountLengthWarning,
  resolveBank,
} from "../src/index.ts";

describe("aturan panjang rekening", () => {
  it.each([
    ["BRI", "BRI"],
    ["BRImo", "BRI"],
    ["Bank BRI", "BRI"],
    ["Bank Rakyat Indonesia", "BRI"],
    ["Bank Rakyak Indonesia", "BRI"],
    ["Livin", "Mandiri"],
    ["Bank Central Asia", "BCA"],
    ["Bank Negara Indonesia", "BNI"],
  ] as const)("resolveBank(%s)", (name, code) => expect(resolveBank(name)?.code).toBe(code));

  it.each(["BRI Syariah", "BNI Syariah", "Mandiri Syariah", "BSI", "SeaBank", "Jago", "Sahwal"])(
    "%s tidak dipetakan",
    (name) => expect(resolveBank(name)).toBeNull(),
  );

  it("menghasilkan peringatan hanya untuk panjang berbeda yang dikenal", () => {
    expect(accountLengthWarning("BRI", "123456789012345")).toBeNull();
    expect(accountLengthWarning("BRI", "12345678901234")).toEqual({
      bank: "BRI",
      expected: [15],
      actual: 14,
    });
    expect(accountLengthWarning("BRI", "1234567890123456")).toMatchObject({ actual: 16 });
    expect(accountLengthWarning("SeaBank", "12345678901234")).toBeNull();
    expect(accountLengthWarning("BRI", "")).toBeNull();
    expect(accountLengthMessage({ bank: "BRI", expected: [15], actual: 14 })).toContain("14 angka");
  });

  it("peringatan pratinjau slip hanya bila rekening sistem dikenal dan tak ada warning rekening lain", () => {
    expect(payslipAccountLengthWarning("BRI", "12345678901234", false)).toEqual({
      code: "ACCOUNT_LENGTH",
      message:
        "No. rekening BRI biasanya 15 angka; tertulis 14 angka. Periksa lagi (angka 0 di depan mungkin hilang). Perbaiki di profil karyawan.",
    });
    expect(payslipAccountLengthWarning("BRI", "12345678901234", true)).toBeNull();
    expect(payslipAccountLengthWarning("SeaBank", "12345678901234", false)).toBeNull();
  });
});

describe("peringatan nomor identitas saat import", () => {
  it("menyimpan hasil parse dan memberi peringatan sesuai tipe sel", () => {
    const { row, issues } = normalizeImportRow({
      employeeNumber: "CONTOH-001",
      ktpNumber: 1234567890123456,
      kkNumber: 1234567890123456,
      npwpNumber: 123456789012345,
      bpjsEmploymentNumber: 123456789012,
      bpjsHealthNumber: 123456789012,
      bankName: "BRI",
      bankAccountNumber: 12345678901234,
    });
    expect(row.personal.ktpNumber).toBeDefined();
    expect(row.personal.kkNumber).toBeDefined();
    expect(row.personal.npwpNumber).toBeDefined();
    expect(row.personal.bpjsEmploymentNumber).toBeDefined();
    expect(row.personal.bpjsHealthNumber).toBeDefined();
    expect(row.bank.accountNumber).toBeDefined();
    expect(issues.filter((issue) => issue.code === "READ_AS_NUMBER_16")).toHaveLength(3);
    expect(issues.filter((issue) => issue.code === "READ_AS_NUMBER")).toHaveLength(3);
    expect(issues.find((issue) => issue.code === "ACCOUNT_LENGTH_UNUSUAL")?.severity).toBe(
      "WARNING",
    );
    expect(IMPORT_ISSUE_MESSAGES.ACCOUNT_LENGTH_UNUSUAL).toBe(
      "Panjang no. rekening tidak biasa untuk bank ini (BCA/BNI 10, Mandiri 13, BRI 15 angka). Periksa lagi; angka 0 di depan mungkin hilang.",
    );
    expect(issues.every((issue) => issue.severity === "WARNING")).toBe(true);
  });

  it("nilai identitas berbentuk string tidak diberi peringatan tipe", () => {
    const { issues } = normalizeImportRow({
      employeeNumber: "CONTOH-001",
      ktpNumber: "1234567890123456",
      kkNumber: "1234567890123456",
      npwpNumber: "123456789012345",
      bpjsEmploymentNumber: "123456789012",
      bpjsHealthNumber: "123456789012",
      bankName: "BRI",
      bankAccountNumber: "123456789012345",
    });
    expect(issues.some((issue) => issue.code.startsWith("READ_AS_NUMBER"))).toBe(false);
    expect(issues.some((issue) => issue.code === "ACCOUNT_LENGTH_UNUSUAL")).toBe(false);
  });
});
