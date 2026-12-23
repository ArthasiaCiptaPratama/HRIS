import { KTP_MAX_SIZE_MB } from "@hris/shared";
import type { Actor } from "../../core/access/index.ts";
import { assertAuditRate, writeAudit } from "../../core/audit.ts";
import {
  AppError,
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors.ts";
import { UNCONFIGURED_DRIVE } from "../../core/google-drive.ts";
import {
  assertOwnedPath,
  EMPLOYEE_DOCUMENT_BUCKET,
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  EMPLOYEE_PHOTO_BUCKET,
  EMPLOYEE_PHOTO_MAX_BYTES,
  EMPLOYEE_PHOTO_MIME_TYPES,
  UNCONFIGURED_STORAGE,
} from "../../core/storage.ts";
import {
  DOCUMENT_MAX_PIXELS,
  documentUploadRules,
  imageDimensions,
  PHOTO_MAX_PIXELS,
  type PreparedFile,
  prepareDocument,
  preparePhoto,
  removeQuietly,
  SOURCE_MAX_BYTES,
  sanitizeUpload,
  sniffMime,
  UPLOAD_EXTENSION,
  type UploadRules,
} from "../employee/index.ts";
import * as policy from "./external-worker.policy.ts";
import * as repository from "./external-worker.repository.ts";
import type { FileKind, FileQueue, FileUploadType } from "./external-worker.schema.ts";
import {
  assertActive,
  auditBase,
  FILE_URL_TTL_SECONDS,
  getWorker,
  loadForWrite,
  loadInScope,
  type RequestContext,
  scopeWhere,
} from "./external-worker.service.ts";

// EXT-D9: KTP & foto tenaga eksternal. Baris berkas = antrean Google Drive sekaligus berkas akhir.
// Urutan ganti berkas selalu: objek baru diunggah → DB disimpan → objek lama dihapus.

/** Request pendek (batas idle proxy); layar memanggil lagi sampai antrean habis. */
const BUDGET_MS = 8_000;
const MAX_PER_CALL = 10;
/** Klaim lebih lama dari ini dianggap terputus dan boleh diambil proses lain. */
export const STALE_MS = 5 * 60_000;
const UPLOADS_PER_HOUR = 60;
const UPLOAD_URL_ACTION = "external_worker.file.upload_url";
const MB = 1024 * 1024;

/** Tidak pernah didekode; `prepare*` memberi alasan yang lebih jelas. */
const UNREADABLE = new Set(["image/heic", "image/webp", "application/octet-stream"]);

const FILES: Record<
  FileKind,
  { bucket: string; maxBytes: number; maxPixels: number; allowed: readonly string[] }
> = {
  KTP: {
    bucket: EMPLOYEE_DOCUMENT_BUCKET,
    maxBytes: KTP_MAX_SIZE_MB * MB,
    maxPixels: DOCUMENT_MAX_PIXELS,
    allowed: EMPLOYEE_DOCUMENT_MIME_TYPES,
  },
  PHOTO: {
    bucket: EMPLOYEE_PHOTO_BUCKET,
    maxBytes: EMPLOYEE_PHOTO_MAX_BYTES,
    maxPixels: PHOTO_MAX_PIXELS,
    allowed: EMPLOYEE_PHOTO_MIME_TYPES,
  },
};

const storageOf = (ctx: RequestContext) => ctx.storage ?? UNCONFIGURED_STORAGE;
const driveOf = (ctx: RequestContext) => ctx.googleDrive ?? UNCONFIGURED_DRIVE;
const dirOf = (ctx: RequestContext, workerId: string) =>
  `${ctx.storagePathPrefix ?? ""}external/${workerId}/`;
const newPath = (ctx: RequestContext, workerId: string, contentType: string) =>
  `${dirOf(ctx, workerId)}${crypto.randomUUID()}.${UPLOAD_EXTENSION[contentType]}`;

/** Berkas yang boleh ditulis aktor, dihitung ulang di setiap panggilan (izin bisa dicabut di tengah). */
function writableWhere(actor: Actor) {
  if (!policy.canManageExternalWorkers(actor)) throw new ForbiddenError();
  const kinds = (["KTP", "PHOTO"] as const).filter((k) => policy.canWriteExternalFile(actor, k));
  return { kind: { in: [...kinds] }, externalWorker: scopeWhere(actor) };
}

export async function getFileQueue(ctx: RequestContext): Promise<FileQueue> {
  const where = writableWhere(ctx.actor);
  const [counts, failed] = await Promise.all([
    repository.countFiles(where),
    repository.listFailedFiles(where, 50),
  ]);
  return {
    driveConfigured: driveOf(ctx).configured,
    pending: (counts.get("PENDING") ?? 0) + (counts.get("PROCESSING") ?? 0),
    failed: counts.get("FAILED") ?? 0,
    problems: failed.map((r) => ({
      workerId: r.externalWorkerId,
      fullName: r.externalWorker.fullName,
      kind: r.kind,
      reason: r.reason,
    })),
  };
}

function assertDrive(ctx: RequestContext) {
  if (!driveOf(ctx).configured)
    throw new BusinessRuleError(
      "Google Drive belum dikonfigurasi di server. Berkas tetap di antrean dan bisa diambil nanti.",
    );
}

export async function processFiles(
  ctx: RequestContext,
  input: { retryFailed?: boolean | undefined } = {},
  now = Date.now,
): Promise<FileQueue> {
  const where = writableWhere(ctx.actor);
  assertDrive(ctx);
  if (input.retryFailed) await repository.requeueFiles({ ...where, status: "FAILED" });
  const started = now();
  await repository.failExhaustedFiles(where, new Date(started), new Date(started - STALE_MS));
  let processed = 0;
  let races = 0;
  while (processed < MAX_PER_CALL && now() - started < BUDGET_MS && races < 5) {
    const claim = await repository.claimFile(where, new Date(now()), new Date(now() - STALE_MS));
    if (claim === "empty") break;
    if (claim === "lost") {
      races += 1;
      continue;
    }
    await processClaim(ctx, claim);
    processed += 1;
  }
  return getFileQueue(ctx);
}

/** "Ambil ulang" satu berkas yang gagal/dilewati, dari tautan Drive yang sama. */
export async function retryFile(ctx: RequestContext, workerId: string, kind: FileKind) {
  await assertCanWrite(ctx, workerId, kind);
  assertDrive(ctx);
  const where = { externalWorkerId: workerId, kind };
  const requeued = await repository.requeueFiles({
    ...where,
    status: { in: ["FAILED", "SKIPPED"] },
    driveFileIds: { isEmpty: false },
  });
  if (requeued === 0)
    throw new ConflictError("Berkas ini tidak perlu atau tidak bisa diambil ulang.");
  const claim = await repository.claimFile(where, new Date(), new Date(Date.now() - STALE_MS));
  // "lost" = proses lain sudah mengambilnya; statusnya terlihat di detail.
  if (typeof claim !== "string") await processClaim(ctx, claim);
  return getWorker(ctx, workerId);
}

async function processClaim(ctx: RequestContext, claim: repository.FileClaim) {
  try {
    const prepared = await fetchFromDrive(ctx, claim);
    if ("skip" in prepared) {
      await repository.finishFile(claim, { status: "SKIPPED", reason: prepared.skip });
      return;
    }
    const { externalWorkerId: workerId, kind } = claim;
    const storage = storageOf(ctx);
    const path = newPath(ctx, workerId, prepared.contentType);
    await storage.uploadObject(FILES[kind].bucket, path, prepared.bytes, prepared.contentType);
    const saved = await repository
      .withTransaction(async (tx) => {
        await repository.lock(tx, workerId);
        const mine = await repository.finishFile(
          claim,
          { status: "DONE", reason: null, storagePath: path, contentType: prepared.contentType },
          tx,
        );
        if (mine) await auditFileUpdate(ctx, workerId, kind, "drive", false, tx);
        return mine;
      })
      .catch(async (error: unknown) => {
        await removeQuietly(storage, FILES[kind].bucket, path);
        throw error;
      });
    // Klaim sudah diambil proses lain atau berkasnya diganti HR: hasil ini dibuang.
    if (!saved) await removeQuietly(storage, FILES[kind].bucket, path);
  } catch (error) {
    const message = error instanceof Error ? error.message : "kesalahan tidak dikenal";
    const reason = error instanceof AppError ? message : `Gagal diproses: ${message}`;
    await repository.finishFile(claim, {
      status: "FAILED",
      // ID Drive tidak boleh tampil di pesan.
      reason: claim.driveFileIds
        .reduce((text, id) => text.replaceAll(id, "…"), reason)
        .slice(0, 300),
    });
  }
}

async function fetchFromDrive(
  ctx: RequestContext,
  { kind, driveFileIds }: repository.FileClaim,
): Promise<PreparedFile> {
  const drive = driveOf(ctx);
  // Foto cukup satu; KTP boleh beberapa gambar (digabung jadi satu PDF).
  const ids = kind === "PHOTO" ? driveFileIds.slice(0, 1) : driveFileIds;
  const files: Uint8Array[] = [];
  for (const id of ids) {
    const meta = await drive.getMeta(id);
    if (!meta)
      throw new BusinessRuleError(
        "File di Google Drive tidak bisa dibuka. Minta admin HRIS memastikan folder file Form sudah dibagikan ke akun HRIS.",
      );
    if (meta.mimeType.startsWith("application/vnd.google-apps"))
      return { skip: "Tautan ini dokumen Google, bukan file. Unggah berkasnya di sini." };
    if (meta.size > SOURCE_MAX_BYTES)
      return { skip: "File di Google Drive lebih dari 20 MB. Unggah berkasnya di sini." };
    files.push(await drive.download(id));
  }
  const { allowed, maxBytes, maxPixels } = FILES[kind];
  // Batas yang sama dengan unggahan, diperiksa dari header sebelum gambar didekode.
  for (const bytes of files) {
    const mime = sniffMime(bytes);
    if (mime === "application/pdf" || UNREADABLE.has(mime)) continue;
    const size = imageDimensions(bytes);
    const pixels = size ? size.width * size.height : 0;
    if (pixels <= 0 || pixels > maxPixels)
      return {
        skip: "Gambar ini tidak bisa dibaca atau resolusinya terlalu besar. Unggah berkasnya di sini.",
      };
  }
  return kind === "PHOTO"
    ? preparePhoto(files[0] as Uint8Array, maxBytes)
    : prepareDocument(files, [...allowed], maxBytes);
}

async function assertCanWrite(ctx: RequestContext, workerId: string, kind: FileKind) {
  if (!policy.canWriteExternalFile(ctx.actor, kind))
    throw new ForbiddenError("Anda tidak berhak mengubah berkas ini.");
  assertActive(await loadInScope(ctx, workerId));
}

function auditFileUpdate(
  ctx: RequestContext,
  workerId: string,
  kind: FileKind,
  source: "drive" | "upload",
  replaced: boolean,
  tx: repository.ExternalTx,
) {
  return writeAudit(
    {
      ...auditBase(ctx),
      action: "external_worker.file.update",
      entityId: workerId,
      after: { kind, source, replaced },
    },
    tx,
  );
}

export async function createFileUploadUrl(
  ctx: RequestContext,
  workerId: string,
  kind: FileKind,
  contentType: FileUploadType,
) {
  await assertCanWrite(ctx, workerId, kind);
  const { bucket, allowed, maxBytes } = FILES[kind];
  if (!allowed.includes(contentType)) throw new BusinessRuleError(invalidMessage(kind));
  await assertAuditRate(ctx.actor.accountId, [UPLOAD_URL_ACTION], UPLOADS_PER_HOUR, 60 * 60_000);
  const path = newPath(ctx, workerId, contentType);
  const { token, signedUrl } = await storageOf(ctx).createSignedUploadUrl(bucket, path);
  await writeAudit({
    ...auditBase(ctx),
    action: UPLOAD_URL_ACTION,
    entityId: workerId,
    after: { kind },
  });
  return { bucket, path, token, signedUrl, maxBytes };
}

const invalidMessage = (kind: FileKind) =>
  kind === "KTP"
    ? `KTP harus PDF, JPG, atau PNG maksimal ${KTP_MAX_SIZE_MB} MB.`
    : "Foto harus JPG, PNG, atau WebP maksimal 2 MB.";

/** Berkas yang sudah diunggah browser → diperiksa isinya, lalu menggantikan berkas lama. */
export async function confirmFile(
  ctx: RequestContext,
  workerId: string,
  kind: FileKind,
  rawPath: string,
) {
  await assertCanWrite(ctx, workerId, kind);
  const { bucket, allowed, maxBytes } = FILES[kind];
  assertOwnedPath(rawPath, dirOf(ctx, workerId), "Berkas tidak valid untuk orang ini.");
  const base = documentUploadRules(allowed, maxBytes, invalidMessage(kind));
  const rules: UploadRules = {
    ...base,
    ...(kind === "PHOTO" ? { maxSide: 1024, maxPixels: PHOTO_MAX_PIXELS, forceJpeg: true } : {}),
    isClaimed: (path) => repository.isFilePathUsed(path),
  };
  const storage = storageOf(ctx);
  // Path yang sedang dipakai tidak boleh dibuang sebagai "unggahan mentah".
  const discardRaw = async () => {
    if (!(await repository.isFilePathUsed(rawPath)))
      await removeQuietly(storage, FILES[kind].bucket, rawPath);
  };
  if (await repository.isFilePathUsed(rawPath))
    throw new ConflictError("Berkas ini sudah tersimpan.");
  const file = await sanitizeUpload(storage, bucket, rawPath, rules, discardRaw);
  const oldPath = await repository
    .withTransaction(async (tx) => {
      assertActive(await loadForWrite(ctx, tx, workerId));
      const before = await repository.findFile(workerId, kind, tx);
      await repository.saveUploadedFile(tx, {
        externalWorkerId: workerId,
        kind,
        storagePath: file.path,
        contentType: file.contentType,
        createdBy: ctx.actor.accountId,
      });
      await auditFileUpdate(ctx, workerId, kind, "upload", Boolean(before?.storagePath), tx);
      return before?.storagePath;
    })
    .catch(async (error: unknown) => {
      await file.rollback();
      await discardRaw();
      throw error;
    });
  await file.commit();
  if (oldPath && oldPath !== file.path) await removeQuietly(storage, FILES[kind].bucket, oldPath);
  return getWorker(ctx, workerId);
}

/** Tautan baca berumur pendek; setiap pembukaan dicatat. */
export async function openFile(ctx: RequestContext, workerId: string, kind: FileKind) {
  if (!policy.canReadExternalFile(ctx.actor, kind)) throw new ForbiddenError();
  await loadInScope(ctx, workerId);
  const path = (await repository.findFile(workerId, kind))?.storagePath;
  const url =
    path &&
    (await storageOf(ctx).createSignedUrls(FILES[kind].bucket, [path], FILE_URL_TTL_SECONDS)).get(
      path,
    );
  if (!url) throw new NotFoundError("Berkas tidak tersedia.");
  await writeAudit({
    ...auditBase(ctx),
    action: "external_worker.file.read",
    entityId: workerId,
    after: { kind },
  });
  return { url, expiresInSeconds: FILE_URL_TTL_SECONDS };
}
