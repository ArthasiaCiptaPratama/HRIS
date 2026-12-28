// EXT-D1: mode import "Vendor / Outsourcing". Memakai deteksi & parser import karyawan, dengan kamus
// ImportFieldKey yang sama: di mode ini `companyCode` = perusahaan vendor (nama bebas, bukan kode PT)
// dan `positionName` = jabatan (teks, bukan master).

import type { Gender } from "../employee.ts";
import { PHOTO_TARGET } from "./attachments.ts";
import { type ColumnSuggestion, type DetectedSheet, suggestMapping } from "./detect.ts";
import { IMPORT_FIELDS, type ImportFieldKey } from "./fields.ts";
import { formTitle, type Normalized, normalizeHeader, parseNik16, parseText } from "./normalize.ts";
import {
  IMPORT_ISSUE_MESSAGES,
  type ImportRowIssue,
  normalizeImportRow,
  type RawImportRow,
} from "./row.ts";

export const EXTERNAL_WORKER_TYPES = ["VENDOR", "OUTSOURCING"] as const;
export type ExternalWorkerType = (typeof EXTERNAL_WORKER_TYPES)[number];

export const EXTERNAL_REQUIRED_FIELDS = [
  "fullName",
  "ktpNumber",
  "companyCode",
  "positionName",
  "joinDate",
] as const satisfies readonly ImportFieldKey[];

const ADDRESS_FIELDS = [
  "domicileAddress",
  "domicileVillage",
  "domicileDistrict",
  "domicileCity",
  "domicileProvince",
  "ktpAddress",
  "ktpVillage",
  "ktpDistrict",
  "ktpCity",
  "ktpProvince",
] as const satisfies readonly ImportFieldKey[];

export const EXTERNAL_IMPORT_FIELD_KEYS = [
  ...EXTERNAL_REQUIRED_FIELDS,
  "personalEmail",
  "formAccountEmail",
  "phoneNumber",
  "birthPlace",
  "birthDate",
  "gender",
  ...ADDRESS_FIELDS,
  "emergencyContactName",
  "emergencyContactRelationship",
  "emergencyPhone",
  "attachKtp",
  "attachPhoto",
] as const satisfies readonly ImportFieldKey[];

const ALLOWED = new Set<ImportFieldKey>(EXTERNAL_IMPORT_FIELD_KEYS);
const REQUIRED = new Set<ImportFieldKey>(EXTERNAL_REQUIRED_FIELDS);

export function externalFieldLabel(field: ImportFieldKey): string {
  if (field === "companyCode") return "Perusahaan vendor";
  if (field === "positionName") return "Jabatan";
  if (field === "personalEmail") return "Email";
  return IMPORT_FIELDS[field].label;
}

const EXTERNAL_ISSUE_MESSAGES: Record<string, string> = {
  NIK_RETYPE: "Ketik ulang NIK dari KTP (16 angka)",
  NIK_MISMATCH: "NIK tidak cocok dengan tanggal lahir atau jenis kelamin; periksa KTP-nya",
};
export const externalIssueMessage = (code: string): string =>
  EXTERNAL_ISSUE_MESSAGES[code] ?? IMPORT_ISSUE_MESSAGES[code] ?? code;

/**
 * Saran pemetaan mode eksternal: hanya isian eksternal, kolom vendor, dan kolom "Nama" tepat di kiri
 * "Hubungan" sebagai nama kontak darurat bila nama pekerja sudah ada di kolom lain.
 */
export function suggestExternalMapping(detected: DetectedSheet): ColumnSuggestion[] {
  const result = suggestMapping(detected).map((s) =>
    s.field && !ALLOWED.has(s.field) ? { ...s, field: null, confidence: 0 } : s,
  );
  const titleOf = (column: number) =>
    normalizeHeader(formTitle(detected.titles?.[column] ?? detected.headers[column] ?? ""));
  const assign = (column: number, field: ImportFieldKey) => {
    const target = result[column];
    if (target && target.field === null && !result.some((s) => s.field === field))
      result[column] = { ...target, field, confidence: 1 };
  };
  const isVendorTitle = (s: ColumnSuggestion) => /\b(vendor|perusahaan)\b/.test(titleOf(s.column));
  assign(
    result.findIndex((s) => s.field === null && isVendorTitle(s)),
    "companyCode",
  );
  // Di mode ini judul "… Vendor/Perusahaan" pasti nama vendor, bukan tebakan kolom PT.
  for (const s of result) if (s.field === "companyCode" && isVendorTitle(s)) s.confidence = 1;
  // "NIK" berisi angka tak rapi ditebak sebagai NIP; tenaga eksternal tidak punya NIP, jadi itu No. KTP.
  assign(
    result.findIndex((s) => s.field === null && /^nik\b/.test(titleOf(s.column))),
    "ktpNumber",
  );
  const relation = result.findIndex((s) => s.field === "emergencyContactRelationship");
  if (result.some((s) => s.field === "fullName") && /^nama( lengkap)?$/.test(titleOf(relation - 1)))
    assign(relation - 1, "emergencyContactName");
  return result;
}

/** Bentuk baku nama vendor untuk keunikan: "PT. Contoh" = "P.T Contoh" = "PT Contoh"; PT/CV tetap berbeda. */
export function normalizeVendorName(name: string): string {
  return name
    .normalize("NFKD")
    .toUpperCase()
    .trim()
    .replace(/^P\.?\s?T(?=[.\s])\.?/, "PT ")
    .replace(/^C\.?\s?V(?=[.\s])\.?/, "CV ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Digit 7–12 NIK = tanggal lahir DDMMYY (perempuan: tanggal + 40). Data pembanding kosong → dianggap cocok. */
export function nikMatchesBirth(nik: string, birthDate?: string, gender?: Gender): boolean {
  const day = Number(nik.slice(6, 8));
  if (gender && day > 40 !== (gender === "FEMALE")) return false;
  if (!birthDate) return true;
  const [year = "", month = "", date = ""] = birthDate.split("-");
  return (day > 40 ? day - 40 : day) === Number(date) && nik.slice(8, 12) === month + year.slice(2);
}

export interface ExternalImportRow {
  fullName?: string;
  nationalId?: string;
  vendorName?: string;
  jobTitle?: string;
  joinDate?: string;
  email?: string;
  phoneNumber?: string;
  birthPlace?: string;
  birthDate?: string;
  gender?: Gender;
  domicileAddress?: string;
  domicileVillage?: string;
  domicileDistrict?: string;
  domicileCity?: string;
  domicileProvince?: string;
  ktpAddress?: string;
  ktpVillage?: string;
  ktpDistrict?: string;
  ktpCity?: string;
  ktpProvince?: string;
  emergencyContactName?: string;
  emergencyContactRelationship?: string;
  emergencyPhone?: string;
  ktpFileIds?: string[];
  photoFileIds?: string[];
}

/** Baris tanpa satu pun isian wajib = sisa format/formula, dilewati diam-diam. */
export function isBlankExternalRow(raw: RawImportRow): boolean {
  return EXTERNAL_REQUIRED_FIELDS.every((f) => String(raw[f] ?? "").trim() === "");
}

/** Baris mentah → baris bertipe. ERROR = baris ditahan; isian opsional yang salah hanya dikosongkan. */
export function normalizeExternalRow(raw: RawImportRow): {
  row: ExternalImportRow;
  issues: ImportRowIssue[];
} {
  // Vendor & NIK dibaca terpisah: vendor bukan kode PT, dan NIK bertipe angka tidak boleh dipercaya.
  const allowed = Object.fromEntries(
    Object.entries(raw).filter(
      ([key]) => ALLOWED.has(key as ImportFieldKey) && key !== "companyCode" && key !== "ktpNumber",
    ),
  ) as RawImportRow;
  const base = normalizeImportRow(allowed);
  // Masalah isian karyawan (mis. tanpa NIP) tidak berlaku di sini.
  const issues: ImportRowIssue[] = base.issues.flatMap((i) => {
    if (!i.field || !ALLOWED.has(i.field)) return [];
    return REQUIRED.has(i.field) ? [i] : [{ ...i, severity: "WARNING" }];
  });
  const error = (field: ImportFieldKey, code: string) =>
    issues.push({ field, code, severity: "ERROR" });
  const take = (field: ImportFieldKey, result: Normalized<string>) => {
    if (result && "issue" in result) error(field, result.issue);
    return result && "value" in result ? result.value : undefined;
  };

  const { personal, attachments } = base.row;
  const files = (target: string) => attachments?.find((a) => a.target === target)?.fileIds;
  // Excel hanya menyimpan 15 digit: NIK dari sel angka selalu diketik ulang.
  const nik = typeof raw.ktpNumber === "string" ? parseNik16(raw.ktpNumber) : undefined;
  const nationalId = nik && "value" in nik ? nik.value : undefined;
  if (!nationalId) error("ktpNumber", "NIK_RETYPE");

  const row: ExternalImportRow = {
    fullName: base.row.fullName,
    nationalId,
    vendorName: take("companyCode", parseText(raw.companyCode, 150)),
    jobTitle: base.row.positionName,
    joinDate: base.row.joinDate,
    email: base.row.personalEmail,
    phoneNumber: base.row.phoneNumber,
    birthPlace: personal.birthPlace,
    birthDate: personal.birthDate,
    gender: base.row.gender,
    ...Object.fromEntries(ADDRESS_FIELDS.map((f) => [f, personal[f]])),
    emergencyContactName: base.row.emergencyContactName,
    emergencyContactRelationship: base.row.emergencyContactRelationship,
    emergencyPhone: base.row.emergencyPhone,
    ktpFileIds: files("KTP"),
    photoFileIds: files(PHOTO_TARGET),
  };
  const required = {
    fullName: row.fullName,
    companyCode: row.vendorName && normalizeVendorName(row.vendorName),
    positionName: row.jobTitle,
    joinDate: row.joinDate,
  };
  for (const [field, value] of Object.entries(required) as [ImportFieldKey, string | undefined][])
    if (!value && !issues.some((i) => i.field === field && i.severity === "ERROR"))
      error(field, "REQUIRED");
  if (nationalId && !nikMatchesBirth(nationalId, row.birthDate, row.gender))
    issues.push({ field: "ktpNumber", code: "NIK_MISMATCH", severity: "WARNING" });
  return { row, issues };
}
