import { randomUUID } from "node:crypto";
import { writeAudit } from "../src/core/audit.ts";
import { disconnectPrisma, getPrisma } from "../src/core/db.ts";
import { createSupabaseAdmin } from "../src/core/supabase-admin.ts";
import { isLocalHostname } from "./db-target.ts";
import { assertLocalDevAccountTargets } from "./dev-account-guard.ts";

function requireLocalDatabase(value: string | undefined) {
  const url = URL.parse(value ?? "");
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !isLocalHostname(url.hostname) ||
    url.searchParams.has("host") ||
    url.searchParams.has("hostaddr") ||
    url.searchParams.has("service") ||
    process.env.PGHOSTADDR ||
    process.env.PGSERVICE ||
    process.env.NODE_ENV === "production"
  )
    throw new Error("Seed FPTK hanya diizinkan untuk database lokal.");
}

requireLocalDatabase(process.env.DATABASE_URL);
if (process.env.DIRECT_URL) requireLocalDatabase(process.env.DIRECT_URL);

const accounts = [
  {
    email: "hr.lokal@arthasia.test",
    role: "HR_ADMIN",
    number: "DEMO-FPTK-HR",
    fullName: "HR Lokal (Demo FPTK)",
  },
  {
    email: "superadmin.lokal@arthasia.test",
    role: "SUPER_ADMIN",
    number: "DEMO-FPTK-SA",
    fullName: "Super Admin Lokal (Demo FPTK)",
  },
] as const;

async function findOrCreateLocalSuperAdmin() {
  const email = "superadmin.lokal@arthasia.test";
  const existing = await getPrisma().account.findUnique({ where: { email }, select: { id: true } });
  if (existing) return null;

  assertLocalDevAccountTargets(process.env);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Konfigurasi Auth lokal belum tersedia.");
  const admin = createSupabaseAdmin(url, key);
  return (
    (await admin.findUserByEmail(email)) ?? (await admin.createConfirmedUser(email, randomUUID()))
  );
}

try {
  const localSuperAdmin = await findOrCreateLocalSuperAdmin();
  const result = await getPrisma().$transaction(async (db) => {
    const manager = await db.account.findUnique({
      where: { email: "manager.lokal@arthasia.test" },
      select: {
        isActive: true,
        employee: {
          select: {
            id: true,
            fullName: true,
            isActive: true,
            company: { select: { id: true, code: true } },
            employmentStatusId: true,
            position: { select: { id: true, name: true, department: { select: { name: true } } } },
            workLocation: { select: { id: true, name: true } },
          },
        },
      },
    });
    const template = manager?.employee;
    if (!manager?.isActive || !template?.isActive || !template.workLocation)
      throw new Error("Akun manager lokal memerlukan karyawan aktif dengan lokasi kerja.");

    const linked = [];
    for (const account of accounts) {
      const current = await db.account.findUnique({
        where: { email: account.email },
        select: { id: true, role: true, isActive: true, employeeId: true },
      });
      const existing =
        !current && account.role === "SUPER_ADMIN" && localSuperAdmin
          ? await db.account.create({
              data: { email: account.email, role: account.role, authUserId: localSuperAdmin.id },
              select: { id: true, role: true, isActive: true, employeeId: true },
            })
          : current;
      if (!existing?.isActive || existing.role !== account.role)
        throw new Error(`Akun lokal ${account.email} belum siap.`);

      const work = {
        companyId: template.company.id,
        positionId: template.position.id,
        employmentStatusId: template.employmentStatusId,
        managerId: template.id,
        workLocationId: template.workLocation.id,
      };
      const employee = await db.employee.upsert({
        where: { employeeNumber: account.number },
        create: {
          employeeNumber: account.number,
          fullName: account.fullName,
          joinDate: new Date("2024-03-01"),
          ...work,
        },
        update: { ...work, isActive: true },
        select: { id: true, fullName: true },
      });
      if (existing.employeeId !== employee.id) {
        await db.account.update({ where: { id: existing.id }, data: { employeeId: employee.id } });
        await writeAudit(
          {
            actorAccountId: null,
            action: "iam.account.provision_script",
            entityType: "iam.account",
            entityId: existing.id,
            before: { employeeId: existing.employeeId },
            after: { employeeId: employee.id },
            reason: "seed-hc-fptk-local",
          },
          db,
        );
      }
      linked.push(`${account.email} → ${employee.fullName}`);
    }
    return [
      ...linked,
      `${template.company.code} · ${template.position.department.name} · ${template.position.name} · ${template.workLocation.name} · N+1 ${template.fullName}`,
    ];
  });
  for (const line of result) process.stdout.write(`${line}\n`);
} finally {
  await disconnectPrisma();
}
