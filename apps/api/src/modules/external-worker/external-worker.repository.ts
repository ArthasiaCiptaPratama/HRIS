import { normalizeVendorName } from "@hris/shared";
import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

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
