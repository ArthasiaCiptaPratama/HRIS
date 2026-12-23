import {
  type EmploymentCategory,
  isExternalCategory,
  type OrgUnitType,
  type PositionLevel,
} from "@hris/shared";
import type { Actor } from "../../core/access/index.ts";
import { type AuditEntry, writeAudit } from "../../core/audit.ts";
import { ForbiddenError } from "../../core/errors.ts";
import * as policy from "./organization.policy.ts";
import * as repository from "./organization.repository.ts";
import type {
  CompanyDto,
  DepartmentDto,
  EmploymentStatusDto,
  GradeDto,
  HomebaseDto,
  PositionDto,
  WorkLocationDto,
} from "./organization.schema.ts";

type Row<T> = T & { deletedAt: Date | null };

/**
 * Peta master data untuk modul lain (lewat index.ts). Baris yang di-soft delete tetap ada
 * (`deleted: true`) supaya data lama tetap punya nama, tapi tidak boleh dipilih untuk data baru.
 */
export interface MasterLookup {
  companies: Map<string, CompanyDto & { deleted: boolean }>;
  departments: Map<string, DepartmentDto & { deleted: boolean }>;
  positions: Map<string, PositionDto & { deleted: boolean }>;
  statuses: Map<string, EmploymentStatusDto & { deleted: boolean }>;
  grades: Map<string, GradeDto & { deleted: boolean }>;
  locations: Map<string, WorkLocationDto & { deleted: boolean; isHeadOffice?: boolean }>;
  /** EMP-D6: Homebase / Point of Hire. */
  homebases: Map<string, HomebaseDto & { deleted: boolean }>;
}

function toMap<T extends { id: string }>(rows: Row<T>[]) {
  return new Map(
    rows.map(({ deletedAt, ...rest }) => [rest.id, { ...rest, deleted: deletedAt !== null }]),
  ) as unknown as Map<string, T & { deleted: boolean }>;
}

export async function getMasterLookup(tx?: repository.OrganizationTx): Promise<MasterLookup> {
  const data = await repository.loadMasterData(tx);
  return {
    companies: toMap(
      data.companies.map(({ isActive, deletedAt, ...rest }) => ({
        ...rest,
        deletedAt: isActive ? deletedAt : (deletedAt ?? new Date(0)),
      })),
    ),
    departments: toMap(data.departments),
    positions: toMap(data.positions),
    statuses: toMap(data.statuses),
    grades: toMap(data.grades),
    locations: toMap(data.locations),
    homebases: toMap(data.homebases),
  };
}

/** Id status kepegawaian (termasuk yang di-soft delete) untuk kategori navigasi (D-035, grup D-038). */
export function statusIdsForCategories(
  lookup: MasterLookup,
  categories: readonly EmploymentCategory[],
): string[] {
  return [...lookup.statuses.values()]
    .filter((s) => s.category !== null && categories.includes(s.category))
    .map((s) => s.id);
}

export function positionIdsInDepartment(lookup: MasterLookup, departmentId: string): string[] {
  return [...lookup.positions.values()]
    .filter((p) => p.departmentId === departmentId)
    .map((p) => p.id);
}

/** D-052: jabatan aktif yang boleh dipakai karyawan PT ini (unit milik PT itu atau unit tanpa PT). */
export function positionAllowedForCompany(
  lookup: MasterLookup,
  positionId: string,
  companyId: string,
) {
  const position = lookup.positions.get(positionId);
  const unit = position && lookup.departments.get(position.departmentId);
  return Boolean(
    position &&
      !position.deleted &&
      unit &&
      !unit.deleted &&
      (!unit.companyId || unit.companyId === companyId),
  );
}

export function positionsForCompany(lookup: MasterLookup, companyId: string) {
  return [...lookup.positions.values()]
    .flatMap((p) => {
      const unit = lookup.departments.get(p.departmentId);
      return unit && positionAllowedForCompany(lookup, p.id, companyId)
        ? [{ id: p.id, name: p.name, unit: unit.name }]
        : [];
    })
    .sort((a, b) => a.unit.localeCompare(b.unit, "id") || a.name.localeCompare(b.name, "id"));
}

const active = <T extends { deleted: boolean }>(map: Map<string, T>) =>
  [...map.values()].filter((row) => !row.deleted).map(({ deleted: _deleted, ...rest }) => rest);

function assertCanRead(actor: Actor) {
  if (!policy.canReadMasterData(actor)) throw new ForbiddenError();
}

export async function listMasterData(actor: Actor) {
  assertCanRead(actor);
  const lookup = await getMasterLookup();
  return {
    // D-040: pilihan perusahaan hanya yang dalam cakupan aktor (SUPER_ADMIN semua).
    companies: active(lookup.companies).filter(
      (company) => actor.companyIds === null || actor.companyIds.has(company.id),
    ),
    departments: active(lookup.departments),
    positions: active(lookup.positions),
    // EXT-D7: pilihan saja; status eksternal lama tetap ada di lookup supaya datanya terbaca.
    employmentStatuses: active(lookup.statuses).filter((s) => !isExternalCategory(s.category)),
    grades: active(lookup.grades),
    // IAM-D3: akun HR yang dibatasi tidak bisa memilih lokasi Head Office (pindah/buat karyawan ke HO).
    workLocations: active(lookup.locations).filter(
      (location) => actor.hiddenEmployeeIds === undefined || !location.isHeadOffice,
    ),
    homebases: active(lookup.homebases),
  };
}

// ── D-042: master data untuk import karyawan ──────────────────────────────────
// Nama dicocokkan tanpa peka huruf besar/kecil & spasi. Yang belum ada dibuat (HR boleh MENAMBAH lewat
// import, D-042 poin 4), di dalam transaksi pemanggil, dengan audit per entitas.

export const masterKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export const positionKey = (department: string, name: string) =>
  `${masterKey(department)}|${masterKey(name)}`;

export interface MasterDataNames {
  departments: string[];
  /** D-061: induk departemen baru (kunci `masterKey` nama departemen → id unit Divisi). */
  departmentParents?: Record<string, string>;
  /**
   * D-064: jenis & induk unit baru dari import (kunci `masterKey` nama). Induk boleh unit yang juga baru
   * (`parentName`), dibuat lebih dulu.
   */
  departmentSpecs?: Record<
    string,
    {
      unitType: OrgUnitType;
      parentId: string | null;
      parentName: string | null;
      /** PT pemilik bila tanpa induk (D-052/D-064). */
      companyId?: string | null;
    }
  >;
  positions: { department: string; name: string }[];
  grades: string[];
  workLocations: string[];
  /** EMP-D6: homebase (Point of Hire). */
  homebases: string[];
}

/** Id master data aktif per kunci nama (departemen, jabatan per departemen, grade, lokasi). */
export function masterIndex(lookup: MasterLookup) {
  const live = <T extends { deleted: boolean }>(map: Map<string, T>) =>
    [...map.values()].filter((row) => !row.deleted);
  const departments = new Map(live(lookup.departments).map((d) => [masterKey(d.name), d.id]));
  const departmentName = new Map(live(lookup.departments).map((d) => [d.id, d.name]));
  const positions = new Map(
    live(lookup.positions).map((p) => [
      positionKey(departmentName.get(p.departmentId) ?? "", p.name),
      p.id,
    ]),
  );
  return {
    departments,
    positions,
    grades: new Map(live(lookup.grades).map((g) => [masterKey(g.name), g.id])),
    workLocations: new Map(live(lookup.locations).map((l) => [masterKey(l.name), l.id])),
    homebases: new Map(live(lookup.homebases).map((h) => [masterKey(h.name), h.id])),
  };
}

/**
 * D-049: kunci nama yang hanya ada di ARSIP (tidak ada padanan aktif). Import tidak boleh membuat item
 * baru bernama sama (nama unik termasuk arsip) dan tidak boleh diam-diam memulihkannya.
 */
export function archivedMasterIndex(lookup: MasterLookup) {
  const live = masterIndex(lookup);
  const keys = <T extends { name: string; deleted: boolean }>(
    map: Map<string, T>,
    active: Map<string, string>,
    key: (row: T) => string = (row) => masterKey(row.name),
  ) =>
    new Set(
      [...map.values()]
        .filter((row) => row.deleted)
        .map(key)
        .filter((k) => !active.has(k)),
    );
  const departmentName = new Map([...lookup.departments.values()].map((d) => [d.id, d.name]));
  return {
    departments: keys(lookup.departments, live.departments),
    positions: keys(lookup.positions, live.positions, (p) =>
      positionKey(departmentName.get(p.departmentId) ?? "", p.name),
    ),
    grades: keys(lookup.grades, live.grades),
    workLocations: keys(lookup.locations, live.workLocations),
    homebases: keys(lookup.homebases, live.homebases),
  };
}

/** Nama yang belum ada di master data (unik, bentuk tulisan pertama yang ditemukan dipertahankan). */
export function missingMasterData(lookup: MasterLookup, names: MasterDataNames): MasterDataNames {
  const index = masterIndex(lookup);
  const unique = (values: string[], known: Map<string, string>) => {
    const seen = new Map<string, string>();
    for (const value of values) {
      const key = masterKey(value);
      if (!known.has(key) && !seen.has(key)) seen.set(key, value.trim());
    }
    return [...seen.values()];
  };
  const positions = new Map<string, { department: string; name: string }>();
  for (const p of names.positions) {
    const key = positionKey(p.department, p.name);
    if (!index.positions.has(key) && !positions.has(key))
      positions.set(key, { department: p.department.trim(), name: p.name.trim() });
  }
  return {
    departments: unique(names.departments, index.departments),
    ...(names.departmentParents ? { departmentParents: names.departmentParents } : {}),
    ...(names.departmentSpecs ? { departmentSpecs: names.departmentSpecs } : {}),
    positions: [...positions.values()],
    grades: unique(names.grades, index.grades),
    workLocations: unique(names.workLocations, index.workLocations),
    homebases: unique(names.homebases, index.homebases),
  };
}

/** Buat master data yang belum ada; kembalikan indeks lengkap (lama + baru) untuk dipakai pemanggil. */
/**
 * ORG-D8: isi level jabatan yang MASIH KOSONG dari kode level HR di file import (jabatan yang sudah
 * ber-level tidak diubah). Mengembalikan id jabatan yang terisi; tiap pengisian diaudit.
 */
export async function fillEmptyPositionLevels(
  tx: repository.OrganizationTx,
  levels: Map<string, PositionLevel>,
  audit: Omit<AuditEntry, "action" | "entityType" | "entityId" | "after">,
): Promise<string[]> {
  const filled: string[] = [];
  for (const [positionId, level] of levels) {
    const { count } = await tx.position.updateMany({
      where: { id: positionId, level: null },
      data: { level },
    });
    if (count === 0) continue;
    filled.push(positionId);
    await writeAudit(
      {
        ...audit,
        action: "organization.position.update",
        entityType: "organization.position",
        entityId: positionId,
        before: { level: null },
        after: { level, source: "import_hr_level_code" },
      },
      tx,
    );
  }
  return filled;
}

export async function createMissingMasterData(
  tx: repository.OrganizationTx,
  lookup: MasterLookup,
  missing: MasterDataNames,
  audit: Omit<AuditEntry, "action" | "entityType" | "entityId" | "after">,
) {
  const index = masterIndex(lookup);
  const log = (entity: string, id: string, name: string) =>
    writeAudit(
      {
        ...audit,
        action: `organization.${entity}.create`,
        entityType: `organization.${entity}`,
        entityId: id,
        after: { name, source: "import" },
      },
      tx,
    );
  // D-064: unit yang induknya juga unit baru dibuat setelah induknya.
  const specOf = (name: string) => missing.departmentSpecs?.[masterKey(name)];
  const createdCompany = new Map<string, string | null>();
  const departments = [...missing.departments].sort(
    (a, b) => Number(Boolean(specOf(a)?.parentName)) - Number(Boolean(specOf(b)?.parentName)),
  );
  for (const name of departments) {
    const spec = specOf(name);
    // D-061: departemen baru dari import yang ber-Divisi ditempatkan di bawah divisinya (PT ikut induk).
    const parentId = spec?.parentId ?? missing.departmentParents?.[masterKey(name)];
    const parent = parentId ? lookup.departments.get(parentId) : undefined;
    const newParentId = spec?.parentName
      ? index.departments.get(masterKey(spec.parentName))
      : undefined;
    const placement = parent
      ? { parentId: parent.id, companyId: parent.companyId ?? spec?.companyId ?? null }
      : newParentId
        ? { parentId: newParentId, companyId: createdCompany.get(newParentId) ?? null }
        : spec?.companyId
          ? { parentId: null, companyId: spec.companyId }
          : null;
    const row = await repository.createDepartment(tx, name, placement, spec?.unitType);
    createdCompany.set(row.id, placement?.companyId ?? null);
    index.departments.set(masterKey(name), row.id);
    await log("department", row.id, name);
  }
  for (const p of missing.positions) {
    const departmentId = index.departments.get(masterKey(p.department));
    if (!departmentId) continue; // departemen wajib ada/dibuat lebih dulu (dijaga pemanggil)
    const row = await repository.createPosition(tx, departmentId, p.name);
    index.positions.set(positionKey(p.department, p.name), row.id);
    await log("position", row.id, p.name);
  }
  for (const name of missing.grades) {
    const row = await repository.createGrade(tx, name);
    index.grades.set(masterKey(name), row.id);
    await log("grade", row.id, name);
  }
  for (const name of missing.workLocations) {
    const row = await repository.createWorkLocation(tx, name);
    index.workLocations.set(masterKey(name), row.id);
    await log("work_location", row.id, name);
  }
  for (const name of missing.homebases) {
    const row = await repository.createHomebase(tx, name);
    index.homebases.set(masterKey(name), row.id);
    await log("homebase", row.id, name);
  }
  return index;
}
