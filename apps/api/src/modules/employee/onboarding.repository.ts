import { type Actor, hasHiddenEmployees, hiddenFilter } from "../../core/access/index.ts";
import { getPrisma } from "../../core/db.ts";
import type { OnboardingStatus, Prisma } from "../../generated/prisma/client.ts";
import type { EmployeeTx } from "./employee.repository.ts";

// D-045: query onboarding (tabel skema employee). Aturan bisnis ada di onboarding.service.ts.

/** Nomor induk karyawan per PT (semua status, termasuk calon & nonaktif) untuk usulan nomor. */
export async function employeeNumbersInCompanies(companyIds: string[]) {
  if (companyIds.length === 0) return [];
  const rows = await getPrisma().employee.findMany({
    where: { companyId: { in: companyIds }, employeeNumber: { not: null } },
    select: { companyId: true, employeeNumber: true },
  });
  return rows.flatMap((row) =>
    row.employeeNumber ? [{ companyId: row.companyId, employeeNumber: row.employeeNumber }] : [],
  );
}

/**
 * NIP yang menentukan nomor urut berikutnya satu PT, dibaca di bawah kunci per PT (dua Setujui bersamaan tidak
 * mendapat urut yang sama). NIP berkode PT ini milik karyawan yang sudah pindah PT ikut dihitung (unik lintas PT).
 */
export async function lockEmployeeNumbers(tx: EmployeeTx, companyId: string, companyCode: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`employee-number:${companyId}`}))`;
  const rows = await tx.employee.findMany({
    where: {
      employeeNumber: { not: null },
      OR: [
        { companyId },
        { employeeNumber: { contains: `.${companyCode}.`, mode: "insensitive" } },
      ],
    },
    select: { employeeNumber: true },
  });
  return rows.flatMap((row) => (row.employeeNumber ? [row.employeeNumber] : []));
}

export async function findTakenNumbers(numbers: string[]) {
  if (numbers.length === 0) return [];
  const rows = await getPrisma().employee.findMany({
    where: { employeeNumber: { in: numbers, mode: "insensitive" } },
    select: { employeeNumber: true },
  });
  return rows.flatMap((row) => (row.employeeNumber ? [row.employeeNumber] : []));
}

export async function findTakenPersonalEmails(emails: string[]) {
  if (emails.length === 0) return [];
  const rows = await getPrisma().employee.findMany({
    where: { personalEmail: { in: emails } },
    select: { personalEmail: true },
  });
  return rows.map((row) => row.personalEmail as string);
}

export async function createBatch(
  tx: EmployeeTx,
  data: Prisma.OnboardingBatchUncheckedCreateInput,
) {
  return tx.onboardingBatch.create({ data, select: { id: true } });
}

export async function createCandidate(tx: EmployeeTx, data: Prisma.EmployeeUncheckedCreateInput) {
  return tx.employee.create({ data, select: { id: true } });
}

export async function addEvent(
  tx: EmployeeTx,
  data: {
    employeeId: string;
    fromStatus: OnboardingStatus | null;
    toStatus: OnboardingStatus;
    actorAccountId: string | null;
  },
) {
  return tx.onboardingEvent.create({ data });
}

export async function queueInvitation(
  tx: EmployeeTx,
  data: { employeeId: string; email: string; queuedBy: string },
) {
  return tx.onboardingInvitation.create({ data, select: { id: true } });
}

export async function setStatus(tx: EmployeeTx, employeeId: string, status: OnboardingStatus) {
  return tx.employee.update({ where: { id: employeeId }, data: { onboardingStatus: status } });
}

export async function listBatches(companyIds: string[] | null) {
  return getPrisma().onboardingBatch.findMany({
    where: companyIds === null ? {} : { companyId: { in: companyIds } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function findBatch(id: string) {
  return getPrisma().onboardingBatch.findUnique({ where: { id } });
}

/** Ringkasan antrean undangan per batch (jumlah per status). */
export async function invitationCountsForBatch(batchId: string, actor: Actor) {
  return getPrisma().onboardingInvitation.groupBy({
    by: ["status"],
    where: { ...hiddenFilter(actor, "employeeId"), employee: { onboardingBatchId: batchId } },
    _count: { _all: true },
  });
}

/** Undangan terbaru per karyawan (status pengiriman di daftar). */
export async function latestInvitations(employeeIds: string[]) {
  if (employeeIds.length === 0) return [];
  return getPrisma().onboardingInvitation.findMany({
    where: { employeeId: { in: employeeIds } },
    orderBy: { createdAt: "desc" },
    select: { employeeId: true, status: true, sentAt: true, lastErrorCode: true, createdAt: true },
  });
}

/** Antrean tertua dalam cakupan PT (null = semua). */
export async function takeQueued(companyIds: string[] | null, limit: number, actor: Actor | null) {
  return getPrisma().onboardingInvitation.findMany({
    where: {
      ...(actor ? hiddenFilter(actor, "employeeId") : {}),
      status: "QUEUED",
      ...(companyIds === null ? {} : { employee: { companyId: { in: companyIds } } }),
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true, employeeId: true, email: true, attempts: true, queuedBy: true },
  });
}

/** ONB W3: undangan antrean milik satu calon (kirim langsung setelah "Undang lewat email"). */
export async function findQueuedInvitation(employeeId: string) {
  return getPrisma().onboardingInvitation.findFirst({
    where: { employeeId, status: "QUEUED" },
    orderBy: { createdAt: "asc" },
    select: { id: true, employeeId: true, email: true, attempts: true, queuedBy: true },
  });
}

/** W3: status undangan terbaru milik calon (jawaban jujur bila pengiriman langsung melempar error). */
export async function findLatestInvitationStatus(employeeId: string) {
  const row = await getPrisma().onboardingInvitation.findFirst({
    where: { employeeId },
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  return row?.status ?? null;
}

export async function countQueued(companyIds: string[] | null, actor: Actor | null) {
  return getPrisma().onboardingInvitation.count({
    where: {
      ...(actor ? hiddenFilter(actor, "employeeId") : {}),
      status: "QUEUED",
      ...(companyIds === null ? {} : { employee: { companyId: { in: companyIds } } }),
    },
  });
}

/** Undangan yang terkirim sejak waktu tertentu (batas per jam, seluruh sistem). */
export async function countSentSince(since: Date) {
  return getPrisma().onboardingInvitation.count({ where: { sentAt: { gte: since } } });
}

/**
 * Tandai hasil satu undangan antrean. Hanya baris yang MASIH `QUEUED` yang diubah (ONB-D1: undangan
 * yang dibatalkan/diganti emailnya di tengah proses tidak ditimpa jadi SENT). Mengembalikan jumlah baris.
 */
export async function markInvitation(
  id: string,
  data: {
    status: "SENT" | "FAILED" | "QUEUED";
    attempts: number;
    sentAt?: Date;
    lastErrorCode?: string | null;
  },
) {
  const { count } = await getPrisma().onboardingInvitation.updateMany({
    where: { id, status: "QUEUED" },
    data,
  });
  return count;
}

/**
 * Klaim satu undangan antrean sebelum dikirim (ONB-D1 + W3): hanya berhasil bila baris MASIH `QUEUED`
 * dengan jumlah percobaan yang sama seperti saat diambil — pemroses lain (cron, "Kirim antrean", undang
 * lewat email) yang mengambil baris yang sama gagal mengklaim, sehingga email tidak terkirim dua kali.
 * Undangan yang dibatalkan / diganti emailnya juga gagal diklaim. Baris yang pernah diklaim (attempts > 0)
 * baru boleh diambil lagi setelah `CLAIM_LEASE_MS`: sebelum itu pemroses pertama mungkin masih mengirim.
 * Kirim ulang oleh HR membuat baris baru (attempts 0), jadi tidak ikut tertahan.
 */
export const CLAIM_LEASE_MS = 10 * 60 * 1000;

export async function claimInvitation(id: string, attempts: number) {
  const { count } = await getPrisma().onboardingInvitation.updateMany({
    where: {
      id,
      status: "QUEUED",
      attempts,
      OR: [{ attempts: 0 }, { updatedAt: { lt: new Date(Date.now() - CLAIM_LEASE_MS) } }],
    },
    data: { attempts: attempts + 1 },
  });
  return count === 1;
}

export async function hasOpenInvitation(employeeId: string, tx?: EmployeeTx) {
  return (
    (await (tx ?? getPrisma()).onboardingInvitation.count({
      where: { employeeId, status: "QUEUED" },
    })) > 0
  );
}

/** ONB-D1: email undangan antrean terbaru yang masih terbuka (null bila tidak ada). */
export async function openInvitationEmail(employeeId: string) {
  const row = await getPrisma().onboardingInvitation.findFirst({
    where: { employeeId, status: "QUEUED" },
    orderBy: { createdAt: "desc" },
    select: { email: true },
  });
  return row?.email ?? null;
}

/**
 * ONB-D1: tutup undangan antrean yang masih terbuka (batal / email diganti). Status antrean hanya
 * QUEUED/SENT/FAILED, jadi ditandai FAILED dengan kode alasan (tanpa migrasi).
 */
export async function closeOpenInvitations(
  tx: EmployeeTx,
  employeeId: string,
  code: "CANCELLED" | "EMAIL_CHANGED",
) {
  const { count } = await tx.onboardingInvitation.updateMany({
    where: { employeeId, status: "QUEUED" },
    data: { status: "FAILED", lastErrorCode: code },
  });
  return count;
}

export async function setCompletionRequired(tx: EmployeeTx, id: string, value: boolean) {
  return tx.employee.update({ where: { id }, data: { completionRequired: value } });
}

export async function setPersonalEmail(tx: EmployeeTx, id: string, personalEmail: string) {
  return tx.employee.update({ where: { id }, data: { personalEmail } });
}

export type CandidateWhere = Prisma.EmployeeWhereInput;

/** Semua baris tersaring, kolom seperlunya untuk urutan & kelayakan yang dihitung di service. */
export async function listCandidateKeys(where: CandidateWhere) {
  return getPrisma().employee.findMany({
    where,
    select: {
      id: true,
      fullName: true,
      personalEmail: true,
      workEmail: true,
      onboardingStatus: true,
      completionRequired: true,
    },
  });
}

/** Karyawan yang undangannya masih dalam antrean. */
export async function employeesWithOpenInvitation(employeeIds: string[]): Promise<Set<string>> {
  const rows = await getPrisma().onboardingInvitation.findMany({
    where: { employeeId: { in: employeeIds }, status: "QUEUED" },
    select: { employeeId: true },
  });
  return new Set(rows.map((r) => r.employeeId));
}

export async function listCandidates(
  where: CandidateWhere,
  skip: number,
  take: number,
  joinDate?: "asc" | "desc",
) {
  const prisma = getPrisma();
  const [rows, total] = await prisma.$transaction([
    prisma.employee.findMany({
      where,
      orderBy: [
        joinDate ? { joinDate } : { createdAt: "desc" as const },
        { fullName: "asc" },
        { id: "asc" },
      ],
      skip,
      take,
      select: {
        id: true,
        employeeNumber: true,
        fullName: true,
        personalEmail: true,
        workEmail: true,
        companyId: true,
        positionId: true,
        employmentStatusId: true,
        joinDate: true,
        onboardingStatus: true,
        completionRequired: true,
        onboardingBatchId: true,
        createdAt: true,
        // EMP-D11: status verifikasi identitas (tanpa nilai rujukannya).
        identityVerifiedAt: true,
        identityCheckFailures: true,
        personal: { select: { birthDate: true } },
      },
    }),
    prisma.employee.count({ where }),
  ]);
  return { rows, total };
}

export async function countCandidatesByStatus(where: CandidateWhere) {
  return getPrisma().employee.groupBy({
    by: ["onboardingStatus"],
    where,
    _count: { _all: true },
  });
}

export async function findCandidate(id: string, tx?: EmployeeTx) {
  return (tx ?? getPrisma()).employee.findUnique({
    where: { id },
    select: {
      id: true,
      fullName: true,
      personalEmail: true,
      workEmail: true,
      companyId: true,
      isActive: true,
      onboardingStatus: true,
      completionRequired: true,
    },
  });
}

/** ONB-D2: karyawan aktif & disetujui yang email pribadi/kerjanya = `email` (saran tautan akun). */
export async function findEmployeesByEmail(
  email: string,
  companyIds: string[] | null,
  actor?: Actor,
) {
  return getPrisma().employee.findMany({
    where: {
      ...(actor ? hiddenFilter(actor, "id") : {}),
      isActive: true,
      onboardingStatus: "APPROVED",
      ...(companyIds === null ? {} : { companyId: { in: companyIds } }),
      OR: [
        { personalEmail: { equals: email, mode: "insensitive" } },
        { workEmail: { equals: email, mode: "insensitive" } },
      ],
    },
    orderBy: { fullName: "asc" },
    take: 10,
    select: {
      id: true,
      fullName: true,
      employeeNumber: true,
      companyId: true,
      personalEmail: true,
      workEmail: true,
    },
  });
}

export async function findEmployeesForInvite(ids: string[]) {
  if (ids.length === 0) return [];
  return getPrisma().employee.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      fullName: true,
      personalEmail: true,
      workEmail: true,
      companyId: true,
      employmentStatus: { select: { category: true } },
      isActive: true,
      onboardingStatus: true,
    },
  });
}

export async function updateForExistingInvite(
  tx: EmployeeTx,
  id: string,
  data: { personalEmail: string; completionRequired: boolean },
) {
  // EMP-D11: undangan baru = verifikasi identitas diulang dari awal (akun/penerima bisa berbeda).
  return tx.employee.update({
    where: { id },
    data: { ...data, identityVerifiedAt: null, identityCheckFailures: 0 },
  });
}

/** EMP-D11: HR membuka kunci verifikasi identitas (penghitung gagal kembali 0). */
export async function resetIdentityFailures(tx: EmployeeTx, id: string) {
  await tx.employee.update({ where: { id }, data: { identityCheckFailures: 0 } });
}

export async function findIdentityStatus(tx: EmployeeTx, id: string) {
  return tx.employee.findUnique({
    where: { id },
    select: {
      onboardingStatus: true,
      completionRequired: true,
      employeeNumber: true,
      identityVerifiedAt: true,
      identityCheckFailures: true,
      personal: { select: { birthDate: true } },
    },
  });
}

/** Login pertama calon (D-045): DIUNDANG → MENGISI DATA, idempoten & aman bila paralel. */
export async function activateIfInvited(employeeId: string) {
  return getPrisma().$transaction(async (tx) => {
    const { count } = await tx.employee.updateMany({
      where: { id: employeeId, onboardingStatus: "INVITED" },
      data: { onboardingStatus: "FILLING" },
    });
    if (count > 0) {
      await tx.onboardingEvent.create({
        data: { employeeId, fromStatus: "INVITED", toStatus: "FILLING", actorAccountId: null },
      });
    }
    return count > 0;
  });
}

// ── D-045 c: review ─────────────────────────────────────────────────────────────────────────────

export async function createReview(
  tx: EmployeeTx,
  data: {
    employeeId: string;
    decision: "APPROVED" | "REVISION_REQUESTED" | "CANCELLED";
    reviewerAccountId: string;
    sectionNotes: Record<string, string> | null;
    reason: string | null;
    completion: boolean;
    decidedAt: Date;
  },
) {
  const { sectionNotes, ...rest } = data;
  return tx.onboardingReview.create({
    data: { ...rest, ...(sectionNotes ? { sectionNotes } : {}) },
    select: { id: true },
  });
}

/** PTKP ditetapkan reviewer saat menyetujui (calon tidak mengisinya sendiri). */
export async function setPtkpStatus(
  tx: EmployeeTx,
  employeeId: string,
  ptkpStatus: Prisma.EmployeePersonalUncheckedCreateInput["ptkpStatus"],
) {
  return tx.employeePersonal.upsert({
    where: { employeeId },
    create: { employeeId, ptkpStatus },
    update: { ptkpStatus },
  });
}

// ── D-045 d: pemulihan, retensi, pengingat ──────────────────────────────────────────────────────

/** Jejak pembatalan terbaru (waktu & status sebelum batal) per calon. */
export async function latestCancellations(employeeIds: string[]) {
  if (employeeIds.length === 0) return [];
  return getPrisma().onboardingEvent.findMany({
    where: { employeeId: { in: employeeIds }, toStatus: "CANCELLED" },
    orderBy: { occurredAt: "desc" },
    select: { employeeId: true, fromStatus: true, occurredAt: true },
  });
}

/** Calon berstatus Dibatalkan yang pembatalan terakhirnya sebelum `cutoff`. */
export async function findCancelledBefore(cutoff: Date, take: number) {
  const rows = await getPrisma().employee.findMany({
    where: {
      onboardingStatus: "CANCELLED",
      onboardingEvents: { some: { toStatus: "CANCELLED", occurredAt: { lt: cutoff } } },
    },
    take,
    select: {
      id: true,
      photoPath: true,
      documents: { select: { storagePath: true } },
      onboardingEvents: {
        where: { toStatus: "CANCELLED" },
        orderBy: { occurredAt: "desc" },
        take: 1,
        select: { occurredAt: true },
      },
    },
  });
  // Dibatalkan lagi setelah dipulihkan → hitung dari pembatalan TERAKHIR.
  return rows.filter((r) => (r.onboardingEvents[0]?.occurredAt ?? cutoff) < cutoff);
}

/** Calon masih Diundang yang undangannya terkirim sebelum `cutoff` (pengingat ke HR). */
export async function findStaleInvited(cutoff: Date, take: number) {
  return getPrisma().employee.findMany({
    where: {
      onboardingStatus: "INVITED",
      onboardingInvitations: { some: { status: "SENT", sentAt: { lt: cutoff } } },
    },
    take,
    select: {
      id: true,
      fullName: true,
      employeeNumber: true,
      companyId: true,
      workLocation: { select: { isHeadOffice: true } },
    },
  });
}

export async function deleteEmployee(tx: EmployeeTx, id: string) {
  return tx.employee.delete({ where: { id } });
}

/** IAM-D3: hitung ulang jumlah batch tanpa karyawan tersembunyi. */
export async function visibleBatchCounts(batchId: string, actor: Actor) {
  if (!hasHiddenEmployees(actor)) return null;
  const where = { onboardingBatchId: batchId, ...hiddenFilter(actor, "id") };
  const [createdCount, invitedCount] = await Promise.all([
    getPrisma().employee.count({ where }),
    getPrisma().employee.count({ where: { ...where, onboardingInvitations: { some: {} } } }),
  ]);
  return { createdCount, invitedCount };
}
