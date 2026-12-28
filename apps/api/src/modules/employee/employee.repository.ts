import { CATEGORIES_BY_GROUP } from "@hris/shared";
import { type Actor, hiddenFilter } from "../../core/access/index.ts";
import { getPrisma } from "../../core/db.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { FieldChangesQuery } from "./employee.schema.ts";
import { listEntries as listHomebaseEntries } from "./homebase.repository.ts";

/** EMP-D6: jumlah baris riwayat homebase di detail karyawan. */
export const DETAIL_HOMEBASE_LIMIT = 20;

// Satu-satunya tempat query Prisma ke tabel skema employee (PROMPT §4).
// Tidak ada `include` ke tabel modul lain: nama jabatan/status dirakit service dari modul organization.

export type EmployeeTx = Prisma.TransactionClient;
export type EmployeeWhere = Prisma.EmployeeWhereInput;
export type EmployeeOrderBy = Prisma.EmployeeOrderByWithRelationInput;

// Kolom daftar dipilih eksplisit: data sensitif (tabel terpisah) tidak pernah ikut ter-select.
export const LIST_SELECT = {
  id: true,
  employeeNumber: true,
  fullName: true,
  workEmail: true,
  phoneNumber: true,
  gender: true,
  joinDate: true,
  endDate: true,
  contractStage: true,
  contractEndDate: true,
  isActive: true,
  exitReason: true,
  employmentStatusId: true,
  companyId: true,
  positionId: true,
  workLocationId: true,
  gradeId: true,
  // EMP-D6: homebase sekarang (kolom turunan dari employee_homebases).
  homebaseId: true,
  managerId: true,
  // D-051/D-053: pos jabatan & atasan manual.
  orgPostId: true,
  managerOverride: true,
  photoPath: true,
  manager: { select: { id: true, fullName: true } },
} satisfies Prisma.EmployeeSelect;

export type EmployeeRow = Prisma.EmployeeGetPayload<{ select: typeof LIST_SELECT }>;

export async function withTransaction<T>(run: (tx: EmployeeTx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(run);
}

export async function listEmployees(
  where: EmployeeWhere,
  orderBy: EmployeeOrderBy[],
  skip: number,
  take: number,
) {
  const prisma = getPrisma();
  const [rows, total] = await prisma.$transaction([
    prisma.employee.findMany({ where, orderBy, skip, take, select: LIST_SELECT }),
    prisma.employee.count({ where }),
  ]);
  return { rows, total };
}

export const countEmployees = (where: EmployeeWhere) => getPrisma().employee.count({ where });

/** Opsi C (sort `thlStreak`): semua id yang cocok, urut nama sebagai dasar urutan stabil. */
export async function listEmployeeIds(where: EmployeeWhere) {
  const rows = await getPrisma().employee.findMany({
    where,
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export function listEmployeesByIds(ids: string[]) {
  return getPrisma().employee.findMany({ where: { id: { in: ids } }, select: LIST_SELECT });
}

export async function countByStatus(where: EmployeeWhere) {
  return getPrisma().employee.groupBy({
    by: ["employmentStatusId", "isActive", "contractStage"],
    where,
    _count: { _all: true },
    orderBy: { employmentStatusId: "asc" },
  });
}

export function findEmployeeAccountRefTarget(id: string) {
  return getPrisma().employee.findUnique({
    where: { id },
    select: {
      id: true,
      fullName: true,
      companyId: true,
      managerId: true,
      onboardingStatus: true,
    },
  });
}

export async function findEmployee(id: string, tx: EmployeeTx = getPrisma()) {
  return tx.employee.findUnique({
    where: { id },
    select: {
      ...LIST_SELECT,
      pkwttStartDate: true,
      // ORG-D8: kode level HR asli (penanda di detail).
      hrLevelCode: true,
      emergencyPhone: true,
      emergencyContactName: true,
      emergencyContactRelationship: true,
      onboardingStatus: true,
    },
  });
}

export async function findEmployeeParts(id: string, include: { personal: boolean; bank: boolean }) {
  const prisma = getPrisma();
  // Bagian sensitif hanya di-query bila boleh (tidak dibaca lalu dibuang).
  const [
    educations,
    trainings,
    histories,
    personal,
    familyMembers,
    bankAccount,
    workExperiences,
    homebases,
  ] = await Promise.all([
    prisma.education.findMany({
      where: { employeeId: id },
      select: {
        id: true,
        schoolName: true,
        major: true,
        graduationYear: true,
        level: true,
        // D-059
        entryYear: true,
      },
      orderBy: [{ graduationYear: "desc" }, { createdAt: "desc" }],
    }),
    prisma.training.findMany({
      where: { employeeId: id },
      select: {
        id: true,
        trainingField: true,
        organizer: true,
        duration: true,
        trainingYear: true,
        // D-054 (Arsip 1a)
        type: true,
        startDate: true,
        endDate: true,
        hours: true,
        cost: true,
        // D-059: nomor sertifikat (sertifikasi dari Formulir Data Karyawan).
        certificateNumber: true,
      },
      orderBy: [{ trainingYear: "desc" }, { createdAt: "desc" }],
    }),
    prisma.employmentHistory.findMany({
      where: { employeeId: id },
      orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
      take: 50,
    }),
    include.personal ? prisma.employeePersonal.findUnique({ where: { employeeId: id } }) : null,
    include.personal
      ? prisma.familyMember.findMany({
          where: { employeeId: id },
          select: {
            id: true,
            name: true,
            relationship: true,
            address: true,
            birthDate: true,
            phoneNumber: true,
            // D-059: data keluarga lengkap dari Formulir Data Karyawan.
            gender: true,
            birthPlace: true,
            education: true,
            occupation: true,
            ageAtEntry: true,
            workAddress: true,
            relationDetail: true,
            isDeceased: true,
          },
          orderBy: { createdAt: "asc" },
        })
      : null,
    include.bank
      ? prisma.employeeBankAccount.findUnique({
          where: { employeeId: id },
          select: { bankName: true, accountNumber: true, accountHolder: true },
        })
      : null,
    // D-054 (Arsip 1a): riwayat kerja sebelum bergabung (data kerja, bukan sensitif).
    prisma.workExperience.findMany({
      where: { employeeId: id },
      select: {
        id: true,
        companyName: true,
        position: true,
        startYear: true,
        endYear: true,
        description: true,
      },
      orderBy: [{ startYear: "desc" }, { createdAt: "desc" }],
    }),
    // EMP-D6: riwayat homebase (data kerja), dipangkas 20 terbaru.
    listHomebaseEntries(id, DETAIL_HOMEBASE_LIMIT),
  ]);
  return {
    educations,
    trainings,
    histories,
    personal,
    familyMembers,
    bankAccount,
    workExperiences,
    homebases,
  };
}

/**
 * ORG-D9: pilihan atasan manual = karyawan aktif yang sudah disetujui (apa pun role akunnya), dalam PT
 * `companyIds` (null = semua PT, SUPER_ADMIN; D-040).
 */
export function findActiveApprovedBriefs(companyIds: readonly string[] | null, actor?: Actor) {
  return getPrisma().employee.findMany({
    where: {
      ...((actor && hiddenFilter(actor, "id")) || {}),
      isActive: true,
      onboardingStatus: "APPROVED",
      ...(companyIds === null ? {} : { companyId: { in: [...companyIds] } }),
    },
    select: { id: true, fullName: true, employeeNumber: true, positionId: true },
    orderBy: { fullName: "asc" },
  });
}

export async function findManyByIds(ids: string[]) {
  if (ids.length === 0) return [];
  return getPrisma().employee.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      fullName: true,
      employeeNumber: true,
      positionId: true,
      isActive: true,
      onboardingStatus: true,
    },
    orderBy: { fullName: "asc" },
  });
}

export async function setPhotoPath(
  id: string,
  photoPath: string | null,
  tx: EmployeeTx = getPrisma(),
) {
  return tx.employee.update({ where: { id }, data: { photoPath } });
}

/** Nama & lokasi kerja pegawai milik akun pengubah (riwayat "diubah oleh"). */
export async function findChangerEmployees(ids: string[]) {
  if (ids.length === 0) return [];
  return getPrisma().employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, fullName: true, workLocationId: true },
  });
}

/** Rantai atasan ke atas (untuk mencegah siklus manager_id). */
export async function findManagerId(id: string, tx: EmployeeTx = getPrisma()) {
  const row = await tx.employee.findUnique({ where: { id }, select: { managerId: true } });
  return row?.managerId ?? null;
}

/** Direktori: `companyIds` null = semua PT (D-040). */
export async function listActiveForStructure(companyIds: readonly string[] | null, actor?: Actor) {
  return getPrisma().employee.findMany({
    where: {
      ...((actor && hiddenFilter(actor, "id")) || {}),
      isActive: true,
      // D-045: calon onboarding belum masuk struktur organisasi.
      onboardingStatus: "APPROVED",
      ...(companyIds === null ? {} : { companyId: { in: [...companyIds] } }),
    },
    select: { id: true, fullName: true, employeeNumber: true, positionId: true, managerId: true },
    orderBy: { fullName: "asc" },
  });
}

/** D-040: PT per karyawan (cakupan akun di iam). */
export async function findCompanyIds(ids: string[]) {
  if (ids.length === 0) return [];
  return getPrisma().employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, companyId: true },
  });
}

/**
 * IAM-D3: id semua karyawan (aktif, nonaktif, calon, terhapus-lunak) yang lokasi kerjanya kini berpenanda
 * Head Office — disembunyikan dari akun HR yang dibatasi.
 */
export async function findHeadOfficeEmployeeIds() {
  const rows = await getPrisma().employee.findMany({
    where: { workLocation: { isHeadOffice: true } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** D-040: id karyawan di perusahaan tertentu (cakupan akun HR di iam). */
export async function findIdsInCompanies(companyIds: string[], actor?: Actor) {
  if (companyIds.length === 0) return [];
  const rows = await getPrisma().employee.findMany({
    where: { ...((actor && hiddenFilter(actor, "id")) || {}), companyId: { in: companyIds } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** D-040: PT tempat karyawan terdaftar (untuk cakupan direktori MANAGER/EMPLOYEE). */
export async function findCompanyId(id: string) {
  const row = await getPrisma().employee.findUnique({ where: { id }, select: { companyId: true } });
  return row?.companyId ?? null;
}

/**
 * PT + status onboarding karyawan milik aktor (dimuat setiap request). `internalOnly` (IAM-D6): `null` untuk
 * karyawan eksternal; disaring di `where` karena `select` relasi menambah satu query per request.
 */
export async function findActorEmployee(id: string, internalOnly = false) {
  return getPrisma().employee.findUnique({
    where: {
      id,
      ...(internalOnly
        ? {
            employmentStatus: {
              OR: [{ category: null }, { category: { notIn: [...CATEGORIES_BY_GROUP.EXTERNAL] } }],
            },
          }
        : {}),
    },
    select: {
      companyId: true,
      isActive: true,
      onboardingStatus: true,
      completionRequired: true,
      completionSubmittedAt: true,
      // EMP-D11: verifikasi identitas karyawan existing yang diundang (kunci wizard).
      employeeNumber: true,
      identityVerifiedAt: true,
      identityCheckFailures: true,
      personal: { select: { birthDate: true } },
      // ORG-D9: atasan = punya bawahan langsung aktif (indeks manager_id).
      _count: {
        select: { subordinates: { where: { isActive: true, onboardingStatus: "APPROVED" } } },
      },
    },
  });
}

/** EMP-D2/D4: email pribadi (unik) dari profil tambah/ubah; null = dikosongkan. */
export async function setPersonalEmail(tx: EmployeeTx, id: string, personalEmail: string | null) {
  await tx.employee.update({ where: { id }, data: { personalEmail } });
}

/** EMP-D4: nilai JSON kosong (kolom `driving_license_numbers` dikosongkan saat ubah). */
export const JSON_NULL = Prisma.DbNull;

/** EMP-D4: ganti seluruh anggota keluarga (HR ubah langsung) — semua kolom ikut. */
export async function replaceFamilyMembers(
  tx: EmployeeTx,
  employeeId: string,
  members: Omit<Prisma.FamilyMemberCreateManyInput, "employeeId">[],
) {
  await tx.familyMember.deleteMany({ where: { employeeId } });
  if (members.length)
    await tx.familyMember.createMany({ data: members.map((m) => ({ ...m, employeeId })) });
}

/** EMP-D4: rekening saat ini (untuk tahu ada/tidak & apakah berubah). */
export function findBankAccount(tx: EmployeeTx, employeeId: string) {
  return tx.employeeBankAccount.findUnique({ where: { employeeId } });
}

export async function createEmployee(tx: EmployeeTx, data: Prisma.EmployeeUncheckedCreateInput) {
  return tx.employee.create({ data, select: { id: true } });
}

export async function updateEmployee(
  tx: EmployeeTx,
  id: string,
  data: Prisma.EmployeeUncheckedUpdateInput,
) {
  return tx.employee.update({ where: { id }, data, select: { id: true } });
}

export async function createHistory(
  tx: EmployeeTx,
  data: Prisma.EmploymentHistoryUncheckedCreateInput,
) {
  return tx.employmentHistory.create({ data, select: { id: true } });
}

export async function countActiveSubordinates(id: string) {
  return getPrisma().employee.count({ where: { managerId: id, isActive: true } });
}

/** Dashboard: baris minimal karyawan dalam cakupan (agregat dihitung di service; skala ribuan baris). */
export async function listForDashboard(where: EmployeeWhere) {
  return getPrisma().employee.findMany({
    where,
    select: {
      isActive: true,
      joinDate: true,
      employmentStatusId: true,
      positionId: true,
      workLocationId: true,
      educations: { select: { level: true } },
    },
  });
}

/**
 * D-065: baris minimal untuk pivot dashboard (agregat di service). Kolom pribadi (`personal`) hanya
 * diambil bila pivot memakai dimensi sensitif dan aktor berhak (dicek service sebelum memanggil).
 */
export async function listForPivot(where: EmployeeWhere, withPersonal: boolean) {
  return getPrisma().employee.findMany({
    where,
    select: {
      isActive: true,
      joinDate: true,
      gender: true,
      companyId: true,
      employmentStatusId: true,
      positionId: true,
      workLocationId: true,
      gradeId: true,
      educations: { select: { level: true } },
      ...(withPersonal
        ? { personal: { select: { birthDate: true, religion: true, maritalStatus: true } } }
        : {}),
    },
  });
}

// ── D-049: dukungan master data untuk modul organization (lewat index.ts, disuntik di app.ts) ──

export type MasterRefKind = "company" | "position" | "status" | "grade" | "location" | "homebase";

const MASTER_REF_COLUMN = {
  company: "companyId",
  position: "positionId",
  status: "employmentStatusId",
  grade: "gradeId",
  location: "workLocationId",
  homebase: "homebaseId",
} as const;

/** Jumlah karyawan (aktif & total) per id master data. */
export async function countByMasterRef(kind: MasterRefKind) {
  const column = MASTER_REF_COLUMN[kind];
  const rows = await getPrisma().employee.groupBy({
    by: [column, "isActive", "onboardingStatus"],
    _count: { _all: true },
  });
  const result = new Map<string, { active: number; total: number }>();
  for (const row of rows) {
    const id = (row as Record<string, unknown>)[column];
    if (typeof id !== "string") continue;
    const entry = result.get(id) ?? { active: 0, total: 0 };
    // `total` termasuk calon onboarding (nomor induknya memakai kode PT, D-045); `active` tidak.
    entry.total += row._count._all;
    if (row.isActive && row.onboardingStatus === "APPROVED") entry.active += row._count._all;
    result.set(id, entry);
  }
  if (kind === "homebase") {
    // EMP-D6: `total` = karyawan yang pernah memakai homebase ini (riwayat; nilai sekarang selalu dari
    // riwayat), supaya homebase yang hanya tersisa di riwayat tetap dianggap "dipakai".
    const used = await getPrisma().employeeHomebase.groupBy({
      by: ["homebaseId", "employeeId"],
    });
    const totals = new Map<string, number>();
    for (const row of used) totals.set(row.homebaseId, (totals.get(row.homebaseId) ?? 0) + 1);
    for (const [id, total] of totals) {
      const entry = result.get(id) ?? { active: 0, total: 0 };
      entry.total = Math.max(entry.total, total);
      result.set(id, entry);
    }
  }
  return result;
}

/** Pindahkan rujukan karyawan (+ riwayat untuk jabatan/status) dari satu master data ke yang lain. */
export async function reassignMasterRef(
  tx: EmployeeTx,
  kind: Exclude<MasterRefKind, "company">,
  fromId: string,
  toId: string,
) {
  const column = MASTER_REF_COLUMN[kind];
  const employees = await tx.employee.updateMany({
    where: { [column]: fromId },
    data: { [column]: toId },
  });
  let histories = 0;
  if (kind === "position" || kind === "status") {
    const [from, to] =
      kind === "position" ? ["fromPositionId", "toPositionId"] : ["fromStatusId", "toStatusId"];
    histories += (
      await tx.employmentHistory.updateMany({
        where: { [from as string]: fromId },
        data: { [from as string]: toId },
      })
    ).count;
    histories += (
      await tx.employmentHistory.updateMany({
        where: { [to as string]: fromId },
        data: { [to as string]: toId },
      })
    ).count;
  }
  if (kind === "homebase") {
    // EMP-D6: riwayat homebase ikut dipindah, jadi kolom turunan tetap sama dengan baris terbaru.
    histories += (
      await tx.employeeHomebase.updateMany({
        where: { homebaseId: fromId },
        data: { homebaseId: toId },
      })
    ).count;
  }
  return { employees: employees.count, histories };
}

// ── D-048: lupa password (dipakai iam lewat employeeLoginDirectory) ──────────────────────────

/** Karyawan disetujui berdasarkan nomor induk (tanpa beda huruf besar/kecil). */
export async function findApprovedIdByNumber(employeeNumber: string) {
  const row = await getPrisma().employee.findFirst({
    where: {
      employeeNumber: { equals: employeeNumber, mode: "insensitive" },
      onboardingStatus: "APPROVED",
    },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function findIdByPersonalEmail(email: string) {
  const row = await getPrisma().employee.findUnique({
    where: { personalEmail: email },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function findPersonalEmail(id: string) {
  const row = await getPrisma().employee.findUnique({
    where: { id },
    select: { personalEmail: true },
  });
  return row?.personalEmail ?? null;
}

export type UniqueIdentityField = "employeeNumber" | "workEmail" | "personalEmail" | "ktpNumber";

/** Bentuk minimum pemilik bentrok untuk pemetaan pesan (id hanya untuk cek tersembunyi IAM-D3; tidak pernah dikirim ke klien). */
export async function findUniqueOwnerState(field: UniqueIdentityField, value: string) {
  if (field === "ktpNumber") {
    const row = await getPrisma().employeePersonal.findUnique({
      where: { ktpNumber: value },
      select: { employee: { select: { id: true, isActive: true, companyId: true } } },
    });
    return row?.employee ?? null;
  }
  const where =
    field === "employeeNumber"
      ? { employeeNumber: value }
      : field === "workEmail"
        ? { workEmail: value.toLowerCase() }
        : { personalEmail: value.toLowerCase() };
  return getPrisma().employee.findFirst({
    where,
    select: { id: true, isActive: true, companyId: true },
  });
}

export async function listFieldChanges(employeeId: string, query: FieldChangesQuery) {
  const where = { employeeId, ...(query.section ? { section: query.section } : {}) };
  const [rows, total] = await getPrisma().$transaction([
    getPrisma().employeeFieldChange.findMany({
      where,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    getPrisma().employeeFieldChange.count({ where }),
  ]);
  return { rows, total };
}

export function findEmployeesByMasterRef(
  tx: EmployeeTx,
  kind: Exclude<MasterRefKind, "company">,
  id: string,
) {
  return tx.employee.findMany({ where: { [MASTER_REF_COLUMN[kind]]: id }, select: { id: true } });
}

/** EMP-D8: distinct managers of active employees within the actor's scope. */
export async function findActiveManagerIds(scope: EmployeeWhere): Promise<string[]> {
  const rows = await getPrisma().employee.findMany({
    where: { AND: [scope, { isActive: true, managerId: { not: null } }] },
    distinct: ["managerId"],
    select: { managerId: true },
  });
  return rows.flatMap((row) => (row.managerId ? [row.managerId] : []));
}

/** KTR-K1: serialize lifecycle actions for the same employee, including concurrent extensions. */
export async function lockEmployee(tx: EmployeeTx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM employee.employees WHERE id = ${id}::uuid FOR UPDATE`;
}

/**
 * KTR-D5/D6 (K2): karyawan aktif PKWT/masa percobaan yang kontrak aktifnya berakhir paling lambat `until`
 * (termasuk yang sudah lewat), dibaca dari salinan `contract_end_date` (sumber kebenaran contract.contracts).
 */
export async function findContractsEndingBy(statusIds: string[], until: Date) {
  return getPrisma().employee.findMany({
    where: {
      isActive: true,
      onboardingStatus: "APPROVED",
      employmentStatusId: { in: statusIds },
      contractEndDate: { not: null, lte: until },
    },
    select: {
      id: true,
      fullName: true,
      companyId: true,
      managerId: true,
      employmentStatusId: true,
      contractStage: true,
      contractEndDate: true,
      workLocation: { select: { isHeadOffice: true } },
    },
    orderBy: [{ contractEndDate: "asc" }, { id: "asc" }],
  });
}

/** KTR-D5 (K2): jumlah kontrak aktif yang segera berakhir & yang sudah lewat, dalam cakupan `where`. */
export async function countContractsEnding(
  where: EmployeeWhere,
  statusIds: string[],
  today: Date,
  until: Date,
) {
  const base = { AND: [where, { isActive: true, employmentStatusId: { in: statusIds } }] };
  const [soon, overdue] = await Promise.all([
    getPrisma().employee.count({
      where: { AND: [base, { contractEndDate: { gte: today, lte: until } }] },
    }),
    getPrisma().employee.count({ where: { AND: [base, { contractEndDate: { lt: today } }] } }),
  ]);
  return { soon, overdue };
}

export function findActiveThl(where: EmployeeWhere, statusIds: string[]) {
  return getPrisma().employee.findMany({
    where: { AND: [where, { isActive: true, employmentStatusId: { in: statusIds } }] },
    select: {
      id: true,
      fullName: true,
      companyId: true,
      managerId: true,
      joinDate: true,
      workLocation: { select: { isHeadOffice: true } },
    },
  });
}

const ACTIVE_INTERNAL = { isActive: true, onboardingStatus: "APPROVED" } as const;

/** EXT-D7: NIK milik karyawan (dari `employeeIds`) yang aktif & disetujui. */
export async function findActiveNationalIds(tx: EmployeeTx, employeeIds: string[]) {
  const rows = await tx.employeePersonal.findMany({
    where: { employeeId: { in: employeeIds }, ktpNumber: { not: null }, employee: ACTIVE_INTERNAL },
    select: { ktpNumber: true },
  });
  return rows.flatMap((row) => (row.ktpNumber ? [row.ktpNumber] : []));
}

/** EXT-D7: karyawan aktif & disetujui pemilik NIK, untuk modul external-worker (dibaca di bawah kunci NIK). */
export async function findActiveNationalIdOwners(tx: EmployeeTx, nationalIds: string[]) {
  const rows = await tx.employeePersonal.findMany({
    where: { ktpNumber: { in: nationalIds }, employee: ACTIVE_INTERNAL },
    select: { ktpNumber: true, employee: { select: { id: true, companyId: true } } },
  });
  return rows.map((row) => ({
    nationalId: row.ktpNumber as string,
    employeeId: row.employee.id,
    companyId: row.employee.companyId,
  }));
}

/** Kunci banyak karyawan sekaligus, urut id (import), supaya tidak saling tunggu dengan import lain. */
export async function lockEmployees(tx: EmployeeTx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT id FROM employee.employees WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
}
