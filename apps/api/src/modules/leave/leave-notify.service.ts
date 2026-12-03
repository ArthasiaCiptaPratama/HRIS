import type { ApprovalSubject, TmNotificationTarget } from "@hris/shared";
import { pendingApprovers } from "../approval/index.ts";
import { notifyEmployees } from "../attendance/index.ts";
import { getEmployeeBriefs } from "../employee/index.ts";
import { listCompanyHrRecipients } from "../iam/index.ts";
import { notify } from "../notification/index.ts";

// Penerima notifikasi cuti/izin & lapor cepat (TM-D44/D45): atasan rantai yang sedang ditunggu + HR PT
// pengaju. In-app + FCM lewat `notify()` (MOB-D6); tanpa email; tanpa alasan/dokumen pribadi.
// Gagal kirim tidak pernah menggagalkan proses utama.

export interface LeaveNotice {
  type: string;
  title: string;
  body?: string;
  link?: string;
  /** Kunci anti-duplikat per penerima (`notify`). */
  dedupeKey?: string;
  target?: { type: TmNotificationTarget; id: string };
}

/** HR aktif PT pengaju. IAM-D3: pengaju Head Office tidak dikirim ke HR yang dibatasi. */
export async function notifyCompanyHr(
  companyId: string,
  subjectEmployeeId: string,
  notice: LeaveNotice,
  now = new Date(),
): Promise<number> {
  try {
    const brief = (await getEmployeeBriefs([subjectEmployeeId])).get(subjectEmployeeId);
    const recipients = await listCompanyHrRecipients(companyId, now, brief?.isHeadOffice ?? false);
    if (recipients.length === 0) return 0;
    const result = await notify({ ...notice, recipients, email: false }, now);
    return result.created;
  } catch {
    return 0;
  }
}

/** Karyawan tertentu (atasan rantai, pengaju) — akun aktif tertaut saja. */
export function notifyPeople(employeeIds: string[], notice: LeaveNotice, now = new Date()) {
  return notifyEmployees(
    [...new Set(employeeIds)].map((employeeId) => ({ employeeId, ...notice })),
    now,
  );
}

/**
 * Approver yang sedang ditunggu untuk satu pengajuan: atasan tingkat giliran (TIERED) / atasan snapshot,
 * ditambah HR PT bila langkah HR masih menunggu. Mengembalikan jumlah notifikasi yang dibuat.
 */
export async function notifyPendingApprovers(
  subjectType: ApprovalSubject,
  subjectId: string,
  requesterEmployeeId: string,
  notice: LeaveNotice,
  now = new Date(),
): Promise<number> {
  const pending = await pendingApprovers(subjectType, subjectId);
  if (pending?.status !== "PENDING") return 0;
  let created = 0;
  if (pending.supervisor) {
    created += await notifyPeople([pending.supervisor.employeeId], notice, now);
  }
  if (pending.hrPending) {
    created += await notifyCompanyHr(pending.companyId, requesterEmployeeId, notice, now);
  }
  return created;
}
