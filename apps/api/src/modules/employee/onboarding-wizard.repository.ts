import { getPrisma } from "../../core/db.ts";
import type {
  EducationLevel,
  EmployeeDocumentType,
  FamilyRelationship,
  Gender,
  MaritalStatus,
  Prisma,
  Religion,
} from "../../generated/prisma/client.ts";
import type { EmployeeTx } from "./employee.repository.ts";

// D-045 b: query wizard onboarding (data milik karyawan aktor sendiri). Aturan di service.

export async function loadSelf(employeeId: string) {
  return getPrisma().employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      employeeNumber: true,
      fullName: true,
      personalEmail: true,
      workEmail: true,
      companyId: true,
      employmentStatusId: true,
      positionId: true,
      workLocationId: true,
      workLocation: { select: { isHeadOffice: true } },
      gradeId: true,
      managerId: true,
      joinDate: true,
      isActive: true,
      gender: true,
      phoneNumber: true,
      emergencyContactName: true,
      emergencyContactRelationship: true,
      emergencyPhone: true,
      photoPath: true,
      onboardingStatus: true,
      completionRequired: true,
      completionSubmittedAt: true,
      identityVerifiedAt: true,
      identityCheckFailures: true,
      personal: true,
      bankAccount: true,
      familyMembers: { orderBy: { createdAt: "asc" } },
      educations: { orderBy: { createdAt: "asc" } },
      trainings: { orderBy: { createdAt: "asc" } },
      workExperiences: { orderBy: { createdAt: "asc" } },
      documents: {
        // D-055: hanya versi aktif (versi lama dari Arsip tetap tersimpan, tidak ikut wizard).
        where: { deletedAt: null, isCurrent: true },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          type: true,
          storagePath: true,
          mimeType: true,
          sizeBytes: true,
          uploadedBy: true,
          createdAt: true,
        },
      },
      // D-045 c: riwayat keputusan reviewer (terbaru dulu) — catatan revisi untuk wizard & review.
      onboardingReviews: {
        orderBy: { decidedAt: "desc" },
        take: 20,
        select: {
          id: true,
          decision: true,
          reviewerAccountId: true,
          sectionNotes: true,
          reason: true,
          completion: true,
          decidedAt: true,
        },
      },
    },
  });
}
export type SelfRow = NonNullable<Awaited<ReturnType<typeof loadSelf>>>;

export async function updateEmployeeBasics(
  tx: EmployeeTx,
  id: string,
  data: {
    fullName?: string;
    gender?: Gender | null;
    phoneNumber?: string | null;
    emergencyContactName?: string | null;
    emergencyContactRelationship?: string | null;
    emergencyPhone?: string | null;
  },
) {
  return tx.employee.update({ where: { id }, data });
}

export interface PersonalData {
  ktpNumber?: string | null;
  npwpNumber?: string | null;
  kkNumber?: string | null;
  birthPlace?: string | null;
  birthDate?: Date | null;
  ktpAddress?: string | null;
  domicileAddress?: string | null;
  maritalStatus?: MaritalStatus | null;
  religion?: Religion | null;
  bpjsEmploymentNumber?: string | null;
  bpjsHealthNumber?: string | null;
  originCity?: string | null;
  npwpAbsent?: boolean;
  bpjsEmploymentAbsent?: boolean;
  bpjsHealthAbsent?: boolean;
}

export async function upsertPersonal(tx: EmployeeTx, employeeId: string, data: PersonalData) {
  return tx.employeePersonal.upsert({
    where: { employeeId },
    create: { employeeId, ...data },
    update: data,
  });
}

export async function upsertBank(
  tx: EmployeeTx,
  employeeId: string,
  data: { bankName: string; accountNumber: string; accountHolder: string | null },
) {
  return tx.employeeBankAccount.upsert({
    where: { employeeId },
    create: { employeeId, ...data },
    update: data,
  });
}

/**
 * Ganti daftar keluarga dari wizard / pengajuan (hanya nama, hubungan, tgl lahir, HP). Anggota yang sama
 * (hubungan + nama, huruf besar/kecil & spasi diabaikan) **diperbarui**, bukan dihapus-buat-ulang, supaya kolom
 * lain hasil Import/HR (jenis kelamin, pendidikan, pekerjaan, almarhum, …) tidak hilang (perbaikan 2026-10-19).
 */
export async function replaceFamily(
  tx: EmployeeTx,
  employeeId: string,
  members: {
    name: string;
    relationship: FamilyRelationship;
    birthDate: Date | null;
    phoneNumber: string | null;
  }[],
) {
  const key = (relationship: string, name: string) =>
    `${relationship}:${name.trim().toLowerCase().replace(/\s+/g, " ")}`;
  const existing = await tx.familyMember.findMany({
    where: { employeeId },
    select: { id: true, name: true, relationship: true },
    orderBy: { createdAt: "asc" },
  });
  const kept = new Set<string>();
  const fresh: typeof members = [];
  for (const m of members) {
    const match = existing.find(
      (e) => !kept.has(e.id) && key(e.relationship, e.name) === key(m.relationship, m.name),
    );
    if (match) {
      kept.add(match.id);
      await tx.familyMember.update({ where: { id: match.id }, data: m });
    } else fresh.push(m);
  }
  await tx.familyMember.deleteMany({
    where: { employeeId, id: { notIn: [...kept] } },
  });
  if (fresh.length > 0) {
    await tx.familyMember.createMany({ data: fresh.map((m) => ({ employeeId, ...m })) });
  }
}

export async function replaceProfessional(
  tx: EmployeeTx,
  employeeId: string,
  data: {
    educations: {
      level: EducationLevel;
      schoolName: string;
      major: string | null;
      graduationYear: number | null;
    }[];
    trainings: { trainingField: string; organizer: string | null; trainingYear: number | null }[];
    workExperiences: {
      companyName: string;
      position: string;
      startYear: number;
      endYear: number | null;
    }[];
  },
) {
  await tx.education.deleteMany({ where: { employeeId } });
  await tx.training.deleteMany({ where: { employeeId } });
  await tx.workExperience.deleteMany({ where: { employeeId } });
  if (data.educations.length > 0)
    await tx.education.createMany({ data: data.educations.map((e) => ({ employeeId, ...e })) });
  if (data.trainings.length > 0)
    await tx.training.createMany({ data: data.trainings.map((t) => ({ employeeId, ...t })) });
  if (data.workExperiences.length > 0)
    await tx.workExperience.createMany({
      data: data.workExperiences.map((w) => ({ employeeId, ...w })),
    });
}

/** D-055: jenis dokumen (master data) dipetakan dari enum lama wizard. */
export async function createDocument(
  tx: EmployeeTx,
  data: Omit<Prisma.EmployeeDocumentUncheckedCreateInput, "documentTypeId">,
) {
  const documentType = await tx.documentType.findUniqueOrThrow({
    where: { legacyType: data.type },
    select: { id: true },
  });
  return tx.employeeDocument.create({
    data: { ...data, documentTypeId: documentType.id },
    select: { id: true, version: true },
  });
}

/** Dokumen aktif sejenis (untuk jenis yang hanya boleh satu, mis. KTP). */
export async function findActiveDocuments(employeeId: string, type: EmployeeDocumentType) {
  return getPrisma().employeeDocument.findMany({
    where: { employeeId, type, deletedAt: null, isCurrent: true },
    select: { id: true, storagePath: true, uploadedBy: true, version: true },
  });
}

export async function findDocument(id: string) {
  return getPrisma().employeeDocument.findUnique({ where: { id } });
}

export async function archiveDocuments(tx: EmployeeTx, ids: string[], at: Date) {
  if (ids.length === 0) return;
  await tx.employeeDocument.updateMany({ where: { id: { in: ids } }, data: { deletedAt: at } });
}

export async function markCompletionSubmitted(tx: EmployeeTx, employeeId: string, at: Date) {
  return tx.employee.update({ where: { id: employeeId }, data: { completionSubmittedAt: at } });
}

// ── EMP-D11: verifikasi identitas (dipanggil di dalam transaksi + kunci baris karyawan) ─────────

/** Rujukan & penghitung verifikasi, dibaca ulang setelah `lockEmployee` (anti percobaan paralel). */
export async function findIdentityRef(tx: EmployeeTx, employeeId: string) {
  return tx.employee.findUnique({
    where: { id: employeeId },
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

export async function setIdentityState(
  tx: EmployeeTx,
  employeeId: string,
  data: { identityVerifiedAt?: Date | null; identityCheckFailures: number },
) {
  await tx.employee.update({ where: { id: employeeId }, data });
}
