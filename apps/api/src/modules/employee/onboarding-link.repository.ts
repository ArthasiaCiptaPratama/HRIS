import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { EmployeeTx } from "./employee.repository.ts";

// ONB-D11 (W4b): link pendaftaran publik + catatan rate limit rute publik.

const linkSelect = {
  id: true,
  name: true,
  companyId: true,
  employmentStatusId: true,
  positionId: true,
  defaultJoinDate: true,
  maxRegistrations: true,
  registrationCount: true,
  expiresAt: true,
  closedAt: true,
  createdBy: true,
  createdAt: true,
  company: { select: { name: true } },
  employmentStatus: { select: { name: true, category: true } },
  position: { select: { name: true } },
} satisfies Prisma.OnboardingLinkSelect;
export type LinkRow = Prisma.OnboardingLinkGetPayload<{ select: typeof linkSelect }>;

export async function createLink(data: Prisma.OnboardingLinkUncheckedCreateInput) {
  return getPrisma().onboardingLink.create({ data, select: linkSelect });
}

export async function listLinks(companyIds: string[] | null) {
  return getPrisma().onboardingLink.findMany({
    where: companyIds === null ? {} : { companyId: { in: companyIds } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: linkSelect,
  });
}

export async function findLink(id: string) {
  return getPrisma().onboardingLink.findUnique({ where: { id }, select: linkSelect });
}

export async function findLinkByTokenHash(tokenHash: string) {
  return getPrisma().onboardingLink.findUnique({ where: { tokenHash }, select: linkSelect });
}

export async function closeLink(id: string, now: Date) {
  return getPrisma().onboardingLink.update({
    where: { id },
    data: { closedAt: now },
    select: linkSelect,
  });
}

/** Kunci baris link sampai transaksi selesai: pendaftaran serentak antre di sini (kuota tidak terlampaui). */
export async function lockLink(tx: EmployeeTx, id: string) {
  await tx.$queryRaw`SELECT id FROM "employee"."onboarding_links" WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.onboardingLink.findUniqueOrThrow({ where: { id }, select: linkSelect });
}

export async function addRegistration(tx: EmployeeTx, id: string, delta: 1 | -1) {
  return tx.onboardingLink.update({
    where: { id },
    data: { registrationCount: { increment: delta } },
  });
}

// shortcut: hitung lalu tulis tanpa kunci, jadi hit serentak bisa lolos beberapa di atas batas; cukup untuk
// rem kasar (kuota link dijaga kunci baris), naikkan ke upsert atomik bila batas harus persis.
export async function countHits(keyHash: string, since: Date) {
  return getPrisma().onboardingLinkHit.count({ where: { keyHash, createdAt: { gte: since } } });
}

export async function addHit(keyHash: string) {
  await getPrisma().onboardingLinkHit.create({ data: { keyHash } });
}

export async function deleteHitsBefore(cutoff: Date) {
  return getPrisma().onboardingLinkHit.deleteMany({ where: { createdAt: { lt: cutoff } } });
}

/**
 * Pendaftar link yang belum aktivasi: masih Diundang, undangan terakhir terkirim sebelum `cutoff`. Undangan
 * masih antre atau baru dikirim (ulang) → belum dihapus; hanya gagal → HR yang menindaklanjuti.
 */
const staleRegistration = (cutoff: Date) =>
  ({
    onboardingLinkId: { not: null },
    onboardingStatus: "INVITED",
    onboardingInvitations: {
      some: { status: "SENT", sentAt: { lt: cutoff } },
      none: { OR: [{ status: "QUEUED" }, { status: "SENT", sentAt: { gte: cutoff } }] },
    },
  }) satisfies Prisma.EmployeeWhereInput;

export async function findStaleLinkRegistrations(cutoff: Date, take: number) {
  return getPrisma().employee.findMany({
    where: staleRegistration(cutoff),
    take,
    select: {
      id: true,
      onboardingLinkId: true,
      photoPath: true,
      documents: { select: { storagePath: true } },
    },
  });
}

/** Cek ulang di transaksi hapus, setelah baris karyawan dikunci (kirim ulang/aktivasi bisa menyela). */
export async function isStaleLinkRegistration(tx: EmployeeTx, id: string, cutoff: Date) {
  return (await tx.employee.count({ where: { id, ...staleRegistration(cutoff) } })) > 0;
}
