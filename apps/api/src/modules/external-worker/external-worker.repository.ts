import { normalizeVendorName } from "@hris/shared";
import { getPrisma } from "../../core/db.ts";
import type { ExternalWorkerFileKind, Prisma } from "../../generated/prisma/client.ts";

export type ExternalTx = Prisma.TransactionClient;

const INCLUDE = {
  vendor: { select: { id: true, name: true } },
  company: { select: { id: true, code: true, name: true } },
} as const;

/** Batas panjang untuk import (≤ 2.000 baris); aksi satu orang selesai jauh sebelum itu. */
export function withTransaction<T>(run: (tx: ExternalTx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(run, { timeout: 120_000, maxWait: 10_000 });
}

export async function list(where: Prisma.ExternalWorkerWhereInput, skip: number, take: number) {
  const prisma = getPrisma();
  const [rows, total] = await prisma.$transaction([
    prisma.externalWorker.findMany({
      where,
      include: INCLUDE,
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      skip,
      take,
    }),
    prisma.externalWorker.count({ where }),
  ]);
  return { rows, total };
}

export function countByType(where: Prisma.ExternalWorkerWhereInput) {
  return getPrisma().externalWorker.groupBy({ by: ["type"], where, _count: { _all: true } });
}

export function find(id: string, client: ExternalTx = getPrisma()) {
  return client.externalWorker.findUnique({ where: { id }, include: INCLUDE });
}
export type WorkerRow = NonNullable<Awaited<ReturnType<typeof find>>>;

export async function lock(tx: ExternalTx, id: string) {
  await tx.$queryRaw`SELECT id FROM employee.external_workers WHERE id = ${id}::uuid FOR UPDATE`;
}

export function findByNationalIds(tx: ExternalTx, nationalIds: string[]) {
  return tx.externalWorker.findMany({ where: { nationalId: { in: nationalIds } } });
}

/** EXT-D7: disuntikkan ke modul employee; dibaca di bawah kunci NIK. */
export function findActiveByNationalIds(tx: ExternalTx, nationalIds: string[]) {
  return tx.externalWorker.findMany({
    where: { nationalId: { in: nationalIds }, isActive: true },
    select: { nationalId: true, companyId: true },
  });
}

export async function create(tx: ExternalTx, data: Prisma.ExternalWorkerUncheckedCreateInput) {
  return (await tx.externalWorker.create({ data, select: { id: true } })).id;
}

export async function createMany(tx: ExternalTx, data: Prisma.ExternalWorkerCreateManyInput[]) {
  await tx.externalWorker.createMany({ data });
}

export async function createFiles(
  tx: ExternalTx,
  data: Prisma.ExternalWorkerFileCreateManyInput[],
) {
  await tx.externalWorkerFile.createMany({ data });
}

export async function countFiles(where: Prisma.ExternalWorkerFileWhereInput) {
  const rows = await getPrisma().externalWorkerFile.groupBy({
    by: ["status"],
    where,
    _count: true,
  });
  return new Map(rows.map((r) => [r.status, r._count]));
}

export function listFailedFiles(where: Prisma.ExternalWorkerFileWhereInput, take: number) {
  return getPrisma().externalWorkerFile.findMany({
    where: { AND: [where, { status: "FAILED" }] },
    take,
    select: {
      externalWorkerId: true,
      kind: true,
      reason: true,
      externalWorker: { select: { fullName: true } },
    },
    orderBy: [{ externalWorker: { fullName: "asc" } }, { id: "asc" }],
  });
}

export function listFiles(externalWorkerId: string) {
  return getPrisma().externalWorkerFile.findMany({ where: { externalWorkerId } });
}

export function findFile(
  externalWorkerId: string,
  kind: ExternalWorkerFileKind,
  client: ExternalTx = getPrisma(),
) {
  return client.externalWorkerFile.findUnique({
    where: { externalWorkerId_kind: { externalWorkerId, kind } },
  });
}

export async function isFilePathUsed(storagePath: string) {
  return (await getPrisma().externalWorkerFile.count({ where: { storagePath } })) > 0;
}

export async function requeueFiles(where: Prisma.ExternalWorkerFileWhereInput) {
  const { count } = await getPrisma().externalWorkerFile.updateMany({
    where,
    data: { status: "PENDING", reason: null, claimedAt: null, attempts: 0 },
  });
  return count;
}

const MAX_ATTEMPTS = 3;

/** Berkas yang selalu mematikan pemrosesnya tidak diambil terus-menerus; "Ambil ulang" memulai dari nol. */
export async function failExhaustedFiles(
  where: Prisma.ExternalWorkerFileWhereInput,
  now: Date,
  staleBefore: Date,
) {
  await getPrisma().externalWorkerFile.updateMany({
    where: {
      AND: [
        where,
        { status: "PROCESSING", claimedAt: { lt: staleBefore }, attempts: { gte: MAX_ATTEMPTS } },
      ],
    },
    data: {
      status: "FAILED",
      reason: "Berkas ini berulang kali gagal diproses. Unggah berkasnya langsung.",
      claimedAt: null,
      processedAt: now,
    },
  });
}

/**
 * Klaim satu berkas: PENDING, atau PROCESSING yang terputus sebelum `staleBefore`. Optimistik, jadi dua
 * proses bersamaan tidak mengambil baris yang sama ("lost" = kalah balapan).
 */
export async function claimFile(
  where: Prisma.ExternalWorkerFileWhereInput,
  now: Date,
  staleBefore: Date,
) {
  const prisma = getPrisma();
  const next = await prisma.externalWorkerFile.findFirst({
    where: {
      AND: [
        where,
        { OR: [{ status: "PENDING" }, { status: "PROCESSING", claimedAt: { lt: staleBefore } }] },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!next) return "empty";
  const { count } = await prisma.externalWorkerFile.updateMany({
    where: { id: next.id, status: next.status, claimedAt: next.claimedAt },
    data: { status: "PROCESSING", claimedAt: now, attempts: { increment: 1 } },
  });
  return count === 1 ? { ...next, claimedAt: now } : "lost";
}
export type FileClaim = Exclude<Awaited<ReturnType<typeof claimFile>>, string>;

/** Hanya berlaku bila klaimnya masih milik pemanggil; false = hasilnya harus dibuang. */
export async function finishFile(
  claim: FileClaim,
  data: Prisma.ExternalWorkerFileUncheckedUpdateManyInput,
  client: ExternalTx = getPrisma(),
) {
  const { count } = await client.externalWorkerFile.updateMany({
    where: { id: claim.id, status: "PROCESSING", claimedAt: claim.claimedAt },
    data: { ...data, claimedAt: null, processedAt: new Date() },
  });
  return count === 1;
}

/** Unggahan HR menang atas antrean Drive: klaim yang sedang berjalan ikut batal. */
export async function saveUploadedFile(
  tx: ExternalTx,
  {
    externalWorkerId,
    kind,
    createdBy,
    ...file
  }: Pick<
    Prisma.ExternalWorkerFileUncheckedCreateInput,
    "externalWorkerId" | "kind" | "createdBy"
  > & {
    storagePath: string;
    contentType: string;
  },
) {
  const data = {
    ...file,
    status: "DONE" as const,
    reason: null,
    claimedAt: null,
    processedAt: new Date(),
    driveFileIds: [],
  };
  await tx.externalWorkerFile.upsert({
    where: { externalWorkerId_kind: { externalWorkerId, kind } },
    create: { externalWorkerId, kind, createdBy, ...data },
    update: data,
  });
}

export async function update(
  tx: ExternalTx,
  id: string,
  data: Prisma.ExternalWorkerUncheckedUpdateInput,
) {
  await tx.externalWorker.update({ where: { id }, data });
}

export function listVendors(client: ExternalTx = getPrisma()) {
  return client.vendor.findMany({
    select: { id: true, name: true, normalizedName: true },
    orderBy: { name: "asc" },
  });
}

/** Nama baku yang sudah ada dipakai ulang, juga bila dibuat bersamaan oleh orang lain (EXT-D2). */
export async function findOrCreateVendor(tx: ExternalTx, name: string) {
  const normalizedName = normalizeVendorName(name);
  const { count } = await tx.vendor.createMany({
    data: [{ name, normalizedName }],
    skipDuplicates: true,
  });
  const vendor = await tx.vendor.findUniqueOrThrow({ where: { normalizedName } });
  return { id: vendor.id, created: count === 1 };
}
