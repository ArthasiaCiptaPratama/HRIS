import {
  bankSectionSchema,
  DOCUMENT_TYPE_LABELS,
  type DocumentType,
  emergencySectionSchema,
  familySectionSchema,
  IDENTITY_CHECK_MAX_ATTEMPTS,
  type IdentityCheckState,
  identityCheckInputSchema,
  type MissingItem,
  type OnboardingSection,
  type OnboardingSnapshot,
  onboardingCompleteness,
  personalSectionSchema,
  professionalSectionSchema,
  type ReviewSection,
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
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  EMPLOYEE_PHOTO_BUCKET,
  type StorageAdmin,
  UNCONFIGURED_STORAGE,
} from "../../core/storage.ts";
import { listOnboardingReviewers } from "../iam/index.ts";
import { notify } from "../notification/index.ts";
import {
  assertUnusedDocumentPath,
  discardDocumentUpload,
  isDocumentPathConflict,
} from "./document-storage.ts";
import type { EmployeeTx } from "./employee.repository.ts";
import * as employeeRepo from "./employee.repository.ts";
import { diffSnapshots, fieldSnapshot, recordFieldChanges } from "./field-change.ts";
import {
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
const DOCUMENT_UPLOAD_RULES = documentUploadRules(
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
);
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
function wizardMissing(row: repo.SelfRow): MissingItem[] {
  const snapshot = snapshotOf(row);
  const candidate = modeOf(row).mode === "candidate";
  const submit = onboardingCompleteness(snapshot, { stage: "submit", candidate });
  const revision = activeRevision(row);
  if (!revision) return submit;
  const open = (section: string) => Boolean(revision.notes[section as ReviewSection]);
  const approve = onboardingCompleteness(snapshot, { stage: "approve" });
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
    workExperiences: [],
    documents: [],
    photoUrl: null,
    missing: [],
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
      ? onboardingCompleteness(snapshotOf(row), { stage: "approve" })
      : wizardMissing(row);
  return {
    employeeId: row.id,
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
    })),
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
  };
}
export type MyOnboarding = Awaited<ReturnType<typeof describeOnboarding>>;

const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

// ── Simpan draf per bagian ──────────────────────────────────────────────────────────────────

export async function saveSection(ctx: WizardContext, section: OnboardingSection, body: unknown) {
  await assertAuditRate(
    ctx.actor.accountId,
    ["employee.onboarding.self_update"],
    SAVE_PER_HOUR,
    HOUR_MS,
  );
  await employeeRepo.withTransaction(async (tx) => {
    // Dibaca & dikunci di dalam transaksi: dua simpan bersamaan (dua tab) tidak saling menimpa hasil cek
    // mode lengkapi / pencocokan baris.
    const state = await loadMine(ctx, tx);
    assertEditable(state, section);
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
      case "personal": {
        const input = parseSection(personalSectionSchema, body);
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
          "trainings",
          input.trainings ?? [],
          row.trainings,
          ["trainingYear"],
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
            input.trainings ?? [],
            row.trainings,
            (item) => ({
              trainingField: item.trainingField,
              organizer: item.organizer ?? null,
              trainingYear: item.trainingYear ?? null,
            }),
            (item) => ({
              trainingField: item.trainingField,
              organizer: item.organizer,
              trainingYear: item.trainingYear,
            }),
            "trainings",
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
            trainings: input.trainings?.map((t) => ({
              ...(t.id ? { id: t.id } : {}),
              trainingField: t.trainingField,
              organizer: t.organizer ?? null,
              trainingYear: t.trainingYear ?? null,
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
  return getMyOnboarding(ctx);
}

// ── Dokumen ──────────────────────────────────────────────────────────────────────────────────

export async function createDocumentUploadUrl(
  ctx: WizardContext,
  input: { type: DocumentType; contentType: (typeof EMPLOYEE_DOCUMENT_MIME_TYPES)[number] },
) {
  const state = await loadMine(ctx);
  assertEditable(state, "documents");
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
    maxBytes: EMPLOYEE_DOCUMENT_MAX_BYTES,
  };
}

export async function confirmDocument(
  ctx: WizardContext,
  input: { type: DocumentType; path: string },
  now = new Date(),
) {
  const state = await loadMine(ctx);
  assertEditable(state, "documents");
  const { row } = state;
  // Path wajib milik karyawan ini di lingkungan ini (pola D-037).
  assertOwnedPath(input.path, documentDir(ctx, row.id), "Dokumen tidak valid untuk karyawan ini.");
  await assertUnusedDocumentPath(input.path);
  const storage = storageOf(ctx);
  const upload = await sanitizeUpload(
    storage,
    EMPLOYEE_DOCUMENT_BUCKET,
    input.path,
    DOCUMENT_UPLOAD_RULES,
    () => discardDocumentUpload(storage, input.path),
  );
  const discard = async () => {
    await upload.rollback();
    await discardDocumentUpload(storage, input.path);
  };
  let replaced: Awaited<ReturnType<typeof repo.findActiveDocuments>> = [];
  try {
    if (SINGLE_DOCUMENT.includes(input.type)) {
      replaced = await repo.findActiveDocuments(row.id, input.type);
    }
    if (replaced.some((d) => d.uploadedBy !== ctx.actor.accountId)) {
      throw new BusinessRuleError(
        `${DOCUMENT_TYPE_LABELS[input.type]} sudah ada; penggantian dilakukan lewat HR.`,
      );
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
      const doc = await repo.createDocument(tx, {
        employeeId: row.id,
        type: input.type,
        storagePath: upload.path,
        mimeType: upload.contentType,
        sizeBytes: upload.size,
        uploadedBy: ctx.actor.accountId,
      });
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
              oldValue: replaced.length
                ? `${DOCUMENT_TYPE_LABELS[input.type]} · v${replaced[0]?.version ?? 1}`
                : null,
              newValue: `${DOCUMENT_TYPE_LABELS[input.type]} · v${doc.version}`,
            },
          ],
        });
      await writeAudit(
        {
          ...auditBase(ctx, row.id),
          action: "employee.document.upload",
          after: { type: input.type, replaced: replaced.length },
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
            oldValue: `${DOCUMENT_TYPE_LABELS[doc.type]} · v${doc.version}`,
            newValue: null,
          },
        ],
      });
    await writeAudit(
      {
        ...auditBase(ctx, state.row.id),
        action: "employee.document.delete",
        after: { type: doc.type },
      },
      tx,
    );
  });
  await storageOf(ctx).removeObjects(EMPLOYEE_DOCUMENT_BUCKET, [doc.storagePath]);
  return { id: doc.id };
}

// ── Kirim untuk direview ───────────────────────────────────────────────────────────────────────

export async function submitMyOnboarding(ctx: WizardContext, now = new Date()) {
  const state = await loadMine(ctx);
  assertEditable(state);
  const missing = wizardMissing(state.row);
  if (missing.length > 0) {
    throw new BusinessRuleError("Data belum lengkap.", missing);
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
