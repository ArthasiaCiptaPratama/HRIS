import { describe, expect, test } from "bun:test";
import {
  emergencySectionSchema,
  familySectionSchema,
  ONBOARDING_PROFILES,
  type OnboardingSnapshot,
  onboardingCompleteness,
  onboardingGroupOf,
  personalSectionSchema,
  profileAsks,
  profileCovers,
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
  emergency: { name: "Budi", relationship: "Ayah", phone: "081298765432", address: "Jl. Contoh" },
  family: [
    {
      name: "Ayah",
      relationship: "FATHER",
      ageAtEntry: 60,
      education: "SMA",
      occupation: "Petani",
    },
    {
      name: "Ibu",
      relationship: "MOTHER",
      ageAtEntry: 55,
      education: "SMP",
      occupation: "Ibu rumah tangga",
    },
  ],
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
      missingCodes({
        ...married,
        family: [
          ...married.family,
          {
            name: "Suami",
            relationship: "SPOUSE" as const,
            gender: "MALE",
            birthPlace: "Jakarta",
            birthDate: "1990-01-01",
            occupation: "Pegawai",
          },
        ],
      }),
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

  test("orang tua wajib saat submit, tetapi tidak memblokir kiriman lama saat approve", () => {
    const withoutParents = {
      ...complete,
      family: [],
      emergency: { ...complete.emergency, address: null },
    };
    expect(missingCodes(withoutParents)).toEqual(
      expect.arrayContaining(["family.father", "family.mother"]),
    );
    expect(onboardingCompleteness(withoutParents, { stage: "approve" })).toEqual([]);
    const deceased = {
      ...complete,
      family: [
        { name: "Ayah", relationship: "FATHER" as const, isDeceased: true },
        {
          name: "Ibu",
          relationship: "MOTHER" as const,
          ageAtEntry: 55,
          education: "SMP",
          occupation: "Ibu rumah tangga",
        },
      ],
    };
    expect(missingCodes(deceased).some((field) => field.startsWith("family.father."))).toBe(false);
  });

  test("anak dan saudara melaporkan kolom wajib per baris", () => {
    const s = {
      ...complete,
      family: [
        ...complete.family,
        { name: "Anak", relationship: "CHILD" as const },
        { name: "Kakak", relationship: "SIBLING" as const },
      ],
    };
    expect(missingCodes(s)).toEqual(
      expect.arrayContaining([
        "family.members.2.gender",
        "family.members.2.birthPlace",
        "family.members.2.birthDate",
        "family.members.2.education",
        "family.members.3.relationDetail",
        "family.members.3.ageAtEntry",
        "family.members.3.education",
        "family.members.3.occupation",
      ]),
    );
  });

  test("anak/saudara yang sudah meninggal (mis. import 'Alm.') tidak ditanyai kolom lain", () => {
    const s = {
      ...complete,
      family: [
        ...complete.family,
        { name: "Anak", relationship: "CHILD" as const, isDeceased: true },
        { name: "Kakak", relationship: "SIBLING" as const, isDeceased: true },
      ],
    };
    expect(missingCodes(s).filter((code) => code.startsWith("family.members"))).toEqual([]);
  });

  test("suami/istri yang sudah meninggal cukup namanya", () => {
    const s = {
      ...complete,
      personal: { ...complete.personal, maritalStatus: "MARRIED" as const },
      family: [
        ...complete.family,
        { name: "Rina", relationship: "SPOUSE" as const, isDeceased: true },
      ],
    };
    expect(missingCodes(s).filter((code) => code.startsWith("family.spouse"))).toEqual([]);
  });

  test("calon lajang dengan data suami/istri dilaporkan; mode lengkapi tidak", () => {
    const s = {
      ...complete,
      family: [...complete.family, { name: "Rina", relationship: "SPOUSE" as const }],
    };
    const fields = (candidate: boolean) =>
      onboardingCompleteness(s, { candidate }).map((m) => `${m.section}.${m.field}`);
    expect(fields(true)).toContain("family.spouse");
    expect(fields(false)).not.toContain("family.spouse");
  });
});

describe("familySectionSchema", () => {
  test("usia keluarga 0–130 (sama dengan import & profil HR)", () => {
    const member = (ageAtEntry: number) => ({
      members: [{ name: "Slamet", relationship: "FATHER", ageAtEntry }],
    });
    expect(familySectionSchema.safeParse(member(125)).success).toBe(true);
    expect(familySectionSchema.safeParse(member(131)).success).toBe(false);
  });
});

describe("emergencySectionSchema", () => {
  test("kontak darurat 2 parsial mewajibkan nama dan HP", () => {
    const result = emergencySectionSchema.safeParse({ contact2Address: "Jl. Kedua" });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues.map((issue) => issue.path.join("."))).toEqual(
        expect.arrayContaining(["contact2Name", "contact2Phone"]),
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

// ONB-D10: profil isian per kelompok status kepegawaian (design §17.2).
describe("profil isian (ONB-D10)", () => {
  test("profileCovers & profileAsks", () => {
    const external = ONBOARDING_PROFILES.EXTERNAL;
    expect(
      ["personal", "emergency", "documents", "bank", "family"].map((s) =>
        profileCovers(external, s),
      ),
    ).toEqual([true, true, true, false, false]);
    expect(profileAsks(external, "religion")).toBe(false);
    expect(profileAsks(external, "ktpNumber")).toBe(true);
    expect(profileAsks(ONBOARDING_PROFILES.INTERNAL, "religion")).toBe(true);
  });

  test.each([
    ["PERMANENT", "INTERNAL"],
    ["PROBATION", "INTERNAL"],
    ["PKWT", "INTERNAL"],
    ["DAILY_WORKER", "INTERNAL"],
    ["INTERNSHIP", "INTERNSHIP"],
    ["OUTSOURCING", "EXTERNAL"],
    ["VENDOR", "EXTERNAL"],
    [null, "INTERNAL"],
    [undefined, "INTERNAL"],
  ] as const)("kategori %p → %s", (category, group) => {
    expect(onboardingGroupOf(category)).toBe(group);
  });

  // Eksternal: hanya Pribadi minimal, kontak darurat inti, foto, dan KTP.
  const external: OnboardingSnapshot = {
    personal: {
      fullName: "Eko Contoh",
      gender: "MALE",
      birthPlace: "Sampit",
      birthDate: "1995-03-04",
      ktpNumber: "6202010101950001",
      ktpAddress: "Jl. Contoh 2",
      ktpVillage: "Baamang",
      ktpDistrict: "Baamang",
      ktpCity: "Kotawaringin Timur",
      ktpProvince: "Kalimantan Tengah",
      domicileAddress: "Jl. Contoh 2",
      domicileVillage: "Baamang",
      domicileDistrict: "Baamang",
      domicileCity: "Kotawaringin Timur",
      domicileProvince: "Kalimantan Tengah",
      phoneNumber: "081234567891",
    },
    emergency: { name: "Sari", relationship: "Istri", phone: "081298765433" },
    family: [],
    bank: {},
    educations: [],
    documents: ["KTP"],
    hasPhoto: true,
  };

  test.each(["submit", "approve"] as const)(
    "EXTERNAL lengkap tanpa agama/status nikah/keluarga/rekening/pendidikan/NPWP (%s)",
    (stage) => {
      expect(onboardingCompleteness(external, { stage, group: "EXTERNAL" })).toEqual([]);
    },
  );

  test("EXTERNAL: nomor BPJS/NPWP lama tidak mewajibkan kartunya", () => {
    const withIds = {
      ...external,
      personal: { ...external.personal, npwpNumber: "123456789012345", bpjsHealthNumber: "1" },
    };
    expect(onboardingCompleteness(withIds, { stage: "approve", group: "EXTERNAL" })).toEqual([]);
  });

  test("EXTERNAL: field inti, foto, kontak darurat, dan KTP tetap wajib", () => {
    const codes = onboardingCompleteness(
      {
        ...external,
        personal: { ...external.personal, ktpNumber: null, ktpCity: null },
        emergency: { name: "Sari" },
        documents: [],
        hasPhoto: false,
      },
      { group: "EXTERNAL" },
    ).map((m) => `${m.section}.${m.field}`);
    expect(codes).toEqual([
      "personal.ktpNumber",
      "personal.ktpCity",
      "personal.photo",
      "emergency.relationship",
      "emergency.phone",
      "documents.KTP",
    ]);
  });

  test("data eksternal dinilai sebagai INTERNAL → kekurangan profil internal muncul", () => {
    const codes = onboardingCompleteness(external, { stage: "approve", group: "INTERNAL" }).map(
      (m) => `${m.section}.${m.field}`,
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        "personal.religion",
        "bank.bankName",
        "professional.education",
        "documents.KK",
      ]),
    );
  });

  // Regresi: INTERNAL & INTERNSHIP = aturan sebelum W4a (default tanpa group).
  test.each(["submit", "approve"] as const)(
    "INTERNAL/INTERNSHIP sama dengan default (%s)",
    (stage) => {
      const broken = { ...complete, bank: {}, documents: [] as OnboardingSnapshot["documents"] };
      for (const snapshot of [complete, broken]) {
        const base = onboardingCompleteness(snapshot, { stage });
        expect(onboardingCompleteness(snapshot, { stage, group: "INTERNAL" })).toEqual(base);
        expect(onboardingCompleteness(snapshot, { stage, group: "INTERNSHIP" })).toEqual(base);
      }
      expect(ONBOARDING_PROFILES.INTERNSHIP.sections).toEqual(
        ONBOARDING_PROFILES.INTERNAL.sections,
      );
    },
  );
});
