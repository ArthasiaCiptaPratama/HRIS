import {
  type OnboardingDecisionBody,
  onboardingCompleteness,
  onboardingDecisionSchema,
  onboardingGroupOf,
  REVIEW_SECTION_LABELS,
  type ReviewSection,
  suggestEmployeeNumbers,
} from "@hris/shared";
import { type Actor, isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import { UNCONFIGURED_STORAGE } from "../../core/storage.ts";
import type { AuthAdmin } from "../../core/supabase-admin.ts";
import {
  applyNikLogin,
  deactivateAccountOfEmployee,
  getAccountSummaries,
  getEmployeeAccountStates,
  reactivateAccountOfEmployee,
} from "../iam/index.ts";
import { notify } from "../notification/index.ts";
import { getMasterLookup, positionAllowedForCompany } from "../organization/index.ts";
import * as policy from "./employee.policy.ts";
import * as employeeRepo from "./employee.repository.ts";
import { assertWorkLocationScope, todayInJakarta } from "./employee.service.ts";
import { diffScalars, recordFieldChanges } from "./field-change.ts";
import { initialEffectiveFrom, writeInitialHomebase } from "./homebase-history.ts";
import * as repo from "./onboarding.repository.ts";
import type { OnboardingContext } from "./onboarding.service.ts";
import { saveWithFreshNumber } from "./onboarding-invite-retry.ts";
import * as wizardRepo from "./onboarding-wizard.repository.ts";
import {
  describeOnboarding,
  groupOf,
  isLinkCandidate,
  isUniqueViolation,
  snapshotOf,
} from "./onboarding-wizard.service.ts";

// D-045 c / D-047 (design §8): review isian onboarding oleh SA, atau HR_ADMIN ber-grant
// `employee.onboarding.review` di PT calon. Reviewer tidak mengedit isian calon — kecuali PTKP & data kerja.

export interface ReviewDeps {
  authAdmin: AuthAdmin;
  storage?: StorageAdmin | undefined;
  /** D-048: domain alamat login NIK (kosong = login NIK nonaktif di lingkungan ini). */
  loginEmailDomain?: string | undefined;
}

type Row = wizardRepo.SelfRow;
type ReviewMode = "candidate" | "completion";

function auditBase(ctx: OnboardingContext, employeeId: string) {
  return {
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
    entityType: "employee.employee",
    entityId: employeeId,
  };
}

/** Calon (belum APPROVED) atau karyawan existing yang diminta melengkapi data. */
function reviewModeOf(row: Row): ReviewMode | null {
  if (row.onboardingStatus !== "APPROVED") return "candidate";
  return row.completionRequired ? "completion" : null;
}

/** Menunggu keputusan: calon berstatus Menunggu review, atau kiriman karyawan existing. */
function awaitingDecision(row: Row, mode: ReviewMode | null) {
  if (mode === "candidate") return row.onboardingStatus === "SUBMITTED";
  return mode === "completion" && row.completionSubmittedAt !== null;
}

const NOT_AWAITING = "Data belum dikirim untuk direview atau sudah diputuskan.";

async function loadForReview(ctx: OnboardingContext, employeeId: string) {
  const row = await wizardRepo.loadSelf(employeeId);
  const mode = row ? reviewModeOf(row) : null;
  // Di luar cakupan / bukan objek onboarding → 404 (tidak membocorkan keberadaan, D-040).
  if (
    !row ||
    !mode ||
    !policy.canReviewOnboarding(ctx.actor, { companyId: row.companyId, employeeId: row.id })
  ) {
    throw new NotFoundError("Data onboarding tidak ditemukan.");
  }
  // Tidak boleh me-review data miliknya sendiri (PLAN §4.5.1).
  if (ctx.actor.employeeId === row.id) throw new ForbiddenError();
  return { row, mode };
}

// ── Detail review ──────────────────────────────────────────────────────────────────────────────

export async function getReview(ctx: OnboardingContext, employeeId: string, deps: ReviewDeps) {
  const { row, mode } = await loadForReview(ctx, employeeId);
  const [view, reviewers] = await Promise.all([
    describeOnboarding(row, deps.storage ?? UNCONFIGURED_STORAGE, null, { stage: "approve" }),
    getAccountSummaries([...new Set(row.onboardingReviews.map((r) => r.reviewerAccountId))]),
  ]);
  // Membuka halaman review = akses data sensitif (design §8, PLAN §4.2) → audit tanpa nilai.
  await writeAudit({ ...auditBase(ctx, row.id), action: "employee.onboarding.review.read" });
  return {
    ...view,
    // Tampilan wizard untuk pemilik; untuk reviewer selalu baca saja.
    editable: false,
    reviewMode: mode,
    employeeNumber: row.employeeNumber,
    personalEmail: row.personalEmail,
    work: {
      companyId: row.companyId,
      employmentStatusId: row.employmentStatusId,
      positionId: row.positionId,
      workLocationId: row.workLocationId,
      gradeId: row.gradeId,
      managerId: row.managerId,
      joinDate: row.joinDate.toISOString().slice(0, 10),
      contractEndDate: row.contractEndDate?.toISOString().slice(0, 10) ?? null,
    },
    link: row.onboardingLink,
    ptkpStatus: row.personal?.ptkpStatus ?? null,
    canDecide: awaitingDecision(row, mode),
    reviews: row.onboardingReviews.map((r) => ({
      id: r.id,
      decision: r.decision,
      completion: r.completion,
      sectionNotes: (r.sectionNotes ?? null) as Partial<Record<ReviewSection, string>> | null,
      reason: r.reason,
      decidedAt: r.decidedAt.toISOString(),
      reviewerEmail: reviewers.get(r.reviewerAccountId)?.email ?? null,
    })),
  };
}
export type OnboardingReviewDto = Awaited<ReturnType<typeof getReview>>;

// ── Keputusan ──────────────────────────────────────────────────────────────────────────────────

type WorkCorrection = NonNullable<
  Extract<OnboardingDecisionBody, { decision: "APPROVED" }>["work"]
>;

/** Koreksi data kerja wajib merujuk master data aktif; atasan = karyawan aktif (ORG-D9). */
async function assertWorkRefs(actor: Actor, work: WorkCorrection, row: Row) {
  const lookup = await getMasterLookup();
  const live = <T extends { deleted: boolean }>(map: Map<string, T>, id?: string | null) =>
    !id || (map.has(id) && !map.get(id)?.deleted);
  assertWorkLocationScope(actor, lookup, work.workLocationId);
  const issues: { path: string; message: string }[] = [];
  if (!live(lookup.statuses, work.employmentStatusId))
    issues.push({ path: "work.employmentStatusId", message: "Status kepegawaian tidak valid." });
  if (!live(lookup.positions, work.positionId))
    issues.push({ path: "work.positionId", message: "Jabatan tidak valid." });
  // D-052: koreksi jabatan saat Setujui tetap jabatan PT calon (dialog hanya menawarkan itu).
  else if (work.positionId && !positionAllowedForCompany(lookup, work.positionId, row.companyId))
    issues.push({ path: "work.positionId", message: "Jabatan ini milik unit perusahaan lain." });
  if (!live(lookup.locations, work.workLocationId))
    issues.push({ path: "work.workLocationId", message: "Lokasi kerja tidak valid." });
  if (!live(lookup.grades, work.gradeId))
    issues.push({ path: "work.gradeId", message: "Grade tidak valid." });
  if (!live(lookup.homebases, work.homebaseId))
    issues.push({ path: "work.homebaseId", message: "Homebase tidak valid." });
  if (work.managerId) {
    const [manager] = await employeeRepo.findManyByIds([work.managerId]);
    const valid =
      !isHiddenEmployee(actor, work.managerId) &&
      manager?.isActive &&
      manager.onboardingStatus === "APPROVED" &&
      manager.id !== row.id;
    if (!valid)
      issues.push({
        path: "work.managerId",
        message: "Atasan harus karyawan aktif.",
      });
  }
  if (issues.length > 0) throw new BusinessRuleError("Data kerja tidak valid.", issues);
}

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export async function decide(
  ctx: OnboardingContext,
  employeeId: string,
  body: unknown,
  deps: ReviewDeps,
  now = new Date(),
) {
  const parsed = onboardingDecisionSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        code: issue.code,
        message: issue.message,
      })),
    );
  }
  const input = parsed.data;
  const { row, mode } = await loadForReview(ctx, employeeId);
  if (!awaitingDecision(row, mode)) {
    throw new BusinessRuleError(NOT_AWAITING);
  }
  const completion = mode === "completion";
  // Nilai akhir bila disetujui: koreksi HR, selain itu data calon.
  const correction = input.decision === "APPROVED" ? input.work : undefined;
  const finalJoin = correction?.joinDate ?? row.joinDate.toISOString().slice(0, 10);
  const finalContractEnd =
    correction?.contractEndDate === undefined
      ? (row.contractEndDate?.toISOString().slice(0, 10) ?? null)
      : correction.contractEndDate;
  if (input.decision === "CANCELLED" && completion) {
    throw new BusinessRuleError(
      "Karyawan terdaftar tidak bisa dibatalkan dari sini; gunakan Nonaktifkan karyawan.",
    );
  }
  if (input.decision === "APPROVED") {
    if (input.work && completion) {
      throw new BusinessRuleError(
        "Data kerja karyawan terdaftar diubah lewat menu Karyawan (tercatat di riwayat).",
      );
    }
    // Status baru divalidasi dulu: profil di bawah dibaca dari status itu (ONB-D10).
    // Jabatan pendaftar link dinilai walau tidak dikoreksi: bisa diarsipkan setelah calon mengirim.
    const work = isLinkCandidate(row)
      ? { ...input.work, positionId: input.work?.positionId ?? row.positionId }
      : input.work;
    if (work) await assertWorkRefs(ctx.actor, work, row);
    // ONB-D10: ganti status hanya dalam kelompok yang sama — isian profil kelompok lain (mis. rekening untuk
    // internal) tidak pernah diminta wizard dan tidak bisa dibuka lewat revisi.
    const group = groupOf(row);
    const statusId = input.work?.employmentStatusId;
    if (statusId && statusId !== row.employmentStatusId) {
      const next = (await getMasterLookup()).statuses.get(statusId)?.category;
      if (onboardingGroupOf(next) !== group)
        throw new BusinessRuleError(
          "Status kepegawaian baru berbeda kelompok dengan isian calon.",
          [
            {
              path: "work.employmentStatusId",
              message:
                "Pilih status dalam kelompok yang sama; untuk kelompok lain batalkan lalu undang ulang dengan status yang benar.",
            },
          ],
        );
    }
    // Dinilai atas nilai akhir: HR tidak bisa mengosongkan kontrak wajib (EXTERNAL link) lewat koreksi.
    const missing = onboardingCompleteness(
      { ...snapshotOf(row), contractEndDate: finalContractEnd },
      { stage: "approve", group },
    );
    if (missing.length > 0) throw new BusinessRuleError("Data belum lengkap.", missing);
    // Mode lengkapi tidak punya koreksi data kerja: HR tidak bisa memperbaikinya di sini.
    if (!completion && finalContractEnd && finalContractEnd < finalJoin)
      throw new ValidationError([
        {
          path: "work.contractEndDate",
          message: "Tanggal berakhir kontrak tidak boleh sebelum tanggal masuk.",
        },
      ]);
    if (!row.employeeNumber && completion)
      throw new BusinessRuleError("Isi NIP sebelum menyetujui.");
  }
  if (
    input.decision === "REVISION_REQUESTED" &&
    !isLinkCandidate(row) &&
    "employment" in input.sectionNotes
  ) {
    throw new BusinessRuleError("Bagian Kepegawaian hanya berlaku untuk pendaftar link.");
  }

  let nikLogin = false;
  let finalEmployeeNumber = row.employeeNumber;
  const autoNumber = input.decision === "APPROVED" && mode === "candidate" && !row.employeeNumber;
  const apply = async (tx: employeeRepo.EmployeeTx) => {
    // Dikunci & dibaca ulang: dua keputusan bersamaan tidak boleh memberi NIP / riwayat HIRED dua kali.
    await employeeRepo.lockEmployee(tx, row.id);
    const current = await wizardRepo.loadSelf(row.id, tx);
    if (!current || reviewModeOf(current) !== mode || !awaitingDecision(current, mode))
      throw new BusinessRuleError(NOT_AWAITING);
    finalEmployeeNumber = current.employeeNumber;
    let toStatus = row.onboardingStatus;
    if (input.decision === "APPROVED") {
      if (autoNumber && !finalEmployeeNumber) {
        const code = current.company.code;
        if (!code) throw new BusinessRuleError("Isi NIP sebelum menyetujui.");
        finalEmployeeNumber =
          suggestEmployeeNumbers({
            existing: await repo.lockEmployeeNumbers(tx, row.companyId, code),
            companyCode: code,
            joinDates: [finalJoin],
          })[0] ?? null;
      }
      const beforePersonal = completion
        ? await tx.employeePersonal.findUnique({ where: { employeeId: row.id } })
        : null;
      await repo.setPtkpStatus(tx, row.id, input.ptkpStatus);
      if (completion)
        await recordFieldChanges(tx, {
          employeeId: row.id,
          actorAccountId: ctx.actor.accountId,
          source: "ONBOARDING_REVIEW",
          changes: diffScalars("PERSONAL", beforePersonal, { ptkpStatus: input.ptkpStatus }, [
            "ptkpStatus",
          ]),
        });
      if (completion) {
        await employeeRepo.updateEmployee(tx, row.id, { completionRequired: false });
      } else {
        const work = input.work ?? {};
        const joinDate = toDate(finalJoin);
        const employmentStatusId = work.employmentStatusId ?? row.employmentStatusId;
        const positionId = work.positionId ?? row.positionId;
        toStatus = "APPROVED";
        // ONB W3: jawaban kartu "Data kerja" calon berlaku untuk data yang ia lihat. HR mengubah kolom yang
        // ditampilkan di kartu → jawaban dikosongkan agar "Dikonfirmasi calon" tidak menempel ke data baru.
        const workChanged =
          joinDate.getTime() !== row.joinDate.getTime() ||
          employmentStatusId !== row.employmentStatusId ||
          positionId !== row.positionId;
        await employeeRepo.updateEmployee(tx, row.id, {
          ...(workChanged ? { onboardingWorkCheckedAt: null, onboardingWorkNote: null } : {}),
          onboardingStatus: "APPROVED",
          joinDate,
          employmentStatusId,
          positionId,
          employeeNumber: finalEmployeeNumber,
          contractEndDate: finalContractEnd ? toDate(finalContractEnd) : null,
          ...(work.workLocationId !== undefined ? { workLocationId: work.workLocationId } : {}),
          ...(work.gradeId !== undefined ? { gradeId: work.gradeId } : {}),
          ...(work.managerId !== undefined ? { managerId: work.managerId } : {}),
        });
        await employeeRepo.createHistory(tx, {
          employeeId: row.id,
          changeType: "HIRED",
          effectiveDate: joinDate,
          toStatusId: employmentStatusId,
          toPositionId: positionId,
          toCompanyId: row.companyId,
          changedBy: ctx.actor.accountId,
        });
        // EMP-D6: homebase awal berlaku mulai tanggal masuk (masa depan → hari ini).
        if (work.homebaseId) {
          await writeInitialHomebase(tx, {
            employeeId: row.id,
            homebaseId: work.homebaseId,
            effectiveFrom: initialEffectiveFrom(joinDate, todayInJakarta(now)),
            changedBy: ctx.actor.accountId,
          });
        }
      }
      // D-048: sejak disetujui akun login dengan NIK (email Auth → alamat turunan). Gagal → batal semua.
      const outcome = await applyNikLogin(
        row.id,
        finalEmployeeNumber as string,
        { authAdmin: deps.authAdmin, domain: deps.loginEmailDomain },
        tx,
      );
      nikLogin = outcome === "switched" || outcome === "unchanged";
    } else if (input.decision === "REVISION_REQUESTED") {
      if (completion) {
        await employeeRepo.updateEmployee(tx, row.id, { completionSubmittedAt: null });
      } else {
        toStatus = "REVISION_REQUESTED";
        await repo.setStatus(tx, row.id, toStatus);
      }
    } else {
      toStatus = "CANCELLED";
      await repo.setStatus(tx, row.id, toStatus);
      // D-034: akun calon dinonaktifkan (+ ban Supabase) di transaksi yang sama.
      await deactivateAccountOfEmployee(ctx, row.id, { authAdmin: deps.authAdmin }, tx);
    }
    if (toStatus !== row.onboardingStatus) {
      await repo.addEvent(tx, {
        employeeId: row.id,
        fromStatus: row.onboardingStatus,
        toStatus,
        actorAccountId: ctx.actor.accountId,
      });
    }
    await repo.createReview(tx, {
      employeeId: row.id,
      decision: input.decision,
      reviewerAccountId: ctx.actor.accountId,
      sectionNotes: input.decision === "REVISION_REQUESTED" ? input.sectionNotes : null,
      reason: input.decision === "CANCELLED" ? input.reason : null,
      completion,
      decidedAt: now,
    });
    await writeAudit(
      {
        ...auditBase(ctx, row.id),
        action: "employee.onboarding.decide",
        before: { status: row.onboardingStatus },
        after: {
          decision: input.decision,
          status: toStatus,
          completion,
          ...(input.decision === "REVISION_REQUESTED"
            ? { sections: Object.keys(input.sectionNotes) }
            : {}),
          ...(input.decision === "APPROVED"
            ? {
                workCorrected: Boolean(input.work),
                loginByEmployeeNumber: nikLogin,
                numberGenerated: finalEmployeeNumber !== current.employeeNumber,
              }
            : {}),
        },
        reason: input.decision === "CANCELLED" ? input.reason : null,
      },
      tx,
    );
  };
  const attempt = () =>
    employeeRepo.withTransaction(apply).catch((error: unknown) => {
      throw autoNumber && isUniqueViolation(error) ? new ConflictError() : error;
    });
  await saveWithFreshNumber(autoNumber, attempt, "Setujui");

  await notifyOwner({ ...row, employeeNumber: finalEmployeeNumber }, input, nikLogin);
  return { employeeId: row.id, decision: input.decision };
}

/** Email + notifikasi ke pemilik data (setelah commit). Tanpa nilai data — hanya nama bagian. */
async function notifyOwner(row: Row, input: OnboardingDecisionBody, nikLogin: boolean) {
  const [account] = await getEmployeeAccountStates([row.id]);
  if (!account) return;
  // Tujuan email: email pribadi (setelah login NIK, email akun bukan alamat nyata — D-048).
  const recipient = { accountId: account.accountId, email: row.personalEmail ?? account.email };
  const message =
    input.decision === "APPROVED"
      ? {
          title: "Data Anda diterima",
          body: nikLogin
            ? `HR telah menyetujui data Anda. Mulai sekarang masuk ke Akselerasi Arthasia dengan NIP ${row.employeeNumber} dan password Anda (email tidak lagi dipakai untuk masuk).`
            : "HR telah menyetujui data Anda. Silakan masuk ke aplikasi Akselerasi Arthasia.",
          link: "/ess",
        }
      : input.decision === "REVISION_REQUESTED"
        ? {
            title: "Data Anda perlu diperbaiki",
            body: `Bagian yang perlu diperbaiki: ${Object.keys(input.sectionNotes)
              .map((s) => REVIEW_SECTION_LABELS[s as ReviewSection])
              .join(", ")}. Lihat catatan HR di halaman isi data.`,
            link: "/onboarding",
          }
        : {
            title: "Penerimaan Anda dibatalkan",
            body: "Proses penerimaan Anda dibatalkan oleh HR. Hubungi HR untuk informasi lebih lanjut.",
          };
  await notify({
    recipients: [recipient],
    type: `employee.onboarding_${input.decision.toLowerCase()}`,
    ...message,
    email: true,
  });
}

// ── D-045 d: pulihkan calon batal (≤ 30 hari) ─────────────────────────────────────────────────

export const CANCELLED_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function restoreCandidate(
  ctx: OnboardingContext,
  employeeId: string,
  deps: ReviewDeps,
  now = new Date(),
) {
  const { row } = await loadForReview(ctx, employeeId);
  if (row.onboardingStatus !== "CANCELLED") {
    throw new BusinessRuleError("Hanya penerimaan yang dibatalkan yang bisa dipulihkan.");
  }
  const [cancel] = await repo.latestCancellations([row.id]);
  if (!cancel || now.getTime() - cancel.occurredAt.getTime() > CANCELLED_RETENTION_DAYS * DAY_MS) {
    throw new BusinessRuleError(
      `Batas pemulihan ${CANCELLED_RETENTION_DAYS} hari sudah lewat; data akan dihapus permanen.`,
    );
  }
  // Kembali ke status sebelum dibatalkan (umumnya Menunggu review).
  const toStatus =
    cancel.fromStatus && cancel.fromStatus !== "CANCELLED" ? cancel.fromStatus : "SUBMITTED";
  await employeeRepo.withTransaction(async (tx) => {
    await repo.setStatus(tx, row.id, toStatus);
    await repo.addEvent(tx, {
      employeeId: row.id,
      fromStatus: "CANCELLED",
      toStatus,
      actorAccountId: ctx.actor.accountId,
    });
    await reactivateAccountOfEmployee(ctx, row.id, { authAdmin: deps.authAdmin }, tx);
    await writeAudit(
      {
        ...auditBase(ctx, row.id),
        action: "employee.onboarding.restore",
        before: { status: "CANCELLED" },
        after: { status: toStatus },
      },
      tx,
    );
  });
  return { employeeId: row.id, status: toStatus };
}
