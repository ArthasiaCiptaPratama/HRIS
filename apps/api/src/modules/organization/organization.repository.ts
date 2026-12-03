import type {
  EmploymentCategory,
  OrgUnitType,
  OrgUnitZone as OrgZone,
  PositionLevel,
} from "@hris/shared";
import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

export type OrganizationTx = Prisma.TransactionClient;

// Satu-satunya tempat query Prisma ke tabel skema organization (PROMPT §4).
// Master data kecil (puluhan baris) → dibaca utuh dalam satu transaksi baca.

// Tanpa `tx`: satu transaksi batch (seperti sebelumnya). Dengan `tx` (mis. riwayat EMP-D5 di dalam
// transaksi tulis yang mungkin baru membuat master): query berurutan, karena klien transaksi interaktif
// tidak boleh menjalankan query paralel.
export async function loadMasterData(tx?: OrganizationTx) {
  // Promise Prisma bersifat malas: query baru jalan saat di-await / dikirim ke $transaction.
  const [q0, q1, q2, q3, q4, q5, q6] = masterDataQueries(tx ?? getPrisma());
  const [departments, positions, statuses, grades, locations, companies, homebases] = tx
    ? [await q0, await q1, await q2, await q3, await q4, await q5, await q6]
    : await getPrisma().$transaction([q0, q1, q2, q3, q4, q5, q6]);
  return { departments, positions, statuses, grades, locations, companies, homebases };
}

function masterDataQueries(prisma: OrganizationTx) {
  return [
    prisma.department.findMany({
      select: {
        id: true,
        name: true,
        parentId: true,
        unitType: true,
        companyId: true,
        zone: true,
        deletedAt: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.position.findMany({
      select: { id: true, name: true, departmentId: true, level: true, deletedAt: true },
      orderBy: { name: "asc" },
    }),
    prisma.employmentStatus.findMany({
      select: { id: true, name: true, category: true, deletedAt: true },
      orderBy: { name: "asc" },
    }),
    prisma.grade.findMany({
      select: { id: true, name: true, deletedAt: true },
      orderBy: { name: "asc" },
    }),
    prisma.workLocation.findMany({
      select: { id: true, name: true, city: true, isHeadOffice: true, deletedAt: true },
      orderBy: { name: "asc" },
    }),
    // D-039: perusahaan dalam grup; nonaktif diperlakukan seperti dihapus untuk pilihan baru.
    prisma.company.findMany({
      select: { id: true, code: true, name: true, isActive: true, deletedAt: true },
      orderBy: { code: "asc" },
    }),
    // EMP-D6: Homebase / Point of Hire.
    prisma.homebase.findMany({
      select: { id: true, name: true, city: true, province: true, deletedAt: true },
      orderBy: { name: "asc" },
    }),
  ] as const;
}

// ── D-042: master data baru dari import (dalam transaksi pemanggil) ───────────

export async function createDepartment(
  tx: OrganizationTx,
  name: string,
  placement: { parentId: string | null; companyId: string | null } | null = null,
  unitType?: OrgUnitType,
) {
  return tx.department.create({
    data: { name, ...(placement ?? {}), ...(unitType ? { unitType } : {}) },
    select: { id: true, name: true },
  });
}

export async function createPosition(tx: OrganizationTx, departmentId: string, name: string) {
  return tx.position.create({
    data: { name, departmentId },
    select: { id: true, name: true, departmentId: true },
  });
}

export async function createGrade(tx: OrganizationTx, name: string) {
  return tx.grade.create({ data: { name }, select: { id: true, name: true } });
}

export async function createWorkLocation(tx: OrganizationTx, name: string) {
  return tx.workLocation.create({ data: { name }, select: { id: true, name: true } });
}

/** EMP-D6: homebase baru dari import (nama saja; kota/provinsi dilengkapi SA di Master Data). */
export async function createHomebase(tx: OrganizationTx, name: string) {
  return tx.homebase.create({ data: { name }, select: { id: true, name: true } });
}

// ── D-049: kelola master data (SUPER_ADMIN) ─────────────────────────────────────

export function withTransaction<T>(fn: (tx: OrganizationTx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(fn, { timeout: 30_000 });
}

const ADMIN_SELECT = { id: true, name: true, deletedAt: true, createdAt: true } as const;

/**
 * Semua baris (aktif & arsip) untuk halaman admin; tabel kecil → tanpa paginasi. Tanpa `tx`: satu
 * transaksi batch; dengan `tx` (transaksi interaktif pemanggil): berurutan, karena klien transaksi
 * interaktif tidak boleh menjalankan query paralel (peringatan pg).
 */
export async function listAdminRows(tx?: OrganizationTx) {
  const [q0, q1, q2, q3, q4, q5, q6] = adminRowQueries(tx ?? getPrisma());
  const [companies, departments, positions, statuses, grades, locations, homebases] = tx
    ? [await q0, await q1, await q2, await q3, await q4, await q5, await q6]
    : await getPrisma().$transaction([q0, q1, q2, q3, q4, q5, q6]);
  return { companies, departments, positions, statuses, grades, locations, homebases };
}

function adminRowQueries(prisma: OrganizationTx) {
  return [
    prisma.company.findMany({
      select: { ...ADMIN_SELECT, code: true, npwpNumber: true, address: true },
      orderBy: { code: "asc" },
    }),
    prisma.department.findMany({
      select: {
        ...ADMIN_SELECT,
        parentId: true,
        unitType: true,
        companyId: true,
        zone: true,
        approvalLevels: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.position.findMany({
      select: { ...ADMIN_SELECT, departmentId: true, level: true },
      orderBy: { name: "asc" },
    }),
    prisma.employmentStatus.findMany({
      select: { ...ADMIN_SELECT, category: true },
      orderBy: { name: "asc" },
    }),
    prisma.grade.findMany({ select: ADMIN_SELECT, orderBy: { name: "asc" } }),
    prisma.workLocation.findMany({
      select: {
        ...ADMIN_SELECT,
        city: true,
        address: true,
        latitude: true,
        longitude: true,
        radiusM: true,
        isHeadOffice: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.homebase.findMany({
      select: { ...ADMIN_SELECT, city: true, province: true, note: true },
      orderBy: { name: "asc" },
    }),
  ] as const;
}
export type AdminRows = Awaited<ReturnType<typeof listAdminRows>>;

export interface CompanyData {
  code: string;
  name: string;
  npwpNumber: string | null;
  address: string | null;
}
export interface WorkLocationData {
  name: string;
  city: string | null;
  address: string | null;
  latitude: Prisma.Decimal | null;
  longitude: Prisma.Decimal | null;
  radiusM: number | null;
  isHeadOffice?: boolean;
}

export const companyRepo = {
  create: (tx: OrganizationTx, data: CompanyData) =>
    tx.company.create({ data, select: { id: true } }),
  update: (tx: OrganizationTx, id: string, data: Partial<CompanyData>) =>
    tx.company.update({ where: { id }, data, select: { id: true } }),
};

export const departmentRepo = {
  create: (
    tx: OrganizationTx,
    data: {
      name: string;
      parentId: string | null;
      unitType: OrgUnitType;
      companyId: string | null;
      zone?: OrgZone | null;
    },
  ) => tx.department.create({ data, select: { id: true } }),
  update: (
    tx: OrganizationTx,
    id: string,
    data: {
      name?: string;
      parentId?: string | null;
      unitType?: OrgUnitType;
      companyId?: string | null;
      zone?: OrgZone | null;
      approvalLevels?: number | null;
    },
  ) => tx.department.update({ where: { id }, data, select: { id: true } }),
  /** Pindahkan sub-departemen ke induk lain (gabungkan departemen). */
  reparentChildren: (tx: OrganizationTx, fromId: string, toId: string) =>
    tx.department.updateMany({ where: { parentId: fromId }, data: { parentId: toId } }),
};

export const positionRepo = {
  create: (
    tx: OrganizationTx,
    data: { name: string; departmentId: string; level: PositionLevel | null },
  ) => tx.position.create({ data, select: { id: true } }),
  update: (
    tx: OrganizationTx,
    id: string,
    data: { name?: string; departmentId?: string; level?: PositionLevel | null },
  ) => tx.position.update({ where: { id }, data, select: { id: true } }),
};

export const statusRepo = {
  create: (tx: OrganizationTx, data: { name: string; category: EmploymentCategory | null }) =>
    tx.employmentStatus.create({ data, select: { id: true } }),
  update: (
    tx: OrganizationTx,
    id: string,
    data: { name?: string; category?: EmploymentCategory | null },
  ) => tx.employmentStatus.update({ where: { id }, data, select: { id: true } }),
};

export const gradeRepo = {
  create: (tx: OrganizationTx, data: { name: string }) =>
    tx.grade.create({ data, select: { id: true } }),
  update: (tx: OrganizationTx, id: string, data: { name?: string }) =>
    tx.grade.update({ where: { id }, data, select: { id: true } }),
};

export const workLocationRepo = {
  create: (tx: OrganizationTx, data: WorkLocationData) =>
    tx.workLocation.create({ data, select: { id: true } }),
  update: (tx: OrganizationTx, id: string, data: Partial<WorkLocationData>) =>
    tx.workLocation.update({ where: { id }, data, select: { id: true } }),
};

export interface HomebaseData {
  name: string;
  city: string | null;
  province: string | null;
  note: string | null;
}

/** EMP-D6: master Homebase / Point of Hire. */
export const homebaseRepo = {
  create: (tx: OrganizationTx, data: HomebaseData) =>
    tx.homebase.create({ data, select: { id: true } }),
  update: (tx: OrganizationTx, id: string, data: Partial<HomebaseData>) =>
    tx.homebase.update({ where: { id }, data, select: { id: true } }),
};

// ── Direktori baca-saja untuk modul lain (lewat index.ts): lokasi kerja & PT ──

const LOCATION_BRIEF_SELECT = {
  id: true,
  name: true,
  city: true,
  latitude: true,
  longitude: true,
  radiusM: true,
} as const;

export function findWorkLocationsByIds(ids: string[]) {
  return getPrisma().workLocation.findMany({
    where: { id: { in: ids } },
    select: LOCATION_BRIEF_SELECT,
  });
}

export function findGeofencedWorkLocations() {
  return getPrisma().workLocation.findMany({
    where: {
      deletedAt: null,
      latitude: { not: null },
      longitude: { not: null },
      radiusM: { not: null },
    },
    select: LOCATION_BRIEF_SELECT,
  });
}

/** TM-D7: semua lokasi kerja aktif (tanpa syarat geofence). */
export function findActiveWorkLocations() {
  return getPrisma().workLocation.findMany({
    where: { deletedAt: null },
    select: LOCATION_BRIEF_SELECT,
    orderBy: { name: "asc" },
  });
}

/** TM-D6: semua grade aktif. */
export function findActiveGrades() {
  return getPrisma().grade.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export function findEmploymentStatusCategories(ids: string[]) {
  return getPrisma().employmentStatus.findMany({
    where: { id: { in: ids } },
    select: { id: true, category: true },
  });
}

export function countCompaniesById(id: string) {
  return getPrisma().company.count({ where: { id } });
}

export type ArchivableEntity =
  | "company"
  | "department"
  | "position"
  | "employmentStatus"
  | "grade"
  | "workLocation"
  | "homebase";

/** Arsip (deletedAt diisi) / pulihkan (null). */
export async function setArchived(
  tx: OrganizationTx,
  entity: ArchivableEntity,
  id: string,
  at: Date | null,
) {
  const data = { deletedAt: at };
  switch (entity) {
    case "company":
      return tx.company.update({ where: { id }, data, select: { id: true } });
    case "department":
      return tx.department.update({ where: { id }, data, select: { id: true } });
    case "position":
      return tx.position.update({ where: { id }, data, select: { id: true } });
    case "employmentStatus":
      return tx.employmentStatus.update({ where: { id }, data, select: { id: true } });
    case "grade":
      return tx.grade.update({ where: { id }, data, select: { id: true } });
    case "workLocation":
      return tx.workLocation.update({ where: { id }, data, select: { id: true } });
    case "homebase":
      return tx.homebase.update({ where: { id }, data, select: { id: true } });
  }
}

/** Hapus permanen; FK `ON DELETE RESTRICT` menolak bila masih dirujuk data mana pun (P2003). */
export async function hardDelete(tx: OrganizationTx, entity: ArchivableEntity, id: string) {
  const where = { id };
  switch (entity) {
    case "company":
      return tx.company.delete({ where, select: { id: true } });
    case "department":
      return tx.department.delete({ where, select: { id: true } });
    case "position":
      return tx.position.delete({ where, select: { id: true } });
    case "employmentStatus":
      return tx.employmentStatus.delete({ where, select: { id: true } });
    case "grade":
      return tx.grade.delete({ where, select: { id: true } });
    case "workLocation":
      return tx.workLocation.delete({ where, select: { id: true } });
    case "homebase":
      return tx.homebase.delete({ where, select: { id: true } });
  }
}

// ── D-051: pos jabatan ─────────────────────────────────────────────────────────

const POST_SELECT = {
  id: true,
  code: true,
  positionId: true,
  reportsToId: true,
  functionalReportsToId: true,
  headcount: true,
  sortOrder: true,
  deletedAt: true,
  position: {
    select: {
      name: true,
      level: true,
      deletedAt: true,
      departmentId: true,
      department: {
        select: { name: true, unitType: true, companyId: true, parentId: true, deletedAt: true },
      },
    },
  },
} as const;

/** Semua pos (aktif & arsip) beserta jabatan & unitnya; tabel kecil (ratusan baris) → tanpa paginasi. */
export function listPostRows(tx?: OrganizationTx) {
  return (tx ?? getPrisma()).orgPost.findMany({
    select: POST_SELECT,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
}
export type PostRow = Awaited<ReturnType<typeof listPostRows>>[number];

export interface PostData {
  code?: string | null;
  positionId?: string;
  reportsToId?: string | null;
  functionalReportsToId?: string | null;
  headcount?: number;
  sortOrder?: number;
}

export const postRepo = {
  create: (tx: OrganizationTx, data: PostData & { positionId: string }) =>
    tx.orgPost.create({ data, select: { id: true } }),
  update: (tx: OrganizationTx, id: string, data: PostData) =>
    tx.orgPost.update({ where: { id }, data, select: { id: true } }),
  setArchived: (tx: OrganizationTx, id: string, at: Date | null) =>
    tx.orgPost.update({ where: { id }, data: { deletedAt: at }, select: { id: true } }),
  delete: (tx: OrganizationTx, id: string) =>
    tx.orgPost.delete({ where: { id }, select: { id: true } }),
};

export async function getOrgChartRevision(tx?: OrganizationTx): Promise<number> {
  const state = await (tx ?? getPrisma()).orgChartState.findUniqueOrThrow({ where: { id: 1 } });
  return state.revision;
}

export async function readOrgChartRevision(tx: OrganizationTx): Promise<number> {
  const [state] = await tx.$queryRaw<{ revision: number }[]>`
    SELECT revision FROM organization.org_chart_state WHERE id = 1 FOR SHARE
  `;
  if (!state) throw new Error("organization: missing org-chart singleton");
  return state.revision;
}

/** UPDATE locks the singleton until commit; preview locks without increasing the revision. */
export async function lockOrgChartRevision(
  tx: OrganizationTx,
  baseRevision?: number,
  preview = false,
): Promise<number | null> {
  const rows = await tx.$queryRaw<{ revision: number }[]>`
    UPDATE organization.org_chart_state
    SET revision = revision + ${preview ? 0 : 1}, updated_at = CURRENT_TIMESTAMP
    WHERE id = 1 AND (${baseRevision ?? null}::integer IS NULL OR revision = ${baseRevision ?? null})
    RETURNING revision
  `;
  return rows[0]?.revision ?? null;
}

// ── TM-D47/D52: tingkat atasan approval per unit ───────────────────────────────

/** Pohon unit (aktif & arsip) untuk pewarisan tingkat atasan; tabel kecil → dibaca utuh. */
export function listUnitApprovalLevels(tx?: OrganizationTx) {
  return (tx ?? getPrisma()).department.findMany({
    select: { id: true, parentId: true, approvalLevels: true },
  });
}

export async function findPositionDepartmentId(
  positionId: string,
  tx?: OrganizationTx,
): Promise<string | null> {
  const row = await (tx ?? getPrisma()).position.findUnique({
    where: { id: positionId },
    select: { departmentId: true },
  });
  return row?.departmentId ?? null;
}
