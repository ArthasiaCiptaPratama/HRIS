import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import type { Prisma } from "../../../src/generated/prisma/client.ts";
import { acpCompanyId } from "../../helpers/company.ts";

// PK T1 (migrasi pk_appraisals, rancangan-skema-api.md §3.5): CHECK & index unik parsial skema appraisal
// di PostgreSQL lokal. Sapuan semua kombinasi rumus persen vs @hris/shared menyusul di T2 (§12).
// Semua data bertanda __test + RUN, tanpa nama asli (D-042); dihapus di afterAll.
const prisma = getPrisma();
const RUN = crypto.randomUUID().slice(0, 8);
const TAG = `__test-${RUN}`;
// PrismaPromise bukan Promise biasa; dibungkus supaya `expect(...).rejects` bekerja.
const attempt = <T>(run: () => PromiseLike<T>) => (async () => run())();

const ids = { departmentId: "", positionId: "", statusId: "", companyId: "" };
const people = { employee: "", appraiser: "", superior: "", other: "" };
const account = crypto.randomUUID();
let seq = 0;

async function createEmployee(label: string): Promise<string> {
  seq += 1;
  const row = await prisma.employee.create({
    data: {
      employeeNumber: `PK-${RUN}-${seq}`,
      fullName: `${label} Uji ${TAG}`,
      joinDate: new Date("2026-01-05"),
      companyId: ids.companyId,
      employmentStatusId: ids.statusId,
      positionId: ids.positionId,
    },
  });
  return row.id;
}

type Input = Partial<Prisma.AppraisalUncheckedCreateInput>;
let year = 2000;

// Baris DRAFT minimal yang sah; tiap panggilan memakai tahun berbeda supaya tidak bentrok index parsial.
function draft(extra: Input = {}): Prisma.AppraisalUncheckedCreateInput {
  year += 1;
  return {
    employeeId: people.employee,
    companyId: ids.companyId,
    templateCode: "G12",
    templateRevision: "RDA-FRM-HMC-06 Rev 00",
    periodYear: year,
    periodSemester: "S1",
    employeePositionName: `Operator ${TAG}`,
    employeeDepartmentName: `Produksi ${TAG}`,
    maxScore: 44,
    createdByAccountId: account,
    updatedByAccountId: account,
    ...extra,
  };
}

// Baris AWAITING_SUPERIOR dengan hasil; persen diberikan apa adanya (string desimal).
function submitted(total: number, max: number, percentage: string, extra: Input = {}) {
  return draft({
    status: "AWAITING_SUPERIOR",
    appraiserId: people.appraiser,
    superiorId: people.superior,
    maxScore: max,
    templateCode: max === 52 ? "G3" : "G12",
    totalScore: total,
    percentage,
    rating: "GOOD",
    submittedAt: new Date(),
    ...extra,
  });
}

const create = (data: Prisma.AppraisalUncheckedCreateInput) =>
  attempt(() => prisma.appraisal.create({ data }));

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
  people.other = await createEmployee("Lain");
});

afterAll(async () => {
  const employeeIds = Object.values(people).filter(Boolean);
  // Skor & event ikut terhapus (Cascade).
  await prisma.appraisal.deleteMany({ where: { employeeId: { in: employeeIds } } });
  await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
  await prisma.position.deleteMany({ where: { departmentId: ids.departmentId } });
  await prisma.department.deleteMany({ where: { id: ids.departmentId } });
  await prisma.employmentStatus.deleteMany({ where: { id: ids.statusId } });
  await disconnectPrisma();
});

describe("skema appraisal (PK T1)", () => {
  test("skor 1–4 diterima; 0 dan 5 ditolak (appraisal_scores_score_check)", async () => {
    const row = await prisma.appraisal.create({ data: draft() });
    for (const [code, score] of [
      ["A", 1],
      ["B", 4],
    ] as const) {
      await prisma.appraisalScore.create({
        data: { appraisalId: row.id, criterionCode: code, score },
      });
    }
    for (const [code, score] of [
      ["C", 0],
      ["D", 5],
    ] as const) {
      await expect(
        attempt(() =>
          prisma.appraisalScore.create({
            data: { appraisalId: row.id, criterionCode: code, score },
          }),
        ),
      ).rejects.toThrow(/appraisal_scores_score_check/);
    }
  });

  test("hasil kosong di AWAITING_SUPERIOR/APPROVED ditolak; hasil terisi di DRAFT ditolak", async () => {
    await expect(
      create(submitted(33, 44, "75.00", { totalScore: null, percentage: null, rating: null })),
    ).rejects.toThrow(/appraisals_result_check/);
    await expect(
      create(
        submitted(33, 44, "75.00", {
          status: "APPROVED",
          approvedAt: new Date(),
          totalScore: null,
          percentage: null,
          rating: null,
        }),
      ),
    ).rejects.toThrow(/appraisals_result_check/);
    // Lengkap atau kosong bersama: rating saja yang kosong ditolak.
    await expect(create(submitted(33, 44, "75.00", { rating: null }))).rejects.toThrow(
      /appraisals_result_check/,
    );
    await expect(
      create(draft({ totalScore: 33, percentage: "75.00", rating: "GOOD" })),
    ).rejects.toThrow(/appraisals_result_check/);
  });

  test("rumus persen: nilai benar diterima, ±0,01 ditolak; total di luar [maks/4, maks] ditolak", async () => {
    // (total, maks, persen benar): 2 desimal setengah-naik (PK-D3).
    const cases: [number, number, string][] = [
      [33, 44, "75.00"],
      [11, 44, "25.00"],
      [44, 44, "100.00"],
      [29, 52, "55.77"],
      [13, 52, "25.00"],
      [37, 52, "71.15"],
      [41, 44, "93.18"],
    ];
    for (const [total, max, pct] of cases) {
      const ok = await prisma.appraisal.create({ data: submitted(total, max, pct) });
      expect(ok.percentage?.toFixed(2)).toBe(pct);
      const cents = Math.round(Number(pct) * 100);
      for (const wrong of [cents - 1, cents + 1]) {
        await expect(create(submitted(total, max, (wrong / 100).toFixed(2)))).rejects.toThrow(
          /appraisals_result_check/,
        );
      }
    }
    await expect(create(submitted(10, 44, "22.73"))).rejects.toThrow(/appraisals_result_check/);
    await expect(create(submitted(45, 44, "102.27"))).rejects.toThrow(/appraisals_result_check/);
  });

  test("penilai/superior wajib di luar DRAFT; tidak boleh = karyawan; penilai ≠ superior", async () => {
    // DRAFT boleh tanpa penilai/superior.
    await prisma.appraisal.create({ data: draft() });
    await expect(create(draft({ status: "AWAITING_APPRAISER" }))).rejects.toThrow(
      /appraisals_people_check/,
    );
    await expect(
      create(draft({ status: "AWAITING_APPRAISER", appraiserId: people.appraiser })),
    ).rejects.toThrow(/appraisals_people_check/);
    await expect(create(draft({ appraiserId: people.employee }))).rejects.toThrow(
      /appraisals_distinct_people_check/,
    );
    await expect(create(draft({ superiorId: people.employee }))).rejects.toThrow(
      /appraisals_distinct_people_check/,
    );
    await expect(
      create(draft({ appraiserId: people.appraiser, superiorId: people.appraiser })),
    ).rejects.toThrow(/appraisals_appraiser_superior_check/);
    const sent = await prisma.appraisal.create({
      data: draft({
        status: "AWAITING_APPRAISER",
        appraiserId: people.appraiser,
        superiorId: people.superior,
      }),
    });
    expect(sent.revision).toBe(1);
  });

  test("tanggal ajukan/setujui mengikuti status; tahun periode, revisi, pasangan hapus", async () => {
    await expect(create(submitted(33, 44, "75.00", { submittedAt: null }))).rejects.toThrow(
      /appraisals_status_dates_check/,
    );
    await expect(
      create(submitted(33, 44, "75.00", { status: "APPROVED", approvedAt: null })),
    ).rejects.toThrow(/appraisals_status_dates_check/);
    await expect(create(draft({ approvedAt: new Date() }))).rejects.toThrow(
      /appraisals_status_dates_check/,
    );
    await expect(create(draft({ periodYear: 1999 }))).rejects.toThrow(
      /appraisals_period_year_check/,
    );
    await expect(create(draft({ revision: 0 }))).rejects.toThrow(/appraisals_revision_check/);
    await expect(create(draft({ maxScore: 42 }))).rejects.toThrow(/appraisals_max_score_check/);
    await expect(create(draft({ deletedAt: new Date() }))).rejects.toThrow(
      /appraisals_deleted_check/,
    );
  });

  test("satu penilaian aktif per karyawan per periode; setelah soft delete boleh dibuat lagi", async () => {
    const period = { periodYear: 2099, periodSemester: "S2" as const };
    const first = await prisma.appraisal.create({ data: { ...draft(), ...period } });
    await expect(create({ ...draft(), ...period })).rejects.toMatchObject({ code: "P2002" });
    // Karyawan lain di periode sama boleh.
    await prisma.appraisal.create({
      data: { ...draft({ employeeId: people.other }), ...period },
    });
    await prisma.appraisal.update({
      where: { id: first.id },
      data: { deletedAt: new Date(), deletedByAccountId: account },
    });
    const again = await prisma.appraisal.create({ data: { ...draft(), ...period } });
    expect(again.id).not.toBe(first.id);
  });

  test("catatan wajib untuk REJECT, REOPEN, REASSIGN_*, DELETE dari selain DRAFT", async () => {
    const row = await prisma.appraisal.create({ data: draft() });
    const event = (data: Partial<Prisma.AppraisalEventUncheckedCreateInput>) =>
      attempt(() =>
        prisma.appraisalEvent.create({
          data: {
            appraisalId: row.id,
            revision: 1,
            action: "CREATE",
            actorAccountId: account,
            ...data,
          },
        }),
      );
    const needNote = [
      { action: "REJECT", fromStatus: "AWAITING_SUPERIOR", toStatus: "AWAITING_APPRAISER" },
      { action: "REOPEN", fromStatus: "APPROVED", toStatus: "AWAITING_APPRAISER" },
      { action: "REASSIGN_APPRAISER", fromStatus: "AWAITING_APPRAISER" },
      { action: "REASSIGN_SUPERIOR", fromStatus: "AWAITING_SUPERIOR" },
      { action: "DELETE", fromStatus: "AWAITING_APPRAISER", toStatus: null },
    ] as const;
    for (const data of needNote) {
      await expect(event(data)).rejects.toThrow(/appraisal_events_note_check/);
      await expect(event({ ...data, note: "   " })).rejects.toThrow(/appraisal_events_note_check/);
      const ok = await event({ ...data, note: `alasan ${TAG}` });
      expect(ok.action).toBe(data.action);
    }
    // Tanpa catatan boleh: CREATE, SUBMIT, DELETE dari DRAFT.
    await event({ action: "CREATE", toStatus: "DRAFT" });
    await event({
      action: "SUBMIT",
      fromStatus: "AWAITING_APPRAISER",
      toStatus: "AWAITING_SUPERIOR",
    });
    await event({ action: "DELETE", fromStatus: "DRAFT", toStatus: null });
    await expect(event({ revision: 0 })).rejects.toThrow(/appraisal_events_revision_check/);
  });
});
