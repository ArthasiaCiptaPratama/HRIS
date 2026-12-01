import { getPrisma } from "../../core/db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

export type Tx = Prisma.TransactionClient;
const db = (tx?: Tx) => tx ?? getPrisma();
export const transaction = <T>(run: (tx: Tx) => Promise<T>) =>
  getPrisma().$transaction(run, { timeout: 30_000 });
export async function lockPeriod(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM payroll.payroll_periods WHERE id = ${id}::uuid FOR UPDATE`;
}
export const findPeriod = (id: string, tx?: Tx) =>
  db(tx).payrollPeriod.findUnique({ where: { id } });
export const listPeriods = (companyIds: string[] | null) =>
  getPrisma().payrollPeriod.findMany({
    where: {
      source: "IMPORT",
      kind: "REGULAR",
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
    },
    orderBy: [{ periodStart: "desc" }, { id: "asc" }],
  });
export const createPeriod = (tx: Tx, data: Prisma.PayrollPeriodUncheckedCreateInput) =>
  tx.payrollPeriod.create({ data });
export const deletePeriod = (tx: Tx, id: string) => tx.payrollPeriod.delete({ where: { id } });
export const publishPeriod = (tx: Tx, id: string, actorId: string, now: Date) =>
  tx.payrollPeriod.update({
    where: { id },
    data: { status: "PUBLISHED", publishedAt: now, publishedBy: actorId },
  });
export const activeSlips = (periodId: string, tx?: Tx) =>
  db(tx).payslip.findMany({
    where: { periodId, supersededAt: null },
    include: { items: true },
    orderBy: { employeeId: "asc" },
  });
/** Pemilik slip aktif per periode, tanpa nominal (jumlah slip di daftar periode). */
export const activeSlipOwners = (periodIds: string[]) =>
  getPrisma().payslip.findMany({
    where: { periodId: { in: periodIds }, supersededAt: null },
    select: { periodId: true, employeeId: true },
  });
export const findSlip = (id: string) =>
  getPrisma().payslip.findUnique({ where: { id }, include: { items: true, period: true } });
export const versions = (periodId: string, employeeId: string, tx?: Tx) =>
  db(tx).payslip.findMany({
    where: { periodId, employeeId },
    include: { items: true },
    orderBy: { version: "desc" },
  });
export const ownSlips = (employeeId: string) =>
  getPrisma().payslip.findMany({
    where: {
      employeeId,
      supersededAt: null,
      publishedAt: { not: null },
      period: { status: "PUBLISHED" },
    },
    include: { period: true, items: true },
    orderBy: { period: { periodStart: "desc" } },
  });
export const ownSlip = (employeeId: string, periodId: string) =>
  getPrisma().payslip.findFirst({
    where: {
      employeeId,
      periodId,
      supersededAt: null,
      publishedAt: { not: null },
      period: { status: "PUBLISHED" },
    },
    include: { period: true, items: true },
  });
export const saveSlip = (tx: Tx, data: Prisma.PayslipUncheckedCreateInput) =>
  tx.payslip.create({ data, include: { items: true } });
export async function replaceDraft(tx: Tx, id: string, data: Prisma.PayslipUncheckedUpdateInput) {
  await tx.payslipItem.deleteMany({ where: { payslipId: id } });
  return tx.payslip.update({ where: { id }, data, include: { items: true } });
}
export const supersede = (tx: Tx, id: string, now: Date) =>
  tx.payslip.update({ where: { id }, data: { supersededAt: now } });
export const publishSlips = (tx: Tx, periodId: string, now: Date) =>
  tx.payslip.updateMany({ where: { periodId, supersededAt: null }, data: { publishedAt: now } });
export const setHeader = (tx: Tx, id: string, header: Prisma.InputJsonObject) =>
  tx.payslip.update({ where: { id }, data: { header } });
export const createRun = (tx: Tx, data: Prisma.PayrollRunUncheckedCreateInput) =>
  tx.payrollRun.create({ data });
export type SlipRow = Awaited<ReturnType<typeof activeSlips>>[number];
export type PeriodRow = NonNullable<Awaited<ReturnType<typeof findPeriod>>>;
