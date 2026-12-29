import { type Actor, hiddenFilter } from "../../core/access/index.ts";
import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

/** Isi bila dipanggil di dalam transaksi (tidak meminta koneksi kedua dari pool). */
export type DirectoryTx = Prisma.TransactionClient;

// Direktori baca-saja untuk modul lain (lewat index.ts): data minimum karyawan & rujukan dokumen.
// Hanya karyawan "resmi" (D-045: calon onboarding yang belum disetujui bukan karyawan).

const BRIEF_SELECT = {
  id: true,
  fullName: true,
  employeeNumber: true,
  companyId: true,
  managerId: true,
  isActive: true,
  positionId: true,
  workLocationId: true,
  workLocation: { select: { isHeadOffice: true } },
  gradeId: true,
} as const;

export async function findBriefsByIds(ids: string[], tx: DirectoryTx = getPrisma()) {
  if (ids.length === 0) return [];
  return tx.employee.findMany({
    where: { id: { in: ids }, onboardingStatus: "APPROVED" },
    select: BRIEF_SELECT,
  });
}

/** Id karyawan yang masih calon onboarding (belum APPROVED). */
export async function findCandidateIds(ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await getPrisma().employee.findMany({
    where: { id: { in: ids }, onboardingStatus: { not: "APPROVED" } },
    select: { id: true },
  });
  return rows.map(({ id }) => id);
}

export async function findBriefs(filter: {
  actor?: Actor;
  companyIds: string[] | null;
  managerId: string | null;
  isActive: boolean | null;
  employeeNumbers: string[] | null;
  q: string | null;
  limit: number;
}) {
  return getPrisma().employee.findMany({
    where: {
      onboardingStatus: "APPROVED",
      ...(filter.actor ? hiddenFilter(filter.actor, "id") : {}),
      ...(filter.companyIds ? { companyId: { in: filter.companyIds } } : {}),
      ...(filter.managerId ? { managerId: filter.managerId } : {}),
      ...(filter.isActive === null ? {} : { isActive: filter.isActive }),
      ...(filter.employeeNumbers ? { employeeNumber: { in: filter.employeeNumbers } } : {}),
      ...(filter.q
        ? {
            OR: [
              { fullName: { contains: filter.q, mode: "insensitive" as const } },
              { employeeNumber: { contains: filter.q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    select: BRIEF_SELECT,
    orderBy: { fullName: "asc" },
    take: filter.limit,
  });
}

/** Id karyawan resmi yang aktif di satu PT (rekap modul lain); hanya id, tanpa data lain. */
export async function findActiveIds(
  companyId: string,
  excludedIds: string[],
  tx: DirectoryTx = getPrisma(),
) {
  const rows = await tx.employee.findMany({
    where: { companyId, isActive: true, onboardingStatus: "APPROVED", id: { notIn: excludedIds } },
    select: { id: true },
  });
  return rows.map(({ id }) => id);
}

export async function findActiveJoinDates() {
  return getPrisma().employee.findMany({
    where: { onboardingStatus: "APPROVED", isActive: true },
    select: { id: true, companyId: true, joinDate: true },
  });
}

export async function findDocumentRef(id: string) {
  return getPrisma().employeeDocument.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, employeeId: true, documentType: { select: { code: true } } },
  });
}

/** TM-D9: karyawan nonaktif dengan tanggal keluar (hak cuti keluar). */
export async function findExited(companyIds: string[] | null, actor?: Actor) {
  return getPrisma().employee.findMany({
    where: {
      onboardingStatus: "APPROVED",
      ...(actor ? hiddenFilter(actor, "id") : {}),
      isActive: false,
      endDate: { not: null },
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
    },
    select: {
      id: true,
      fullName: true,
      employeeNumber: true,
      companyId: true,
      endDate: true,
      exitReason: true,
      gradeId: true,
      isActive: true,
    },
    orderBy: { endDate: "desc" },
  });
}

export async function findExitStatus(ids: string[]) {
  return getPrisma().employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, isActive: true, endDate: true },
  });
}

/** DSB-D1: karyawan yang aktif pada sebagian rentang [from, to]. */
export async function findForAnalytics(input: {
  actor?: Actor;
  companyIds: string[] | null;
  managerId: string | null;
  from: Date;
  to: Date;
  withBirthDate: boolean;
}) {
  return getPrisma().employee.findMany({
    where: {
      onboardingStatus: "APPROVED",
      ...(input.actor ? hiddenFilter(input.actor, "id") : {}),
      joinDate: { lte: input.to },
      OR: [{ endDate: null }, { endDate: { gte: input.from } }],
      ...(input.companyIds ? { companyId: { in: input.companyIds } } : {}),
      ...(input.managerId ? { managerId: input.managerId } : {}),
    },
    select: {
      id: true,
      fullName: true,
      companyId: true,
      managerId: true,
      workLocationId: true,
      gradeId: true,
      gender: true,
      joinDate: true,
      endDate: true,
      exitReason: true,
      isActive: true,
      employmentStatusId: true,
      ...(input.withBirthDate ? { personal: { select: { birthDate: true } } } : {}),
    },
  });
}

/** TM-D33: path foto profil + data cakupan (untuk `canViewEmployee`) per karyawan resmi. */
export async function findPhotoTargets(ids: string[]) {
  if (ids.length === 0) return [];
  return getPrisma().employee.findMany({
    where: { id: { in: ids }, onboardingStatus: "APPROVED" },
    select: { id: true, companyId: true, managerId: true, photoPath: true },
  });
}

/** PAY-D12: current PT, overlapping employment dates (historical PT is unavailable). */
export function findPayslipEmployees(companyId: string, from: Date, to: Date) {
  return getPrisma().employee.findMany({
    where: {
      companyId,
      onboardingStatus: "APPROVED",
      joinDate: { lte: to },
      OR: [{ endDate: null }, { endDate: { gte: from } }],
    },
    select: { id: true, employeeNumber: true, fullName: true },
    orderBy: [{ employeeNumber: "asc" }, { id: "asc" }],
  });
}

/** PAY-D38: NIP di file impor yang tidak masuk daftar periode — data untuk menjelaskan penyebabnya. */
export function findPayslipCandidatesByNumbers(numbers: string[]) {
  if (numbers.length === 0) return Promise.resolve([]);
  return getPrisma().employee.findMany({
    where: { employeeNumber: { in: numbers } },
    select: {
      id: true,
      employeeNumber: true,
      fullName: true,
      companyId: true,
      onboardingStatus: true,
      joinDate: true,
      endDate: true,
    },
  });
}

export function findPayslipHeaders(ids: string[]) {
  return getPrisma().employee.findMany({
    where: { id: { in: ids }, onboardingStatus: "APPROVED" },
    select: {
      id: true,
      employeeNumber: true,
      fullName: true,
      companyId: true,
      positionId: true,
      gradeId: true,
      hrLevelCode: true,
      personal: { select: { birthDate: true, npwpNumber: true, ptkpStatus: true } },
      bankAccount: { select: { bankName: true, accountNumber: true } },
    },
  });
}
