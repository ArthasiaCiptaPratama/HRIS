import { describe, expect, test } from "bun:test";
import {
  buildRawRows,
  detectSheet,
  externalFieldLabel,
  type GridCell,
  isBlankExternalRow,
  nikMatchesBirth,
  normalizeExternalRow,
  normalizeVendorName,
  suggestExternalMapping,
  suggestMapping,
} from "../src/import/index.ts";

// EXT-D1: bentuk Form Data Vendor (26 kolom, 12 baris). Seluruh isi data dummy.
const REGION = ["Kelurahan/Desa", "Kecamatan", "Kabupaten/Kota", "Provinsi"];
const HEADERS = [
  "Cap waktu",
  "Alamat Email",
  "Nama Lengkap (Sesuai KTP)",
  "Tempat Lahir",
  "Tanggal Lahir",
  "Jenis Kelamin",
  "No.HP",
  "NIK (Nomor Induk Kependudukan)",
  "Alamat sesuai Domisili (Jl. Contoh No. 1)",
  ...REGION,
  "Alamat sesuai KTP (Jl. Contoh No. 1)",
  ...REGION.map((r) => `${r} 2`),
  "Perusahaan",
  "Jabatan",
  "Tanggal Masuk",
  "Nama",
  "Hubungan",
  "No. HP",
  "KTP",
  "Foto Karyawan",
];
const link = (n: number) => `https://drive.google.com/open?id=dummy${String(n).padStart(24, "0")}`;
const nikOf = (n: number) => `647201010590${String(n).padStart(4, "0")}`; // 01-05-1990, laki-laki

function person(n: number, nik: GridCell = nikOf(n)): GridCell[] {
  return [
    new Date("2026-12-01T00:00:00Z"),
    `dummy${n}@example.test`,
    `Dummy Vendor ${n}`,
    "Samarinda",
    new Date("1990-05-01T00:00:00Z"),
    "Laki-laki",
    `0812000005${String(n).padStart(2, "0")}`,
    nik,
    `Jl. Domisili ${n}`,
    "Desa A",
    "Kecamatan A",
    "Kota A",
    "Provinsi A",
    `Jl. KTP ${n}`,
    "Desa B",
    "Kecamatan B",
    "Kota B",
    "Provinsi B",
    "PT. Vendor Contoh Jaya",
    "Teknisi",
    new Date("2026-11-02T00:00:00Z"),
    `Kontak ${n}`,
    "Istri",
    `0813000005${String(n).padStart(2, "0")}`,
    link(n),
    link(n + 100),
  ];
}

const ROWS = Array.from({ length: 12 }, (_, i) => {
  if (i === 11) return person(12, 6472010105900012);
  return i === 4 ? person(5, "6472010205900005") : person(i + 1);
});
const detect = (headers: string[], rows: GridCell[][]) => {
  const detected = detectSheet([headers, ...rows]);
  if (!detected) throw new Error("sheet tidak terdeteksi");
  return detected;
};
const fieldsOf = (headers: string[], rows: GridCell[][]) =>
  suggestExternalMapping(detect(headers, rows)).map((s) => s.field);

describe("pemetaan mode eksternal", () => {
  test('kolom "NIK" berisi angka tak rapi tetap No. KTP, bukan NIP yang dibuang', () => {
    const headers = ["Nama Lengkap", "NIK", "Nama Vendor", "Jabatan", "Tanggal Masuk"];
    const row = (nik: string) => ["Ani Contoh", nik, "PT Contoh", "Teknisi", "02/11/2026"];
    expect(fieldsOf(headers, [row("9171010101900001"), row("12345")])[1]).toBe("ktpNumber");
  });
  test("kolom Form vendor terpetakan, termasuk nama kontak darurat di kiri Hubungan", () => {
    const fields = fieldsOf(HEADERS, ROWS);
    expect(fields[2]).toBe("fullName");
    expect(fields[18]).toBe("companyCode");
    expect(suggestExternalMapping(detect(HEADERS, ROWS))[18]?.confidence).toBe(1);
    expect(fields.slice(21, 26)).toEqual([
      "emergencyContactName",
      "emergencyContactRelationship",
      "emergencyPhone",
      "attachKtp",
      "attachPhoto",
    ]);
  });

  test("mode internal tidak berubah: kolom Nama itu tetap tidak dipetakan", () => {
    expect(suggestMapping(detect(HEADERS, ROWS))[21]?.field).toBeNull();
  });

  test("satu-satunya kolom Nama tetap nama pekerja walau di kiri Hubungan", () => {
    const at = [21, 22, 7, 18, 19, 20];
    const pick = (row: GridCell[]) => at.map((i) => row[i] ?? null);
    const fields = fieldsOf(pick(HEADERS) as string[], ROWS.map(pick));
    expect(fields[0]).toBe("fullName");
    expect(fields).not.toContain("emergencyContactName");
  });

  test("isian khusus karyawan (NPWP, departemen) tidak dipetakan", () => {
    const fields = fieldsOf(
      [...HEADERS, "NPWP", "Departemen"],
      ROWS.map((r) => [...r, "099019011017000", "HRGA"]),
    );
    expect(fields.slice(26)).toEqual([null, null]);
  });
});

describe("normalisasi baris eksternal", () => {
  const rows = () => {
    const detected = detect(HEADERS, ROWS);
    return buildRawRows(
      detected.rows,
      suggestExternalMapping(detected).map((s) => s.field),
    ).map(({ raw }) => normalizeExternalRow(raw));
  };

  test("12 baris: 11 lolos, 1 ditahan karena NIK bertipe angka, 1 peringatan tanggal lahir", () => {
    const result = rows();
    const held = result.filter((r) => r.issues.some((i) => i.severity === "ERROR"));
    expect(held.flatMap((r) => r.issues.map((i) => i.code))).toEqual(["NIK_RETYPE"]);
    const warned = result.filter((r) => r.issues.some((i) => i.code === "NIK_MISMATCH"));
    expect(warned).toHaveLength(1);
    expect(result.every((r) => r.row.emergencyContactName?.startsWith("Kontak"))).toBe(true);
    expect(result[0]?.row).toMatchObject({
      vendorName: "PT. Vendor Contoh Jaya",
      jobTitle: "Teknisi",
      joinDate: "2026-11-02",
      email: "dummy1@example.test",
      domicileCity: "Kota A",
      ktpCity: "Kota B",
      ktpFileIds: [link(1).split("id=")[1]],
    });
  });

  test("nama vendor tidak pernah dinilai sebagai kode PT", () => {
    const { row, issues } = normalizeExternalRow({
      fullName: "Dummy",
      ktpNumber: nikOf(1),
      companyCode: "ACP",
      positionName: "Teknisi",
      joinDate: "02/11/2026",
    });
    expect(issues).toEqual([]);
    expect(row.vendorName).toBe("ACP");
    expect(row).not.toHaveProperty("companyCode");
    expect(externalFieldLabel("companyCode")).toBe("Perusahaan vendor");
    expect(externalFieldLabel("positionName")).toBe("Jabatan");
  });

  test("isian wajib kosong/tidak sah menahan; isian opsional tidak sah hanya peringatan", () => {
    const { row, issues } = normalizeExternalRow({
      fullName: "Dummy",
      ktpNumber: "123",
      companyCode: "...",
      joinDate: "bukan tanggal",
      phoneNumber: "abc",
      birthDate: "xx",
    });
    const codes = (severity: string) =>
      issues.filter((i) => i.severity === severity).map((i) => `${i.field}:${i.code}`);
    expect(codes("ERROR").sort()).toEqual([
      "companyCode:REQUIRED",
      "joinDate:INVALID_DATE",
      "ktpNumber:NIK_RETYPE",
      "positionName:REQUIRED",
    ]);
    expect(codes("WARNING").sort()).toEqual([
      "birthDate:INVALID_DATE",
      "phoneNumber:INVALID_PHONE",
    ]);
    expect(row.phoneNumber).toBeUndefined();
  });

  test("baris tanpa isian wajib dianggap kosong; NIK tanpa nama tetap dinilai", () => {
    expect(isBlankExternalRow({ emergencyPhone: "x", fullName: " " })).toBe(true);
    expect(isBlankExternalRow({ ktpNumber: nikOf(1) })).toBe(false);
  });
});

test.each([
  ["PT. Contoh Jaya", "PT CONTOH JAYA"],
  ["PT.Contoh  Jaya", "PT CONTOH JAYA"],
  ["p.t. contoh jaya", "PT CONTOH JAYA"],
  ["CV Contoh Jaya", "CV CONTOH JAYA"],
  ["PTPN Contoh", "PTPN CONTOH"],
  ["...", ""],
])("nama vendor baku: %s", (name, expected) => {
  expect(normalizeVendorName(name)).toBe(expected);
});

test.each([
  ["6472010105900001", "1990-05-01", "MALE", true],
  ["6472014105900001", "1990-05-01", "FEMALE", true],
  ["6472014105900001", "1990-05-01", "MALE", false],
  ["6472010105900001", "1990-05-02", undefined, false],
  ["6472010105900001", undefined, undefined, true],
] as const)("NIK %s vs %s %s → %p", (nik, birth, gender, expected) => {
  expect(nikMatchesBirth(nik, birth, gender)).toBe(expected);
});
