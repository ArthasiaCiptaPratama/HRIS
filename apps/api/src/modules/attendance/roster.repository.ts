import { type Actor, hiddenFilter } from "../../core/access/index.ts";
import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

// Query roster (skema attendance) — D-069.
export type AttendanceTx = Prisma.TransactionClient;
const db = (tx?: AttendanceTx) => tx ?? getPrisma();

export async function withTransaction<T>(run: (tx: AttendanceTx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(run, { timeout: 30_000 });
}

// ── Shift ──
export const listShifts = (companyId: string, includeArchived = false, tx?: AttendanceTx) =>
  db(tx).shift.findMany({
    where: { companyId, ...(includeArchived ? {} : { deletedAt: null }) },
    orderBy: [{ startMinute: "asc" }, { code: "asc" }],
  });
export const findShift = (id: string) => getPrisma().shift.findUnique({ where: { id } });
export const createShift = (data: Prisma.ShiftUncheckedCreateInput) =>
  getPrisma().shift.create({ data });
export const updateShift = (id: string, data: Prisma.ShiftUncheckedUpdateInput) =>
  getPrisma().shift.update({ where: { id }, data });
export const countShiftUsage = (shiftId: string, fromDate: Date) =>
  getPrisma().rosterDay.count({ where: { shiftId, workDate: { gte: fromDate } } });

// ── Pola ──
export const listPatterns = (companyId: string) =>
  getPrisma().rosterPattern.findMany({
    where: { companyId, deletedAt: null },
    orderBy: { name: "asc" },
    include: { _count: { select: { crews: { where: { deletedAt: null } } } } },
  });
export const findPattern = (id: string) => getPrisma().rosterPattern.findUnique({ where: { id } });
export const createPattern = (data: Prisma.RosterPatternUncheckedCreateInput) =>
  getPrisma().rosterPattern.create({ data });
export const updatePattern = (id: string, data: Prisma.RosterPatternUncheckedUpdateInput) =>
  getPrisma().rosterPattern.update({ where: { id }, data });

// ── Template buatan HR (TM-D23) ──
const templateInclude = {
  patterns: {
    where: { deletedAt: null },
    include: {
      crews: {
        where: { deletedAt: null },
        orderBy: { name: "asc" as const },
        include: { members: { select: { employeeId: true, startDate: true, endDate: true } } },
      },
    },
  },
} satisfies Prisma.RosterTemplateInclude;
export const listTemplates = (companyId: string) =>
  getPrisma().rosterTemplate.findMany({
    where: { companyId, deletedAt: null },
    orderBy: { name: "asc" },
    include: templateInclude,
  });
export const findTemplate = (id: string) =>
  getPrisma().rosterTemplate.findUnique({ where: { id }, include: templateInclude });
export type TemplateRow = NonNullable<Awaited<ReturnType<typeof findTemplate>>>;
export const createTemplate = (data: Prisma.RosterTemplateUncheckedCreateInput) =>
  getPrisma().rosterTemplate.create({ data, include: templateInclude });
export const updateTemplate = (id: string, data: Prisma.RosterTemplateUncheckedUpdateInput) =>
  getPrisma().rosterTemplate.update({ where: { id }, data, include: templateInclude });

// ── Crew ──
const crewInclude = {
  pattern: true,
  members: { orderBy: { startDate: "asc" } },
} satisfies Prisma.CrewInclude;
export type CrewRow = Prisma.CrewGetPayload<{ include: typeof crewInclude }>;

export const listCrews = (where: Prisma.CrewWhereInput) =>
  getPrisma().crew.findMany({
    where: { ...where, deletedAt: null },
    include: crewInclude,
    orderBy: { name: "asc" },
  });
export const findCrew = (id: string, tx?: AttendanceTx) =>
  db(tx).crew.findUnique({ where: { id }, include: crewInclude });
export const createCrew = (data: Prisma.CrewUncheckedCreateInput) =>
  getPrisma().crew.create({ data, include: crewInclude });
export const updateCrew = (id: string, data: Prisma.CrewUncheckedUpdateInput) =>
  getPrisma().crew.update({ where: { id }, data, include: crewInclude });

/** Keanggotaan yang masih berlaku pada/after tanggal (endDate null atau ≥ tanggal) untuk karyawan tertentu. */
export const openMemberships = (tx: AttendanceTx, employeeIds: string[], onDate: Date) =>
  tx.crewMember.findMany({
    where: {
      employeeId: { in: employeeIds },
      OR: [{ endDate: null }, { endDate: { gte: onDate } }],
    },
  });
/** `null` = berjalan lagi tanpa tanggal akhir. */
export const endMembership = (tx: AttendanceTx, id: string, endDate: Date | null) =>
  tx.crewMember.update({ where: { id }, data: { endDate } });
export const deleteMembership = (tx: AttendanceTx, id: string) =>
  tx.crewMember.delete({ where: { id } });
export const addMembers = (tx: AttendanceTx, rows: Prisma.CrewMemberCreateManyInput[]) =>
  tx.crewMember.createMany({ data: rows });

/** Crew aktif beserta pola & anggota — untuk pembangkit roster harian. */
export const allActiveCrews = () =>
  getPrisma().crew.findMany({ where: { deletedAt: null }, include: crewInclude });

/** Crew tempat karyawan menjadi anggota pada tanggal itu. */
export const crewOfEmployeeOn = (employeeId: string, date: Date) =>
  getPrisma().crewMember.findFirst({
    where: {
      employeeId,
      startDate: { lte: date },
      OR: [{ endDate: null }, { endDate: { gte: date } }],
    },
    include: { crew: true },
  });

// ── Hari roster ──
export const rosterDaysBetween = (employeeIds: string[], from: Date, to: Date, tx?: AttendanceTx) =>
  db(tx).rosterDay.findMany({
    where: { employeeId: { in: employeeIds }, workDate: { gte: from, lte: to } },
    include: { shift: true },
  });

export async function employeesWithRosterOn(
  employeeIds: string[],
  workDate: Date,
): Promise<Set<string>> {
  if (!employeeIds.length) return new Set();
  const rows = await getPrisma().rosterDay.findMany({
    where: { employeeId: { in: employeeIds }, workDate },
    select: { employeeId: true },
  });
  return new Set(rows.map(({ employeeId }) => employeeId));
}

/** TM-D23: sel non-pola (kuas / import / tukar shift disetujui) pada rentang — ditimpa saat isi template. */
export const nonPatternDaysBetween = (
  employeeIds: string[],
  from: Date,
  to: Date,
  tx?: AttendanceTx,
) =>
  db(tx).rosterDay.findMany({
    where: {
      employeeId: { in: employeeIds },
      workDate: { gte: from, lte: to },
      source: { in: ["MANUAL", "IMPORT", "CHANGE"] },
    },
    select: { id: true, employeeId: true, workDate: true },
  });
export const deleteRosterDays = (ids: string[], tx?: AttendanceTx) =>
  db(tx).rosterDay.deleteMany({ where: { id: { in: ids } } });

// ── Pengajuan perubahan roster oleh HR (TM-D24) ──
export const createRosterEdit = (
  tx: AttendanceTx,
  data: Prisma.RosterEditRequestUncheckedCreateInput,
) => tx.rosterEditRequest.create({ data });
export const findRosterEdit = (id: string, tx?: AttendanceTx) =>
  db(tx).rosterEditRequest.findUnique({ where: { id } });
export type RosterEditRow = NonNullable<Awaited<ReturnType<typeof findRosterEdit>>>;
export const updateRosterEdit = (
  tx: AttendanceTx,
  id: string,
  data: Prisma.RosterEditRequestUncheckedUpdateInput,
) => tx.rosterEditRequest.update({ where: { id }, data });
export const listRosterEdits = (where: Prisma.RosterEditRequestWhereInput, take = 500) =>
  getPrisma().rosterEditRequest.findMany({ where, orderBy: { createdAt: "desc" }, take });
/** TM-D24 (mundur): hari absen yang sudah ada pada rentang → jadwalnya tidak diubah. */
export const attendanceDayKeys = async (
  employeeIds: string[],
  from: Date,
  to: Date,
  tx?: AttendanceTx,
) =>
  (
    await db(tx).attendanceDay.findMany({
      where: { employeeId: { in: employeeIds }, workDate: { gte: from, lte: to } },
      select: { employeeId: true, workDate: true },
    })
  ).map((d) => `${d.employeeId}|${d.workDate.toISOString().slice(0, 10)}`);
/** Hari pola crew untuk karyawan tertentu pada rentang (mode mundur). */
export const patternDaysOf = (
  tx: AttendanceTx,
  crewId: string,
  employeeIds: string[],
  from: Date,
  to: Date,
) =>
  tx.rosterDay.findMany({
    where: {
      crewId,
      source: "PATTERN",
      employeeId: { in: employeeIds },
      workDate: { gte: from, lte: to },
    },
    select: { id: true, employeeId: true, workDate: true },
  });

/** Keanggotaan crew aktif yang bersinggungan dengan rentang (crew tidak diarsipkan). */
export const membershipsBetween = (employeeIds: string[], from: Date, to: Date) =>
  getPrisma().crewMember.findMany({
    where: {
      employeeId: { in: employeeIds },
      startDate: { lte: to },
      OR: [{ endDate: null }, { endDate: { gte: from } }],
      crew: { deletedAt: null },
    },
    select: { employeeId: true, startDate: true, endDate: true },
  });
export const pendingRosterEditEmployees = async (employeeIds: string[], tx?: AttendanceTx) =>
  new Set(
    (
      await db(tx).rosterEditRequest.findMany({
        where: { employeeId: { in: employeeIds }, status: "PENDING" },
        select: { employeeId: true },
      })
    ).map((r) => r.employeeId),
  );
/** Kunci per karyawan: pengajuan baru & perubahan langsung (TM-D110) tidak saling melewati. */
export const lockRosterEdits = (tx: AttendanceTx, employeeIds: string[]) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('roster-edit:' || id)) FROM (SELECT unnest(${employeeIds}::text[]) AS id ORDER BY 1) AS locked`;
/** TM-D24: karyawan yang punya keanggotaan crew lain (aktif) yang masih berjalan pada/setelah tanggal. */
export const employeesInOtherCrewsFrom = async (
  employeeIds: string[],
  crewId: string,
  fromDate: Date,
) =>
  new Set(
    (
      await getPrisma().crewMember.findMany({
        where: {
          employeeId: { in: employeeIds },
          crewId: { not: crewId },
          OR: [{ endDate: null }, { endDate: { gte: fromDate } }],
          crew: { deletedAt: null },
        },
        select: { employeeId: true },
      })
    ).map((m) => m.employeeId),
  );
export const membershipsOn = (employeeIds: string[], onDate: Date) =>
  getPrisma().crewMember.findMany({
    where: {
      employeeId: { in: employeeIds },
      startDate: { lte: onDate },
      OR: [{ endDate: null }, { endDate: { gte: onDate } }],
      crew: { deletedAt: null },
    },
    include: { crew: { select: { id: true, name: true } } },
  });

export const rosterDay = (employeeId: string, workDate: Date, tx?: AttendanceTx) =>
  db(tx).rosterDay.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
    include: { shift: true },
  });

/** Hapus hari dari pola milik crew pada rentang (dibangkitkan ulang setelahnya). */
export const deletePatternDays = (
  tx: AttendanceTx,
  crewId: string,
  from: Date,
  to: Date,
  actor?: Actor,
) =>
  tx.rosterDay.deleteMany({
    where: {
      crewId,
      source: "PATTERN",
      workDate: { gte: from, lte: to },
      ...(actor ? hiddenFilter(actor, "employeeId") : {}),
    },
  });

/** Karyawan yang masih memegang hari pola crew pada rentang, termasuk yang keanggotaannya sudah dihapus. */
export const patternDayHolders = async (
  crewId: string,
  from: Date,
  to: Date,
  tx?: AttendanceTx,
  actor?: Actor,
) =>
  (
    await db(tx).rosterDay.findMany({
      where: {
        crewId,
        source: "PATTERN",
        workDate: { gte: from, lte: to },
        ...(actor ? hiddenFilter(actor, "employeeId") : {}),
      },
      distinct: ["employeeId"],
      select: { employeeId: true },
    })
  ).map((r) => r.employeeId);

/** Tambah hari dari pola; hari yang sudah ada (manual/import/perubahan/crew lain) dilewati. */
export const insertDays = (tx: AttendanceTx, rows: Prisma.RosterDayCreateManyInput[]) =>
  tx.rosterDay.createMany({ data: rows, skipDuplicates: true });

export const upsertDay = (
  tx: AttendanceTx,
  employeeId: string,
  workDate: Date,
  data: { shiftId: string | null; source: "MANUAL" | "IMPORT" | "CHANGE"; crewId?: string | null },
) =>
  tx.rosterDay.upsert({
    where: { employeeId_workDate: { employeeId, workDate } },
    create: { employeeId, workDate, ...data },
    // TM-D28: sel yang diubah manual/import/tukar bukan lagi hari time off pola.
    update: { ...data, timeOff: false },
  });

export const deleteDay = (tx: AttendanceTx, employeeId: string, workDate: Date) =>
  tx.rosterDay.deleteMany({ where: { employeeId, workDate } });

/** Karyawan yang punya hari roster pada rentang (untuk grid PT). */
export const employeesWithDays = async (employeeIds: string[] | null, from: Date, to: Date) => {
  const rows = await getPrisma().rosterDay.findMany({
    where: {
      workDate: { gte: from, lte: to },
      ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
    },
    select: { employeeId: true },
    distinct: ["employeeId"],
  });
  return rows.map((row) => row.employeeId);
};

// ── Perubahan roster ──
export const createChange = (
  tx: AttendanceTx,
  data: Prisma.RosterChangeRequestUncheckedCreateInput,
) => tx.rosterChangeRequest.create({ data });
export const findChange = (id: string, tx?: AttendanceTx) =>
  db(tx).rosterChangeRequest.findUnique({ where: { id } });
export const updateChange = (
  tx: AttendanceTx,
  id: string,
  data: Prisma.RosterChangeRequestUncheckedUpdateInput,
) => tx.rosterChangeRequest.update({ where: { id }, data });
export const listChanges = (where: Prisma.RosterChangeRequestWhereInput, take = 200) =>
  getPrisma().rosterChangeRequest.findMany({ where, orderBy: { createdAt: "desc" }, take });
export const changesByIds = (ids: string[]) =>
  getPrisma().rosterChangeRequest.findMany({ where: { id: { in: ids } } });
export const shiftsByIds = (ids: string[], tx?: AttendanceTx) =>
  db(tx).shift.findMany({ where: { id: { in: ids } } });

// ── TM-D31: ekspor Excel data absen ──

/** Hari roster karyawan pada rentang beserta jam shift (untuk jadwal hari tanpa absen). */
export const rosterDaysForExport = (employeeIds: string[], from: Date, to: Date, take: number) =>
  getPrisma().rosterDay.findMany({
    where: { employeeId: { in: employeeIds }, workDate: { gte: from, lte: to } },
    select: {
      employeeId: true,
      workDate: true,
      timeOff: true,
      crewId: true,
      shift: {
        select: {
          code: true,
          companyId: true,
          startMinute: true,
          endMinute: true,
          startsNextDay: true,
          checkInOpenMin: true,
          lateToleranceMin: true,
          earlyLeaveToleranceMin: true,
          checkOutCloseMin: true,
        },
      },
    },
    take,
  });

/** Keanggotaan crew yang bersinggungan dengan rentang — TERMASUK crew yang sudah dihapus (sheet "(dihapus)"). */
export const crewMembershipsForExport = (employeeIds: string[], from: Date, to: Date) =>
  getPrisma().crewMember.findMany({
    where: {
      employeeId: { in: employeeIds },
      startDate: { lte: to },
      OR: [{ endDate: null }, { endDate: { gte: from } }],
    },
    select: {
      employeeId: true,
      startDate: true,
      endDate: true,
      crew: { select: { id: true, name: true, companyId: true, deletedAt: true } },
    },
  });

/** Crew menurut id, termasuk yang dihapus (validasi pilihan ekspor). */
export const crewsForExport = (ids: string[]) =>
  getPrisma().crew.findMany({
    where: { id: { in: ids } },
    select: { id: true, companyId: true, deletedAt: true },
  });
