import { describe, expect, test } from "bun:test";
import {
  type OnboardingSnapshot,
  onboardingCompleteness,
  personalSectionSchema,
} from "../src/onboarding-form.ts";

// D-045 b: aturan wajib wizard onboarding (design §7) — dipakai API (kirim) & web (penanda kurang).
const complete: OnboardingSnapshot = {
  personal: {
    fullName: "Ani Contoh",
    gender: "FEMALE",
    birthPlace: "Palangka Raya",
    birthDate: "2000-01-02",
    ktpNumber: "6271010101000001",
    kkNumber: "6271010101000002",
    religion: "ISLAM",
    maritalStatus: "SINGLE",
    ktpAddress: "Jl. Contoh 1",
    ktpVillage: "Menteng",
    ktpDistrict: "Menteng",
    ktpCity: "Jakarta Pusat",
    ktpProvince: "DKI Jakarta",
    domicileAddress: "Jl. Contoh 1",
    domicileVillage: "Menteng",
    domicileDistrict: "Menteng",
    domicileCity: "Jakarta Pusat",
    domicileProvince: "DKI Jakarta",
    originCity: "Palangka Raya",
    ethnicity: "Dayak",
    bloodType: "O+",
    phoneNumber: "081234567890",
    npwpNumber: null,
    npwpAbsent: true,
    bpjsEmploymentNumber: "12345678901",
    bpjsEmploymentAbsent: false,
    bpjsHealthNumber: null,
    bpjsHealthAbsent: true,
  },
  emergency: { name: "Budi", relationship: "Ayah", phone: "081298765432" },
  family: [],
  bank: { bankName: "BRI", accountNumber: "1234567890", accountHolder: "Ani Contoh" },
  educations: [{ level: "S1", schoolName: "Universitas Contoh" }],
  documents: ["KTP", "KK", "DIPLOMA", "BANK_BOOK", "BPJS_EMPLOYMENT"],
  hasPhoto: true,
};
const missingCodes = (s: OnboardingSnapshot) =>
  onboardingCompleteness(s).map((m) => `${m.section}.${m.field}`);

describe("onboardingCompleteness", () => {
  test("data lengkap → tidak ada kekurangan", () => {
    expect(onboardingCompleteness(complete)).toEqual([]);
  });

  test("NPWP/BPJS: nomor ATAU 'belum punya'; keduanya kosong = kurang", () => {
    const s = { ...complete, personal: { ...complete.personal, npwpAbsent: false } };
    expect(missingCodes(s)).toContain("personal.npwpNumber");
  });

  test("menikah → pasangan wajib di keluarga", () => {
    const married = {
      ...complete,
      personal: { ...complete.personal, maritalStatus: "MARRIED" as const },
    };
    expect(missingCodes(married)).toContain("family.spouse");
    expect(
      missingCodes({ ...married, family: [{ name: "Suami", relationship: "SPOUSE" as const }] }),
    ).not.toContain("family.spouse");
  });

  test("pendidikan terakhir wajib; dokumen inti wajib; kartu NPWP/BPJS wajib bila nomornya diisi", () => {
    const s: OnboardingSnapshot = {
      ...complete,
      educations: [],
      documents: ["KTP"],
      personal: { ...complete.personal, npwpNumber: "123456789012345", npwpAbsent: false },
    };
    expect(missingCodes(s)).toEqual(
      expect.arrayContaining([
        "professional.education",
        "documents.KK",
        "documents.DIPLOMA",
        "documents.BANK_BOOK",
        "documents.NPWP",
      ]),
    );
    // Kartu BPJS tidak wajib lagi walau nomornya ada (nomor tak ditanyakan di wizard, G2).
    expect(missingCodes(s)).not.toContain("documents.BPJS_EMPLOYMENT");
  });

  test("field baru pribadi kosong & foto belum ada dilaporkan per field", () => {
    const s = {
      ...complete,
      hasPhoto: false,
      personal: { ...complete.personal, ethnicity: null, bloodType: null, ktpProvince: null },
    };
    expect(missingCodes(s)).toEqual(
      expect.arrayContaining([
        "personal.ethnicity",
        "personal.bloodType",
        "personal.ktpProvince",
        "personal.photo",
      ]),
    );
  });

  test("submit menerima tanpa KK/kota asal/BPJS; approve menerima kelengkapan aturan lama", () => {
    const noLegacyOptional = {
      ...complete,
      personal: {
        ...complete.personal,
        kkNumber: null,
        originCity: null,
        bpjsEmploymentNumber: null,
        bpjsEmploymentAbsent: true,
        bpjsHealthNumber: null,
        bpjsHealthAbsent: true,
      },
    };
    expect(onboardingCompleteness(noLegacyOptional)).toEqual([]);
    const legacy = {
      ...complete,
      personal: {
        ...complete.personal,
        ethnicity: null,
        bloodType: null,
        ktpVillage: null,
        ktpDistrict: null,
        ktpCity: null,
        ktpProvince: null,
        domicileVillage: null,
        domicileDistrict: null,
        domicileCity: null,
        domicileProvince: null,
      },
    };
    expect(onboardingCompleteness(legacy, { stage: "approve" })).toEqual([]);
    expect(onboardingCompleteness(legacy).map((item) => item.field)).toEqual(
      expect.arrayContaining(["ethnicity", "bloodType", "ktpProvince", "domicileVillage"]),
    );
  });
});

describe("personalSectionSchema", () => {
  test("NIK & KK 16 digit; nomor & 'belum punya' tidak boleh bersamaan", () => {
    expect(personalSectionSchema.safeParse({ ktpNumber: "123" }).success).toBe(false);
    expect(
      personalSectionSchema.safeParse({ npwpNumber: "123456789012345", npwpAbsent: true }).success,
    ).toBe(false);
    expect(personalSectionSchema.safeParse({ ktpNumber: "6271010101000001" }).success).toBe(true);
  });

  test("golongan darah dinormalisasi dan divalidasi; rincian wilayah opsional", () => {
    expect(personalSectionSchema.parse({ bloodType: " ab + " }).bloodType).toBe("AB+");
    expect(personalSectionSchema.parse({ bloodType: "   " }).bloodType).toBeNull();
    expect(personalSectionSchema.parse({ bloodType: "o\u2212" }).bloodType).toBe("O-");
    expect(personalSectionSchema.safeParse({ bloodType: "X" }).success).toBe(false);
    expect(personalSectionSchema.safeParse({ ethnicity: "x".repeat(51) }).success).toBe(false);
    expect(personalSectionSchema.safeParse({ ktpProvince: "x".repeat(101) }).success).toBe(false);
  });
});
