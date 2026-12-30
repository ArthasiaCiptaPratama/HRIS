import {
  type DashboardLayout,
  dashboardLayoutSchema,
  EXTERNAL_NO_ACCESS_MESSAGE,
  fitWidgetToSize,
  isPermissionGrantableTo,
  orderBySection,
  PERMISSION_LABELS,
  PERMISSIONS,
  type Permission,
  ROLE,
  ROLE_LABELS,
  type Role,
  requiresEmployeeLink,
  usesAssignedCompanies,
} from "@hris/shared";
import { type Actor, isGrantActive, visibleEmployeeIds } from "../../core/access/index.ts";
import { listAuditLogs as listAuditLogRows, writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import type { Permission as DbPermission } from "../../generated/prisma/client.ts";
import { forgetPushDevices, notify } from "../notification/index.ts";
import { getMasterLookup } from "../organization/index.ts";
import * as policy from "./iam.policy.ts";
import * as repository from "./iam.repository.ts";
import type {
  AccountDto,
  AssignCompaniesInput,
  AuditLogDto,
  CreateGrantBatchInput,
  CreateGrantInput,
  DashboardLayoutState,
  GrantAccountDto,
  GrantBatchResult,
  GrantDto,
  InviteAccountInput,
  ListAccountsQuery,
  ListAuditLogsQuery,
  ListGrantAccountsQuery,
  ListGrantsQuery,
  MeResponse,
  RevokeGrantBatchInput,
  RevokeGrantBatchResult,
} from "./iam.schema.ts";

// Enum Prisma memakai nama TS (EMPLOYEE_PERSONAL_READ); kode publik mengikuti PLAN §4.2.
// Record memaksa pemetaan lengkap: izin baru di skema tanpa entri di sini = error typecheck.
export const PERMISSION_CODE: Record<DbPermission, Permission> = {
  ORG_STRUCTURE_MANAGE: "org.structure.manage",
  EMPLOYEE_PERSONAL_READ: "employee.personal.read",
  EMPLOYEE_PERSONAL_WRITE: "employee.personal.write",
  EMPLOYEE_BANK_READ: "employee.bank.read",
  EMPLOYEE_BANK_WRITE: "employee.bank.write",
  EMPLOYEE_DOCUMENTS_READ: "employee.documents.read",
  EMPLOYEE_DOCUMENTS_WRITE: "employee.documents.write",
  CONTRACT_MANAGE: "contract.manage",
  PAYROLL_PERIOD_PREPARE: "payroll.period.prepare",
  EMPLOYEE_ONBOARDING_REVIEW: "employee.onboarding.review",
  EMPLOYEE_CHANGES_REVIEW: "employee.changes.review",
  ASSET_MANAGE: "asset.manage",
  EMPLOYEE_DISCIPLINE_READ: "employee.discipline.read",
  EMPLOYEE_DISCIPLINE_WRITE: "employee.discipline.write",
  LABOR_COST_READ: "labor.cost.read",
  PAYROLL_PAYSLIP_MANAGE: "payroll.payslip.manage",
};
const DB_PERMISSION = Object.fromEntries(
  Object.entries(PERMISSION_CODE).map(([db, code]) => [code, db]),
) as Record<Permission, DbPermission>;

/** D-033: serah-terima Utama butuh password dimasukkan ulang paling lama 5 menit sebelumnya. */
export const PASSWORD_REAUTH_WINDOW_MS = 5 * 60 * 1000;

// D-040: cakupan PT untuk akun yang tertaut karyawan. Data ada di modul employee, yang sudah
// meng-import iam — jadi disuntik lewat app.ts (PLAN §3.2: iam tidak membaca tabel employee).
export interface IamEmployeeScope {
  /** IAM-D3: id semua karyawan (aktif/nonaktif/calon) yang lokasi kerjanya kini berpenanda Head Office. */
  headOfficeEmployeeIds(): Promise<string[]>;
  companyOfEmployees(employeeIds: string[]): Promise<Map<string, string>>;
  employeeIdsInCompanies(companyIds: string[], actor: Actor): Promise<string[]>;
  /** Label karyawan untuk audit log: "Nama (nomor induk)". */
  employeeLabels(employeeIds: string[]): Promise<Map<string, string>>;
  /** ONB-D2: data karyawan calon tautan akun. */
  linkCandidates(employeeIds: string[]): Promise<Map<string, EmployeeLinkCandidate>>;
  /** ONB-D2: karyawan aktif & disetujui yang email pribadi/kerjanya sama (null = semua PT). */
  employeesByEmail(
    email: string,
    companyIds: string[] | null,
    actor: Actor,
  ): Promise<AccountLinkSuggestion[]>;
  /** ONB-D2 (Q1a): undangan role Karyawan = "Undang Karyawan Terdaftar" (D-045 poin 9). */
  inviteExisting(
    ctx: RequestContext,
    employeeId: string,
    email: string,
  ): Promise<{ queued: number; skipped: { employeeId: string; code: string; message: string }[] }>;
}

export interface EmployeeLinkCandidate {
  companyId: string;
  isActive: boolean;
  approved: boolean;
  /** IAM-D6: Outsourcing/Vendor, tidak boleh punya akses. */
  external: boolean;
  personalEmail: string | null;
  workEmail: string | null;
}

export interface AccountLinkSuggestion {
  employeeId: string;
  fullName: string;
  employeeNumber: string | null;
  companyId: string;
  matchedBy: "PERSONAL_EMAIL" | "WORK_EMAIL";
}

let employeeScope: IamEmployeeScope | undefined;

export function configureIam(next: { employeeScope: IamEmployeeScope }): void {
  employeeScope = next.employeeScope;
}

function scopeSource(): IamEmployeeScope {
  // Gagal tertutup: tanpa konfigurasi, cakupan HR tidak bisa dipastikan.
  if (!employeeScope) throw new Error("iam: employeeScope belum dikonfigurasi (configureIam)");
  return employeeScope;
}

export interface RequestContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
}

type AccountRow = NonNullable<Awaited<ReturnType<typeof repository.findAccountById>>>;
type GrantRow = NonNullable<Awaited<ReturnType<typeof repository.findGrantById>>>;

const toTarget = (a: AccountRow, companyId: string | null = null): policy.AccountTarget => ({
  accountId: a.id,
  role: a.role,
  isPrimarySuperAdmin: a.isPrimarySuperAdmin,
  isActive: a.isActive,
  companyId,
  employeeId: a.employeeId,
});

/** Target lengkap dengan PT karyawan tertaut (D-040). */
async function scopedTarget(a: AccountRow): Promise<policy.AccountTarget> {
  if (!a.employeeId) return toTarget(a);
  const companies = await scopeSource().companyOfEmployees([a.employeeId]);
  return toTarget(a, companies.get(a.employeeId) ?? null);
}

/** DTO akun + penugasan PT (satu query untuk banyak akun). */
async function accountDtos(
  rows: (AccountRow & { employee?: { fullName: string } | null })[],
  tx?: repository.IamTx,
): Promise<AccountDto[]> {
  const assignments = await repository.findCompanyAssignments(
    rows.map((row) => row.id),
    tx,
  );
  const byAccount = new Map<string, string[]>();
  for (const { accountId, companyId } of assignments) {
    byAccount.set(accountId, [...(byAccount.get(accountId) ?? []), companyId]);
  }
  return rows.map((row) => ({
    ...toAccountDto(row, byAccount.get(row.id) ?? []),
    ...(row.employee === undefined ? {} : { employeeName: row.employee?.fullName ?? null }),
  }));
}

export function toAccountDto(a: AccountRow, companyIds: string[] = []): AccountDto {
  return {
    id: a.id,
    email: a.email,
    role: a.role,
    isActive: a.isActive,
    isPrimarySuperAdmin: a.isPrimarySuperAdmin,
    restrictHeadOffice: a.restrictHeadOffice && usesAssignedCompanies(a.role),
    employeeId: a.employeeId,
    companyIds,
    lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
    needsEmployeeLink: a.employeeId === null && requiresEmployeeLink(a.role),
  };
}

function toGrantDto(g: GrantRow, now: Date): GrantDto {
  return {
    id: g.id,
    accountId: g.accountId,
    permission: PERMISSION_CODE[g.permission],
    expiresAt: g.expiresAt?.toISOString() ?? null,
    reason: g.reason,
    grantedBy: g.grantedBy,
    revokedAt: g.revokedAt?.toISOString() ?? null,
    revokedBy: g.revokedBy,
    isActive: isGrantActive(g, now),
    createdAt: g.createdAt.toISOString(),
  };
}

const skipTake = (q: { page: number; pageSize: number }) => ({
  skip: (q.page - 1) * q.pageSize,
  take: q.pageSize,
});

function auditBase(ctx: RequestContext) {
  return {
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
  };
}

async function loadTarget(id: string, tx?: repository.IamTx) {
  const account = await repository.findAccountById(id, tx);
  if (!account) throw new NotFoundError("Akun tidak ditemukan.");
  return account;
}

// PLAN §4.4: sistem menolak aksi apa pun yang membuat SUPER_ADMIN aktif menjadi nol.
async function assertAnotherActiveSuperAdmin(tx: repository.IamTx, excludeAccountId: string) {
  if ((await repository.countActiveSuperAdmins(tx, excludeAccountId)) === 0) {
    throw new BusinessRuleError("Aksi ditolak: harus selalu ada minimal satu SUPER_ADMIN aktif.");
  }
}

// ---------------------------------------------------------------------------
// Notifikasi (PLAN §5.6). Dipanggil SETELAH transaksi commit; notify() tidak pernah melempar.
// Isi tanpa data sensitif: hanya jenis perubahan, label izin/role, email akun terkait.

const DATE_ID = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Jakarta",
});
const ACCOUNT_LINK = "/akun";
const MY_ACCESS_LINK = "/profil";

async function notifySuperAdmins(title: string, body: string) {
  const admins = await repository.listActiveSuperAdmins();
  await notify({
    recipients: admins.map((a) => ({ accountId: a.id, email: a.email })),
    type: "iam.super_admin_changed",
    title,
    body,
    link: ACCOUNT_LINK,
    email: true,
  });
}

async function notifyGrantee(
  account: { id: string; email: string },
  type: "iam.grant_created" | "iam.grant_revoked",
  permission: Permission,
  expiresAt: Date | null,
) {
  const label = PERMISSION_LABELS[permission];
  const created = type === "iam.grant_created";
  await notify({
    recipients: [{ accountId: account.id, email: account.email }],
    type,
    title: created ? "Anda mendapat izin akses baru" : "Izin akses Anda dicabut",
    body: created
      ? `Izin "${label}" diberikan${expiresAt ? ` sampai ${DATE_ID.format(expiresAt)}` : ""}.`
      : `Izin "${label}" tidak berlaku lagi.`,
    link: MY_ACCESS_LINK,
    email: true,
  });
}

/** Batch: satu notifikasi per penerima berisi semua izin yang diberikan/dicabut. */
async function notifyGranteeBatch(
  account: { id: string; email: string },
  type: "iam.grant_created" | "iam.grant_revoked",
  permissions: Permission[],
  expiresAt: Date | null,
) {
  if (permissions.length === 0) return;
  if (permissions.length === 1)
    return notifyGrantee(account, type, permissions[0] as Permission, expiresAt);
  const labels = permissions.map((p) => `"${PERMISSION_LABELS[p]}"`).join(", ");
  const created = type === "iam.grant_created";
  await notify({
    recipients: [{ accountId: account.id, email: account.email }],
    type,
    title: created ? "Anda mendapat izin akses baru" : "Izin akses Anda dicabut",
    body: created
      ? `${permissions.length} izin diberikan${expiresAt ? ` sampai ${DATE_ID.format(expiresAt)}` : ""}: ${labels}.`
      : `${permissions.length} izin tidak berlaku lagi: ${labels}.`,
    link: MY_ACCESS_LINK,
    email: true,
  });
}

/** Cron `grant-expiry` (CODEMAP §7): ingatkan pemilik grant yang kedaluwarsa dalam `withinDays` hari. */
export async function notifyExpiringGrants(now: Date = new Date(), withinDays = 3) {
  const until = new Date(now.getTime() + withinDays * 86_400_000);
  const grants = await repository.findGrantsExpiringBetween(now, until);
  let notified = 0;
  for (const grant of grants) {
    const result = await notify(
      {
        recipients: [{ accountId: grant.account.id, email: grant.account.email }],
        type: "iam.grant_expiring",
        title: "Izin akses Anda akan kedaluwarsa",
        body: `Izin "${PERMISSION_LABELS[PERMISSION_CODE[grant.permission]]}" berakhir ${DATE_ID.format(grant.expiresAt as Date)}.`,
        link: MY_ACCESS_LINK,
        dedupeKey: `grant-expiring:${grant.id}`,
        email: true,
      },
      now,
    );
    notified += result.created;
  }
  return { expiring: grants.length, notified };
}

// ---------------------------------------------------------------------------
// Aktor & profil sendiri

export async function loadActor(authUserId: string, now: Date = new Date()): Promise<Actor | null> {
  const account = await repository.findActiveAccountByAuthUserId(authUserId, now);
  if (!account) return null;
  // IAM-D3: dihitung per request (D-008) → karyawan yang dipindah ke/dari lokasi HO langsung berlaku.
  // Data karyawan milik akun sendiri tidak pernah disembunyikan (layanan diri: absen, cuti, profil).
  const hidden =
    account.restrictHeadOffice && usesAssignedCompanies(account.role)
      ? new Set(
          (await scopeSource().headOfficeEmployeeIds()).filter((id) => id !== account.employeeId),
        )
      : undefined;
  return {
    ...(hidden ? { hiddenEmployeeIds: hidden } : {}),
    accountId: account.id,
    authUserId: account.authUserId,
    email: account.email,
    role: account.role,
    employeeId: account.employeeId,
    isPrimarySuperAdmin: account.isPrimarySuperAdmin,
    grants: new Set(
      account.grants
        .filter((grant) => isGrantActive(grant, now))
        .map((g) => PERMISSION_CODE[g.permission]),
    ),
    // D-040: SUPER_ADMIN semua PT; HR_ADMIN PT yang ditugaskan. MANAGER/EMPLOYEE dilengkapi modul
    // employee (PT tempat ia terdaftar) lewat app.ts — iam tidak membaca tabel employee (PLAN §3.2).
    companyIds:
      account.role === "SUPER_ADMIN"
        ? null
        : usesAssignedCompanies(account.role)
          ? new Set(account.companies.map((c) => c.companyId))
          : new Set<string>(),
  };
}

// ── D-065: susunan widget dashboard (akun sendiri) ──────────────────────────────

const toLayoutState = (row: { layout: unknown; updatedAt: Date } | null): DashboardLayoutState => {
  if (!row) return { layout: null, updatedAt: null };
  // Isi tersimpan yang tak lagi cocok skema (versi lama) dianggap belum ada → susunan bawaan.
  const parsed = dashboardLayoutSchema.safeParse(row.layout);
  return {
    layout: parsed.success ? parsed.data : null,
    updatedAt: row.updatedAt.toISOString(),
  };
};

export async function getDashboardLayout(actor: Actor): Promise<DashboardLayoutState> {
  if (!policy.canManageOwnDashboardLayout(actor)) throw new ForbiddenError();
  return toLayoutState(await repository.findDashboardLayout(actor.accountId));
}

/** Preferensi tampilan, bukan data karyawan → tidak dicatat di audit log. */
export async function saveDashboardLayout(
  actor: Actor,
  layout: DashboardLayout,
): Promise<DashboardLayoutState> {
  if (!policy.canManageOwnDashboardLayout(actor)) throw new ForbiddenError();
  const fitted = { ...layout, widgets: orderBySection(layout.widgets.map(fitWidgetToSize)) };
  return toLayoutState(await repository.upsertDashboardLayout(actor.accountId, fitted));
}

/** "Reset ke bawaan": baris dihapus, GET berikutnya mengembalikan `layout: null`. */
export async function resetDashboardLayout(actor: Actor): Promise<DashboardLayoutState> {
  if (!policy.canManageOwnDashboardLayout(actor)) throw new ForbiddenError();
  await repository.deleteDashboardLayout(actor.accountId);
  return { layout: null, updatedAt: null };
}

export async function getMe(actor: Actor, now: Date = new Date()): Promise<MeResponse> {
  const account = await repository.touchLastLogin(actor.accountId, now);
  return {
    id: account.id,
    email: account.email,
    role: account.role,
    isPrimarySuperAdmin: account.isPrimarySuperAdmin,
    employeeId: account.employeeId,
    employeeName: account.employee?.fullName ?? null,
    employeeCompanyId: account.employee?.companyId ?? null,
    isSupervisor: account.employeeId !== null && actor.isSupervisor === true,
    lastLoginAt: account.lastLoginAt?.toISOString() ?? null,
    grants: account.grants
      .filter((grant) => isGrantActive(grant, now))
      .map((grant) => ({
        permission: PERMISSION_CODE[grant.permission],
        expiresAt: grant.expiresAt?.toISOString() ?? null,
      })),
    onboarding: publicOnboarding(actor.onboarding),
  };
}

/** Bentuk `/me.onboarding` sesuai kontrak; flag internal (`identityUnverified`, EMP-D11) tidak dikirim. */
function publicOnboarding(state: Actor["onboarding"]) {
  if (!state) return null;
  const { identityUnverified: _internal, ...rest } = state;
  return rest;
}

// ---------------------------------------------------------------------------
// Akun

export async function listAccounts(ctx: RequestContext, query: ListAccountsQuery) {
  if (!policy.canListAccounts(ctx.actor)) throw new ForbiddenError();
  const { skip, take } = skipTake(query);
  // D-040: HR hanya akun karyawan di PT yang ditugaskan (+ akun yang belum tertaut karyawan).
  const employeeScopeFilter =
    ctx.actor.role === ROLE.HR_ADMIN
      ? {
          employeeScope: {
            employeeIds: visibleEmployeeIds(
              ctx.actor,
              await scopeSource().employeeIdsInCompanies(
                [...(ctx.actor.companyIds ?? [])],
                ctx.actor,
              ),
            ),
          },
        }
      : {};
  const { rows, total } = await repository.listAccounts(
    {
      role: query.role,
      isActive: query.isActive,
      q: query.q,
      unlinked: query.unlinked,
      ...employeeScopeFilter,
    },
    skip,
    take,
  );
  return {
    data: await accountDtos(rows),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getAccount(ctx: RequestContext, id: string): Promise<AccountDto> {
  const account = await loadTarget(id);
  if (!policy.canViewAccount(ctx.actor, await scopedTarget(account))) {
    // PROMPT §5: akun di luar cakupan PT HR = tidak boleh diketahui keberadaannya.
    if (policy.canListAccounts(ctx.actor)) throw new NotFoundError("Akun tidak ditemukan.");
    throw new ForbiddenError();
  }
  return (await accountDtos([account]))[0] as AccountDto;
}

/** ONB-D2: karyawan tujuan tautan — ada, dalam cakupan aktor, aktif, disetujui, belum berakun. */
async function assertLinkableEmployee(ctx: RequestContext, employeeId: string) {
  const candidate = (await scopeSource().linkCandidates([employeeId])).get(employeeId);
  if (
    !candidate ||
    !policy.canPickEmployeeOfCompany(ctx.actor, { companyId: candidate.companyId, employeeId })
  ) {
    throw new NotFoundError("Karyawan tidak ditemukan.");
  }
  if (!candidate.isActive || !candidate.approved) {
    throw new BusinessRuleError("Hanya karyawan aktif yang sudah terdaftar yang bisa ditautkan.");
  }
  if (candidate.external) throw new BusinessRuleError(EXTERNAL_NO_ACCESS_MESSAGE);
  if ((await repository.findAccountsForEmployees([employeeId])).length > 0) {
    throw new ConflictError("Karyawan ini sudah punya akun login.");
  }
  return candidate;
}

const INVITE_EXISTING_ERRORS: Record<string, (message: string) => Error> = {
  NOT_FOUND: () => new NotFoundError("Karyawan tidak ditemukan."),
  NOT_ELIGIBLE: () =>
    new BusinessRuleError("Hanya karyawan aktif yang sudah terdaftar yang bisa diundang."),
  STATUS_EXTERNAL: (message) => new BusinessRuleError(message),
  HAS_ACCOUNT: () => new ConflictError("Karyawan ini sudah punya akun login."),
  EMAIL_TAKEN: () => new ConflictError("Email sudah dipakai karyawan atau akun lain."),
  QUEUED: () => new ConflictError("Undangan untuk karyawan ini masih dalam antrean."),
};

/**
 * Undang akun. ONB-D2: role Karyawan/Manager wajib memilih karyawan. Karyawan (Q1a) diteruskan ke
 * "Undang Karyawan Terdaftar" (antrean + lengkapi data + review + login NIP) → `{ queued }`; role lain
 * dibuat langsung (dan ditautkan bila `employeeId` diisi) → akun.
 */
export async function inviteAccount(
  ctx: RequestContext,
  input: InviteAccountInput,
  deps: { authAdmin: AuthAdmin; redirectTo: string },
): Promise<{ kind: "account"; account: AccountDto } | { kind: "queued"; employeeId: string }> {
  if (!policy.canInviteAccount(ctx.actor, input.role)) throw new ForbiddenError();
  const email = input.email.trim().toLowerCase();
  if (requiresEmployeeLink(input.role) && !input.employeeId) {
    throw new BusinessRuleError(
      `Akun ${ROLE_LABELS[input.role]} wajib memilih karyawan yang ditautkan.`,
    );
  }
  if (await repository.findAccountByEmail(email)) {
    throw new ConflictError("Email sudah terdaftar sebagai akun Akselerasi Arthasia.");
  }
  if (input.role === ROLE.EMPLOYEE && input.employeeId) {
    const result = await scopeSource().inviteExisting(ctx, input.employeeId, email);
    const skipped = result.skipped[0];
    if (result.queued !== 1) {
      throw (INVITE_EXISTING_ERRORS[skipped?.code ?? ""] ?? INVITE_EXISTING_ERRORS.NOT_FOUND)?.(
        skipped?.message ?? "",
      ) as Error;
    }
    return { kind: "queued", employeeId: input.employeeId };
  }
  if (input.employeeId) await assertLinkableEmployee(ctx, input.employeeId);
  // User Auth bisa sudah ada (mis. dari bootstrap/environment lain berbagi Auth staging, PLAN §3.3).
  const existingUser = await deps.authAdmin.findUserByEmail(email);
  const authUser = existingUser ?? (await deps.authAdmin.inviteUser(email, deps.redirectTo));
  const account = await repository.withTransaction(async (tx) => {
    const plain = await repository.createAccount(tx, {
      authUserId: authUser.id,
      email,
      role: input.role,
    });
    const created = input.employeeId
      ? await repository.linkEmployee(tx, plain.id, input.employeeId)
      : plain;
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "iam.account.invite",
        entityType: "iam.account",
        entityId: created.id,
        after: {
          email,
          role: input.role,
          employeeId: input.employeeId ?? null,
          invitationEmailSent: !existingUser,
        },
      },
      tx,
    );
    return created;
  });
  if (input.role === ROLE.SUPER_ADMIN) {
    await notifySuperAdmins(
      "SUPER_ADMIN baru diundang",
      `${email} diundang sebagai SUPER_ADMIN oleh ${ctx.actor.email}.`,
    );
  }
  return { kind: "account", account: toAccountDto(account) };
}

/** ONB-D2: tautkan akun yang belum tertaut ke data karyawan (login tidak diubah, Q2a). */
export async function linkAccountEmployee(
  ctx: RequestContext,
  id: string,
  employeeId: string,
): Promise<AccountDto> {
  const target = await loadTarget(id);
  if (!policy.canListAccounts(ctx.actor)) throw new ForbiddenError();
  if (target.employeeId) {
    throw new ConflictError("Akun ini sudah tertaut ke data karyawan.");
  }
  const candidate = await assertLinkableEmployee(ctx, employeeId);
  if (
    !policy.canLinkEmployee(ctx.actor, toTarget(target), {
      companyId: candidate.companyId,
      employeeId,
    })
  ) {
    throw new ForbiddenError();
  }
  try {
    return await repository.withTransaction(async (tx) => {
      const updated = await repository.linkEmployee(tx, target.id, employeeId);
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "iam.account.link_employee",
          entityType: "iam.account",
          entityId: target.id,
          before: { employeeId: null },
          after: { employeeId, role: target.role },
        },
        tx,
      );
      return (await accountDtos([updated], tx))[0] as AccountDto;
    });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2002") {
      throw new ConflictError("Karyawan ini sudah punya akun login.");
    }
    throw error;
  }
}

/** ONB-D2: saran karyawan untuk ditautkan — email pribadi/kerja sama dengan email akun. */
export async function listLinkSuggestions(
  ctx: RequestContext,
  id: string,
): Promise<AccountLinkSuggestion[]> {
  if (!policy.canListAccounts(ctx.actor)) throw new ForbiddenError();
  const target = await loadTarget(id);
  if (!policy.canViewAccount(ctx.actor, await scopedTarget(target))) {
    throw new NotFoundError("Akun tidak ditemukan.");
  }
  if (target.employeeId) return [];
  const scope =
    ctx.actor.role === ROLE.SUPER_ADMIN || ctx.actor.companyIds === null
      ? null
      : [...ctx.actor.companyIds];
  const found = (await scopeSource().employeesByEmail(target.email, scope, ctx.actor)).filter(
    (row) => !ctx.actor.hiddenEmployeeIds?.has(row.employeeId),
  );
  const linked = new Set(
    (await repository.findAccountsForEmployees(found.map((f) => f.employeeId))).map(
      (a) => a.employeeId,
    ),
  );
  return found.filter((f) => !linked.has(f.employeeId));
}

export async function changeRole(ctx: RequestContext, id: string, newRole: Role, now = new Date()) {
  let previousRole: Role = newRole;
  const result = await repository.withTransaction(async (tx) => {
    const target = await loadTarget(id, tx);
    if (!policy.canChangeRole(ctx.actor, toTarget(target), newRole)) throw new ForbiddenError();
    if (target.role === newRole) throw new ConflictError("Akun sudah memiliki role tersebut.");
    if (requiresEmployeeLink(newRole) && !target.employeeId) {
      throw new BusinessRuleError(
        `Tautkan akun ke data karyawan dulu sebelum menjadikannya ${ROLE_LABELS[newRole]}.`,
      );
    }
    // IAM-D6: SUPER_ADMIN lolos gerbang akses, jadi pemilik akun eksternal tidak boleh dinaikkan ke sana.
    if (newRole === ROLE.SUPER_ADMIN && target.employeeId) {
      const linked = await scopeSource().linkCandidates([target.employeeId]);
      if (linked.get(target.employeeId)?.external)
        throw new BusinessRuleError(EXTERNAL_NO_ACCESS_MESSAGE);
    }
    if (target.role === ROLE.SUPER_ADMIN && target.isActive) {
      await assertAnotherActiveSuperAdmin(tx, target.id);
    }
    previousRole = target.role;
    const updated = await repository.updateAccountRole(tx, target.id, newRole);
    // D-028: grant yang tidak berlaku untuk role baru dicabut supaya tidak "hidup kembali" bila role berubah lagi.
    const stale = (await repository.findActiveGrants(tx, target.id, now)).filter(
      (g) => !isPermissionGrantableTo(PERMISSION_CODE[g.permission], newRole),
    );
    await repository.revokeGrants(
      tx,
      stale.map((g) => g.id),
      ctx.actor.accountId,
      now,
    );
    // D-040 + IAM-D1: penugasan PT hanya berarti untuk role HR → dicabut bila role baru bukan HR.
    const removedCompanies = usesAssignedCompanies(newRole)
      ? []
      : (await repository.findCompanyAssignments([target.id], tx)).map((a) => a.companyId);
    if (removedCompanies.length > 0) {
      await repository.replaceCompanyAssignments(tx, target.id, [], ctx.actor.accountId);
    }
    // IAM-D3: "Tanpa akses karyawan Head Office" hanya bermakna untuk role HR berpenugasan PT.
    const clearedRestrict = !usesAssignedCompanies(newRole) && target.restrictHeadOffice;
    if (clearedRestrict) await repository.setRestrictHeadOffice(tx, target.id, false);
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "iam.account.change_role",
        entityType: "iam.account",
        entityId: target.id,
        before: { role: target.role },
        after: {
          role: newRole,
          revokedGrants: stale.map((g) => PERMISSION_CODE[g.permission]),
          ...(removedCompanies.length > 0 ? { removedCompanyIds: removedCompanies } : {}),
          ...(clearedRestrict ? { restrictHeadOffice: false } : {}),
        },
      },
      tx,
    );
    return (await accountDtos([updated], tx))[0] as AccountDto;
  });
  // PLAN §4.4: perubahan role SUPER_ADMIN → notifikasi ke semua SUPER_ADMIN.
  if (previousRole === ROLE.SUPER_ADMIN || newRole === ROLE.SUPER_ADMIN) {
    await notifySuperAdmins(
      "Perubahan role SUPER_ADMIN",
      `Role ${result.email} diubah dari ${ROLE_LABELS[previousRole]} menjadi ${ROLE_LABELS[newRole]} oleh ${ctx.actor.email}.`,
    );
  }
  return result;
}

export async function setAccountActive(
  ctx: RequestContext,
  id: string,
  isActive: boolean,
  deps: { authAdmin: AuthAdmin },
): Promise<AccountDto> {
  const result = await repository.withTransaction(async (tx) => {
    const target = await loadTarget(id, tx);
    const scoped = await scopedTarget(target);
    if (!policy.canViewAccount(ctx.actor, scoped)) throw new NotFoundError("Akun tidak ditemukan.");
    if (!policy.canSetActive(ctx.actor, scoped)) throw new ForbiddenError();
    if (target.isActive === isActive) {
      throw new ConflictError(isActive ? "Akun sudah aktif." : "Akun sudah nonaktif.");
    }
    if (!isActive && target.role === ROLE.SUPER_ADMIN)
      await assertAnotherActiveSuperAdmin(tx, target.id);
    // Audit PM T6 (Backlog ONB-D2): akun milik karyawan nonaktif/resign tidak dibuka lagi dari menu Akun.
    if (isActive && target.employeeId) {
      const employee = (await scopeSource().linkCandidates([target.employeeId])).get(
        target.employeeId,
      );
      if (employee && !employee.isActive) {
        throw new BusinessRuleError(
          "Data karyawan pemilik akun ini nonaktif. Aktifkan kembali data karyawannya dulu.",
        );
      }
      if (employee?.external) throw new BusinessRuleError(EXTERNAL_NO_ACCESS_MESSAGE);
    }
    const updated = await repository.setAccountActive(tx, target.id, isActive);
    if (!isActive) await forgetPushDevices(target.id, tx);
    await writeAudit(
      {
        ...auditBase(ctx),
        action: isActive ? "iam.account.reactivate" : "iam.account.deactivate",
        entityType: "iam.account",
        entityId: target.id,
        before: { isActive: target.isActive },
        after: { isActive },
      },
      tx,
    );
    // Di dalam transaksi: bila ban/unban Supabase gagal, perubahan DB & audit ikut dibatalkan.
    await deps.authAdmin.setBanned(target.authUserId, !isActive);
    return (await accountDtos([updated], tx))[0] as AccountDto;
  });
  if (result.role === ROLE.SUPER_ADMIN) {
    await notifySuperAdmins(
      isActive ? "SUPER_ADMIN diaktifkan kembali" : "SUPER_ADMIN dinonaktifkan",
      `Akun ${result.email} ${isActive ? "diaktifkan kembali" : "dinonaktifkan"} oleh ${ctx.actor.email}.`,
    );
  }
  return result;
}

// D-040: set penugasan PT akun HR_ADMIN (hanya SUPER_ADMIN) + audit + notifikasi ke akun itu.
export async function assignCompanies(
  ctx: RequestContext,
  id: string,
  input: AssignCompaniesInput,
): Promise<AccountDto> {
  const lookup = await getMasterLookup();
  for (const companyId of input.companyIds) {
    const company = lookup.companies.get(companyId);
    if (!company || company.deleted) {
      throw new BusinessRuleError("Perusahaan tidak ditemukan atau sudah tidak aktif.");
    }
  }
  const { dto, changed, restrictChanged } = await repository.withTransaction(async (tx) => {
    const target = await loadTarget(id, tx);
    if (!policy.canAssignCompanies(ctx.actor, toTarget(target))) throw new ForbiddenError();
    const before = (await repository.findCompanyAssignments([target.id], tx)).map(
      (a) => a.companyId,
    );
    if (input.companyIds.length === 0 && before.length > 0 && !input.allowEmpty) {
      throw new BusinessRuleError(
        "Melepas semua perusahaan akun ini perlu konfirmasi. Muat ulang dialog dan coba lagi.",
      );
    }
    const same =
      before.length === input.companyIds.length &&
      input.companyIds.every((companyId) => before.includes(companyId));
    // IAM-D3: opsi "Tanpa akses karyawan Head Office" ikut diatur di dialog Atur PT.
    const restrict = input.restrictHeadOffice ?? target.restrictHeadOffice;
    const restrictChanged = restrict !== target.restrictHeadOffice;
    if (restrictChanged) {
      await repository.setRestrictHeadOffice(tx, target.id, restrict);
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "iam.account.restrict_head_office",
          entityType: "iam.account",
          entityId: target.id,
          before: { restrictHeadOffice: target.restrictHeadOffice },
          after: { restrictHeadOffice: restrict },
        },
        tx,
      );
    }
    if (!same) {
      await repository.replaceCompanyAssignments(
        tx,
        target.id,
        input.companyIds,
        ctx.actor.accountId,
      );
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "iam.account.assign_companies",
          entityType: "iam.account",
          entityId: target.id,
          before: { companyIds: before },
          after: { companyIds: input.companyIds },
        },
        tx,
      );
    }
    return {
      dto: toAccountDto({ ...target, restrictHeadOffice: restrict }, input.companyIds),
      changed: !same,
      restrictChanged,
    };
  });
  if (restrictChanged) {
    await notify({
      recipients: [{ accountId: dto.id, email: dto.email }],
      type: "iam.companies_assigned",
      title: "Cakupan akses Anda diperbarui",
      body: dto.restrictHeadOffice
        ? "Karyawan Head Office tidak lagi terlihat di akun Anda."
        : "Karyawan Head Office kini terlihat di akun Anda.",
      link: "/personal/pegawai-aktif/semua",
      email: false,
    });
  }
  if (changed) {
    const codes = input.companyIds.map((companyId) => lookup.companies.get(companyId)?.code ?? "?");
    await notify({
      recipients: [{ accountId: dto.id, email: dto.email }],
      type: "iam.companies_assigned",
      title: "Penugasan perusahaan Anda diperbarui",
      body:
        codes.length > 0
          ? `Anda sekarang mengelola karyawan perusahaan: ${codes.join(", ")}.`
          : "Anda tidak lagi ditugaskan ke perusahaan mana pun.",
      link: "/personal/pegawai-aktif/semua",
      email: true,
    });
  }
  return dto;
}

export async function transferPrimary(
  ctx: RequestContext & { passwordAuthAt: Date | undefined },
  targetAccountId: string,
  now = new Date(),
) {
  // D-033: konfirmasi password = login ulang di klien; bukti dari klaim `amr` token.
  const fresh =
    ctx.passwordAuthAt !== undefined &&
    now.getTime() - ctx.passwordAuthAt.getTime() <= PASSWORD_REAUTH_WINDOW_MS;
  if (!ctx.actor.isPrimarySuperAdmin) throw new ForbiddenError();
  if (!fresh) {
    throw new ForbiddenError(
      "Konfirmasi password diperlukan. Masuk ulang lalu ulangi dalam 5 menit.",
    );
  }
  const result = await repository.withTransaction(async (tx) => {
    const target = await loadTarget(targetAccountId, tx);
    if (!policy.canTransferPrimary(ctx.actor, toTarget(target))) {
      throw new BusinessRuleError(
        "Status Utama hanya bisa diserahkan ke SUPER_ADMIN lain yang aktif.",
      );
    }
    // Urutan penting: index unik parsial hanya mengizinkan satu baris Utama.
    await repository.setPrimaryFlag(tx, ctx.actor.accountId, false);
    const updated = await repository.setPrimaryFlag(tx, target.id, true);
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "iam.account.transfer_primary_super_admin",
        entityType: "iam.account",
        entityId: target.id,
        before: { primaryAccountId: ctx.actor.accountId },
        after: { primaryAccountId: target.id },
      },
      tx,
    );
    return toAccountDto(updated);
  });
  await notifySuperAdmins(
    "Status Super Admin Utama berpindah",
    `Status Utama diserahkan dari ${ctx.actor.email} kepada ${result.email}.`,
  );
  return result;
}

// ---------------------------------------------------------------------------
// Grant

export async function listGrants(ctx: RequestContext, query: ListGrantsQuery, now = new Date()) {
  if (!policy.canManageGrants(ctx.actor)) throw new ForbiddenError();
  const { skip, take } = skipTake(query);
  const { rows, total } = await repository.listGrants(
    {
      accountId: query.accountId,
      accountIds: query.accountIds,
      permission: query.permission ? DB_PERMISSION[query.permission] : undefined,
      permissions: query.permissions?.map((p) => DB_PERMISSION[p]),
      active: query.active,
    },
    now,
    skip,
    take,
  );
  return {
    data: rows.map((g) => toGrantDto(g, now)),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/**
 * UI Admin 2026-12-14: ringkasan grant per akun (Akun · izin aktif · kedaluwarsa terdekat · status).
 * Dikelompokkan di memori: jumlah grant kecil (penerima hanya HR_ADMIN/MANAGER), paginasi per akun.
 */
export async function listGrantAccounts(
  ctx: RequestContext,
  query: ListGrantAccountsQuery,
  now = new Date(),
) {
  if (!policy.canManageGrants(ctx.actor)) throw new ForbiddenError();
  const rows = await repository.listGrantsWithAccount(
    { permissions: query.permissions?.map((p) => DB_PERMISSION[p]) },
    now,
  );
  const needle = query.q?.toLowerCase();
  const order = new Map(PERMISSIONS.map((p, i) => [p, i]));
  const byAccount = new Map<string, typeof rows>();
  for (const g of rows) {
    if (needle && !g.account.email.toLowerCase().includes(needle)) continue;
    byAccount.set(g.accountId, [...(byAccount.get(g.accountId) ?? []), g]);
  }
  const items: GrantAccountDto[] = [...byAccount.values()].map((grants) => {
    const account = (grants[0] as (typeof rows)[number]).account;
    const active = grants.filter((g) => isGrantActive(g, now));
    const expiries = active.flatMap((g) => (g.expiresAt ? [g.expiresAt.getTime()] : []));
    const status = active.length
      ? "ACTIVE"
      : grants.some((g) => !g.revokedAt)
        ? "EXPIRED"
        : "REVOKED";
    return {
      accountId: account.id,
      email: account.email,
      role: account.role,
      accountActive: account.isActive,
      activePermissions: [...new Set(active.map((g) => PERMISSION_CODE[g.permission]))].sort(
        (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
      ),
      totalGrants: grants.length,
      nearestExpiry: expiries.length ? new Date(Math.min(...expiries)).toISOString() : null,
      status,
    };
  });
  const filtered = items
    .filter((i) => !query.status || i.status === query.status)
    .sort((a, b) => a.email.localeCompare(b.email));
  const { skip, take } = skipTake(query);
  return {
    data: filtered.slice(skip, skip + take),
    meta: { page: query.page, pageSize: query.pageSize, total: filtered.length },
  };
}

export async function createGrant(ctx: RequestContext, input: CreateGrantInput, now = new Date()) {
  if (!policy.canManageGrants(ctx.actor)) throw new ForbiddenError();
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiresAt && expiresAt.getTime() <= now.getTime()) {
    throw new BusinessRuleError("Masa berlaku grant harus di masa depan.");
  }
  const result = await repository.withTransaction(async (tx) => {
    const target = await loadTarget(input.accountId, tx);
    if (!policy.canGrantTo(ctx.actor, toTarget(target), input.permission)) {
      throw new BusinessRuleError(
        "Izin ini tidak bisa diberikan ke akun tersebut (role/status tidak sesuai).",
      );
    }
    const active = await repository.findActiveGrants(tx, target.id, now);
    if (active.some((g) => PERMISSION_CODE[g.permission] === input.permission)) {
      throw new ConflictError("Akun sudah memiliki grant aktif untuk izin ini.");
    }
    const grant = await repository.createGrant(tx, {
      accountId: target.id,
      permission: DB_PERMISSION[input.permission],
      expiresAt,
      reason: input.reason ?? null,
      grantedBy: ctx.actor.accountId,
    });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "iam.grant.create",
        entityType: "iam.permission_grant",
        entityId: grant.id,
        after: {
          accountId: target.id,
          permission: input.permission,
          expiresAt: input.expiresAt ?? null,
        },
        reason: input.reason ?? null,
      },
      tx,
    );
    return { dto: toGrantDto(grant, now), grantee: { id: target.id, email: target.email } };
  });
  await notifyGrantee(result.grantee, "iam.grant_created", input.permission, expiresAt);
  return result.dto;
}

/**
 * IAM-D2 (batch): banyak akun × banyak izin. Validasi global (SA, masa berlaku, akun dikenal) → 4xx
 * tanpa menulis apa pun; kombinasi dinilai sendiri-sendiri (nonaktif / tidak sesuai role / sudah aktif
 * → dilewati, bukan error); yang sah dibuat dalam SATU transaksi + audit per grant (batchId);
 * notifikasi digabung per penerima setelah commit. `dryRun` = pratinjau tanpa menulis.
 */
export async function createGrantBatch(
  ctx: RequestContext,
  input: CreateGrantBatchInput,
  now = new Date(),
): Promise<GrantBatchResult> {
  if (!policy.canManageGrants(ctx.actor)) throw new ForbiddenError();
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiresAt && expiresAt.getTime() <= now.getTime()) {
    throw new BusinessRuleError("Masa berlaku grant harus di masa depan.");
  }
  const accountIds = [...new Set(input.accountIds)];
  const permissions = [...new Set(input.permissions)];
  const batchId = input.dryRun ? null : crypto.randomUUID();
  const run = async (tx: repository.IamTx) => {
    const accounts = await repository.findAccountsForGrant(tx, accountIds);
    if (accounts.length !== accountIds.length) throw new NotFoundError("Akun tidak ditemukan.");
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const active = await repository.findActiveGrantsOf(tx, accountIds, now);
    const has = new Set(active.map((g) => `${g.accountId}:${PERMISSION_CODE[g.permission]}`));
    const items: GrantBatchResult["items"] = [];
    const created = new Map<string, { email: string; permissions: Permission[] }>();
    for (const accountId of accountIds) {
      const target = byId.get(accountId) as AccountRow;
      for (const permission of permissions) {
        const status: GrantBatchResult["items"][number]["status"] = !target.isActive
          ? "skipped_inactive"
          : !policy.canGrantTo(ctx.actor, toTarget(target), permission)
            ? "skipped_not_grantable"
            : has.has(`${accountId}:${permission}`)
              ? "skipped_active"
              : "created";
        if (status !== "created" || !batchId) {
          items.push({ accountId, permission, status, grantId: null });
          continue;
        }
        const grant = await repository.createGrant(tx, {
          accountId,
          permission: DB_PERMISSION[permission],
          expiresAt,
          reason: input.reason ?? null,
          grantedBy: ctx.actor.accountId,
        });
        await writeAudit(
          {
            ...auditBase(ctx),
            action: "iam.grant.create",
            entityType: "iam.permission_grant",
            entityId: grant.id,
            after: { accountId, permission, expiresAt: input.expiresAt ?? null, batchId },
            reason: input.reason ?? null,
          },
          tx,
        );
        items.push({ accountId, permission, status, grantId: grant.id });
        const entry = created.get(accountId) ?? { email: target.email, permissions: [] };
        entry.permissions.push(permission);
        created.set(accountId, entry);
      }
    }
    return { items, created };
  };
  const { items, created } = batchId
    ? await repository.withTransaction(run)
    : await run(repository.readClient());
  for (const [accountId, { email, permissions: granted }] of created)
    await notifyGranteeBatch({ id: accountId, email }, "iam.grant_created", granted, expiresAt);
  const createdCount = items.filter((i) => i.status === "created").length;
  return { batchId, items, created: createdCount, skipped: items.length - createdCount };
}

/** IAM-D2 (batch): cabut banyak grant; id tak dikenal → 404 tanpa mencabut apa pun; yang sudah tidak aktif dilewati. */
export async function revokeGrantBatch(
  ctx: RequestContext,
  input: RevokeGrantBatchInput,
  now = new Date(),
): Promise<RevokeGrantBatchResult> {
  if (!policy.canManageGrants(ctx.actor)) throw new ForbiddenError();
  const ids = [...new Set(input.ids)];
  const batchId = crypto.randomUUID();
  const result = await repository.withTransaction(async (tx) => {
    const grants = await repository.findGrantsByIds(tx, ids);
    if (grants.length !== ids.length) throw new NotFoundError("Grant tidak ditemukan.");
    const items: RevokeGrantBatchResult["items"] = [];
    const revokedBy = new Map<string, Permission[]>();
    for (const grant of grants) {
      const permission = PERMISSION_CODE[grant.permission];
      if (!isGrantActive(grant, now)) {
        items.push({
          id: grant.id,
          accountId: grant.accountId,
          permission,
          status: "skipped_inactive",
        });
        continue;
      }
      await repository.revokeGrant(tx, grant.id, ctx.actor.accountId, now);
      await writeAudit(
        {
          ...auditBase(ctx),
          action: "iam.grant.revoke",
          entityType: "iam.permission_grant",
          entityId: grant.id,
          before: { accountId: grant.accountId, permission },
          after: { batchId },
          reason: input.reason ?? null,
        },
        tx,
      );
      items.push({ id: grant.id, accountId: grant.accountId, permission, status: "revoked" });
      revokedBy.set(grant.accountId, [...(revokedBy.get(grant.accountId) ?? []), permission]);
    }
    const owners = await repository.findAccountsForGrant(tx, [...revokedBy.keys()]);
    return { items, revokedBy, owners };
  });
  for (const owner of result.owners)
    await notifyGranteeBatch(
      { id: owner.id, email: owner.email },
      "iam.grant_revoked",
      result.revokedBy.get(owner.id) ?? [],
      null,
    );
  const revoked = result.items.filter((i) => i.status === "revoked").length;
  return { batchId, items: result.items, revoked, skipped: result.items.length - revoked };
}

export async function revokeGrant(
  ctx: RequestContext,
  id: string,
  reason: string | undefined,
  now = new Date(),
) {
  if (!policy.canManageGrants(ctx.actor)) throw new ForbiddenError();
  const result = await repository.withTransaction(async (tx) => {
    const grant = await repository.findGrantById(id, tx);
    if (!grant) throw new NotFoundError("Grant tidak ditemukan.");
    if (grant.revokedAt) throw new ConflictError("Grant sudah dicabut.");
    const revoked = await repository.revokeGrant(tx, grant.id, ctx.actor.accountId, now);
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "iam.grant.revoke",
        entityType: "iam.permission_grant",
        entityId: grant.id,
        before: { accountId: grant.accountId, permission: PERMISSION_CODE[grant.permission] },
        reason: reason ?? null,
      },
      tx,
    );
    const owner = await loadTarget(grant.accountId, tx);
    return { dto: toGrantDto(revoked, now), grantee: { id: owner.id, email: owner.email } };
  });
  await notifyGrantee(result.grantee, "iam.grant_revoked", result.dto.permission, null);
  return result.dto;
}

// ---------------------------------------------------------------------------
// Audit log

export async function listAuditLogs(ctx: RequestContext, query: ListAuditLogsQuery) {
  if (!policy.canReadAuditLogs(ctx.actor)) throw new ForbiddenError();
  const { skip, take } = skipTake(query);
  const { rows, total } = await listAuditLogRows(
    {
      action: query.action,
      entityType: query.entityType,
      entityId: query.entityId,
      actorAccountId: query.actorAccountId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    },
    skip,
    take,
  );
  // Label terbaca: email aktor & akun (tabel milik iam); nama karyawan lewat penyaring yang disuntik.
  const accountIds = new Set<string>();
  const employeeIds = new Set<string>();
  for (const row of rows) {
    if (row.actorAccountId) accountIds.add(row.actorAccountId);
    if (row.entityId && row.entityType === "iam.account") accountIds.add(row.entityId);
    if (row.entityId && row.entityType === "employee.employee") employeeIds.add(row.entityId);
  }
  const [accounts, employees] = await Promise.all([
    repository.findAccountsByIds([...accountIds]),
    employeeIds.size > 0
      ? scopeSource().employeeLabels([...employeeIds])
      : new Map<string, string>(),
  ]);
  const emailOf = new Map(accounts.map((a) => [a.id, a.email]));
  const entityLabel = (type: string, id: string | null) => {
    if (!id) return null;
    if (type === "iam.account") return emailOf.get(id) ?? null;
    if (type === "employee.employee") return employees.get(id) ?? null;
    return null;
  };
  const data: AuditLogDto[] = rows.map((row) => ({
    id: row.id,
    actorAccountId: row.actorAccountId,
    actorEmail: row.actorAccountId ? (emailOf.get(row.actorAccountId) ?? null) : null,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    entityLabel: entityLabel(row.entityType, row.entityId),
    before: row.before ?? null,
    after: row.after ?? null,
    reason: row.reason,
    requestId: row.requestId,
    ip: row.ip,
    occurredAt: row.occurredAt.toISOString(),
  }));
  return { data, meta: { page: query.page, pageSize: query.pageSize, total } };
}

// ---------------------------------------------------------------------------
// Bootstrap & pemulihan (script)

export type BootstrapOutcome = "created" | "promoted" | "unchanged";

// PLAN §4.4: akun Utama pertama dibuat lewat script bootstrap (bukan halaman pendaftaran).
// Idempoten: aman dijalankan ulang ke DB mana pun (PLAN §3.3).
export async function bootstrapPrimarySuperAdmin(input: {
  authUserId: string;
  email: string;
}): Promise<{ outcome: BootstrapOutcome; accountId: string }> {
  const email = input.email.trim().toLowerCase();
  return repository.withTransaction(async (tx) => {
    const primary = await repository.findPrimarySuperAdmin(tx);
    if (primary && primary.authUserId !== input.authUserId) {
      throw new ConflictError(
        "Sudah ada Super Admin Utama lain. Pemindahan status Utama hanya lewat recover-primary-admin.",
      );
    }
    if (primary) return { outcome: "unchanged" as const, accountId: primary.id };

    const existing = await repository.findAccountByAuthUserId(tx, input.authUserId);
    const account = existing
      ? await repository.promoteToPrimarySuperAdmin(tx, existing.id)
      : await repository.createPrimarySuperAdmin(tx, input.authUserId, email);
    await writeAudit(
      {
        actorAccountId: null,
        action: "iam.account.bootstrap_primary_super_admin",
        entityType: "iam.account",
        entityId: account.id,
        before: existing
          ? { role: existing.role, isPrimarySuperAdmin: existing.isPrimarySuperAdmin }
          : null,
        after: { role: account.role, isPrimarySuperAdmin: true, email: account.email },
        reason: "bootstrap-super-admin script",
      },
      tx,
    );
    return {
      outcome: existing ? ("promoted" as const) : ("created" as const),
      accountId: account.id,
    };
  });
}

// PLAN §4.4: pemulihan manual oleh developer bila akun Utama hilang; tidak bisa dari aplikasi.
export async function recoverPrimarySuperAdmin(input: { targetEmail: string; reason: string }) {
  const email = input.targetEmail.trim().toLowerCase();
  const result = await repository.withTransaction(async (tx) => {
    const target = await repository.findAccountByEmail(email, tx);
    if (!target) throw new NotFoundError("Akun tujuan tidak ditemukan.");
    if (target.role !== ROLE.SUPER_ADMIN || !target.isActive) {
      throw new BusinessRuleError("Akun tujuan harus SUPER_ADMIN yang aktif.");
    }
    const previous = await repository.findPrimarySuperAdmin(tx);
    if (previous?.id === target.id)
      return { outcome: "unchanged" as const, accountId: target.id, previousId: previous.id };
    if (previous) await repository.setPrimaryFlag(tx, previous.id, false);
    await repository.setPrimaryFlag(tx, target.id, true);
    await writeAudit(
      {
        actorAccountId: null,
        action: "iam.account.recover_primary_super_admin",
        entityType: "iam.account",
        entityId: target.id,
        before: { primaryAccountId: previous?.id ?? null },
        after: { primaryAccountId: target.id },
        reason: `recover-primary-admin script: ${input.reason}`,
      },
      tx,
    );
    return {
      outcome: "recovered" as const,
      accountId: target.id,
      previousId: previous?.id ?? null,
      email: target.email,
    };
  });
  if (result.outcome === "recovered") {
    await notifySuperAdmins(
      "Status Super Admin Utama dipulihkan",
      `Status Utama dipindahkan ke ${result.email} lewat script pemulihan. Alasan: ${input.reason}`,
    );
  }
  return result;
}

// ---------------------------------------------------------------------------
// Akun uji/dev lewat script (bukan dari aplikasi). Idempoten; tidak untuk SUPER_ADMIN (pakai bootstrap).

export async function provisionAccount(input: {
  authUserId: string;
  email: string;
  role: Exclude<Role, "SUPER_ADMIN">;
  employeeId: string | null;
}): Promise<{ outcome: "created" | "updated" | "unchanged"; accountId: string }> {
  const email = input.email.trim().toLowerCase();
  return repository.withTransaction(async (tx) => {
    const existing = await repository.findAccountByAuthUserId(tx, input.authUserId);
    if (existing?.role === ROLE.SUPER_ADMIN) {
      throw new ConflictError("Akun ini SUPER_ADMIN; tidak diubah oleh script akun dev.");
    }
    if (existing && existing.role === input.role && existing.employeeId === input.employeeId) {
      return { outcome: "unchanged" as const, accountId: existing.id };
    }
    const account = existing
      ? await repository.linkEmployee(
          tx,
          (await repository.updateAccountRole(tx, existing.id, input.role)).id,
          input.employeeId,
        )
      : await repository.linkEmployee(
          tx,
          (
            await repository.createAccount(tx, {
              authUserId: input.authUserId,
              email,
              role: input.role,
            })
          ).id,
          input.employeeId,
        );
    await writeAudit(
      {
        actorAccountId: null,
        action: "iam.account.provision_script",
        entityType: "iam.account",
        entityId: account.id,
        before: existing ? { role: existing.role, employeeId: existing.employeeId } : null,
        after: { email, role: input.role, employeeId: input.employeeId },
        reason: "create-dev-account script",
      },
      tx,
    );
    return {
      outcome: existing ? ("updated" as const) : ("created" as const),
      accountId: account.id,
    };
  });
}

// ── Dipakai modul employee lewat index.ts (D-035) ─────────────────────────────

export interface EmployeeAccountLink {
  accountId: string;
  role: Role;
  isActive: boolean;
}

export async function getAccountLinksForEmployees(
  employeeIds: string[],
): Promise<Map<string, EmployeeAccountLink>> {
  const rows = await repository.findAccountsByEmployeeIds([...new Set(employeeIds)]);
  return new Map(
    rows.map((row) => [
      row.employeeId as string,
      { accountId: row.id, role: row.role, isActive: row.isActive },
    ]),
  );
}

export interface AccountSummary {
  accountId: string;
  employeeId: string | null;
  role: Role;
  email: string;
}

/** Pelaku perubahan (mis. riwayat kepegawaian "diubah oleh"): akun yang sudah dihapus tidak ada di map. */
export async function getAccountSummaries(
  accountIds: string[],
): Promise<Map<string, AccountSummary>> {
  const rows = await repository.findAccountsByIds([...new Set(accountIds)]);
  return new Map(
    rows.map((row) => [
      row.id,
      { accountId: row.id, employeeId: row.employeeId, role: row.role, email: row.email },
    ]),
  );
}

/**
 * ORG-D9: atasan tanpa akun aktif belum bisa memutuskan → modul approval memperlakukan pengajuan bawahannya
 * sebagai "tanpa atasan" (diambil HR PT-nya / SA). Mengembalikan karyawan yang punya akun aktif tertaut.
 */
export async function employeesWithActiveAccount(employeeIds: string[]): Promise<Set<string>> {
  return new Set(await repository.findEmployeeIdsWithActiveAccount([...new Set(employeeIds)]));
}

export type AccountDeactivationOutcome = "none" | "already_inactive" | "deactivated";

/**
 * PLAN §4.5 + D-035: karyawan nonaktif tidak bisa login → akun yang tertaut ikut dinonaktifkan
 * (+ ban Supabase) di transaksi pemanggil. Aturan D-034 tetap berlaku: bila aktor tidak boleh
 * menonaktifkan akun itu (mis. SUPER_ADMIN), seluruh aksi ditolak.
 */
export async function deactivateAccountOfEmployee(
  ctx: RequestContext,
  employeeId: string,
  deps: { authAdmin: AuthAdmin },
  tx: repository.IamTx,
): Promise<AccountDeactivationOutcome> {
  const account = await repository.findAccountByEmployeeId(tx, employeeId);
  if (!account) return "none";
  if (!account.isActive) return "already_inactive";
  if (!policy.canSetActive(ctx.actor, toTarget(account))) {
    throw new BusinessRuleError(
      `Karyawan ini memiliki akun ${ROLE_LABELS[account.role]} yang tidak boleh Anda nonaktifkan. ` +
        "Minta Super Admin Utama menonaktifkan akunnya lebih dulu.",
    );
  }
  if (account.role === ROLE.SUPER_ADMIN) await assertAnotherActiveSuperAdmin(tx, account.id);
  await repository.setAccountActive(tx, account.id, false);
  await forgetPushDevices(account.id, tx);
  await writeAudit(
    {
      ...auditBase(ctx),
      action: "iam.account.deactivate",
      entityType: "iam.account",
      entityId: account.id,
      before: { isActive: true },
      after: { isActive: false, cause: "employee.deactivate" },
    },
    tx,
  );
  // Terakhir: bila ban Supabase gagal, transaksi pemanggil dibatalkan seluruhnya.
  await deps.authAdmin.setBanned(account.authUserId, true);
  return "deactivated";
}

/** D-045 d: calon dipulihkan → akun calon aktif lagi (+ ban Supabase dibuka), di transaksi pemanggil. */
export async function reactivateAccountOfEmployee(
  ctx: RequestContext,
  employeeId: string,
  deps: { authAdmin: AuthAdmin },
  tx: repository.IamTx,
): Promise<"none" | "already_active" | "reactivated"> {
  const account = await repository.findAccountByEmployeeId(tx, employeeId);
  if (!account) return "none";
  if (account.isActive) return "already_active";
  await repository.setAccountActive(tx, account.id, true);
  await writeAudit(
    {
      ...auditBase(ctx),
      action: "iam.account.reactivate",
      entityType: "iam.account",
      entityId: account.id,
      before: { isActive: false },
      after: { isActive: true, cause: "employee.onboarding.restore" },
    },
    tx,
  );
  await deps.authAdmin.setBanned(account.authUserId, false);
  return "reactivated";
}

/**
 * D-045 d (design §11): hapus permanen akun calon batal > 30 hari. User Supabase Auth TIDAK dihapus
 * (PLAN §3.2.7): tetap di-ban & emailnya diganti alamat anonim supaya email pribadi bisa dipakai lagi.
 * Mengembalikan alamat yang pernah dipakai akun (untuk membersihkan notifikasi/antrean email).
 */
export async function purgeAccountOfEmployee(
  employeeId: string,
  deps: { authAdmin: AuthAdmin; anonymousDomain: string },
  tx: repository.IamTx,
): Promise<{ accountId: string; emails: string[] } | null> {
  const account = await repository.findAccountByEmployeeId(tx, employeeId);
  if (!account) return null;
  await repository.deleteAccount(tx, account.id);
  await deps.authAdmin.setBanned(account.authUserId, true);
  await deps.authAdmin.updateUserEmail(
    account.authUserId,
    `deleted-${crypto.randomUUID()}@${deps.anonymousDomain}`,
  );
  return {
    accountId: account.id,
    emails: [account.email, account.loginEmail].filter((e): e is string => Boolean(e)),
  };
}

/**
 * ONB-D1: lepas akun undangan yang BELUM PERNAH login (batalkan / ubah email undangan), di transaksi
 * pemanggil. Baris akun dihapus (API langsung menolak token lama). User Auth yang dibuat undangan ini
 * di-ban + emailnya dianonimkan supaya tautan undangan/atur password lama tidak bisa dipakai; user Auth
 * yang sudah ada sebelumnya (dipakai bersama lingkungan lain, D-023) tidak disentuh.
 */
export async function retireUnusedEmployeeAccount(
  employeeId: string,
  deps: { authAdmin: AuthAdmin; anonymousDomain: string },
  tx: repository.IamTx,
): Promise<{ accountId: string; emails: string[]; authUserRetired: boolean } | null> {
  const account = await repository.findAccountByEmployeeId(tx, employeeId);
  if (!account) return null;
  if (account.lastLoginAt !== null) {
    throw new BusinessRuleError("Akun sudah pernah login; gunakan Nonaktifkan di menu Akun.");
  }
  if (account.role !== ROLE.EMPLOYEE) {
    throw new BusinessRuleError("Akun ini bukan akun karyawan biasa; kelola di menu Akun.");
  }
  const authUserRetired = await repository.authUserCreatedByInvite(tx, account.id);
  await repository.deleteAccount(tx, account.id);
  if (authUserRetired) {
    await deps.authAdmin.setBanned(account.authUserId, true);
    await deps.authAdmin.updateUserEmail(
      account.authUserId,
      `deleted-${crypto.randomUUID()}@${deps.anonymousDomain}`,
    );
  }
  return {
    accountId: account.id,
    emails: [account.email, account.loginEmail].filter((e): e is string => Boolean(e)),
    authUserRetired,
  };
}

// ── D-045: undangan akun untuk calon/karyawan dari onboarding (dipanggil modul employee) ─────────

export type EmployeeInviteOutcome =
  | { ok: true; accountId: string; emailSent: boolean }
  | { ok: false; code: "EMAIL_HAS_ACCOUNT" | "EMPLOYEE_HAS_ACCOUNT" | "INVITE_FAILED" };

/**
 * Undang lewat Supabase Auth lalu buat akun EMPLOYEE yang tertaut karyawan (satu transaksi + audit).
 * Hasil berupa kode (bukan exception) supaya antrean undangan mencatat kegagalan per calon. User Auth
 * yang sudah ada (lingkungan lain berbagi Auth staging, D-023) dipakai ulang tanpa email.
 */
export async function inviteEmployeeAccount(input: {
  email: string;
  employeeId: string;
  actorAccountId: string | null;
  authAdmin: AuthAdmin;
  redirectTo: string;
  requestId?: string | null;
}): Promise<EmployeeInviteOutcome> {
  const email = input.email.trim().toLowerCase();
  // Akun milik karyawan ini dicek DULU: kirim ulang ke email akunnya sendiri bukan "email dipakai akun
  // lain" (ONB-D1; dulu selalu gagal EMAIL_HAS_ACCOUNT).
  const linked = await repository.findAccountsForEmployees([input.employeeId]);
  if (linked.length > 0) return { ok: false, code: "EMPLOYEE_HAS_ACCOUNT" };
  if (await repository.findAccountByEmail(email)) return { ok: false, code: "EMAIL_HAS_ACCOUNT" };
  let authUser: { id: string };
  let emailSent = false;
  try {
    const existing = await input.authAdmin.findUserByEmail(email);
    if (existing) authUser = existing;
    else {
      authUser = await input.authAdmin.inviteUser(email, input.redirectTo);
      emailSent = true;
    }
  } catch {
    return { ok: false, code: "INVITE_FAILED" };
  }
  const creating = repository.withTransaction(async (tx) => {
    const created = await repository.createEmployeeAccount(tx, {
      authUserId: authUser.id,
      email,
      employeeId: input.employeeId,
    });
    await writeAudit(
      {
        actorAccountId: input.actorAccountId,
        requestId: input.requestId ?? null,
        action: "iam.account.invite",
        entityType: "iam.account",
        entityId: created.id,
        after: { role: "EMPLOYEE", employeeId: input.employeeId, source: "onboarding", emailSent },
      },
      tx,
    );
    return created;
  });
  try {
    return { ok: true, accountId: (await creating).id, emailSent };
  } catch (error) {
    // User Auth itu sudah milik akun lain (mis. email = alamat login internal), atau akun karyawan ini baru
    // saja dibuat pemroses lain.
    if ((error as { code?: string } | null)?.code !== "P2002") throw error;
    const linked = await repository.findAccountsForEmployees([input.employeeId]);
    return { ok: false, code: linked.length > 0 ? "EMPLOYEE_HAS_ACCOUNT" : "EMAIL_HAS_ACCOUNT" };
  }
}

/** Email login yang sudah dipakai akun lain (pratinjau penerimaan, D-045). */
export async function accountEmailsInUse(emails: string[]): Promise<Set<string>> {
  const rows = await repository.findAccountEmails(emails.map((e) => e.toLowerCase()));
  return new Set(rows.map((row) => row.email.toLowerCase()));
}

export interface EmployeeAccountState {
  employeeId: string;
  accountId: string;
  email: string;
  /** Email user Auth akun ini (alamat NIP D-048 bila sudah aktif) — tujuan tautan atur password. */
  authEmail: string;
  hasLoggedIn: boolean;
  isActive: boolean;
  restrictHeadOffice: boolean;
}

/** Status akun per karyawan (daftar penerimaan & kirim ulang). */
/**
 * D-047: penerima notifikasi "data onboarding menunggu review" — semua SUPER_ADMIN aktif + HR_ADMIN
 * aktif yang ditugaskan di PT itu dan memegang grant `employee.onboarding.review` yang berlaku.
 */
export async function listOnboardingReviewers(
  companyId: string,
  now: Date = new Date(),
  headOfficeSubject = false,
): Promise<{ accountId: string; email: string }[]> {
  const [admins, hrs] = await Promise.all([
    repository.listActiveSuperAdmins(),
    repository.findOnboardingReviewerHrs(companyId, now, headOfficeSubject),
  ]);
  return [...admins, ...hrs].map((a) => ({ accountId: a.id, email: a.email }));
}

/**
 * D-055: penerima pengingat kedaluwarsa dokumen di sisi HR — HR PT terkait (jenis sensitif: hanya
 * pemegang grant `employee.documents.read`); bila tidak ada, SUPER_ADMIN aktif.
 */
export async function listDocumentReminderRecipients(
  companyId: string,
  sensitive: boolean,
  now: Date = new Date(),
  headOfficeSubject = false,
): Promise<{ accountId: string; email: string }[]> {
  const hrs = await repository.findCompanyHrs(
    companyId,
    sensitive ? "EMPLOYEE_DOCUMENTS_READ" : null,
    now,
    headOfficeSubject,
  );
  const rows = hrs.length > 0 ? hrs : await repository.listActiveSuperAdmins();
  return rows.map((a) => ({ accountId: a.id, email: a.email }));
}

/**
 * D-054 / OD-6: pemeriksa pengajuan perubahan data — SUPER_ADMIN aktif + HR PT karyawan yang memegang
 * `employee.changes.review` dan grant bagian yang diminta (mis. `employee.bank.read` + `.write`).
 */
export async function listDataChangeReviewers(
  companyId: string,
  sectionGrants: readonly Permission[],
  now: Date = new Date(),
  headOfficeSubject = false,
): Promise<{ accountId: string; email: string }[]> {
  const [admins, hrs] = await Promise.all([
    repository.listActiveSuperAdmins(),
    repository.findCompanyHrsWithAll(
      companyId,
      ["EMPLOYEE_CHANGES_REVIEW", ...sectionGrants.map((p) => DB_PERMISSION[p])],
      now,
      headOfficeSubject,
    ),
  ]);
  return [...admins, ...hrs].map((a) => ({ accountId: a.id, email: a.email }));
}

/** Ringkasan antrean Time Management: akun aktif SA, HR, MANAGER (authUserId untuk memuat aktor). */
/** DEV-ONLY: akun uji aktif (email berakhiran `suffix`) untuk switcher akun di web lokal. */
export async function listTestAccounts(
  suffix: string,
): Promise<{ email: string; role: string; employeeId: string | null; fullName: string | null }[]> {
  // fullName = nama karyawan tertaut (dipakai konfirmasi "pindah app" HRIS ⇄ HC Service), null bila belum tertaut.
  return (await repository.listActiveAccountsByEmailSuffix(suffix)).map((a) => ({
    email: a.email,
    role: a.role,
    employeeId: a.employeeId,
    fullName: a.employee?.fullName ?? null,
  }));
}

export async function listApproverAccounts(): Promise<
  { accountId: string; email: string; authUserId: string; role: Role }[]
> {
  return (await repository.listApproverAccounts()).map((a) => ({
    accountId: a.id,
    email: a.email,
    authUserId: a.authUserId,
    role: a.role,
  }));
}

/** ARS-D3: penerima pengingat aset PT `companyId` = SA aktif + HR PT itu ber-grant `asset.manage`. */
export async function listAssetManagers(
  companyId: string,
  now: Date = new Date(),
  headOfficeSubject = false,
): Promise<{ accountId: string; email: string }[]> {
  const [admins, hrs] = await Promise.all([
    repository.listActiveSuperAdmins(),
    repository.findCompanyHrsWithAll(companyId, ["ASSET_MANAGE"], now, headOfficeSubject),
  ]);
  return [...admins, ...hrs].map((a) => ({ accountId: a.id, email: a.email }));
}

/** ARS-D9: penerima pengingat SP tanpa atasan = SA aktif + HR PT itu ber-grant `employee.discipline.write`. */
export async function listDisciplineWriters(
  companyId: string,
  now: Date = new Date(),
  headOfficeSubject = false,
): Promise<{ accountId: string; email: string }[]> {
  const [admins, hrs] = await Promise.all([
    repository.listActiveSuperAdmins(),
    repository.findCompanyHrsWithAll(
      companyId,
      ["EMPLOYEE_DISCIPLINE_WRITE"],
      now,
      headOfficeSubject,
    ),
  ]);
  return [...admins, ...hrs].map((a) => ({ accountId: a.id, email: a.email }));
}

export function getEmployeeAccountRef(employeeId: string) {
  return repository.findEmployeeAccountRef(employeeId);
}

export function getEmployeeAccountRefs(employeeIds: string[]) {
  return repository.findEmployeeAccountRefs(employeeIds);
}

export async function getEmployeeAccountStates(
  employeeIds: string[],
  /** Isi bila dipanggil di dalam transaksi (tidak meminta koneksi kedua dari pool). */
  tx?: repository.IamTx,
): Promise<EmployeeAccountState[]> {
  const rows = await repository.findAccountsForEmployees(employeeIds, tx);
  return rows.map((row) => ({
    employeeId: row.employeeId as string,
    accountId: row.id,
    email: row.email,
    authEmail: row.loginEmail ?? row.email,
    hasLoggedIn: row.lastLoginAt !== null,
    restrictHeadOffice:
      row.restrictHeadOffice && (row.role === ROLE.HR_ADMIN || row.role === ROLE.HR_PERSONNEL),
    isActive: row.isActive,
  }));
}

/** Active HR administrators assigned to a company, without a permission requirement (KTR-D13). */
export async function listCompanyHrRecipients(
  companyId: string,
  now = new Date(),
  headOfficeSubject = false,
) {
  const rows = await repository.findCompanyHrs(companyId, null, now, headOfficeSubject);
  return rows.map((a) => ({ accountId: a.id, email: a.email }));
}
