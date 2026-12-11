// Data uji manual Cuti Tahap G — lapor cepat "Saya tidak masuk" (TM-D38–D45, D55–D56) & approval
// berjenjang (TM-D46–D54, D57–D63). HANYA DB & Auth LOKAL (guard-local-db + cek di bawah).
//
//   bun run --cwd apps/api db:seed:qa-tahap-g              isi / isi ulang (idempoten, relatif ke hari ini)
//   bun run --cwd apps/api db:seed:qa-tahap-g -- --reset   hapus SEMUA baris bertanda QA-TG lalu berhenti
//
// Penanda: PT kode "QA-TG", unit/jabatan/lokasi berawalan "QA-TG ", NIP "QA-TG-…", nama "(QA-TG)", akun
// `qa-tg.*@arthasia.test`. Isi ulang = hapus data transaksi karyawan QA-TG (laporan, pengajuan, approval,
// saldo, hari absen, notifikasi) lalu buat lagi lewat service asli; baris tanpa penanda tidak disentuh.
// Password akun = password `karyawan.lokal@arthasia.test` (hash disalin di Auth lokal, tidak pernah dibaca
// atau dicetak); bila akun itu tidak ada, pakai env DEV_ACCOUNT_PASSWORD (≥ 12 karakter).
// Audit log tidak dihapus (catatan permanen). User Auth lokal tidak dihapus saat --reset (ditautkan ulang).
// Email/push TIDAK dikirim: createApp dipasang dengan pengirim log & push nonaktif.
import type { LeaveRejectConsequence } from "@hris/shared";
import { SQL } from "bun";
import { createApp } from "../src/app.ts";
import { disconnectPrisma, getPrisma } from "../src/core/db.ts";
import { createLogSender } from "../src/core/email.ts";
import { UNCONFIGURED_DRIVE } from "../src/core/google-drive.ts";
import { createLogger } from "../src/core/logger.ts";
import { UNCONFIGURED_PUSH } from "../src/core/push.ts";
import { createSupabaseStorage } from "../src/core/storage.ts";
import { createSupabaseAdmin } from "../src/core/supabase-admin.ts";
import { decideApproval } from "../src/modules/approval/index.ts";
import { readTimeSettings, settingsToday } from "../src/modules/attendance/index.ts";
import { withEmployeeCompanyScope } from "../src/modules/employee/index.ts";
import { loadActor, provisionAccount } from "../src/modules/iam/index.ts";
import {
  countedDates,
  createAttachmentUpload,
  createLeaveRequest,
  ensureDefaultTypes,
  LEAVE_ATTACHMENT_BUCKET,
} from "../src/modules/leave/leave.service.ts";
import {
  cancelLeaveReport,
  completeLeaveReport,
  createLeaveReport,
  setRejectConsequence,
} from "../src/modules/leave/leave-report.service.ts";
import { hostOf, isRemoteUrl } from "./db-target.ts";

const out = (line: string) => process.stdout.write(`${line}\n`);
const prisma = getPrisma();
const RESET_ONLY = process.argv.includes("--reset");

const TAG = "QA-TG";

/** TM-D65: lampiran wajib — PDF kecil buatan seed (tanpa data asli), diunggah ke Storage LOKAL. */
const SEED_PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

const COMPANY_CODE = TAG;
const EMAIL_PREFIX = "qa-tg.";
const EMAIL_DOMAIN = "@arthasia.test";
const PASSWORD_SOURCE = "karyawan.lokal@arthasia.test";
const DAY_MS = 86_400_000;
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const email = (local: string) => `${EMAIL_PREFIX}${local}${EMAIL_DOMAIN}`;

// ── Struktur ────────────────────────────────────────────────────────────────────

type UnitKey = "ho" | "ops" | "opsField" | "mine";
const UNITS: Record<
  UnitKey,
  {
    name: string;
    unitType: "DIVISION" | "DEPARTMENT";
    zone: "HEAD_OFFICE" | "SITE";
    parent: UnitKey | null;
    approvalLevels: number | null;
    position: string;
  }
> = {
  // Puncak tanpa nilai → bawaan 1 tingkat.
  ho: {
    name: `${TAG} Kantor Pusat`,
    unitType: "DIVISION",
    zone: "HEAD_OFFICE",
    parent: null,
    approvalLevels: null,
    position: `${TAG} Staf Kantor Pusat`,
  },
  ops: {
    name: `${TAG} Operasi`,
    unitType: "DIVISION",
    zone: "SITE",
    parent: null,
    approvalLevels: 2,
    position: `${TAG} Pengawas Operasi`,
  },
  // Kosong → mewarisi 2 dari induk "Operasi".
  opsField: {
    name: `${TAG} Operasi Lapangan`,
    unitType: "DEPARTMENT",
    zone: "SITE",
    parent: "ops",
    approvalLevels: null,
    position: `${TAG} Staf Lapangan`,
  },
  mine: {
    name: `${TAG} Tambang`,
    unitType: "DIVISION",
    zone: "SITE",
    parent: null,
    approvalLevels: 3,
    position: `${TAG} Staf Tambang`,
  },
};

const LOCATIONS = {
  site: { name: `${TAG} Site Uji`, isHeadOffice: false },
  // IAM-D3: karyawan di lokasi ini tersembunyi dari HR `restrictHeadOffice`.
  ho: { name: `${TAG} Kantor Pusat Uji`, isHeadOffice: true },
};

type PersonKey =
  | "dewi"
  | "hendra"
  | "budi"
  | "agus"
  | "rina"
  | "sari"
  | "tono"
  | "wati"
  | "yoga"
  | "lina"
  | "eko"
  | "fitri"
  | "gilang"
  | "hana"
  | "joni"
  | "kiki"
  | "maya";

interface Person {
  number: string;
  name: string;
  unit: UnitKey;
  location: keyof typeof LOCATIONS;
  manager: PersonKey | null;
  role: "MANAGER" | "EMPLOYEE";
  /** Akun dinonaktifkan (TM-D48: tingkat tanpa akun aktif dilewati). */
  inactiveAccount?: boolean;
  /** Jatah cuti tahun ini (bawaan 12). */
  grant?: number;
}

// Rantai: Dewi (L3, Kantor Pusat) ← Hendra (L2) ← Budi (L1) ← pengaju. Agus = atasan berakun nonaktif.
const PEOPLE: Record<PersonKey, Person> = {
  dewi: {
    number: `${TAG}-001`,
    name: "Dewi Direktur (QA-TG)",
    unit: "ho",
    location: "ho",
    manager: null,
    role: "MANAGER",
  },
  hendra: {
    number: `${TAG}-002`,
    name: "Hendra Kepala (QA-TG)",
    unit: "ops",
    location: "site",
    manager: "dewi",
    role: "MANAGER",
  },
  budi: {
    number: `${TAG}-003`,
    name: "Budi Atasan (QA-TG)",
    unit: "ops",
    location: "site",
    manager: "hendra",
    role: "MANAGER",
  },
  agus: {
    number: `${TAG}-004`,
    name: "Agus Nonaktif (QA-TG)",
    unit: "mine",
    location: "site",
    manager: "hendra",
    role: "MANAGER",
    inactiveAccount: true,
  },
  rina: {
    number: `${TAG}-010`,
    name: "Rina Pengaju (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  sari: {
    number: `${TAG}-011`,
    name: "Sari Baru Lapor (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  tono: {
    number: `${TAG}-012`,
    name: "Tono Hari5 (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  wati: {
    number: `${TAG}-013`,
    name: "Wati Hari7 (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  yoga: {
    number: `${TAG}-014`,
    name: "Yoga Tunggu L1 (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  lina: {
    number: `${TAG}-015`,
    name: "Lina Tunggu L2 (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  eko: {
    number: `${TAG}-016`,
    name: "Eko Tolak Potong Cuti (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  fitri: {
    number: `${TAG}-017`,
    name: "Fitri Tolak Tanpa Upah (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  gilang: {
    number: `${TAG}-018`,
    name: "Gilang Batal (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
    grant: 1,
  },
  hana: {
    number: `${TAG}-019`,
    name: "Hana Kuota Habis (QA-TG)",
    unit: "opsField",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  joni: {
    number: `${TAG}-020`,
    name: "Joni Tiga Tingkat (QA-TG)",
    unit: "mine",
    location: "site",
    manager: "budi",
    role: "EMPLOYEE",
  },
  kiki: {
    number: `${TAG}-021`,
    name: "Kiki Atasan Nonaktif (QA-TG)",
    unit: "mine",
    location: "site",
    manager: "agus",
    role: "EMPLOYEE",
  },
  maya: {
    number: `${TAG}-022`,
    name: "Maya Kantor Pusat (QA-TG)",
    unit: "ho",
    location: "ho",
    manager: "budi",
    role: "EMPLOYEE",
  },
};
const ORDER = Object.keys(PEOPLE) as PersonKey[]; // atasan lebih dulu (managerId sudah ada)

const HR_ACCOUNTS = {
  hr: { local: "hr", grant: true, restrictHeadOffice: false },
  hrNoGrant: { local: "hr-tanpa-grant", grant: false, restrictHeadOffice: false },
  hrRestricted: { local: "hr-terbatas", grant: false, restrictHeadOffice: true },
} as const;

// ── Keamanan target ─────────────────────────────────────────────────────────────

function assertLocal() {
  if (process.env.NODE_ENV === "production") throw new Error("Tidak untuk produksi.");
  for (const key of ["DATABASE_URL", "DIRECT_URL", "SUPABASE_URL"] as const) {
    const value = process.env[key];
    if (!value) throw new Error(`${key} kosong.`);
    if (isRemoteUrl(value)) throw new Error(`${key} bukan lokal (${hostOf(value)}) — dibatalkan.`);
  }
  const authDb =
    process.env.LOCAL_SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  if (isRemoteUrl(authDb)) throw new Error("LOCAL_SUPABASE_DB_URL bukan lokal — dibatalkan.");
  return authDb;
}

// ── Hapus data bertanda ────────────────────────────────────────────────────────

async function taggedIds() {
  const company = await prisma.company.findFirst({ where: { code: COMPANY_CODE } });
  const employees = await prisma.employee.findMany({
    where: { employeeNumber: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const accounts = await prisma.account.findMany({
    where: { email: { startsWith: EMAIL_PREFIX, endsWith: EMAIL_DOMAIN } },
    select: { id: true },
  });
  return {
    company,
    employeeIds: employees.map((e) => e.id),
    accountIds: accounts.map((a) => a.id),
  };
}

/** Data transaksi karyawan & akun QA-TG (anak lebih dulu). Struktur & akun tetap. */
async function clearActivity(employeeIds: string[], accountIds: string[]) {
  if (employeeIds.length === 0 && accountIds.length === 0) return;
  const requests = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: employeeIds } },
    select: { id: true },
  });
  const reports = await prisma.leaveReport.findMany({
    where: { employeeId: { in: employeeIds } },
    select: { id: true },
  });
  const subjectIds = [...requests.map((r) => r.id), ...reports.map((r) => r.id)];
  // Notifikasi ke akun QA-TG + notifikasi tentang subjek QA-TG ke akun lain (mis. SA).
  await prisma.$executeRaw`delete from notification.notifications
    where recipient_account_id = any(${accountIds}::uuid[])
       or target_id = any(${subjectIds}::text[])
       or split_part(dedupe_key, ':', 2) = any(${subjectIds}::text[])`;
  // TM-D68: foto lokasi (bila QA mengambilnya) → FK RESTRICT ke laporan & pengajuan, dihapus lebih dulu.
  await prisma.leaveLocationPhoto.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await prisma.leaveReport.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await prisma.approvalRequest.deleteMany({ where: { requesterEmployeeId: { in: employeeIds } } });
  await prisma.leaveLedger.deleteMany({ where: { employeeId: { in: employeeIds } } });
  // TM-D79: draf tanpa FK ke karyawan → dihapus eksplisit per karyawan seed.
  await prisma.leaveRequestDraft.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: employeeIds } } }); // nudges cascade
  await prisma.attendanceDay.deleteMany({ where: { employeeId: { in: employeeIds } } }); // punches cascade
  await prisma.rosterDay.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await prisma.dashboardLayout.deleteMany({ where: { accountId: { in: accountIds } } });
  // PK-T2 (1): FK RESTRICT appraisal → karyawan; skor & riwayat ikut cascade.
  await prisma.appraisal.deleteMany({
    where: {
      OR: [
        { employeeId: { in: employeeIds } },
        { appraiserId: { in: employeeIds } },
        { superiorId: { in: employeeIds } },
      ],
    },
  });
}

async function resetAll() {
  const { company, employeeIds, accountIds } = await taggedIds();
  await clearActivity(employeeIds, accountIds);
  await prisma.permissionGrant.deleteMany({ where: { accountId: { in: accountIds } } });
  await prisma.accountCompany.deleteMany({ where: { accountId: { in: accountIds } } });
  if (company) await prisma.accountCompany.deleteMany({ where: { companyId: company.id } });
  await prisma.account.deleteMany({ where: { id: { in: accountIds } } });
  await prisma.employee.updateMany({
    where: { id: { in: employeeIds } },
    data: { managerId: null },
  });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  const units = Object.values(UNITS).map((u) => u.name);
  await prisma.position.deleteMany({ where: { department: { name: { in: units } } } });
  // Anak lebih dulu (parent_id Restrict).
  await prisma.department.deleteMany({ where: { name: { in: units }, parentId: { not: null } } });
  await prisma.department.deleteMany({ where: { name: { in: units } } });
  await prisma.workLocation.deleteMany({
    where: { name: { in: Object.values(LOCATIONS).map((l) => l.name) } },
  });
  if (company) await prisma.company.delete({ where: { id: company.id } });
  out(
    `Reset QA-TG: ${employeeIds.length} karyawan, ${accountIds.length} akun, unit/jabatan/lokasi/PT ${COMPANY_CODE} dihapus (user Auth lokal & audit tetap).`,
  );
}

// ── Struktur & akun ────────────────────────────────────────────────────────────

async function ensureStructure() {
  const company =
    (await prisma.company.findFirst({ where: { code: COMPANY_CODE } })) ??
    (await prisma.company.create({
      data: { code: COMPANY_CODE, name: "PT Uji Tahap G (QA-TG)" },
    }));
  const units = {} as Record<UnitKey, string>;
  const positions = {} as Record<UnitKey, string>;
  for (const key of ["ho", "ops", "opsField", "mine"] as const) {
    const u = UNITS[key];
    const data = {
      unitType: u.unitType,
      zone: u.zone,
      companyId: company.id,
      parentId: u.parent ? units[u.parent] : null,
      approvalLevels: u.approvalLevels,
      deletedAt: null,
    };
    const unit = await prisma.department.upsert({
      where: { name: u.name },
      create: { name: u.name, ...data },
      update: data,
    });
    units[key] = unit.id;
    const position = await prisma.position.upsert({
      where: { departmentId_name: { departmentId: unit.id, name: u.position } },
      create: { departmentId: unit.id, name: u.position },
      update: { deletedAt: null },
    });
    positions[key] = position.id;
  }
  const locations = {} as Record<keyof typeof LOCATIONS, string>;
  for (const key of ["site", "ho"] as const) {
    const l = LOCATIONS[key];
    const row = await prisma.workLocation.upsert({
      where: { name: l.name },
      create: { name: l.name, city: "Uji", isHeadOffice: l.isHeadOffice },
      update: { isHeadOffice: l.isHeadOffice, deletedAt: null },
    });
    locations[key] = row.id;
  }
  const status = await prisma.employmentStatus.findFirst({
    where: { deletedAt: null },
    orderBy: { createdAt: "asc" },
  });
  if (!status) throw new Error("Master status karyawan kosong — jalankan bun run db:seed.");

  const employees = {} as Record<PersonKey, string>;
  for (const key of ORDER) {
    const p = PEOPLE[key];
    const data = {
      fullName: p.name,
      companyId: company.id,
      positionId: positions[p.unit],
      workLocationId: locations[p.location],
      employmentStatusId: status.id,
      managerId: p.manager ? employees[p.manager] : null,
      managerOverride: false,
      isActive: true,
      endDate: null,
      exitReason: null,
      onboardingStatus: "APPROVED" as const,
    };
    const row = await prisma.employee.upsert({
      where: { employeeNumber: p.number },
      create: { employeeNumber: p.number, joinDate: D("2024-01-02"), ...data },
      update: data,
    });
    employees[key] = row.id;
  }
  return { company, units, employees };
}

async function ensureAccounts(
  authDbUrl: string,
  companyId: string,
  employees: Record<PersonKey, string>,
) {
  const supabaseUrl = process.env.SUPABASE_URL ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!serviceRoleKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY kosong.");
  const admin = createSupabaseAdmin(supabaseUrl, serviceRoleKey);
  const fallbackPassword = process.env.DEV_ACCOUNT_PASSWORD ?? "";
  const authDb = new SQL(authDbUrl);
  const source = await authDb`select id from auth.users where email = ${PASSWORD_SOURCE}`;
  if (source.length === 0 && fallbackPassword.length < 12) {
    await authDb.close();
    throw new Error(
      `${PASSWORD_SOURCE} tidak ada di Auth lokal; isi DEV_ACCOUNT_PASSWORD (≥ 12 karakter) lalu ulangi.`,
    );
  }
  const sa = await prisma.account.findFirst({
    where: { role: "SUPER_ADMIN", isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (!sa) throw new Error("Belum ada akun SUPER_ADMIN aktif (pemberi grant).");

  let created = 0;
  const ensure = async (
    address: string,
    role: "MANAGER" | "EMPLOYEE" | "HR_ADMIN",
    employeeId: string | null,
  ) => {
    const existing = await admin.findUserByEmail(address);
    const user =
      existing ??
      (await admin.createConfirmedUser(
        address,
        source.length > 0 ? crypto.randomUUID() + crypto.randomUUID() : fallbackPassword,
      ));
    if (!existing) created++;
    if (source.length > 0) {
      await authDb`update auth.users set encrypted_password = src.encrypted_password
        from auth.users src where src.email = ${PASSWORD_SOURCE} and auth.users.id = ${user.id}`;
    }
    const { accountId } = await provisionAccount({
      authUserId: user.id,
      email: address,
      role,
      employeeId,
    });
    return accountId;
  };

  const accountIds = {} as Record<PersonKey | keyof typeof HR_ACCOUNTS, string>;
  try {
    for (const key of ORDER) {
      const p = PEOPLE[key];
      const id = await ensure(email(key), p.role, employees[key]);
      await prisma.account.update({
        where: { id },
        data: { isActive: !p.inactiveAccount, restrictHeadOffice: false },
      });
      accountIds[key] = id;
    }
    for (const key of ["hr", "hrNoGrant", "hrRestricted"] as const) {
      const h = HR_ACCOUNTS[key];
      const id = await ensure(email(h.local), "HR_ADMIN", null);
      await prisma.account.update({
        where: { id },
        data: { isActive: true, restrictHeadOffice: h.restrictHeadOffice },
      });
      await prisma.accountCompany.upsert({
        where: { accountId_companyId: { accountId: id, companyId } },
        create: { accountId: id, companyId },
        update: {},
      });
      const grant = await prisma.permissionGrant.findFirst({
        where: { accountId: id, permission: "ORG_STRUCTURE_MANAGE", revokedAt: null },
      });
      if (h.grant && !grant) {
        await prisma.permissionGrant.create({
          data: {
            accountId: id,
            permission: "ORG_STRUCTURE_MANAGE",
            grantedBy: sa.id,
            reason: `Akun uji ${TAG} (Tahap G)`,
          },
        });
      } else if (!h.grant && grant) {
        await prisma.permissionGrant.deleteMany({ where: { accountId: id } });
      }
      accountIds[key] = id;
    }
  } finally {
    await authDb.close();
  }
  return { accountIds, created, passwordFrom: source.length > 0 ? PASSWORD_SOURCE : "env" };
}

// ── Skenario ───────────────────────────────────────────────────────────────────

async function main() {
  const authDbUrl = assertLocal();
  out(
    `Seed ${TAG} (DB ${hostOf(process.env.DATABASE_URL)}, Auth ${hostOf(process.env.SUPABASE_URL)})`,
  );
  if (RESET_ONLY) {
    await resetAll();
    return;
  }
  // Handler approval → leave (saldo, label hari, konsekuensi) seperti server API; tanpa email/push nyata.
  // Storage = Supabase LOKAL (SUPABASE_URL sudah dipastikan lokal oleh assertLocal) untuk lampiran seed.
  const logger = createLogger("error");
  const storage = createSupabaseStorage(
    process.env.SUPABASE_URL ?? "",
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  );
  createApp({
    logger,
    emailSender: createLogSender(logger),
    pushSender: UNCONFIGURED_PUSH,
    googleDrive: UNCONFIGURED_DRIVE,
    storage,
  });
  type SeedCtx = Parameters<typeof createAttachmentUpload>[0];
  const attach = async (ctx: SeedCtx) => {
    const upload = await createAttachmentUpload(ctx, "application/pdf");
    await storage.uploadObject(LEAVE_ATTACHMENT_BUCKET, upload.path, SEED_PDF, "application/pdf");
    return upload.path;
  };

  const { quickReportsPerMonth } = await readTimeSettings();
  if (quickReportsPerMonth < 2) {
    throw new Error(
      `Pengaturan quickReportsPerMonth = ${quickReportsPerMonth}; skenario butuh ≥ 2 (ubah di Pengaturan Absensi).`,
    );
  }
  const before = await taggedIds();
  await clearActivity(before.employeeIds, before.accountIds);
  const { company, units, employees } = await ensureStructure();
  const { accountIds, created, passwordFrom } = await ensureAccounts(
    authDbUrl,
    company.id,
    employees,
  );

  const now = new Date();
  const today = await settingsToday(now);
  const year = Number(today.slice(0, 4));
  if (!(await prisma.leaveYear.findUnique({ where: { year } }))) {
    out(`  Peringatan: Master Cuti ${year} belum ada (jalankan db:seed:time).`);
  }
  await ensureDefaultTypes();
  const annual = await prisma.leaveType.findUniqueOrThrow({ where: { code: "CUTI_TAHUNAN" } });
  const permit = await prisma.leaveType.findUniqueOrThrow({ where: { code: "IZIN_LAIN" } });

  // Saldo cuti tahun ini.
  await prisma.leaveLedger.createMany({
    data: ORDER.map((key) => ({
      employeeId: employees[key],
      companyId: company.id,
      year,
      kind: "GRANT" as const,
      days: PEOPLE[key].grant ?? 12,
      note: `Jatah uji ${TAG}`,
    })),
  });

  const ctxOf = async (key: PersonKey | keyof typeof HR_ACCOUNTS) => {
    const account = await prisma.account.findUniqueOrThrow({ where: { id: accountIds[key] } });
    const actor = await loadActor(account.authUserId);
    if (!actor) throw new Error(`Aktor ${account.email} tidak termuat.`);
    return { actor: await withEmployeeCompanyScope(actor), requestId: `seed-${TAG}` };
  };
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  /** Hari kerja terhitung terakhir ≤ `iso` (tanpa roster = Senin–Jumat bukan libur). */
  const workdayOnOrBefore = async (key: PersonKey, iso: string, notBefore?: string) => {
    for (let d = iso; !notBefore || d >= notBefore; d = addDays(d, -1)) {
      if ((await countedDates(employees[key], d, d)).length > 0) return d;
      if (d < addDays(iso, -14)) break;
    }
    return null;
  };
  const workdaysFrom = async (key: PersonKey, iso: string, count: number) => {
    const days: string[] = [];
    for (let d = iso; days.length < count; d = addDays(d, 1)) {
      if ((await countedDates(employees[key], d, d)).length > 0) days.push(d);
    }
    return days;
  };
  const approvalOf = async (subjectType: "LEAVE" | "PERMIT", subjectId: string) =>
    prisma.approvalRequest.findUniqueOrThrow({
      where: { subjectType_subjectId: { subjectType, subjectId } },
    });
  /** Laporan cepat sebagai karyawan pada waktu `at` (reportedAt = at). */
  const report = async (key: PersonKey, at: Date, leaveTypeId?: string) => {
    const reportDay = await settingsToday(at);
    const start = await workdayOnOrBefore(key, reportDay, addDays(reportDay, -6));
    if (!start) throw new Error(`Tidak ada hari kerja untuk laporan ${key} sekitar ${reportDay}.`);
    return createLeaveReport(
      await ctxOf(key),
      { startDate: start, endDate: start, ...(leaveTypeId ? { leaveTypeId } : {}) },
      undefined,
      at,
    );
  };
  const complete = async (key: PersonKey, reportId: string, at: Date, reason: string) => {
    const ctx = await ctxOf(key);
    return completeLeaveReport(
      ctx,
      reportId,
      { leaveTypeId: annual.id, reason, attachmentPath: await attach(ctx) },
      at,
    );
  };
  const decideAs = async (
    key: PersonKey,
    subjectId: string,
    decision: "APPROVED" | "REJECTED",
    at: Date,
    note?: string,
  ) => {
    const approval = await approvalOf("LEAVE", subjectId);
    return decideApproval(
      await ctxOf(key),
      approval.id,
      { decision, ...(note ? { note } : {}) },
      at,
    );
  };
  const results: string[] = [];

  // 1. Sari — laporan baru, menunggu alasan.
  const sari = await report("sari", now);
  results.push(`Sari: laporan ${sari.startDate} AWAITING_REASON (baru)`);
  // 2. Tono — dilaporkan 5 hari lalu, pengingat belum terkirim (job leave-daily → pengingat).
  const tono = await report("tono", ago(5), permit.id);
  results.push(`Tono: laporan ${tono.startDate} AWAITING_REASON hari ke-5 (draf Izin lainnya)`);
  // 3. Wati — dilaporkan 7 hari lalu (job leave-daily → diputus otomatis, cuti tahunan).
  const wati = await report("wati", ago(7));
  results.push(`Wati: laporan ${wati.startDate} AWAITING_REASON hari ke-7 (jatuh tempo)`);
  // 4. Yoga — dilengkapi, menunggu tingkat 1 (Budi).
  const yoga = await report("yoga", now);
  const yogaReq = await complete("yoga", yoga.id, now, "Demam, istirahat di rumah");
  results.push(`Yoga: lapor cepat dilengkapi → pengajuan ${yogaReq.id} menunggu L1 Budi`);
  // 5. Lina — dilengkapi, Budi (L1) setuju → menunggu tingkat 2 (Hendra).
  const lina = await report("lina", now);
  const linaReq = await complete("lina", lina.id, now, "Urusan keluarga mendadak");
  await decideAs("budi", linaReq.id, "APPROVED", now);
  results.push(`Lina: L1 Budi setuju → pengajuan ${linaReq.id} menunggu L2 Hendra`);
  // 6. Eko — ditolak Budi 2 hari lalu (> 24 jam: penolak tak bisa ubah, HR bisa) → konsekuensi ANNUAL.
  const eko = await report("eko", ago(3));
  const ekoReq = await complete("eko", eko.id, ago(3), "Ban motor pecah di jalan tambang");
  await decideAs("budi", ekoReq.id, "REJECTED", ago(2), "Tidak ada bukti, tolak");
  results.push(`Eko: ditolak Budi 2 hari lalu → konsekuensi ANNUAL (pengajuan ${ekoReq.id})`);
  // 7. Fitri — ditolak Budi hari ini, lalu Budi ubah konsekuensi ke UNPAID (≤ 24 jam).
  const fitri = await report("fitri", now);
  const fitriReq = await complete("fitri", fitri.id, now, "Ketiduran setelah shift malam");
  await decideAs("budi", fitriReq.id, "REJECTED", now, "Alasan tidak diterima");
  const consequence: LeaveRejectConsequence = "UNPAID";
  await setRejectConsequence(
    await ctxOf("budi"),
    fitriReq.id,
    { consequence, note: "Sudah sering, catat tanpa upah" },
    now,
  );
  results.push(`Fitri: ditolak Budi hari ini → konsekuensi UNPAID (pengajuan ${fitriReq.id})`);
  // 8. Gilang — laporan dibatalkan (tetap dihitung kuota); saldo cuti hanya 1 hari (D-072 hutang).
  const gilang = await report("gilang", now);
  await cancelLeaveReport(await ctxOf("gilang"), gilang.id, now);
  results.push(`Gilang: laporan ${gilang.startDate} CANCELLED (kuota terpakai 1), saldo 1 hari`);
  // 9. Hana — kuota bulan ini habis: 2 laporan bulan berjalan (1 dibatalkan + 1 menunggu).
  const monthStart = `${today.slice(0, 7)}-01`;
  const hanaDay = await workdayOnOrBefore("hana", today, monthStart);
  if (hanaDay) {
    const first = await createLeaveReport(
      await ctxOf("hana"),
      { startDate: hanaDay, endDate: hanaDay },
      undefined,
      now,
    );
    await cancelLeaveReport(await ctxOf("hana"), first.id, now);
    await createLeaveReport(
      await ctxOf("hana"),
      { startDate: hanaDay, endDate: hanaDay },
      undefined,
      now,
    );
    results.push(
      `Hana: 2 laporan ${hanaDay} (1 CANCELLED + 1 AWAITING) → kuota ${today.slice(0, 7)} habis`,
    );
  } else {
    results.push(`Hana: DILEWATI — belum ada hari kerja di ${today.slice(0, 7)} s.d. hari ini`);
  }
  // 10. Rina — cuti tahunan biasa berjenjang (2 tingkat) menunggu L1, + Alpha kemarin (TC-TM-088).
  const rinaDays = await workdaysFrom("rina", addDays(today, 7), 2);
  const rinaReq = await createLeaveRequest(await ctxOf("rina"), {
    attachmentPath: await attach(await ctxOf("rina")),
    leaveTypeId: annual.id,
    startDate: rinaDays[0] as string,
    endDate: rinaDays[1] as string,
    reason: "Acara keluarga di luar kota",
  });
  results.push(
    `Rina: cuti ${rinaDays.join(" & ")} TIERED menunggu L1 Budi (pengajuan ${rinaReq.id})`,
  );
  const alphaDay = await workdayOnOrBefore("rina", addDays(today, -1), addDays(today, -6));
  if (alphaDay) {
    await prisma.attendanceDay.create({
      data: {
        employeeId: employees.rina,
        companyId: company.id,
        managerEmployeeId: employees.budi,
        workDate: D(alphaDay),
        workLocationId: (await prisma.employee.findUniqueOrThrow({ where: { id: employees.rina } }))
          .workLocationId,
        status: "ALPHA",
        labels: ["NO_ATTENDANCE"],
      },
    });
    results.push(
      `Rina: Alpha tanpa absen ${alphaDay} (simulasi job Alpha harian, untuk lapor susulan)`,
    );
  }
  // 11. Joni — unit 3 tingkat: Budi (L1) → Hendra (L2) → Dewi (L3, Kantor Pusat).
  const joniDays = await workdaysFrom("joni", addDays(today, 10), 1);
  const joniReq = await createLeaveRequest(await ctxOf("joni"), {
    attachmentPath: await attach(await ctxOf("joni")),
    leaveTypeId: annual.id,
    startDate: joniDays[0] as string,
    endDate: joniDays[0] as string,
    reason: "Mengurus dokumen kependudukan",
  });
  results.push(`Joni: cuti ${joniDays[0]} 3 tingkat (pengajuan ${joniReq.id})`);
  // 12. Kiki — atasan langsung Agus berakun nonaktif → L1 dilewati, mulai L2 Hendra.
  const kikiDays = await workdaysFrom("kiki", addDays(today, 10), 1);
  const kikiReq = await createLeaveRequest(await ctxOf("kiki"), {
    attachmentPath: await attach(await ctxOf("kiki")),
    leaveTypeId: annual.id,
    startDate: kikiDays[0] as string,
    endDate: kikiDays[0] as string,
    reason: "Menghadiri wisuda adik",
  });
  results.push(`Kiki: cuti ${kikiDays[0]} — L1 (Agus nonaktif) dilewati (pengajuan ${kikiReq.id})`);
  // 13. Maya — Kantor Pusat (IAM-D3), unit bawaan 1 tingkat: laporan menunggu alasan + cuti menunggu L1.
  const maya = await report("maya", now);
  const mayaDays = await workdaysFrom("maya", addDays(today, 14), 1);
  const mayaReq = await createLeaveRequest(await ctxOf("maya"), {
    attachmentPath: await attach(await ctxOf("maya")),
    leaveTypeId: annual.id,
    startDate: mayaDays[0] as string,
    endDate: mayaDays[0] as string,
    reason: "Kontrol kesehatan rutin",
  });
  results.push(
    `Maya (Kantor Pusat): laporan ${maya.startDate} AWAITING + cuti ${mayaDays[0]} 1 tingkat (${mayaReq.id})`,
  );

  out(`Selesai (hari ini ${today}, kuota lapor cepat ${quickReportsPerMonth}/bulan).`);
  out(
    `  Unit: ${Object.entries(units)
      .map(([k, id]) => `${k}=${id}`)
      .join(" · ")}`,
  );
  for (const line of results) out(`  ${line}`);
  out(
    `  Akun: ${ORDER.length + 3} akun ${EMAIL_PREFIX}*${EMAIL_DOMAIN} (${created} user Auth baru); password = ${passwordFrom === "env" ? "DEV_ACCOUNT_PASSWORD" : `sama dengan ${PASSWORD_SOURCE}`}.`,
  );
  out("");
  out("  Role            | Email                                   | Uji");
  const row = (role: string, address: string, what: string) =>
    out(`  ${role.padEnd(15)} | ${address.padEnd(39)} | ${what}`);
  row(
    "EMPLOYEE",
    email("rina"),
    "K1–K11: cuti biasa (menunggu L1), lapor cepat, susulan Alpha, lonceng",
  );
  row("EMPLOYEE", email("sari"), "Laporan baru menunggu alasan: lengkapi / batalkan");
  row("EMPLOYEE", email("tono"), "Hari ke-5: job leave-daily → pengingat sekali");
  row("EMPLOYEE", email("wati"), "Hari ke-7: job leave-daily → diputus otomatis (cuti tahunan)");
  row(
    "EMPLOYEE",
    email("yoga"),
    "Lapor cepat dilengkapi, menunggu L1; lonceng; tak bisa dibatalkan",
  );
  row("EMPLOYEE", email("lina"), "Menunggu L2 Hendra (L1 sudah setuju)");
  row("EMPLOYEE", email("eko"), "Ditolak > 24 j, konsekuensi Potong cuti; ubah sendiri → 403");
  row("EMPLOYEE", email("fitri"), "Ditolak, konsekuensi Tanpa upah");
  row("EMPLOYEE", email("gilang"), "Laporan dibatalkan (dihitung kuota); saldo 1 hari → hutang");
  row("EMPLOYEE", email("hana"), "Kuota bulan ini habis → laporan ke-3 ditolak");
  row("EMPLOYEE", email("joni"), "Unit 3 tingkat: Budi → Hendra → Dewi");
  row("EMPLOYEE", email("kiki"), "Atasan L1 nonaktif → langkah mulai L2");
  row("EMPLOYEE", email("maya"), "Karyawan Kantor Pusat (IAM-D3), unit bawaan 1 tingkat");
  row("MANAGER L1", email("budi"), "Putus tingkat 1; tolak lapor cepat; ubah konsekuensi ≤ 24 j");
  row("MANAGER L2", email("hendra"), "Tingkat 2: putus sebelum L1 → 403; tab Semua");
  row("MANAGER L3", email("dewi"), "Tingkat 3 (Joni, Kiki); di Kantor Pusat");
  row("MANAGER off", email("agus"), "Akun nonaktif (tidak bisa login) — tingkat dilewati");
  row("HR_ADMIN", email("hr"), "Ber-grant org.structure.manage: PUT approval-levels, konsekuensi");
  row("HR_ADMIN", email("hr-tanpa-grant"), "Tanpa grant: PUT approval-levels → 403");
  row(
    "HR_ADMIN",
    email("hr-terbatas"),
    "Tanpa akses Head Office: laporan Maya 404, nama Dewi kosong",
  );
}

try {
  await main();
} catch (error) {
  out(`Gagal: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await disconnectPrisma();
}
