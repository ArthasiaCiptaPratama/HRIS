import { writeAudit } from "../../core/audit.ts";
import type { Logger } from "../../core/logger.ts";
import {
  EMPLOYEE_DOCUMENT_BUCKET,
  EMPLOYEE_PHOTO_BUCKET,
  type StorageAdmin,
} from "../../core/storage.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import {
  listOnboardingReviewers,
  purgeAccountOfEmployee,
  retireUnusedEmployeeAccount,
} from "../iam/index.ts";
import { forgetRecipient, notify } from "../notification/index.ts";
import * as employeeRepo from "./employee.repository.ts";
import * as repo from "./onboarding.repository.ts";
import * as linkRepo from "./onboarding-link.repository.ts";
import { LINK_REGISTRATION_TTL_DAYS } from "./onboarding-link.service.ts";
import { CANCELLED_RETENTION_DAYS } from "./onboarding-review.service.ts";

// D-045 d (design §11): cron harian `onboarding-maintenance` — hapus permanen calon batal > 30 hari,
// pengingat undangan > 14 hari ke HR/SA, dan (di app.ts) sisa antrean undangan.

export interface MaintenanceDeps {
  authAdmin: AuthAdmin;
  storage: StorageAdmin;
  /** Domain alamat anonim user Auth yang datanya dihapus (LOGIN_EMAIL_DOMAIN atau bawaan). */
  anonymousDomain: string;
  logger: Logger;
}

export const INVITE_REMINDER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_PER_RUN = 50;

type EmployeeTx = Parameters<Parameters<typeof employeeRepo.withTransaction>[0]>[0];
type AccountRemoval = (
  employeeId: string,
  deps: { authAdmin: AuthAdmin; anonymousDomain: string },
  tx: EmployeeTx,
) => Promise<{ accountId: string; emails: string[] } | null>;
interface PurgeRow {
  id: string;
  photoPath: string | null;
  documents: { storagePath: string }[];
}

/** Hapus permanen calon Dibatalkan > 30 hari: data karyawan (CASCADE), akun, notifikasi, file. */
export async function purgeCancelledCandidates(deps: MaintenanceDeps, now = new Date()) {
  const cutoff = new Date(now.getTime() - CANCELLED_RETENTION_DAYS * DAY_MS);
  const rows = await repo.findCancelledBefore(cutoff, PURGE_PER_RUN);
  return purgeCandidates(rows, deps, purgeAccountOfEmployee, () => ({
    reason: "cancelled_retention",
    days: CANCELLED_RETENTION_DAYS,
  }));
}

/**
 * ONB-D11: pendaftar link yang tidak aktivasi dalam 7 hari dihapus permanen (data, akun, file; user Auth
 * buatan undangan di-ban + email anonim, ONB-D1) dan kuota link dikembalikan.
 */
export async function purgeStaleLinkRegistrations(deps: MaintenanceDeps, now = new Date()) {
  const cutoff = new Date(now.getTime() - LINK_REGISTRATION_TTL_DAYS * DAY_MS);
  const rows = await linkRepo.findStaleLinkRegistrations(cutoff, PURGE_PER_RUN);
  const result = await purgeCandidates(
    rows,
    deps,
    retireUnusedEmployeeAccount,
    async (row, tx) => {
      await linkRepo.addRegistration(tx, row.onboardingLinkId as string, -1);
      return { reason: "link_not_activated", days: LINK_REGISTRATION_TTL_DAYS };
    },
    async (row, tx) => {
      // Antre serentak dengan kirim ulang (queueResend).
      await employeeRepo.lockEmployee(tx, row.id);
      return linkRepo.isStaleLinkRegistration(tx, row.id, cutoff);
    },
  );
  // Catatan rate limit rute publik hanya perlu jendela 1 jam.
  const hits = await linkRepo.deleteHitsBefore(new Date(now.getTime() - DAY_MS));
  return { ...result, hitsDeleted: hits.count };
}

async function purgeCandidates<R extends PurgeRow>(
  rows: R[],
  deps: MaintenanceDeps,
  removeAccount: AccountRemoval,
  /** Langkah tambahan di transaksi yang sama → isi audit (tanpa data pribadi). */
  finish: (row: R, tx: EmployeeTx) => Record<string, unknown> | Promise<Record<string, unknown>>,
  /** Dicek ulang di dalam transaksi; false = dilewati. */
  stillEligible?: (row: R, tx: EmployeeTx) => Promise<boolean>,
) {
  let purged = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const account = await employeeRepo.withTransaction(async (tx) => {
        if (stillEligible && !(await stillEligible(row, tx))) return "skipped" as const;
        const removed = await removeAccount(
          row.id,
          { authAdmin: deps.authAdmin, anonymousDomain: deps.anonymousDomain },
          tx,
        );
        const after = await finish(row, tx);
        await repo.deleteEmployee(tx, row.id);
        // Audit tanpa data pribadi; id tetap untuk jejak (data sudah tidak ada).
        await writeAudit(
          {
            actorAccountId: null,
            requestId: null,
            ip: null,
            entityType: "employee.employee",
            entityId: row.id,
            action: "employee.onboarding.purge",
            after,
          },
          tx,
        );
        return removed;
      });
      if (account === "skipped") continue;
      purged += 1;
      if (account) await forgetRecipient(account.accountId, account.emails);
      // File terakhir: gagal hapus file tidak membatalkan penghapusan data (dicatat di log).
      const documents = row.documents.map((d) => d.storagePath);
      try {
        if (documents.length > 0)
          await deps.storage.removeObjects(EMPLOYEE_DOCUMENT_BUCKET, documents);
        if (row.photoPath) await deps.storage.removeObjects(EMPLOYEE_PHOTO_BUCKET, [row.photoPath]);
      } catch (error) {
        deps.logger.warn("onboarding purge: storage cleanup failed", {
          employeeId: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } catch (error) {
      failed += 1;
      deps.logger.error("onboarding purge failed", {
        employeeId: row.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { purged, failed };
}

/** Pengingat SEKALI per calon: masih Diundang > 14 hari sejak undangan terkirim. */
export async function remindStaleInvitations(now = new Date()) {
  const cutoff = new Date(now.getTime() - INVITE_REMINDER_DAYS * DAY_MS);
  const rows = await repo.findStaleInvited(cutoff, 200);
  let created = 0;
  for (const row of rows) {
    const reviewers = await listOnboardingReviewers(
      row.companyId,
      now,
      row.workLocation?.isHeadOffice ?? false,
    );
    const result = await notify(
      {
        recipients: reviewers,
        type: "employee.onboarding_invite_stale",
        title: "Undangan aktivasi belum dipakai",
        body: `${row.fullName} (${row.employeeNumber ?? "NIP belum ada"}) belum mengaktifkan akun lebih dari ${INVITE_REMINDER_DAYS} hari. Kirim ulang undangan atau hubungi calon.`,
        link: "/penerimaan",
        dedupeKey: `onboarding-invite-stale:${row.id}`,
        email: true,
      },
      now,
    );
    created += result.created;
  }
  return { stale: rows.length, notified: created };
}
