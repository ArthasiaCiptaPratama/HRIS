import { createHash } from "node:crypto";
import {
  chartHolderMatch,
  fieldPermission,
  IMPORT_FIELD_KEYS,
  type ImportAttachment,
  type ImportCertification,
  type ImportEducation,
  type ImportFamilyMember,
  type ImportFieldKey,
  isBlankImportRow,
  isExternalCategory,
  maritalFromPtkp,
  type NormalizedImportRow,
  normalizeImportRow,
  type PositionLevel,
  parseHrLevelCode,
  type ImportRowIssue as SharedImportRowIssue,
  unitKey,
} from "@hris/shared";
import { isHeadOfficeRestricted, isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import { ConflictError, ForbiddenError, NotFoundError } from "../../core/errors.ts";
import { releasePendingManagerSteps } from "../approval/index.ts";
import { canAccessDailyWage } from "../contract/index.ts";
import { deactivateAccountOfEmployee, getAccountLinksForEmployees } from "../iam/index.ts";
import {
  archivedMasterIndex,
  createMissingMasterData,
  fillEmptyPositionLevels,
  getMasterLookup,
  listOrgPosts,
  type MasterDataNames,
  type MasterLookup,
  masterIndex,
  masterKey,
  missingMasterData,
  positionKey,
} from "../organization/index.ts";
import * as policy from "./employee.policy.ts";
import * as repository from "./employee.repository.ts";
import { type RequestContext, todayInJakarta } from "./employee.service.ts";
import * as importRepo from "./employee-import.repository.ts";
import {
  type CommitBody,
  type ImportBody,
  type ImportJobDto,
  type ImportPreview,
  type UnitChoice,
  unitChoicesSchema,
} from "./employee-import.schema.ts";
import {
  type ContractPlan,
  contractPreview,
  planImportContracts,
  writeImportContract,
} from "./employee-import-contracts.ts";
import {
  type DailyWagePlan,
  planImportDailyWages,
  writeImportDailyWage,
} from "./employee-import-daily-wage.ts";
import { importTargetsStale, targetStatusesStale } from "./employee-import-population.ts";
import { newUnitSpecs, resolveUnits } from "./employee-import-units.ts";
import { assertNotActiveExternal } from "./external-worker-guard.ts";
import {
  diffSnapshots,
  type FieldChange,
  fieldSnapshot,
  recordFieldChanges,
} from "./field-change.ts";
import { initialEffectiveFrom, writeInitialHomebase } from "./homebase-history.ts";
import { syncPostManagers } from "./org-post-assignment.ts";

// D-042: import karyawan. `analyze` dipakai pratinjau & simpan (sumber kebenaran di server).
// Aturan: cakupan PT (D-040), grant untuk kolom sensitif (§4.2), master data baru boleh ditambah,
// baris resign → nonaktif, sel kosong tidak menimpa (UPSERT), baris error tidak diimpor.

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const toIso = (date: Date | null | undefined) =>
  date ? date.toISOString().slice(0, 10) : undefined;

type ImportRowIssue = SharedImportRowIssue & { message?: string };

type Action = "CREATE" | "UPDATE" | "SKIP" | "ERROR";

interface RowPlan {
  sourceRow: number;
  action: Action;
  row: NormalizedImportRow;
  issues: ImportRowIssue[];
  changes: ImportFieldKey[];
  /** IMP-D2 (mode FILL_EMPTY): field yang sudah berisi di sistem & berbeda dengan file → tidak ditulis. */
  kept?: ImportFieldKey[];
  /** IMP-D2: mode "Isi yang kosong saja" (karyawan yang cocok hanya diisi field yang masih kosong). */
  fillEmpty?: boolean;
  existing?: importRepo.ExistingEmployee;
  companyId?: string;
  companySource?: "FILE" | "ROW" | "DEFAULT" | "EXISTING";
  statusId?: string;
  /** Departemen untuk jabatan (dari file atau departemen jabatan saat ini). */
  departmentName?: string;
  /** D-059: keluarga/pendidikan/sertifikasi dari file yang belum ada di karyawan (ditambahkan). */
  repeated?: RepeatedRows;
  /** IMP-D1: baris tidak cocok lewat NIP/NIK → saran & pilihan pemegang bagan ASLI-. */
  chartHolder?: { candidates: { id: string; match: "NAME" | "INITIALS" }[]; choice: string | null };
  /** IMP-D1: true = baris ini melengkapi pemegang bagan (existing = karyawan ASLI- terpilih). */
  mergeChartHolder?: boolean;
  /** IMP-D3: karyawan yang cocok & masih aktif dinonaktifkan dari kolom Keterangan/Tgl keluar. */
  deactivate?: { reason: "RESIGNATION" | "TERMINATION" | "OTHER"; date: string };
  /** KTR-D12: kontrak yang dibuat/dikoreksi/dibiarkan dari kolom kontrak. */
  contract?: ContractPlan;
  dailyWage?: DailyWagePlan;
}

interface RepeatedRows {
  family: ImportFamilyMember[];
  educations: ImportEducation[];
  certifications: ImportCertification[];
}

const textKey = (v: string | null | undefined) =>
  (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * D-059: impor ulang = tambah yang belum ada (tidak menghapus/menimpa). Cocok bila keluarga: hubungan +
 * nama; pendidikan: jenjang + sekolah; sertifikasi: nama = bidang pelatihan.
 */
function missingRepeated(row: NormalizedImportRow, e?: importRepo.ExistingEmployee): RepeatedRows {
  const family = e?.familyMembers ?? [];
  const educations = e?.educations ?? [];
  const trainings = e?.trainings ?? [];
  return {
    family: (row.family ?? []).filter(
      (m) =>
        !family.some(
          (f) => f.relationship === m.relationship && textKey(f.name) === textKey(m.name),
        ),
    ),
    educations: (row.educations ?? []).filter(
      (ed) =>
        !educations.some(
          (x) =>
            (ed.level === undefined || x.level === ed.level) &&
            masterKey(x.schoolName) === masterKey(ed.schoolName ?? ed.level ?? ""),
        ),
    ),
    certifications: (row.certifications ?? []).filter(
      (c) => !trainings.some((t) => textKey(t.trainingField) === textKey(c.name)),
    ),
  };
}

async function writeRepeated(
  tx: Parameters<typeof importRepo.createEducation>[0],
  employeeId: string,
  r: RepeatedRows,
) {
  for (const { source: _source, birthDate, ...m } of r.family)
    await importRepo.createFamilyMember(tx, {
      employeeId,
      ...m,
      ...(birthDate ? { birthDate: toDate(birthDate) } : {}),
    });
  for (const ed of r.educations)
    await importRepo.createEducation(tx, {
      employeeId,
      level: ed.level ?? null,
      schoolName: ed.schoolName ?? (ed.level as string),
      entryYear: ed.entryYear ?? null,
      graduationYear: ed.graduationYear ?? null,
    });
  for (const c of r.certifications)
    await importRepo.createTraining(tx, {
      employeeId,
      trainingField: c.name,
      trainingYear: c.year ?? null,
      certificateNumber: c.number ?? null,
    });
}

/**
 * D-060: lampiran baris ini yang masuk antrean — baris error dan baris yang dilewati karena mode
 * "hanya tambah baru" (karyawan sudah ada) tidak ikut; baris tanpa perubahan data tetap ikut.
 */
function queuedAttachments(plan: RowPlan): ImportAttachment[] {
  if (plan.action === "ERROR" || plan.issues.some((i) => i.code === "EXISTS_SKIPPED")) return [];
  return plan.row.attachments ?? [];
}

interface Analysis {
  preview: ImportPreview;
  plans: RowPlan[];
  lookup: MasterLookup;
  missing: MasterDataNames;
  writePersonal: boolean;
  writeBank: boolean;
}

const PERSONAL_KEYS = [
  "birthPlace",
  "birthDate",
  "originCity",
  "ptkpStatus",
  "maritalStatus",
  "religion",
  "ktpNumber",
  "npwpNumber",
  "kkNumber",
  "bpjsEmploymentNumber",
  "bpjsHealthNumber",
  "ktpAddress",
  "domicileAddress",
  // D-059: field Formulir Data Karyawan.
  "nickname",
  "nationality",
  "ethnicity",
  "bloodType",
  "drivingLicenseTypes",
  "drivingLicenseNumber",
  "drivingLicenseNumbers",
  "emergencyContactAddress",
  // D-061: rincian alamat & kontak darurat ke-2.
  "domicileVillage",
  "domicileDistrict",
  "domicileCity",
  "domicileProvince",
  "ktpVillage",
  "ktpDistrict",
  "ktpCity",
  "ktpProvince",
  "emergencyContact2Name",
  "emergencyContact2Relationship",
  "emergencyContact2Phone",
  "emergencyContact2Address",
] as const;
// Kunci data pribadi → field import (untuk daftar perubahan). maritalStatus bisa turunan PTKP.
const PERSONAL_FIELD: Record<(typeof PERSONAL_KEYS)[number], ImportFieldKey> = {
  birthPlace: "birthPlace",
  birthDate: "birthDate",
  originCity: "originCity",
  ptkpStatus: "ptkpStatus",
  maritalStatus: "maritalStatus",
  religion: "religion",
  ktpNumber: "ktpNumber",
  npwpNumber: "npwpNumber",
  kkNumber: "kkNumber",
  bpjsEmploymentNumber: "bpjsEmploymentNumber",
  bpjsHealthNumber: "bpjsHealthNumber",
  ktpAddress: "ktpAddress",
  domicileAddress: "domicileAddress",
  nickname: "nickname",
  nationality: "nationality",
  ethnicity: "ethnicity",
  bloodType: "bloodType",
  drivingLicenseTypes: "drivingLicenseTypes",
  drivingLicenseNumber: "drivingLicenseNumber",
  drivingLicenseNumbers: "drivingLicenseNumber",
  emergencyContactAddress: "emergencyContactAddress",
  domicileVillage: "domicileVillage",
  domicileDistrict: "domicileDistrict",
  domicileCity: "domicileCity",
  domicileProvince: "domicileProvince",
  ktpVillage: "ktpVillage",
  ktpDistrict: "ktpDistrict",
  ktpCity: "ktpCity",
  ktpProvince: "ktpProvince",
  emergencyContact2Name: "emergency2Name",
  emergencyContact2Relationship: "emergency2Relationship",
  emergencyContact2Phone: "emergency2Phone",
  emergencyContact2Address: "emergency2Address",
};

const EXIT_REASON = {
  RESIGNATION: "RESIGNATION",
  TERMINATION: "TERMINATION",
  OTHER: "OTHER",
} as const;

/** ORG-D8: level dari kode HR per jabatan (lebih dari satu nilai = bentrok, jabatan tidak diisi). */
function levelVotes<P extends { row: { gradeName?: string | undefined } }>(
  plans: P[],
  positionOf: (plan: P) => string | undefined,
): Map<string, Set<PositionLevel>> {
  const votes = new Map<string, Set<PositionLevel>>();
  for (const plan of plans) {
    const level = parseHrLevelCode(plan.row.gradeName)?.level;
    const positionId = positionOf(plan);
    if (!level || !positionId) continue;
    votes.set(positionId, (votes.get(positionId) ?? new Set()).add(level));
  }
  return votes;
}

function issue(
  field: ImportFieldKey | null,
  code: string,
  severity: "ERROR" | "WARNING" = "ERROR",
) {
  return { field, code, severity } satisfies ImportRowIssue;
}

function statusIdFor(lookup: MasterLookup, category: string): string | undefined {
  return [...lookup.statuses.values()].find((s) => !s.deleted && s.category === category)?.id;
}

/** IAM-D6: baris ini mengubah status karyawan yang sudah ada menjadi Outsourcing/Vendor. */
function becomesExternal(plan: RowPlan, lookup: MasterLookup): boolean {
  return (
    plan.changes.includes("employmentStatusText") &&
    isExternalCategory(lookup.statuses.get(plan.statusId as string)?.category)
  );
}

function activeStatus(lookup: MasterLookup, id: string): boolean {
  const status = lookup.statuses.get(id);
  return status !== undefined && !status.deleted;
}

function departmentNameOf(lookup: MasterLookup, positionId: string): string | undefined {
  const position = lookup.positions.get(positionId);
  return position ? lookup.departments.get(position.departmentId)?.name : undefined;
}

export async function analyze(
  ctx: RequestContext,
  body: ImportBody,
  now = new Date(),
): Promise<Analysis> {
  if (!policy.canImportEmployees(ctx.actor)) throw new ForbiddenError();
  const lookup = await getMasterLookup();
  const today = todayInJakarta(now);
  const map = body.masterDataMapping ?? {};
  const writePersonal = policy.canWriteSensitiveViaImport(ctx.actor, "personal");
  const writeBank = policy.canWriteSensitiveViaImport(ctx.actor, "bank");
  const companyByCode = new Map(
    [...lookup.companies.values()].filter((c) => !c.deleted).map((c) => [c.code.toUpperCase(), c]),
  );
  const scopeCompanies = [...(ctx.actor.companyIds ?? [])];

  // 1) Buang kolom sensitif yang aktor tak berhak tulis (D-042 poin 5) — dicatat sebagai dilewati.
  const skipped = new Set<ImportFieldKey>();
  // EMP-D13: import magang mengabaikan kolom status (tidak dinormalisasi → tidak ada error status).
  const ignoreStatusColumn = body.population === "INTERNSHIP";
  const rows = body.rows.map(({ sourceRow, raw }) => {
    const kept: Partial<Record<ImportFieldKey, unknown>> = {};
    for (const key of IMPORT_FIELD_KEYS) {
      if (raw[key] === undefined || raw[key] === null || raw[key] === "") continue;
      if (ignoreStatusColumn && key === "employmentStatusText") continue;
      const permission = fieldPermission(key);
      const allowed =
        permission === null ||
        (permission === "employee.personal.write" ? writePersonal : writeBank);
      if (allowed) kept[key] = raw[key];
      else skipped.add(key);
    }
    return { sourceRow, raw: kept };
  });

  // 2) Normalisasi & cari karyawan yang sudah ada.
  let blank = 0;
  const normalized = rows.flatMap(({ sourceRow, raw }) => {
    if (isBlankImportRow(raw)) {
      blank++;
      return [];
    }
    const wageIgnored = !canAccessDailyWage(ctx.actor) && raw.dailyWage !== undefined;
    const result = normalizeImportRow(wageIgnored ? { ...raw, dailyWage: undefined } : raw);
    if (wageIgnored)
      result.issues.push({
        field: "dailyWage",
        code: "DAILY_WAGE_NO_PERMISSION",
        severity: "WARNING",
      });
    return [{ sourceRow, ...result }];
  });
  const personalEmailCounts = new Map<string, number>();
  for (const item of normalized) {
    const email = item.row.personalEmail?.toLowerCase();
    if (email) personalEmailCounts.set(email, (personalEmailCounts.get(email) ?? 0) + 1);
  }
  for (const item of normalized) {
    const email = item.row.personalEmail?.toLowerCase();
    if (item.row.personalEmailFromForm && email && (personalEmailCounts.get(email) ?? 0) > 1) {
      delete item.row.personalEmail;
      delete item.row.personalEmailFromForm;
      item.issues.push(issue("personalEmail", "FORM_EMAIL_FALLBACK_DUPLICATE", "WARNING"));
    }
  }
  const numbers = [
    ...new Set(normalized.flatMap((n) => (n.row.employeeNumber ? [n.row.employeeNumber] : []))),
  ];
  const existingList = await importRepo.findByEmployeeNumbers(numbers);
  const existingByNumber = new Map(
    existingList.map((e) => [(e.employeeNumber ?? "").toUpperCase(), e]),
  );
  const ktpOwners = await importRepo.findKtpOwners(
    normalized.flatMap((n) => (n.row.personal.ktpNumber ? [n.row.personal.ktpNumber] : [])),
  );
  // D-063: kunci kedua = NIK KTP (baris tanpa NIP, atau karyawan yang belum punya NIP).
  const existingById = new Map(
    (
      await importRepo.findExistingByIds(
        [...new Set(ktpOwners.values())].filter((id) => !existingList.some((e) => e.id === id)),
      )
    )
      .concat(existingList)
      .map((e) => [e.id, e]),
  );
  const emailOwners = await importRepo.findEmailOwners(
    normalized.flatMap((n) => (n.row.workEmail ? [n.row.workEmail] : [])),
  );
  const personalEmailOwners = await importRepo.findPersonalEmailOwners(
    normalized.flatMap((n) => (n.row.personalEmail ? [n.row.personalEmail] : [])),
  );

  // IMP-D1: pemegang bagan ber-NIP sementara (ASLI-) yang boleh dilihat aktor, dan target pilihan HR.
  const chartHolderList = (
    await importRepo.listChartHolders(
      ctx.actor.role === "SUPER_ADMIN" ? null : scopeCompanies,
      ctx.actor,
    )
  ).filter((h) =>
    policy.canViewEmployee(ctx.actor, {
      employeeId: h.id,
      managerId: h.managerId,
      companyId: h.companyId,
    }),
  );
  const chartHolderById = new Map(chartHolderList.map((h) => [h.id, h]));
  const chosenTargets = new Map(
    (
      await importRepo.findExistingByIds([
        ...new Set(
          Object.values(body.chartHolderChoices ?? {}).filter(
            (v) => v !== "NEW" && chartHolderById.has(v),
          ),
        ),
      ])
    ).map((e) => [e.id, e]),
  );
  // Termasuk pemegang bagan pilihan HR: penjaga akun terlindungi berlaku untuk semua karyawan yang bisa ditulis.
  const accountLinks = await getAccountLinksForEmployees([
    ...existingById.keys(),
    ...chosenTargets.keys(),
  ]);
  const chartHolderTaken = new Set<string>();

  // EMP-D13: populasi import (karyawan aktif vs magang).
  const internMode = body.population === "INTERNSHIP";
  const isIntern = (statusId: string | undefined) =>
    statusId !== undefined && lookup.statuses.get(statusId)?.category === "INTERNSHIP";
  const internStatusId = internMode ? statusIdFor(lookup, "INTERNSHIP") : undefined;

  const seenNumber = new Set<string>();
  const seenKtp = new Set<string>();
  const seenEmail = new Set<string>();
  const seenPersonalEmail = new Set<string>();
  const plans: RowPlan[] = normalized.map(({ sourceRow, row, issues }) => {
    const plan: RowPlan = {
      sourceRow,
      action: "CREATE",
      row,
      issues: [...issues],
      changes: [],
      fillEmpty: body.mode === "FILL_EMPTY",
    };
    const number = row.employeeNumber;
    if (number) {
      if (seenNumber.has(number)) plan.issues.push(issue("employeeNumber", "DUPLICATE_IN_FILE"));
      seenNumber.add(number);
    }
    const ktp = row.personal.ktpNumber;
    if (ktp) {
      if (seenKtp.has(ktp)) plan.issues.push(issue("ktpNumber", "DUPLICATE_KTP_IN_FILE"));
      seenKtp.add(ktp);
    }
    if (row.workEmail) {
      if (seenEmail.has(row.workEmail))
        plan.issues.push(issue("workEmail", "DUPLICATE_EMAIL_IN_FILE"));
      seenEmail.add(row.workEmail);
    }
    if (row.personalEmail) {
      if (seenPersonalEmail.has(row.personalEmail))
        plan.issues.push(issue("personalEmail", "DUPLICATE_PERSONAL_EMAIL_IN_FILE"));
      seenPersonalEmail.add(row.personalEmail);
    }
    let existing = number ? existingByNumber.get(number) : undefined;
    const ktpOwner = ktp ? existingById.get(ktpOwners.get(ktp) ?? "") : undefined;
    // NIP baris kosong → cocok lewat NIK; NIP baris terisi → hanya bila karyawan itu belum punya NIP
    // (NIP lalu diisi lewat import). NIP berbeda tetap bentrok (KTP_TAKEN di bawah).
    if (!existing && ktpOwner && (!number || !ktpOwner.employeeNumber)) existing = ktpOwner;
    // IMP-D1: tidak cocok lewat NIP/NIK → HR boleh memilih pemegang bagan ASLI- yang dilengkapi.
    if (!existing) {
      const choice = body.chartHolderChoices?.[String(sourceRow)] ?? null;
      plan.chartHolder = { candidates: [], choice };
      if (choice && choice !== "NEW") {
        const target = chosenTargets.get(choice);
        if (!target) plan.issues.push(issue("fullName", "CHART_HOLDER_INVALID"));
        else if (chartHolderTaken.has(choice))
          plan.issues.push(issue("fullName", "CHART_HOLDER_TAKEN"));
        else {
          chartHolderTaken.add(choice);
          existing = target;
          plan.mergeChartHolder = true;
        }
      }
    }
    if (existing) plan.existing = existing;

    // Perusahaan (D-039/D-040): PT per baris di Pratinjau (D-064) > kode di file > PT bawaan >
    // satu-satunya PT dalam cakupan.
    let companyId: string | undefined;
    const companyOverride = body.companyOverrides?.[String(sourceRow)];
    if (companyOverride) {
      const company = lookup.companies.get(companyOverride);
      if (!company || company.deleted) plan.issues.push(issue("companyCode", "COMPANY_UNKNOWN"));
      else [companyId, plan.companySource] = [company.id, "ROW"];
    } else if (row.companyCode) {
      const company = companyByCode.get(row.companyCode);
      if (!company) plan.issues.push(issue("companyCode", "COMPANY_UNKNOWN"));
      else [companyId, plan.companySource] = [company.id, "FILE"];
    } else if (existing) [companyId, plan.companySource] = [existing.companyId, "EXISTING"];
    else if (body.companyId) [companyId, plan.companySource] = [body.companyId, "DEFAULT"];
    else if (scopeCompanies.length === 1)
      [companyId, plan.companySource] = [scopeCompanies[0], "DEFAULT"];
    if (companyId) {
      plan.companyId = companyId;
      if (!existing || companyId !== existing.companyId) {
        if (!policy.canCreateInCompany(ctx.actor, companyId))
          plan.issues.push(issue("companyCode", "COMPANY_OUT_OF_SCOPE"));
      }
    } else if (!existing && !plan.issues.some((i) => i.field === "companyCode")) {
      plan.issues.push(issue("companyCode", "COMPANY_REQUIRED"));
    }
    // IMP-D1: saran kandidat (nama sama tanpa gelar, atau inisial) di PT baris; wajib dipilih HR.
    if (plan.chartHolder) {
      const company = plan.mergeChartHolder ? existing?.companyId : companyId;
      const name = row.fullName;
      plan.chartHolder.candidates =
        company && name
          ? chartHolderList.flatMap((h) => {
              const match = h.companyId === company ? chartHolderMatch(name, h.fullName) : null;
              return match ? [{ id: h.id, match }] : [];
            })
          : [];
      if (plan.chartHolder.choice === null && plan.chartHolder.candidates.length > 0)
        plan.issues.push(issue("fullName", "CHART_HOLDER_CHOICE_REQUIRED"));
      if (plan.mergeChartHolder && companyId && existing && companyId !== existing.companyId)
        plan.issues.push(issue("companyCode", "CHART_HOLDER_OTHER_COMPANY"));
    }

    // D-062: baris yang belum ada di sistem — status pilihan per baris > kolom status file > status
    // bawaan. Karyawan yang sudah ada hanya berubah status lewat kolom file (tidak lewat bawaan/per baris).
    const override = existing ? undefined : body.employmentStatusOverrides?.[String(sourceRow)];
    if (internMode) {
      // EMP-D13: import magang — baris baru selalu berstatus Magang (kolom status, status bawaan &
      // per baris diabaikan; kategori unik → satu status Magang); magang lama tidak diubah statusnya.
      // Karyawan biasa tidak bisa diubah jadi magang lewat import (Ubah Status di detail); isu
      // `NOT_INTERN` ditambahkan setelah cek akses (di bawah) agar kategori karyawan PT lain tidak bocor.
      if (!existing) {
        if (internStatusId) plan.statusId = internStatusId;
        else plan.issues.push(issue("employmentStatusText", "STATUS_NOT_CONFIGURED"));
      }
    } else if (override) {
      if (activeStatus(lookup, override)) plan.statusId = override;
      else plan.issues.push(issue("employmentStatusText", "STATUS_INVALID"));
    } else if (row.category) {
      const statusId = statusIdFor(lookup, row.category);
      if (statusId) plan.statusId = statusId;
      else plan.issues.push(issue("employmentStatusText", "STATUS_NOT_CONFIGURED"));
    } else if (!existing && body.defaultEmploymentStatusId) {
      if (activeStatus(lookup, body.defaultEmploymentStatusId))
        plan.statusId = body.defaultEmploymentStatusId;
      else plan.issues.push(issue("employmentStatusText", "STATUS_INVALID"));
    }
    // EMP-D13: import karyawan aktif tidak menerima magang (baris baru/ubah status ke Magang, atau
    // pembaruan karyawan yang kini magang) → pakai Import Data Magang.
    // Kategori karyawan lama hanya dinilai setelah cek akses (lihat blok `existing` di bawah).
    if (!internMode && isIntern(plan.statusId))
      plan.issues.push(issue("employmentStatusText", "USE_INTERN_IMPORT"));
    if (ktp && ktpOwners.has(ktp) && ktpOwners.get(ktp) !== existing?.id)
      plan.issues.push(issue("ktpNumber", "KTP_TAKEN"));
    if (
      row.workEmail &&
      emailOwners.has(row.workEmail) &&
      emailOwners.get(row.workEmail) !== existing?.id
    )
      plan.issues.push(issue("workEmail", "EMAIL_TAKEN"));
    if (
      row.personalEmail &&
      personalEmailOwners.has(row.personalEmail) &&
      personalEmailOwners.get(row.personalEmail) !== existing?.id
    ) {
      if (row.personalEmailFromForm) {
        delete row.personalEmail;
        delete row.personalEmailFromForm;
        plan.issues.push(issue("personalEmail", "FORM_EMAIL_FALLBACK_TAKEN", "WARNING"));
      } else plan.issues.push(issue("personalEmail", "PERSONAL_EMAIL_TAKEN"));
    }

    if (existing) {
      const target = {
        employeeId: existing.id,
        managerId: existing.managerId,
        companyId: existing.companyId,
      };
      if (!policy.canViewEmployee(ctx.actor, target)) {
        plan.issues.push({
          ...issue("employeeNumber", "EXISTING_OUT_OF_SCOPE"),
          ...(isHiddenEmployee(ctx.actor, existing.id)
            ? { message: "Karyawan tidak ditemukan." }
            : {}),
        });
      } else if (internMode !== isIntern(existing.employmentStatusId)) {
        // EMP-D13: hanya untuk karyawan yang boleh dilihat (IAM-D3 tersembunyi = di luar cakupan).
        plan.issues.push(issue("employeeNumber", internMode ? "NOT_INTERN" : "USE_INTERN_IMPORT"));
      } else if (existing.onboardingStatus !== "APPROVED") {
        // D-045: data calon diisi sendiri lewat onboarding; import tidak boleh menimpanya.
        plan.issues.push(issue("employeeNumber", "ONBOARDING_IN_PROGRESS"));
      } else if (body.mode === "CREATE_ONLY" && !plan.mergeChartHolder) {
        plan.action = "SKIP";
        plan.issues.push(issue("employeeNumber", "EXISTS_SKIPPED", "WARNING"));
      } else {
        plan.action = "UPDATE";
        // IMP-D3 (mengubah design.md §225): status keluar di file menonaktifkan karyawan yang masih
        // aktif (aturan sama dengan tombol Nonaktifkan); yang sudah nonaktif tidak diubah.
        if (row.exit?.date) {
          const joinDate = row.joinDate ?? toIso(existing.joinDate) ?? "";
          if (!existing.isActive)
            plan.issues.push(issue("exitMarker", "EXIT_ALREADY_INACTIVE", "WARNING"));
          else if (ctx.actor.employeeId === existing.id)
            plan.issues.push(issue("exitMarker", "EXIT_OWN_ACCOUNT"));
          else if (!policy.canDeactivateEmployee(ctx.actor, target))
            plan.issues.push(issue("exitMarker", "EXIT_FORBIDDEN"));
          else if (row.exit.date < joinDate)
            plan.issues.push(issue("exitDate", "EXIT_BEFORE_JOIN"));
          else plan.deactivate = { reason: row.exit.reason, date: row.exit.date };
        }
        // OD-6 (belum diputuskan): data sensitif milik akun sendiri tidak diubah lewat import.
        if (ctx.actor.employeeId === existing.id) {
          const hadSensitive =
            row.personalEmail !== undefined ||
            Object.keys(row.personal).length > 0 ||
            Object.keys(row.bank).length > 0 ||
            (row.family?.length ?? 0) > 0 ||
            (row.attachments?.length ?? 0) > 0;
          row.personal = {};
          row.bank = {};
          delete row.personalEmail;
          delete row.family;
          delete row.attachments;
          if (hadSensitive) plan.issues.push(issue(null, "SENSITIVE_OWN_ROW", "WARNING"));
        }
        if (
          row.personalEmail !== undefined &&
          row.personalEmail !== existing.personalEmail &&
          !policy.canChangeLoginContact(ctx.actor, accountLinks.get(existing.id)?.role ?? null)
        ) {
          plan.issues.push(issue("personalEmail", "PERSONAL_EMAIL_PROTECTED_ACCOUNT"));
        }
        plan.departmentName =
          row.departmentName ??
          (row.positionName ? departmentNameOf(lookup, existing.positionId) : undefined);
        plan.repeated = missingRepeated(row, existing);
        plan.changes = diff(row, existing, lookup, plan, map);
        // IAM-D6: pindah ke eksternal menonaktifkan akun. Akun Super Admin / akun yang tidak boleh dinonaktifkan
        // pengimpor → baris ini saja yang gagal, bukan seluruh impor.
        const account = accountLinks.get(existing.id);
        if (account?.isActive && becomesExternal(plan, lookup)) {
          const locked =
            account.role === "SUPER_ADMIN" ||
            !policy.canChangeLoginContact(ctx.actor, account.role);
          plan.issues.push(
            locked
              ? issue("employmentStatusText", "STATUS_EXTERNAL_PROTECTED_ACCOUNT")
              : issue("employmentStatusText", "STATUS_EXTERNAL_ACCOUNT_DISABLED", "WARNING"),
          );
        }
        // IMP-D1: pemegang bagan → jabatan pos dipertahankan (pos menentukan jabatan).
        if (
          plan.mergeChartHolder &&
          existing.orgPostId &&
          positionDiffers(row, existing, lookup, plan)
        )
          plan.issues.push(issue("positionName", "CHART_POSITION_KEPT", "WARNING"));
        if (plan.changes.length === 0 && !plan.deactivate) plan.action = "SKIP";
      }
    } else {
      if (!row.fullName) plan.issues.push(issue("fullName", "REQUIRED"));
      if (!plan.statusId && !plan.issues.some((i) => i.field === "employmentStatusText"))
        plan.issues.push(issue("employmentStatusText", "CATEGORY_REQUIRED"));
      if (!row.joinDate) plan.issues.push(issue("joinDate", "JOIN_DATE_REQUIRED"));
      // D-064: unit boleh dari kolom Departemen atau Divisi (dicocokkan di langkah unit).
      if (!row.positionName || (!row.departmentName && !row.divisionName))
        plan.issues.push(issue("positionName", "POSITION_REQUIRED"));
      plan.departmentName = row.departmentName;
      if (row.exit?.date && row.joinDate && row.exit.date < row.joinDate)
        plan.issues.push(issue("exitDate", "EXIT_BEFORE_JOIN"));
    }
    // Audit PM T5: status keluar bertanggal masa depan ditolak (nonaktif berlaku seketika, tanpa jadwal).
    if (row.exit?.date && row.exit.date > today && (plan.deactivate || plan.action === "CREATE"))
      plan.issues.push(issue("exitDate", "EXIT_FUTURE_DATE"));
    // EMP-D6: homebase tidak boleh berlaku di masa depan (tanpa cron; kolom turunan = riwayat terbaru).
    if (row.homebaseEffectiveFrom && row.homebaseEffectiveFrom > today && plan.action !== "SKIP")
      plan.issues.push(issue("homebaseEffectiveFrom", "HOMEBASE_FUTURE_DATE"));
    if (plan.issues.some((i) => i.severity === "ERROR")) plan.action = "ERROR";
    return plan;
  });

  // 3) D-064: Departemen/Divisi → unit organisasi (pilihan HR, nama persis, saran, atau unit baru).
  //    Pemetaan lama `masterDataMapping.departments` (nama → id) tetap diterima sebagai pilihan unit.
  const legacyChoices = Object.fromEntries(
    Object.entries(map.departments ?? {}).map(([name, unitId]) => [unitKey(name), { unitId }]),
  );
  // IMP-D2: FILL_EMPTY → karyawan yang sudah punya jabatan tidak memakai unit file (tidak ada unit baru).
  const unitPlans = plans.filter((p) => !(p.fillEmpty && p.existing?.positionId));
  const unitResult = resolveUnits(unitPlans, lookup, body.unitMapping ?? {}, legacyChoices);
  for (const p of plans) {
    if (p.action === "UPDATE" && p.existing && (p.row.departmentName || p.row.divisionName))
      p.changes = diff(p.row, p.existing, lookup, p, map);
    if (p.action === "UPDATE" && p.changes.length === 0 && !p.deactivate) p.action = "SKIP";
  }
  // 3b) KTR-D12: kolom kontrak → rencana kontrak per baris (aturan aksi kontrak, semua mode).
  const contractStamp = await planImportContracts(ctx, plans, lookup, body.mode, today);
  const dailyWageStamp = await planImportDailyWages(ctx, plans, lookup, body.mode, today);

  // 4) Master data yang belum ada (hanya dari baris yang akan ditulis), setelah pemetaan pengguna.
  //    Baris UPDATE hanya menyumbang nama untuk field yang BERUBAH (nilai lama tidak ditulis ulang).
  const mapped = (dict: Record<string, string> | undefined, key: string) => dict?.[key];
  const wants = (p: RowPlan, field: ImportFieldKey) =>
    p.action === "CREATE" || p.changes.includes(field);
  // D-049: nama yang hanya ada di arsip (tanpa pemetaan) → error baris, bukan membuat item baru.
  const archived = archivedMasterIndex(lookup);
  for (const p of plans) {
    if (p.action !== "CREATE" && p.action !== "UPDATE") continue;
    const dept = p.departmentName;
    if (wants(p, "positionName") && dept && p.row.positionName) {
      if (!mapped(map.departments, masterKey(dept)) && archived.departments.has(masterKey(dept)))
        p.issues.push(issue("departmentName", "MASTER_ARCHIVED"));
      const key = positionKey(dept, p.row.positionName);
      if (!mapped(map.positions, key) && archived.positions.has(key))
        p.issues.push(issue("positionName", "MASTER_ARCHIVED"));
    }
    const location = p.row.workLocationName;
    if (ctx.actor.hiddenEmployeeIds !== undefined && location && wants(p, "workLocationName")) {
      const locationId =
        map.workLocations?.[masterKey(location)] ??
        [...lookup.locations.values()].find((l) => masterKey(l.name) === masterKey(location))?.id;
      if (locationId && lookup.locations.get(locationId)?.isHeadOffice) {
        p.issues.push({
          field: "workLocationName",
          code: "LOCATION_OUT_OF_SCOPE",
          severity: "ERROR",
          message: "Lokasi kerja ini di luar cakupan Anda.",
        });
        p.action = "ERROR";
      }
    }
    if (
      wants(p, "workLocationName") &&
      location &&
      !mapped(map.workLocations, masterKey(location)) &&
      archived.workLocations.has(masterKey(location))
    )
      p.issues.push(issue("workLocationName", "MASTER_ARCHIVED"));
    const homebase = p.row.homebaseName;
    if (
      wants(p, "homebaseName") &&
      homebase &&
      !mapped(map.homebases, masterKey(homebase)) &&
      archived.homebases.has(masterKey(homebase))
    )
      p.issues.push(issue("homebaseName", "MASTER_ARCHIVED"));
    if (p.issues.some((i) => i.severity === "ERROR")) p.action = "ERROR";
  }
  const writing = plans.filter((p) => p.action === "CREATE" || p.action === "UPDATE");
  const names: MasterDataNames = {
    departments: unitResult.newUnits.map((u) => u.name),
    positions: [],
    grades: [],
    workLocations: [],
    homebases: [],
    departmentSpecs: newUnitSpecs(unitResult.newUnits),
  };
  for (const p of writing) {
    const dept = p.departmentName;
    if (wants(p, "positionName") && dept && !mapped(map.departments, masterKey(dept)))
      names.departments.push(dept);
    if (
      wants(p, "positionName") &&
      p.row.positionName &&
      dept &&
      !mapped(map.positions, positionKey(dept, p.row.positionName))
    )
      names.positions.push({ department: dept, name: p.row.positionName });
    if (
      wants(p, "workLocationName") &&
      p.row.workLocationName &&
      !mapped(map.workLocations, masterKey(p.row.workLocationName))
    )
      names.workLocations.push(p.row.workLocationName);
    if (
      wants(p, "homebaseName") &&
      p.row.homebaseName &&
      !mapped(map.homebases, masterKey(p.row.homebaseName))
    )
      names.homebases.push(p.row.homebaseName);
  }
  const missing = missingMasterData(lookup, names);

  // ORG-D8: kode level HR → peringatan (bukan error); level jabatan kosong diisi bila tidak bentrok.
  const knownIndex = masterIndex(lookup);
  const knownPosition = (p: RowPlan) =>
    p.existing && !p.changes.includes("positionName")
      ? p.existing.positionId
      : p.departmentName && p.row.positionName
        ? (map.positions?.[positionKey(p.departmentName, p.row.positionName)] ??
          knownIndex.positions.get(positionKey(p.departmentName, p.row.positionName)))
        : undefined;
  const votes = levelVotes(
    writing.filter((p) => wants(p, "gradeName")),
    knownPosition,
  );
  for (const p of writing) {
    if (!wants(p, "gradeName")) continue;
    const parsed = parseHrLevelCode(p.row.gradeName);
    if (!parsed) continue;
    if (parsed.match !== "EXACT")
      p.issues.push(issue("gradeName", `HR_LEVEL_${parsed.match}`, "WARNING"));
    const positionId = knownPosition(p);
    if (!positionId || !parsed.level) continue;
    const current = lookup.positions.get(positionId)?.level ?? null;
    if (current && current !== parsed.level)
      p.issues.push(issue("gradeName", "HR_LEVEL_MISMATCH", "WARNING"));
    else if (!current)
      p.issues.push(
        issue(
          "gradeName",
          (votes.get(positionId)?.size ?? 0) > 1 ? "HR_LEVEL_CONFLICT" : "HR_LEVEL_FILL",
          "WARNING",
        ),
      );
  }

  const counts = {
    total: rows.length,
    create: 0,
    update: 0,
    skip: 0,
    error: 0,
    blank,
    attachments: 0,
  };
  for (const p of plans) {
    counts.attachments += queuedAttachments(p).length;
    if (p.action === "CREATE") counts.create++;
    else if (p.action === "UPDATE") counts.update++;
    else if (p.action === "SKIP") counts.skip++;
    else counts.error++;
  }
  const previewRows = plans.map((p) => ({
    sourceRow: p.sourceRow,
    action: p.action,
    employeeNumber:
      p.row.employeeNumber ??
      (p.existing && !isHiddenEmployee(ctx.actor, p.existing.id)
        ? p.existing.employeeNumber
        : null),
    fullName:
      p.row.fullName ??
      (p.existing && !isHiddenEmployee(ctx.actor, p.existing.id) ? p.existing.fullName : null),
    companyCode: p.companyId ? (lookup.companies.get(p.companyId)?.code ?? null) : null,
    companySource: p.companySource ?? null,
    newEmployee: !p.existing,
    personalEmailFromForm: p.row.personalEmailFromForm === true,
    employmentStatusId: p.existing ? null : (p.statusId ?? null),
    changes: p.changes,
    kept: p.kept ?? [],
    issues: p.issues,
    attachments: queuedAttachments(p).length,
    chartHolder: p.chartHolder ?? null,
    deactivate: p.deactivate ?? null,
    contract: contractPreview(p.contract),
    dailyWage: p.dailyWage
      ? {
          action: p.dailyWage.action,
          amount: p.dailyWage.amount,
          effectiveFrom: p.dailyWage.effectiveFrom,
        }
      : null,
  }));
  // IMP-D1: daftar pemegang bagan yang masih ber-NIP sementara (pilihan manual & "belum dilengkapi").
  const posts = chartHolderList.length > 0 ? await listOrgPosts() : [];
  const postLabel = new Map(
    posts.map((post) => [post.id, `${post.positionName} · ${post.departmentName}`]),
  );
  const chartHolders = chartHolderList.map((h) => ({
    id: h.id,
    fullName: h.fullName,
    employeeNumber: h.employeeNumber as string,
    companyId: h.companyId,
    postLabel: h.orgPostId ? (postLabel.get(h.orgPostId) ?? null) : null,
  }));
  const skippedFields = IMPORT_FIELD_KEYS.filter((k) => skipped.has(k));
  // Hash pratinjau: berubah bila hasil analisis ATAU data karyawan terkait berubah sejak pratinjau.
  const previewHash = createHash("sha256")
    .update(
      JSON.stringify({
        population: body.population,
        rows: previewRows,
        missing,
        skippedFields,
        stamp: [...existingList, ...chosenTargets.values()]
          .map((e) => `${e.id}:${e.updatedAt.toISOString()}`)
          .concat(contractStamp, dailyWageStamp)
          .sort(),
      }),
    )
    .digest("hex");
  return {
    preview: {
      counts,
      rows: previewRows,
      units: unitResult.units,
      chartHolders,
      masterData: missing,
      skippedFields,
      previewHash,
    },
    plans,
    lookup,
    missing,
    writePersonal,
    writeBank,
  };
}

/** Field yang berubah (UPSERT): hanya nilai di file yang terisi & berbeda (sel kosong tidak menimpa). */
function diff(
  row: NormalizedImportRow,
  e: importRepo.ExistingEmployee,
  lookup: MasterLookup,
  plan: RowPlan,
  map: NonNullable<ImportBody["masterDataMapping"]>,
): ImportFieldKey[] {
  const changes: ImportFieldKey[] = [];
  const kept: ImportFieldKey[] = [];
  // IMP-D2: mode FILL_EMPTY → field yang sudah berisi di sistem dibiarkan (dicatat sebagai `kept`).
  const add = (field: ImportFieldKey, current: unknown) =>
    (plan.fillEmpty && !isBlank(current) ? kept : changes).push(field);
  // Array (jenis SIM) & objek (nomor SIM per jenis) dibandingkan isinya, bukan rujukannya.
  const same = (a: unknown, b: unknown) =>
    (a !== null && typeof a === "object") || (b !== null && typeof b === "object")
      ? JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
      : a === b;
  const differs = (value: unknown, current: unknown) =>
    value !== undefined && !same(value, current ?? undefined);
  // D-063: NIP hanya bisa diisi (karyawan yang dicocokkan lewat NIK belum punya NIP), tidak diganti.
  // IMP-D1: NIP sementara pemegang bagan selalu diganti NIP file (atau dikosongkan bila file tanpa NIP).
  if (plan.mergeChartHolder) {
    if ((row.employeeNumber ?? null) !== e.employeeNumber) changes.push("employeeNumber");
  } else if (row.employeeNumber && !e.employeeNumber) changes.push("employeeNumber");
  if (differs(row.fullName, e.fullName)) add("fullName", e.fullName);
  if (differs(row.workEmail, e.workEmail)) add("workEmail", e.workEmail);
  if (differs(row.personalEmail, e.personalEmail)) add("personalEmail", e.personalEmail);
  if (differs(row.phoneNumber, e.phoneNumber)) add("phoneNumber", e.phoneNumber);
  if (differs(row.emergencyPhone, e.emergencyPhone)) add("emergencyPhone", e.emergencyPhone);
  if (differs(row.emergencyContactName, e.emergencyContactName))
    add("emergencyContactName", e.emergencyContactName);
  if (differs(row.emergencyContactRelationship, e.emergencyContactRelationship))
    add("emergencyContactRelationship", e.emergencyContactRelationship);
  if (differs(row.gender, e.gender)) add("gender", e.gender);
  if (differs(row.joinDate, toIso(e.joinDate))) add("joinDate", e.joinDate);
  if (plan.companyId && plan.companyId !== e.companyId) add("companyCode", e.companyId);
  if (plan.statusId && plan.statusId !== e.employmentStatusId)
    add("employmentStatusText", e.employmentStatusId);
  if (!(plan.mergeChartHolder && e.orgPostId) && positionDiffers(row, e, lookup, plan))
    add("positionName", e.positionId);
  // ORG-D8: kolom Level/Grade = kode level HR (penanda), bukan master Grade.
  const hrCode = parseHrLevelCode(row.gradeName)?.code;
  if (hrCode && hrCode !== (e.hrLevelCode ?? "")) add("gradeName", e.hrLevelCode);
  const location = e.workLocationId ? lookup.locations.get(e.workLocationId)?.name : undefined;
  if (row.workLocationName && masterKey(row.workLocationName) !== masterKey(location ?? ""))
    add("workLocationName", e.workLocationId);
  if (row.homebaseName && homebaseDiffers(row, e, lookup, map)) add("homebaseName", e.homebaseId);
  const p = e.personal;
  for (const key of PERSONAL_KEYS) {
    const value = row.personal[key];
    const current = p ? (key === "birthDate" ? toIso(p.birthDate) : p[key]) : undefined;
    if (!differs(value, current)) continue;
    // IMP-D2: status nikah turunan PTKP file tidak dipakai bila PTKP-nya sendiri dibiarkan.
    const derivedFromKeptPtkp =
      plan.fillEmpty &&
      key === "maritalStatus" &&
      kept.includes("ptkpStatus") &&
      row.personal.ptkpStatus !== undefined &&
      value === maritalFromPtkp(row.personal.ptkpStatus);
    if (derivedFromKeptPtkp) kept.push("maritalStatus");
    else add(PERSONAL_FIELD[key], current);
  }
  if (differs(row.bank.bankName, e.bankAccount?.bankName)) add("bankName", e.bankAccount?.bankName);
  if (differs(row.bank.accountNumber, e.bankAccount?.accountNumber))
    add("bankAccountNumber", e.bankAccount?.accountNumber);
  if (differs(row.bank.accountHolder, e.bankAccount?.accountHolder))
    add("bankAccountHolder", e.bankAccount?.accountHolder);
  // Pendidikan/keluarga/sertifikasi: selalu "tambah yang belum ada" (tidak menimpa) di semua mode.
  if (
    row.education &&
    !e.educations.some(
      (ed) =>
        ed.level === row.education?.level &&
        masterKey(ed.schoolName) ===
          masterKey(row.education?.schoolName ?? row.education?.level ?? ""),
    )
  )
    changes.push("educationText");
  if (plan.repeated) {
    for (const item of [
      ...plan.repeated.family,
      ...plan.repeated.educations,
      ...plan.repeated.certifications,
    ])
      changes.push(item.source);
  }
  plan.kept = [...new Set(kept)].filter((field) => !changes.includes(field));
  return [...new Set(changes)];
}

/** IMP-D2: nilai dianggap kosong (null, string kosong, daftar/objek kosong). */
function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object" && !(value instanceof Date)) return Object.keys(value).length === 0;
  return false;
}

/**
 * EMP-D6: homebase berubah bila berbeda dari yang berlaku sekarang (`employees.homebase_id`), atau bila
 * tanggal berlaku diisi dan belum ada baris di tanggal itu dengan homebase yang sama.
 */
function homebaseDiffers(
  row: NormalizedImportRow,
  e: importRepo.ExistingEmployee,
  lookup: MasterLookup,
  map: NonNullable<ImportBody["masterDataMapping"]>,
): boolean {
  const name = row.homebaseName as string;
  const key = masterKey(name);
  // Pilihan HR di pratinjau > nama persis (aktif). Nama baru → belum punya id (selalu berbeda).
  const targetId =
    map.homebases?.[key] ??
    [...lookup.homebases.values()].find((h) => !h.deleted && masterKey(h.name) === key)?.id;
  const sameHomebase = (id: string | null) =>
    id !== null &&
    (targetId ? id === targetId : masterKey(lookup.homebases.get(id)?.name ?? "") === key);
  if (!sameHomebase(e.homebaseId)) return true;
  const from = row.homebaseEffectiveFrom;
  return Boolean(
    from && !e.homebases.some((h) => toIso(h.effectiveFrom) === from && sameHomebase(h.homebaseId)),
  );
}

function positionDiffers(
  row: NormalizedImportRow,
  e: importRepo.ExistingEmployee,
  lookup: MasterLookup,
  plan: RowPlan,
): boolean {
  const currentDept = departmentNameOf(lookup, e.positionId);
  const currentPosition = lookup.positions.get(e.positionId)?.name;
  return Boolean(
    row.positionName &&
      plan.departmentName &&
      positionKey(plan.departmentName, row.positionName) !==
        positionKey(currentDept ?? "", currentPosition ?? ""),
  );
}

export async function preview(
  ctx: RequestContext,
  body: ImportBody,
  now = new Date(),
): Promise<ImportPreview> {
  return (await analyze(ctx, body, now)).preview;
}

const personalData = (row: NormalizedImportRow) => ({
  ...row.personal,
  ...(row.personal.birthDate ? { birthDate: toDate(row.personal.birthDate) } : {}),
});

export async function commit(
  ctx: RequestContext,
  body: CommitBody,
  now = new Date(),
): Promise<{ jobId: string; counts: ImportPreview["counts"] }> {
  const analysis = await analyze(ctx, body, now);
  if (analysis.preview.previewHash !== body.previewHash) {
    throw new ConflictError("Data berubah sejak pratinjau. Ulangi pratinjau sebelum menyimpan.");
  }
  const { plans, lookup, missing, preview: result } = analysis;
  const audit = {
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
  };
  const map = body.masterDataMapping ?? {};

  const attachments: importRepo.AttachmentInput[] = [];
  const queue = (plan: RowPlan, employeeId: string) => {
    for (const a of queuedAttachments(plan))
      attachments.push({
        employeeId,
        sourceRow: plan.sourceRow,
        field: a.source,
        target: a.target,
        note: a.note,
        documentNumber: a.documentNumber ?? null,
        driveFileIds: a.fileIds,
      });
  };

  const jobId = await importRepo.withLongTransaction(async (tx) => {
    const index = await createMissingMasterData(tx, lookup, missing, audit);
    const positionId = (dept: string, name: string) =>
      map.positions?.[positionKey(dept, name)] ?? index.positions.get(positionKey(dept, name));
    const locationId = (name: string) =>
      map.workLocations?.[masterKey(name)] ?? index.workLocations.get(masterKey(name));
    const homebaseId = (name: string) =>
      map.homebases?.[masterKey(name)] ?? index.homebases.get(masterKey(name));
    const today = todayInJakarta(now);

    const pendingChanges: { employeeId: string; changes: FieldChange[] }[] = [];
    // EXT-D7: karyawan yang NIK-nya ditulis import ini → dicek sekaligus setelah semua baris.
    const nationalIdWritten: string[] = [];
    // Nama master untuk riwayat EMP-D5 dibaca sekali (termasuk master baru dari import ini).
    const changeLookup = await getMasterLookup(tx);
    // EMP-D13: satu baca ulang (tanpa kunci) tepat sebelum menulis — target yang akan ditulis (ubah
    // data / antre lampiran) & status tujuan baris. Kategori Magang/bukan, cakupan PT, atau Head
    // Office (IAM-D3) berubah sejak analisis → pratinjau basi. Sisa jendela balapan milidetik diterima.
    const internMode = body.population === "INTERNSHIP";
    const writing = plans.filter(
      (p) => p.action !== "ERROR" && !p.issues.some((i) => i.code === "EXISTS_SKIPPED"),
    );
    const targetIds = [...new Set(writing.flatMap((p) => (p.existing ? [p.existing.id] : [])))];
    const statusIds = [
      ...new Set(
        writing.flatMap((p) =>
          (p.action === "CREATE" || p.action === "UPDATE") && p.statusId ? [p.statusId] : [],
        ),
      ),
    ];
    // EXT-D7: baris orang dikunci sebelum NIK (urutan kunci semua jalur).
    await repository.lockEmployees(tx, targetIds);
    const freshTargets = await importRepo.readImportTargets(tx, targetIds);
    const freshStatuses = await importRepo.readStatusCategories(tx, statusIds);
    const restricted = isHeadOfficeRestricted(ctx.actor);
    if (
      importTargetsStale(targetIds, freshTargets, internMode, (t) =>
        policy.canViewEmployee(
          // IAM-D3 dari lokasi kerja terkini (bukan daftar tersembunyi saat aktor dimuat).
          restricted
            ? {
                ...ctx.actor,
                hiddenEmployeeIds: new Set(
                  t.headOffice && t.id !== ctx.actor.employeeId ? [t.id] : [],
                ),
              }
            : ctx.actor,
          { employeeId: t.id, managerId: t.managerId, companyId: t.companyId },
        ),
      ) ||
      targetStatusesStale(statusIds, freshStatuses, internMode)
    ) {
      throw new ConflictError("Data berubah sejak pratinjau. Ulangi pratinjau sebelum menyimpan.");
    }
    const fieldSections = [
      "WORK",
      "EMERGENCY",
      "PERSONAL",
      "BANK",
      "FAMILY",
      "EDUCATION",
      "TRAINING",
    ] as const;
    const groupId = crypto.randomUUID();
    // ORG-D8: jabatan akhir tiap baris yang membawa kode level HR (pengisian level jabatan kosong).
    const levelRows: { row: { gradeName?: string | undefined }; positionId: string }[] = [];
    for (const plan of plans) {
      const { row } = plan;
      const sensitiveSections = [
        Object.keys(row.personal).length > 0 && "personal",
        (row.bank.accountNumber || row.bank.bankName) && "bank",
        (row.family?.length ?? 0) > 0 && "family",
      ].filter(Boolean);

      if (plan.action === "CREATE") {
        const posId = positionId(
          plan.departmentName as string,
          row.positionName as string,
        ) as string;
        const created = await repository.createEmployee(tx, {
          companyId: plan.companyId as string,
          employeeNumber: row.employeeNumber ?? null,
          fullName: row.fullName as string,
          workEmail: row.workEmail ?? null,
          personalEmail: row.personalEmail ?? null,
          phoneNumber: row.phoneNumber ?? null,
          emergencyPhone: row.emergencyPhone ?? null,
          emergencyContactName: row.emergencyContactName ?? null,
          emergencyContactRelationship: row.emergencyContactRelationship ?? null,
          gender: row.gender ?? null,
          joinDate: toDate(row.joinDate as string),
          // KTR-D7: karyawan PKWTT (Tetap/Percobaan) baru → masa kerja PKWTT sejak tanggal masuk (sama createEmployee).
          pkwttStartDate: ["PERMANENT", "PROBATION"].includes(
            lookup.statuses.get(plan.statusId as string)?.category ?? "",
          )
            ? toDate(row.joinDate as string)
            : null,
          employmentStatusId: plan.statusId as string,
          positionId: posId,
          workLocationId: row.workLocationName ? (locationId(row.workLocationName) ?? null) : null,
          hrLevelCode: parseHrLevelCode(row.gradeName)?.code ?? null,
          managerId: null,
          ...(row.exit
            ? {
                isActive: false,
                endDate: toDate(row.exit.date as string),
                exitReason: EXIT_REASON[row.exit.reason],
              }
            : {}),
        });
        // EMP-D6: homebase awal berlaku mulai kolom file, bawaan tanggal masuk (masa depan → hari ini).
        const createdHomebase = row.homebaseName ? homebaseId(row.homebaseName) : undefined;
        if (createdHomebase)
          await writeInitialHomebase(tx, {
            employeeId: created.id,
            homebaseId: createdHomebase,
            effectiveFrom:
              row.homebaseEffectiveFrom ?? initialEffectiveFrom(row.joinDate as string, today),
            changedBy: ctx.actor.accountId,
          });
        if (Object.keys(row.personal).length > 0)
          await importRepo.upsertPersonal(tx, created.id, personalData(row));
        if (row.personal.ktpNumber) nationalIdWritten.push(created.id);
        if (row.bank.accountNumber) await importRepo.upsertBank(tx, created.id, row.bank, false);
        if (row.education)
          await importRepo.createEducation(tx, {
            employeeId: created.id,
            level: row.education.level,
            schoolName: row.education.schoolName ?? row.education.level,
          });
        await writeRepeated(tx, created.id, missingRepeated(row));
        queue(plan, created.id);
        if (row.gradeName) levelRows.push({ row, positionId: posId });
        await repository.createHistory(tx, {
          employeeId: created.id,
          changeType: "HIRED",
          effectiveDate: toDate(row.joinDate as string),
          toStatusId: plan.statusId as string,
          toPositionId: posId,
          toCompanyId: plan.companyId as string,
          note: "Import data karyawan",
          changedBy: ctx.actor.accountId,
        });
        if (plan.dailyWage)
          await writeImportDailyWage(
            tx,
            ctx,
            { id: created.id, companyId: plan.companyId as string },
            plan.dailyWage,
            changeLookup,
          );
        if (plan.contract)
          await writeImportContract(
            tx,
            ctx,
            {
              id: created.id,
              companyId: plan.companyId as string,
              employmentStatusId: plan.statusId as string,
            },
            plan.contract,
            audit,
          );
        if (row.exit) {
          await repository.createHistory(tx, {
            employeeId: created.id,
            changeType: "DEACTIVATED",
            effectiveDate: toDate(row.exit.date as string),
            fromStatusId: plan.statusId as string,
            exitReason: EXIT_REASON[row.exit.reason],
            note: "Import data karyawan",
            changedBy: ctx.actor.accountId,
          });
        }
        await writeAudit(
          {
            ...audit,
            action: "employee.employee.create",
            entityType: "employee.employee",
            entityId: created.id,
            after: {
              source: "import",
              employeeNumber: row.employeeNumber,
              companyId: plan.companyId,
              employmentStatusId: plan.statusId,
              isActive: !row.exit,
            },
          },
          tx,
        );
        if (sensitiveSections.length > 0)
          await writeAudit(
            {
              ...audit,
              action: "employee.sensitive.write",
              entityType: "employee.employee",
              entityId: created.id,
              after: { source: "import", sections: sensitiveSections },
            },
            tx,
          );
      }

      if (plan.action === "UPDATE" && plan.existing) {
        const e = plan.existing;
        const beforeFields = await fieldSnapshot(tx, e.id, fieldSections);
        const has = (key: ImportFieldKey) => plan.changes.includes(key);
        const newPositionId =
          has("positionName") && plan.departmentName && row.positionName
            ? positionId(plan.departmentName, row.positionName)
            : undefined;
        await repository.updateEmployee(tx, e.id, {
          ...(has("employeeNumber") ? { employeeNumber: row.employeeNumber ?? null } : {}),
          ...(has("fullName") ? { fullName: row.fullName } : {}),
          ...(has("workEmail") ? { workEmail: row.workEmail } : {}),
          ...(has("personalEmail") ? { personalEmail: row.personalEmail } : {}),
          ...(has("phoneNumber") ? { phoneNumber: row.phoneNumber } : {}),
          ...(has("emergencyPhone") ? { emergencyPhone: row.emergencyPhone } : {}),
          ...(has("emergencyContactName")
            ? { emergencyContactName: row.emergencyContactName }
            : {}),
          ...(has("emergencyContactRelationship")
            ? { emergencyContactRelationship: row.emergencyContactRelationship }
            : {}),
          ...(has("gender") ? { gender: row.gender } : {}),
          ...(has("joinDate") ? { joinDate: toDate(row.joinDate as string) } : {}),
          ...(has("companyCode") ? { companyId: plan.companyId } : {}),
          ...(has("employmentStatusText")
            ? {
                employmentStatusId: plan.statusId,
                // KTR-D7: pindah ke Karyawan Tetap dari kategori non-PKWTT → masa kerja PKWTT mulai hari ini;
                // keluar dari PKWTT → dikosongkan. (Ke/dari PKWT & Percobaan sudah ditolak di pratinjau.)
                pkwttStartDate:
                  lookup.statuses.get(plan.statusId as string)?.category === "PERMANENT"
                    ? lookup.statuses.get(e.employmentStatusId)?.category === "PERMANENT"
                      ? e.pkwttStartDate
                      : toDate(today)
                    : null,
              }
            : {}),
          ...(newPositionId ? { positionId: newPositionId } : {}),
          ...(has("gradeName") && row.gradeName
            ? { hrLevelCode: parseHrLevelCode(row.gradeName)?.code ?? null }
            : {}),
          ...(has("workLocationName") && row.workLocationName
            ? { workLocationId: locationId(row.workLocationName) }
            : {}),
        });
        // EMP-D6: homebase baru berlaku mulai kolom file, bawaan hari ini (WIB). Tanggal yang sudah ada
        // barisnya → homebase di tanggal itu diganti (writeInitialHomebase), bukan baris kembar.
        const nextHomebase =
          has("homebaseName") && row.homebaseName ? homebaseId(row.homebaseName) : undefined;
        if (nextHomebase)
          await writeInitialHomebase(tx, {
            employeeId: e.id,
            homebaseId: nextHomebase,
            effectiveFrom: row.homebaseEffectiveFrom ?? today,
            changedBy: ctx.actor.accountId,
          });
        const todayDate = toDate(today);
        if (has("employmentStatusText"))
          await repository.createHistory(tx, {
            employeeId: e.id,
            changeType: "STATUS_CHANGED",
            effectiveDate: todayDate,
            fromStatusId: e.employmentStatusId,
            toStatusId: plan.statusId as string,
            note: "Import data karyawan",
            changedBy: ctx.actor.accountId,
          });
        if (newPositionId)
          await repository.createHistory(tx, {
            employeeId: e.id,
            changeType: "POSITION_CHANGED",
            effectiveDate: todayDate,
            fromPositionId: e.positionId,
            toPositionId: newPositionId,
            note: "Import data karyawan",
            changedBy: ctx.actor.accountId,
          });
        if (has("companyCode"))
          await repository.createHistory(tx, {
            employeeId: e.id,
            changeType: "COMPANY_CHANGED",
            effectiveDate: todayDate,
            fromCompanyId: e.companyId,
            toCompanyId: plan.companyId as string,
            note: "Import data karyawan",
            changedBy: ctx.actor.accountId,
          });
        if (plan.dailyWage)
          await writeImportDailyWage(
            tx,
            ctx,
            { id: e.id, companyId: has("companyCode") ? (plan.companyId as string) : e.companyId },
            plan.dailyWage,
            changeLookup,
          );
        if (plan.contract)
          await writeImportContract(
            tx,
            ctx,
            {
              id: e.id,
              companyId: has("companyCode") ? (plan.companyId as string) : e.companyId,
              employmentStatusId: has("employmentStatusText")
                ? (plan.statusId as string)
                : e.employmentStatusId,
            },
            plan.contract,
            audit,
          );
        // IMP-D2: satu field bisa dari dua kunci (No. SIM) → pada FILL_EMPTY hanya kunci yang masih kosong.
        const personalChanges = PERSONAL_KEYS.filter(
          (k) =>
            has(PERSONAL_FIELD[k]) &&
            (!plan.fillEmpty || isBlank(e.personal ? (e.personal[k] as unknown) : undefined)),
        );
        if (personalChanges.length > 0) {
          const data = personalData(row);
          await importRepo.upsertPersonal(
            tx,
            e.id,
            Object.fromEntries(personalChanges.map((k) => [k, data[k]])),
          );
          if (personalChanges.includes("ktpNumber")) nationalIdWritten.push(e.id);
        }
        if (has("bankName") || has("bankAccountNumber") || has("bankAccountHolder"))
          await importRepo.upsertBank(
            tx,
            e.id,
            plan.fillEmpty
              ? {
                  ...(has("bankName") ? { bankName: row.bank.bankName } : {}),
                  ...(has("bankAccountNumber") ? { accountNumber: row.bank.accountNumber } : {}),
                  ...(has("bankAccountHolder") ? { accountHolder: row.bank.accountHolder } : {}),
                }
              : row.bank,
            e.bankAccount !== null,
          );
        if (has("educationText") && row.education)
          await importRepo.createEducation(tx, {
            employeeId: e.id,
            level: row.education.level,
            schoolName: row.education.schoolName ?? row.education.level,
          });
        if (plan.repeated) await writeRepeated(tx, e.id, plan.repeated);
        pendingChanges.push({
          employeeId: e.id,
          changes: await diffSnapshots(
            tx,
            beforeFields,
            await fieldSnapshot(tx, e.id, fieldSections),
            fieldSections,
            changeLookup,
          ),
        });
        queue(plan, e.id);
        if (has("gradeName") && row.gradeName)
          levelRows.push({ row, positionId: newPositionId ?? e.positionId });
        // IMP-D3: nonaktifkan seperti deactivateEmployee (pos dilepas, riwayat, akun diblokir, audit).
        if (plan.deactivate) {
          const { reason, date } = plan.deactivate;
          await repository.updateEmployee(tx, e.id, {
            isActive: false,
            endDate: toDate(date),
            exitReason: EXIT_REASON[reason],
            orgPostId: null,
          });
          if (e.orgPostId) await syncPostManagers(tx, undefined, ctx.actor.accountId);
          // Audit PM T4: pengajuan yang menunggu karyawan ini sebagai atasan → tanpa atasan.
          await releasePendingManagerSteps(tx, e.id);
          await repository.createHistory(tx, {
            employeeId: e.id,
            changeType: "DEACTIVATED",
            effectiveDate: toDate(date),
            fromStatusId: has("employmentStatusText")
              ? (plan.statusId as string)
              : e.employmentStatusId,
            exitReason: EXIT_REASON[reason],
            note: "Import data karyawan",
            changedBy: ctx.actor.accountId,
          });
          const account = ctx.nikLogin
            ? await deactivateAccountOfEmployee(
                ctx,
                e.id,
                { authAdmin: ctx.nikLogin.authAdmin },
                tx,
              )
            : null;
          await writeAudit(
            {
              ...audit,
              action: "employee.employee.deactivate",
              entityType: "employee.employee",
              entityId: e.id,
              before: { isActive: true },
              after: {
                source: "import",
                isActive: false,
                effectiveDate: date,
                exitReason: EXIT_REASON[reason],
                account,
              },
            },
            tx,
          );
        } else if (becomesExternal(plan, lookup)) {
          await releasePendingManagerSteps(tx, e.id);
          if (ctx.nikLogin)
            await deactivateAccountOfEmployee(
              ctx,
              e.id,
              { authAdmin: ctx.nikLogin.authAdmin },
              tx,
              "employee.import",
            );
        }
        await writeAudit(
          {
            ...audit,
            action: "employee.employee.update",
            entityType: "employee.employee",
            entityId: e.id,
            before: {
              companyId: e.companyId,
              positionId: e.positionId,
              employmentStatusId: e.employmentStatusId,
            },
            after: { source: "import", changedFields: plan.changes },
          },
          tx,
        );
        // IMP-D1: karyawan pemegang bagan dilengkapi dari file (bukan karyawan baru).
        if (plan.mergeChartHolder)
          await writeAudit(
            {
              ...audit,
              action: "employee.import.chart_holder_merged",
              entityType: "employee.employee",
              entityId: e.id,
              after: { source: "import", sourceRow: plan.sourceRow },
            },
            tx,
          );
        const sections = [
          personalChanges.length > 0 && "personal",
          (plan.repeated?.family.length ?? 0) > 0 && "family",
          (has("bankName") || has("bankAccountNumber") || has("bankAccountHolder")) && "bank",
        ].filter(Boolean);
        if (sections.length > 0)
          await writeAudit(
            {
              ...audit,
              action: "employee.sensitive.write",
              entityType: "employee.employee",
              entityId: e.id,
              after: { source: "import", sections },
            },
            tx,
          );
      }
    }

    await assertNotActiveExternal(tx, ctx.actor, nationalIdWritten);

    // Karyawan tanpa perubahan data (UPSERT) tetap boleh mendapat lampiran.
    for (const plan of plans)
      if (plan.action === "SKIP" && plan.existing) queue(plan, plan.existing.id);
    const id = await importRepo.createJob(
      tx,
      {
        actorAccountId: ctx.actor.accountId,
        companyId: body.companyId ?? null,
        fileName: body.fileName,
        fileSha256: body.fileSha256,
        mode: body.mode,
        totalRows: result.counts.total,
        createdCount: result.counts.create,
        updatedCount: result.counts.update,
        skippedCount: result.counts.skip,
        errorCount: result.counts.error,
        skippedFields: result.skippedFields,
      },
      plans.flatMap((p) =>
        p.issues.map((i) => ({
          sourceRow: p.sourceRow,
          sourceColumn: null,
          field: i.field,
          code: i.code,
          severity: i.severity,
        })),
      ),
    );
    const levels = new Map<string, PositionLevel>();
    for (const [positionId, set] of levelVotes(levelRows, (r) => r.positionId))
      if (set.size === 1) levels.set(positionId, [...set][0] as PositionLevel);
    await fillEmptyPositionLevels(tx, levels, audit);
    for (const pending of pendingChanges)
      await recordFieldChanges(tx, {
        ...pending,
        actorAccountId: ctx.actor.accountId,
        source: "IMPORT",
        refId: id,
        groupId,
      });
    await importRepo.createAttachments(tx, id, attachments);
    await writeAudit(
      {
        ...audit,
        action: "employee.import.completed",
        entityType: "employee.import_job",
        entityId: id,
        after: {
          mode: body.mode,
          population: body.population,
          fileSha256: body.fileSha256,
          counts: result.counts,
          newMasterData: {
            departments: missing.departments.length,
            positions: missing.positions.length,
            grades: missing.grades.length,
            workLocations: missing.workLocations.length,
            homebases: missing.homebases.length,
          },
          skippedFields: result.skippedFields,
          attachments: attachments.length,
          // IMP-D6: sel yang diubah di layar (tanpa nilai; nilai lama/baru tercatat di riwayat karyawan).
          editedCells: summarizeEditedCells(body),
        },
      },
      tx,
    );
    return id;
  });
  return { jobId, counts: result.counts };
}

/** IMP-D6: ringkasan sel yang diubah di Pratinjau — hanya baris yang ada di file, isian unik per baris. */
function summarizeEditedCells(body: CommitBody): { count: number; rows: Record<string, string[]> } {
  const fileRows = new Set(body.rows.map((r) => r.sourceRow));
  const rows: Record<string, string[]> = {};
  for (const { sourceRow, field } of body.editedCells ?? []) {
    if (!fileRows.has(sourceRow)) continue;
    const list = rows[String(sourceRow)] ?? [];
    if (!list.includes(field)) list.push(field);
    rows[String(sourceRow)] = list;
  }
  return { count: Object.values(rows).reduce((n, list) => n + list.length, 0), rows };
}

function toJobDto(job: NonNullable<Awaited<ReturnType<typeof importRepo.findJob>>>): ImportJobDto {
  return {
    id: job.id,
    actorAccountId: job.actorAccountId,
    companyId: job.companyId,
    fileName: job.fileName,
    mode: job.mode,
    totalRows: job.totalRows,
    createdCount: job.createdCount,
    updatedCount: job.updatedCount,
    skippedCount: job.skippedCount,
    errorCount: job.errorCount,
    skippedFields: job.skippedFields,
    createdAt: job.createdAt.toISOString(),
  };
}

/** Riwayat import: SA semua; HR hanya import miliknya sendiri. */
export async function listJobs(ctx: RequestContext, query: { page: number; pageSize: number }) {
  if (!policy.canImportEmployees(ctx.actor)) throw new ForbiddenError();
  const where = ctx.actor.role === "SUPER_ADMIN" ? {} : { actorAccountId: ctx.actor.accountId };
  const { rows, total } = await importRepo.listJobs(
    where,
    (query.page - 1) * query.pageSize,
    query.pageSize,
  );
  return {
    data: rows.map((row) => toJobDto({ ...row, issues: [] })),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getJob(ctx: RequestContext, id: string) {
  if (!policy.canImportEmployees(ctx.actor)) throw new ForbiddenError();
  const job = await importRepo.findJob(id);
  if (!job || (ctx.actor.role !== "SUPER_ADMIN" && job.actorAccountId !== ctx.actor.accountId)) {
    throw new NotFoundError("Riwayat import tidak ditemukan.");
  }
  return {
    ...toJobDto(job),
    issues: job.issues.map((i) => ({
      sourceRow: i.sourceRow,
      sourceColumn: i.sourceColumn,
      field: i.field,
      code: i.code,
      severity: i.severity,
    })),
  };
}

/**
 * Profil tersimpan: bentuk lama = peta kolom saja; D-064 = `{ columns, units }` (pilihan unit ikut
 * diingat). Pilihan unit yang tidak lolos skema (mis. versi lama) diabaikan, bukan error.
 */
function mappingDto(row: { signature: string; mapping: unknown; updatedAt: Date }) {
  const stored = (row.mapping ?? {}) as Record<string, unknown>;
  const modern = typeof stored.columns === "object" && stored.columns !== null;
  const units = unitChoicesSchema.safeParse(modern ? stored.units : undefined);
  return {
    signature: row.signature,
    mapping: (modern ? stored.columns : stored) as Record<string, ImportFieldKey | null>,
    unitChoices: units.success ? units.data : {},
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getMapping(ctx: RequestContext, signature: string) {
  if (!policy.canImportEmployees(ctx.actor)) throw new ForbiddenError();
  const row = await importRepo.findMapping(signature);
  if (!row) throw new NotFoundError("Belum ada pemetaan tersimpan untuk susunan header ini.");
  return mappingDto(row);
}

export async function saveMapping(
  ctx: RequestContext,
  signature: string,
  mapping: Record<string, ImportFieldKey | null>,
  unitChoices?: Record<string, UnitChoice>,
) {
  if (!policy.canImportEmployees(ctx.actor)) throw new ForbiddenError();
  // Tanpa pilihan unit di permintaan → pilihan yang sudah tersimpan dipertahankan.
  const kept =
    unitChoices ??
    (await importRepo.findMapping(signature).then((r) => (r ? mappingDto(r).unitChoices : {})));
  const row = await importRepo.upsertMapping(
    signature,
    { columns: mapping, units: kept },
    ctx.actor.accountId,
  );
  return mappingDto(row);
}
