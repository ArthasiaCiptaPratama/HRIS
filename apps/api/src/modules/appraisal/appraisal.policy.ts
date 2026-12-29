import {
  APPRAISAL_TRANSITIONS,
  type AppraisalEventAction,
  type AppraisalStatus,
  ROLE,
} from "@hris/shared";
import { type Actor, isHiddenEmployee, isInCompanyScope } from "../../core/access/index.ts";

// Rancangan PK §6 (keputusan akses murni; data target dari pemanggil). Penilai/Superior = snapshot
// `appraiserId`/`superiorId` (bukan role, bukan atasan sekarang). PK-OD12 a: HR_ADMIN tanpa grant.
// PK-OD18 a: Superior tidak melihat selama AWAITING_APPRAISER. PK-OD19 a: HR_PERSONNEL tanpa hak HR,
// tetapi tetap punya hak karyawan biasa lewat snapshot (pemilik/Penilai/Superior).

export interface AppraisalTarget {
  /** Snapshot PT saat penilaian dibuat (PK-OD5 a); cakupan HR memakai nilai ini. */
  companyId: string;
  employeeId: string;
  appraiserId: string | null;
  superiorId: string | null;
  status: AppraisalStatus;
}

export type AppraisalAction =
  | "update"
  | "editScores"
  | "send"
  | "submit"
  | "approve"
  | "reject"
  | "reopen"
  | "reassignAppraiser"
  | "reassignSuperior"
  | "delete"
  | "pdf";

export type AppraisalActions = Record<AppraisalAction, boolean>;

/** ok · not_found → 404 · forbidden → 403 (terlihat, bukan pelakunya) · invalid_state → 422. */
export type AppraisalDecision = "ok" | "not_found" | "forbidden" | "invalid_state";

export const APPRAISAL_HR_PATCH_FIELDS = [
  "templateCode",
  "periodYear",
  "periodSemester",
  "appraiserId",
  "superiorId",
] as const;
export const APPRAISAL_APPRAISER_PATCH_FIELDS = ["scores", "notes", "developmentAreas"] as const;

type Performer = "hr" | "appraiser" | "superior" | "viewer";

const fromStatuses = (action: AppraisalEventAction): readonly AppraisalStatus[] =>
  APPRAISAL_TRANSITIONS[action].flatMap((t) => (t.fromStatus ? [t.fromStatus] : []));

const ACTION_RULES: Record<
  AppraisalAction,
  { performer: Performer; statuses: readonly AppraisalStatus[] }
> = {
  update: { performer: "hr", statuses: ["DRAFT"] },
  editScores: { performer: "appraiser", statuses: ["AWAITING_APPRAISER"] },
  send: { performer: "hr", statuses: fromStatuses("SEND_TO_APPRAISER") },
  submit: { performer: "appraiser", statuses: fromStatuses("SUBMIT") },
  approve: { performer: "superior", statuses: fromStatuses("APPROVE") },
  reject: { performer: "superior", statuses: fromStatuses("REJECT") },
  reopen: { performer: "hr", statuses: fromStatuses("REOPEN") },
  reassignAppraiser: { performer: "hr", statuses: fromStatuses("REASSIGN_APPRAISER") },
  reassignSuperior: { performer: "hr", statuses: fromStatuses("REASSIGN_SUPERIOR") },
  delete: { performer: "hr", statuses: fromStatuses("DELETE") },
  pdf: { performer: "viewer", statuses: ["APPROVED"] },
};

const APPRAISER_VISIBLE: readonly AppraisalStatus[] = [
  "AWAITING_APPRAISER",
  "AWAITING_SUPERIOR",
  "APPROVED",
];
const SUPERIOR_VISIBLE: readonly AppraisalStatus[] = ["AWAITING_SUPERIOR", "APPROVED"];
const OWNER_VISIBLE: readonly AppraisalStatus[] = ["APPROVED"];

const isOwner = (actor: Actor, t: Pick<AppraisalTarget, "employeeId">): boolean =>
  actor.employeeId !== null && actor.employeeId === t.employeeId;

/** SA, atau HR_ADMIN dengan PT (snapshot) dalam cakupan dan karyawan tidak tersembunyi (IAM-D3). */
export function isAppraisalHr(
  actor: Actor,
  t: Pick<AppraisalTarget, "companyId" | "employeeId">,
): boolean {
  if (actor.role === ROLE.SUPER_ADMIN) return !isHiddenEmployee(actor, t.employeeId);
  return actor.role === ROLE.HR_ADMIN && isInCompanyScope(actor, t);
}

/** `actor.employeeId` sama dengan snapshot Penilai (role apa pun). */
export function isAppraiser(actor: Actor, t: Pick<AppraisalTarget, "appraiserId">): boolean {
  return actor.employeeId !== null && actor.employeeId === t.appraiserId;
}

/** `actor.employeeId` sama dengan snapshot Superior (role apa pun). */
export function isSuperior(actor: Actor, t: Pick<AppraisalTarget, "superiorId">): boolean {
  return actor.employeeId !== null && actor.employeeId === t.superiorId;
}

/** Peran aktor yang berlaku pada rekaman ini, di status sekarang. Penilaian diri sendiri = hak karyawan saja. */
function rolesOn(actor: Actor, t: AppraisalTarget) {
  const none = { hr: false, appraiser: false, superior: false, owner: false };
  // IAM-D3: berlaku juga saat aktor adalah Penilai/Superior/pemilik.
  if (isHiddenEmployee(actor, t.employeeId)) return none;
  if (isOwner(actor, t)) return { ...none, owner: OWNER_VISIBLE.includes(t.status) };
  return {
    hr: isAppraisalHr(actor, t),
    appraiser: isAppraiser(actor, t) && APPRAISER_VISIBLE.includes(t.status),
    superior: isSuperior(actor, t) && SUPERIOR_VISIBLE.includes(t.status),
    owner: false,
  };
}

/** GET detail/daftar. false → 404. */
export function canViewAppraisal(actor: Actor, t: AppraisalTarget): boolean {
  const r = rolesOn(actor, t);
  return r.hr || r.appraiser || r.superior || r.owner;
}

/** GET events: seperti lihat, kecuali karyawan pemilik (404). */
export function canViewAppraisalEvents(actor: Actor, t: AppraisalTarget): boolean {
  const r = rolesOn(actor, t);
  return r.hr || r.appraiser || r.superior;
}

/** PDF: siapa pun yang melihat, hanya `APPROVED` (status lain → 422 lewat `checkAppraisalAction`). */
export function canViewAppraisalPdf(actor: Actor, t: AppraisalTarget): boolean {
  return checkAppraisalAction(actor, t, "pdf") === "ok";
}

/**
 * Keputusan satu aksi: tidak terlihat → not_found; terlihat tetapi bukan pelakunya → forbidden; pelaku
 * benar tetapi status tidak cocok (`APPRAISAL_TRANSITIONS`) → invalid_state. Alasan wajib (hapus di
 * AWAITING_APPRAISER, reopen, reassign, reject) dan aturan orang dicek di service.
 */
export function checkAppraisalAction(
  actor: Actor,
  t: AppraisalTarget,
  action: AppraisalAction,
): AppraisalDecision {
  if (!canViewAppraisal(actor, t)) return "not_found";
  const rule = ACTION_RULES[action];
  if (rule.performer !== "viewer" && !isPerformer(actor, t, rule.performer)) return "forbidden";
  return rule.statuses.includes(t.status) ? "ok" : "invalid_state";
}

/**
 * Pelaku menurut identitas (bukan status), dipanggil hanya setelah rekaman terlihat: HR_ADMIN yang juga
 * Superior melihat AWAITING_APPRAISER lewat hak HR, lalu approve → 422 (pelaku benar, status salah), bukan
 * 403. Superior yang hanya punya snapshot sudah berhenti di 404 (PK-OD18 a).
 */
function isPerformer(actor: Actor, t: AppraisalTarget, performer: Exclude<Performer, "viewer">) {
  if (performer === "hr") return rolesOn(actor, t).hr;
  if (isOwner(actor, t)) return false;
  return performer === "appraiser" ? isAppraiser(actor, t) : isSuperior(actor, t);
}

/** Isi `can` di respons detail. */
export function appraisalActions(actor: Actor, t: AppraisalTarget): AppraisalActions {
  const can = {} as AppraisalActions;
  for (const action of Object.keys(ACTION_RULES) as AppraisalAction[]) {
    can[action] = checkAppraisalAction(actor, t, action) === "ok";
  }
  return can;
}

/**
 * §2.3: field PATCH yang boleh untuk (aktor, status). `null` = aktor tidak melihat rekaman atau hanya
 * sebagai karyawan pemilik (PATCH → 404). Daftar kosong = terlihat, tetapi tidak ada field yang boleh.
 */
export function patchableFields(actor: Actor, t: AppraisalTarget): readonly string[] | null {
  const r = rolesOn(actor, t);
  if (!r.hr && !r.appraiser && !r.superior) return null;
  const fields: string[] = [];
  if (r.hr && t.status === "DRAFT") fields.push(...APPRAISAL_HR_PATCH_FIELDS);
  if (r.appraiser && t.status === "AWAITING_APPRAISER") {
    fields.push(...APPRAISAL_APPRAISER_PATCH_FIELDS);
  }
  return fields;
}

/** Field yang memang bisa diubah seseorang di status ini (dipakai membedakan 403 dari 422). */
function fieldsOpenAt(status: AppraisalStatus): readonly string[] {
  if (status === "DRAFT") return APPRAISAL_HR_PATCH_FIELDS;
  if (status === "AWAITING_APPRAISER") return APPRAISAL_APPRAISER_PATCH_FIELDS;
  return [];
}

/**
 * Keputusan PATCH untuk key body yang dikirim (field tak dikenal sudah 400 di skema). Field milik pelaku
 * lain di status ini → forbidden (mis. HR mengirim skor saat Menunggu Penilai, §6.2 #10); field yang
 * terkunci di status ini → invalid_state (§2.3, §6.2 #15/#16/#22).
 */
export function checkAppraisalPatch(
  actor: Actor,
  t: AppraisalTarget,
  fields: readonly string[],
): AppraisalDecision {
  const allowed = patchableFields(actor, t);
  if (allowed === null) return "not_found";
  const open = fieldsOpenAt(t.status);
  // §2.3: tanpa field yang boleh di status ini, body kosong pun 422.
  let decision: AppraisalDecision = allowed.length === 0 ? "invalid_state" : "ok";
  for (const field of fields) {
    if (allowed.includes(field)) continue;
    if (open.includes(field)) return "forbidden";
    decision = "invalid_state";
  }
  return decision;
}

export interface AppraisalPeople {
  employeeId: string;
  appraiserId: string | null;
  superiorId: string | null;
}

export interface AppraisalPeopleOptions {
  /** Isi `actor.employeeId` saat membuat atau membuka ulang (aktor ≠ karyawan yang dinilai, T0/T5). */
  actorEmployeeId?: string | null;
}

/**
 * §2.4 butir 4–5 + PK-OD25 a + N3: pesan 422 atau null. Cek orang aktif & akun aktif tetap di service
 * (butuh DB). Penilai/superior kosong (draf) tidak dianggap pelanggaran.
 */
export function appraisalPeopleViolation(
  people: AppraisalPeople,
  options: AppraisalPeopleOptions = {},
): string | null {
  const { employeeId, appraiserId, superiorId } = people;
  if (options.actorEmployeeId && options.actorEmployeeId === employeeId) {
    return "Anda tidak bisa mengelola penilaian kinerja Anda sendiri.";
  }
  if (appraiserId !== null && appraiserId === employeeId) {
    return "Penilai tidak boleh karyawan yang dinilai.";
  }
  if (superiorId !== null && superiorId === employeeId) {
    return "Superior tidak boleh karyawan yang dinilai.";
  }
  if (appraiserId !== null && appraiserId === superiorId) {
    return "Penilai dan superior harus orang yang berbeda.";
  }
  return null;
}

/** Orang yang ditunjuk aktor lewat body. `undefined` = tidak ditunjuk (tidak dikirim atau tidak berubah). */
export type AppraisalAssignment = {
  [K in "appraiserId" | "superiorId"]?: string | null | undefined;
};

/**
 * N3 (konsisten di buat, PATCH draf, override draf massal, dan reassign): HR/SA tidak boleh menunjuk dirinya
 * sendiri sebagai penilai/superior. Hanya untuk penunjukan eksplisit; penilai/superior bawaan dari struktur
 * atasan yang kebetulan aktor tidak ditolak, supaya draf massal satu PT tidak gagal seluruhnya.
 */
export function appraisalSelfAssignViolation(
  actorEmployeeId: string | null,
  assigned: AppraisalAssignment,
): string | null {
  if (actorEmployeeId === null) return null;
  if (assigned.appraiserId === actorEmployeeId) {
    return "Anda tidak bisa menunjuk diri sendiri sebagai penilai.";
  }
  if (assigned.superiorId === actorEmployeeId) {
    return "Anda tidak bisa menunjuk diri sendiri sebagai superior.";
  }
  return null;
}

/**
 * Validasi `POST /:id/reassign` (T6): aturan orang §2.4 atas susunan orang SETELAH diganti + N3. Semua
 * argumen wajib supaya jalur reassign tidak bisa melewatkan N3. `assigned` = hanya peran yang diganti.
 */
export function appraisalReassignViolation(
  next: AppraisalPeople,
  actorEmployeeId: string | null,
  assigned: AppraisalAssignment,
): string | null {
  return appraisalPeopleViolation(next) ?? appraisalSelfAssignViolation(actorEmployeeId, assigned);
}

export type AppraisalListScopeParam = "hr" | "appraiser" | "superior" | "self";

/** `excludedEmployeeIds`: karyawan tersembunyi (IAM-D3) dan, untuk scope hr, penilaian aktor sendiri. */
export type AppraisalListScope =
  | { kind: "all"; excludedEmployeeIds: string[] }
  | { kind: "companies"; companyIds: string[]; excludedEmployeeIds: string[] }
  | {
      kind: "appraiser" | "superior" | "self";
      employeeId: string;
      statuses: AppraisalStatus[];
      excludedEmployeeIds: string[];
    }
  | { kind: "empty" };

/** Tidak pernah muncul di daftar maupun rekap HR: karyawan tersembunyi (IAM-D3) dan aktor sendiri. */
const hrExcludedEmployeeIds = (actor: Actor): string[] => [
  ...(actor.hiddenEmployeeIds ?? []),
  ...(actor.employeeId ? [actor.employeeId] : []),
];

/**
 * §5.2: cakupan `GET /appraisals`. `null` → 403 (scope=hr oleh role lain, atau HR_ADMIN tanpa PT).
 * Bawaan: SA/HR_ADMIN → hr, lainnya → self. Scope non-hr tanpa `employeeId` → kosong.
 */
export function appraisalListScope(
  actor: Actor,
  scope: AppraisalListScopeParam | undefined,
): AppraisalListScope | null {
  const isHr = actor.role === ROLE.SUPER_ADMIN || actor.role === ROLE.HR_ADMIN;
  const resolved = scope ?? (isHr ? "hr" : "self");
  if (resolved === "hr") {
    if (!isHr) return null;
    const excludedEmployeeIds = hrExcludedEmployeeIds(actor);
    if (actor.companyIds === null) return { kind: "all", excludedEmployeeIds };
    if (actor.companyIds.size === 0) return null;
    return { kind: "companies", companyIds: [...actor.companyIds], excludedEmployeeIds };
  }
  if (!actor.employeeId) return { kind: "empty" };
  const statuses =
    resolved === "appraiser"
      ? APPRAISER_VISIBLE
      : resolved === "superior"
        ? SUPERIOR_VISIBLE
        : OWNER_VISIBLE;
  return {
    kind: resolved,
    employeeId: actor.employeeId,
    statuses: [...statuses],
    excludedEmployeeIds: [...(actor.hiddenEmployeeIds ?? [])],
  };
}

/** `GET /appraisal-templates`: semua akun yang login. */
export function canViewAppraisalTemplates(_actor: Actor): boolean {
  return true;
}

export type AppraisalRecapAccess =
  | { decision: "ok"; excludedEmployeeIds: string[] }
  | { decision: "not_found" | "forbidden" };

/**
 * Rekap & ekspor per PT: SA/HR_ADMIN PT dalam cakupan; PT lain 404; role lain 403. `excludedEmployeeIds`
 * dibuang dari baris & agregat dan sama dengan daftar `scope=hr`: karyawan tersembunyi (IAM-D3, §11) dan
 * aktor sendiri (nilainya sendiri tidak boleh terbaca sebelum disetujui, PK-D10).
 */
export function canViewAppraisalRecap(actor: Actor, companyId: string): AppraisalRecapAccess {
  if (actor.role !== ROLE.SUPER_ADMIN && actor.role !== ROLE.HR_ADMIN) {
    return { decision: "forbidden" };
  }
  if (!isInCompanyScope(actor, { companyId, employeeId: null })) return { decision: "not_found" };
  return { decision: "ok", excludedEmployeeIds: hrExcludedEmployeeIds(actor) };
}
