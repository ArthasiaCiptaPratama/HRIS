import type { Actor } from "../../core/access/index.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import { getMasterLookup } from "../organization/index.ts";
import * as repository from "./directory.repository.ts";
import { canViewEmployee } from "./employee.policy.ts";
import { signPhotoUrls } from "./employee.service.ts";

// Interface baca-saja karyawan untuk modul lain (asset, dan pengganti adapter sementara attendance).
// Data sensitif (PLAN §4.2) tidak pernah ikut; hanya identitas kerja minimum untuk keputusan akses.

export interface EmployeeBrief {
  id: string;
  fullName: string;
  employeeNumber: string | null;
  companyId: string;
  managerId: string | null;
  isActive: boolean;
  positionId: string;
  workLocationId: string | null;
  isHeadOffice?: boolean;
  gradeId: string | null;
}

/** Ringkasan karyawan resmi per id (yang tidak ada / calon onboarding tidak ikut). */
export async function getEmployeeBriefs(
  ids: string[],
  tx?: repository.DirectoryTx,
): Promise<Map<string, EmployeeBrief>> {
  const rows = await repository.findBriefsByIds([...new Set(ids)], tx);
  return new Map(
    rows.map(({ workLocation, ...row }) => [
      row.id,
      { ...row, isHeadOffice: workLocation?.isHeadOffice ?? false },
    ]),
  );
}

/** PK-T2 (1): id yang masih calon onboarding, untuk menolak calon dengan 422 alih-alih 404. */
export async function getCandidateEmployeeIds(ids: string[]): Promise<Set<string>> {
  return new Set(await repository.findCandidateIds([...new Set(ids)]));
}

/**
 * Karyawan resmi dalam cakupan: `companyIds` null = semua PT; `managerId` = bawahan langsung (D-009);
 * `employeeNumbers` = cocok persis nomor induk (import).
 */
export async function listEmployeeBriefs(filter: {
  actor?: Actor;
  companyIds?: string[] | null;
  managerId?: string | null;
  isActive?: boolean | null;
  employeeNumbers?: string[] | null;
  q?: string | null;
  limit?: number;
}): Promise<EmployeeBrief[]> {
  const rows = await repository.findBriefs({
    ...(filter.actor ? { actor: filter.actor } : {}),
    companyIds: filter.companyIds ?? null,
    managerId: filter.managerId ?? null,
    isActive: filter.isActive ?? null,
    employeeNumbers: filter.employeeNumbers ? [...new Set(filter.employeeNumbers)] : null,
    q: filter.q?.trim() || null,
    limit: Math.min(filter.limit ?? 5000, 5000),
  });
  return rows.map(({ workLocation, ...row }) => ({
    ...row,
    isHeadOffice: workLocation?.isHeadOffice ?? false,
  }));
}

/** Id karyawan resmi yang aktif di satu PT tanpa `excludedIds` (rekap PK); cakupan dicek pemanggil. */
export function listActiveEmployeeIds(
  companyId: string,
  excludedIds: string[],
  tx?: repository.DirectoryTx,
): Promise<string[]> {
  return repository.findActiveIds(companyId, excludedIds, tx);
}

/** Karyawan aktif resmi beserta tanggal masuk (jatah cuti 1 Januari, modul leave). */
export async function listActiveEmployeeJoinDates(): Promise<
  { id: string; companyId: string; joinDate: Date }[]
> {
  return repository.findActiveJoinDates();
}

/** Rujukan dokumen karyawan (pemilik & kode jenis) untuk validasi lampiran di modul lain. */
export async function getEmployeeDocumentRef(
  documentId: string,
): Promise<{ id: string; employeeId: string; typeCode: string } | null> {
  const row = await repository.findDocumentRef(documentId);
  return row ? { id: row.id, employeeId: row.employeeId, typeCode: row.documentType.code } : null;
}

export interface ExitedEmployeeBrief {
  id: string;
  fullName: string;
  employeeNumber: string | null;
  companyId: string;
  endDate: Date;
  exitReason: string | null;
  gradeId: string | null;
  isActive: boolean;
}

/** TM-D9: karyawan resmi nonaktif dengan tanggal keluar; `companyIds` null = semua PT. */
export async function listExitedEmployees(
  companyIds: string[] | null = null,
  actor?: Actor,
): Promise<ExitedEmployeeBrief[]> {
  const rows = await repository.findExited(companyIds, actor);
  return rows.map((row) => ({
    ...row,
    endDate: row.endDate as Date,
    exitReason: row.exitReason ?? null,
  }));
}

/** TM-D9: status aktif & tanggal keluar terkini per karyawan. */
export async function getEmployeeExitStatuses(
  ids: string[],
): Promise<Map<string, { isActive: boolean; endDate: Date | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await repository.findExitStatus([...new Set(ids)]);
  return new Map(rows.map((row) => [row.id, { isActive: row.isActive, endDate: row.endDate }]));
}

export interface AnalyticsEmployeeBrief {
  id: string;
  fullName: string;
  companyId: string;
  managerId: string | null;
  workLocationId: string | null;
  gradeId: string | null;
  gender: string | null;
  joinDate: Date;
  endDate: Date | null;
  exitReason: string | null;
  isActive: boolean;
  employmentStatusId: string | null;
  /** Hanya diisi bila `withBirthDate` (pemanggil berhak atas data pribadi). */
  birthDate: Date | null;
}

/** DSB-D1: karyawan resmi yang aktif pada sebagian rentang [from, to]. Baca-saja. */
export async function listAnalyticsEmployees(input: {
  actor?: Actor;
  companyIds?: string[] | null;
  managerId?: string | null;
  from: Date;
  to: Date;
  withBirthDate: boolean;
}): Promise<AnalyticsEmployeeBrief[]> {
  const rows = await repository.findForAnalytics({
    ...(input.actor ? { actor: input.actor } : {}),
    companyIds: input.companyIds ?? null,
    managerId: input.managerId ?? null,
    from: input.from,
    to: input.to,
    withBirthDate: input.withBirthDate,
  });
  return rows.map((row) => {
    const personal = (row as { personal?: { birthDate: Date | null } | null }).personal;
    return {
      id: row.id,
      fullName: row.fullName,
      companyId: row.companyId,
      managerId: row.managerId,
      workLocationId: row.workLocationId,
      gradeId: row.gradeId,
      gender: row.gender ?? null,
      joinDate: row.joinDate,
      endDate: row.endDate,
      exitReason: row.exitReason ?? null,
      isActive: row.isActive,
      employmentStatusId: row.employmentStatusId ?? null,
      birthDate: personal?.birthDate ?? null,
    };
  });
}

/**
 * TM-D33: URL foto profil bertanda tangan (berlaku singkat, sama dengan daftar/detail karyawan) per karyawan,
 * HANYA untuk karyawan yang fotonya juga ditampilkan Personnel Management ke aktor yang sama
 * (`canViewEmployee`: SA; HR PT-nya; MANAGER bawahan langsung; diri sendiri). Tanpa foto / tak berhak → tidak ada
 * di map. Bukan selfie absen.
 */
export async function getEmployeePhotoUrls(
  ctx: { actor: Actor; storage?: StorageAdmin | undefined },
  employeeIds: string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (employeeIds.length === 0) return result;
  const rows = (await repository.findPhotoTargets([...new Set(employeeIds)])).filter(
    (row) =>
      row.photoPath !== null &&
      canViewEmployee(ctx.actor, {
        employeeId: row.id,
        companyId: row.companyId,
        managerId: row.managerId,
      }),
  );
  const signed = await signPhotoUrls(
    ctx,
    rows.map((row) => row.photoPath),
  );
  for (const row of rows) {
    const url = row.photoPath ? signed.get(row.photoPath) : undefined;
    if (url) result.set(row.id, url);
  }
  return result;
}

/** PAY-D12: employees active at any point in the calendar period, using their current PT. */
export const listPayslipEmployees = (companyId: string, from: Date, to: Date) =>
  repository.findPayslipEmployees(companyId, from, to);

/**
 * PAY-D38: karyawan ber-NIP tertentu (semua PT/status) + nama PT, untuk menjelaskan kenapa NIP tidak masuk daftar
 * periode. Payroll wajib menyaring nama/PT dengan cakupan aktor sebelum dikirim.
 */
export async function findPayslipCandidates(numbers: string[]) {
  const [rows, lookup] = await Promise.all([
    repository.findPayslipCandidatesByNumbers([...new Set(numbers)]),
    getMasterLookup(),
  ]);
  return new Map(
    rows.flatMap((row) =>
      row.employeeNumber
        ? [
            [
              row.employeeNumber,
              {
                id: row.id,
                fullName: row.fullName,
                companyId: row.companyId,
                companyName: lookup.companies.get(row.companyId)?.name ?? null,
                approved: row.onboardingStatus === "APPROVED",
                joinDate: row.joinDate,
                endDate: row.endDate,
              },
            ] as const,
          ]
        : [],
    ),
  );
}

/** Sensitive read interface: payroll must apply its own access policy before returning these fields. */
export async function getPayslipHeaders(employeeIds: string[]) {
  const [rows, lookup] = await Promise.all([
    repository.findPayslipHeaders([...new Set(employeeIds)]),
    getMasterLookup(),
  ]);
  return new Map(
    rows.map((row) => {
      const position = lookup.positions.get(row.positionId);
      return [
        row.id,
        {
          employeeNumber: row.employeeNumber,
          fullName: row.fullName,
          jobPosition: position?.name ?? "-",
          organization: position
            ? (lookup.departments.get(position.departmentId)?.name ?? "-")
            : "-",
          companyName: lookup.companies.get(row.companyId)?.name ?? "-",
          gradeLevel:
            [
              row.gradeId ? lookup.grades.get(row.gradeId)?.name : null,
              row.hrLevelCode ?? position?.level,
            ]
              .filter(Boolean)
              .join(" / ") || "-",
          ptkp: row.personal?.ptkpStatus?.replace(/^(TK|K)([0-3])$/, "$1/$2") ?? null,
          npwp: row.personal?.npwpNumber ?? null,
          bankName: row.bankAccount?.bankName ?? null,
          accountNumber: row.bankAccount?.accountNumber ?? null,
          birthDate: row.personal?.birthDate?.toISOString().slice(0, 10) ?? null,
        },
      ];
    }),
  );
}
