import { ROLE } from "@hris/shared";
import { type Actor, isHiddenEmployee, isInCompanyScope } from "../../core/access/index.ts";

// PLAN §5.2 (D-010, D-068, D-069): siapa boleh memutuskan langkah approval. Keputusan murni; data dari pemanggil.

export type StepKind = "MANAGER" | "HR";

/** Langkah yang dinilai. Bentuk string (`"MANAGER"`/`"HR"`) = langkah tidak berjenjang (level 0). */
export interface StepRef {
  kind: StepKind;
  /** TM-D47: 0 = tidak berjenjang (HR & mode PARALLEL/SINGLE); 1–3 = tingkat atasan mode TIERED. */
  level: number;
  /** TM-D48/D54: approver snapshot langkah MANAGER mode TIERED; null untuk langkah lain. */
  approverEmployeeId: string | null;
  decision?: string;
}

export interface ApprovalTarget {
  requesterEmployeeId: string;
  companyId: string;
  /**
   * Snapshot atasan saat pengajuan; null = tanpa atasan (atau atasan tanpa akun aktif, ORG-D9) → langkah
   * atasan diputus HR PT-nya / SUPER_ADMIN secara regular (EMP-D8 P2). Role akun atasan tidak disyaratkan.
   * Mode TIERED: approver tingkat terendah (tidak dipakai untuk hak memutus; lihat `steps`).
   */
  managerEmployeeId: string | null;
  /** TM-D24: akun yang mengajukan atas nama karyawan (HR) — diperlakukan sebagai pengaju. */
  submittedByAccountId?: string | null;
  /** TM-D46–D48: TIERED = tingkat atasan berurutan + HR paralel. Tanpa nilai = jalur lama. */
  mode?: "PARALLEL" | "SINGLE" | "TIERED";
  /** Wajib untuk mode TIERED (giliran tingkat dihitung dari sini); tanpa langkah → ditolak (fail closed). */
  steps?: readonly StepRef[];
}

/** regular = pemutus langkah itu; override = mengambil alih (alasan wajib, diaudit); null = tidak berhak. */
export type StepRight = "regular" | "override" | null;

const isSelfRequest = (actor: Actor, target: ApprovalTarget) =>
  (actor.employeeId !== null && actor.employeeId === target.requesterEmployeeId) ||
  (target.submittedByAccountId != null && actor.accountId === target.submittedByAccountId);
const isHrInScope = (actor: Actor, target: ApprovalTarget) =>
  actor.role === ROLE.HR_ADMIN &&
  isInCompanyScope(actor, { companyId: target.companyId, employeeId: target.requesterEmployeeId });

const toRef = (step: StepKind | StepRef): StepRef =>
  typeof step === "string" ? { kind: step, level: 0, approverEmployeeId: null } : step;

/** Tingkat atasan yang sedang mendapat giliran (terendah yang masih menunggu); null = tidak ada. */
function currentTieredLevel(steps: readonly StepRef[]): number | null {
  let current: number | null = null;
  for (const s of steps) {
    if (s.kind !== "MANAGER" || s.decision !== "PENDING" || s.level < 1) continue;
    if (current === null || s.level < current) current = s.level;
  }
  return current;
}

export function stepRight(
  actor: Actor,
  target: ApprovalTarget,
  step: StepKind | StepRef,
): StepRight {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.requesterEmployeeId)) return null;
  // Tidak pernah memutuskan pengajuan sendiri (termasuk SA/HR yang mengajukan).
  if (isSelfRequest(actor, target)) return null;
  const ref = toRef(step);
  const isSa = actor.role === ROLE.SUPER_ADMIN;
  if (ref.kind === "MANAGER" && target.mode === "TIERED") {
    // TM-D48: tingkat berurutan; approver snapshot (TM-D54), tanpa aturan "tanpa atasan" EMP-D9.
    if (!target.steps || ref.level < 1) return null;
    if (
      ref.approverEmployeeId !== null &&
      actor.employeeId === ref.approverEmployeeId &&
      currentTieredLevel(target.steps) === ref.level
    ) {
      return "regular";
    }
    // TM-D53/D60: SA / HR PT-nya mengambil alih (menutup semua tingkat yang menunggu sekaligus).
    if (isSa || isHrInScope(actor, target)) return "override";
    return null;
  }
  if (ref.kind === "MANAGER") {
    if (target.managerEmployeeId !== null && actor.employeeId === target.managerEmployeeId) {
      return "regular";
    }
    // EMP-D8 P2: tanpa atasan → HR PT-nya / SA menjadi pemutus regular.
    if (target.managerEmployeeId === null && (isSa || isHrInScope(actor, target))) return "regular";
    // Atasan berhalangan → HR (PT-nya) atau SA mengambil alih dengan alasan.
    if (isSa || isHrInScope(actor, target)) return "override";
    return null;
  }
  // Langkah HR: HR_ADMIN PT pengaju (pengaju HR → HR lain, karena pengajuan sendiri ditolak di atas).
  if (isHrInScope(actor, target)) return "regular";
  // SA mengambil alih langkah HR (mis. tidak ada HR lain di PT itu).
  if (isSa) return "override";
  return null;
}

/** Melihat permintaan: pengaju, atasan snapshot, approver tingkat mana pun (TIERED), HR PT-nya, SA. */
export function canViewApproval(actor: Actor, target: ApprovalTarget): boolean {
  // IAM-D3: berlaku juga saat aktor adalah pemilik/atasan.
  if (isHiddenEmployee(actor, target.requesterEmployeeId)) return false;
  if (isSelfRequest(actor, target)) return true;
  if (actor.role === ROLE.SUPER_ADMIN) return true;
  if (target.managerEmployeeId !== null && actor.employeeId === target.managerEmployeeId)
    return true;
  // TM-D48: approver tingkat 2–3 boleh melihat sebelum gilirannya.
  if (
    actor.employeeId !== null &&
    target.steps?.some((s) => s.approverEmployeeId === actor.employeeId)
  ) {
    return true;
  }
  return isHrInScope(actor, target);
}
