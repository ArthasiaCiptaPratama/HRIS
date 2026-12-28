import type {
  CorrectContractInput,
  CreateContractInput,
  EndContractInput,
  ExtendContractInput,
  PromoteEmployeeInput,
} from "@hris/shared";
import {
  addContractDays,
  CATEGORIES_BY_GROUP,
  EMPLOYMENT_CATEGORIES,
  EMPLOYMENT_CATEGORY_LABELS,
  type EmployeeProfile,
  type EmploymentCategory,
  EXTERNAL_NO_ACCESS_MESSAGE,
  EXTERNAL_NOT_EMPLOYEE_MESSAGE,
  employeeProfileInputSchema,
  employeeProfileUpdateSchema,
  type evaluateThlAttendance,
  isExternalCategory,
  POSITION_LEVELS,
  thlStreak,
  usesAssignedCompanies,
} from "@hris/shared";
import type { Actor, EmployeeTarget } from "../../core/access/index.ts";
import { hiddenFilter, isHiddenEmployee } from "../../core/access/index.ts";
import { assertAuditRate, writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from "../../core/errors.ts";
import type { GoogleDriveReader } from "../../core/google-drive.ts";
import {
  EMPLOYEE_PHOTO_BUCKET,
  EMPLOYEE_PHOTO_MAX_BYTES,
  EMPLOYEE_PHOTO_MIME_TYPES,
  type StorageAdmin,
  UNCONFIGURED_STORAGE,
} from "../../core/storage.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import { reassignPendingManagerSteps, releasePendingManagerSteps } from "../approval/index.ts";
import {
  type ContractActionResult,
  canAccessDailyWage,
  canAccessDailyWageInCompany,
  canManageContracts,
  canManageContractsInCompany,
  correctContract,
  evaluateThlEmployees,
  extendContract,
  fillContract,
  finishContract,
  getActiveContract,
  readEmployeeContracts,
  readThl,
  setDailyWage,
} from "../contract/index.ts";
import {
  applyNikLogin,
  deactivateAccountOfEmployee,
  employeesWithActiveAccount,
  getAccountLinksForEmployees,
  getAccountSummaries,
  getEmployeeAccountStates,
  getEmployeeAccountRef as loadEmployeeAccountRef,
  type NikLoginDeps,
} from "../iam/index.ts";
import { notify } from "../notification/index.ts";
import {
  getMasterLookup,
  type MasterLookup,
  positionIdsInDepartment,
  statusIdsForCategories,
} from "../organization/index.ts";
import * as policy from "./employee.policy.ts";
import * as repository from "./employee.repository.ts";
import type {
  ChangeStatusInput,
  CreateEmployeeInput,
  DASHBOARD_EDUCATION_LEVELS,
  DeactivateInput,
  DetailView,
  EmployeeDashboard,
  EmployeeDetail,
  EmployeeListItem,
  EmployeeSummary,
  FieldChangesQuery,
  ListEmployeesQuery,
  ManagerOption,
  OrgStructure,
  PhotoConfirmInput,
  PhotoResult,
  PhotoUploadUrl,
  PhotoUploadUrlInput,
  ReactivateInput,
  SummaryQuery,
  UpdateEmployeeInput,
} from "./employee.schema.ts";
import * as importRepo from "./employee-import.repository.ts";
import { assertNotActiveExternal } from "./external-worker-guard.ts";
import {
  diffScalars,
  diffSnapshots,
  diffWork,
  fieldSnapshot,
  recordFieldChanges,
} from "./field-change.ts";
import * as homebaseRepo from "./homebase.repository.ts";
import {
  homebaseChangeText,
  initialEffectiveFrom,
  toHomebaseEntry,
  writeInitialHomebase,
} from "./homebase-history.ts";
import { identityLockEnabled, isIdentityCheckPending } from "./identity-check.ts";
import * as onboardingRepo from "./onboarding.repository.ts";
import { inviteExisting, markActivatedOnLogin } from "./onboarding.service.ts";
import {
  assertPositionCompany,
  employeePostSupport,
  resolvePostPlacement,
  syncPostManagers,
} from "./org-post-assignment.ts";
import { recordPositionChange } from "./position-history.ts";
import { derivedPath, PHOTO_MAX_PIXELS, sanitizeUpload } from "./upload-sanitize.ts";

// EMP-D11 (audit PM T9): "tanpa jadwal hari ini" = tidak ada baris attendance.roster_days pada tanggal
// WIB hari ini — definisi yang sama dengan label absen NO_ROSTER (attendance-engine.ts).
type RosterCoverageReader = (employeeIds: string[], isoDate: string) => Promise<Set<string>>;
let rosterCoverageReader: RosterCoverageReader | undefined;
export function registerRosterCoverage(reader: RosterCoverageReader) {
  rosterCoverageReader = reader;
}

async function addIncompleteFilter(
  where: repository.EmployeeWhere,
  actor: Actor,
  filter: "noRosterToday" | "withoutManager" | "managerWithoutAccount" | "missingKtp",
  now = new Date(),
): Promise<repository.EmployeeWhere> {
  if (filter === "withoutManager") return { AND: [where, { managerId: null }] };
  if (filter === "missingKtp")
    return {
      AND: [
        where,
        {
          OR: [
            { personal: null },
            { personal: { is: { ktpNumber: null } } },
            { personal: { is: { ktpNumber: "" } } },
          ],
        },
      ],
    };
  if (filter === "managerWithoutAccount") {
    const managerIds = await repository.findActiveManagerIds(scopeWhere(actor));
    const activeAccounts = await employeesWithActiveAccount(managerIds);
    return {
      AND: [
        where,
        { isActive: true, id: { in: managerIds.filter((id) => !activeAccounts.has(id)) } },
      ],
    };
  }
  // T9: port diisi app.ts dari modul attendance (employee tidak boleh mengimpor attendance — siklus).
  if (!rosterCoverageReader) throw new Error("Pembaca jadwal roster belum didaftarkan (app.ts).");
  const ids = await repository.listEmployeeIds(where);
  const rostered = await rosterCoverageReader(ids, todayInJakarta(now));
  return { AND: [where, { id: { notIn: [...rostered] } }] };
}

export interface RequestContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
  /** D-037: Supabase Storage untuk foto profil (test memakai versi palsu). */
  storage?: StorageAdmin | undefined;
  /** PLAN §3.3: prefix path objek (lokal `dev/<nama>/`; staging/produksi kosong). */
  storagePathPrefix?: string | undefined;
  /** D-048: ubah nomor induk → alamat login NIK ikut diperbarui. */
  nikLogin?: NikLoginDeps | undefined;
  /** D-060: pembaca Google Drive (service account) untuk lampiran Import. */
  googleDrive?: GoogleDriveReader | undefined;
}

// URL baca foto berlaku singkat: cukup untuk satu sesi melihat halaman; setelahnya diminta ulang.
const PHOTO_URL_TTL_SECONDS = 10 * 60;
const storageOf = (ctx: RequestContext | undefined) => ctx?.storage ?? UNCONFIGURED_STORAGE;
const photoDir = (ctx: RequestContext, id: string) =>
  `${ctx.storagePathPrefix ?? ""}employees/${id}/`;

/** path foto → URL bertanda tangan (satu panggilan untuk semua baris). */
export async function signPhotoUrls(
  ctx: RequestContext | undefined,
  paths: (string | null)[],
): Promise<Map<string, string>> {
  const wanted = paths.filter((path): path is string => path !== null);
  if (wanted.length === 0) return new Map();
  return storageOf(ctx).createSignedUrls(EMPLOYEE_PHOTO_BUCKET, wanted, PHOTO_URL_TTL_SECONDS);
}

// ── Utilitas ────────────────────────────────────────────────────────────────

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);
const JAKARTA_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
/** PROMPT §4: logika harian memakai zona Asia/Jakarta. */
export const todayInJakarta = (now = new Date()) => JAKARTA_DATE.format(now);
/** KTR-D5 (K2): kategori ber-kontrak & jendela daftar "Kontrak akan habis" (60 hari). */
const CONTRACT_ENDING_CATEGORIES: EmploymentCategory[] = ["PKWT", "PROBATION"];
const CONTRACT_ENDING_WINDOW_DAYS = 60;

export function auditBase(ctx: RequestContext) {
  return {
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
    entityType: "employee.employee",
  };
}

const targetOf = (row: {
  id: string;
  managerId: string | null;
  companyId: string;
}): EmployeeTarget => ({
  employeeId: row.id,
  managerId: row.managerId,
  companyId: row.companyId,
});

/**
 * D-040: lengkapi cakupan PT aktor MANAGER/EMPLOYEE dengan PT tempat ia terdaftar (dipakai direktori).
 * SUPER_ADMIN (semua) & HR_ADMIN (penugasan) sudah diisi iam. Dirakit di app.ts (iam tidak membaca
 * tabel employee, PLAN §3.2).
 */
/** D-040: penyaring cakupan akun untuk iam (disuntik lewat configureIam di app.ts). */
export const employeeScopeForIam = {
  headOfficeEmployeeIds: () => repository.findHeadOfficeEmployeeIds(),
  async companyOfEmployees(employeeIds: string[]): Promise<Map<string, string>> {
    const rows = await repository.findCompanyIds(employeeIds);
    return new Map(rows.map((row) => [row.id, row.companyId]));
  },
  employeeIdsInCompanies: (companyIds: string[], actor: Actor) =>
    repository.findIdsInCompanies(companyIds, actor),
  async employeeLabels(employeeIds: string[]): Promise<Map<string, string>> {
    const rows = await repository.findManyByIds(employeeIds);
    return new Map(
      rows.map((row) => [row.id, `${row.fullName} (${row.employeeNumber ?? "NIP belum ada"})`]),
    );
  },
  // ONB-D2: tautan akun ↔ karyawan dari menu Akun.
  async linkCandidates(employeeIds: string[]) {
    const rows = await onboardingRepo.findEmployeesForInvite(employeeIds);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          companyId: row.companyId,
          isActive: row.isActive,
          approved: row.onboardingStatus === "APPROVED",
          external: isExternalCategory(row.employmentStatus.category),
          personalEmail: row.personalEmail,
          workEmail: row.workEmail,
        },
      ]),
    );
  },
  async employeesByEmail(email: string, companyIds: string[] | null, actor: Actor) {
    const rows = await onboardingRepo.findEmployeesByEmail(email.toLowerCase(), companyIds, actor);
    return rows.map((row) => ({
      employeeId: row.id,
      fullName: row.fullName,
      employeeNumber: row.employeeNumber,
      companyId: row.companyId,
      matchedBy:
        row.personalEmail?.toLowerCase() === email.toLowerCase()
          ? ("PERSONAL_EMAIL" as const)
          : ("WORK_EMAIL" as const),
    }));
  },
  /** Q1a: undang role Karyawan = "Undang Karyawan Terdaftar" (D-045 poin 9) — satu logika. */
  async inviteExisting(
    ctx: { actor: Actor; requestId?: string | undefined; ip?: string | undefined },
    employeeId: string,
    email: string,
  ) {
    return inviteExisting(ctx, { employees: [{ employeeId, email: email.toLowerCase() }] });
  },
};

/** D-048: pencarian karyawan untuk lupa password (disuntik ke route iam lewat app.ts). */
export const employeeLoginDirectory = {
  employeeIdByNumber: (employeeNumber: string) => repository.findApprovedIdByNumber(employeeNumber),
  employeeIdByPersonalEmail: (email: string) => repository.findIdByPersonalEmail(email),
  personalEmailOf: (employeeId: string) => repository.findPersonalEmail(employeeId),
};

/**
 * Pemuat aktor request (app.ts): seperti `withEmployeeCompanyScope`, tetapi `null` bila karyawan tertaut sudah
 * nonaktif → akses ditolak walau akunnya (keliru) masih aktif (audit PM T6, lapis kedua setelah penolakan
 * Aktifkan akun di iam).
 */
export async function scopeRequestActor(actor: Actor): Promise<Actor | null> {
  if (!actor.employeeId) return actor;
  // IAM-D6: SUPER_ADMIN dikecualikan supaya salah impor/salah kategori tidak mengunci jalur pemulihan.
  const internalOnly = actor.role !== "SUPER_ADMIN";
  const employee = await repository.findActorEmployee(actor.employeeId, internalOnly);
  // Akun selalu menunjuk karyawan yang ada (FK), jadi kosong = eksternal. 401 → klien keluar dari sesi.
  if (!employee && internalOnly)
    throw new UnauthenticatedError(`${EXTERNAL_NO_ACCESS_MESSAGE} Hubungi HR.`);
  if (employee && !employee.isActive) return null;
  return scopeWithEmployee(actor, employee);
}

export async function withEmployeeCompanyScope(actor: Actor): Promise<Actor> {
  if (!actor.employeeId) return actor;
  return scopeWithEmployee(actor, await repository.findActorEmployee(actor.employeeId));
}

async function scopeWithEmployee(
  actor: Actor,
  employee: Awaited<ReturnType<typeof repository.findActorEmployee>>,
): Promise<Actor> {
  if (!actor.employeeId) return actor;
  // D-045: request pertama setelah calon mengatur password → status "Mengisi data".
  let status = employee?.onboardingStatus ?? "APPROVED";
  if (status === "INVITED" && (await markActivatedOnLogin(actor.employeeId))) status = "FILLING";
  // EMP-D11: karyawan existing yang diundang dikunci ke wizard sampai lolos verifikasi identitas — kecuali
  // saklar `ONBOARDING_IDENTITY_LOCK=off` (aplikasi bebas dipakai; verifikasi tetap diminta di wizard).
  const identityUnverified =
    employee !== null &&
    isIdentityCheckPending({
      onboardingStatus: status,
      completionRequired: employee.completionRequired,
      employeeNumber: employee.employeeNumber,
      identityVerifiedAt: employee.identityVerifiedAt,
      identityCheckFailures: employee.identityCheckFailures,
      birthDate: employee.personal?.birthDate ?? null,
    });
  const identityPending = identityUnverified && identityLockEnabled();
  const withOnboarding: Actor = {
    ...actor,
    onboarding: employee
      ? {
          status,
          completionRequired: employee.completionRequired,
          submitted: status === "SUBMITTED" || employee.completionSubmittedAt !== null,
          // Calon belum disetujui dikunci ke wizard; karyawan existing (lengkapi data) hanya sampai
          // identitasnya terverifikasi (EMP-D11).
          locked: status !== "APPROVED" || identityPending,
          identityPending,
          identityUnverified,
        }
      : null,
    isSupervisor: (employee?._count.subordinates ?? 0) > 0,
  };
  if (actor.role === "SUPER_ADMIN" || usesAssignedCompanies(actor.role)) return withOnboarding;
  return { ...withOnboarding, companyIds: new Set(employee ? [employee.companyId] : []) };
}

export function nameRef<T extends { id: string; name: string }>(
  map: Map<string, T>,
  id: string | null,
) {
  if (!id) return null;
  const row = map.get(id);
  return row ? { id: row.id, name: row.name } : null;
}

export function companyRef(lookup: MasterLookup, id: string) {
  const company = lookup.companies.get(id);
  return { id, code: company?.code ?? "—", name: company?.name ?? "—" };
}

function toListItem(
  row: repository.EmployeeRow,
  lookup: MasterLookup,
  photoUrls: Map<string, string> = new Map(),
): EmployeeListItem {
  const status = lookup.statuses.get(row.employmentStatusId);
  const position = lookup.positions.get(row.positionId);
  return {
    id: row.id,
    employeeNumber: row.employeeNumber,
    fullName: row.fullName,
    workEmail: row.workEmail,
    phoneNumber: row.phoneNumber,
    gender: row.gender,
    joinDate: toIso(row.joinDate),
    endDate: row.endDate ? toIso(row.endDate) : null,
    thlPresentDaysLastMonth: null,
    thlStatus: null,
    thlAttendance: null,
    contractStage: row.contractStage,
    contractEndDate: row.contractEndDate ? toIso(row.contractEndDate) : null,
    isActive: row.isActive,
    exitReason: row.exitReason,
    employmentStatus: {
      id: row.employmentStatusId,
      name: status?.name ?? "—",
      category: status?.category ?? null,
    },
    company: companyRef(lookup, row.companyId),
    position: { id: row.positionId, name: position?.name ?? "—" },
    department: nameRef(lookup.departments, position?.departmentId ?? null),
    workLocation: nameRef(lookup.locations, row.workLocationId),
    grade: nameRef(lookup.grades, row.gradeId),
    homebase: nameRef(lookup.homebases, row.homebaseId),
    manager: row.manager ? { id: row.manager.id, name: row.manager.fullName } : null,
    orgPostId: row.orgPostId,
    managerOverride: row.managerOverride,
    photoUrl: row.photoPath ? (photoUrls.get(row.photoPath) ?? null) : null,
  };
}

/** Respons mutasi: data kerja saja (tanpa bagian sensitif, jadi tanpa audit baca). */
async function loadListItem(id: string, ctx: RequestContext): Promise<EmployeeListItem> {
  const [row, lookup] = await Promise.all([loadEmployee(id), getMasterLookup()]);
  return toListItem(row, lookup, await signPhotoUrls(ctx, [row.photoPath]));
}

async function loadEmployee(id: string, tx?: repository.EmployeeTx) {
  const row = await repository.findEmployee(id, tx);
  if (!row) throw new NotFoundError("Karyawan tidak ditemukan.");
  return row;
}

function assertCanManage(actor: Actor) {
  if (!policy.canManageEmployees(actor)) throw new ForbiddenError();
}

/** Karyawan yang boleh dilihat aktor; di luar cakupan (mis. PT lain, D-040) = 404 (PROMPT §5). */
export async function loadInScope(ctx: RequestContext, id: string, tx?: repository.EmployeeTx) {
  const row = await loadEmployee(id, tx);
  // D-045: calon onboarding dikelola lewat menu Penerimaan, bukan endpoint karyawan biasa.
  if (row.onboardingStatus !== "APPROVED" || !policy.canViewEmployee(ctx.actor, targetOf(row))) {
    throw new NotFoundError("Karyawan tidak ditemukan.");
  }
  return row;
}

function assertCanCreateIn(actor: Actor, companyId: string) {
  if (!policy.canCreateInCompany(actor, companyId)) {
    throw new ForbiddenError("Anda tidak berhak mengelola karyawan di perusahaan ini.");
  }
}

/** Prisma P2002 (unik) → 409 tanpa membocorkan identitas pemilik bentrok. Diekspor untuk test. */
export async function rethrowUnique(
  error: unknown,
  context: {
    actor: Actor;
    /** Karyawan yang sedang diubah (jalur ubah) — tidak pernah dianggap "pemilik lain". */
    selfId?: string;
    /** PT tempat data disimpan (tambah: PT pilihan; ubah: PT karyawan setelah perubahan). */
    companyId: string | undefined;
    values: Partial<Record<repository.UniqueIdentityField, string | null | undefined>>;
  },
): Promise<never> {
  if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
    const target = JSON.stringify((error as { meta?: unknown }).meta ?? "");
    const field: repository.UniqueIdentityField | null =
      target.includes("work_email") || target.includes("workEmail")
        ? "workEmail"
        : target.includes("ktp")
          ? "ktpNumber"
          : target.includes("personal_email") || target.includes("personalEmail")
            ? "personalEmail"
            : target.includes("employee_number") || target.includes("employeeNumber")
              ? "employeeNumber"
              : null;
    // Kolom unik lain (bukan identitas orang) → pesan umum tanpa mencari pemilik.
    if (field === null) throw new ConflictError("Data sudah dipakai data lain.");
    const labels: Record<repository.UniqueIdentityField, string> = {
      ktpNumber: "NIK KTP",
      employeeNumber: "NIP",
      workEmail: "Email kantor",
      personalEmail: "Email pribadi",
    };
    const label = labels[field];
    const value = context.values[field];
    const owner = value ? await repository.findUniqueOwnerState(field, value) : null;
    // Pemilik aktif, tidak ditemukan, atau tersembunyi dari aktor (IAM-D3) → pesan umum lama.
    if (
      !owner ||
      owner.isActive ||
      owner.id === context.selfId ||
      isHiddenEmployee(context.actor, owner.id)
    ) {
      throw new ConflictError(
        field === "workEmail"
          ? "Email kantor sudah dipakai karyawan lain."
          : field === "ktpNumber"
            ? "NIK KTP sudah dipakai karyawan lain."
            : field === "personalEmail"
              ? "Email pribadi sudah dipakai karyawan lain."
              : "NIP sudah dipakai.",
      );
    }
    // Dibandingkan dengan PT tujuan penyimpanan, bukan cakupan aktor (SA/HR multi-PT).
    const sameCompany = context.companyId !== undefined && owner.companyId === context.companyId;
    throw new ConflictError(
      sameCompany
        ? `${label} ini milik karyawan nonaktif di PT ini. Data orang yang sama dipakai ulang, bukan dibuat baru: aktifkan kembali data lamanya (HR PT ini atau Super Admin).`
        : `${label} ini milik karyawan nonaktif di PT lain. Minta Super Admin mengaktifkan kembali / memindahkan data lamanya ke PT ini.`,
    );
  }
  throw error;
}

// ── Daftar & ringkasan ──────────────────────────────────────────────────────

const NO_MATCH = "00000000-0000-0000-0000-000000000000";

// D-045: calon yang belum disetujui bukan "karyawan" bagi fitur lain (daftar, ringkasan, dashboard,
// struktur, pilihan atasan, detail) — mereka hanya terlihat di menu Penerimaan.
const APPROVED_ONLY = { onboardingStatus: "APPROVED" } as const;

/** Calon belum disetujui hanya terlihat oleh dirinya sendiri (wizard onboarding, D-045 bagian b). */
function visibleToActor(actor: Actor, row: { id: string; onboardingStatus: string }) {
  return row.onboardingStatus === "APPROVED" || actor.employeeId === row.id;
}

/** Cakupan baris karyawan aktor (D-035/D-040/D-045) — dipakai juga pivot dashboard (D-065). */
export function scopeWhere(actor: Actor): repository.EmployeeWhere {
  const scope = policy.employeeListScope(actor);
  if (scope === null) throw new ForbiddenError();
  // D-035: MANAGER hanya tim (bawahan langsung, D-009).
  if (scope === "team")
    return { ...APPROVED_ONLY, ...hiddenFilter(actor, "id"), managerId: actor.employeeId };
  // D-040: HR hanya PT yang ditugaskan (tanpa penugasan → tidak ada).
  if (scope === "companies") {
    const ids = [...(actor.companyIds ?? [])];
    return {
      ...APPROVED_ONLY,
      ...hiddenFilter(actor, "id"),
      companyId: { in: ids.length > 0 ? ids : [NO_MATCH] },
    };
  }
  return { ...APPROVED_ONLY, ...hiddenFilter(actor, "id") };
}

export function buildWhere(
  actor: Actor,
  query: ListEmployeesQuery,
  lookup: MasterLookup,
): repository.EmployeeWhere {
  const and: repository.EmployeeWhere[] = [scopeWhere(actor), { isActive: query.active }];
  const categoryFilters = [
    ...(query.category ? [[query.category]] : []),
    ...(query.group ? [CATEGORIES_BY_GROUP[query.group]] : []),
  ];
  for (const categories of categoryFilters) {
    const ids = statusIdsForCategories(lookup, categories);
    and.push({ employmentStatusId: { in: ids.length > 0 ? ids : [NO_MATCH] } });
  }
  if (query.excludeInternship) {
    const ids = statusIdsForCategories(lookup, ["INTERNSHIP"]);
    if (ids.length > 0) and.push({ employmentStatusId: { notIn: ids } });
  }
  if (query.companyId) and.push({ companyId: query.companyId });
  if (query.pkwtStage) {
    if (query.pkwtStage === "NONE") {
      const ids = statusIdsForCategories(lookup, ["PKWT"]);
      and.push({ employmentStatusId: { in: ids }, contractStage: null });
    } else and.push({ contractStage: Number(query.pkwtStage) });
  }
  if (query.contractEndsWithin) {
    const ids = statusIdsForCategories(lookup, CONTRACT_ENDING_CATEGORIES);
    const until = toDate(addContractDays(todayInJakarta(), query.contractEndsWithin));
    and.push({
      employmentStatusId: { in: ids.length > 0 ? ids : [NO_MATCH] },
      contractEndDate: { not: null, lte: until },
    });
  }
  if (query.statusId) and.push({ employmentStatusId: query.statusId });
  if (query.departmentId) {
    const ids = positionIdsInDepartment(lookup, query.departmentId);
    and.push({ positionId: { in: ids.length > 0 ? ids : [NO_MATCH] } });
  }
  if (query.positionId) and.push({ positionId: query.positionId });
  if (query.workLocationId) and.push({ workLocationId: query.workLocationId });
  if (query.homebaseId) and.push({ homebaseId: query.homebaseId });
  if (query.missingNumber) and.push({ employeeNumber: null });
  if (query.q) {
    and.push({
      OR: [
        { fullName: { contains: query.q, mode: "insensitive" } },
        { employeeNumber: { contains: query.q, mode: "insensitive" } },
        { workEmail: { contains: query.q, mode: "insensitive" } },
      ],
    });
  }
  return { AND: and };
}

/**
 * D-054 (Arsip): penyaring karyawan untuk tabel lintas karyawan — cakupan aktor (sama dengan daftar
 * karyawan) + filter PT/unit/aktif. Pencarian teks digabung dengan kolom kategori oleh pemanggil.
 */
export function archiveEmployeeWhere(
  actor: Actor,
  filters: {
    companyId?: string | undefined;
    departmentId?: string | undefined;
    active?: boolean | undefined;
  },
  lookup: MasterLookup,
): repository.EmployeeWhere {
  const and: repository.EmployeeWhere[] = [scopeWhere(actor)];
  if (filters.active !== undefined) and.push({ isActive: filters.active });
  if (filters.companyId) and.push({ companyId: filters.companyId });
  if (filters.departmentId) {
    const ids = positionIdsInDepartment(lookup, filters.departmentId);
    and.push({ positionId: { in: ids.length > 0 ? ids : [NO_MATCH] } });
  }
  return { AND: and };
}

export const employeeTargetOf = (row: {
  id: string;
  managerId: string | null;
  companyId: string;
}) => targetOf(row);

function buildOrderBy(sort: string): repository.EmployeeOrderBy[] {
  const [field, direction] = sort.split(":") as [string, "asc" | "desc"];
  const primary: repository.EmployeeOrderBy = [
    "endDate",
    "contractStage",
    "contractEndDate",
  ].includes(field)
    ? { [field]: { sort: direction, nulls: "last" } }
    : ({ [field]: direction } as repository.EmployeeOrderBy);
  // Urutan stabil antar-halaman.
  return [primary, { id: "asc" }];
}

export async function listEmployees(ctx: RequestContext, query: ListEmployeesQuery) {
  const lookup = await getMasterLookup();
  let where = buildWhere(ctx.actor, query, lookup);
  const { evaluations: thlEvaluations, joinDates: thlJoinDates } = await scopedThlEvaluations(
    ctx.actor,
    lookup,
  );
  if (query.thlStatus) {
    where = {
      AND: [
        where,
        {
          id: {
            in: [...thlEvaluations]
              .filter(([, e]) => e.status === query.thlStatus)
              .map(([id]) => id),
          },
        },
      ],
    };
  }
  if (query.noRosterToday) where = await addIncompleteFilter(where, ctx.actor, "noRosterToday");
  if (query.withoutManager) where = await addIncompleteFilter(where, ctx.actor, "withoutManager");
  if (query.missingKtp) {
    // KTP terisi/kosong = data bagian pribadi → hanya yang boleh pivot data pribadi (D-065).
    if (!policy.canPivotPersonal(ctx.actor)) throw new ForbiddenError();
    where = await addIncompleteFilter(where, ctx.actor, "missingKtp");
  }
  if (query.managerWithoutAccount)
    where = await addIncompleteFilter(where, ctx.actor, "managerWithoutAccount");
  const [sortField, sortDirection] = query.sort.split(":") as [string, "asc" | "desc"];
  const { rows, total } =
    sortField === "thlStreak"
      ? await listByThlStreak(where, thlEvaluations, sortDirection, query.page, query.pageSize)
      : await repository.listEmployees(
          where,
          buildOrderBy(query.sort),
          (query.page - 1) * query.pageSize,
          query.pageSize,
        );
  const photoUrls = await signPhotoUrls(
    ctx,
    rows.map((row) => row.photoPath),
  );
  return {
    data: rows.map((row) => {
      const evaluation = thlEvaluations.get(row.id);
      return {
        ...toListItem(row, lookup, photoUrls),
        thlStatus: evaluation?.status ?? null,
        thlPresentDaysLastMonth: evaluation?.months[2]?.presentDays ?? null,
        thlAttendance: evaluation ? thlAttendanceOf(evaluation, thlJoinDates.get(row.id)) : null,
      };
    }),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getSummary(
  ctx: RequestContext,
  query: SummaryQuery = {},
): Promise<EmployeeSummary> {
  const where: repository.EmployeeWhere = query.companyId
    ? { AND: [scopeWhere(ctx.actor), { companyId: query.companyId }] }
    : scopeWhere(ctx.actor);
  const lookup = await getMasterLookup();
  const today = todayInJakarta();
  const [groups, contractsEnding, thlEvaluations] = await Promise.all([
    repository.countByStatus(where),
    repository.countContractsEnding(
      where,
      statusIdsForCategories(lookup, CONTRACT_ENDING_CATEGORIES),
      toDate(today),
      toDate(addContractDays(today, CONTRACT_ENDING_WINDOW_DAYS)),
    ),
    scopedThlEvaluations(ctx.actor, lookup, query.companyId),
  ]);
  const byCategory = Object.fromEntries(EMPLOYMENT_CATEGORIES.map((c) => [c, 0])) as Record<
    EmploymentCategory,
    number
  >;
  let total = 0;
  let uncategorized = 0;
  let inactive = 0;
  const pkwtStages = { stage1: 0, stage2: 0, stage3: 0, none: 0 };
  for (const group of groups) {
    const count = group._count._all;
    if (!group.isActive) {
      inactive += count;
      continue;
    }
    total += count;
    const category = lookup.statuses.get(group.employmentStatusId)?.category;
    if (category === "PKWT") {
      const key =
        group.contractStage === 1
          ? "stage1"
          : group.contractStage === 2
            ? "stage2"
            : group.contractStage === 3
              ? "stage3"
              : "none";
      pkwtStages[key] += count;
    }
    if (category) byCategory[category] += count;
    else uncategorized += count;
  }
  const thlStatuses = { APPROACHING: 0, REQUIRED: 0 };
  for (const evaluation of thlEvaluations.evaluations.values())
    if (evaluation.status !== "NONE") thlStatuses[evaluation.status]++;
  return {
    active: { total, byCategory, uncategorized, pkwtStages, contractsEnding, thlStatuses },
    inactive,
  };
}

// ── Dashboard ───────────────────────────────────────────────────────────────

type DashboardLevel = (typeof DASHBOARD_EDUCATION_LEVELS)[number];
const LEVEL_RANK = {
  SD: 1,
  SMP: 2,
  SMA: 3,
  D1: 4,
  D2: 4,
  D3: 4,
  D4: 4,
  S1: 4,
  S2: 4,
  S3: 4,
} as const;
const DASHBOARD_LEVELS: DashboardLevel[] = ["SD", "SMP", "SMA", "Kuliah", "Tanpa Data"];

/** Jenjang tertinggi karyawan → kelompok dashboard (D1–S3 = Kuliah; tanpa data/OTHER = Tanpa Data). */
function educationBucket(levels: (string | null)[]): DashboardLevel {
  let best = 0;
  for (const level of levels) {
    const rank = level ? (LEVEL_RANK[level as keyof typeof LEVEL_RANK] ?? 0) : 0;
    best = Math.max(best, rank);
  }
  return best === 0 ? "Tanpa Data" : (DASHBOARD_LEVELS[best - 1] as DashboardLevel);
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/** Agregat kepegawaian untuk halaman Dashboard (SA/HR). Hanya jumlah — tanpa data per orang. */
export async function getDashboard(
  ctx: RequestContext,
  now = new Date(),
): Promise<EmployeeDashboard> {
  if (!policy.canViewDashboard(ctx.actor)) throw new ForbiddenError();
  // D-040: HR hanya PT yang ditugaskan; SA semua PT.
  const [lookup, rows] = await Promise.all([
    getMasterLookup(),
    repository.listForDashboard(scopeWhere(ctx.actor)),
  ]);
  const active = rows.filter((row) => row.isActive);
  const activeWhere = { AND: [scopeWhere(ctx.actor), { isActive: true }] };
  const incomplete = await Promise.all(
    (["noRosterToday", "withoutManager", "managerWithoutAccount", "missingKtp"] as const).map(
      async (key) =>
        [
          key,
          // KTP kosong = data bagian pribadi: tanpa grant pivot pribadi (D-065) → null (baris disembunyikan).
          key === "missingKtp" && !policy.canPivotPersonal(ctx.actor)
            ? null
            : await repository.countEmployees(
                await addIncompleteFilter(activeWhere, ctx.actor, key, now),
              ),
        ] as const,
    ),
  );
  const today = toDate(todayInJakarta(now)).getTime();

  const tally = <K>(keys: K[]) => {
    const counts = new Map<K, number>();
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  };
  const byCount = <T extends { count: number; name: string }>(a: T, b: T) =>
    b.count - a.count || a.name.localeCompare(b.name, "id");

  const categoryOf = (statusId: string) => lookup.statuses.get(statusId)?.category ?? null;
  const categories = tally(active.map((row) => categoryOf(row.employmentStatusId)));
  const byCategory = [...categories]
    .map(([category, count]) => ({
      id: category,
      category,
      name: category ? EMPLOYMENT_CATEGORY_LABELS[category] : "Tanpa kategori",
      count,
    }))
    .sort(byCount);

  const byLocation = [...tally(active.map((row) => row.workLocationId))]
    .map(([id, count]) => {
      const location = id ? lookup.locations.get(id) : undefined;
      return {
        id,
        name: location?.name ?? "Belum ditentukan",
        city: location?.city ?? null,
        count,
      };
    })
    .sort(byCount);

  const departmentOf = (positionId: string) =>
    lookup.positions.get(positionId)?.departmentId ?? null;
  const byDepartment = [...tally(active.map((row) => departmentOf(row.positionId)))]
    .map(([id, count]) => ({
      id,
      name: (id ? lookup.departments.get(id)?.name : undefined) ?? "—",
      count,
    }))
    .sort(byCount);

  const byPosition = [...tally(active.map((row) => row.positionId))]
    .map(([id, count]) => ({ id, name: lookup.positions.get(id)?.name ?? "—", count }))
    .sort(byCount);

  const byJoinYear = [...tally(active.map((row) => row.joinDate.getUTCFullYear()))]
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year - b.year);

  const pivot = new Map<string, Map<DashboardLevel, number>>();
  for (const row of active) {
    const key = categoryOf(row.employmentStatusId) ?? "NONE";
    const levels = pivot.get(key) ?? new Map<DashboardLevel, number>();
    const bucket = educationBucket(row.educations.map((e) => e.level));
    levels.set(bucket, (levels.get(bucket) ?? 0) + 1);
    pivot.set(key, levels);
  }
  const byEducationPivot = [...pivot]
    .map(([category, levels]) => ({
      category,
      label:
        category === "NONE"
          ? "Tanpa kategori"
          : EMPLOYMENT_CATEGORY_LABELS[category as EmploymentCategory],
      levels: DASHBOARD_LEVELS.map((level) => ({ level, count: levels.get(level) ?? 0 })),
      total: [...levels.values()].reduce((sum, n) => sum + n, 0),
    }))
    .sort((a, b) => b.total - a.total);

  const tenure = active.map((row) => Math.max(0, today - row.joinDate.getTime()) / MS_PER_YEAR);
  const avgTenureYears =
    tenure.length > 0
      ? Math.round((tenure.reduce((sum, n) => sum + n, 0) / tenure.length) * 10) / 10
      : null;

  // EMP-D12: magang tidak dihitung sebagai "karyawan aktif" (tampil di Data Arsip → Data Magang).
  const internship = active.filter(
    (row) => categoryOf(row.employmentStatusId) === "INTERNSHIP",
  ).length;
  return {
    overview: {
      total: rows.length,
      active: active.length - internship,
      inactive: rows.length - active.length,
      internship,
      avgTenureYears,
    },
    incomplete: Object.fromEntries(incomplete) as EmployeeDashboard["incomplete"],
    byCategory,
    byLocation,
    byDepartment,
    byPosition,
    byJoinYear,
    byEducationPivot,
  };
}

// ── Detail ──────────────────────────────────────────────────────────────────

export type Changer = NonNullable<EmployeeDetail["histories"][number]["changedBy"]>;

/** Akun pengubah → nama pegawai (fallback email akun), role, dan lokasi kerja. */
export async function resolveChangers(
  accountIds: (string | null)[],
  lookup: MasterLookup,
): Promise<Map<string, Changer>> {
  const ids = accountIds.filter((value): value is string => value !== null);
  if (ids.length === 0) return new Map();
  const accounts = await getAccountSummaries(ids);
  const employeeIds = [...accounts.values()]
    .map((account) => account.employeeId)
    .filter((value): value is string => value !== null);
  const employees = new Map(
    (await repository.findChangerEmployees(employeeIds)).map((row) => [row.id, row]),
  );
  const result = new Map<string, Changer>();
  for (const account of accounts.values()) {
    const employee = account.employeeId ? employees.get(account.employeeId) : undefined;
    result.set(account.accountId, {
      name: employee?.fullName ?? account.email,
      role: account.role,
      workLocation: employee?.workLocationId
        ? (lookup.locations.get(employee.workLocationId)?.name ?? null)
        : null,
    });
  }
  return result;
}

export async function listFieldChanges(ctx: RequestContext, id: string, query: FieldChangesQuery) {
  const row = await loadInScope(ctx, id);
  if (!visibleToActor(ctx.actor, row)) throw new NotFoundError("Karyawan tidak ditemukan.");
  const target = targetOf(row);
  const personal = policy.canReadPersonal(ctx.actor, target);
  const bank = policy.canReadBank(ctx.actor, target);
  const workOnly = policy.isEmploymentOnly(ctx.actor) && ctx.actor.employeeId !== id;
  const cost = policy.canSeeArchiveCost(ctx.actor, target);
  const { rows, total } = await repository.listFieldChanges(id, query);
  const changers = await resolveChangers(
    rows.map((r) => r.changedBy),
    await getMasterLookup(),
  );
  const data = rows.map((r) => {
    const valueHidden =
      ((r.section === "PERSONAL" || r.section === "FAMILY") && !personal) ||
      (r.section === "BANK" && !bank) ||
      (workOnly && ["EMERGENCY", "EDUCATION", "TRAINING", "WORK_EXPERIENCE"].includes(r.section)) ||
      (r.section === "TRAINING" && r.field === "cost" && !cost);
    return {
      ...r,
      occurredAt: r.occurredAt.toISOString(),
      oldValue: valueHidden ? null : r.oldValue,
      newValue: valueHidden ? null : r.newValue,
      valueHidden,
      changedBy: r.changedBy ? (changers.get(r.changedBy) ?? null) : null,
    };
  });
  const sections = [
    ...new Set(
      data
        .filter((r) => !r.valueHidden && (r.oldValue !== null || r.newValue !== null))
        .flatMap((r) =>
          r.section === "PERSONAL" || r.section === "FAMILY"
            ? ["personal"]
            : r.section === "BANK"
              ? ["bank"]
              : [],
        ),
    ),
  ];
  if (sections.length && ctx.actor.employeeId !== id)
    await writeAudit({
      ...auditBase(ctx),
      action: "employee.sensitive.read",
      entityId: id,
      after: { sections },
    });
  return {
    data,
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    },
  };
}

export async function getEmployeeAccountRef(ctx: RequestContext, id: string) {
  const row = await repository.findEmployeeAccountRefTarget(id);
  if (!row || !visibleToActor(ctx.actor, row)) throw new NotFoundError("Karyawan tidak ditemukan.");

  const target = targetOf(row);
  // Audit hanya untuk pembacaan operator (SA/HR) atas karyawan lain; jalur diri sendiri dan N+1 tidak dicatat.
  const operatorRead = policy.canReadAccountRef(ctx.actor, target, null);
  if (!operatorRead) {
    const requester = ctx.actor.employeeId
      ? await repository.findEmployeeAccountRefTarget(ctx.actor.employeeId)
      : null;
    if (!policy.canReadAccountRef(ctx.actor, target, requester?.managerId))
      throw new NotFoundError("Karyawan tidak ditemukan.");
  }

  const account = await loadEmployeeAccountRef(id);
  if (operatorRead && ctx.actor.employeeId !== id) {
    await writeAudit({ ...auditBase(ctx), action: "employee.account_ref.read", entityId: id });
  }
  return {
    employeeId: id,
    authUserId: account?.authUserId ?? null,
    accountActive: account?.isActive ?? false,
    fullName: row.fullName,
  };
}

export async function getEmployee(
  ctx: RequestContext,
  id: string,
  view: DetailView = "full",
  /** Format berkas yang dicatat di audit `employee.printed`: pdf (Print data); xlsx = data view=print diambil langsung. */
  printFormat: "xlsx" | "pdf" = "xlsx",
): Promise<EmployeeDetail> {
  const row = await repository.findEmployee(id);
  const target = row ? targetOf(row) : null;
  // PROMPT §5: 404 juga untuk data yang tidak boleh diketahui keberadaannya.
  if (
    !row ||
    !target ||
    !visibleToActor(ctx.actor, row) ||
    !policy.canViewEmployee(ctx.actor, target)
  ) {
    throw new NotFoundError("Karyawan tidak ditemukan.");
  }
  const access = {
    manage: policy.canManageEmployees(ctx.actor),
    deactivate: policy.canDeactivateEmployee(ctx.actor, target),
    personal: policy.canReadPersonal(ctx.actor, target),
    bank: policy.canReadBank(ctx.actor, target),
    print: policy.canPrintEmployee(ctx.actor, target),
    photo: policy.canChangePhoto(ctx.actor, target),
  };
  if (view === "print" && !access.print) {
    throw new ForbiddenError("Anda tidak berhak mengunduh data karyawan ini.");
  }
  // Need-to-know: bagian sensitif hanya dibaca (dan diaudit) bila memang diminta.
  // Formulir cetak tidak memuat rekening, jadi view=print tidak membacanya.
  const include = {
    personal: view !== "work" && access.personal,
    bank: view === "full" && access.bank,
  };
  const [lookup, parts, links, photoUrls, activeManagers] = await Promise.all([
    getMasterLookup(),
    repository.findEmployeeParts(id, include),
    getAccountLinksForEmployees([id]),
    signPhotoUrls(ctx, [row.photoPath]),
    employeesWithActiveAccount(row.managerId ? [row.managerId] : []),
  ]);
  const changers = await resolveChangers(
    [...parts.histories.map((h) => h.changedBy), ...parts.homebases.map((h) => h.changedBy)],
    lookup,
  );

  // PLAN §4.2: setiap akses data sensitif milik orang lain tercatat di audit (tanpa nilainya).
  const sections = [include.personal && "personal", include.bank && "bank"].filter(Boolean);
  if (view === "print") {
    // PLAN §4.5: data pegawai yang dibawa keluar sistem (file) selalu tercatat, termasuk data sendiri.
    await writeAudit({
      ...auditBase(ctx),
      action: "employee.printed",
      entityId: id,
      after: { format: printFormat, sections },
    });
  } else if (sections.length > 0 && ctx.actor.employeeId !== id) {
    await writeAudit({
      ...auditBase(ctx),
      action: "employee.sensitive.read",
      entityId: id,
      after: { sections },
    });
  }

  const link = links.get(id);
  // IAM-D1: HR Kepegawaian hanya data kerja + riwayat jabatan/status (tanpa kontak darurat, pendidikan,
  // pelatihan, riwayat kerja sebelumnya) — kecuali data dirinya sendiri.
  const workOnly = policy.isEmploymentOnly(ctx.actor) && ctx.actor.employeeId !== id;
  const detail: EmployeeDetail = {
    ...toListItem(row, lookup, photoUrls),
    managerHasActiveAccount: row.managerId ? activeManagers.has(row.managerId) : null,
    hrLevelCode: row.hrLevelCode,
    emergencyPhone: workOnly ? null : row.emergencyPhone,
    emergencyContactName: workOnly ? null : row.emergencyContactName,
    emergencyContactRelationship: workOnly ? null : row.emergencyContactRelationship,
    account: link ? { role: link.role, isActive: link.isActive } : null,
    access,
    educations: workOnly ? [] : parts.educations,
    trainings: (workOnly ? [] : parts.trainings).map(
      ({ cost, startDate, endDate, ...training }) => ({
        ...training,
        startDate: startDate ? toIso(startDate) : null,
        endDate: endDate ? toIso(endDate) : null,
        // D-054: biaya pelatihan hanya untuk SA/HR (bukan need-to-know MANAGER/diri sendiri).
        ...(policy.canSeeArchiveCost(ctx.actor, targetOf(row))
          ? { cost: cost ? cost.toNumber() : null }
          : {}),
      }),
    ),
    workExperiences: workOnly ? [] : parts.workExperiences,
    histories: parts.histories.map((h) => ({
      id: h.id,
      changeType: h.changeType,
      effectiveDate: toIso(h.effectiveDate),
      fromStatus: nameRef(lookup.statuses, h.fromStatusId),
      toStatus: nameRef(lookup.statuses, h.toStatusId),
      fromPosition: nameRef(lookup.positions, h.fromPositionId),
      toPosition: nameRef(lookup.positions, h.toPositionId),
      fromCompany: nameRef(lookup.companies, h.fromCompanyId),
      toCompany: nameRef(lookup.companies, h.toCompanyId),
      exitReason: h.exitReason,
      note: h.note,
      source: h.source,
      movementType: h.movementType,
      decreeNumber: h.decreeNumber,
      toPositionName: h.toPositionName,
      toDepartmentName: h.toDepartmentName,
      changedBy: h.changedBy ? (changers.get(h.changedBy) ?? null) : null,
      createdAt: h.createdAt.toISOString(),
    })),
    // EMP-D6: data kerja (bukan sensitif) — terlihat oleh siapa saja yang boleh melihat detail ini.
    homebases: parts.homebases.map((h) => toHomebaseEntry(h, lookup, changers)),
  };
  // Key sensitif hanya ada bila boleh (bukan null).
  if (include.personal) {
    const p = parts.personal;
    // D-059: email pribadi (kolom `employees`, bukan daftar) hanya dibaca bersama bagian data pribadi.
    // Ada email tapi baris `employee_personal` belum ada → tetap dikirim (kolom lain null), supaya form
    // Ubah data tidak membaca email kosong lalu menghapusnya saat simpan.
    const personalEmail = await repository.findPersonalEmail(id);
    detail.personal =
      p || personalEmail
        ? {
            ktpNumber: p?.ktpNumber ?? null,
            npwpNumber: p?.npwpNumber ?? null,
            kkNumber: p?.kkNumber ?? null,
            birthPlace: p?.birthPlace ?? null,
            birthDate: p?.birthDate ? toIso(p.birthDate) : null,
            ktpAddress: p?.ktpAddress ?? null,
            domicileAddress: p?.domicileAddress ?? null,
            maritalStatus: p?.maritalStatus ?? null,
            religion: p?.religion ?? null,
            bpjsEmploymentNumber: p?.bpjsEmploymentNumber ?? null,
            bpjsHealthNumber: p?.bpjsHealthNumber ?? null,
            ptkpStatus: p?.ptkpStatus ?? null,
            originCity: p?.originCity ?? null,
            personalEmail,
            nickname: p?.nickname ?? null,
            nationality: p?.nationality ?? null,
            ethnicity: p?.ethnicity ?? null,
            bloodType: p?.bloodType ?? null,
            drivingLicenseTypes: p?.drivingLicenseTypes ?? [],
            drivingLicenseNumber: p?.drivingLicenseNumber ?? null,
            drivingLicenseNumbers:
              (p?.drivingLicenseNumbers as Record<string, string> | null) ?? null,
            emergencyContactAddress: p?.emergencyContactAddress ?? null,
            domicileVillage: p?.domicileVillage ?? null,
            domicileDistrict: p?.domicileDistrict ?? null,
            domicileCity: p?.domicileCity ?? null,
            domicileProvince: p?.domicileProvince ?? null,
            ktpVillage: p?.ktpVillage ?? null,
            ktpDistrict: p?.ktpDistrict ?? null,
            ktpCity: p?.ktpCity ?? null,
            ktpProvince: p?.ktpProvince ?? null,
            emergencyContact2Name: p?.emergencyContact2Name ?? null,
            emergencyContact2Relationship: p?.emergencyContact2Relationship ?? null,
            emergencyContact2Phone: p?.emergencyContact2Phone ?? null,
            emergencyContact2Address: p?.emergencyContact2Address ?? null,
          }
        : null;
    detail.familyMembers = (parts.familyMembers ?? []).map((f) => ({
      ...f,
      birthDate: f.birthDate ? toIso(f.birthDate) : null,
    }));
  }
  if (include.bank) detail.bankAccount = parts.bankAccount;
  return detail;
}

// ── Validasi referensi ──────────────────────────────────────────────────────

interface RefInput {
  companyId?: string | undefined;
  employmentStatusId?: string | undefined;
  positionId?: string | undefined;
  workLocationId?: string | null | undefined;
  gradeId?: string | null | undefined;
  homebaseId?: string | null | undefined;
}

/** IAM-D3: akun dibatasi tidak boleh membuat/memindahkan karyawan ke Head Office. */
export function assertWorkLocationScope(
  actor: Actor,
  lookup: MasterLookup,
  id: string | null | undefined,
) {
  if (actor.hiddenEmployeeIds !== undefined && id && lookup.locations.get(id)?.isHeadOffice) {
    throw new BusinessRuleError("Lokasi kerja ini di luar cakupan Anda.");
  }
}

export function assertRefs(lookup: MasterLookup, input: RefInput) {
  const check = (
    map: Map<string, { deleted: boolean }>,
    id: string | null | undefined,
    label: string,
  ) => {
    if (!id) return;
    const row = map.get(id);
    if (!row || row.deleted) {
      throw new BusinessRuleError(`${label} tidak ditemukan atau sudah tidak dipakai.`);
    }
  };
  check(lookup.companies, input.companyId, "Perusahaan");
  check(lookup.statuses, input.employmentStatusId, "Status kepegawaian");
  check(lookup.positions, input.positionId, "Jabatan");
  check(lookup.locations, input.workLocationId, "Lokasi kerja");
  check(lookup.grades, input.gradeId, "Grade");
  check(lookup.homebases, input.homebaseId, "Homebase");
  assertNotExternalStatus(lookup, input.employmentStatusId);
}

/** EXT-D7: status Outsourcing/Vendor tidak bisa diberikan ke karyawan. */
function assertNotExternalStatus(lookup: MasterLookup, statusId: string | undefined) {
  if (statusId && isExternalCategory(lookup.statuses.get(statusId)?.category))
    throw new BusinessRuleError(EXTERNAL_NOT_EMPLOYEE_MESSAGE);
}

// PLAN §4.1 + ORG-D9: manager_id menunjuk karyawan aktif (apa pun role akunnya); tanpa siklus.
async function assertManager(
  actor: Actor,
  managerId: string,
  employeeId: string | null,
  tx: repository.EmployeeTx,
) {
  if (managerId === employeeId) throw new BusinessRuleError("Atasan tidak boleh dirinya sendiri.");
  const manager = await repository.findEmployee(managerId, tx);
  // IAM-D3: karyawan tersembunyi (Head Office) tidak bisa dipilih sebagai atasan — pesan sama dengan
  // "tidak ada" agar keberadaannya tidak bocor.
  if (
    !manager?.isActive ||
    manager.onboardingStatus !== "APPROVED" ||
    isHiddenEmployee(actor, managerId)
  ) {
    throw new BusinessRuleError("Atasan harus karyawan aktif.");
  }
  if (!employeeId) return;
  let cursor: string | null = manager.managerId;
  for (let depth = 0; cursor && depth < 100; depth += 1) {
    if (cursor === employeeId) {
      throw new BusinessRuleError(
        "Atasan ini membuat struktur melingkar (bawahan menjadi atasan).",
      );
    }
    cursor = await repository.findManagerId(cursor, tx);
  }
}

function assertNotBeforeJoin(effectiveDate: string, joinDate: Date) {
  if (toDate(effectiveDate) < joinDate) {
    throw new BusinessRuleError("Tanggal efektif tidak boleh sebelum tanggal masuk.");
  }
}

/**
 * Audit PM T5 (2026-11-23): nonaktif mengunci akun saat itu juga (tanpa penjadwalan), jadi tanggal efektif
 * keluar tidak boleh di masa depan — dicatat pada hari efektifnya.
 */
function assertExitNotInFuture(effectiveDate: string, now: Date) {
  if (effectiveDate > todayInJakarta(now)) {
    throw new BusinessRuleError(
      "Tanggal efektif keluar tidak boleh di masa depan. Nonaktifkan pada hari efektifnya.",
    );
  }
}

// ── Tulis ───────────────────────────────────────────────────────────────────

const nullable = <T>(value: T | null | undefined) => (value === undefined ? undefined : value);

// ── EMP-D2: profil lengkap saat tambah manual ───────────────────────────────

function parseProfile(raw: unknown): EmployeeProfile {
  const parsed = employeeProfileInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => ({
        path: ["profile", ...i.path].join("."),
        message: i.message,
      })),
      parsed.error.issues[0]?.message,
    );
  }
  return parsed.data;
}

/** Bagian yang benar-benar diisi (untuk cek grant & audit; isi tidak dicatat). */
function profileSections(p: EmployeeProfile) {
  const personal = p.personal
    ? Object.values(p.personal).some((v) =>
        Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined,
      )
    : false;
  return {
    personal,
    family: p.family.length,
    educations: p.educations.length,
    certifications: p.certifications.length,
    bank: Boolean(p.bank),
  };
}

function assertProfileAccess(actor: Actor, sections: ReturnType<typeof profileSections>) {
  if (
    (sections.personal || sections.family > 0) &&
    !policy.canWriteSensitiveOnCreate(actor, "personal")
  ) {
    throw new ForbiddenError("Data pribadi & keluarga butuh izin employee.personal.write.");
  }
  if (sections.bank && !policy.canWriteSensitiveOnCreate(actor, "bank")) {
    throw new ForbiddenError("Data rekening butuh izin employee.bank.write.");
  }
}

type PersonalProfile = NonNullable<EmployeeProfile["personal"]>;

/** Kolom `employee_personal` dari isian profil (SIM per jenis → jenis, nomor pertama, nomor per jenis). */
function personalRow(p: PersonalProfile, clearEmptyLicenses: boolean) {
  const { personalEmail: _email, drivingLicenses, ...rest } = p;
  const licenses = drivingLicenses.filter(
    (l, i, all) => all.findIndex((x) => x.type === l.type) === i,
  );
  const numbers = Object.fromEntries(
    licenses.filter((l) => l.number).map((l) => [l.type, l.number as string]),
  );
  return {
    ...rest,
    // Tidak dikirim (undefined) = tidak diubah; "" / null = dikosongkan.
    birthDate:
      rest.birthDate === undefined ? undefined : rest.birthDate ? toDate(rest.birthDate) : null,
    drivingLicenseTypes: licenses.map((l) => l.type),
    drivingLicenseNumbers: Object.keys(numbers).length
      ? numbers
      : clearEmptyLicenses
        ? repository.JSON_NULL
        : undefined,
    drivingLicenseNumber: licenses.find((l) => l.number)?.number ?? null,
  };
}

const familyRow = ({ birthDate, ...m }: EmployeeProfile["family"][number]) => ({
  ...m,
  birthDate: birthDate ? toDate(birthDate) : null,
});

async function writeProfile(tx: repository.EmployeeTx, employeeId: string, p: EmployeeProfile) {
  if (p.personal) {
    await importRepo.upsertPersonal(tx, employeeId, personalRow(p.personal, false));
    if (p.personal.personalEmail)
      await repository.setPersonalEmail(tx, employeeId, p.personal.personalEmail);
  }
  for (const m of p.family)
    await importRepo.createFamilyMember(tx, { employeeId, ...familyRow(m) });
  for (const ed of p.educations) await importRepo.createEducation(tx, { employeeId, ...ed });
  for (const c of p.certifications)
    await importRepo.createTraining(tx, {
      employeeId,
      trainingField: c.name,
      certificateNumber: c.number ?? null,
      trainingYear: c.year ?? null,
    });
  if (p.bank) await importRepo.upsertBank(tx, employeeId, p.bank, false);
}

export async function createEmployee(
  ctx: RequestContext,
  input: CreateEmployeeInput,
): Promise<EmployeeListItem> {
  assertCanManage(ctx.actor);
  assertCanCreateIn(ctx.actor, input.companyId);
  const profile = input.profile === undefined ? null : parseProfile(input.profile);
  const sections = profile ? profileSections(profile) : null;
  if (sections) assertProfileAccess(ctx.actor, sections);
  const lookup = await getMasterLookup();
  assertRefs(lookup, input);
  assertWorkLocationScope(
    ctx.actor,
    lookup,
    "workLocationId" in input && typeof input.workLocationId === "string"
      ? input.workLocationId
      : null,
  );
  const category = lookup.statuses.get(input.employmentStatusId)?.category;
  const id = await repository
    .withTransaction(async (tx) => {
      if (input.managerId) await assertManager(ctx.actor, input.managerId, null, tx);
      await assertPositionCompany(input.positionId, input.companyId);
      if (input.orgPostId) {
        await resolvePostPlacement(tx, {
          employeeId: null,
          companyId: input.companyId,
          orgPostId: input.orgPostId,
          positionId: input.positionId,
        });
      }
      // D-053: tanpa nilai eksplisit, atasan yang dikirim bersama pos = diatur manual.
      const managerOverride = input.managerOverride ?? Boolean(input.orgPostId && input.managerId);
      const created = await repository.createEmployee(tx, {
        companyId: input.companyId,
        employeeNumber: input.employeeNumber,
        fullName: input.fullName,
        workEmail: input.workEmail?.toLowerCase() ?? null,
        phoneNumber: input.phoneNumber ?? null,
        emergencyPhone: input.emergencyPhone ?? null,
        emergencyContactName: input.emergencyContactName ?? null,
        emergencyContactRelationship: input.emergencyContactRelationship ?? null,
        gender: input.gender ?? null,
        joinDate: toDate(input.joinDate),
        pkwttStartDate:
          category === "PERMANENT" || category === "PROBATION" ? toDate(input.joinDate) : null,
        employmentStatusId: input.employmentStatusId,
        positionId: input.positionId,
        workLocationId: input.workLocationId ?? null,
        gradeId: input.gradeId ?? null,
        managerId: input.managerId ?? null,
        orgPostId: input.orgPostId ?? null,
        managerOverride,
      });
      if (input.orgPostId) await syncPostManagers(tx, undefined, ctx.actor.accountId);
      // EMP-D6: homebase awal berlaku mulai tanggal masuk (masa depan → hari ini) + kolom turunan.
      if (input.homebaseId) {
        await writeInitialHomebase(tx, {
          employeeId: created.id,
          homebaseId: input.homebaseId,
          effectiveFrom: initialEffectiveFrom(input.joinDate, todayInJakarta()),
          changedBy: ctx.actor.accountId,
        });
      }
      await repository.createHistory(tx, {
        employeeId: created.id,
        changeType: "HIRED",
        effectiveDate: toDate(input.joinDate),
        toStatusId: input.employmentStatusId,
        toPositionId: input.positionId,
        toCompanyId: input.companyId,
        changedBy: ctx.actor.accountId,
      });
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "employee.employee.create",
          entityId: created.id,
          after: {
            employeeNumber: input.employeeNumber,
            companyId: input.companyId,
            employmentStatusId: input.employmentStatusId,
            positionId: input.positionId,
            managerId: input.managerId ?? null,
            orgPostId: input.orgPostId ?? null,
            managerOverride,
            ...(input.homebaseId ? { homebaseId: input.homebaseId } : {}),
            ...(sections ? { profile: sections } : {}),
          },
        },
        tx,
      );
      if (profile) await writeProfile(tx, created.id, profile);
      await assertNotActiveExternal(tx, ctx.actor, [created.id]);
      return created.id;
    })
    .catch((error) =>
      rethrowUnique(error, {
        actor: ctx.actor,
        companyId: input.companyId,
        values: {
          employeeNumber: input.employeeNumber,
          workEmail: input.workEmail?.toLowerCase(),
          personalEmail: profile?.personal?.personalEmail?.toLowerCase(),
          ktpNumber: profile?.personal?.ktpNumber,
        },
      }),
    );
  return loadListItem(id, ctx);
}

/**
 * EMP-D4: HR ber-grant mengubah data pribadi, keluarga, dan rekening karyawan langsung (satu transaksi).
 * Bagian yang dikirim diganti utuh. Audit `employee.sensitive.write` mencatat bagian (tanpa nilai);
 * rekening berubah → karyawan diberi tahu (D-054 poin 3).
 */
export async function updateEmployeeProfile(ctx: RequestContext, id: string, raw: unknown) {
  assertCanManage(ctx.actor);
  const parsed = employeeProfileUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      parsed.error.issues[0]?.message,
    );
  }
  const input = parsed.data;
  const row = await loadInScope(ctx, id);
  const target = targetOf(row);
  if (
    (input.personal || input.family) &&
    !policy.canWriteSensitive(ctx.actor, target, "personal")
  ) {
    throw new ForbiddenError("Ubah data pribadi & keluarga butuh izin employee.personal.write.");
  }
  if (input.bank && !policy.canWriteSensitive(ctx.actor, target, "bank")) {
    throw new ForbiddenError("Ubah rekening butuh izin employee.bank.write.");
  }
  // `personalEmail` tidak dikirim = tidak diubah; "" / null = dikosongkan.
  const emailSent = input.personal !== undefined && input.personal.personalEmail !== undefined;
  if (
    emailSent &&
    (input.personal?.personalEmail ?? null) !== (await repository.findPersonalEmail(id))
  ) {
    const links = await getAccountLinksForEmployees([id]);
    if (!policy.canChangeLoginContact(ctx.actor, links.get(id)?.role ?? null)) {
      throw new ForbiddenError("Email pribadi akun berprivilege hanya bisa diubah Super Admin.");
    }
  }
  const bankChanged = await repository
    .withTransaction(async (tx) => {
      // EXT-D7: dikunci supaya NIK baru tidak balapan dengan Aktifkan kembali.
      await repository.lockEmployee(tx, id);
      const sections = ["PERSONAL", "FAMILY", "BANK"] as const;
      const beforeProfile = await fieldSnapshot(tx, id, sections);
      if (input.personal) {
        await importRepo.upsertPersonal(tx, id, personalRow(input.personal, true));
        if (emailSent)
          await repository.setPersonalEmail(tx, id, input.personal.personalEmail ?? null);
        await assertNotActiveExternal(tx, ctx.actor, [id]);
      }
      if (input.family) await repository.replaceFamilyMembers(tx, id, input.family.map(familyRow));
      let changed = false;
      if (input.bank) {
        const before = await repository.findBankAccount(tx, id);
        changed =
          before?.bankName !== input.bank.bankName ||
          before?.accountNumber !== input.bank.accountNumber ||
          (before?.accountHolder ?? null) !== (input.bank.accountHolder ?? null);
        await importRepo.upsertBank(tx, id, input.bank, before !== null);
      }
      await recordFieldChanges(tx, {
        employeeId: id,
        actorAccountId: ctx.actor.accountId,
        source: "HR_PROFILE",
        changes: await diffSnapshots(
          tx,
          beforeProfile,
          await fieldSnapshot(tx, id, sections),
          sections,
        ),
      });
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "employee.sensitive.write",
          entityId: id,
          after: {
            source: "detail",
            sections: [
              input.personal && "personal",
              input.family && "family",
              input.bank && "bank",
            ].filter(Boolean),
          },
        },
        tx,
      );
      return changed;
    })
    .catch((error) =>
      rethrowUnique(error, {
        actor: ctx.actor,
        selfId: id,
        companyId: row.companyId,
        values: {
          personalEmail: input.personal?.personalEmail?.toLowerCase(),
          ktpNumber: input.personal?.ktpNumber,
        },
      }),
    );
  if (bankChanged) {
    const [account] = await getEmployeeAccountStates([id]);
    if (account?.isActive && account.accountId !== ctx.actor.accountId) {
      await notify({
        recipients: [{ accountId: account.accountId, email: account.email }],
        type: "employee.bank_changed",
        title: "Rekening Anda diperbarui",
        body: "HR memperbarui data rekening Anda. Hubungi HR bila Anda tidak mengenali perubahan ini.",
        link: "/ess",
        dedupeKey: `bank-changed:${id}:${Date.now()}`,
        email: true,
      });
    }
  }
  return getEmployee(ctx, id, "full");
}

export async function updateEmployee(
  ctx: RequestContext,
  id: string,
  input: UpdateEmployeeInput,
  now = new Date(),
): Promise<EmployeeListItem> {
  assertCanManage(ctx.actor);
  const lookup = await getMasterLookup();
  // EMP-D11 T10: PT tujuan untuk pesan bentrok unik (diisi di dalam transaksi).
  let targetCompanyId: string | undefined = input.companyId;
  await repository
    .withTransaction(async (tx) => {
      const before = await loadInScope(ctx, id, tx);
      if (!policy.canUpdateEmployee(ctx.actor, targetOf(before))) {
        throw new ForbiddenError(
          "Anda tidak boleh mengubah data kepegawaian milik sendiri lewat jalur HR.",
        );
      }
      // D-063: NIP boleh belum ada, tetapi sekali terisi tidak dikosongkan (login NIP & dokumen bergantung padanya).
      if (input.employeeNumber === null && before.employeeNumber) {
        throw new BusinessRuleError("NIP yang sudah terisi tidak bisa dikosongkan.");
      }
      // D-049: hanya rujukan yang BERUBAH yang harus aktif; nilai lama yang sudah diarsipkan tetap boleh
      // dikirim ulang oleh form supaya field lain masih bisa diubah.
      const changed = <T>(next: T | undefined, current: T): T | undefined =>
        next !== undefined && next !== current ? next : undefined;
      assertWorkLocationScope(ctx.actor, lookup, input.workLocationId);
      assertRefs(lookup, {
        companyId: changed(input.companyId, before.companyId),
        positionId: changed(input.positionId, before.positionId),
        workLocationId: changed(input.workLocationId, before.workLocationId),
        gradeId: changed(input.gradeId, before.gradeId),
      });
      if (!before.isActive) {
        throw new BusinessRuleError(
          "Data karyawan nonaktif hanya arsip. Aktifkan kembali untuk mengubah.",
        );
      }
      // D-040: memindahkan karyawan hanya ke PT dalam cakupan aktor.
      const companyChanged = input.companyId !== undefined && input.companyId !== before.companyId;
      if (companyChanged) assertCanCreateIn(ctx.actor, input.companyId as string);
      if (input.managerId && input.managerId !== before.managerId) {
        await assertManager(ctx.actor, input.managerId, id, tx);
      }
      // D-051/D-052: jabatan sesuai PT; pos ikut jabatan & PT (pindah jabatan/PT tanpa pos baru →
      // pos lama dilepas); atasan otomatis dihitung ulang (D-053).
      const companyId = input.companyId ?? before.companyId;
      targetCompanyId = companyId;
      const positionChanged =
        input.positionId !== undefined && input.positionId !== before.positionId;
      if (positionChanged || companyChanged) {
        await assertPositionCompany(input.positionId ?? before.positionId, companyId);
      }
      let orgPostId: string | null | undefined = input.orgPostId;
      let nextPositionId = input.positionId;
      if (orgPostId === undefined && (positionChanged || companyChanged) && before.orgPostId) {
        orgPostId = null;
      }
      if (orgPostId && (orgPostId !== before.orgPostId || positionChanged || companyChanged)) {
        const placed = await resolvePostPlacement(tx, {
          employeeId: id,
          companyId,
          orgPostId,
          positionId: input.positionId ?? (input.orgPostId ? undefined : before.positionId),
        });
        if (input.positionId === undefined && placed.positionId !== before.positionId) {
          nextPositionId = placed.positionId;
        }
      }
      const managerOverride =
        input.managerOverride ??
        (input.managerId !== undefined && (orgPostId ?? before.orgPostId) ? true : undefined);
      await repository.updateEmployee(tx, id, {
        employeeNumber: input.employeeNumber,
        fullName: input.fullName,
        workEmail:
          input.workEmail === undefined ? undefined : (input.workEmail?.toLowerCase() ?? null),
        phoneNumber: nullable(input.phoneNumber),
        emergencyPhone: nullable(input.emergencyPhone),
        emergencyContactName: nullable(input.emergencyContactName),
        emergencyContactRelationship: nullable(input.emergencyContactRelationship),
        gender: nullable(input.gender),
        joinDate: input.joinDate ? toDate(input.joinDate) : undefined,
        companyId: input.companyId,
        positionId: nextPositionId,
        workLocationId: nullable(input.workLocationId),
        gradeId: nullable(input.gradeId),
        managerId: nullable(input.managerId),
        orgPostId,
        managerOverride,
      });
      const after = await repository.findEmployee(id, tx);
      // Audit PM T4: langkah atasan yang masih menunggu ikut pindah ke atasan baru.
      if (after && after.managerId !== before.managerId)
        await reassignPendingManagerSteps(tx, id, after.managerId);
      if (after)
        await recordFieldChanges(tx, {
          employeeId: id,
          actorAccountId: ctx.actor.accountId,
          source: "HR_FORM",
          changes: [
            ...(await diffWork(tx, before, after, lookup)),
            ...diffScalars("EMERGENCY", before, after, [
              "emergencyContactName",
              "emergencyContactRelationship",
              "emergencyPhone",
            ]),
          ],
        });
      if (before.orgPostId || orgPostId) await syncPostManagers(tx, undefined, ctx.actor.accountId);
      // D-048: nomor induk berubah → alamat login NIK ikut (gagal di Supabase → seluruh perubahan batal).
      if (input.employeeNumber && input.employeeNumber !== before.employeeNumber && ctx.nikLogin) {
        await applyNikLogin(id, input.employeeNumber, ctx.nikLogin, tx, "refresh");
      }
      if (companyChanged) {
        // D-039: pindah perusahaan dalam grup tercatat di riwayat.
        await repository.createHistory(tx, {
          employeeId: id,
          changeType: "COMPANY_CHANGED",
          effectiveDate: toDate(todayInJakarta(now)),
          fromCompanyId: before.companyId,
          toCompanyId: input.companyId as string,
          changedBy: ctx.actor.accountId,
        });
      }
      await recordPositionChange(
        tx,
        id,
        before.positionId,
        nextPositionId,
        ctx.actor.accountId,
        now,
      );
      // Audit hanya nama field yang berubah + id referensi (tanpa kontak pribadi).
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "employee.employee.update",
          entityId: id,
          before: {
            companyId: before.companyId,
            positionId: before.positionId,
            managerId: before.managerId,
            orgPostId: before.orgPostId,
            managerOverride: before.managerOverride,
            workLocationId: before.workLocationId,
            gradeId: before.gradeId,
          },
          after: { changedFields: Object.keys(input) },
        },
        tx,
      );
    })
    .catch((error) =>
      rethrowUnique(error, {
        actor: ctx.actor,
        selfId: id,
        companyId: targetCompanyId,
        values: {
          employeeNumber: input.employeeNumber,
          workEmail: input.workEmail?.toLowerCase(),
        },
      }),
    );
  return loadListItem(id, ctx);
}

export async function changeStatus(ctx: RequestContext, id: string, input: ChangeStatusInput) {
  assertCanManage(ctx.actor);
  const lookup = await getMasterLookup();
  assertRefs(lookup, input);
  assertWorkLocationScope(
    ctx.actor,
    lookup,
    "workLocationId" in input && typeof input.workLocationId === "string"
      ? input.workLocationId
      : null,
  );
  const warnings = await repository.withTransaction(async (tx) => {
    await repository.lockEmployee(tx, id);
    const before = await loadInScope(ctx, id, tx);
    if (!before.isActive)
      throw new BusinessRuleError("Karyawan nonaktif. Gunakan menu Pengaktifan Karyawan.");
    const from = lookup.statuses.get(before.employmentStatusId)?.category ?? null;
    const to = lookup.statuses.get(input.employmentStatusId)?.category ?? null;
    if (
      from === "PKWT" ||
      from === "PROBATION" ||
      ((to === "PKWT" || to === "PROBATION") && !input.contract)
    ) {
      throw new BusinessRuleError("Perubahan PKWT/masa percobaan harus melalui tab Kepegawaian.");
    }
    if (input.contract && to !== "PKWT" && to !== "PROBATION")
      throw new BusinessRuleError("Field kontrak hanya untuk tujuan PKWT atau masa percobaan.");
    if (
      input.contract &&
      !canManageContractsInCompany(ctx.actor, {
        companyId: before.companyId,
        employeeId: before.id,
      })
    )
      throw new ForbiddenError();
    if (before.employmentStatusId === input.employmentStatusId)
      throw new ConflictError("Status kepegawaian baru sama dengan status saat ini.");
    assertNotBeforeJoin(input.effectiveDate, before.joinDate);
    const pkwttStartDate =
      to === "PROBATION" && input.contract
        ? toDate(input.contract.startDate)
        : to === "PERMANENT" && from !== "PERMANENT"
          ? toDate(input.effectiveDate)
          : to !== "PROBATION" && to !== "PERMANENT"
            ? null
            : before.pkwttStartDate;
    await repository.updateEmployee(tx, id, {
      employmentStatusId: input.employmentStatusId,
      pkwttStartDate,
    });
    let warnings: string[] = [];
    if (input.contract && (to === "PKWT" || to === "PROBATION")) {
      const result = await fillContract(
        { ...before, category: to },
        { ...input.contract, kind: to, ...(input.note !== undefined ? { note: input.note } : {}) },
        ctx.actor.accountId,
        tx,
      );
      warnings = result.warnings;
      await copyActiveContract(tx, id, result.contract);
      await auditContract(ctx, id, "create", result.contract.id, tx);
    }
    await repository.createHistory(tx, {
      employeeId: id,
      changeType: "STATUS_CHANGED",
      effectiveDate: toDate(input.effectiveDate),
      fromStatusId: before.employmentStatusId,
      toStatusId: input.employmentStatusId,
      note: input.note ?? null,
      changedBy: ctx.actor.accountId,
    });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "employee.employee.change_status",
        entityId: id,
        before: { employmentStatusId: before.employmentStatusId },
        after: { employmentStatusId: input.employmentStatusId, effectiveDate: input.effectiveDate },
        reason: input.note ?? null,
      },
      tx,
    );
    return warnings;
  });
  return { ...(await loadListItem(id, ctx)), warnings };
}

export async function deactivateEmployee(
  ctx: RequestContext,
  id: string,
  input: DeactivateInput,
  deps: { authAdmin: AuthAdmin },
  now = new Date(),
): Promise<EmployeeListItem> {
  await repository.withTransaction(async (tx) => {
    await repository.lockEmployee(tx, id);
    const before = await loadInScope(ctx, id, tx);
    if (!policy.canDeactivateEmployee(ctx.actor, targetOf(before))) throw new ForbiddenError();
    await deactivateInTransaction(ctx, before, input, deps, tx, now);
  });
  return loadListItem(id, ctx);
}

// KTR-K1: one path for account ban, post release, history and audit; caller owns the transaction.
async function deactivateInTransaction(
  ctx: RequestContext,
  before: Awaited<ReturnType<typeof loadInScope>>,
  input: DeactivateInput,
  deps: { authAdmin: AuthAdmin },
  tx: repository.EmployeeTx,
  now = new Date(),
): Promise<void> {
  const id = before.id;
  if (!before.isActive) throw new ConflictError("Karyawan sudah nonaktif.");
  assertNotBeforeJoin(input.effectiveDate, before.joinDate);
  assertExitNotInFuture(input.effectiveDate, now);
  await repository.updateEmployee(tx, id, {
    isActive: false,
    endDate: toDate(input.effectiveDate),
    exitReason: input.exitReason,
    // D-051: slot pos dilepas (pos menjadi Kosong); bawahan dihitung ulang atasannya (D-053).
    orgPostId: null,
  });
  if (before.orgPostId) await syncPostManagers(tx, undefined, ctx.actor.accountId);
  // Audit PM T4: pengajuan bawahan yang menunggu karyawan ini → tanpa atasan (SA/HR).
  await releasePendingManagerSteps(tx, id);
  await repository.createHistory(tx, {
    employeeId: id,
    changeType: "DEACTIVATED",
    effectiveDate: toDate(input.effectiveDate),
    fromStatusId: before.employmentStatusId,
    exitReason: input.exitReason,
    note: input.note ?? null,
    changedBy: ctx.actor.accountId,
  });
  // PLAN §4.5: karyawan nonaktif tidak bisa login (akun + ban Supabase, satu transaksi).
  const account = await deactivateAccountOfEmployee(ctx, id, deps, tx);
  await writeAudit(
    {
      ...auditBase(ctx),
      action: "employee.employee.deactivate",
      entityId: id,
      before: { isActive: true },
      after: {
        isActive: false,
        effectiveDate: input.effectiveDate,
        exitReason: input.exitReason,
        account,
      },
      reason: input.note ?? null,
    },
    tx,
  );
}

export async function reactivateEmployee(
  ctx: RequestContext,
  id: string,
  input: ReactivateInput,
): Promise<EmployeeListItem> {
  assertCanManage(ctx.actor);
  const lookup = await getMasterLookup();
  assertRefs(lookup, input);
  assertWorkLocationScope(
    ctx.actor,
    lookup,
    "workLocationId" in input && typeof input.workLocationId === "string"
      ? input.workLocationId
      : null,
  );
  await repository.withTransaction(async (tx) => {
    await repository.lockEmployee(tx, id);
    const before = await loadInScope(ctx, id, tx);
    if (before.isActive) throw new ConflictError("Karyawan sudah aktif.");
    assertNotBeforeJoin(input.effectiveDate, before.joinDate);
    const statusId = input.employmentStatusId ?? before.employmentStatusId;
    assertNotExternalStatus(lookup, statusId);
    const from = lookup.statuses.get(before.employmentStatusId)?.category ?? null;
    const to = lookup.statuses.get(statusId)?.category ?? null;
    // KTR-D4 "tanpa jalan pintas": pindah ke/dari PKWT/Percobaan hanya lewat aksi kontrak (sama dengan changeStatus).
    if (statusId !== before.employmentStatusId && [from, to].some(isContractCategory)) {
      throw new BusinessRuleError(
        "Perubahan PKWT/masa percobaan harus melalui tab Kepegawaian. Aktifkan kembali dengan status semula.",
      );
    }
    await repository.updateEmployee(tx, id, {
      isActive: true,
      endDate: null,
      exitReason: null,
      employmentStatusId: statusId,
      // KTR-D7: masuk PKWTT dari kategori lain → masa kerja PKWTT mulai tanggal efektif; keluar PKWTT → kosong.
      ...(statusId === before.employmentStatusId
        ? {}
        : {
            pkwttStartDate:
              to === "PERMANENT" && from !== "PERMANENT"
                ? toDate(input.effectiveDate)
                : to === "PERMANENT"
                  ? before.pkwttStartDate
                  : null,
          }),
    });
    await assertNotActiveExternal(tx, ctx.actor, [id]);
    await repository.createHistory(tx, {
      employeeId: id,
      changeType: "REACTIVATED",
      effectiveDate: toDate(input.effectiveDate),
      fromStatusId: before.employmentStatusId,
      toStatusId: statusId,
      note: input.note ?? null,
      changedBy: ctx.actor.accountId,
    });
    // Akun login TIDAK diaktifkan otomatis (keputusan 2026-09-29): lewat menu Akun.
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "employee.employee.reactivate",
        entityId: id,
        before: { isActive: false, exitReason: before.exitReason },
        after: { isActive: true, effectiveDate: input.effectiveDate, employmentStatusId: statusId },
        reason: input.note ?? null,
      },
      tx,
    );
  });
  return loadListItem(id, ctx);
}

// ── Struktur organisasi & pilihan atasan ────────────────────────────────────

export async function getOrgStructure(ctx: RequestContext): Promise<OrgStructure> {
  if (!policy.canReadOrgStructure(ctx.actor)) throw new ForbiddenError();
  // D-040: direktori per PT (SA semua; HR penugasan; MANAGER/EMPLOYEE PT sendiri).
  const companies = policy.directoryCompanyIds(ctx.actor);
  const [lookup, employees] = await Promise.all([
    getMasterLookup(),
    repository.listActiveForStructure(companies === null ? null : [...companies], ctx.actor),
  ]);
  const byPosition = new Map<string, typeof employees>();
  for (const employee of employees) {
    const list = byPosition.get(employee.positionId) ?? [];
    list.push(employee);
    byPosition.set(employee.positionId, list);
  }
  const positions = [...lookup.positions.values()];
  const departments = [...lookup.departments.values()]
    .filter((department) => !department.deleted)
    .map((department) => ({
      id: department.id,
      name: department.name,
      parentId: department.parentId,
      unitType: department.unitType,
      positions: positions
        .filter((p) => p.departmentId === department.id)
        // Jabatan yang dihapus tetap tampil bila masih ada pemegangnya.
        .filter((p) => !p.deleted || byPosition.has(p.id))
        // D-050: urut level (Direksi → Helper), lalu nama; tanpa level di akhir.
        .sort(
          (a, b) =>
            (a.level ? POSITION_LEVELS.indexOf(a.level) : POSITION_LEVELS.length) -
              (b.level ? POSITION_LEVELS.indexOf(b.level) : POSITION_LEVELS.length) ||
            a.name.localeCompare(b.name, "id"),
        )
        .map((p) => ({
          id: p.id,
          name: p.name,
          level: p.level,
          employees: (byPosition.get(p.id) ?? []).map(({ positionId: _p, ...rest }) => rest),
        })),
    }));
  return { departments, totalEmployees: employees.length };
}

export async function listManagerOptions(ctx: RequestContext): Promise<ManagerOption[]> {
  assertCanManage(ctx.actor);
  const [lookup, rows] = await Promise.all([
    getMasterLookup(),
    // D-040: HR hanya melihat karyawan PT yang ditugaskan; SA semua PT.
    repository.findActiveApprovedBriefs(
      ctx.actor.companyIds === null ? null : [...ctx.actor.companyIds],
      ctx.actor,
    ),
  ]);
  const activeAccounts = await employeesWithActiveAccount(rows.map((row) => row.id));
  return rows.map((row) => ({
    id: row.id,
    fullName: row.fullName,
    employeeNumber: row.employeeNumber,
    hasActiveAccount: activeAccounts.has(row.id),
    position: lookup.positions.get(row.positionId)?.name ?? "—",
  }));
}

// ── Foto profil (D-037) ─────────────────────────────────────────────────────
// Alur: (1) upload-url → path unik + token sekali pakai; (2) browser mengunggah langsung ke Storage;
// (3) konfirmasi → server memeriksa objek (ada, tipe gambar, ≤ 2 MB) lalu menyimpan path.
// Bucket private: foto hanya bisa dibaca lewat URL bertanda tangan dari API.

const PHOTO_EXTENSION: Record<PhotoUploadUrlInput["contentType"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

async function loadPhotoTarget(ctx: RequestContext, id: string) {
  const row = await repository.findEmployee(id);
  const target = row ? targetOf(row) : null;
  if (
    !row ||
    !target ||
    !visibleToActor(ctx.actor, row) ||
    !policy.canViewEmployee(ctx.actor, target)
  ) {
    throw new NotFoundError("Karyawan tidak ditemukan.");
  }
  if (!policy.canChangePhoto(ctx.actor, target)) {
    throw new ForbiddenError("Anda tidak berhak mengubah foto karyawan ini.");
  }
  return row;
}

const PHOTO_UPLOAD_URL_ACTION = "employee.photo.upload_url";

export async function createPhotoUploadUrl(
  ctx: RequestContext,
  id: string,
  input: PhotoUploadUrlInput,
): Promise<PhotoUploadUrl> {
  await loadPhotoTarget(ctx, id);
  // ONB-D7 (K4): foto milik sendiri (karyawan/wizard) dibatasi per jam; HR mengunggah untuk banyak
  // karyawan sehingga tidak dibatasi di sini.
  const own = ctx.actor.employeeId === id;
  if (own) {
    await assertAuditRate(ctx.actor.accountId, [PHOTO_UPLOAD_URL_ACTION], 30, 60 * 60 * 1000);
  }
  const path = `${photoDir(ctx, id)}${crypto.randomUUID()}.${PHOTO_EXTENSION[input.contentType]}`;
  const upload = await storageOf(ctx).createSignedUploadUrl(EMPLOYEE_PHOTO_BUCKET, path);
  if (own) {
    await writeAudit({ ...auditBase(ctx), action: PHOTO_UPLOAD_URL_ACTION, entityId: id });
  }
  return {
    bucket: EMPLOYEE_PHOTO_BUCKET,
    path,
    token: upload.token,
    signedUrl: upload.signedUrl,
    maxBytes: EMPLOYEE_PHOTO_MAX_BYTES,
  };
}

export async function confirmPhoto(
  ctx: RequestContext,
  id: string,
  input: PhotoConfirmInput,
): Promise<PhotoResult> {
  const row = await loadPhotoTarget(ctx, id);
  // Path wajib milik pegawai ini di lingkungan ini (mencegah memakai foto orang lain/lingkungan lain).
  if (!input.path.startsWith(photoDir(ctx, id))) {
    throw new BusinessRuleError("Foto tidak valid untuk karyawan ini.");
  }
  // Konfirmasi ulang untuk unggahan yang sama (path mentah atau hasil encode ulangnya).
  const sameUpload = [
    input.path,
    ...EMPLOYEE_PHOTO_MIME_TYPES.map((t) => derivedPath(input.path, t)),
  ];
  if (row.photoPath && sameUpload.includes(row.photoPath)) {
    const urls = await signPhotoUrls(ctx, [row.photoPath]);
    return { photoUrl: urls.get(row.photoPath) ?? null };
  }
  const storage = storageOf(ctx);
  // ONB-D7: isi file diperiksa (magic-byte); JPEG/PNG di-encode ulang ke JPEG tanpa EXIF/GPS.
  const photo = await sanitizeUpload(storage, EMPLOYEE_PHOTO_BUCKET, input.path, {
    allowed: EMPLOYEE_PHOTO_MIME_TYPES,
    maxBytes: EMPLOYEE_PHOTO_MAX_BYTES,
    maxSide: 1024,
    maxPixels: PHOTO_MAX_PIXELS,
    forceJpeg: true,
    messages: {
      missing: "Foto belum terunggah. Coba unggah ulang.",
      invalid: "Foto harus berupa gambar JPG, PNG, atau WebP maksimal 2 MB.",
    },
    isClaimed: async (target) => (await repository.findEmployee(id))?.photoPath === target,
  });

  await repository
    .withTransaction(async (tx) => {
      const before = await repository.findEmployee(id, tx);
      await repository.setPhotoPath(id, photo.path, tx);
      if (before?.photoPath !== photo.path)
        await recordFieldChanges(tx, {
          employeeId: id,
          actorAccountId: ctx.actor.accountId,
          source: "PHOTO",
          changes: [{ section: "PHOTO", field: "photo", oldValue: null, newValue: "Foto baru" }],
        });
    })
    .catch(async (error: unknown) => {
      await photo.rollback();
      await removeQuietly(storage, input.path);
      throw error;
    });
  await photo.commit();
  await writeAudit({
    ...auditBase(ctx),
    action: "employee.photo.update",
    entityId: id,
    before: { hasPhoto: row.photoPath !== null },
    after: { hasPhoto: true },
  });
  // Foto lama dihapus setelah path baru tersimpan; gagal hapus tidak membatalkan perubahan.
  if (row.photoPath) await removeQuietly(storage, row.photoPath);
  const urls = await signPhotoUrls(ctx, [photo.path]);
  return { photoUrl: urls.get(photo.path) ?? null };
}

export async function deletePhoto(ctx: RequestContext, id: string): Promise<PhotoResult> {
  const row = await loadPhotoTarget(ctx, id);
  if (!row.photoPath) return { photoUrl: null };
  await repository.withTransaction(async (tx) => {
    const before = await repository.findEmployee(id, tx);
    await repository.setPhotoPath(id, null, tx);
    if (before?.photoPath)
      await recordFieldChanges(tx, {
        employeeId: id,
        actorAccountId: ctx.actor.accountId,
        source: "PHOTO",
        changes: [{ section: "PHOTO", field: "photo", oldValue: "Foto lama", newValue: null }],
      });
  });
  await writeAudit({
    ...auditBase(ctx),
    action: "employee.photo.delete",
    entityId: id,
    before: { hasPhoto: true },
    after: { hasPhoto: false },
  });
  await removeQuietly(storageOf(ctx), row.photoPath);
  return { photoUrl: null };
}

async function removeQuietly(storage: StorageAdmin, path: string) {
  try {
    await storage.removeObjects(EMPLOYEE_PHOTO_BUCKET, [path]);
  } catch {
    // Objek yatim tidak berbahaya (bucket private); tidak ada data pribadi yang dicatat di sini.
  }
}

// ── D-049: dukungan master data untuk modul organization (disuntik di app.ts) ──────────────────
// Organization tidak boleh membaca tabel employee (PLAN §3.2.4); data yang dibutuhkannya disediakan
// di sini tanpa data per orang (hanya jumlah) dan pemindahan rujukan saat gabungkan.

export const employeeMasterDataSupport = {
  ...employeePostSupport,
  countByMasterRef: (kind: repository.MasterRefKind) => repository.countByMasterRef(kind),
  reassignMasterRef: (
    tx: repository.EmployeeTx,
    kind: Exclude<repository.MasterRefKind, "company">,
    fromId: string,
    toId: string,
    actorAccountId?: string,
  ) => reassignMasterRefWithChanges(tx, kind, fromId, toId, actorAccountId),
};

async function reassignMasterRefWithChanges(
  tx: repository.EmployeeTx,
  kind: Exclude<repository.MasterRefKind, "company">,
  fromId: string,
  toId: string,
  actorAccountId?: string,
) {
  const impacted = await repository.findEmployeesByMasterRef(tx, kind, fromId);
  const lookup = await getMasterLookup(tx);
  if (kind === "homebase")
    return reassignHomebaseWithChanges(tx, impacted, lookup, fromId, toId, actorAccountId);
  const names =
    kind === "position"
      ? lookup.positions
      : kind === "status"
        ? lookup.statuses
        : kind === "grade"
          ? lookup.grades
          : lookup.locations;
  const field = kind === "location" ? "workLocation" : kind;
  const groupId = crypto.randomUUID();
  for (const employee of impacted)
    await recordFieldChanges(tx, {
      employeeId: employee.id,
      actorAccountId: actorAccountId ?? null,
      source: "MASTER_MERGE",
      groupId,
      changes: [
        {
          section: "WORK",
          field,
          oldValue: names.get(fromId)?.name ?? null,
          newValue: names.get(toId)?.name ?? null,
        },
      ],
    });
  return repository.reassignMasterRef(tx, kind, fromId, toId);
}

/**
 * EMP-D6: gabung master homebase — karyawan yang homebase sekarangnya sumber dicatat EMP-D5
 * `MASTER_MERGE` (teks "<Nama> (berlaku YYYY-MM-DD)" baris terbaru), lalu kolom turunan dan semua baris
 * riwayat dipindah ke tujuan.
 */
async function reassignHomebaseWithChanges(
  tx: repository.EmployeeTx,
  impacted: { id: string }[],
  lookup: MasterLookup,
  fromId: string,
  toId: string,
  actorAccountId?: string,
) {
  const latest = new Map<string, { homebaseId: string; effectiveFrom: Date }>();
  for (const row of await homebaseRepo.listLatestEntriesFor(
    tx,
    impacted.map((e) => e.id),
  )) {
    if (!latest.has(row.employeeId)) latest.set(row.employeeId, row);
  }
  const groupId = crypto.randomUUID();
  for (const employee of impacted) {
    const entry = latest.get(employee.id);
    await recordFieldChanges(tx, {
      employeeId: employee.id,
      actorAccountId: actorAccountId ?? null,
      source: "MASTER_MERGE",
      groupId,
      changes: [
        {
          section: "WORK",
          field: "homebase",
          oldValue: entry
            ? homebaseChangeText(lookup, entry)
            : (lookup.homebases.get(fromId)?.name ?? null),
          newValue: entry
            ? homebaseChangeText(lookup, { ...entry, homebaseId: toId })
            : (lookup.homebases.get(toId)?.name ?? null),
        },
      ],
    });
  }
  return repository.reassignMasterRef(tx, "homebase", fromId, toId);
}

/** KTR-D4: kategori yang perpindahannya wajib lewat aksi kontrak (PKWT & masa percobaan). */
function isContractCategory(category: EmploymentCategory | null): boolean {
  return category === "PKWT" || category === "PROBATION";
}
async function contractEmployee(ctx: RequestContext, id: string, tx?: repository.EmployeeTx) {
  const row = await loadInScope(ctx, id, tx);
  const category = (await getMasterLookup()).statuses.get(row.employmentStatusId)?.category ?? null;
  return { ...row, category };
}
async function managedContractEmployee(ctx: RequestContext, id: string, tx: repository.EmployeeTx) {
  if (!canManageContracts(ctx.actor)) throw new ForbiddenError();
  await repository.lockEmployee(tx, id);
  const row = await contractEmployee(ctx, id, tx);
  if (!canManageContractsInCompany(ctx.actor, { companyId: row.companyId, employeeId: row.id }))
    throw new NotFoundError("Karyawan tidak ditemukan.");
  if (!row.isActive)
    throw new BusinessRuleError("Karyawan nonaktif tidak dapat dikelola kontraknya.");
  return row;
}
async function auditContract(
  ctx: RequestContext,
  employeeId: string,
  action: string,
  contractId: string | null,
  tx: repository.EmployeeTx,
) {
  await writeAudit(
    {
      ...auditBase(ctx),
      action: `contract.contract.${action}`,
      entityType: "contract",
      entityId: employeeId,
      after: { contractId },
    },
    tx,
  );
}
// D-004: daftar employee membaca salinan ini, tanpa query ke skema contract.
export async function copyActiveContract(
  tx: repository.EmployeeTx,
  id: string,
  contract: NonNullable<ContractActionResult["contract"]> | null,
) {
  await repository.updateEmployee(tx, id, {
    contractStage: contract?.kind === "PKWT" ? contract.sequence : null,
    contractEndDate: contract ? toDate(contract.endDate) : null,
  });
}
export async function getEmployeeContracts(ctx: RequestContext, id: string) {
  const employee = await contractEmployee(ctx, id);
  const { actor } = ctx;
  const access = {
    manage:
      employee.isActive &&
      canManageContractsInCompany(actor, {
        companyId: employee.companyId,
        employeeId: employee.id,
      }),
    missingGrant: actor.role === "HR_ADMIN" && !canManageContracts(actor),
  };
  return readEmployeeContracts(employee, JAKARTA_DATE.format(new Date()), access, undefined, actor);
}
export async function createEmployeeContract(
  ctx: RequestContext,
  id: string,
  input: CreateContractInput,
): Promise<ContractActionResult> {
  return repository.withTransaction(async (tx) => {
    const employee = await managedContractEmployee(ctx, id, tx);
    const result = await fillContract(employee, input, ctx.actor.accountId, tx);
    await copyActiveContract(tx, id, result.contract);
    await repository.createHistory(tx, {
      employeeId: id,
      changeType: "CONTRACT_STAGE_CHANGED",
      effectiveDate: toDate(input.startDate),
      fromStatusId: employee.employmentStatusId,
      toStatusId: employee.employmentStatusId,
      note: input.note ?? null,
      changedBy: ctx.actor.accountId,
    });
    await auditContract(ctx, id, "create", result.contract.id, tx);
    return result;
  });
}
/** KTR-D12: riwayat per field (tab Riwayat › Data kerja) untuk koreksi tanggal kontrak aktif. */
export async function recordContractCorrection(
  tx: repository.EmployeeTx,
  employeeId: string,
  actorAccountId: string,
  source: "HR_PROFILE" | "IMPORT",
  before: { id: string; startDate: string; endDate: string; pkwtFirstStartDate: string | null },
  after: { startDate: string; endDate: string; pkwtFirstStartDate: string | null },
) {
  await recordFieldChanges(tx, {
    employeeId,
    actorAccountId,
    source,
    refId: before.id,
    changes: [
      {
        section: "WORK",
        field: "contractStartDate",
        oldValue: before.startDate,
        newValue: after.startDate,
      },
      {
        section: "WORK",
        field: "contractEndDate",
        oldValue: before.endDate,
        newValue: after.endDate,
      },
      {
        section: "WORK",
        field: "pkwtFirstStartDate",
        oldValue: before.pkwtFirstStartDate,
        newValue: after.pkwtFirstStartDate,
      },
    ],
  });
}
export async function correctEmployeeContract(
  ctx: RequestContext,
  id: string,
  contractId: string,
  input: CorrectContractInput,
): Promise<ContractActionResult> {
  return repository.withTransaction(async (tx) => {
    const employee = await managedContractEmployee(ctx, id, tx);
    if (employee.category !== "PKWT" && employee.category !== "PROBATION")
      throw new BusinessRuleError("Koreksi data kontrak hanya untuk PKWT atau masa percobaan.");
    const result = await correctContract(employee, contractId, input, ctx.actor.accountId, tx);
    await copyActiveContract(tx, id, result.contract);
    await recordContractCorrection(
      tx,
      id,
      ctx.actor.accountId,
      "HR_PROFILE",
      result.before,
      result.contract,
    );
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "contract.contract.correct",
        entityType: "contract",
        entityId: id,
        before: {
          contractId: result.before.id,
          startDate: result.before.startDate,
          endDate: result.before.endDate,
          pkwtFirstStartDate: result.before.pkwtFirstStartDate,
        },
        after: {
          startDate: result.contract.startDate,
          endDate: result.contract.endDate,
          pkwtFirstStartDate: result.contract.pkwtFirstStartDate,
        },
        reason: input.note,
      },
      tx,
    );
    return { contract: result.contract, warnings: result.warnings };
  });
}
export async function extendEmployeeContract(
  ctx: RequestContext,
  id: string,
  contractId: string,
  input: ExtendContractInput,
): Promise<ContractActionResult> {
  return repository.withTransaction(async (tx) => {
    const employee = await managedContractEmployee(ctx, id, tx);
    if (employee.category !== "PKWT")
      throw new BusinessRuleError("Hanya karyawan PKWT yang dapat diperpanjang.");
    const result = await extendContract(employee, contractId, input, ctx.actor.accountId, tx);
    await copyActiveContract(tx, id, result.contract);
    await repository.createHistory(tx, {
      employeeId: id,
      changeType: "CONTRACT_STAGE_CHANGED",
      effectiveDate: toDate(result.contract.startDate),
      fromStatusId: employee.employmentStatusId,
      toStatusId: employee.employmentStatusId,
      note: input.note ?? null,
      changedBy: ctx.actor.accountId,
    });
    await auditContract(ctx, id, "extend", result.contract.id, tx);
    return result;
  });
}
export async function promoteEmployee(
  ctx: RequestContext,
  id: string,
  input: PromoteEmployeeInput,
): Promise<ContractActionResult> {
  return repository.withTransaction(async (tx) => {
    const before = await managedContractEmployee(ctx, id, tx);
    if (
      before.category !== "PKWT" &&
      before.category !== "DAILY_WORKER" &&
      before.category !== "PROBATION"
    )
      throw new BusinessRuleError("Pengangkatan hanya untuk PKWT, THL, atau masa percobaan.");
    assertNotBeforeJoin(input.effectiveDate, before.joinDate);
    const status = [...(await getMasterLookup()).statuses.values()].find(
      (s) => s.category === "PERMANENT" && !s.deleted,
    );
    if (!status) throw new BusinessRuleError("Status PKWTT Permanen belum tersedia.");
    let contract: ContractActionResult["contract"] = null;
    if (before.category !== "DAILY_WORKER") {
      const active = await getActiveContract(id, tx);
      if (
        (before.category === "PKWT" && active.kind !== "PKWT") ||
        (before.category === "PROBATION" && active.kind !== "PROBATION")
      )
        throw new BusinessRuleError("Jenis kontrak tidak sesuai status kepegawaian.");
      if (input.effectiveDate < toIso(active.startDate))
        throw new BusinessRuleError("Tanggal pengangkatan tidak boleh sebelum awal kontrak.");
      contract = await finishContract(
        active,
        before.category === "PROBATION" ? "PASSED" : "CONVERTED",
        ctx.actor.accountId,
        input.note,
        tx,
      );
    }
    await repository.updateEmployee(tx, id, {
      employmentStatusId: status.id,
      contractStage: null,
      contractEndDate: null,
      pkwttStartDate:
        before.category === "PROBATION" ? before.pkwttStartDate : toDate(input.effectiveDate),
    });
    await repository.createHistory(tx, {
      employeeId: id,
      changeType: "STATUS_CHANGED",
      effectiveDate: toDate(input.effectiveDate),
      fromStatusId: before.employmentStatusId,
      toStatusId: status.id,
      note: input.note ?? null,
      changedBy: ctx.actor.accountId,
    });
    await auditContract(ctx, id, "promote", contract?.id ?? null, tx);
    return { contract, warnings: [] };
  });
}
export async function endEmployeeContract(
  ctx: RequestContext,
  id: string,
  contractId: string | undefined,
  input: EndContractInput,
  deps: { authAdmin: AuthAdmin },
  probation = false,
): Promise<ContractActionResult> {
  return repository.withTransaction(async (tx) => {
    const before = await managedContractEmployee(ctx, id, tx);
    if (before.category !== (probation ? "PROBATION" : "PKWT"))
      throw new BusinessRuleError("Status karyawan tidak sesuai aksi kontrak.");
    const active = await getActiveContract(id, tx, contractId);
    if (active.kind !== (probation ? "PROBATION" : "PKWT"))
      throw new BusinessRuleError("Jenis kontrak tidak sesuai aksi.");
    if (input.effectiveDate < toIso(active.startDate))
      throw new BusinessRuleError("Tanggal akhir tidak boleh sebelum awal kontrak.");
    if (!policy.canDeactivateEmployee(ctx.actor, targetOf(before))) throw new ForbiddenError();
    const contract = await finishContract(active, "ENDED", ctx.actor.accountId, input.note, tx);
    await copyActiveContract(tx, id, null);
    await deactivateInTransaction(
      ctx,
      before,
      { ...input, exitReason: probation ? "PROBATION_FAILED" : "CONTRACT_ENDED" },
      deps,
      tx,
    );
    await auditContract(ctx, id, probation ? "probation_fail" : "end", contract.id, tx);
    return { contract, warnings: [] };
  });
}

export async function setEmployeeDailyWage(
  ctx: RequestContext,
  id: string,
  input: import("@hris/shared").DailyWageInput,
) {
  if (!canAccessDailyWage(ctx.actor)) throw new ForbiddenError();
  await repository.withTransaction(async (tx) => {
    await repository.lockEmployee(tx, id);
    const employee = await contractEmployee(ctx, id, tx);
    if (
      !canAccessDailyWageInCompany(ctx.actor, {
        companyId: employee.companyId,
        employeeId: employee.id,
      })
    )
      throw new NotFoundError("Karyawan tidak ditemukan.");
    await setDailyWage(employee, input, auditBase(ctx), "api", tx);
  });
  return { thl: await readThl(await contractEmployee(ctx, id), ctx.actor) };
}

async function scopedThlEvaluations(actor: Actor, lookup: MasterLookup, companyId?: string) {
  const where = companyId ? { AND: [scopeWhere(actor), { companyId }] } : scopeWhere(actor);
  const rows = await repository.findActiveThl(
    where,
    statusIdsForCategories(lookup, ["DAILY_WORKER"]),
  );
  return {
    evaluations: await evaluateThlEmployees(rows.map((r) => r.id)),
    joinDates: new Map(rows.map((r) => [r.id, toIso(r.joinDate)])),
  };
}

type ThlEvaluation = ReturnType<typeof evaluateThlAttendance>;

/** Opsi C daftar THL: 3 bulan penuh + bulan berjalan; bulan sebelum tanggal masuk ditandai. */
function thlAttendanceOf(evaluation: ThlEvaluation, joinDate: string | undefined) {
  const joinMonth = joinDate?.slice(0, 7) ?? "";
  const month = (m: { month: string; presentDays: number; pendingDays: number }) => ({
    month: m.month,
    presentDays: m.presentDays,
    pendingDays: m.pendingDays,
    beforeJoin: m.month < joinMonth,
  });
  return {
    months: evaluation.months.map(month),
    currentMonth: month(evaluation.currentMonth),
    streak: thlStreak(evaluation.months),
  };
}

/**
 * Sort `thlStreak` (nilai hasil hitung): semua id yang lolos `where` (cakupan, filter, pencarian,
 * chip status sudah diterapkan) diurutkan di memori — streak, lalu hadir bulan penuh terakhir; seri
 * tetap urut nama. Non-THL selalu di akhir. Lalu dipotong per halaman.
 */
async function listByThlStreak(
  where: repository.EmployeeWhere,
  evaluations: Map<string, ThlEvaluation>,
  direction: "asc" | "desc",
  page: number,
  pageSize: number,
) {
  const ids = await repository.listEmployeeIds(where);
  const sign = direction === "asc" ? 1 : -1;
  const keyOf = (id: string) => {
    const evaluation = evaluations.get(id);
    return evaluation
      ? [thlStreak(evaluation.months), evaluation.months.at(-1)?.presentDays ?? 0]
      : null;
  };
  const sorted = ids
    .map((id, index) => ({ id, index, key: keyOf(id) }))
    .sort((a, b) => {
      if (!a.key || !b.key) return a.key ? -1 : b.key ? 1 : a.index - b.index;
      const diff = (a.key[0] ?? 0) - (b.key[0] ?? 0) || (a.key[1] ?? 0) - (b.key[1] ?? 0);
      return diff ? sign * diff : a.index - b.index;
    });
  const pageIds = sorted.slice((page - 1) * pageSize, page * pageSize).map((item) => item.id);
  const byId = new Map((await repository.listEmployeesByIds(pageIds)).map((row) => [row.id, row]));
  return {
    rows: pageIds.flatMap((id) => byId.get(id) ?? []),
    total: ids.length,
  };
}
