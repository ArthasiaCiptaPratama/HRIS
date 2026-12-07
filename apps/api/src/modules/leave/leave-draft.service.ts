import {
  LEAVE_DRAFT_AFTER_START_DAYS,
  LEAVE_DRAFT_INCOMPLETE,
  LEAVE_DRAFT_LIMIT,
  LEAVE_DRAFT_MAX,
  LEAVE_DRAFT_TTL_DAYS,
  type LeaveDraftInput,
  type LeaveLocationPhotoInput,
  leaveRequestInputSchema,
} from "@hris/shared";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.ts";
import type { StorageAdmin } from "../../core/storage.ts";
import type { RequestContext } from "../attendance/index.ts";
import * as policy from "./leave.policy.ts";
import * as repository from "./leave.repository.ts";
import {
  addDays,
  assertAttachment,
  audit,
  createLeaveRequest,
  isCollectiveType,
  LEAVE_ATTACHMENT_BUCKET,
  type LeaveRequestDto,
  selfEmployee,
  toDate,
  toDtos,
  toIso,
} from "./leave.service.ts";

// TM-D79, TM-D81–D84: draf pengajuan cuti. Akses: pemilik + SA (diaudit); lainnya 404.
// Draf tidak pernah melewati aturan pengajuan: kirim = `createLeaveRequest` biasa.

let deps: { storage: StorageAdmin; storagePathPrefix: string } | undefined;
export function configureLeaveDraft(next: { storage: StorageAdmin; storagePathPrefix: string }) {
  deps = next;
}

const DAY_MS = 86_400_000;

/**
 * TM-D82: kedaluwarsa = min(diubah + 30 hari, tanggal mulai + 7 hari pukul 07.00 WIB). 07.00 WIB = 00.00 UTC
 * (`toDate`), bukan tengah malam WIB.
 */
export function draftExpiresAt(updatedAt: Date, startDate: string | null | undefined): Date {
  const ttl = updatedAt.getTime() + LEAVE_DRAFT_TTL_DAYS * DAY_MS;
  if (!startDate) return new Date(ttl);
  return new Date(
    Math.min(ttl, toDate(addDays(startDate, LEAVE_DRAFT_AFTER_START_DAYS)).getTime()),
  );
}

/** Hapus file lampiran yang tidak lagi dipakai pengajuan/draf mana pun; gagal hapus tidak menggagalkan. */
async function removeUnusedAttachments(paths: (string | null)[]) {
  const candidates = [...new Set(paths.filter((p): p is string => !!p))];
  if (candidates.length === 0 || !deps) return;
  const inUse = await repository.attachmentPathsInUse(candidates, []);
  const unused = candidates.filter((p) => !inUse.has(p));
  await deps.storage.removeObjects(LEAVE_ATTACHMENT_BUCKET, unused).catch(() => undefined);
}

/** Pemilik daftar: tanpa `employeeId` (atau diri sendiri) = akun sendiri; milik orang lain hanya SA. */
function ownerOf(ctx: RequestContext, employeeId: string | undefined): string {
  if (!employeeId || employeeId === ctx.actor.employeeId) return selfEmployee(ctx);
  if (!policy.canManageOwnLeaveDraft(ctx.actor, employeeId)) throw new NotFoundError();
  return employeeId;
}

/** TM-D84: setiap akses SA ke milik orang lain diaudit (id saja, tanpa isi). */
async function auditForeign(
  ctx: RequestContext,
  owner: string,
  action: string,
  entityId: string,
  after: Record<string, unknown> = {},
) {
  if (ctx.actor.employeeId === owner) return;
  await audit(ctx, action, entityId, null, { employeeId: owner, ...after });
}

async function assertTypeExists(leaveTypeId: string | null | undefined) {
  if (leaveTypeId && !(await repository.findType(leaveTypeId))) {
    throw new BusinessRuleError("Jenis cuti/izin tidak ditemukan.");
  }
}

// ── Draf ───────────────────────────────────────────────────────────────────────

export interface LeaveDraftDto {
  id: string;
  employeeId: string;
  leaveTypeId: string | null;
  startDate: string | null;
  endDate: string | null;
  reason: string | null;
  attachmentPath: string | null;
  resubmitOfId: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

type DraftRow = NonNullable<Awaited<ReturnType<typeof repository.findDraft>>>;
const draftDto = (row: DraftRow): LeaveDraftDto => ({
  id: row.id,
  employeeId: row.employeeId,
  leaveTypeId: row.leaveTypeId,
  startDate: row.startDate ? toIso(row.startDate) : null,
  endDate: row.endDate ? toIso(row.endDate) : null,
  reason: row.reason,
  attachmentPath: row.attachmentPath,
  resubmitOfId: row.resubmittedFromId,
  expiresAt: row.expiresAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

async function draftFor(ctx: RequestContext, id: string, now: Date): Promise<DraftRow> {
  const row = await repository.findDraft(id, now);
  if (!row || !policy.canManageOwnLeaveDraft(ctx.actor, row.employeeId)) throw new NotFoundError();
  return row;
}

/** Isi draf: jenis harus ada (boleh nonaktif), pengajuan asal milik pemilik, lampiran milik pemilik. */
async function draftData(owner: string, input: LeaveDraftInput, now: Date) {
  await assertTypeExists(input.leaveTypeId);
  if (input.resubmitOfId) {
    const origin = await repository.findRequest(input.resubmitOfId);
    if (origin?.employeeId !== owner) throw new NotFoundError("Pengajuan asal tidak ditemukan.");
  }
  if (input.attachmentPath) {
    await assertAttachment(
      owner,
      { name: "", documentRequiredAfterDays: null },
      0,
      input.attachmentPath,
    );
  }
  const expiresAt = draftExpiresAt(now, input.startDate);
  if (expiresAt <= now) {
    throw new BusinessRuleError(
      `Tanggal mulai sudah lewat lebih dari ${LEAVE_DRAFT_AFTER_START_DAYS} hari; draf tidak bisa disimpan.`,
    );
  }
  return {
    leaveTypeId: input.leaveTypeId ?? null,
    startDate: input.startDate ? toDate(input.startDate) : null,
    endDate: input.endDate ? toDate(input.endDate) : null,
    reason: input.reason || null,
    attachmentPath: input.attachmentPath ?? null,
    resubmittedFromId: input.resubmitOfId ?? null,
    expiresAt,
  };
}

export async function listLeaveDrafts(
  ctx: RequestContext,
  employeeId?: string,
): Promise<LeaveDraftDto[]> {
  const owner = ownerOf(ctx, employeeId);
  const rows = await repository.listDrafts(owner, new Date());
  await auditForeign(ctx, owner, "leave.draft.view", owner, { count: rows.length });
  return rows.map(draftDto);
}

/** Membuat draf hanya untuk diri sendiri. Maks 10 draf aktif (422 `LEAVE_DRAFT_LIMIT`). */
export async function createLeaveDraft(
  ctx: RequestContext,
  input: LeaveDraftInput,
): Promise<LeaveDraftDto> {
  const owner = selfEmployee(ctx);
  const now = new Date();
  const data = await draftData(owner, input, now);
  const row = await repository.withTransaction(async (tx) => {
    await repository.lockEmployeeDrafts(tx, owner);
    if ((await repository.countDrafts(tx, owner, now)) >= LEAVE_DRAFT_MAX) {
      throw new BusinessRuleError(`Draf maksimal ${LEAVE_DRAFT_MAX}. Hapus draf lama dulu.`, [
        { reason: LEAVE_DRAFT_LIMIT },
      ]);
    }
    return repository.createDraft(tx, { employeeId: owner, ...data });
  });
  return draftDto(row);
}

export async function updateLeaveDraft(
  ctx: RequestContext,
  id: string,
  input: LeaveDraftInput,
): Promise<LeaveDraftDto> {
  const now = new Date();
  const row = await draftFor(ctx, id, now);
  const data = await draftData(row.employeeId, input, now);
  // Draf terkirim/dihapus/kedaluwarsa di antara baca & tulis → 404 (bukan 500 dari update).
  const { count } = await repository.updateDraft(id, row.employeeId, now, data);
  const updated = count === 1 ? await repository.findDraft(id, now) : null;
  if (!updated) throw new NotFoundError();
  if (row.attachmentPath !== data.attachmentPath) {
    await removeUnusedAttachments([row.attachmentPath]);
  }
  await auditForeign(ctx, row.employeeId, "leave.draft.update", id);
  return draftDto(updated);
}

export async function deleteLeaveDraft(ctx: RequestContext, id: string): Promise<{ id: string }> {
  const row = await draftFor(ctx, id, new Date());
  await repository.deleteDraft(id, row.employeeId);
  await removeUnusedAttachments([row.attachmentPath]);
  await auditForeign(ctx, row.employeeId, "leave.draft.delete", id);
  return { id };
}

/**
 * Kirim draf = pengajuan biasa (semua aturan: saldo, lampiran, foto lokasi, konflik, ajukan ulang).
 * Kunci idempoten bawaan `draft-<id>`: ulangan setelah respons hilang mengembalikan pengajuan yang sama.
 * Draf dihapus setelah pengajuan tercatat (lampirannya kini dipakai pengajuan, file tetap).
 */
export async function submitLeaveDraft(
  ctx: RequestContext,
  id: string,
  extra: { locationPhoto?: LeaveLocationPhotoInput | undefined },
  idempotencyKey?: string,
): Promise<LeaveRequestDto> {
  const key = idempotencyKey ?? `draft-${id}`;
  const row = await repository.findDraft(id, new Date());
  if (!row) {
    // Draf sudah terkirim (dan dihapus): ulangan dengan kunci yang sama → pengajuan yang tercatat.
    const sent = await repository.findRequestByIdempotencyKey(key);
    if (sent && ctx.actor.employeeId !== null && sent.employeeId === ctx.actor.employeeId) {
      return (await toDtos(ctx, [sent]))[0] as LeaveRequestDto;
    }
    throw new NotFoundError();
  }
  if (!policy.canManageOwnLeaveDraft(ctx.actor, row.employeeId)) throw new NotFoundError();
  if (!policy.canSubmitLeaveDraft(ctx.actor, row.employeeId)) {
    throw new ForbiddenError("Hanya pemilik yang dapat mengirim draf.");
  }
  const type = row.leaveTypeId ? await repository.findType(row.leaveTypeId) : null;
  if (type && !type.isActive) {
    throw new BusinessRuleError(
      `Jenis ${type.name} sudah tidak aktif. Pilih jenis lain di draf lalu kirim lagi.`,
    );
  }
  const draft = draftDto(row);
  const parsed = leaveRequestInputSchema.safeParse({
    leaveTypeId: draft.leaveTypeId ?? undefined,
    startDate: draft.startDate ?? undefined,
    endDate: draft.endDate ?? undefined,
    reason: draft.reason ?? undefined,
    attachmentPath: draft.attachmentPath ?? undefined,
    resubmitOfId: draft.resubmitOfId ?? undefined,
    locationPhoto: extra.locationPhoto,
  });
  // TM-D94: alasan opsional di skema hanya demi Cuti bersama; jenis lain tetap wajib di draf.
  const noReason = !draft.reason && !(type && isCollectiveType(type)) ? ["reason"] : [];
  if (!parsed.success || noReason.length > 0) {
    const fields = [
      ...new Set([
        ...(parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0] ?? ""))),
        ...noReason,
      ]),
    ];
    throw new BusinessRuleError("Draf belum lengkap. Lengkapi lalu kirim lagi.", [
      { reason: LEAVE_DRAFT_INCOMPLETE, fields },
    ]);
  }
  const dto = await createLeaveRequest(ctx, parsed.data, key);
  await repository.deleteDraft(id, row.employeeId);
  return dto;
}

/** TM-D82 cron: hapus draf kedaluwarsa + file lampirannya (kecuali yang dipakai pengajuan/draf lain). */
export async function purgeExpiredLeaveDrafts(
  options: { now?: Date; employeeIds?: string[] } = {},
): Promise<{ purged: number }> {
  const rows = await repository.expiredDrafts(options.now ?? new Date(), options.employeeIds);
  if (rows.length === 0) return { purged: 0 };
  await repository.deleteDrafts(rows.map((r) => r.id));
  await removeUnusedAttachments(rows.map((r) => r.attachmentPath));
  return { purged: rows.length };
}
