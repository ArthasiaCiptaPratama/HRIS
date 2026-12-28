import { certificationDocumentCode } from "@hris/shared";
import { getPrisma } from "../../core/db.ts";
import { BusinessRuleError, ValidationError } from "../../core/errors.ts";
import {
  type DrivingLicenseType,
  type EducationLevel,
  type EmployeeDocumentType,
  type FamilyRelationship,
  type Gender,
  type MaritalStatus,
  Prisma,
  type Religion,
} from "../../generated/prisma/client.ts";
import type { EmployeeTx } from "./employee.repository.ts";

// D-045 b: query wizard onboarding (data milik karyawan aktor sendiri). Aturan di service.

/**
 * ONB-D5 (B1): apakah pemilik pernah menyimpan bagian wizard ini **dalam siklus onboarding sekarang**.
 * Turunan audit `employee.onboarding.self_update` (`after.section`), bukan sumber kebenaran — jangan dipakai
 * untuk aturan kirim/setuju. Awal siklus = undangan onboarding terbaru (`onboarding_invitations.created_at`;
 * undang ulang / kirim ulang memulai siklus baru → pertanyaan ditanyakan lagi). Filter `entityType` +
 * `entityId` memakai index `audit_logs_entity_type_entity_id_idx`; undangan memakai index `employeeId`.
 */
export async function hasSavedSection(
  employeeId: string,
  section: string,
  db: EmployeeTx = getPrisma(),
): Promise<boolean> {
  const invitation = await db.onboardingInvitation.findFirst({
    where: { employeeId },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const row = await db.auditLog.findFirst({
    where: {
      entityType: "employee.employee",
      entityId: employeeId,
      action: "employee.onboarding.self_update",
      after: { path: ["section"], equals: section },
      ...(invitation ? { occurredAt: { gte: invitation.createdAt } } : {}),
    },
    select: { id: true },
  });
  return row !== null;
}

/** ONB-D5: calon yang status perkawinannya bukan menikah tidak menyimpan data suami/istri. */
export async function deleteSpouses(tx: EmployeeTx, employeeId: string) {
  await tx.familyMember.deleteMany({ where: { employeeId, relationship: "SPOUSE" } });
}

export async function loadSelf(employeeId: string, db: EmployeeTx = getPrisma()) {
  return db.employee.findUnique({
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
      // ONB W3: kartu "Data kerja" di Ringkasan wizard (calon) + jawaban pemeriksaannya.
      onboardingWorkCheckedAt: true,
      onboardingWorkNote: true,
      company: { select: { name: true, code: true } },
      onboardingLinkId: true,
      onboardingLink: { select: { name: true, positionId: true } },
      employmentStatus: { select: { name: true, category: true } },
      position: { select: { name: true, department: { select: { name: true } } } },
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
          note: true,
          trainingId: true,
          documentType: { select: { code: true } },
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

/** ONB W3: jawaban calon atas data kerja dari HR (note null = "Sudah benar"). */
export async function setWorkCheck(
  tx: EmployeeTx,
  id: string,
  data: { checkedAt: Date; note: string | null },
) {
  return tx.employee.update({
    where: { id },
    data: { onboardingWorkCheckedAt: data.checkedAt, onboardingWorkNote: data.note },
    select: { id: true },
  });
}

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
  emergencyContactAddress?: string | null;
  emergencyContact2Name?: string | null;
  emergencyContact2Relationship?: string | null;
  emergencyContact2Phone?: string | null;
  emergencyContact2Address?: string | null;
  ktpNumber?: string | null;
  npwpNumber?: string | null;
  kkNumber?: string | null;
  birthPlace?: string | null;
  birthDate?: Date | null;
  ktpAddress?: string | null;
  ktpVillage?: string | null;
  ktpDistrict?: string | null;
  ktpCity?: string | null;
  ktpProvince?: string | null;
  domicileAddress?: string | null;
  domicileVillage?: string | null;
  domicileDistrict?: string | null;
  domicileCity?: string | null;
  domicileProvince?: string | null;
  ethnicity?: string | null;
  bloodType?: string | null;
  maritalStatus?: MaritalStatus | null;
  religion?: Religion | null;
  bpjsEmploymentNumber?: string | null;
  bpjsHealthNumber?: string | null;
  originCity?: string | null;
  npwpAbsent?: boolean;
  bpjsEmploymentAbsent?: boolean;
  bpjsHealthAbsent?: boolean;
}

export async function findStoredNationalId(tx: EmployeeTx, employeeId: string) {
  const row = await tx.employeePersonal.findUnique({
    where: { employeeId },
    select: { ktpNumber: true },
  });
  return row?.ktpNumber ?? null;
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

/** Pembanding isi baris wizard: teks tanpa beda huruf besar/kecil & spasi, kosong = null. */
export const normalizeWizardValue = (value: unknown) =>
  typeof value === "string"
    ? value.trim().toLowerCase().replace(/\s+/g, " ") || null
    : value instanceof Date
      ? value.toISOString().slice(0, 10)
      : (value ?? null);
export const sameWizardContent = (
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
) =>
  Object.keys(incoming).every(
    (key) => normalizeWizardValue(existing[key]) === normalizeWizardValue(incoming[key]),
  );
const isFilled = (value: unknown) => value !== null && value !== undefined && value !== "";
/**
 * Mode lengkapi (`onlyEmpty`): untuk baris lama yang cocok, tulis hanya kolom yang di DB masih kosong, supaya
 * beda huruf/spasi pun tidak mengubah isian hasil import/HR.
 */
const writable = <T extends Record<string, unknown>>(
  existing: Record<string, unknown>,
  data: T,
  onlyEmpty: boolean | undefined,
): Partial<T> =>
  onlyEmpty
    ? (Object.fromEntries(
        Object.entries(data).filter(([key]) =>
          key === "isDeceased" ? existing[key] !== true : !isFilled(existing[key]),
        ),
      ) as Partial<T>)
    : data;

/**
 * Ganti daftar keluarga dari wizard / pengajuan. Pengajuan ESS hanya mengirim nama, hubungan, tgl lahir, HP;
 * wizard (ONB-D5) juga kolom Form ACP (jenis kelamin, tempat lahir, pendidikan, pekerjaan, usia, alamat kerja,
 * kakak/adik, almarhum). Kolom yang tidak dikirim (`undefined`) tidak disentuh. Anggota yang sama (hubungan +
 * nama, huruf besar/kecil & spasi diabaikan) **diperbarui**, bukan dihapus-buat-ulang, supaya kolom lain hasil
 * Import/HR tidak hilang (perbaikan 2026-10-19).
 */
export async function replaceFamily(
  tx: EmployeeTx,
  employeeId: string,
  members: {
    id?: string;
    name: string;
    relationship: FamilyRelationship;
    birthDate?: Date | null;
    phoneNumber?: string | null;
    gender?: Gender | null;
    birthPlace?: string | null;
    education?: string | null;
    occupation?: string | null;
    ageAtEntry?: number | null;
    workAddress?: string | null;
    relationDetail?: string | null;
    isDeceased?: boolean;
  }[],
  options: { keepUnsent?: boolean; onlyEmpty?: boolean } = {},
) {
  const key = (relationship: string, name: string) =>
    `${relationship}:${name.trim().toLowerCase().replace(/\s+/g, " ")}`;
  const existing = await tx.familyMember.findMany({
    where: { employeeId },
    select: {
      id: true,
      name: true,
      relationship: true,
      birthDate: true,
      phoneNumber: true,
      gender: true,
      birthPlace: true,
      education: true,
      occupation: true,
      ageAtEntry: true,
      workAddress: true,
      relationDetail: true,
      isDeceased: true,
    },
    orderBy: { createdAt: "asc" },
  });
  const kept = new Set<string>();
  const fresh: (typeof members)[number][] = [];
  // Baris ber-id diklaim lebih dulu, supaya baris tanpa id (mis. kiriman ulang setelah gagal) tidak merebut
  // baris lama yang sebenarnya dikirim dengan id di posisi lain.
  for (const [index, m] of members.entries()) {
    if (!m.id) continue;
    const match = existing.find((e) => e.id === m.id);
    if (!match || kept.has(m.id)) {
      throw new ValidationError([
        { path: `members.${index}.id`, message: "Baris tidak ditemukan; muat ulang halaman." },
      ]);
    }
    kept.add(match.id);
    const data = writable(
      match,
      {
        name: m.name,
        relationship: m.relationship,
        ...(m.birthDate !== undefined ? { birthDate: m.birthDate } : {}),
        ...(m.phoneNumber !== undefined ? { phoneNumber: m.phoneNumber } : {}),
        gender: m.gender,
        birthPlace: m.birthPlace,
        education: m.education,
        occupation: m.occupation,
        ageAtEntry: m.ageAtEntry,
        workAddress: m.workAddress,
        relationDetail: m.relationDetail,
        isDeceased: m.isDeceased,
      },
      options.onlyEmpty,
    );
    if (Object.keys(data).length > 0)
      await tx.familyMember.update({ where: { id: match.id }, data });
  }
  for (const m of members) {
    if (m.id) continue;
    const match = existing.find(
      (e) => !kept.has(e.id) && key(e.relationship, e.name) === key(m.relationship, m.name),
    );
    if (match) {
      kept.add(match.id);
      const { id: _id, ...fields } = m;
      const data = writable(match, fields, options.onlyEmpty);
      if (Object.keys(data).length > 0)
        await tx.familyMember.update({ where: { id: match.id }, data });
    } else fresh.push(m);
  }
  if (!options.keepUnsent) {
    await tx.familyMember.deleteMany({
      where: { employeeId, id: { notIn: [...kept] } },
    });
  }
  if (fresh.length > 0) {
    await tx.familyMember.createMany({
      data: fresh.map(({ id: _id, ...m }) => ({ employeeId, ...m })),
    });
  }
}

type RowOptions = { keepUnsent?: boolean; onlyEmpty?: boolean };

/**
 * Sinkron baris wizard per id (ONB-D3): baris ber-id diperbarui, baris tanpa id yang isinya sama dengan baris
 * lama yang belum diklaim dianggap baris itu, sisanya dibuat; baris lama yang tidak dikirim dihapus kecuali
 * `keepUnsent`.
 */
const upsertRows = async <T extends { id?: string }, E extends { id: string }>(
  rows: T[],
  existing: E[],
  paths: string,
  update: (id: string, data: Partial<Omit<T, "id">>) => Promise<unknown>,
  create: (data: Omit<T, "id">) => Promise<unknown>,
  remove: (ids: string[]) => Promise<unknown>,
  options: RowOptions,
) => {
  const kept = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const { id, ...wizardData } = row;
    if (!id) continue;
    if (!existing.some((e) => e.id === id) || kept.has(id)) {
      throw new ValidationError([
        { path: `${paths}.${index}.id`, message: "Baris tidak ditemukan; muat ulang halaman." },
      ]);
    }
    kept.add(id);
    const current = existing.find((e) => e.id === id) as Record<string, unknown>;
    const data = writable(current, wizardData as Record<string, unknown>, options.onlyEmpty);
    if (Object.keys(data).length > 0) await update(id, data as Partial<Omit<T, "id">>);
  }
  for (const row of rows) {
    if (row.id) continue;
    const { id: _id, ...wizardData } = row;
    const twin = existing.find(
      (e) => !kept.has(e.id) && sameWizardContent(e as Record<string, unknown>, wizardData),
    );
    if (twin) {
      kept.add(twin.id);
      const data = writable(
        twin as Record<string, unknown>,
        wizardData as Record<string, unknown>,
        options.onlyEmpty,
      );
      if (Object.keys(data).length > 0) await update(twin.id, data as Partial<Omit<T, "id">>);
    } else await create(wizardData);
  }
  if (!options.keepUnsent) {
    const removedIds = existing.map((e) => e.id).filter((id) => !kept.has(id));
    if (removedIds.length > 0) await remove(removedIds);
  }
};

/**
 * ONB-D3: simpan bagian profesional per baris. Baris ber-id diperbarui; baris tanpa id yang isinya sama persis
 * (huruf besar/kecil & spasi diabaikan) dengan baris lama yang belum diklaim dianggap baris itu (mis. kiriman
 * ulang setelah respons hilang), sisanya dibuat baru. Baris lama yang tidak dikirim dihapus kecuali
 * `keepUnsent` (mode lengkapi). `trainings` tidak dikirim = bagian pelatihan tidak disentuh.
 */
export async function upsertProfessional(
  tx: EmployeeTx,
  employeeId: string,
  data: {
    educations: {
      id?: string;
      level: EducationLevel;
      schoolName: string;
      major: string | null;
      graduationYear: number | null;
      entryYear?: number | null;
    }[];
    trainings?: {
      id?: string;
      trainingField: string;
      organizer: string | null;
      trainingYear: number | null;
    }[];
    workExperiences: {
      id?: string;
      companyName: string;
      position: string;
      startYear: number;
      endYear: number | null;
    }[];
  },
  options: { keepUnsent?: boolean; onlyEmpty?: boolean } = {},
) {
  await upsertRows(
    data.educations,
    await tx.education.findMany({
      where: { employeeId },
      select: {
        id: true,
        level: true,
        schoolName: true,
        major: true,
        graduationYear: true,
        entryYear: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    "educations",
    (id, row) => tx.education.update({ where: { id }, data: row }),
    (row) => tx.education.create({ data: { employeeId, ...row } }),
    (ids) => tx.education.deleteMany({ where: { employeeId, id: { in: ids } } }),
    options,
  );
  if (data.trainings) {
    const trainings = await tx.training.findMany({
      where: { employeeId },
      select: { id: true, trainingField: true, organizer: true, trainingYear: true },
      orderBy: { createdAt: "asc" },
    });
    await upsertRows(
      data.trainings,
      trainings,
      "trainings",
      (id, row) => tx.training.update({ where: { id }, data: row }),
      (row) => tx.training.create({ data: { employeeId, ...row } }),
      async (ids) => {
        for (const id of ids) {
          const training = trainings.find((item) => item.id === id);
          const linkedDocument = await tx.employeeDocument.findFirst({
            where: { trainingId: id, deletedAt: null },
            select: { id: true },
          });
          if (linkedDocument) {
            throw new BusinessRuleError(
              `Pelatihan "${training?.trainingField ?? ""}" punya dokumen sertifikat; hapus dokumennya dulu atau hubungi HR.`,
            );
          }
        }
        return tx.training.deleteMany({ where: { employeeId, id: { in: ids } } });
      },
      options,
    );
  }
  await upsertRows(
    data.workExperiences,
    await tx.workExperience.findMany({
      where: { employeeId },
      select: { id: true, companyName: true, position: true, startYear: true, endYear: true },
      orderBy: { createdAt: "asc" },
    }),
    "workExperiences",
    (id, row) => tx.workExperience.update({ where: { id }, data: row }),
    (row) => tx.workExperience.create({ data: { employeeId, ...row } }),
    (ids) => tx.workExperience.deleteMany({ where: { employeeId, id: { in: ids } } }),
    options,
  );
}

// ── ONB-D7 W2b: SIM & sertifikasi ──────────────────────────────────────────────────────────────

/** SIM per jenis → kolom `employee_personal` (jenis, nomor per jenis, nomor pertama; pola profil HR). */
export async function saveDrivingLicenses(
  tx: EmployeeTx,
  employeeId: string,
  licenses: { type: DrivingLicenseType; number: string | null }[],
  /** Nilai lama yang tidak tampil di wizard (kunci nomor tak dikenal, nomor tunggal tanpa jenis) tetap dijaga. */
  keep: { numbers?: Record<string, string>; number?: string | null } = {},
) {
  const numbers = {
    ...keep.numbers,
    ...Object.fromEntries(
      licenses.filter((l) => l.number).map((l) => [l.type, l.number as string]),
    ),
  };
  const data = {
    drivingLicenseTypes: licenses.map((l) => l.type),
    drivingLicenseNumbers: Object.keys(numbers).length > 0 ? numbers : Prisma.DbNull,
    drivingLicenseNumber: licenses.find((l) => l.number)?.number ?? keep.number ?? null,
  };
  await tx.employeePersonal.upsert({
    where: { employeeId },
    create: { employeeId, ...data },
    update: data,
  });
}

/**
 * Sertifikasi wizard = baris Pelatihan (nama, nomor sertifikat, tahun), disinkron per id seperti bagian
 * profesional. Baris yang dihapus: dokumen sertifikat unggahan sendiri ikut diarsipkan (path dikembalikan untuk
 * dibuang setelah commit); dokumen dari HR/import menahan penghapusan.
 */
export async function upsertCertifications(
  tx: EmployeeTx,
  employeeId: string,
  rows: {
    id?: string;
    trainingField: string;
    certificateNumber: string | null;
    trainingYear: number | null;
  }[],
  ownerAccountId: string,
  at: Date,
  options: RowOptions = {},
) {
  const removedPaths: string[] = [];
  const trainings = await tx.training.findMany({
    where: { employeeId },
    select: { id: true, trainingField: true, certificateNumber: true, trainingYear: true },
    orderBy: { createdAt: "asc" },
  });
  await upsertRows(
    rows,
    trainings,
    "certifications",
    async (id, row) => {
      // Ganti nama sertifikasi: jenis katalog & catatan berkas unggahan sendiri ikut; berkas dari HR menahan.
      const current = trainings.find((t) => t.id === id);
      if (row.trainingField !== undefined && row.trainingField !== current?.trainingField) {
        const linked = await tx.employeeDocument.findMany({
          where: { trainingId: id, deletedAt: null },
          select: { id: true, uploadedBy: true },
        });
        if (linked.some((d) => d.uploadedBy !== ownerAccountId))
          throw new BusinessRuleError(
            `Sertifikasi "${current?.trainingField ?? ""}" punya dokumen dari HR; ganti nama lewat HR.`,
          );
        if (linked.length > 0) {
          const code = certificationDocumentCode(row.trainingField);
          const type = await tx.documentType.findUniqueOrThrow({
            where: { code },
            select: { id: true },
          });
          await tx.employeeDocument.updateMany({
            where: { id: { in: linked.map((d) => d.id) } },
            data: {
              documentTypeId: type.id,
              type: code === "CERT_OTHER" ? "CERTIFICATE" : "OTHER",
              note: row.trainingField,
            },
          });
        }
      }
      return tx.training.update({ where: { id }, data: row });
    },
    (row) => tx.training.create({ data: { employeeId, ...row } }),
    async (ids) => {
      const linked = await tx.employeeDocument.findMany({
        where: { trainingId: { in: ids }, deletedAt: null },
        select: { id: true, trainingId: true, uploadedBy: true, storagePath: true },
      });
      const foreign = linked.find((d) => d.uploadedBy !== ownerAccountId);
      if (foreign) {
        const training = trainings.find((t) => t.id === foreign.trainingId);
        throw new BusinessRuleError(
          `Sertifikasi "${training?.trainingField ?? ""}" punya dokumen dari HR; penghapusan lewat HR.`,
        );
      }
      await archiveDocuments(
        tx,
        linked.map((d) => d.id),
        at,
      );
      removedPaths.push(...linked.map((d) => d.storagePath));
      return tx.training.deleteMany({ where: { employeeId, id: { in: ids } } });
    },
    options,
  );
  return removedPaths;
}

/** Dokumen SIM aktif (catatan "SIM A" atau hasil import "SIM A — …"), untuk satu atau semua jenis. */
export async function findActiveLicenseDocuments(
  employeeId: string,
  tx?: EmployeeTx,
  /** `allVersions`: termasuk versi lama yang belum diarsip (untuk arsip saat jenis SIM dihapus). */
  options: { allVersions?: boolean } = {},
) {
  return (tx ?? getPrisma()).employeeDocument.findMany({
    where: {
      employeeId,
      deletedAt: null,
      ...(options.allVersions ? {} : { isCurrent: true }),
      documentType: { code: "SIM" },
    },
    select: { id: true, storagePath: true, uploadedBy: true, version: true, note: true },
  });
}

/** Dokumen sertifikat aktif yang tertaut ke satu baris Pelatihan. */
export async function findActiveTrainingDocuments(employeeId: string, trainingId: string) {
  return getPrisma().employeeDocument.findMany({
    where: { employeeId, trainingId, deletedAt: null, isCurrent: true },
    select: { id: true, storagePath: true, uploadedBy: true, version: true },
  });
}

export async function findTraining(employeeId: string, trainingId: string) {
  return getPrisma().training.findFirst({
    where: { id: trainingId, employeeId },
    select: { id: true, trainingField: true },
  });
}

/** D-055: jenis dokumen (master data) dipetakan dari enum lama wizard. */
export async function createDocument(
  tx: EmployeeTx,
  data: Omit<Prisma.EmployeeDocumentUncheckedCreateInput, "documentTypeId">,
  /** W2b: SIM/sertifikat memakai kode katalog (jenis tanpa padanan enum lama, mis. SIM, CERT_POP). */
  documentTypeCode?: string,
) {
  const documentType = await tx.documentType.findUniqueOrThrow({
    where: documentTypeCode ? { code: documentTypeCode } : { legacyType: data.type },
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
