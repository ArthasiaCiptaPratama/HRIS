import { OFF_CODE } from "@hris/shared";
import { hiddenFilter, isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.ts";
import {
  type AfterCommit,
  type ApprovalView,
  cancelApprovalRequest,
  createApprovalRequest,
  getApprovalViews,
  listActionable,
  registerApprovalHandler,
} from "../approval/index.ts";
import * as policy from "./attendance.policy.ts";
import {
  type RequestContext,
  readTimeSettings,
  settingsToday,
  toDate,
  toIso,
} from "./calendar.service.ts";
import * as directory from "./directory.ts";
import { assertPeriodsOpen } from "./period.service.ts";
import * as repository from "./roster.repository.ts";
import {
  assertCrewEmployees,
  audit,
  type CellIssue,
  type CrewDto,
  type CrewedCellSplitter,
  configureCrewedCellSplitter,
  crewDtoById,
  dayKey,
  keepDayKeys,
  lockedDayKeys,
  type RosterCell,
  regenerateCrew,
} from "./roster.service.ts";
import {
  backdatedOf,
  canViewRosterEdit,
  notifyNewRosterEdits,
  notifyRosterEditDecided,
  type RosterEditExtras,
  rosterEditExtras,
} from "./roster-edit-app.service.ts";
import { isoAddDays, patternCodeOn } from "./roster-engine.ts";
import { notifyRosterChanges, rosterCodes } from "./roster-notify.service.ts";

// TM-D24 (Mat 2026-10-27: "tidak boleh main berubah roster seseorang begitu saja"): perubahan roster karyawan
// yang SUDAH anggota crew diajukan → disetujui atasan karyawan + HR (paralel, approval `ROSTER_EDIT`) → baru
// diterapkan di transaksi keputusan. Pengaju (akun HR) tidak memutus langkah mana pun. Roster lama berlaku
// sampai disetujui; disetujui setelah tanggal efektif lewat → berlaku mulai hari disetujui.

export interface RosterEditPreviewDay {
  date: string;
  from: string | null;
  to: string | null;
}

/** TEMPLATE: pindah / tetap di crew pemasangan template, roster lama non-pola ditimpa mulai tanggal efektif. */
export interface TemplateEditPayload {
  templateId: string;
  templateName: string;
  workLocationId: string;
  crewId: string;
  crewName: string;
}

export interface RosterEditDto extends RosterEditExtras {
  id: string;
  kind: "TEMPLATE" | "CELLS" | "IMPORT" | "CREW";
  status: "PENDING" | "APPLIED" | "REJECTED" | "CANCELLED";
  employee: { id: string; fullName: string; employeeNumber: string | null };
  summary: string;
  effectiveDate: string;
  appliedFrom: string | null;
  reason: string | null;
  preview: RosterEditPreviewDay[];
  createdAt: string;
  createdByMe: boolean;
  approval: ApprovalView | null;
}

const PREVIEW_DAYS = 14;

/** Karyawan yang masih punya pengajuan perubahan jadwal menunggu (satu pengajuan menunggu per karyawan). */
export const employeesWithPendingEdit = (employeeIds: string[]) =>
  repository.pendingRosterEditEmployees(employeeIds);

/** Ringkasan 14 hari jadwal lama → baru bila karyawan dipindah ke crew `crewId` mulai `from`. */
export async function templateEditPreview(
  employeeId: string,
  crewId: string,
  from: string,
): Promise<RosterEditPreviewDay[]> {
  const crew = await repository.findCrew(crewId);
  if (!crew) return [];
  const to = isoAddDays(from, PREVIEW_DAYS - 1);
  const [days, locked] = await Promise.all([
    repository.rosterDaysBetween([employeeId], toDate(from), toDate(to)),
    lockedDayKeys([employeeId], from, to),
  ]);
  const current = new Map(days.map((d) => [toIso(d.workDate), d.shift?.code ?? "OFF"]));
  const out: RosterEditPreviewDay[] = [];
  for (let date = from; date <= to; date = isoAddDays(date, 1)) {
    const before = current.get(date) ?? null;
    const after = locked.has(dayKey(employeeId, date))
      ? before
      : patternCodeOn(crew.pattern.steps, toIso(crew.cycleStartDate), date);
    out.push({ date, from: before, to: after });
  }
  return out;
}

/** Buat pengajuan TEMPLATE per karyawan + approval atasan & HR (pengaju = akun HR). */
interface NewEdit {
  employeeId: string;
  effectiveDate: string;
  payload: Record<string, unknown>;
  preview: RosterEditPreviewDay[];
}

type EditKind = "TEMPLATE" | "CELLS" | "IMPORT" | "CREW";
type People = Awaited<ReturnType<typeof directory.employeesByIds>>;

/** Buat pengajuan per karyawan + approval atasan & HR (pengaju = akun HR, tidak memutus langkahnya). */
async function createEdits(
  ctx: RequestContext,
  companyId: string,
  kind: EditKind,
  edits: NewEdit[],
): Promise<string[]> {
  if (edits.length === 0) return [];
  const people = await directory.employeesByIds(edits.map((e) => e.employeeId));
  const ids = await repository.withTransaction((tx) =>
    insertEdits(tx, ctx, companyId, kind, edits, people),
  );
  await announceEdits(ctx, companyId, kind, edits, ids, people);
  return ids;
}

/** Simpan pengajuan + approval di transaksi pemanggil (tanpa efek luar). */
async function insertEdits(
  tx: repository.AttendanceTx,
  ctx: RequestContext,
  companyId: string,
  kind: EditKind,
  edits: NewEdit[],
  people: People,
): Promise<string[]> {
  if (edits.some((e) => isHiddenEmployee(ctx.actor, e.employeeId)))
    throw new NotFoundError("Karyawan tidak ditemukan.");
  if (edits.length > 0)
    await repository.lockRosterEdits(
      tx,
      edits.map((e) => e.employeeId),
    );
  const created: string[] = [];
  for (const e of edits) {
    const managerEmployeeId = people.get(e.employeeId)?.managerId ?? null;
    const row = await repository.createRosterEdit(tx, {
      companyId,
      employeeId: e.employeeId,
      managerEmployeeId,
      kind,
      effectiveDate: toDate(e.effectiveDate),
      payload: e.payload as never,
      preview: e.preview as never,
      createdByAccountId: ctx.actor.accountId,
    });
    await createApprovalRequest(tx, {
      subjectType: "ROSTER_EDIT",
      subjectId: row.id,
      requesterEmployeeId: e.employeeId,
      companyId,
      managerEmployeeId,
      submittedByAccountId: ctx.actor.accountId,
    });
    created.push(row.id);
  }
  return created;
}

/** Setelah commit: notifikasi ke pemutus + audit per pengajuan. */
async function announceEdits(
  ctx: RequestContext,
  companyId: string,
  kind: EditKind,
  edits: NewEdit[],
  ids: string[],
  people: People,
) {
  if (ids.length === 0) return;
  await notifyNewRosterEdits(
    ctx,
    companyId,
    ids.map((id, i) => {
      const employeeId = edits[i]?.employeeId as string;
      return { id, employeeId, managerEmployeeId: people.get(employeeId)?.managerId ?? null };
    }),
  );
  for (const [i, id] of ids.entries()) {
    await writeAudit({
      actorAccountId: ctx.actor.accountId,
      action: "attendance.roster_edit.submit",
      entityType: "attendance.roster_edit_request",
      entityId: id,
      before: null,
      after: {
        kind,
        employeeId: edits[i]?.employeeId,
        effectiveDate: edits[i]?.effectiveDate,
        ...edits[i]?.payload,
      },
      requestId: ctx.requestId ?? null,
      ip: ctx.ip ?? null,
    });
  }
}

/** Buat pengajuan TEMPLATE per karyawan (pindah / tetap di crew pemasangan template). */
export async function submitTemplateEdits(
  ctx: RequestContext,
  input: {
    companyId: string;
    effectiveDate: string;
    payload: Omit<TemplateEditPayload, "crewId" | "crewName">;
    employees: { employeeId: string; crewId: string; crewName: string }[];
  },
): Promise<string[]> {
  const edits: NewEdit[] = [];
  for (const e of input.employees) {
    edits.push({
      employeeId: e.employeeId,
      effectiveDate: input.effectiveDate,
      payload: { ...input.payload, crewId: e.crewId, crewName: e.crewName },
      preview: await templateEditPreview(e.employeeId, e.crewId, input.effectiveDate),
    });
  }
  return createEdits(ctx, input.companyId, "TEMPLATE", edits);
}

/** CELLS / IMPORT: sel per tanggal (kode shift, OFF, atau null = hapus). */
export interface CellEditPayload {
  cells: { date: string; code: string | null }[];
}

/**
 * TM-D24 tahap 2–3: sel kuas / import untuk karyawan yang sedang ber-crew pada tanggal sel → satu pengajuan
 * per karyawan; sel lain langsung disimpan. Karyawan yang masih punya pengajuan menunggu → sel ditolak.
 */
const splitCrewedCells: CrewedCellSplitter = async (ctx, companyId, kind, cells) => {
  const employeeIds = [...new Set(cells.map((c) => c.employeeId))];
  if (employeeIds.length === 0) return { direct: cells, submitted: 0, blocked: [] };
  const dates = cells.map((c) => c.date).sort();
  const memberships = await repository.membershipsBetween(
    employeeIds,
    toDate(dates[0] as string),
    toDate(dates[dates.length - 1] as string),
  );
  const crewedOn = (employeeId: string, date: string) =>
    memberships.some(
      (m) =>
        m.employeeId === employeeId &&
        toIso(m.startDate) <= date &&
        (!m.endDate || toIso(m.endDate) >= date),
    );
  const pending = await repository.pendingRosterEditEmployees(employeeIds);
  const direct: RosterCell[] = [];
  const byEmployee = new Map<string, RosterCell[]>();
  const blocked: CellIssue[] = [];
  cells.forEach((cell, index) => {
    if (!crewedOn(cell.employeeId, cell.date)) {
      direct.push(cell);
      return;
    }
    if (pending.has(cell.employeeId)) {
      blocked.push({
        index,
        employeeId: cell.employeeId,
        date: cell.date,
        message: "Masih ada perubahan jadwal yang menunggu persetujuan untuk karyawan ini.",
      });
      return;
    }
    byEmployee.set(cell.employeeId, [...(byEmployee.get(cell.employeeId) ?? []), cell]);
  });
  if (blocked.length > 0) return { direct: [], submitted: 0, blocked };
  const edits: NewEdit[] = [];
  for (const [employeeId, list] of byEmployee) {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const first = sorted[0]?.date as string;
    const last = sorted[sorted.length - 1]?.date as string;
    const current = new Map(
      (await repository.rosterDaysBetween([employeeId], toDate(first), toDate(last))).map((d) => [
        toIso(d.workDate),
        d.shift?.code ?? "OFF",
      ]),
    );
    edits.push({
      employeeId,
      effectiveDate: first,
      payload: { cells: sorted.map((c) => ({ date: c.date, code: c.code })) },
      preview: sorted.map((c) => ({ date: c.date, from: current.get(c.date) ?? null, to: c.code })),
    });
  }
  const ids = await createEdits(ctx, companyId, kind, edits);
  return { direct, submitted: ids.length, blocked: [] };
};

/** Terapkan pengajuan CELLS / IMPORT di transaksi keputusan (hari terkunci dilewati). */
async function applyCellEdit(
  tx: repository.AttendanceTx,
  row: repository.RosterEditRow,
  afterCommit: AfterCommit,
): Promise<string> {
  const payload = row.payload as unknown as CellEditPayload;
  const dates = payload.cells.map((c) => c.date).sort();
  const locked = await lockedDayKeys(
    [row.employeeId],
    dates[0] as string,
    dates[dates.length - 1] as string,
    tx,
  );
  const shifts = new Map(
    (await repository.listShifts(row.companyId, false, tx)).map((s) => [s.code, s.id]),
  );
  const before = await rosterCodes(
    payload.cells.map((c) => ({ employeeId: row.employeeId, date: c.date })),
    tx,
  );
  const applied: { date: string; code: string | null }[] = [];
  for (const cell of payload.cells) {
    if (locked.has(dayKey(row.employeeId, cell.date))) continue;
    const date = toDate(cell.date);
    if (cell.code === null) await repository.deleteDay(tx, row.employeeId, date);
    else {
      const shiftId = cell.code === OFF_CODE ? null : (shifts.get(cell.code) ?? null);
      if (cell.code !== OFF_CODE && !shiftId) {
        throw new BusinessRuleError(
          `Shift ${cell.code} sudah diarsipkan; ajukan ulang perubahan ini.`,
        );
      }
      await repository.upsertDay(tx, row.employeeId, date, {
        shiftId,
        source: row.kind === "IMPORT" ? "IMPORT" : "MANUAL",
      });
    }
    applied.push(cell);
  }
  const changes = applied.map((c) => {
    const key = `${row.employeeId}|${c.date}`;
    return {
      employeeId: row.employeeId,
      date: c.date,
      from: before.has(key) ? before.get(key) : undefined,
      to: c.code === null ? undefined : c.code === OFF_CODE ? null : c.code,
    };
  });
  afterCommit(() => notifyRosterChanges(changes, row.kind === "IMPORT" ? "import" : "edit"));
  return dates[0] as string;
}

/** Terapkan pengajuan TEMPLATE di transaksi keputusan approval (paksa tempel: sel non-pola ditimpa). */
async function applyTemplateEdit(
  tx: repository.AttendanceTx,
  row: repository.RosterEditRow,
  afterCommit: AfterCommit,
): Promise<string> {
  return moveToCrew(
    tx,
    moveOf(row),
    row.payload as unknown as TemplateEditPayload,
    true,
    afterCommit,
  );
}

/** Karyawan yang pindah / keluar crew bersama: satu pengajuan (approval) atau perubahan langsung SA. */
interface CrewMove {
  employeeIds: string[];
  effectiveDate: Date;
}

const moveOf = (row: repository.RosterEditRow): CrewMove => ({
  employeeIds: [row.employeeId],
  effectiveDate: row.effectiveDate,
});

/**
 * Jadikan anggota crew mulai `from`, tanpa tanggal akhir. Keanggotaan lama di crew yang sama disambung atau
 * digantikan, supaya anggota yang pernah keluar tidak punya dua keanggotaan bertumpuk.
 */
async function joinCrew(
  tx: repository.AttendanceTx,
  crewId: string,
  employeeIds: string[],
  from: Date,
) {
  const joined = new Set<string>();
  for (const m of await repository.openMemberships(tx, employeeIds, from)) {
    if (m.crewId !== crewId) continue;
    if (m.startDate >= from) await repository.deleteMembership(tx, m.id);
    else {
      await repository.endMembership(tx, m.id, null);
      joined.add(m.employeeId);
    }
  }
  await repository.addMembers(
    tx,
    employeeIds
      .filter((id) => !joined.has(id))
      .map((employeeId) => ({ crewId, employeeId, startDate: from })),
  );
}

/** Pindahkan karyawan ke crew mulai tanggal efektif (atau hari ini bila sudah lewat). */
async function moveToCrew(
  tx: repository.AttendanceTx,
  move: CrewMove,
  payload: { crewId: string; crewName: string },
  replaceNonPattern: boolean,
  afterCommit: AfterCommit,
): Promise<string> {
  const crew = await repository.findCrew(payload.crewId, tx);
  if (!crew || crew.deletedAt) {
    throw new BusinessRuleError(
      `Crew ${payload.crewName} sudah diarsipkan; ajukan ulang perubahan ini.`,
    );
  }
  const today = await settingsToday(undefined, tx);
  // TM-D24 (mundur): tanggal berlaku apa adanya (periode terbuka dicek saat diajukan); hari ber-absen &
  // terkunci tidak diubah.
  const from = toIso(move.effectiveDate);
  const horizon = isoAddDays(today, (await readTimeSettings(tx)).rosterHorizonDays);
  const keep = await keepDayKeys(move.employeeIds, from, horizon, tx);
  if (replaceNonPattern) {
    const locked = keep;
    const old = await repository.nonPatternDaysBetween(
      move.employeeIds,
      toDate(from),
      toDate(horizon),
      tx,
    );
    const replace = old.filter((d) => !locked.has(dayKey(d.employeeId, toIso(d.workDate))));
    if (replace.length > 0) {
      await repository.deleteRosterDays(
        replace.map((d) => d.id),
        tx,
      );
    }
  }

  const fromDate = toDate(from);
  const touched = new Set<string>();
  for (const m of await repository.openMemberships(tx, move.employeeIds, fromDate)) {
    if (m.crewId === payload.crewId) continue;
    touched.add(m.crewId);
    if (m.startDate >= fromDate) await repository.deleteMembership(tx, m.id);
    else await repository.endMembership(tx, m.id, toDate(isoAddDays(from, -1)));
  }
  await joinCrew(tx, payload.crewId, move.employeeIds, fromDate);
  // Crew asal dulu, crew tujuan terakhir (lihat setCrewMembers).
  const past = from < today ? { employeeIds: move.employeeIds, from, keep } : undefined;
  for (const id of touched) await regenerateCrew(id, from, true, tx, past, afterCommit);
  await regenerateCrew(payload.crewId, from, true, tx, past, afterCommit);
  return from;
}

/** CREW: karyawan ber-crew masuk crew lain (pindah) atau dikeluarkan dari crew. */
export interface CrewEditPayload {
  crewId: string;
  crewName: string;
  action: "join" | "leave";
}

/** Keluarkan karyawan dari crew mulai tanggal efektif (hari pola crew itu dihapus; sel manual tetap). */
async function leaveCrew(
  tx: repository.AttendanceTx,
  move: CrewMove,
  crewId: string,
  afterCommit: AfterCommit,
): Promise<string> {
  const today = await settingsToday(undefined, tx);
  const effective = toIso(move.effectiveDate);
  const from = effective < today ? today : effective;
  const fromDate = toDate(from);
  for (const m of await repository.openMemberships(tx, move.employeeIds, fromDate)) {
    if (m.crewId !== crewId) continue;
    if (m.startDate >= fromDate) await repository.deleteMembership(tx, m.id);
    else await repository.endMembership(tx, m.id, toDate(isoAddDays(from, -1)));
  }
  await regenerateCrew(crewId, from, true, tx, undefined, afterCommit);
  return from;
}

async function applyCrewEdit(
  tx: repository.AttendanceTx,
  row: repository.RosterEditRow,
  afterCommit: AfterCommit,
): Promise<string> {
  const payload = row.payload as unknown as CrewEditPayload;
  return payload.action === "join"
    ? moveToCrew(tx, moveOf(row), payload, false, afterCommit)
    : leaveCrew(tx, moveOf(row), payload.crewId, afterCommit);
}

/** Ringkasan 14 hari bila karyawan dikeluarkan dari crew: hari pola crew itu menjadi kosong. */
async function leavePreview(employeeId: string, crewId: string, from: string) {
  const to = isoAddDays(from, PREVIEW_DAYS - 1);
  const days = await repository.rosterDaysBetween([employeeId], toDate(from), toDate(to));
  const byDate = new Map(days.map((d) => [toIso(d.workDate), d]));
  const out: RosterEditPreviewDay[] = [];
  for (let date = from; date <= to; date = isoAddDays(date, 1)) {
    const d = byDate.get(date);
    const code = d ? (d.shift?.code ?? "OFF") : null;
    out.push({
      date,
      from: code,
      to: d && d.crewId === crewId && d.source === "PATTERN" ? null : code,
    });
  }
  return out;
}

export interface CrewMembersResult extends CrewDto {
  /** Jumlah pengajuan pindah / keluar crew (belum berlaku). */
  submitted: number;
}

/**
 * TM-D24 tahap 4 (Crew › atur anggota): anggota baru tanpa crew → langsung; anggota yang pindah dari crew lain
 * atau dikeluarkan → pengajuan CREW per karyawan (SUPER_ADMIN: langsung berlaku, TM-D110). Karyawan dengan
 * pengajuan menunggu → ditolak.
 * Satu transaksi (review 2026-10-28): anggota langsung + pengajuan berlaku bersama atau tidak sama sekali;
 * notifikasi & audit setelah commit.
 */
export async function requestCrewMembers(
  ctx: RequestContext,
  crewId: string,
  input: { employeeIds: string[]; effectiveDate: string },
): Promise<CrewMembersResult> {
  const crew = await repository.findCrew(crewId);
  if (!crew || crew.deletedAt) throw new NotFoundError();
  if (!policy.canManageRoster(ctx.actor, crew.companyId)) throw new ForbiddenError();
  await assertCrewEmployees(crew.companyId, input.employeeIds, ctx.actor);
  const effective = toDate(input.effectiveDate);
  // Anggota yang keanggotaannya masih berjalan pada/setelah tanggal efektif — termasuk yang baru mulai
  // sesudahnya (sebelumnya terlewat lalu terhapus tanpa approval bila tidak ada di daftar). Yang sudah keluar
  // sebelum hari ini bukan anggota lagi walau tanggal efektif mundur melewati tanggal keluarnya.
  const today = toDate(await settingsToday());
  const since = effective > today ? effective : today;
  const current = new Set(
    crew.members
      .filter(
        (m) => !isHiddenEmployee(ctx.actor, m.employeeId) && (!m.endDate || m.endDate >= since),
      )
      .map((m) => m.employeeId),
  );
  const wanted = new Set(input.employeeIds);
  const joiners = [...wanted].filter((id) => !current.has(id));
  // Ber-crew lain pada/setelah tanggal efektif → pindah (diajukan), termasuk keanggotaan yang mulai sesudahnya.
  const elsewhere = await repository.employeesInOtherCrewsFrom(joiners, crewId, effective);
  const moving = joiners.filter((id) => elsewhere.has(id));
  const fresh = joiners.filter((id) => !elsewhere.has(id));
  const leaving = [...current].filter((id) => !wanted.has(id));
  const affected = [...moving, ...leaving];
  await assertNoPendingEdit(affected);
  const direct = policy.canMoveCrewDirectly(ctx.actor);
  if (direct) await assertNoUnseenSchedule(crew, moving, leaving);
  const edits: NewEdit[] = [];
  if (!direct) {
    for (const employeeId of moving) {
      edits.push({
        employeeId,
        effectiveDate: input.effectiveDate,
        payload: { crewId, crewName: crew.name, action: "join" },
        preview: await templateEditPreview(employeeId, crewId, input.effectiveDate),
      });
    }
    for (const employeeId of leaving) {
      edits.push({
        employeeId,
        effectiveDate: input.effectiveDate,
        payload: { crewId, crewName: crew.name, action: "leave" },
        preview: await leavePreview(employeeId, crewId, input.effectiveDate),
      });
    }
  }
  const people = await directory.employeesByIds(edits.map((e) => e.employeeId));
  const tasks: (() => Promise<unknown>)[] = [];
  const applyNow = direct && affected.length > 0;
  const ids = await repository.withTransaction(async (tx) => {
    // Kunci karyawan dulu, baru hari roster crew: urutan sama di semua jalur (tanpa deadlock).
    await repository.lockRosterEdits(tx, affected);
    // Langsung: anggota baru tanpa crew (anggota yang keluar tetap sampai disetujui).
    if (fresh.length > 0) {
      await joinCrew(tx, crewId, fresh, effective);
      // applyCrewDirectly membangkitkan crew ini juga: cukup sekali.
      if (!applyNow)
        await regenerateCrew(crewId, input.effectiveDate, true, tx, undefined, (task) =>
          tasks.push(task),
        );
    }
    if (applyNow) {
      await applyCrewDirectly(tx, ctx, crew, { moving, leaving, effective }, (task) =>
        tasks.push(task),
      );
    }
    return insertEdits(tx, ctx, crew.companyId, "CREW", edits, people);
  });
  await audit(ctx, "attendance.crew.members", "attendance.crew", crewId, null, {
    employeeIds: input.employeeIds,
    effectiveDate: input.effectiveDate,
  });
  for (const task of tasks) {
    try {
      await task();
    } catch {
      // Notifikasi bersifat tambahan: anggota & pengajuan sudah tersimpan.
    }
  }
  await announceEdits(ctx, crew.companyId, "CREW", edits, ids, people);
  return { ...(await crewDtoById(crewId, input.effectiveDate, ctx.actor)), submitted: ids.length };
}

async function namesOf(employeeIds: string[]) {
  const people = await directory.employeesByIds(employeeIds);
  return employeeIds.map((id) => people.get(id)?.fullName ?? id).join(", ");
}

async function assertNoPendingEdit(employeeIds: string[], tx?: repository.AttendanceTx) {
  const pending = await repository.pendingRosterEditEmployees(employeeIds, tx);
  if (pending.size === 0) return;
  throw new BusinessRuleError(
    `Masih ada perubahan jadwal yang menunggu persetujuan: ${await namesOf([...pending])}.`,
  );
}

/**
 * TM-D110: dialog memuat anggota crew HARI INI. Perubahan terjadwal crew ini (mulai / berakhir nanti) tidak terlihat di
 * sana, jadi tidak boleh dibatalkan diam-diam: yang belum mulai ikut "keluar", yang akan pindah ikut "masuk lagi".
 */
async function assertNoUnseenSchedule(
  crew: { members: { employeeId: string; startDate: Date; endDate: Date | null }[] },
  moving: string[],
  leaving: string[],
) {
  const today = toDate(await settingsToday());
  const shown = new Set(
    crew.members
      .filter((m) => m.startDate <= today && (!m.endDate || m.endDate >= today))
      .map((m) => m.employeeId),
  );
  const unseen = [
    ...leaving.filter((id) => !shown.has(id)),
    ...moving.filter((id) => shown.has(id)),
  ];
  if (unseen.length === 0) return;
  throw new BusinessRuleError(
    `Sudah ada perubahan crew terjadwal: ${await namesOf(unseen)}. Pilih tanggal efektif lain atau ajukan lewat akun HR.`,
  );
}

/** TM-D110: pindah / keluar crew oleh SA berlaku di transaksi pemanggil, tanpa pengajuan; audit per karyawan. */
async function applyCrewDirectly(
  tx: repository.AttendanceTx,
  ctx: RequestContext,
  crew: { id: string; name: string; companyId: string },
  change: { moving: string[]; leaving: string[]; effective: Date },
  afterCommit: AfterCommit,
) {
  const { moving, leaving, effective } = change;
  // Dicek ulang di bawah kunci (requestCrewMembers): pengajuan HR bisa masuk setelah pengecekan awal.
  await assertNoPendingEdit([...moving, ...leaving], tx);
  // Tanpa pemutus kedua, tanggal mundur ke periode tertutup ditolak di sini (aturan isi template).
  await assertPeriodsOpen(crew.companyId, toIso(effective), await settingsToday(undefined, tx), tx);
  const origins = await repository.openMemberships(tx, moving, effective);
  const auditMember = (employeeId: string, change: Record<string, unknown>) =>
    audit(
      ctx,
      "attendance.crew.member_direct",
      "employee.employee",
      employeeId,
      null,
      { ...change, effectiveDate: toIso(effective), approval: false },
      tx,
    );
  if (leaving.length > 0) {
    // Keluar bertanggal mundur berlaku mulai hari ini; tanggal nyatanya ikut dicatat.
    const appliedFrom = await leaveCrew(
      tx,
      { employeeIds: leaving, effectiveDate: effective },
      crew.id,
      afterCommit,
    );
    for (const id of leaving)
      await auditMember(id, {
        action: "leave",
        fromCrewIds: [crew.id],
        toCrewId: null,
        appliedFrom,
      });
  }
  if (moving.length > 0) {
    const appliedFrom = await moveToCrew(
      tx,
      { employeeIds: moving, effectiveDate: effective },
      { crewId: crew.id, crewName: crew.name },
      false,
      afterCommit,
    );
    for (const id of moving)
      await auditMember(id, {
        action: "join",
        fromCrewIds: origins.filter((m) => m.employeeId === id).map((m) => m.crewId),
        toCrewId: crew.id,
        appliedFrom,
      });
  }
}

/** Status final approval `ROSTER_EDIT` → terapkan / tandai ditolak / dibatalkan. */
export function registerRosterEditHandler() {
  configureCrewedCellSplitter(splitCrewedCells);
  registerApprovalHandler("ROSTER_EDIT", async (tx, event) => {
    const row = await repository.findRosterEdit(event.subjectId, tx);
    if (row?.status !== "PENDING") return;
    if (event.status !== "APPROVED") {
      const status = event.status === "CANCELLED" ? "CANCELLED" : "REJECTED";
      await repository.updateRosterEdit(tx, row.id, { status, decidedAt: event.decidedAt });
      if (status === "REJECTED") {
        event.afterCommit(() =>
          notifyRosterEditDecided(row, { status, appliedFrom: null }, event.decidedAt),
        );
      }
      return;
    }
    // Semua baca/tulis lewat `tx`; notifikasi (roster karyawan, hasil ke HR pengaju) setelah commit.
    const appliedFrom =
      row.kind === "TEMPLATE"
        ? await applyTemplateEdit(tx, row, event.afterCommit)
        : row.kind === "CELLS" || row.kind === "IMPORT"
          ? await applyCellEdit(tx, row, event.afterCommit)
          : row.kind === "CREW"
            ? await applyCrewEdit(tx, row, event.afterCommit)
            : null;
    if (!appliedFrom) throw new BusinessRuleError("Jenis perubahan jadwal ini belum didukung.");
    await repository.updateRosterEdit(tx, row.id, {
      status: "APPLIED",
      appliedFrom: toDate(appliedFrom),
      decidedAt: event.decidedAt,
    });
    event.afterCommit(() =>
      notifyRosterEditDecided(row, { status: "APPLIED", appliedFrom }, event.decidedAt),
    );
  });
}

const summaryOf = (row: repository.RosterEditRow) => {
  if (row.kind === "TEMPLATE") {
    const p = row.payload as unknown as TemplateEditPayload;
    return `Isi template ${p.templateName} → ${p.crewName.split(" · ")[1] ?? p.crewName}`;
  }
  if (row.kind === "CREW") {
    const p = row.payload as unknown as CrewEditPayload;
    return p.action === "join" ? `Pindah ke crew ${p.crewName}` : `Keluar dari crew ${p.crewName}`;
  }
  const n = (row.payload as unknown as CellEditPayload).cells.length;
  return row.kind === "IMPORT" ? `Import roster: ${n} hari` : `Ubah sel roster: ${n} hari`;
};

async function toDtos(
  ctx: RequestContext,
  rows: repository.RosterEditRow[],
): Promise<RosterEditDto[]> {
  const [people, approvals, extras] = await Promise.all([
    directory.employeesByIds([...new Set(rows.map((r) => r.employeeId))]),
    getApprovalViews(
      ctx.actor,
      "ROSTER_EDIT",
      rows.map((r) => r.id),
    ),
    rosterEditExtras(rows),
  ]);
  return rows.map((row) => {
    const person = people.get(row.employeeId);
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      employee: {
        id: row.employeeId,
        fullName: person?.fullName ?? "",
        employeeNumber: person?.employeeNumber ?? null,
      },
      summary: summaryOf(row),
      effectiveDate: toIso(row.effectiveDate),
      appliedFrom: row.appliedFrom ? toIso(row.appliedFrom) : null,
      reason: row.reason,
      preview: row.preview as unknown as RosterEditPreviewDay[],
      createdAt: row.createdAt.toISOString(),
      createdByMe: row.createdByAccountId === ctx.actor.accountId,
      approval: approvals.get(row.id) ?? null,
      ...(extras.get(row.id) as RosterEditExtras),
    };
  });
}

/** Detail satu pengajuan (deep link app); `backdated` hanya dihitung di sini. Tanpa hak → 404. */
export async function getRosterEdit(ctx: RequestContext, id: string): Promise<RosterEditDto> {
  const row = await repository.findRosterEdit(id);
  if (!row || !canViewRosterEdit(ctx.actor, row)) throw new NotFoundError();
  const [dto] = await toDtos(ctx, [row]);
  return { ...(dto as RosterEditDto), backdated: await backdatedOf(row) };
}

/** inbox = menunggu keputusan aktor; mine = diajukan aktor; all = semua di PT (SA / HR PT). */
export async function listRosterEdits(
  ctx: RequestContext,
  query: { scope: "inbox" | "mine" | "all"; companyId?: string | undefined },
): Promise<RosterEditDto[]> {
  if (query.scope === "inbox") {
    const actionable = await listActionable(ctx.actor, "ROSTER_EDIT", { includeOverride: true });
    const rows = await repository.listRosterEdits({
      id: { in: actionable.map((a) => a.subjectId) },
      status: "PENDING",
    });
    return toDtos(ctx, rows);
  }
  if (query.scope === "mine") {
    return toDtos(
      ctx,
      await repository.listRosterEdits({
        ...hiddenFilter(ctx.actor, "employeeId"),
        createdByAccountId: ctx.actor.accountId,
      }),
    );
  }
  if (!query.companyId || !policy.canManageRoster(ctx.actor, query.companyId))
    throw new ForbiddenError();
  return toDtos(
    ctx,
    await repository.listRosterEdits({
      ...hiddenFilter(ctx.actor, "employeeId"),
      companyId: query.companyId,
    }),
  );
}

/** Pengaju membatalkan pengajuannya yang masih menunggu. */
export async function cancelRosterEdit(ctx: RequestContext, id: string): Promise<RosterEditDto> {
  const row = await repository.findRosterEdit(id);
  if (!row || isHiddenEmployee(ctx.actor, row.employeeId)) throw new NotFoundError();
  if (row.createdByAccountId !== ctx.actor.accountId) throw new ForbiddenError();
  if (row.status !== "PENDING") throw new BusinessRuleError("Pengajuan ini sudah diputuskan.");
  await repository.withTransaction(async (tx) => {
    await cancelApprovalRequest(tx, "ROSTER_EDIT", id);
    await repository.updateRosterEdit(tx, id, { status: "CANCELLED", decidedAt: new Date() });
  });
  await writeAudit({
    actorAccountId: ctx.actor.accountId,
    action: "attendance.roster_edit.cancel",
    entityType: "attendance.roster_edit_request",
    entityId: id,
    before: { status: "PENDING" },
    after: { status: "CANCELLED" },
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
  });
  return (
    await toDtos(ctx, [(await repository.findRosterEdit(id)) as repository.RosterEditRow])
  )[0] as RosterEditDto;
}
