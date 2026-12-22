import {
  bankSectionSchema,
  certificationDocumentCode,
  credentialsSectionSchema,
  DOCUMENT_TYPE_LABELS,
  type DocumentType,
  DRIVING_LICENSE_TYPES,
  type DrivingLicenseType,
  documentMaxSizeMb,
  drivingLicenseDocumentNote,
  emergencySectionSchema,
  familySectionSchema,
  IDENTITY_CHECK_MAX_ATTEMPTS,
  type IdentityCheckState,
  identityCheckInputSchema,
  linkJoinDateRange,
  type MissingItem,
  ONBOARDING_PROFILES,
  type OnboardingSnapshot,
  onboardingCompleteness,
  onboardingEmploymentSchema,
  onboardingGroupOf,
  onboardingWorkCheckSchema,
  personalSectionSchema,
  professionalSectionSchema,
  type ReviewSection,
  type WizardSaveSection,
} from "@hris/shared";
import type { z } from "zod";
import type { Actor } from "../../core/access/index.ts";
import { isHiddenEmployee } from "../../core/access/index.ts";
import { assertAuditRate, writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import {
  assertOwnedPath,
  EMPLOYEE_DOCUMENT_BUCKET,
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  EMPLOYEE_PHOTO_BUCKET,
  type StorageAdmin,
  UNCONFIGURED_STORAGE,
} from "../../core/storage.ts";
import { listOnboardingReviewers } from "../iam/index.ts";
import { notify } from "../notification/index.ts";
import {
  getMasterLookup,
  positionAllowedForCompany,
  positionsForCompany,
} from "../organization/index.ts";
import {
  assertUnusedDocumentPath,
  discardDocumentUpload,
  isDocumentPathConflict,
} from "./document-storage.ts";
import type { EmployeeTx } from "./employee.repository.ts";
import * as employeeRepo from "./employee.repository.ts";
import { diffSnapshots, fieldSnapshot, recordFieldChanges } from "./field-change.ts";
import {
  allowedIdentityMethods,
  type IdentityRow,
  identityCheckApplies,
  identityStateOf,
  isIdentityCheckLocked,
  isIdentityCheckPending,
  matchesIdentity,
  methodOf,
} from "./identity-check.ts";
import * as onboardingRepo from "./onboarding.repository.ts";
import * as repo from "./onboarding-wizard.repository.ts";
import { documentUploadRules, sanitizeUpload } from "./upload-sanitize.ts";

// D-045 bagian b (design §7, D-046): wizard isi data oleh pemilik data sendiri.
// - Calon (status Mengisi data / Perlu revisi): boleh menulis semua bagian; setelah Kirim terkunci.
// - Karyawan existing (completion_required): hanya mengisi field yang masih KOSONG (OD-6 tetap untuk
//   data yang sudah ada); tidak dikunci dari aplikasi.

export interface WizardContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
  storage?: StorageAdmin | undefined;
  storagePathPrefix?: string | undefined;
}

type Mode = "candidate" | "completion";
const URL_TTL_SECONDS = 10 * 60;
const SINGLE_DOCUMENT: readonly DocumentType[] = [
  "KTP",
  "KK",
  "DIPLOMA",
  "BANK_BOOK",
  "NPWP",
  "BPJS_EMPLOYMENT",
  "BPJS_HEALTH",
];
// ONB-D7 (K4): batas per akun per jam, dihitung dari audit log. Simpan bagian dibuat longgar karena
// autosave (W2c) menyimpan saat pindah langkah dan 30 dtk setelah berhenti mengetik.
const HOUR_MS = 60 * 60 * 1000;
const UPLOADS_PER_HOUR = 30;
const SAVE_PER_HOUR = 240;
const UPLOAD_URL_ACTION = "employee.onboarding.upload_url";
const documentMaxBytes = (type: DocumentType) => documentMaxSizeMb(type) * 1024 * 1024;
const EXTENSION: Record<(typeof EMPLOYEE_DOCUMENT_MIME_TYPES)[number], string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

const storageOf = (ctx: WizardContext) => ctx.storage ?? UNCONFIGURED_STORAGE;
const documentDir = (ctx: WizardContext, employeeId: string) =>
  `${ctx.storagePathPrefix ?? ""}employees/${employeeId}/documents/`;

function auditBase(ctx: WizardContext, employeeId: string) {
  return {
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
    entityType: "employee.employee",
    entityId: employeeId,
  };
}

/** Calon yang daftar lewat link: mengisi langkah Kepegawaian, tanpa kartu "Data kerja" (ONB-D12). */
export const isLinkCandidate = (row: repo.SelfRow) =>
  row.onboardingLinkId !== null && modeOf(row).mode === "candidate";

function modeOf(row: repo.SelfRow): { mode: Mode | null; editable: boolean } {
  if (row.onboardingStatus === "APPROVED") {
    return row.completionRequired
      ? { mode: "completion", editable: row.completionSubmittedAt === null }
      : { mode: null, editable: false };
  }
  const editable = ["INVITED", "FILLING", "REVISION_REQUESTED"].includes(row.onboardingStatus);
  return { mode: "candidate", editable };
}

/**
 * D-045 c: catatan revisi yang sedang berlaku — calon berstatus Perlu revisi, atau karyawan existing
 * yang kirimannya dikembalikan (keputusan terbaru mode lengkapi = revisi). null = tidak sedang revisi.
 */
export function activeRevision(
  row: repo.SelfRow,
): { notes: Partial<Record<ReviewSection, string>>; decidedAt: string } | null {
  const { mode, editable } = modeOf(row);
  if (!mode || !editable) return null;
  const latest = row.onboardingReviews.find((r) => r.completion === (mode === "completion"));
  const current =
    latest?.decision === "REVISION_REQUESTED" &&
    (mode === "completion" || row.onboardingStatus === "REVISION_REQUESTED");
  if (!latest || !current) return null;
  return {
    notes: (latest.sectionNotes ?? {}) as Partial<Record<ReviewSection, string>>,
    decidedAt: latest.decidedAt.toISOString(),
  };
}

/**
 * Daftar kekurangan untuk KIRIM. W1a (G2): saat revisi, bagian yang tidak dibuka reviewer dinilai dengan aturan
 * setuju (tidak pernah lebih ketat dari aturan saat data dikirim), supaya kiriman lama tidak terkunci oleh kolom
 * wajib baru di bagian yang tidak bisa diubah.
 */
/** ONB-D10: kelompok profil isian dari kategori status kepegawaian karyawan. */
export const groupOf = (row: repo.SelfRow) => onboardingGroupOf(row.employmentStatus.category);

function wizardMissing(row: repo.SelfRow): MissingItem[] {
  const snapshot = snapshotOf(row);
  const candidate = modeOf(row).mode === "candidate";
  const group = groupOf(row);
  const submit = onboardingCompleteness(snapshot, { stage: "submit", candidate, group });
  const revision = activeRevision(row);
  if (!revision) return submit;
  const open = (section: string) => Boolean(revision.notes[section as ReviewSection]);
  const approve = onboardingCompleteness(snapshot, { stage: "approve", group });
  return [...submit.filter((i) => open(i.section)), ...approve.filter((i) => !open(i.section))];
}

/** `tx` diberikan → baris karyawan dikunci (FOR UPDATE) lalu dibaca di dalam transaksi itu. */
async function loadMine(ctx: WizardContext, tx?: EmployeeTx) {
  if (!ctx.actor.employeeId || isHiddenEmployee(ctx.actor, ctx.actor.employeeId))
    throw new NotFoundError("Akun ini tidak tertaut data karyawan.");
  if (tx) await employeeRepo.lockEmployee(tx, ctx.actor.employeeId);
  const row = await repo.loadSelf(ctx.actor.employeeId, tx);
  if (!row) throw new NotFoundError("Data karyawan tidak ditemukan.");
  const identity = identityRowOf(row);
  return {
    row,
    ...modeOf(row),
    revision: activeRevision(row),
    identity,
    identityPending: isIdentityCheckPending(identity),
  };
}

const identityRowOf = (row: {
  onboardingStatus: string;
  completionRequired: boolean;
  employeeNumber: string | null;
  identityVerifiedAt: Date | null;
  identityCheckFailures: number;
  personal: { birthDate: Date | null } | null;
}): IdentityRow => ({
  onboardingStatus: row.onboardingStatus,
  completionRequired: row.completionRequired,
  employeeNumber: row.employeeNumber,
  identityVerifiedAt: row.identityVerifiedAt,
  identityCheckFailures: row.identityCheckFailures,
  birthDate: row.personal?.birthDate ?? null,
});

type MineState = Awaited<ReturnType<typeof loadMine>>;

const IDENTITY_FIRST = "Verifikasi identitas Anda terlebih dahulu.";
const IDENTITY_LOCKED =
  "Verifikasi identitas terkunci karena terlalu banyak percobaan yang tidak cocok. Hubungi HR untuk membukanya.";

function assertEditable(state: MineState, section?: ReviewSection) {
  // EMP-D11: sebelum identitas terverifikasi tidak ada yang boleh ditulis.
  if (state.identityPending) throw new ForbiddenError(IDENTITY_FIRST);
  if (!state.mode) throw new ForbiddenError("Tidak ada data onboarding yang perlu dilengkapi.");
  if (!state.editable) {
    throw new BusinessRuleError("Data sudah dikirim dan sedang direview; tidak bisa diubah.");
  }
  // Revisi: hanya bagian yang diberi catatan reviewer yang terbuka (design §7).
  if (section && state.revision && !state.revision.notes[section]) {
    throw new BusinessRuleError("Bagian ini tidak diminta diperbaiki oleh HR.");
  }
}

function parseSection<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ValidationError(
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        code: issue.code,
        message: issue.message,
      })),
    );
  }
  return result.data;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const filled = (v: unknown) => v !== null && v !== undefined && v !== "";

/** Mode lengkapi: field yang sudah terisi tidak boleh diubah (D-046 + keputusan 2026-10-02). */
function assertOnlyEmpty(
  current: Record<string, unknown>,
  incoming: Record<string, unknown>,
  pathPrefix = "",
) {
  const changed = Object.entries(incoming).filter(
    ([key, value]) =>
      value !== undefined &&
      filled(current[key]) &&
      JSON.stringify(current[key]) !== JSON.stringify(value),
  );
  if (changed.length > 0) {
    throw new BusinessRuleError(
      "Data yang sudah terisi tidak bisa diubah sendiri. Hubungi HR untuk mengoreksinya.",
      // Pesan per field agar wizard bisa menandai isian yang tidak boleh diubah (W0).
      changed.map(([key]) => ({
        path: pathPrefix ? `${pathPrefix}.${key}` : key,
        message: "Sudah terisi; koreksi lewat HR.",
      })),
    );
  }
}

// ── Snapshot & DTO ────────────────────────────────────────────────────────────────────────────

export function personalOf(row: repo.SelfRow) {
  const p = row.personal;
  return {
    fullName: row.fullName,
    gender: row.gender,
    birthPlace: p?.birthPlace ?? null,
    birthDate: iso(p?.birthDate),
    ktpNumber: p?.ktpNumber ?? null,
    kkNumber: p?.kkNumber ?? null,
    religion: p?.religion ?? null,
    maritalStatus: p?.maritalStatus ?? null,
    ktpAddress: p?.ktpAddress ?? null,
    ktpVillage: p?.ktpVillage ?? null,
    ktpDistrict: p?.ktpDistrict ?? null,
    ktpCity: p?.ktpCity ?? null,
    ktpProvince: p?.ktpProvince ?? null,
    domicileAddress: p?.domicileAddress ?? null,
    domicileVillage: p?.domicileVillage ?? null,
    domicileDistrict: p?.domicileDistrict ?? null,
    domicileCity: p?.domicileCity ?? null,
    domicileProvince: p?.domicileProvince ?? null,
    originCity: p?.originCity ?? null,
    ethnicity: p?.ethnicity ?? null,
    bloodType: p?.bloodType ?? null,
    phoneNumber: row.phoneNumber,
    npwpNumber: p?.npwpNumber ?? null,
    npwpAbsent: p?.npwpAbsent ?? false,
    bpjsEmploymentNumber: p?.bpjsEmploymentNumber ?? null,
    bpjsEmploymentAbsent: p?.bpjsEmploymentAbsent ?? false,
    bpjsHealthNumber: p?.bpjsHealthNumber ?? null,
    bpjsHealthAbsent: p?.bpjsHealthAbsent ?? false,
  };
}

export function snapshotOf(row: repo.SelfRow): OnboardingSnapshot {
  return {
    // Kepegawaian hanya selama masih calon; mode lengkapi (karyawan) tidak punya langkah itu.
    viaLink: isLinkCandidate(row),
    contractEndDate: iso(row.contractEndDate),
    personal: personalOf(row),
    emergency: {
      name: row.emergencyContactName,
      relationship: row.emergencyContactRelationship,
      phone: row.emergencyPhone,
      address: row.personal?.emergencyContactAddress ?? null,
    },
    family: row.familyMembers.map((m) => ({
      name: m.name,
      relationship: m.relationship,
      gender: m.gender,
      birthPlace: m.birthPlace,
      birthDate: iso(m.birthDate),
      education: m.education,
      occupation: m.occupation,
      ageAtEntry: m.ageAtEntry,
      isDeceased: m.isDeceased,
      relationDetail: m.relationDetail,
    })),
    bank: {
      bankName: row.bankAccount?.bankName ?? null,
      accountNumber: row.bankAccount?.accountNumber ?? null,
      accountHolder: row.bankAccount?.accountHolder ?? null,
    },
    educations: row.educations
      .filter((e) => e.level !== null)
      .map((e) => ({ level: e.level as string, schoolName: e.schoolName, entryYear: e.entryYear })),
    documents: row.documents.map((d) => d.type),
    hasPhoto: row.photoPath !== null,
  };
}

export async function getMyOnboarding(ctx: WizardContext) {
  const state = await loadMine(ctx);
  if (state.identityPending) return redactedOnboarding(state);
  return {
    ...(await describeOnboarding(state.row, storageOf(ctx), ctx.actor.accountId)),
    identityCheck: identityStateOf(state.identity),
    familySaved: await familySavedOf(state.row.id),
  };
}

/** ONB-D5 (B1): isian awal "Punya anak/saudara?". Audit gagal dibaca → false (wizard tidak boleh error). */
async function familySavedOf(employeeId: string): Promise<boolean> {
  try {
    return await repo.hasSavedSection(employeeId, "family");
  } catch {
    return false;
  }
}

/**
 * EMP-D11: tampilan wizard sebelum identitas terverifikasi — bentuk sama, tetapi semua data pribadi
 * (NIK, KK, tanggal lahir, alamat, rekening, keluarga, kontak darurat, pendidikan, dokumen, foto)
 * dikosongkan. Hanya nama lengkap (ketikan HR) yang tampil supaya pemilik mengenali undangannya.
 */
function redactedOnboarding(
  state: MineState,
): MyOnboarding & { identityCheck: IdentityCheckState } {
  const { row } = state;
  const personal: ReturnType<typeof personalOf> = {
    fullName: row.fullName,
    gender: null,
    birthPlace: null,
    birthDate: null,
    ktpNumber: null,
    kkNumber: null,
    religion: null,
    maritalStatus: null,
    ktpAddress: null,
    ktpVillage: null,
    ktpDistrict: null,
    ktpCity: null,
    ktpProvince: null,
    domicileAddress: null,
    domicileVillage: null,
    domicileDistrict: null,
    domicileCity: null,
    domicileProvince: null,
    originCity: null,
    ethnicity: null,
    bloodType: null,
    phoneNumber: null,
    npwpNumber: null,
    npwpAbsent: false,
    bpjsEmploymentNumber: null,
    bpjsEmploymentAbsent: false,
    bpjsHealthNumber: null,
    bpjsHealthAbsent: false,
  };
  return {
    employeeId: row.id,
    profile: groupOf(row),
    status: row.onboardingStatus,
    mode: state.mode,
    editable: false,
    submittedAt: null,
    revision: null,
    personal,
    emergency: {
      name: null,
      relationship: null,
      phone: null,
      address: null,
      contact2Name: null,
      contact2Relationship: null,
      contact2Phone: null,
      contact2Address: null,
    },
    family: [],
    bank: { bankName: null, accountNumber: null, accountHolder: null },
    educations: [],
    trainings: [],
    drivingLicenses: [],
    workExperiences: [],
    documents: [],
    photoUrl: null,
    missing: [],
    workCheck: null,
    // Pendaftar link tidak melewati cek identitas (EMP-D11 hanya karyawan existing).
    employment: null,
    identityCheck: identityStateOf(state.identity),
  };
}

/**
 * EMP-D11: karyawan existing yang diundang membuktikan identitas (NIP atau tanggal lahir). Gagal
 * dihitung di baris karyawan (terkunci setelah IDENTITY_CHECK_MAX_ATTEMPTS, dibuka HR) dan diaudit
 * tanpa nilai yang diketik. Berhasil → penghitung kembali 0 dan data wizard dikirim utuh.
 */
export async function verifyMyIdentity(ctx: WizardContext, body: unknown, now = new Date()) {
  const input = parseSection(identityCheckInputSchema, body);
  const state = await loadMine(ctx);
  if (!identityCheckApplies(state.identity)) {
    throw new ForbiddenError("Akun ini tidak memerlukan verifikasi identitas.");
  }
  const employeeId = state.row.id;
  const outcome = await employeeRepo.withTransaction(async (tx) => {
    await employeeRepo.lockEmployee(tx, employeeId);
    const fresh = await repo.findIdentityRef(tx, employeeId);
    if (!fresh) throw new NotFoundError("Data karyawan tidak ditemukan.");
    const identity = identityRowOf(fresh);
    if (identity.identityVerifiedAt !== null) return "verified" as const;
    if (isIdentityCheckLocked(identity)) return "locked" as const;
    // Saklar kunci mati: NIP tidak diterima bila ada tanggal lahir (tidak menghitung percobaan).
    if (!allowedIdentityMethods(identity).includes(methodOf(input))) return "method" as const;
    if (matchesIdentity(identity, input)) {
      await repo.setIdentityState(tx, employeeId, {
        identityVerifiedAt: now,
        identityCheckFailures: 0,
      });
      await writeAudit(
        {
          ...auditBase(ctx, employeeId),
          action: "employee.onboarding.identity_verified",
          before: { failures: identity.identityCheckFailures },
          after: { method: methodOf(input) },
        },
        tx,
      );
      return "verified" as const;
    }
    const failures = identity.identityCheckFailures + 1;
    await repo.setIdentityState(tx, employeeId, { identityCheckFailures: failures });
    await writeAudit(
      {
        ...auditBase(ctx, employeeId),
        action: "employee.onboarding.identity_check_failed",
        // Nilai yang diketik TIDAK pernah dicatat (PROMPT §3.7) — hanya metode & urutan percobaan.
        after: {
          method: methodOf(input),
          attempt: failures,
          locked: failures >= IDENTITY_CHECK_MAX_ATTEMPTS,
        },
      },
      tx,
    );
    return failures >= IDENTITY_CHECK_MAX_ATTEMPTS
      ? ("locked" as const)
      : ({ left: IDENTITY_CHECK_MAX_ATTEMPTS - failures } as const);
  });
  // Dilempar SETELAH transaksi selesai supaya penghitung gagal tetap tersimpan.
  if (outcome === "locked") throw new BusinessRuleError(IDENTITY_LOCKED);
  if (outcome === "method") {
    throw new BusinessRuleError("Verifikasi dengan tanggal lahir.", [
      { path: "birthDate", message: "Verifikasi dengan tanggal lahir." },
    ]);
  }
  if (outcome !== "verified") {
    throw new BusinessRuleError(
      `Data yang Anda masukkan tidak cocok dengan data kami. Sisa percobaan: ${outcome.left}.`,
    );
  }
  return getMyOnboarding(ctx);
}

/**
 * Tampilan isian onboarding satu karyawan (wizard pemilik & halaman review). `viewerAccountId` = pemilik
 * data (boleh menghapus dokumen sendiri) — reviewer memberi null.
 */
/** SIM tersimpan per jenis (nomor per jenis; data lama: nomor tunggal milik jenis pertama). */
function licensesOf(row: repo.SelfRow) {
  const p = row.personal;
  const numbers = (p?.drivingLicenseNumbers ?? {}) as Record<string, string | undefined>;
  const types = p?.drivingLicenseTypes ?? [];
  // Nomor per jenis yang jenisnya belum tercentang (data import) tetap ditampilkan sebagai SIM.
  const orphanTypes = DRIVING_LICENSE_TYPES.filter((t) => !types.includes(t) && numbers[t]);
  return [...types, ...orphanTypes].map((type, index) => ({
    type,
    number:
      numbers[type] ??
      (index === 0 && !p?.drivingLicenseNumbers ? p?.drivingLicenseNumber : null) ??
      null,
  }));
}

/** Nilai SIM lama yang tidak terwakili `licensesOf` (dijaga saat menyimpan). */
function hiddenLicenseValues(row: repo.SelfRow) {
  const p = row.personal;
  const numbers = (p?.drivingLicenseNumbers ?? {}) as Record<string, string | undefined>;
  const hiddenNumbers = Object.fromEntries(
    Object.entries(numbers).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" &&
        !DRIVING_LICENSE_TYPES.includes(entry[0] as DrivingLicenseType),
    ),
  );
  const orphanNumber =
    (p?.drivingLicenseTypes ?? []).length === 0 && !p?.drivingLicenseNumbers
      ? (p?.drivingLicenseNumber ?? null)
      : null;
  return { numbers: hiddenNumbers, number: orphanNumber };
}

/** Dokumen SIM milik jenis ini: catatan "SIM A" (wizard) atau "SIM A — …" (import). */
const isLicenseNote = (note: string | null, type: DrivingLicenseType) => {
  const label = drivingLicenseDocumentNote(type);
  return note === label || Boolean(note?.startsWith(`${label} — `));
};

/** Label dokumen untuk riwayat ubahan: SIM per jenis, sertifikat per nama, lainnya label enum lama. */
const documentLabelOf = (doc: {
  type: DocumentType;
  note: string | null;
  trainingId: string | null;
}) =>
  doc.trainingId && doc.note
    ? `Sertifikat ${doc.note}`
    : doc.note && DRIVING_LICENSE_TYPES.some((t) => isLicenseNote(doc.note, t))
      ? (doc.note.split(" — ")[0] ?? doc.note)
      : DOCUMENT_TYPE_LABELS[doc.type];

/** Jenis SIM untuk dokumen (dari catatannya), atau null bila bukan dokumen SIM. */
const licenseTypeOfDocument = (doc: { note: string | null; documentType: { code: string } }) =>
  doc.documentType.code === "SIM"
    ? (DRIVING_LICENSE_TYPES.find((type) => isLicenseNote(doc.note, type)) ?? null)
    : null;

/**
 * ONB W3: data kerja dari HR + jawaban pemeriksaan calon. Hanya calon (Q5: mode lengkapi tanpa kartu —
 * data kerja karyawan terdaftar diubah lewat menu Karyawan).
 */
function workCheckOf(row: repo.SelfRow, mode: Mode | null) {
  if (mode !== "candidate" || isLinkCandidate(row)) return null;
  return {
    companyName: row.company.name,
    departmentName: row.position.department.name,
    positionName: row.position.name,
    employmentStatusName: row.employmentStatus.name,
    joinDate: row.joinDate.toISOString().slice(0, 10),
    employeeNumber: row.employeeNumber,
    checkedAt: row.onboardingWorkCheckedAt?.toISOString() ?? null,
    note: row.onboardingWorkNote,
  };
}

export async function describeOnboarding(
  row: repo.SelfRow,
  storage: StorageAdmin,
  viewerAccountId: string | null,
  /** Reviewer HR: kekurangan dinilai dengan aturan setuju (ONB-D4), sama dengan yang ditegakkan saat Setujui. */
  options: { stage?: "approve" } = {},
) {
  const { mode, editable: rawEditable } = modeOf(row);
  const editable = viewerAccountId !== null && rawEditable;
  const revision = activeRevision(row);
  const [docUrls, photoUrls] = await Promise.all([
    row.documents.length > 0
      ? storage.createSignedUrls(
          EMPLOYEE_DOCUMENT_BUCKET,
          row.documents.map((d) => d.storagePath),
          URL_TTL_SECONDS,
        )
      : Promise.resolve(new Map<string, string>()),
    row.photoPath
      ? storage.createSignedUrls(EMPLOYEE_PHOTO_BUCKET, [row.photoPath], URL_TTL_SECONDS)
      : Promise.resolve(new Map<string, string>()),
  ]);
  const missing: MissingItem[] = !mode
    ? []
    : options.stage === "approve"
      ? onboardingCompleteness(snapshotOf(row), { stage: "approve", group: groupOf(row) })
      : wizardMissing(row);
  return {
    employeeId: row.id,
    /** ONB-D10: profil isian (langkah, field & dokumen wajib) = `ONBOARDING_PROFILES[profile]`. */
    profile: groupOf(row),
    status: row.onboardingStatus,
    mode,
    editable,
    submittedAt: row.completionSubmittedAt?.toISOString() ?? null,
    revision,
    personal: personalOf(row),
    emergency: {
      name: row.emergencyContactName,
      relationship: row.emergencyContactRelationship,
      phone: row.emergencyPhone,
      address: row.personal?.emergencyContactAddress ?? null,
      contact2Name: row.personal?.emergencyContact2Name ?? null,
      contact2Relationship: row.personal?.emergencyContact2Relationship ?? null,
      contact2Phone: row.personal?.emergencyContact2Phone ?? null,
      contact2Address: row.personal?.emergencyContact2Address ?? null,
    },
    family: row.familyMembers.map((m) => ({
      id: m.id,
      name: m.name,
      relationship: m.relationship,
      birthDate: iso(m.birthDate),
      phoneNumber: m.phoneNumber,
      gender: m.gender,
      birthPlace: m.birthPlace,
      education: m.education,
      occupation: m.occupation,
      ageAtEntry: m.ageAtEntry,
      workAddress: m.workAddress,
      relationDetail: m.relationDetail,
      isDeceased: m.isDeceased,
    })),
    bank: {
      bankName: row.bankAccount?.bankName ?? null,
      accountNumber: row.bankAccount?.accountNumber ?? null,
      accountHolder: row.bankAccount?.accountHolder ?? null,
    },
    educations: row.educations.map((e) => ({
      id: e.id,
      level: e.level,
      schoolName: e.schoolName,
      major: e.major,
      graduationYear: e.graduationYear,
      entryYear: e.entryYear,
    })),
    trainings: row.trainings.map((t) => ({
      id: t.id,
      trainingField: t.trainingField,
      organizer: t.organizer,
      trainingYear: t.trainingYear,
      certificateNumber: t.certificateNumber,
    })),
    drivingLicenses: licensesOf(row),
    workExperiences: row.workExperiences.map((w) => ({
      id: w.id,
      companyName: w.companyName,
      position: w.position,
      startYear: w.startYear,
      endYear: w.endYear,
    })),
    documents: row.documents.map((d) => ({
      id: d.id,
      type: d.type,
      // W2b: jenis katalog (SIM, CERT_*), jenis SIM & baris sertifikat yang dilampiri.
      code: d.documentType.code,
      licenseType: licenseTypeOfDocument(d),
      trainingId: d.trainingId,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      url: docUrls.get(d.storagePath) ?? null,
      // Dokumen unggahan HR tidak bisa dihapus sendiri, termasuk saat masih calon.
      removable:
        editable &&
        (!revision || Boolean(revision.notes.documents)) &&
        d.uploadedBy === viewerAccountId,
    })),
    photoUrl: row.photoPath ? (photoUrls.get(row.photoPath) ?? null) : null,
    missing,
    workCheck: workCheckOf(row, mode),
    employment: await employmentOf(row, viewerAccountId !== null),
  };
}
export type MyOnboarding = Awaited<ReturnType<typeof describeOnboarding>>;

/** W4c: langkah Kepegawaian pendaftar link; calon memilih jabatan dari jabatan PT link (D-052). */
async function employmentOf(row: repo.SelfRow, forCandidate: boolean) {
  if (!isLinkCandidate(row)) return null;
  return {
    companyName: row.company.name,
    employmentStatusName: row.employmentStatus.name,
    positionId: row.positionId,
    // Hanya tampilan calon yang butuh opsi; review HR (viewer null) memakai master data sendiri.
    positionOptions: forCandidate
      ? positionsForCompany(await getMasterLookup(), row.companyId)
      : [],
    joinDate: iso(row.joinDate) as string,
    contractEndDate: iso(row.contractEndDate),
    contractRequired: ONBOARDING_PROFILES[groupOf(row)].contractEndDate,
  };
}

export const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

// ── Simpan draf per bagian ──────────────────────────────────────────────────────────────────

export async function saveSection(ctx: WizardContext, section: WizardSaveSection, body: unknown) {
  await assertAuditRate(
    ctx.actor.accountId,
    ["employee.onboarding.self_update"],
    SAVE_PER_HOUR,
    HOUR_MS,
  );
  // Berkas dokumen unggahan sendiri yang ikut terhapus (SIM/sertifikasi dihapus) → dibuang setelah commit.
  const removedPaths: string[] = [];
  await employeeRepo.withTransaction(async (tx) => {
    // Dibaca & dikunci di dalam transaksi: dua simpan bersamaan (dua tab) tidak saling menimpa hasil cek
    // mode lengkapi / pencocokan baris.
    const state = await loadMine(ctx, tx);
    if (section === "employment" && (!isLinkCandidate(state.row) || !state.editable)) {
      throw new BusinessRuleError("Bagian ini tidak berlaku.", [
        { path: "section", message: "SECTION_NOT_APPLICABLE" },
      ]);
    }
    // SIM & sertifikasi dinilai HR di bawah "Dokumen" (catatan revisi bagian itu membuka langkah ini).
    assertEditable(state, section === "credentials" ? "documents" : section);
    assertSectionApplies(state.row, section);
    const { row, mode } = state;
    const completion = mode === "completion";
    const sections = [
      "WORK",
      "EMERGENCY",
      "PERSONAL",
      "FAMILY",
      "BANK",
      "EDUCATION",
      "TRAINING",
      "WORK_EXPERIENCE",
    ] as const;
    const before = completion ? await fieldSnapshot(tx, row.id, sections) : null;
    switch (section) {
      case "employment": {
        const input = parseSection(onboardingEmploymentSchema, body);
        const range = linkJoinDateRange();
        if (
          input.joinDate !== iso(row.joinDate) &&
          (input.joinDate < range.min || input.joinDate > range.max)
        )
          throw new ValidationError([
            { path: "joinDate", message: "Tanggal masuk di luar rentang yang diizinkan." },
          ]);
        if (!positionAllowedForCompany(await getMasterLookup(tx), input.positionId, row.companyId))
          throw new ValidationError([
            { path: "positionId", message: "Jabatan tidak tersedia untuk perusahaan ini." },
          ]);
        await employeeRepo.updateEmployee(tx, row.id, {
          positionId: input.positionId,
          joinDate: new Date(`${input.joinDate}T00:00:00.000Z`),
          contractEndDate:
            ONBOARDING_PROFILES[groupOf(row)].contractEndDate && input.contractEndDate
              ? new Date(`${input.contractEndDate}T00:00:00.000Z`)
              : null,
        });
        break;
      }
      case "personal": {
        const input = parseSection(personalSectionSchema, body);
        // ONB-D10: profil eksternal hanya menyimpan field yang ditanyakan (klien lama/tab basi dibuang diam-diam).
        const profile = ONBOARDING_PROFILES[groupOf(row)];
        if (!profile.taxIds) {
          const asked = new Set<string>([
            "fullName",
            ...profile.personalSubmit.map(([key]) => key),
          ]);
          for (const key of Object.keys(input))
            if (!asked.has(key)) delete (input as Record<string, unknown>)[key];
        }
        if (completion) assertOnlyEmpty(personalOf(row), input);
        await repo.updateEmployeeBasics(tx, row.id, {
          ...(input.fullName ? { fullName: input.fullName } : {}),
          ...(input.gender !== undefined ? { gender: input.gender } : {}),
          ...(input.phoneNumber !== undefined ? { phoneNumber: input.phoneNumber } : {}),
        });
        const { fullName: _f, gender: _g, phoneNumber: _p, birthDate, ...rest } = input;
        try {
          await repo.upsertPersonal(tx, row.id, {
            ...rest,
            ...(birthDate !== undefined
              ? { birthDate: birthDate ? new Date(`${birthDate}T00:00:00.000Z`) : null }
              : {}),
          });
        } catch (error) {
          // Jalur swalayan: selalu pesan umum. Status/PT pemilik bentrok adalah data pihak ketiga, hanya untuk
          // HR/SA (rethrowUnique di jalur HR & persetujuan ubah data). Satu-satunya kolom unik di sini = NIK KTP.
          if (isUniqueViolation(error))
            throw new ConflictError("NIK KTP sudah dipakai karyawan lain.");
          throw error;
        }
        // ONB-D5: calon yang tidak (lagi) menikah tidak menyimpan suami/istri. Mode lengkapi: data import tetap.
        if (!completion && input.maritalStatus !== undefined && input.maritalStatus !== "MARRIED")
          await repo.deleteSpouses(tx, row.id);
        break;
      }
      case "emergency": {
        const input = parseSection(emergencySectionSchema, body);
        if (!ONBOARDING_PROFILES[groupOf(row)].emergencyDetail) {
          // ONB-D10: eksternal tanpa alamat & kontak darurat 2.
          input.address = undefined;
          input.contact2Name = undefined;
          input.contact2Relationship = undefined;
          input.contact2Phone = undefined;
          input.contact2Address = undefined;
        }
        // KD2 dinilai atas nilai tersimpan + kiriman (bukan body saja): ada yang terisi → nama & HP wajib.
        const stored = row.personal;
        const second = {
          contact2Name:
            input.contact2Name !== undefined ? input.contact2Name : stored?.emergencyContact2Name,
          contact2Relationship:
            input.contact2Relationship !== undefined
              ? input.contact2Relationship
              : stored?.emergencyContact2Relationship,
          contact2Phone:
            input.contact2Phone !== undefined
              ? input.contact2Phone
              : stored?.emergencyContact2Phone,
          contact2Address:
            input.contact2Address !== undefined
              ? input.contact2Address
              : stored?.emergencyContact2Address,
        };
        if (Object.values(second).some(filled)) {
          const issues = [
            ...(filled(second.contact2Name)
              ? []
              : [{ path: "contact2Name", message: "Nama kontak darurat 2 wajib diisi." }]),
            ...(filled(second.contact2Phone)
              ? []
              : [{ path: "contact2Phone", message: "No. HP kontak darurat 2 wajib diisi." }]),
          ];
          if (issues.length > 0) throw new ValidationError(issues);
        }
        if (completion)
          assertOnlyEmpty(
            {
              name: row.emergencyContactName,
              relationship: row.emergencyContactRelationship,
              phone: row.emergencyPhone,
              address: row.personal?.emergencyContactAddress,
              contact2Name: row.personal?.emergencyContact2Name,
              contact2Relationship: row.personal?.emergencyContact2Relationship,
              contact2Phone: row.personal?.emergencyContact2Phone,
              contact2Address: row.personal?.emergencyContact2Address,
            },
            input,
          );
        await repo.updateEmployeeBasics(tx, row.id, {
          ...(input.name !== undefined ? { emergencyContactName: input.name } : {}),
          ...(input.relationship !== undefined
            ? { emergencyContactRelationship: input.relationship }
            : {}),
          ...(input.phone !== undefined ? { emergencyPhone: input.phone } : {}),
        });
        const personal: repo.PersonalData = {};
        if (input.address !== undefined) personal.emergencyContactAddress = input.address;
        if (input.contact2Name !== undefined) personal.emergencyContact2Name = input.contact2Name;
        if (input.contact2Relationship !== undefined)
          personal.emergencyContact2Relationship = input.contact2Relationship;
        if (input.contact2Phone !== undefined)
          personal.emergencyContact2Phone = input.contact2Phone;
        if (input.contact2Address !== undefined)
          personal.emergencyContact2Address = input.contact2Address;
        if (Object.keys(personal).length) await repo.upsertPersonal(tx, row.id, personal);
        break;
      }
      case "family": {
        const input = parseSection(familySectionSchema, body);
        // ONB-D5: calon tidak menikah → suami/istri ditolak per baris (status diubah di Data pribadi).
        if (!completion && row.personal?.maritalStatus !== "MARRIED") {
          const spouses = input.members.flatMap((m, index) =>
            m.relationship === "SPOUSE"
              ? [
                  {
                    path: `members.${index}.relationship`,
                    message:
                      "Status perkawinan bukan menikah; hapus data suami/istri atau ubah status di Data pribadi.",
                  },
                ]
              : [],
          );
          if (spouses.length > 0)
            throw new BusinessRuleError("Data suami/istri hanya untuk status menikah.", spouses);
        }
        if (completion) {
          // Sama dengan repo.replaceFamily: baris ber-id diklaim dulu, lalu baris tanpa id dicocokkan nama +
          // hubungan dengan baris lama yang belum diklaim. Nama dibandingkan tanpa beda huruf/spasi.
          const normalize = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
          const claimed = new Set(input.members.flatMap((m) => (m.id ? [m.id] : [])));
          for (const [index, member] of input.members.entries()) {
            const current = member.id
              ? row.familyMembers.find((item) => item.id === member.id)
              : row.familyMembers.find(
                  (item) =>
                    !claimed.has(item.id) &&
                    item.relationship === member.relationship &&
                    normalize(item.name) === normalize(member.name),
                );
            if (!current) continue;
            if (!member.id) claimed.add(current.id);
            const incoming: Record<string, unknown> = {
              name: normalize(member.name),
              relationship: member.relationship,
            };
            for (const field of [
              "birthDate",
              "phoneNumber",
              "gender",
              "birthPlace",
              "education",
              "occupation",
              "ageAtEntry",
              "workAddress",
              "relationDetail",
              "isDeceased",
            ] as const) {
              if (member[field] !== undefined) incoming[field] = member[field];
            }
            assertOnlyEmpty(
              {
                name: normalize(current.name),
                relationship: current.relationship,
                birthDate: iso(current.birthDate),
                phoneNumber: current.phoneNumber,
                gender: current.gender,
                birthPlace: current.birthPlace,
                education: current.education,
                occupation: current.occupation,
                ageAtEntry: current.ageAtEntry,
                workAddress: current.workAddress,
                relationDetail: current.relationDetail,
                isDeceased: current.isDeceased ? true : null,
              },
              incoming,
              `members.${index}`,
            );
          }
        }
        await repo.replaceFamily(
          tx,
          row.id,
          input.members.map((m) => ({
            ...(m.id ? { id: m.id } : {}),
            name: m.name,
            relationship: m.relationship,
            ...(m.birthDate !== undefined
              ? { birthDate: m.birthDate ? new Date(`${m.birthDate}T00:00:00.000Z`) : null }
              : {}),
            ...(m.phoneNumber !== undefined ? { phoneNumber: m.phoneNumber } : {}),
            ...(m.gender !== undefined ? { gender: m.gender } : {}),
            ...(m.birthPlace !== undefined ? { birthPlace: m.birthPlace } : {}),
            ...(m.education !== undefined ? { education: m.education } : {}),
            ...(m.occupation !== undefined ? { occupation: m.occupation } : {}),
            ...(m.ageAtEntry !== undefined ? { ageAtEntry: m.ageAtEntry } : {}),
            ...(m.workAddress !== undefined ? { workAddress: m.workAddress } : {}),
            ...(m.relationDetail !== undefined ? { relationDetail: m.relationDetail } : {}),
            ...(m.isDeceased !== undefined ? { isDeceased: m.isDeceased } : {}),
          })),
          { keepUnsent: completion, onlyEmpty: completion },
        );
        break;
      }
      case "bank": {
        const input = parseSection(bankSectionSchema, body);
        if (completion && row.bankAccount) {
          throw new BusinessRuleError("Rekening sudah terisi; koreksi lewat HR.");
        }
        // Nama bank & nomor rekening disimpan bersama (kolom wajib di tabel rekening).
        if (Boolean(input.bankName) !== Boolean(input.accountNumber)) {
          throw new ValidationError([
            { path: "accountNumber", message: "Isi nama bank dan nomor rekening bersamaan." },
          ]);
        }
        if (input.bankName && input.accountNumber) {
          await repo.upsertBank(tx, row.id, {
            bankName: input.bankName,
            accountNumber: input.accountNumber,
            accountHolder: input.accountHolder ?? null,
          });
        }
        break;
      }
      case "professional": {
        // Sertifikasi (baris Pelatihan) hanya lewat bagian `credentials`, yang menjaga berkas tertautnya.
        if (body && typeof body === "object" && "trainings" in body)
          throw new ValidationError([
            {
              path: "trainings",
              code: "unrecognized_keys",
              message: "Sertifikasi disimpan lewat langkah Dokumen, bukan bagian ini.",
            },
          ]);
        const input = parseSection(professionalSectionSchema, body);
        // Tahun (1950–2100, selesai ≥ mulai) hanya ditegakkan untuk baris baru atau tahun yang diubah: baris
        // lama hasil import yang kebetulan janggal tidak boleh mengunci penyimpanan bagian ini. Baris lama =
        // sama id, atau (tanpa id) isinya sama persis dengan baris yang ada.
        const matchOf = <T extends { id?: string }, C extends { id: string }>(
          item: T,
          rows: C[],
        ) => {
          const { id, ...fields } = item;
          return id
            ? rows.find((current) => current.id === id)
            : rows.find((current) =>
                repo.sameWizardContent(current as Record<string, unknown>, fields),
              );
        };
        const yearIssues: { path: string; message: string }[] = [];
        const checkYears = <T extends { id?: string }, C extends { id: string }>(
          list: string,
          items: T[],
          rows: C[],
          fields: (keyof T & keyof C & string)[],
          message: (field: string) => string,
        ) => {
          for (const [index, item] of items.entries()) {
            const match = matchOf(item, rows);
            for (const field of fields) {
              const value = item[field] as unknown;
              if (value == null) continue;
              if (match && (match[field] as unknown) === value) continue;
              if (!Number.isInteger(value) || (value as number) < 1950 || (value as number) > 2100)
                yearIssues.push({ path: `${list}.${index}.${field}`, message: message(field) });
            }
          }
        };
        const YEAR_MESSAGE = "Tahun harus 4 digit antara 1950–2100.";
        checkYears(
          "educations",
          input.educations,
          row.educations,
          ["graduationYear"],
          () => YEAR_MESSAGE,
        );
        checkYears(
          "educations",
          input.educations,
          row.educations,
          ["entryYear"],
          () => YEAR_MESSAGE,
        );
        checkYears(
          "workExperiences",
          input.workExperiences,
          row.workExperiences,
          ["startYear", "endYear"],
          (field) =>
            field === "startYear" ? "Tahun mulai harus 4 digit antara 1950–2100." : YEAR_MESSAGE,
        );
        for (const [index, item] of input.workExperiences.entries()) {
          if (item.endYear == null || item.endYear >= item.startYear) continue;
          const match = matchOf(item, row.workExperiences);
          if (match && match.startYear === item.startYear && match.endYear === item.endYear)
            continue;
          yearIssues.push({
            path: `workExperiences.${index}.endYear`,
            message: "Tahun selesai tidak boleh sebelum tahun mulai.",
          });
        }
        for (const [index, item] of input.educations.entries()) {
          if (
            item.entryYear == null ||
            item.graduationYear == null ||
            item.graduationYear >= item.entryYear
          )
            continue;
          const match = matchOf(item, row.educations);
          if (
            match &&
            match.entryYear === item.entryYear &&
            match.graduationYear === item.graduationYear
          )
            continue;
          yearIssues.push({
            path: `educations.${index}.graduationYear`,
            message: "Tahun lulus tidak boleh sebelum tahun masuk.",
          });
        }
        if (yearIssues.length > 0) throw new ValidationError(yearIssues);
        if (completion) {
          const assertRows = <T extends { id?: string }, C extends { id: string }>(
            rows: T[],
            currentRows: C[],
            values: (row: T) => Record<string, unknown>,
            currentValues: (row: C) => Record<string, unknown>,
            path: string,
          ) => {
            for (const [index, item] of rows.entries()) {
              const current = item.id
                ? currentRows.find((candidate) => candidate.id === item.id)
                : null;
              if (current)
                assertOnlyEmpty(currentValues(current), values(item), `${path}.${index}`);
            }
          };
          assertRows(
            input.educations,
            row.educations,
            (item) => ({
              level: item.level,
              schoolName: item.schoolName,
              major: item.major ?? null,
              graduationYear: item.graduationYear ?? null,
              ...(item.entryYear !== undefined ? { entryYear: item.entryYear } : {}),
            }),
            (item) => ({
              level: item.level,
              schoolName: item.schoolName,
              major: item.major,
              graduationYear: item.graduationYear,
              entryYear: item.entryYear,
            }),
            "educations",
          );
          assertRows(
            input.workExperiences,
            row.workExperiences,
            (item) => ({
              companyName: item.companyName,
              position: item.position,
              startYear: item.startYear,
              endYear: item.endYear ?? null,
            }),
            (item) => ({
              companyName: item.companyName,
              position: item.position,
              startYear: item.startYear,
              endYear: item.endYear,
            }),
            "workExperiences",
          );
        }
        await repo.upsertProfessional(
          tx,
          row.id,
          {
            educations: input.educations.map((e) => ({
              ...(e.id ? { id: e.id } : {}),
              level: e.level,
              schoolName: e.schoolName,
              major: e.major ?? null,
              graduationYear: e.graduationYear ?? null,
              ...(e.entryYear !== undefined ? { entryYear: e.entryYear } : {}),
            })),
            workExperiences: input.workExperiences.map((w) => ({
              ...(w.id ? { id: w.id } : {}),
              companyName: w.companyName,
              position: w.position,
              startYear: w.startYear,
              endYear: w.endYear ?? null,
            })),
          },
          { keepUnsent: completion, onlyEmpty: completion },
        );
        break;
      }
      case "credentials": {
        const input = parseSection(credentialsSectionSchema, body);
        const current = licensesOf(row);
        let licenses = input.drivingLicenses.map((l) => ({
          type: l.type,
          number: l.number ?? null,
        }));
        if (completion) {
          // Mode lengkapi: SIM hasil import tetap (tidak bisa dihapus sendiri), nomor terisi tidak diubah.
          const changed = licenses.flatMap((l, index) => {
            const number = current.find((c) => c.type === l.type)?.number;
            return number &&
              l.number &&
              repo.normalizeWizardValue(number) !== repo.normalizeWizardValue(l.number)
              ? [
                  {
                    path: `drivingLicenses.${index}.number`,
                    message: "Sudah terisi; koreksi lewat HR.",
                  },
                ]
              : [];
          });
          if (changed.length > 0)
            throw new BusinessRuleError(
              "Data yang sudah terisi tidak bisa diubah sendiri. Hubungi HR untuk mengoreksinya.",
              changed,
            );
          licenses = [
            ...current.filter((c) => !licenses.some((l) => l.type === c.type)),
            ...licenses.map((l) => ({
              type: l.type,
              number: current.find((c) => c.type === l.type)?.number ?? l.number,
            })),
          ];
        }
        // SIM hanya ditulis bila berubah, agar simpan sertifikasi saja tidak menyentuh data SIM (import).
        const licensesChanged =
          JSON.stringify(licenses.map((l) => [l.type, l.number])) !==
          JSON.stringify(current.map((c) => [c.type, c.number]));
        if (licensesChanged) {
          // Jenis SIM yang dihapus: berkas dari HR/import menahan penghapusan (pola sertifikasi); berkas
          // unggahan sendiri (semua versi) ikut diarsipkan. Hanya jenis yang sebelumnya tercatat.
          const removedTypes = current
            .map((c) => c.type)
            .filter((type) => !licenses.some((l) => l.type === type));
          const removedLicenseDocs =
            removedTypes.length === 0
              ? []
              : (await repo.findActiveLicenseDocuments(row.id, tx, { allVersions: true })).filter(
                  (d) => removedTypes.some((type) => isLicenseNote(d.note, type)),
                );
          const foreignLicenseDoc = removedLicenseDocs.find(
            (d) => d.uploadedBy !== ctx.actor.accountId,
          );
          if (foreignLicenseDoc)
            throw new BusinessRuleError(
              `${foreignLicenseDoc.note?.split(" — ")[0] ?? "SIM"} punya berkas dari HR; penghapusan lewat HR.`,
            );
          await repo.saveDrivingLicenses(tx, row.id, licenses, hiddenLicenseValues(row));
          await repo.archiveDocuments(
            tx,
            removedLicenseDocs.map((d) => d.id),
            new Date(),
          );
          removedPaths.push(...removedLicenseDocs.map((d) => d.storagePath));
        }
        // Tahun hanya ditegakkan untuk baris baru/yang diubah (pola ONB-D3).
        const yearIssues = input.certifications.flatMap((item, index) => {
          const value = item.trainingYear;
          if (value == null) return [];
          const match = item.id
            ? row.trainings.find((t) => t.id === item.id)
            : row.trainings.find((t) =>
                repo.sameWizardContent(t as Record<string, unknown>, {
                  trainingField: item.trainingField,
                  certificateNumber: item.certificateNumber ?? null,
                  trainingYear: value,
                }),
              );
          if (match?.trainingYear === value) return [];
          return value < 1950 || value > 2100
            ? [
                {
                  path: `certifications.${index}.trainingYear`,
                  message: "Tahun harus 4 digit antara 1950–2100.",
                },
              ]
            : [];
        });
        if (yearIssues.length > 0) throw new ValidationError(yearIssues);
        const certifications = input.certifications.map((c) => ({
          ...(c.id ? { id: c.id } : {}),
          trainingField: c.trainingField,
          certificateNumber: c.certificateNumber ?? null,
          trainingYear: c.trainingYear ?? null,
        }));
        if (completion) {
          for (const [index, item] of certifications.entries()) {
            const existing = item.id ? row.trainings.find((t) => t.id === item.id) : null;
            if (existing) {
              const { id: _id, ...values } = item;
              assertOnlyEmpty(
                {
                  trainingField: existing.trainingField,
                  certificateNumber: existing.certificateNumber,
                  trainingYear: existing.trainingYear,
                },
                values,
                `certifications.${index}`,
              );
            }
          }
        }
        removedPaths.push(
          ...(await repo.upsertCertifications(
            tx,
            row.id,
            certifications,
            ctx.actor.accountId,
            new Date(),
            { keepUnsent: completion, onlyEmpty: completion },
          )),
        );
        break;
      }
    }
    if (before)
      await recordFieldChanges(tx, {
        employeeId: row.id,
        actorAccountId: ctx.actor.accountId,
        source: "SELF_FILL",
        changes: await diffSnapshots(
          tx,
          before,
          await fieldSnapshot(tx, row.id, sections),
          sections,
        ),
      });
    // Audit tanpa nilai (data pribadi): cukup bagian yang diubah.
    await writeAudit(
      {
        ...auditBase(ctx, row.id),
        action: "employee.onboarding.self_update",
        after: { section },
      },
      tx,
    );
  });
  // Data sudah tersimpan: gagal membuang objek tidak boleh membuat simpan tampak gagal (objek yatim
  // tidak dirujuk baris aktif mana pun).
  if (removedPaths.length > 0)
    await storageOf(ctx)
      .removeObjects(EMPLOYEE_DOCUMENT_BUCKET, removedPaths)
      .catch(() => undefined);
  return getMyOnboarding(ctx);
}

// ── Dokumen ──────────────────────────────────────────────────────────────────────────────────

/** ONB-D10: bagian di luar profil isian status calon (mis. Rekening untuk outsourcing) tidak bisa disimpan. */
function assertSectionApplies(row: repo.SelfRow, section: WizardSaveSection) {
  // Kepegawaian dicek terpisah (hanya pendaftar link, ONB-D12).
  if (section === "employment") return;
  const profile = ONBOARDING_PROFILES[groupOf(row)];
  const applies =
    section === "credentials" ? profile.credentials : profile.sections.includes(section);
  if (!applies)
    throw new BusinessRuleError("Bagian ini tidak diisi untuk status kepegawaian Anda.", [
      { path: "section", message: "SECTION_NOT_APPLICABLE" },
    ]);
}

/** ONB-D10: jenis dokumen di luar profil (mis. KK untuk outsourcing) ditolak sebelum unggah/konfirmasi. */
function assertDocumentApplies(row: repo.SelfRow, type: DocumentType, credential: boolean) {
  const profile = ONBOARDING_PROFILES[groupOf(row)];
  const allowed = credential
    ? profile.credentials
    : !profile.allowedDocuments || profile.allowedDocuments.includes(type);
  if (!allowed)
    throw new BusinessRuleError("Dokumen ini tidak diminta untuk status kepegawaian Anda.", [
      { path: "type", message: "DOCUMENT_NOT_APPLICABLE" },
    ]);
}

export async function createDocumentUploadUrl(
  ctx: WizardContext,
  input: { type: DocumentType; contentType: (typeof EMPLOYEE_DOCUMENT_MIME_TYPES)[number] },
) {
  const state = await loadMine(ctx);
  assertEditable(state, "documents");
  assertDocumentApplies(state.row, input.type, false);
  await assertAuditRate(ctx.actor.accountId, [UPLOAD_URL_ACTION], UPLOADS_PER_HOUR, HOUR_MS);
  const path = `${documentDir(ctx, state.row.id)}${crypto.randomUUID()}.${EXTENSION[input.contentType]}`;
  const upload = await storageOf(ctx).createSignedUploadUrl(EMPLOYEE_DOCUMENT_BUCKET, path);
  // Dicatat supaya bisa dihitung untuk batas frekuensi (tanpa path/isi file).
  await writeAudit({
    ...auditBase(ctx, state.row.id),
    action: UPLOAD_URL_ACTION,
    after: { type: input.type },
  });
  return {
    bucket: EMPLOYEE_DOCUMENT_BUCKET,
    path,
    token: upload.token,
    signedUrl: upload.signedUrl,
    maxBytes: documentMaxBytes(input.type),
  };
}

export async function confirmDocument(
  ctx: WizardContext,
  input: {
    type: DocumentType;
    path: string;
    /** W2b: berkas SIM untuk jenis ini (jenis harus sudah tersimpan di langkah SIM & sertifikasi). */
    licenseType?: DrivingLicenseType | undefined;
    /** W2b: berkas sertifikat untuk baris sertifikasi (Pelatihan) ini. */
    trainingId?: string | undefined;
  },
  now = new Date(),
) {
  const state = await loadMine(ctx);
  assertEditable(state, "documents");
  assertDocumentApplies(
    state.row,
    input.type,
    input.licenseType !== undefined || input.trainingId !== undefined,
  );
  const { row } = state;
  // Jenis katalog, catatan, tautan & label untuk SIM/sertifikat; dokumen lain memakai enum lama.
  let target: {
    type: DocumentType;
    code?: string;
    note?: string;
    trainingId?: string;
    label: string;
    findActive: () => ReturnType<typeof repo.findActiveTrainingDocuments>;
  };
  if (input.licenseType) {
    const licenseType = input.licenseType;
    if (!licensesOf(row).some((l) => l.type === licenseType))
      throw new BusinessRuleError("Simpan jenis SIM ini dulu sebelum mengunggah berkasnya.");
    const note = drivingLicenseDocumentNote(licenseType);
    target = {
      type: "OTHER",
      code: "SIM",
      note,
      label: note,
      findActive: async () =>
        (await repo.findActiveLicenseDocuments(row.id)).filter((d) =>
          isLicenseNote(d.note, licenseType),
        ),
    };
  } else if (input.trainingId) {
    const trainingId = input.trainingId;
    const training = await repo.findTraining(row.id, trainingId);
    if (!training) throw new NotFoundError("Sertifikasi tidak ditemukan; muat ulang halaman.");
    const code = certificationDocumentCode(training.trainingField);
    target = {
      // Sertifikat lainnya punya padanan enum lama; POP/POM/POU tidak (pola import: OTHER).
      type: code === "CERT_OTHER" ? "CERTIFICATE" : "OTHER",
      code,
      note: training.trainingField,
      trainingId,
      label: `Sertifikat ${training.trainingField}`,
      findActive: () => repo.findActiveTrainingDocuments(row.id, trainingId),
    };
  } else {
    const type = input.type;
    target = {
      type,
      label: DOCUMENT_TYPE_LABELS[type],
      findActive: async () =>
        SINGLE_DOCUMENT.includes(type) ? repo.findActiveDocuments(row.id, type) : [],
    };
  }
  // Path wajib milik karyawan ini di lingkungan ini (pola D-037).
  assertOwnedPath(input.path, documentDir(ctx, row.id), "Dokumen tidak valid untuk karyawan ini.");
  await assertUnusedDocumentPath(input.path);
  const storage = storageOf(ctx);
  const upload = await sanitizeUpload(
    storage,
    EMPLOYEE_DOCUMENT_BUCKET,
    input.path,
    // Jenis hasil pemetaan, bukan `input.type`: berkas SIM/sertifikat tidak bisa memakai batas KTP.
    documentUploadRules(EMPLOYEE_DOCUMENT_MIME_TYPES, documentMaxBytes(target.type)),
    () => discardDocumentUpload(storage, input.path),
  );
  const discard = async () => {
    await upload.rollback();
    await discardDocumentUpload(storage, input.path);
  };
  let replaced: Awaited<ReturnType<typeof repo.findActiveDocuments>> = [];
  try {
    replaced = await target.findActive();
    if (replaced.some((d) => d.uploadedBy !== ctx.actor.accountId)) {
      throw new BusinessRuleError(`${target.label} sudah ada; penggantian dilakukan lewat HR.`);
    }
  } catch (error) {
    // Gagal sebelum transaksi (termasuk galat DB) → hasil olahan & objek mentah tidak tertinggal.
    await discard();
    throw error;
  }
  const created = await employeeRepo
    .withTransaction(async (tx) => {
      await repo.archiveDocuments(
        tx,
        replaced.map((d) => d.id),
        now,
      );
      const doc = await repo.createDocument(
        tx,
        {
          employeeId: row.id,
          type: target.type,
          ...(target.note ? { note: target.note } : {}),
          ...(target.trainingId ? { trainingId: target.trainingId } : {}),
          storagePath: upload.path,
          mimeType: upload.contentType,
          sizeBytes: upload.size,
          uploadedBy: ctx.actor.accountId,
        },
        target.code,
      );
      if (state.mode === "completion")
        await recordFieldChanges(tx, {
          employeeId: row.id,
          actorAccountId: ctx.actor.accountId,
          source: "DOCUMENT",
          refId: doc.id,
          changes: [
            {
              section: "DOCUMENT",
              field: "document",
              oldValue: replaced.length ? `${target.label} · v${replaced[0]?.version ?? 1}` : null,
              newValue: `${target.label} · v${doc.version}`,
            },
          ],
        });
      await writeAudit(
        {
          ...auditBase(ctx, row.id),
          action: "employee.document.upload",
          after: { type: target.code ?? target.type, replaced: replaced.length },
        },
        tx,
      );
      return doc;
    })
    .catch(async (error: unknown) => {
      if (await isDocumentPathConflict(error, upload.path)) {
        // Path turunan milik dokumen lain: hanya objek mentah (tak dirujuk siapa pun) yang dibuang.
        if (upload.rewritten) await discardDocumentUpload(storage, input.path);
        throw new ConflictError("File sudah digunakan oleh dokumen lain. Unggah file baru.");
      }
      await discard();
      throw error;
    });
  await upload.commit();
  if (replaced.length > 0) {
    await storage.removeObjects(
      EMPLOYEE_DOCUMENT_BUCKET,
      replaced.map((d) => d.storagePath),
    );
  }
  return { id: created.id };
}

export async function deleteDocument(ctx: WizardContext, documentId: string, now = new Date()) {
  const state = await loadMine(ctx);
  assertEditable(state, "documents");
  const doc = await repo.findDocument(documentId);
  if (!doc || doc.employeeId !== state.row.id || doc.deletedAt) {
    throw new NotFoundError("Dokumen tidak ditemukan.");
  }
  if (doc.uploadedBy !== ctx.actor.accountId) {
    throw new BusinessRuleError("Dokumen lama hanya bisa dihapus lewat HR.");
  }
  await employeeRepo.withTransaction(async (tx) => {
    await repo.archiveDocuments(tx, [doc.id], now);
    if (state.mode === "completion")
      await recordFieldChanges(tx, {
        employeeId: state.row.id,
        actorAccountId: ctx.actor.accountId,
        source: "DOCUMENT",
        refId: doc.id,
        changes: [
          {
            section: "DOCUMENT",
            field: "document",
            oldValue: `${documentLabelOf(doc)} · v${doc.version}`,
            newValue: null,
          },
        ],
      });
    await writeAudit(
      {
        ...auditBase(ctx, state.row.id),
        action: "employee.document.delete",
        after: { type: doc.type, label: documentLabelOf(doc) },
      },
      tx,
    );
  });
  await storageOf(ctx).removeObjects(EMPLOYEE_DOCUMENT_BUCKET, [doc.storagePath]);
  return { id: doc.id };
}

// ── ONB W3: calon memeriksa data kerja ────────────────────────────────────────────────────────

const WORK_CHECK_REQUIRED = "Periksa data kerja di langkah Ringkasan sebelum mengirim.";

/**
 * Jawaban kartu "Data kerja": sudah benar, atau koreksi (teks ≤ 500) untuk HR. Calon tidak menulis kolom
 * kerja/NIP langsung; HR memperbaikinya saat Setujui. Boleh diubah selama wizard bisa diedit (termasuk
 * saat revisi). Audit tanpa isi catatan.
 */
export async function saveWorkCheck(ctx: WizardContext, body: unknown, now = new Date()) {
  await assertAuditRate(
    ctx.actor.accountId,
    ["employee.onboarding.self_update"],
    SAVE_PER_HOUR,
    HOUR_MS,
  );
  const input = parseSection(onboardingWorkCheckSchema, body);
  await employeeRepo.withTransaction(async (tx) => {
    const state = await loadMine(ctx, tx);
    assertEditable(state);
    if (state.mode !== "candidate") {
      throw new BusinessRuleError(
        "Data kerja karyawan terdaftar diubah lewat menu Karyawan (tercatat di riwayat).",
      );
    }
    await repo.setWorkCheck(tx, state.row.id, {
      checkedAt: now,
      note: input.correct ? null : (input.note ?? null),
    });
    await writeAudit(
      {
        ...auditBase(ctx, state.row.id),
        action: "employee.onboarding.self_update",
        after: { section: "work", correct: input.correct },
      },
      tx,
    );
  });
  return getMyOnboarding(ctx);
}

// ── Kirim untuk direview ───────────────────────────────────────────────────────────────────────

export async function submitMyOnboarding(ctx: WizardContext, now = new Date()) {
  const state = await loadMine(ctx);
  assertEditable(state);
  const missing = wizardMissing(state.row);
  if (missing.length > 0) {
    throw new BusinessRuleError("Data belum lengkap.", missing);
  }
  // ONB W3: calon wajib menjawab kartu "Data kerja" (sudah benar / perlu dikoreksi) sebelum mengirim.
  if (
    state.mode === "candidate" &&
    !isLinkCandidate(state.row) &&
    !state.row.onboardingWorkCheckedAt
  ) {
    throw new BusinessRuleError(WORK_CHECK_REQUIRED, [
      { section: "work", field: "workCheck", message: WORK_CHECK_REQUIRED },
    ]);
  }
  await employeeRepo.withTransaction(async (tx) => {
    if (state.mode === "candidate") {
      await onboardingRepo.setStatus(tx, state.row.id, "SUBMITTED");
      await onboardingRepo.addEvent(tx, {
        employeeId: state.row.id,
        fromStatus: state.row.onboardingStatus,
        toStatus: "SUBMITTED",
        actorAccountId: ctx.actor.accountId,
      });
    } else {
      await repo.markCompletionSubmitted(tx, state.row.id, now);
    }
    await writeAudit(
      {
        ...auditBase(ctx, state.row.id),
        action: "employee.onboarding.submit",
        after: { mode: state.mode },
      },
      tx,
    );
  });
  // Setelah commit; notify() tidak pernah melempar. Tanpa data sensitif (nama & nomor induk saja).
  const reviewers = await listOnboardingReviewers(
    state.row.companyId,
    new Date(),
    state.row.workLocation?.isHeadOffice ?? false,
  );
  await notify({
    recipients: reviewers.filter((r) => r.accountId !== ctx.actor.accountId),
    type: "employee.onboarding_submitted",
    title: "Data onboarding menunggu review",
    body: `${state.row.fullName} (${state.row.employeeNumber ?? "NIP belum ada"}) mengirim data ${
      state.mode === "candidate" ? "calon karyawan" : "kelengkapan karyawan"
    } untuk diperiksa.`,
    link: `/penerimaan/${state.row.id}`,
    email: true,
  });
  return getMyOnboarding(ctx);
}
