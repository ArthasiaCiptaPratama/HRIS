import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Actor } from "../../../src/core/access/index.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import * as service from "../../../src/modules/appraisal/appraisal.service.ts";
import * as onboardingRepo from "../../../src/modules/employee/onboarding.repository.ts";
import { acpCompanyId } from "../../helpers/company.ts";

// PK-T2 (1), review Oatse atas T1: FK appraisal → karyawan RESTRICT. Calon onboarding & karyawan nonaktif
// ditolak (422) sebagai karyawan/penilai/superior, sehingga batal calon (hapus-keras) tidak gagal P2003.
// Data bertanda __test + RUN, tanpa nama asli (D-042); dihapus di afterAll.
const prisma = getPrisma();
const RUN = crypto.randomUUID().slice(0, 8);
const TAG = `__test-${RUN}`;

const ids = { departmentId: "", positionId: "", statusId: "", companyId: "" };
const people = { employee: "", appraiser: "", superior: "", candidate: "", inactive: "" };
let seq = 0;

const actor: Actor = {
  accountId: crypto.randomUUID(),
  authUserId: crypto.randomUUID(),
  email: `${TAG}@example.test`,
  role: "SUPER_ADMIN",
  employeeId: null,
  isPrimarySuperAdmin: false,
  grants: new Set(),
  companyIds: null,
};
const ctx = { actor };

async function createEmployee(
  label: string,
  extra: { isActive?: boolean; onboardingStatus?: "SUBMITTED" | "CANCELLED" } = {},
) {
  seq += 1;
  const row = await prisma.employee.create({
    data: {
      employeeNumber: `PKP-${RUN}-${seq}`,
      fullName: `${label} Uji ${TAG}`,
      joinDate: new Date("2026-01-05"),
      companyId: ids.companyId,
      employmentStatusId: ids.statusId,
      positionId: ids.positionId,
      ...extra,
    },
  });
  return row.id;
}

let year = 2100;
const draft = (extra: { employeeId?: string; appraiserId?: string; superiorId?: string } = {}) => {
  year -= 1;
  return {
    employeeId: people.employee,
    templateCode: "G12" as const,
    periodYear: year,
    periodSemester: "S1" as const,
    appraiserId: people.appraiser,
    superiorId: people.superior,
    ...extra,
  };
};

async function status(run: () => Promise<unknown>) {
  try {
    await run();
    return 200;
  } catch (error) {
    return (error as { status?: number }).status ?? 500;
  }
}

beforeAll(async () => {
  ids.companyId = await acpCompanyId();
  const department = await prisma.department.create({ data: { name: `Dept ${TAG}` } });
  ids.departmentId = department.id;
  ids.positionId = (
    await prisma.position.create({ data: { name: `Staf ${TAG}`, departmentId: department.id } })
  ).id;
  ids.statusId = (await prisma.employmentStatus.create({ data: { name: `Tetap ${TAG}` } })).id;
  people.employee = await createEmployee("Karyawan");
  people.appraiser = await createEmployee("Penilai");
  people.superior = await createEmployee("Superior");
  people.candidate = await createEmployee("Calon", { onboardingStatus: "SUBMITTED" });
  people.inactive = await createEmployee("Nonaktif", { isActive: false });
});

afterAll(async () => {
  const employeeIds = Object.values(people).filter(Boolean);
  await prisma.appraisal.deleteMany({
    where: {
      OR: [
        { employeeId: { in: employeeIds } },
        { appraiserId: { in: employeeIds } },
        { superiorId: { in: employeeIds } },
      ],
    },
  });
  await prisma.auditLog.deleteMany({ where: { actorAccountId: actor.accountId } });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.departmentId } });
  await prisma.department.deleteMany({ where: { id: ids.departmentId } });
  await prisma.employmentStatus.deleteMany({ where: { id: ids.statusId } });
  await disconnectPrisma();
});

describe("PK-T2 (1): calon & nonaktif tidak boleh di penilaian", () => {
  test("calon sebagai karyawan/penilai/superior → 422", async () => {
    expect(await status(() => service.create(ctx, draft({ employeeId: people.candidate })))).toBe(
      422,
    );
    expect(await status(() => service.create(ctx, draft({ appraiserId: people.candidate })))).toBe(
      422,
    );
    expect(await status(() => service.create(ctx, draft({ superiorId: people.candidate })))).toBe(
      422,
    );
  });

  test("nonaktif sebagai karyawan/penilai/superior → 422; id tak dikenal → 404", async () => {
    expect(await status(() => service.create(ctx, draft({ employeeId: people.inactive })))).toBe(
      422,
    );
    expect(await status(() => service.create(ctx, draft({ appraiserId: people.inactive })))).toBe(
      422,
    );
    expect(await status(() => service.create(ctx, draft({ superiorId: people.inactive })))).toBe(
      422,
    );
    expect(
      await status(() => service.create(ctx, draft({ appraiserId: crypto.randomUUID() }))),
    ).toBe(404);
  });

  test("ganti penilai/superior draf ke calon atau nonaktif → 422, draf tidak berubah", async () => {
    const created = await service.create(ctx, draft());
    const id = created.data.id;
    expect(await status(() => service.patch(ctx, id, { appraiserId: people.candidate }))).toBe(422);
    expect(await status(() => service.patch(ctx, id, { superiorId: people.inactive }))).toBe(422);
    const row = await prisma.appraisal.findUniqueOrThrow({ where: { id } });
    expect([row.appraiserId, row.superiorId]).toEqual([people.appraiser, people.superior]);
  });

  test("draf massal dengan override penilai calon → 422, tidak ada draf dibuat", async () => {
    const input = draft();
    const before = await prisma.appraisal.count({ where: { employeeId: people.employee } });
    expect(
      await status(() =>
        service.bulkDrafts(ctx, {
          companyId: ids.companyId,
          templateCode: input.templateCode,
          periodYear: input.periodYear,
          periodSemester: input.periodSemester,
          employeeIds: [people.employee],
          overrides: [{ employeeId: people.employee, appraiserId: people.candidate }],
        }),
      ),
    ).toBe(422);
    expect(await prisma.appraisal.count({ where: { employeeId: people.employee } })).toBe(before);
  });

  test("batal calon tetap bisa dihapus-keras (tidak kena FK RESTRICT)", async () => {
    const cancelled = await createEmployee("Batal", { onboardingStatus: "CANCELLED" });
    expect(await status(() => service.create(ctx, draft({ appraiserId: cancelled })))).toBe(422);
    await prisma.$transaction((tx) => onboardingRepo.deleteEmployee(tx, cancelled));
    expect(await prisma.employee.findUnique({ where: { id: cancelled } })).toBeNull();
  });
});
