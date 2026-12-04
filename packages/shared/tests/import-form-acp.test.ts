import { describe, expect, test } from "bun:test";
import {
  applyCellEdits,
  applySavedMappingWithProfile,
  buildRawRows,
  detectSheet,
  type ImportFieldKey,
  normalizeImportRow,
  profileKeys,
  suggestMapping,
} from "../src/import/index.ts";
import {
  FORM_ACP_KANDIDAT_HEADERS,
  FORM_ACP_KARYAWAN_HEADERS,
} from "./fixtures/form-acp-headers.ts";

function dummy(header: string, row: number): string {
  const h = header.toLowerCase();
  if (/timestamp|stempel waktu|cap waktu/.test(h)) return `2026-12-0${row} 08:00:00`;
  if (/^nip/.test(h)) return `ACP-DUMMY-${row}`;
  if (/^nik \(/.test(h)) return `6472000000000${row}01`;
  if (/email/.test(h)) return `dummy${row}@example.test`;
  if (/tanggal lahir/.test(h)) return "14/02/1995";
  if (h === "jenis kelamin 2") return "Laki-laki";
  if (/jenis kelamin/.test(h)) return "Perempuan";
  if (/agama/.test(h)) return "Islam";
  if (/no\.? hp/.test(h)) return "081200000301";
  if (/^(foto|ktp|npwp 2|kartu keluarga|ijazah|buku rekening|sertifikasi|sim [ac])/.test(h))
    return `https://drive.google.test/${row}`;
  // Isi asli: "Sudah Memiliki Anak?" dijawab Sudah/Belum, penyaring lain Ya/Tidak.
  if (/^sudah memiliki anak\?$/.test(h)) return row % 2 ? "Sudah" : "Belum";
  if (/\?$/.test(header)) return row % 2 ? "Ya" : "Tidak";
  return `Isi dummy ${row}`;
}

function fixture(headers: string[]) {
  const grid = [headers, ...[1, 2, 3].map((r) => headers.map((h) => dummy(h, r)))];
  const detected = detectSheet(grid);
  if (!detected) throw new Error("fixture dummy tidak terdeteksi");
  return { detected, suggestions: suggestMapping(detected) };
}

describe("IMP-D7 Form ACP", () => {
  test.each([
    ["karyawan", FORM_ACP_KARYAWAN_HEADERS],
    ["kandidat", FORM_ACP_KANDIDAT_HEADERS],
  ])("%s dikenali dan metadata Form tidak perlu ditinjau", (_name, headers) => {
    const { suggestions } = fixture(headers);
    const byHeader = (starts: string) => suggestions.find((s) => s.header.startsWith(starts));
    for (const header of [
      "Nama Lengkap",
      "Jenis Kelamin",
      "NPWP",
      "No. HP",
      "Tempat Lahir",
      "Tanggal Lahir",
      "Alamat sesuai Domisili",
    ]) {
      const suggestion = byHeader(header);
      if (suggestion?.field) expect(suggestion.confidence).toBeGreaterThanOrEqual(0.85);
    }
    expect(byHeader("Alamat sesuai Domisili")?.confidence).toBe(1);
    expect(byHeader("Alamat sesuai KTP")?.confidence).toBe(1);
    expect(
      suggestions
        .filter((s) =>
          /^(Timestamp|Stempel waktu|Cap waktu|Email Address|Alamat email|Sudah Memiliki Anak\?|Apakah Anda memiliki Saudara Kandung|Apakah Anda memiliki SIM)/i.test(
            s.header,
          ),
        )
        .every((s) => s.formMeta),
    ).toBe(true);
    expect(byHeader("Jenis Kelamin 2")?.field).toBe("spouseGender");
    expect(
      suggestions
        .filter((s) => s.field === "child1Gender")
        .every((s) => /Jenis Kelamin \(Anak 1\)/.test(s.header)),
    ).toBe(true);
    expect(
      suggestions.some(
        (s) =>
          s.field &&
          s.confidence < 0.85 &&
          [
            "fullName",
            "gender",
            "npwpNumber",
            "phoneNumber",
            "birthPlace",
            "birthDate",
            "domicileAddress",
          ].includes(s.field),
      ),
    ).toBe(false);
  });

  test("metadata Timestamp mendeteksi ekspor meski bukan kolom pertama; file biasa tetap perlu ditinjau", () => {
    const plain = detectSheet([
      ["NIP", "Sudah menikah?", "Kolom asing"],
      ["A-1", "Ya", "x"],
      ["A-2", "Tidak", "y"],
    ]);
    if (!plain) throw new Error("file biasa tidak terdeteksi");
    const regular = suggestMapping(plain);
    expect(regular.find((s) => s.header === "Sudah menikah?")?.formMeta).toBeFalsy();
    expect(regular.find((s) => s.header === "Kolom asing")?.field).toBeNull();
    expect(regular.filter((s) => s.header === "Nama").length).toBe(0);
    const forms = fixture([
      "NIP",
      "Timestamp",
      "Nama Lengkap",
      "Jenis Kelamin",
      "Nama Istri/Suami",
      "Jenis Kelamin 2",
    ]);
    expect(forms.suggestions.find((s) => s.header === "Timestamp")?.formMeta).toBe(true);
  });

  test("baris judul dapat ditentukan eksplisit", () => {
    const grid = [["Kop"], ["Judul pilihan"], ["NIP", "Nama"], ["A-1", "Dummy"]];
    expect(detectSheet(grid, { headerRow: 1 })?.headerRowIndex).toBe(1);
    expect(detectSheet(grid, { headerRow: 1 })?.headers[0]).toBe("Judul pilihan");
  });

  test("gender pasangan tersimpan pada anggota SPOUSE, tidak menimpa gender anak", () => {
    const { detected, suggestions } = fixture(FORM_ACP_KANDIDAT_HEADERS);
    const mapping = suggestions.map((s) => s.field);
    const raw = buildRawRows(detected.rows, mapping)[0]?.raw;
    const normalized = normalizeImportRow(raw ?? {});
    expect(mapping).toContain("spouseGender");
    for (const field of [
      "spouseOccupation",
      "spouseWorkAddress",
      "spouseBirthPlace",
      "spouseBirthDate",
    ] satisfies ImportFieldKey[])
      expect(mapping).toContain(field);
    expect(mapping.filter((field) => field === "child1Gender")).toHaveLength(1);
    expect(normalized.row.family?.find((member) => member.relationship === "SPOUSE")?.gender).toBe(
      "MALE",
    );
  });

  test("metadata profil tidak menimpa Email Pribadi asli dan tidak perlu ditinjau", () => {
    const headers = ["Timestamp", "Email Address", "Email Pribadi", "NIP"];
    const detected = detectSheet([
      headers,
      ["today", "akun@example.test", "pribadi@example.test", "A-1"],
      ["today", "akun2@example.test", "pribadi2@example.test", "A-2"],
    ]);
    if (!detected) throw new Error("fixture profil email tidak terdeteksi");
    const suggestions = suggestMapping(detected);
    expect(suggestions.find((s) => s.header === "Email Address")).toMatchObject({
      field: "formAccountEmail",
      formMeta: true,
    });
    const applied = applySavedMappingWithProfile(
      headers,
      { "email address": "personalEmail", "email pribadi": null },
      suggestions.map((s) => s.field),
      suggestions,
    );
    const raw = buildRawRows(detected.rows, applied.mapping)[0]?.raw;
    expect(applied.mapping[1]).toBe("formAccountEmail");
    expect(applied.mapping[2]).toBe("personalEmail");
    expect(raw?.personalEmail).toBe("pribadi@example.test");
    expect(raw?.formAccountEmail).toBe("akun@example.test");
    expect(applied.profileColumns.has(1)).toBe(false);
    expect(applied.profileColumns.has(2)).toBe(true);
  });

  test("Email Address Form menjadi fallback personalEmail hanya saat email pribadi kosong dan fallback valid", () => {
    const derived = normalizeImportRow({ formAccountEmail: "akun@example.test" }).row;
    expect(derived.personalEmail).toBe("akun@example.test");
    expect(derived.personalEmailFromForm).toBe(true);

    const explicit = normalizeImportRow({
      personalEmail: "pribadi@example.test",
      formAccountEmail: "akun@example.test",
    }).row;
    expect(explicit.personalEmail).toBe("pribadi@example.test");
    expect(explicit.personalEmailFromForm).toBeUndefined();

    const invalid = normalizeImportRow({ formAccountEmail: "bukan-email" }).row;
    expect(invalid.personalEmail).toBeUndefined();
    expect(invalid.personalEmailFromForm).toBeUndefined();

    const [cleared] = applyCellEdits(
      [{ sourceRow: 2, raw: { formAccountEmail: "akun@example.test" } }],
      { 2: { personalEmail: "" } },
    );
    expect(normalizeImportRow(cleared?.raw ?? {}).row.personalEmail).toBeUndefined();
  });

  test("nama anggota keluarga dan kontak yang hanya angka kosong tanpa warning wajib nama", () => {
    const result = normalizeImportRow({
      spouseName: "0",
      child1Name: " 12 ",
      fatherName: "00",
      sibling1Name: "1",
      emergencyContactName: "000",
      emergencyPhone: "081200000000",
    });
    expect(result.row.family).toBeUndefined();
    expect(result.row.emergencyContactName).toBeUndefined();
    expect(result.issues.filter((i) => i.code === "FAMILY_NAME_REQUIRED")).toHaveLength(0);
  });

  test("nol pada teks keluarga/kontak kosong, sedangkan usia nol tetap angka", () => {
    const result = normalizeImportRow({
      spouseName: "Sari Dummy",
      spouseWorkAddress: " 0 ",
      child1Name: "Anak Dummy",
      child1Occupation: "00",
      sibling1Name: "Saudara Dummy",
      sibling1Age: "0",
      emergencyContactAddress: "0",
      emergencyContactRelationship: "00",
      emergency2Name: "Kontak Dummy",
      emergency2Address: "0",
      emergency2Relationship: " 0 ",
    });
    expect(
      result.row.family?.find((member) => member.relationship === "SPOUSE"),
    ).not.toHaveProperty("workAddress");
    expect(result.row.family?.find((member) => member.relationship === "CHILD")).not.toHaveProperty(
      "occupation",
    );
    expect(result.row.family?.find((member) => member.relationship === "SIBLING")?.ageAtEntry).toBe(
      0,
    );
    expect(result.row.personal.emergencyContactAddress).toBeUndefined();
    expect(result.row.personal.emergencyContact2Address).toBeUndefined();
    expect(result.row.emergencyContactRelationship).toBeUndefined();
    expect(result.row.personal.emergencyContact2Relationship).toBeUndefined();
  });

  test("profil lama Form Kandidat (24 Nov) tidak mematikan kolom pasangan yang kini dikenali", () => {
    const { detected, suggestions } = fixture(FORM_ACP_KANDIDAT_HEADERS);
    const keys = profileKeys(detected.headers);
    const keyOf = (starts: string) => {
      const i = detected.headers.findIndex((h) => h.startsWith(starts));
      if (i < 0) throw new Error(starts);
      return { i, key: keys[i] as string };
    };
    // Kunci & nilai persis profil staging (hanya judul kolom, tanpa data).
    const pekerjaan = keyOf("Pekerjaan");
    const alamatKerja = keyOf("Alamat Kerja");
    const tempat2 = keyOf("Tempat Lahir 2");
    const tanggal2 = keyOf("Tanggal Lahir 2");
    const anak = keyOf("Sudah Memiliki Anak?");
    const suku = keyOf("Suku");
    const saved: Record<string, ImportFieldKey | null> = {
      [pekerjaan.key]: null,
      [alamatKerja.key]: null,
      [tempat2.key]: null,
      [tanggal2.key]: null,
      [anak.key]: null,
      // "Diabaikan" manual pada kolom yang tidak dikenali kelompok Form tetap dihormati.
      [suku.key]: null,
    };
    const { mapping, profileColumns } = applySavedMappingWithProfile(
      detected.headers,
      saved,
      suggestions.map((s) => s.field),
      suggestions,
    );
    expect(mapping[pekerjaan.i]).toBe("spouseOccupation");
    expect(mapping[alamatKerja.i]).toBe("spouseWorkAddress");
    expect(mapping[tempat2.i]).toBe("spouseBirthPlace");
    expect(mapping[tanggal2.i]).toBe("spouseBirthDate");
    expect(mapping[anak.i]).toBeNull();
    expect(suggestions[anak.i]?.formMeta).toBe(true);
    expect(mapping[suku.i]).toBeNull();
    expect(profileColumns.has(suku.i)).toBe(true);
    expect(profileColumns.has(pekerjaan.i)).toBe(false);
  });

  test("penyaring dua pilihan Sudah/Belum dikenali hanya pada ekspor Form", () => {
    const form = detectSheet([
      ["Timestamp", "NIP", "Nama Lengkap", "Sudah Memiliki Anak?"],
      ["2026-12-01 08:00:00", "ACP-1", "Dummy Satu", "Sudah"],
      ["2026-12-01 09:00:00", "ACP-2", "Dummy Dua", "Belum"],
    ]);
    const plain = detectSheet([
      ["NIP", "Nama Lengkap", "Sudah Memiliki Anak?"],
      ["ACP-1", "Dummy Satu", "Sudah"],
      ["ACP-2", "Dummy Dua", "Belum"],
    ]);
    if (!form || !plain) throw new Error("tidak terdeteksi");
    expect(suggestMapping(form).find((s) => s.header === "Sudah Memiliki Anak?")?.formMeta).toBe(
      true,
    );
    expect(
      suggestMapping(plain).find((s) => s.header === "Sudah Memiliki Anak?")?.formMeta,
    ).toBeFalsy();
  });
});
