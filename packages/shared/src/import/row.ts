// D-042: satu baris mentah (field → nilai sel) → baris bertipe + masalah per field (TANPA nilai).
// Dijalankan di web (pratinjau) dan di api (validasi ulang, sumber kebenaran).

import { ACCOUNT_LENGTH_UNUSUAL_MESSAGE, accountLengthWarning } from "../bank-account.ts";
import type { EducationLevel, EmploymentCategory, Gender, PtkpStatus } from "../employee.ts";
import { DRIVING_LICENSE_TYPES, type DrivingLicenseType } from "../personal-fields.ts";
import {
  ATTACHMENT_FIELD_KEYS,
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_SPECS,
  driveFileIds,
} from "./attachments.ts";
import {
  type ImportContractColumns,
  parseContractDuration,
  parseContractStage,
  parseDailyWage,
} from "./contract-columns.ts";
import type { ImportFieldKey } from "./fields.ts";
import { CERTIFICATIONS, EDUCATION_SLOTS, FAMILY_SLOTS } from "./groups.ts";
import {
  cleanText,
  type ImportMaritalStatus,
  type ImportReligion,
  isDeceasedText,
  maritalFromPtkp,
  type Normalized,
  parseAccountNumber,
  parseBankName,
  parseBloodTypeCell,
  parseBpjs,
  parseCompanyCode,
  parseDate,
  parseDrivingLicenseCell,
  parseEducation,
  parseEmail,
  parseEmployeeNumber,
  parseEmploymentStatus,
  parseExitMarker,
  parseGender,
  parseMaritalStatus,
  parseNationality,
  parseNik16,
  parseNpwp,
  parseOccupationText,
  parseOptionalText,
  parsePhone,
  parsePtkp,
  parseRelationText,
  parseReligion,
  parseText,
  tidyCase,
} from "./normalize.ts";

export type RawImportRow = Partial<Record<ImportFieldKey, unknown>>;

function digitsOnly(value: unknown): boolean {
  const text = cleanText(value);
  return text !== undefined && /^\d+$/.test(text);
}

function zeroOnly(value: unknown): boolean {
  const text = cleanText(value);
  return text !== undefined && /^0+$/.test(text);
}

export interface ImportRowIssue {
  field: ImportFieldKey | null;
  code: string;
  severity: "ERROR" | "WARNING";
}

export interface NormalizedImportRow {
  employeeNumber?: string;
  fullName?: string;
  companyCode?: string;
  joinDate?: string;
  category?: EmploymentCategory;
  contractSequence?: number;
  durationMonths?: number;
  positionName?: string;
  departmentName?: string;
  /** D-061: nama unit berjenis Divisi (dicocokkan persis di server, tidak disimpan di karyawan). */
  divisionName?: string;
  workLocationName?: string;
  /** EMP-D6: nama homebase (POH) & tanggal berlakunya (opsional; bawaan dihitung server). */
  homebaseName?: string;
  homebaseEffectiveFrom?: string;
  gradeName?: string;
  workEmail?: string;
  /** D-059: email pribadi (unik). */
  personalEmail?: string;
  /** Email pribadi turunan dari Email Address Form; digunakan untuk perlindungan duplikasi. */
  personalEmailFromForm?: boolean;
  phoneNumber?: string;
  emergencyPhone?: string;
  emergencyContactName?: string;
  emergencyContactRelationship?: string;
  gender?: Gender;
  exit?: { reason: "RESIGNATION" | "TERMINATION" | "OTHER"; date?: string };
  personal: {
    birthPlace?: string;
    birthDate?: string;
    originCity?: string;
    ptkpStatus?: PtkpStatus;
    maritalStatus?: ImportMaritalStatus;
    religion?: ImportReligion;
    ktpNumber?: string;
    npwpNumber?: string;
    kkNumber?: string;
    bpjsEmploymentNumber?: string;
    bpjsHealthNumber?: string;
    ktpAddress?: string;
    domicileAddress?: string;
    nickname?: string;
    nationality?: string;
    ethnicity?: string;
    bloodType?: string;
    drivingLicenseTypes?: DrivingLicenseType[];
    drivingLicenseNumber?: string;
    /** Nomor per jenis SIM ("A" → nomor). */
    drivingLicenseNumbers?: Partial<Record<DrivingLicenseType, string>>;
    emergencyContactAddress?: string;
    /** D-061: rincian alamat (teks isian Form) & kontak darurat ke-2. */
    domicileVillage?: string;
    domicileDistrict?: string;
    domicileCity?: string;
    domicileProvince?: string;
    ktpVillage?: string;
    ktpDistrict?: string;
    ktpCity?: string;
    ktpProvince?: string;
    emergencyContact2Name?: string;
    emergencyContact2Relationship?: string;
    emergencyContact2Phone?: string;
    emergencyContact2Address?: string;
  };
  /** D-059: anggota keluarga dari Formulir Data Karyawan (sensitif). */
  family?: ImportFamilyMember[];
  /** D-059: riwayat pendidikan 1–3 (Formulir Data Karyawan). */
  educations?: ImportEducation[];
  /** D-059: sertifikasi → Arsip › Pelatihan (bidang = nama sertifikasi). */
  certifications?: ImportCertification[];
  /** D-060: tautan file Google Drive → antrean lampiran (foto profil / dokumen). */
  attachments?: ImportAttachment[];
  bank: { bankName?: string; accountNumber?: string; accountHolder?: string };
  education?: { level: EducationLevel; schoolName: string | null };
  /**
   * KTR-D12: kolom kontrak (tahap, mulai/akhir, durasi, mulai PKWT 1, mulai/akhir percobaan) → tabel
   * kontrak di server. `permanentHint`/nomor offering: petunjuk saja, tidak disimpan.
   */
  contract: ImportContractColumns & { permanentHint?: boolean; offeringNumber?: string };
}

export interface ImportFamilyMember {
  /** Field asal (kolom nama) — untuk daftar perubahan di pratinjau. */
  source: ImportFieldKey;
  relationship: "SPOUSE" | "CHILD" | "FATHER" | "MOTHER" | "SIBLING";
  name: string;
  gender?: Gender;
  birthPlace?: string;
  birthDate?: string;
  education?: string;
  occupation?: string;
  ageAtEntry?: number;
  workAddress?: string;
  /** D-061: keterangan hubungan saudara (Kakak/Adik). */
  relationDetail?: string;
  /** D-064: usia/pekerjaan berisi "almarhum", "meninggal", … */
  isDeceased?: boolean;
}
export interface ImportEducation {
  source: ImportFieldKey;
  level?: EducationLevel;
  schoolName?: string;
  entryYear?: number;
  graduationYear?: number;
}
export interface ImportCertification {
  source: ImportFieldKey;
  key: string;
  name: string;
  number?: string;
  year?: number;
}

export interface ImportAttachment {
  source: ImportFieldKey;
  /** "PHOTO" atau kode jenis dokumen. */
  target: string;
  note: string;
  fileIds: string[];
  documentNumber?: string;
  certKey?: string;
}

// Masalah yang hanya peringatan (baris tetap diimpor tanpa field itu).
const WARNING_CODES = new Set([
  "BPJS_NOT_A_NUMBER",
  "UNKNOWN_RELIGION",
  "UNKNOWN_MARITAL_STATUS",
  "UNKNOWN_BLOOD_TYPE",
  "UNKNOWN_DRIVING_LICENSE",
  "FAMILY_NAME_REQUIRED",
  "INVALID_AGE",
  "INVALID_YEAR",
  "ENTRY_AFTER_GRADUATION",
  "UNKNOWN_EDUCATION_LEVEL",
  "INVALID_DRIVE_LINK",
  "TOO_MANY_FILES",
  "HOMEBASE_DATE_IGNORED",
  "READ_AS_NUMBER",
  "READ_AS_NUMBER_16",
  "ACCOUNT_LENGTH_UNUSUAL",
]);

/**
 * Baris tanpa identitas (nama & nomor induk kosong) = baris sisa formula/format → dilewati diam-diam,
 * bukan error (file kantor punya baris bernomor/berformula tanpa data karyawan).
 */
export function isBlankImportRow(raw: RawImportRow): boolean {
  const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  return empty(raw.employeeNumber) && empty(raw.fullName);
}

export function normalizeImportRow(raw: RawImportRow): {
  row: NormalizedImportRow;
  issues: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  const warn = (field: ImportFieldKey, code: string) =>
    issues.push({ field, code, severity: "WARNING" });
  const take = <T>(field: ImportFieldKey, result: Normalized<T>): T | undefined => {
    if (result === undefined) return undefined;
    if ("issue" in result) {
      issues.push({
        field,
        code: result.issue,
        severity: WARNING_CODES.has(result.issue) ? "WARNING" : "ERROR",
      });
      return undefined;
    }
    return result.value;
  };

  const row: NormalizedImportRow = { personal: {}, bank: {}, contract: {} };
  const set = <K extends keyof NormalizedImportRow>(
    key: K,
    value: NormalizedImportRow[K] | undefined,
  ) => {
    if (value !== undefined) row[key] = value;
  };

  set("employeeNumber", take("employeeNumber", parseEmployeeNumber(raw.employeeNumber)));
  set("fullName", take("fullName", parseText(raw.fullName, 150)));
  set("companyCode", take("companyCode", parseCompanyCode(raw.companyCode)));
  set("joinDate", take("joinDate", parseDate(raw.joinDate)));
  set("positionName", take("positionName", parseText(raw.positionName, 100)));
  set("departmentName", take("departmentName", parseText(raw.departmentName, 100)));
  set("divisionName", take("divisionName", parseText(raw.divisionName, 100)));
  set("workLocationName", take("workLocationName", parseText(raw.workLocationName, 100)));
  set("homebaseName", take("homebaseName", parseText(raw.homebaseName, 100)));
  const homebaseFrom = take("homebaseEffectiveFrom", parseDate(raw.homebaseEffectiveFrom));
  // EMP-D6: tanggal berlaku tanpa nama homebase tidak berarti apa-apa → diabaikan (peringatan).
  if (homebaseFrom && row.homebaseName) row.homebaseEffectiveFrom = homebaseFrom;
  else if (homebaseFrom)
    issues.push({
      field: "homebaseEffectiveFrom",
      code: "HOMEBASE_DATE_IGNORED",
      severity: "WARNING",
    });
  set("gradeName", take("gradeName", parseText(raw.gradeName, 50)));
  set("workEmail", take("workEmail", parseEmail(raw.workEmail)));
  const personalEmail = take("personalEmail", parseEmail(raw.personalEmail));
  if (personalEmail !== undefined) row.personalEmail = personalEmail;
  else if (cleanText(raw.personalEmail) === undefined) {
    const formEmail = parseEmail(raw.formAccountEmail);
    if (formEmail && !("issue" in formEmail)) {
      row.personalEmail = formEmail.value;
      row.personalEmailFromForm = true;
    }
  }
  set("phoneNumber", take("phoneNumber", parsePhone(raw.phoneNumber)));
  set("emergencyPhone", take("emergencyPhone", parsePhone(raw.emergencyPhone)));
  set(
    "emergencyContactName",
    take(
      "emergencyContactName",
      digitsOnly(raw.emergencyContactName) ? undefined : parseText(raw.emergencyContactName, 150),
    ),
  );
  set(
    "emergencyContactRelationship",
    take(
      "emergencyContactRelationship",
      zeroOnly(raw.emergencyContactRelationship)
        ? undefined
        : parseRelationText(raw.emergencyContactRelationship, 50),
    ),
  );
  set("gender", take("gender", parseGender(raw.gender)));

  const status = take("employmentStatusText", parseEmploymentStatus(raw.employmentStatusText));
  // Akhir kontrak berisi teks "Permanent" = petunjuk Karyawan Tetap (file kantor, kolom END OF DATE).
  const endText =
    typeof raw.contractEndDate === "string" ? raw.contractEndDate.trim().toLowerCase() : "";
  if (/permanen|permanent|tetap/.test(endText)) row.contract.permanentHint = true;
  else {
    const end = take("contractEndDate", parseDate(raw.contractEndDate));
    if (end) row.contract.endDate = end;
  }
  if (status) {
    row.category = status.category;
    if (status.contractSequence) row.contractSequence = status.contractSequence;
    if (status.durationMonths) row.durationMonths = status.durationMonths;
  } else if (row.contract.permanentHint) {
    row.category = "PERMANENT";
  }
  const dailyWage = take("dailyWage", parseDailyWage(raw.dailyWage));
  if (dailyWage !== undefined) row.contract.dailyWage = dailyWage;
  const stage = take("contractStage", parseContractStage(raw.contractStage));
  if (stage !== undefined) row.contract.stage = stage;
  const contractStart = take("contractStartDate", parseDate(raw.contractStartDate));
  if (contractStart) row.contract.startDate = contractStart;
  const duration = take(
    "contractDurationMonths",
    parseContractDuration(raw.contractDurationMonths),
  );
  if (duration !== undefined) row.contract.durationMonths = duration;
  const firstPkwt = take("pkwtFirstStartDate", parseDate(raw.pkwtFirstStartDate));
  if (firstPkwt) row.contract.firstPkwtStartDate = firstPkwt;
  const probationStart = take("probationStartDate", parseDate(raw.probationStartDate));
  if (probationStart) row.contract.probationStartDate = probationStart;
  const probationEnd = take("probationEndDate", parseDate(raw.probationEndDate));
  if (probationEnd) row.contract.probationEndDate = probationEnd;
  const offering = take("offeringNumber", parseText(raw.offeringNumber, 100));
  if (offering) row.contract.offeringNumber = offering;

  const p = row.personal;
  const numericWarning = (field: ImportFieldKey, value: unknown, sixteenDigits = false) => {
    if (typeof value === "number")
      warn(field, sixteenDigits ? "READ_AS_NUMBER_16" : "READ_AS_NUMBER");
  };
  const setP = <K extends keyof NormalizedImportRow["personal"]>(
    key: K,
    value: NormalizedImportRow["personal"][K] | undefined,
  ) => {
    if (value !== undefined) p[key] = value;
  };
  setP("birthPlace", take("birthPlace", parseText(raw.birthPlace, 100)));
  setP("birthDate", take("birthDate", parseDate(raw.birthDate)));
  setP("originCity", take("originCity", parseText(raw.originCity, 100)));
  setP("ptkpStatus", take("ptkpStatus", parsePtkp(raw.ptkpStatus)));
  setP("maritalStatus", take("maritalStatus", parseMaritalStatus(raw.maritalStatus)));
  if (!p.maritalStatus && p.ptkpStatus) p.maritalStatus = maritalFromPtkp(p.ptkpStatus);
  setP("religion", take("religion", parseReligion(raw.religion)));
  numericWarning("ktpNumber", raw.ktpNumber, true);
  numericWarning("npwpNumber", raw.npwpNumber, true);
  numericWarning("kkNumber", raw.kkNumber, true);
  numericWarning("bpjsEmploymentNumber", raw.bpjsEmploymentNumber);
  numericWarning("bpjsHealthNumber", raw.bpjsHealthNumber);
  // D-063: NIK KTP tidak valid tidak menggagalkan baris — NIK tidak disimpan + peringatan.
  const ktp = parseNik16(raw.ktpNumber);
  if (ktp && "issue" in ktp)
    issues.push({ field: "ktpNumber", code: "KTP_INVALID_SKIPPED", severity: "WARNING" });
  else setP("ktpNumber", ktp?.value);
  setP("npwpNumber", take("npwpNumber", parseNpwp(raw.npwpNumber)));
  setP("kkNumber", take("kkNumber", parseNik16(raw.kkNumber)));
  setP("bpjsEmploymentNumber", take("bpjsEmploymentNumber", parseBpjs(raw.bpjsEmploymentNumber)));
  setP("bpjsHealthNumber", take("bpjsHealthNumber", parseBpjs(raw.bpjsHealthNumber)));
  setP("ktpAddress", take("ktpAddress", parseText(raw.ktpAddress, 500)));
  setP("domicileAddress", take("domicileAddress", parseText(raw.domicileAddress, 500)));
  setP("nickname", take("nickname", parseOptionalText(raw.nickname, 50)));
  setP("nationality", take("nationality", parseNationality(raw.nationality)));
  const ethnicity = take("ethnicity", parseOptionalText(raw.ethnicity, 50));
  if (ethnicity) p.ethnicity = tidyCase(ethnicity);
  setP("bloodType", take("bloodType", parseBloodTypeCell(raw.bloodType)));
  const licenses = parseDrivingLicenseCell(raw.drivingLicenseTypes);
  if (licenses) {
    if (licenses.types.length > 0) p.drivingLicenseTypes = licenses.types;
    if (licenses.unknown)
      issues.push({
        field: "drivingLicenseTypes",
        code: "UNKNOWN_DRIVING_LICENSE",
        severity: "WARNING",
      });
  }
  setP(
    "drivingLicenseNumber",
    take("drivingLicenseNumber", parseOptionalText(raw.drivingLicenseNumber, 30)),
  );

  const bankName = take("bankName", parseBankName(raw.bankName));
  if (bankName) row.bank.bankName = bankName;
  numericWarning("bankAccountNumber", raw.bankAccountNumber);
  const account = take("bankAccountNumber", parseAccountNumber(raw.bankAccountNumber));
  if (account) row.bank.accountNumber = account;
  const lengthWarning = accountLengthWarning(bankName, row.bank.accountNumber);
  if (lengthWarning) warn("bankAccountNumber", "ACCOUNT_LENGTH_UNUSUAL");
  const holder = take("bankAccountHolder", parseText(raw.bankAccountHolder, 150));
  if (holder) row.bank.accountHolder = holder;
  if (row.bank.accountNumber && !row.bank.bankName) {
    issues.push({ field: "bankName", code: "BANK_NAME_REQUIRED", severity: "ERROR" });
  }

  const education = take("educationText", parseEducation(raw.educationText));
  if (education) row.education = education;

  // ── D-059: bagian berulang Formulir Data Karyawan ──────────────────────────────────────────
  const text = (key: ImportFieldKey, max: number) => take(key, parseOptionalText(raw[key], max));
  const freeText = (key: ImportFieldKey, max: number) =>
    take(key, zeroOnly(raw[key]) ? undefined : parseOptionalText(raw[key], max));
  const age = (key: ImportFieldKey) => {
    const t = cleanText(raw[key]);
    if (!t) return undefined;
    const n = Number(/^\d{1,3}/.exec(t)?.[0] ?? Number.NaN);
    if (Number.isInteger(n) && n >= 0 && n <= 130) return n;
    warn(key, "INVALID_AGE");
    return undefined;
  };
  const year = (key: ImportFieldKey) => {
    const t = cleanText(raw[key]);
    if (!t) return undefined;
    const n = Number(t);
    if (Number.isInteger(n) && n >= 1940 && n <= 2100) return n;
    warn(key, "INVALID_YEAR");
    return undefined;
  };
  const date = (key: ImportFieldKey) => {
    const r = parseDate(raw[key]);
    if (r && "issue" in r) {
      warn(key, r.issue);
      return undefined;
    }
    return r?.value;
  };
  const family: ImportFamilyMember[] = [];
  const member = (
    relationship: ImportFamilyMember["relationship"],
    keys: Partial<Record<keyof Omit<ImportFamilyMember, "relationship">, ImportFieldKey>>,
  ) => {
    const nameKey = keys.name as ImportFieldKey;
    const parsedName = text(nameKey, 150);
    const name = parsedName && digitsOnly(parsedName) ? undefined : parsedName;
    const entry: Partial<ImportFamilyMember> = {};
    if (keys.gender) {
      const g = cleanText(raw[keys.gender]) ? parseGender(raw[keys.gender]) : undefined;
      if (g && "value" in g) entry.gender = g.value;
    }
    if (keys.birthPlace) entry.birthPlace = freeText(keys.birthPlace, 100);
    if (keys.birthDate) entry.birthDate = date(keys.birthDate);
    if (keys.education) entry.education = freeText(keys.education, 50);
    // D-064: "Almarhum" di pekerjaan / "Sudah meninggal dunia" di usia → tanda almarhum, bukan isian.
    const deceased = [keys.occupation, keys.ageAtEntry].some((k) => k && isDeceasedText(raw[k]));
    if (deceased) entry.isDeceased = true;
    if (keys.occupation && !isDeceasedText(raw[keys.occupation]))
      entry.occupation = take(
        keys.occupation,
        zeroOnly(raw[keys.occupation]) ? undefined : parseOccupationText(raw[keys.occupation], 100),
      );
    if (keys.ageAtEntry && !isDeceasedText(raw[keys.ageAtEntry]))
      entry.ageAtEntry = age(keys.ageAtEntry);
    if (keys.workAddress) entry.workAddress = freeText(keys.workAddress, 500);
    if (keys.relationDetail) entry.relationDetail = freeText(keys.relationDetail, 30);
    const filled = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined));
    if (name) family.push({ source: nameKey, relationship, name, ...filled });
    else if (Object.keys(filled).length > 0) warn(nameKey, "FAMILY_NAME_REQUIRED");
  };
  member("SPOUSE", {
    name: "spouseName",
    gender: "spouseGender",
    occupation: "spouseOccupation",
    workAddress: "spouseWorkAddress",
    birthPlace: "spouseBirthPlace",
    birthDate: "spouseBirthDate",
  });
  for (const n of FAMILY_SLOTS)
    member("CHILD", {
      name: `child${n}Name`,
      gender: `child${n}Gender`,
      birthPlace: `child${n}BirthPlace`,
      birthDate: `child${n}BirthDate`,
      education: `child${n}Education`,
      occupation: `child${n}Occupation`,
    });
  for (const [rel, who] of [
    ["FATHER", "father"],
    ["MOTHER", "mother"],
  ] as const)
    member(rel, {
      name: `${who}Name`,
      ageAtEntry: `${who}Age`,
      education: `${who}Education`,
      occupation: `${who}Occupation`,
    });
  for (const n of FAMILY_SLOTS)
    member("SIBLING", {
      name: `sibling${n}Name`,
      ageAtEntry: `sibling${n}Age`,
      education: `sibling${n}Education`,
      occupation: `sibling${n}Occupation`,
      relationDetail: `sibling${n}Relation`,
    });
  if (family.length > 0) row.family = family;

  const educations: ImportEducation[] = [];
  for (const n of EDUCATION_SLOTS) {
    const entry: ImportEducation = { source: `education${n}Level` };
    const levelText = cleanText(raw[`education${n}Level`]);
    if (levelText) {
      const parsed = parseEducation(levelText);
      if (parsed && "value" in parsed) entry.level = parsed.value.level;
      else warn(`education${n}Level`, "UNKNOWN_EDUCATION_LEVEL");
    }
    const school = text(`education${n}School`, 150);
    if (school) entry.schoolName = school;
    const graduation = year(`education${n}GraduationYear`);
    const entryYear = year(`education${n}EntryYear`);
    if (graduation !== undefined) entry.graduationYear = graduation;
    if (entryYear !== undefined) {
      if (graduation !== undefined && entryYear > graduation)
        warn(`education${n}EntryYear`, "ENTRY_AFTER_GRADUATION");
      else entry.entryYear = entryYear;
    }
    if (entry.level || entry.schoolName) educations.push(entry);
  }
  if (educations.length > 0) row.educations = educations;

  const certifications: ImportCertification[] = [];
  for (const c of CERTIFICATIONS) {
    const number = text(`cert${c.key}Number`, 60);
    const certYear = year(`cert${c.key}Year`);
    // Sertifikasi yang hanya diunggah filenya (tanpa nomor/tahun) tetap tercatat di Pelatihan.
    const file = driveFileIds(raw[`attachCert${c.key}`]).length > 0;
    if (number || certYear !== undefined || file)
      certifications.push({
        source: `cert${c.key}Number`,
        key: c.key,
        name: c.name,
        ...(number ? { number } : {}),
        ...(certYear !== undefined ? { year: certYear } : {}),
      });
  }
  if (certifications.length > 0) row.certifications = certifications;

  const attachments: ImportAttachment[] = [];
  for (const key of ATTACHMENT_FIELD_KEYS) {
    const value = cleanText(raw[key]);
    if (!value) continue;
    const fileIds = driveFileIds(value);
    if (fileIds.length === 0) {
      warn(key, "INVALID_DRIVE_LINK");
      continue;
    }
    if (fileIds.length > ATTACHMENT_MAX_FILES) {
      warn(key, "TOO_MANY_FILES");
      continue;
    }
    const spec = ATTACHMENT_SPECS[key];
    // D-061: file SIM A/C membawa nomor SIM jenisnya sebagai nomor dokumen.
    const simType = { attachSimA: "A", attachSimC: "C" }[key as string];
    const documentNumber = spec.certKey
      ? certifications.find((c) => c.key === spec.certKey)?.number
      : simType
        ? cleanText(raw[`simNumber${simType}` as ImportFieldKey])?.slice(0, 60)
        : undefined;
    attachments.push({
      source: key,
      target: spec.target,
      note: spec.note,
      fileIds,
      ...(documentNumber ? { documentNumber } : {}),
      ...(spec.certKey ? { certKey: spec.certKey } : {}),
    });
  }
  if (attachments.length > 0) row.attachments = attachments;

  setP("emergencyContactAddress", freeText("emergencyContactAddress", 500));
  for (const prefix of ["domicile", "ktp"] as const)
    for (const attr of ["Village", "District", "City", "Province"] as const)
      setP(`${prefix}${attr}`, text(`${prefix}${attr}`, 100));
  setP(
    "emergencyContact2Name",
    digitsOnly(raw.emergency2Name) ? undefined : text("emergency2Name", 150),
  );
  setP(
    "emergencyContact2Relationship",
    take(
      "emergency2Relationship",
      zeroOnly(raw.emergency2Relationship)
        ? undefined
        : parseRelationText(raw.emergency2Relationship, 50),
    ),
  );
  setP("emergencyContact2Phone", take("emergency2Phone", parsePhone(raw.emergency2Phone)));
  setP("emergencyContact2Address", freeText("emergency2Address", 500));
  const simNumbers: Partial<Record<DrivingLicenseType, string>> = {};
  for (const type of DRIVING_LICENSE_TYPES) {
    const number = text(`simNumber${type}`, 30);
    if (number) simNumbers[type] = number;
  }
  if (Object.keys(simNumbers).length > 0) {
    p.drivingLicenseNumbers = simNumbers;
    p.drivingLicenseNumber ??= Object.values(simNumbers)[0];
  }

  const exit = take("exitMarker", parseExitMarker(raw.exitMarker));
  const exitDate = take("exitDate", parseDate(raw.exitDate));
  if (exit) row.exit = exitDate ? { reason: exit, date: exitDate } : { reason: exit };
  else if (exitDate) row.exit = { reason: "RESIGNATION", date: exitDate };

  // D-063: kunci baris = NIP, atau NIK KTP bila NIP belum ada; tanpa keduanya import ulang bisa
  // menggandakan karyawan. Nama & data kerja lain wajib hanya untuk karyawan BARU (diperiksa server):
  // pada UPSERT sel kosong berarti "tidak diubah".
  if (!row.employeeNumber && !p.ktpNumber && !issues.some((i) => i.field === "employeeNumber"))
    issues.push({ field: "employeeNumber", code: "NO_IDENTITY", severity: "ERROR" });
  if (row.exit && !row.exit.date)
    issues.push({ field: "exitDate", code: "EXIT_DATE_REQUIRED", severity: "ERROR" });

  return { row, issues };
}

/** Pesan Indonesia untuk kode masalah (dipakai web & laporan baris gagal). */
export const IMPORT_ISSUE_MESSAGES: Record<string, string> = {
  REQUIRED: "Belum diisi — kolom ini wajib",
  NO_IDENTITY:
    "Belum ada NIP maupun No. KTP (16 angka) yang benar. Isi salah satunya supaya karyawan ini dikenali saat import berikutnya",
  KTP_INVALID_SKIPPED:
    "No. KTP harus 16 angka — tidak disimpan; perbaiki nanti lewat Ubah data karyawan",
  INVALID_DATE: "Tanggal tidak terbaca. Tulis seperti 31/01/2025",
  INVALID_LENGTH_16: "Harus 16 angka. Contoh No. KTP: 6271011205800001",
  INVALID_NPWP: "NPWP harus 15 atau 16 angka. Contoh: 09.901.901.1-017.000",
  BPJS_NOT_A_NUMBER: "Tidak berisi nomor BPJS (kolom ini dilewati)",
  INVALID_PHONE: "Bukan nomor HP. Contoh yang benar: 0812 3456 7890",
  INVALID_EMAIL: "Alamat email tidak lengkap. Contoh: nama@gmail.com",
  UNKNOWN_GENDER: "Jenis kelamin tidak dikenali. Tulis Laki-laki atau Perempuan",
  UNKNOWN_RELIGION: "Agama tidak dikenali (dilewati)",
  UNKNOWN_MARITAL_STATUS: "Status pernikahan tidak dikenali (dilewati)",
  UNKNOWN_BLOOD_TYPE: "Golongan darah tidak dikenali, tulis A, B, AB, atau O (kolom ini dilewati)",
  UNKNOWN_DRIVING_LICENSE: "Sebagian jenis SIM tidak dikenali (dilewati)",
  FAMILY_NAME_REQUIRED: "Data anggota keluarga tanpa nama (dilewati)",
  INVALID_AGE: "Usia tidak dikenali (dilewati)",
  INVALID_YEAR: "Tahun tidak terbaca, tulis 4 angka seperti 2015 (kolom ini dilewati)",
  ENTRY_AFTER_GRADUATION: "Tahun masuk setelah tahun lulus (tahun masuk dilewati)",
  UNKNOWN_EDUCATION_LEVEL: "Jenjang pendidikan tidak dikenali (dilewati)",
  INVALID_DRIVE_LINK: "Bukan tautan Google Drive (lampiran dilewati)",
  TOO_MANY_FILES: "Lebih dari 10 file dalam satu kolom (lampiran dilewati)",
  DUPLICATE_PERSONAL_EMAIL_IN_FILE: "Email pribadi yang sama dipakai lebih dari satu baris di file",
  PERSONAL_EMAIL_TAKEN: "Email pribadi sudah dipakai karyawan lain",
  FORM_EMAIL_FALLBACK_DUPLICATE:
    "Email akun Form ini dipakai di beberapa baris, jadi tidak dipakai sebagai email pribadi",
  FORM_EMAIL_FALLBACK_TAKEN:
    "Email akun Form ini sudah dipakai karyawan lain, jadi tidak dipakai sebagai email pribadi",
  PERSONAL_EMAIL_PROTECTED_ACCOUNT:
    "Email pribadi milik akun admin (Super Admin/HR) hanya bisa diubah Super Admin",
  UNKNOWN_PTKP: "Status pajak (PTKP) tidak dikenali. Pilih salah satu: TK/0–TK/3 atau K/0–K/3",
  UNKNOWN_EMPLOYMENT_STATUS:
    "Status karyawan tidak dikenali. Pilih status yang ada (mis. PKWT, Karyawan Tetap)",
  INVALID_COMPANY_CODE: "Kode PT tidak dikenali. Tulis kode PT seperti ACP",
  INVALID_EMPLOYEE_NUMBER:
    "NIP hanya boleh berisi huruf, angka, titik (.), garis miring (/), dan tanda hubung (-)",
  INVALID_ACCOUNT_NUMBER: "No. rekening harus 6–20 angka",
  BANK_NAME_REQUIRED: "Nama bank wajib bila nomor rekening diisi",
  READ_AS_NUMBER:
    "Terbaca sebagai angka di Excel; angka 0 di depan mungkin hilang. Ubah kolom ke Teks lalu unggah ulang.",
  READ_AS_NUMBER_16:
    "Terbaca sebagai angka di Excel; Excel hanya menyimpan 15 digit, jadi digit terakhir mungkin sudah berubah. Ubah kolom ke Teks, ketik ulang nomornya, lalu unggah ulang.",
  ACCOUNT_LENGTH_UNUSUAL: ACCOUNT_LENGTH_UNUSUAL_MESSAGE,
  TOO_LONG: "Isinya terlalu panjang; persingkat",
  EXIT_DATE_REQUIRED: "Tanggal keluar wajib untuk karyawan resign",
  DUPLICATE_IN_FILE: "NIP yang sama dipakai lebih dari satu baris di file",
  DUPLICATE_KTP_IN_FILE: "No. KTP yang sama dipakai lebih dari satu baris di file",
  DUPLICATE_EMAIL_IN_FILE: "Email yang sama dipakai lebih dari satu baris di file",
  EXISTS_SKIPPED: "Sudah ada di sistem (mode tambah saja: dilewati)",
  COMPANY_REQUIRED: "PT belum dipilih",
  COMPANY_UNKNOWN: "PT ini belum terdaftar di HRIS",
  COMPANY_OUT_OF_SCOPE: "PT ini bukan PT yang Anda kelola",
  // D-062: "baru" = belum ada di sistem (karyawan lama yang baru didata juga), bukan rekrutan baru.
  CATEGORY_REQUIRED: "Karyawan baru belum punya status karyawan (mis. PKWT, Karyawan Tetap)",
  STATUS_NOT_CONFIGURED:
    "Status karyawan ini belum disiapkan di HRIS; minta Super Admin menambahkannya",
  STATUS_INVALID: "Status kepegawaian yang dipilih tidak ditemukan atau sudah diarsipkan",
  JOIN_DATE_REQUIRED: "Karyawan baru wajib punya tanggal masuk",
  POSITION_REQUIRED: "Karyawan baru wajib punya jabatan dan departemen",
  MASTER_ARCHIVED:
    "Nilai ini sudah diarsipkan di HRIS; pakai nilai lain atau minta Super Admin memulihkannya",
  KTP_TAKEN: "No. KTP ini sudah dipakai karyawan lain",
  EMAIL_TAKEN: "Email ini sudah dipakai karyawan lain",
  EXISTING_OUT_OF_SCOPE: "Karyawan ini terdaftar di PT yang bukan Anda kelola",
  // EMP-D13: magang dipisah dari import karyawan aktif (dua arah).
  USE_INTERN_IMPORT: "Gunakan Import Data Magang",
  NOT_INTERN: "Karyawan ini bukan peserta magang; gunakan Import Data Karyawan",
  ONBOARDING_IN_PROGRESS:
    "NIP ini milik calon yang sedang onboarding (dikelola di menu Penerimaan Karyawan Baru)",
  SENSITIVE_OWN_ROW: "Data sensitif milik akun Anda sendiri tidak diubah lewat import",
  EXIT_BEFORE_JOIN: "Tanggal keluar sebelum tanggal masuk",
  EXIT_FUTURE_DATE: "Tanggal keluar tidak boleh di masa depan",
  // D-064: kolom Departemen/Divisi → unit organisasi (dipilih di langkah Lengkapi data, IMP-D5).
  UNIT_UNMATCHED:
    "Departemen/divisi ini mirip yang sudah ada (salah ketik/singkatan?) — pilih di langkah Lengkapi data",
  UNIT_INVALID:
    "Departemen/divisi yang dipilih sudah tidak bisa dipakai — pilih ulang di langkah Lengkapi data",
  UNIT_NOT_IN_LINE:
    "Divisi dan departemen ini tidak berurutan di Struktur Organisasi — karyawan ditempatkan di bagian paling bawah",
  // IMP-D3: status keluar di file menonaktifkan karyawan yang cocok & masih aktif.
  EXIT_ALREADY_INACTIVE: "Karyawan sudah nonaktif; status keluar tidak diubah",
  EXIT_OWN_ACCOUNT: "Tidak bisa menonaktifkan akun sendiri lewat import",
  EXIT_FORBIDDEN: "Anda tidak berwenang menonaktifkan karyawan ini",
  // IAM-D6: karyawan yang menjadi Outsourcing/Vendor tidak punya akses aplikasi.
  STATUS_EXTERNAL_ACCOUNT_DISABLED:
    "Menjadi Outsourcing/Vendor: akun login karyawan ini akan dinonaktifkan",
  STATUS_EXTERNAL_PROTECTED_ACCOUNT:
    "Tidak bisa diubah ke Outsourcing/Vendor: karyawan ini punya akun Super Admin/HR yang tidak boleh dinonaktifkan lewat import. Nonaktifkan akunnya di menu Akun dulu",
  // IMP-D1: melengkapi pemegang bagan bernomor sementara ASLI-.
  CHART_HOLDER_CHOICE_REQUIRED:
    "Namanya mirip orang di Struktur Organisasi yang belum lengkap datanya — pilih: orang yang sama, atau karyawan baru",
  CHART_HOLDER_TAKEN: "Pemegang bagan ini sudah dipilih baris lain",
  CHART_HOLDER_INVALID:
    "Pemegang bagan yang dipilih tidak ditemukan, sudah dilengkapi, atau di luar cakupan — pilih ulang",
  CHART_HOLDER_OTHER_COMPANY: "Pemegang bagan yang dipilih ada di perusahaan lain",
  // EMP-D6: homebase (Point of Hire).
  HOMEBASE_FUTURE_DATE: "Tanggal berlaku homebase tidak boleh di masa depan",
  HOMEBASE_DATE_IGNORED: "Tanggal berlaku homebase tanpa nama homebase (diabaikan)",
  // ORG-D8: kode level HR (kolom Level/Grade) — level karyawan tetap ikut jabatan.
  HR_LEVEL_SUB_LEVEL:
    "Kode HR punya sub-level (mis. 3A) — dimasukkan ke level angkanya dan ditandai",
  HR_LEVEL_AMBIGUOUS: "Kode HR 1 tanpa A/B — level jabatan tidak diisi, kode ditandai",
  HR_LEVEL_UNKNOWN: "Kode HR tidak dikenal sebagai level — hanya disimpan sebagai penanda",
  HR_LEVEL_MISMATCH: "Level di file berbeda dengan level jabatan — level tetap ikut jabatan",
  HR_LEVEL_FILL: "Jabatan belum ber-level — level jabatan diisi dari file",
  HR_LEVEL_CONFLICT:
    "Baris lain memberi level berbeda untuk jabatan yang sama — level jabatan tidak diisi",
  // KTR-D12 (K3): kolom kontrak (aturan sama dengan aksi kontrak di tab Kepegawaian).
  UNKNOWN_CONTRACT_STAGE: "Tahap PKWT tidak dikenali. Tulis 1, 2, atau 3 (boleh I, II, III)",
  INVALID_CONTRACT_DURATION: "Durasi kontrak tidak terbaca. Tulis jumlah bulan, mis. 6 atau 12",
  INVALID_DAILY_WAGE:
    "Upah harian harus angka positif maksimal Rp 100.000.000 dengan paling banyak 2 desimal",
  DAILY_WAGE_IGNORED: "Upah harian diabaikan: hanya untuk THL aktif",
  DAILY_WAGE_NO_PERMISSION: "Upah harian diabaikan: memerlukan izin biaya tenaga kerja",
  DAILY_WAGE_BEFORE_JOIN: "Tanggal berlaku upah harian tidak boleh sebelum tanggal masuk",
  CONTRACT_FIELDS_IGNORED:
    "Status karyawan ini bukan PKWT atau masa percobaan — kolom kontrak diabaikan",
  CONTRACT_INCOMPLETE:
    "Data kontrak belum lengkap (perlu tanggal mulai dan tanggal akhir atau durasi) — kontrak tidak diisi",
  CONTRACT_NO_PERMISSION:
    "Akun Anda belum punya izin kelola kontrak di PT ini — kolom kontrak diabaikan",
  CONTRACT_INACTIVE_IGNORED: "Karyawan nonaktif/keluar — kolom kontrak diabaikan",
  // KTR-D4 (K3): import bukan jalan pintas pindah status ke/dari PKWT / Karyawan Percobaan.
  STATUS_CONTRACT_CATEGORY:
    "Perubahan status ke/dari PKWT atau Karyawan Percobaan tidak bisa lewat import. Pakai Ubah Status (isi kontrak) atau aksi di tab Kepegawaian",
  CONTRACT_STAGE_MISMATCH:
    "Tahap kontrak di file berbeda dengan kontrak aktif. Ubah tahap lewat tab Kepegawaian",
  CONTRACT_INVALID_DATE: "Tanggal kontrak tidak valid",
  CONTRACT_END_BEFORE_START: "Tanggal akhir kontrak tidak boleh sebelum tanggal mulai",
  CONTRACT_STAGE_INVALID:
    "Tahap PKWT harus 1–3. Batas PKWT tercapai: jadikan Karyawan Tetap atau akhiri kontrak",
  CONTRACT_PKWT1_TOO_LONG: "PKWT 1 maksimal 2 tahun",
  CONTRACT_PKWT_EXTENSION_TOO_LONG: "PKWT 2/3 maksimal 1 tahun",
  CONTRACT_FIRST_PKWT_AFTER_START: "Tanggal mulai PKWT 1 tidak boleh setelah tahap ini",
  CONTRACT_PKWT_TOTAL_TOO_LONG: "Total masa PKWT maksimal 4 tahun sejak mulai PKWT 1",
  CONTRACT_STAGE_ORDER: "Tahap PKWT harus berurutan",
  CONTRACT_PROBATION_TOO_LONG: "Masa percobaan maksimal 3 bulan",
  CONTRACT_OVERLAP: "Tanggal kontrak tumpang tindih dengan tahap sebelumnya",
  CONTRACT_GAP: "Ada jeda antar-tahap: tanggal mulai bukan H+1 dari akhir tahap sebelumnya",
  CONTRACT_BEFORE_JOIN: "Tanggal mulai kontrak tidak boleh sebelum tanggal masuk",
  CONTRACT_FIRST_PKWT_REQUIRED:
    "PKWT 2/3 tanpa kontrak sebelumnya wajib mengisi kolom Mulai PKWT 1",
  CONTRACT_FIRST_PKWT_MISMATCH: "Mulai PKWT 1 harus sama dengan tanggal mulai tahap 1",
  CONTRACT_RULE: "Data kontrak tidak memenuhi aturan tahap kontrak",
  CHART_POSITION_KEPT:
    "Jabatan di file berbeda dari jabatan pos bagan — jabatan pos dipertahankan (ubah lewat bagan)",
};
