import {
  EXTERNAL_PERSONAL_KEYS,
  type ExternalWorkerCreate,
  type ExternalWorkerDeactivate,
  type ExternalWorkerTransfer,
  type ExternalWorkerUpdate,
  normalizeVendorName,
  type PaginationMeta,
} from "@hris/shared";
import { type Actor, isCompanyInScope, isInCompanyScope } from "../../core/access/index.ts";
import { type AuditEntry, writeAudit } from "../../core/audit.ts";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors.ts";
import type { GoogleDriveReader } from "../../core/google-drive.ts";
import { lockNationalIds } from "../../core/national-id-lock.ts";
import {
  EMPLOYEE_PHOTO_BUCKET,
  type StorageAdmin,
  UNCONFIGURED_STORAGE,
} from "../../core/storage.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { findActiveNationalIdOwners } from "../employee/index.ts";
import { getMasterLookup } from "../organization/index.ts";
import * as policy from "./external-worker.policy.ts";
import * as repository from "./external-worker.repository.ts";
import type {
  ExternalWorkerDetail,
  ExternalWorkerDto,
  ListQuery,
} from "./external-worker.schema.ts";

export interface RequestContext {
  actor: Actor;
  requestId?: string | undefined;
  ip?: string | undefined;
  storage?: StorageAdmin;
  storagePathPrefix?: string;
  googleDrive?: GoogleDriveReader;
}

/** Umur tautan baca berkas. */
export const FILE_URL_TTL_SECONDS = 300;

export const NIK_REGISTERED = "NIK sudah terdaftar. Hubungi Super Admin.";
export const NIK_INTERNAL_ACTIVE =
  "NIK ini milik karyawan internal yang masih aktif. Nonaktifkan karyawannya dulu.";

export const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const iso = (date: Date) => date.toISOString().slice(0, 10);

export const auditBase = (ctx: RequestContext): Omit<AuditEntry, "action"> => ({
  actorAccountId: ctx.actor.accountId,
  requestId: ctx.requestId ?? null,
  ip: ctx.ip ?? null,
  entityType: "external_worker.worker",
});

export const scopeWhere = (actor: Actor): Prisma.ExternalWorkerWhereInput =>
  actor.companyIds === null ? {} : { companyId: { in: [...actor.companyIds] } };

function toDto(row: repository.WorkerRow): ExternalWorkerDto {
  return {
    id: row.id,
    type: row.type,
    fullName: row.fullName,
    jobTitle: row.jobTitle,
    vendor: row.vendor,
    company: row.company,
    joinDate: iso(row.joinDate),
    isActive: row.isActive,
    endDate: row.endDate ? iso(row.endDate) : null,
  };
}

function assertCanView(actor: Actor) {
  if (!policy.canViewExternalWorkers(actor)) throw new ForbiddenError();
}

/** Aksi HR ke PT tertentu: PT dalam cakupan dan masih dipakai. */
export async function assertTargetCompany(
  actor: Actor,
  companyId: string,
  tx?: repository.ExternalTx,
) {
  if (!isCompanyInScope(actor, companyId))
    throw new ForbiddenError("PT ini di luar cakupan akses Anda.");
  const company = (await getMasterLookup(tx)).companies.get(companyId);
  if (!company || company.deleted)
    throw new BusinessRuleError("Perusahaan tidak ditemukan atau sudah tidak dipakai.");
}

export function assertCanAdd(actor: Actor) {
  if (!policy.canWriteExternalPersonal(actor))
    throw new ForbiddenError(
      "Menambah tenaga eksternal butuh izin ubah data pribadi (employee.personal.write).",
    );
}

export async function listWorkers(
  ctx: RequestContext,
  query: ListQuery,
): Promise<{ rows: ExternalWorkerDto[]; meta: PaginationMeta }> {
  assertCanView(ctx.actor);
  const contains = query.search && { contains: query.search, mode: "insensitive" as const };
  const { rows, total } = await repository.list(
    {
      AND: [
        scopeWhere(ctx.actor),
        {
          type: query.type,
          vendorId: query.vendorId,
          companyId: query.companyId,
          isActive: query.status === "ALL" ? undefined : query.status === "ACTIVE",
        },
        contains
          ? {
              OR: [
                { fullName: contains },
                { jobTitle: contains },
                { vendor: { name: contains } },
                // Tanpa izin data pribadi, pencarian NIK tidak diproses (hasil kosong = petunjuk).
                ...(policy.canReadExternalPersonal(ctx.actor) && /^\d+$/.test(query.search ?? "")
                  ? [{ nationalId: { startsWith: query.search } }]
                  : []),
              ],
            }
          : {},
      ],
    },
    (query.page - 1) * query.pageSize,
    query.pageSize,
  );
  return {
    rows: rows.map(toDto),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/** Jumlah tenaga eksternal aktif per jenis (sidebar & chip). */
export async function countWorkers(ctx: RequestContext, companyId?: string) {
  assertCanView(ctx.actor);
  const rows = await repository.countByType({
    AND: [scopeWhere(ctx.actor), { isActive: true, ...(companyId ? { companyId } : {}) }],
  });
  const of = (type: ExternalWorkerDto["type"]) =>
    rows.find((r) => r.type === type)?._count._all ?? 0;
  return { VENDOR: of("VENDOR"), OUTSOURCING: of("OUTSOURCING") };
}

/** Master vendor dipakai bersama semua PT (bukan data orang), supaya HR tidak membuat vendor dobel. */
export async function listVendors(ctx: RequestContext) {
  assertCanView(ctx.actor);
  return (await repository.listVendors()).map(({ id, name }) => ({ id, name }));
}

export async function loadInScope(ctx: RequestContext, id: string, tx?: repository.ExternalTx) {
  assertCanView(ctx.actor);
  const row = await repository.find(id, tx);
  // Di luar cakupan = 404, supaya keberadaannya tidak bocor.
  if (!row || !policy.canViewExternalWorker(ctx.actor, row))
    throw new NotFoundError("Tenaga eksternal tidak ditemukan.");
  return row;
}

export async function getWorker(ctx: RequestContext, id: string): Promise<ExternalWorkerDetail> {
  const row = await loadInScope(ctx, id);
  const manage = policy.canManageExternalWorkers(ctx.actor);
  const files = manage ? await repository.listFiles(id) : [];
  const photoPath = files.find((f) => f.kind === "PHOTO")?.storagePath;
  const photoUrls = photoPath
    ? await (ctx.storage ?? UNCONFIGURED_STORAGE).createSignedUrls(
        EMPLOYEE_PHOTO_BUCKET,
        [photoPath],
        FILE_URL_TTL_SECONDS,
      )
    : null;
  return {
    ...toDto(row),
    exitNote: manage ? row.exitNote : null,
    personal: policy.canReadExternalPersonal(ctx.actor)
      ? (Object.fromEntries(
          EXTERNAL_PERSONAL_KEYS.map((key) => {
            const value = row[key];
            return [key, value instanceof Date ? iso(value) : value];
          }),
        ) as NonNullable<ExternalWorkerDetail["personal"]>)
      : null,
    photoUrl: (photoPath && photoUrls?.get(photoPath)) || null,
    files: (["KTP", "PHOTO"] as const).flatMap((kind) => {
      const canRead = policy.canReadExternalFile(ctx.actor, kind);
      const canWrite = policy.canWriteExternalFile(ctx.actor, kind);
      if (!canRead && !canWrite) return [];
      const file = files.find((f) => f.kind === kind);
      const stored = Boolean(file?.storagePath);
      return [
        {
          kind,
          status: file?.status ?? null,
          reason: file?.reason ?? null,
          stored,
          canOpen: canRead && stored,
          canUpload: canWrite && row.isActive,
          canRetry:
            canWrite &&
            row.isActive &&
            (file?.status === "FAILED" || file?.status === "SKIPPED") &&
            file.driveFileIds.length > 0,
        },
      ];
    }),
    can: { manage, writePersonal: policy.canWriteExternalPersonal(ctx.actor) },
  };
}

/** Isian form/import → kolom: tanggal jadi Date, yang tidak dikirim dibiarkan. */
export function toColumns<T extends { birthDate?: string | null; joinDate?: string }>(input: T) {
  const { birthDate, joinDate, ...rest } = input;
  return {
    ...rest,
    ...(birthDate === undefined ? {} : { birthDate: birthDate ? toDate(birthDate) : null }),
    ...(joinDate === undefined ? {} : { joinDate: toDate(joinDate) }),
  };
}

/**
 * EXT-D7: NIK bebas dipakai orang `selfId` (null = orang baru). Mengunci NIK, lalu membaca kedua tabel.
 * Baris orangnya sendiri harus sudah dikunci pemanggil.
 */
async function assertNationalIdFree(
  tx: repository.ExternalTx,
  actor: Actor,
  nationalId: string,
  selfId: string | null,
) {
  await lockNationalIds(tx, [nationalId]);
  const [external] = await repository.findByNationalIds(tx, [nationalId]);
  if (external && external.id !== selfId) {
    if (!isCompanyInScope(actor, external.companyId)) throw new ConflictError(NIK_REGISTERED);
    throw new ConflictError(
      external.isActive
        ? "NIK sudah terdaftar sebagai tenaga eksternal. Ubah atau pindahkan data yang ada."
        : "NIK ini milik tenaga eksternal nonaktif. Aktifkan kembali data lamanya.",
    );
  }
  const [internal] = await findActiveNationalIdOwners(tx, [nationalId]);
  if (internal)
    throw new ConflictError(
      isInCompanyScope(actor, internal) ? NIK_INTERNAL_ACTIVE : NIK_REGISTERED,
    );
}

async function resolveVendor(tx: repository.ExternalTx, ref: ExternalWorkerCreate["vendor"]) {
  if ("name" in ref) {
    if (!normalizeVendorName(ref.name))
      throw new ValidationError([{ path: "vendor", message: "Nama vendor tidak valid." }]);
    return (await repository.findOrCreateVendor(tx, ref.name)).id;
  }
  const vendor = (await repository.listVendors(tx)).find((v) => v.id === ref.id);
  if (!vendor) throw new BusinessRuleError("Vendor tidak ditemukan.");
  return vendor.id;
}

export async function createWorker(ctx: RequestContext, input: ExternalWorkerCreate) {
  assertCanAdd(ctx.actor);
  await assertTargetCompany(ctx.actor, input.companyId);
  const { vendor, ...fields } = input;
  const id = await repository.withTransaction(async (tx) => {
    await assertNationalIdFree(tx, ctx.actor, input.nationalId, null);
    const vendorId = await resolveVendor(tx, vendor);
    const created = await repository.create(tx, {
      ...toColumns(fields),
      joinDate: toDate(input.joinDate),
      vendorId,
      createdBy: ctx.actor.accountId,
      updatedBy: ctx.actor.accountId,
    });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "external_worker.worker.create",
        entityId: created,
        after: { source: "form", type: input.type, companyId: input.companyId, vendorId },
      },
      tx,
    );
    return created;
  });
  return getWorker(ctx, id);
}

/** Kunci baris, baca ulang, dan pastikan aktor boleh mengelola orang ini. */
export async function loadForWrite(ctx: RequestContext, tx: repository.ExternalTx, id: string) {
  if (!policy.canManageExternalWorkers(ctx.actor)) throw new ForbiddenError();
  await repository.lock(tx, id);
  return loadInScope(ctx, id, tx);
}

export function assertActive(row: repository.WorkerRow) {
  if (!row.isActive)
    throw new BusinessRuleError("Data nonaktif hanya arsip. Aktifkan kembali untuk mengubah.");
}

export async function updateWorker(ctx: RequestContext, id: string, input: ExternalWorkerUpdate) {
  const personalSent = EXTERNAL_PERSONAL_KEYS.some((key) => input[key] !== undefined);
  if (personalSent && !policy.canWriteExternalPersonal(ctx.actor))
    throw new ForbiddenError("Ubah data pribadi butuh izin employee.personal.write.");
  await repository.withTransaction(async (tx) => {
    const row = await loadForWrite(ctx, tx, id);
    assertActive(row);
    if (input.nationalId && input.nationalId !== row.nationalId)
      await assertNationalIdFree(tx, ctx.actor, input.nationalId, id);
    const columns = toColumns(input);
    const changed = (Object.keys(columns) as (keyof typeof columns)[]).filter((key) => {
      const [before, after] = [row[key], columns[key]];
      return (
        after !== undefined &&
        (after instanceof Date
          ? after.getTime() !== (before as Date | null)?.getTime()
          : after !== before)
      );
    });
    if (changed.length === 0) return;
    await repository.update(tx, id, { ...columns, updatedBy: ctx.actor.accountId });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "external_worker.worker.update",
        entityId: id,
        // Nama isian saja: nilainya data pribadi.
        after: { changedFields: changed },
      },
      tx,
    );
  });
  return getWorker(ctx, id);
}

export async function transferWorker(
  ctx: RequestContext,
  id: string,
  input: ExternalWorkerTransfer,
) {
  await repository.withTransaction(async (tx) => {
    const row = await loadForWrite(ctx, tx, id);
    assertActive(row);
    await assertTargetCompany(ctx.actor, input.companyId, tx);
    if (input.effectiveDate < iso(row.joinDate))
      throw new BusinessRuleError("Tanggal pindah tidak boleh sebelum tanggal masuk.");
    const next = {
      type: input.type,
      companyId: input.companyId,
      vendorId: await resolveVendor(tx, input.vendor),
    };
    const before = { type: row.type, companyId: row.companyId, vendorId: row.vendorId };
    if (JSON.stringify(next) === JSON.stringify(before))
      throw new BusinessRuleError("Vendor, PT, dan jenis masih sama. Pilih tujuan yang berbeda.");
    await repository.update(tx, id, { ...next, updatedBy: ctx.actor.accountId });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "external_worker.worker.transfer",
        entityId: id,
        before,
        after: { ...next, effectiveDate: input.effectiveDate },
        reason: input.reason,
      },
      tx,
    );
  });
  return getWorker(ctx, id);
}

export async function deactivateWorker(
  ctx: RequestContext,
  id: string,
  input: ExternalWorkerDeactivate,
) {
  await repository.withTransaction(async (tx) => {
    const row = await loadForWrite(ctx, tx, id);
    if (!row.isActive) throw new ConflictError("Tenaga eksternal sudah nonaktif.");
    if (input.endDate < iso(row.joinDate))
      throw new BusinessRuleError("Tanggal selesai tidak boleh sebelum tanggal masuk.");
    await repository.update(tx, id, {
      isActive: false,
      endDate: toDate(input.endDate),
      exitNote: input.note || null,
      updatedBy: ctx.actor.accountId,
    });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "external_worker.worker.deactivate",
        entityId: id,
        after: { isActive: false, endDate: input.endDate },
        reason: input.note || null,
      },
      tx,
    );
  });
  return getWorker(ctx, id);
}

export async function reactivateWorker(ctx: RequestContext, id: string, input: { note?: string }) {
  await repository.withTransaction(async (tx) => {
    const row = await loadForWrite(ctx, tx, id);
    if (row.isActive) throw new ConflictError("Tenaga eksternal sudah aktif.");
    await assertNationalIdFree(tx, ctx.actor, row.nationalId, id);
    await repository.update(tx, id, {
      isActive: true,
      endDate: null,
      exitNote: null,
      updatedBy: ctx.actor.accountId,
    });
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "external_worker.worker.reactivate",
        entityId: id,
        before: { isActive: false, endDate: row.endDate ? iso(row.endDate) : null },
        after: { isActive: true },
        reason: input.note || null,
      },
      tx,
    );
  });
  return getWorker(ctx, id);
}
