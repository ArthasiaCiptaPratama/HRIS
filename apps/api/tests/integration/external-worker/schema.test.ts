import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import type { Prisma } from "../../../src/generated/prisma/client.ts";

// EXT-D5/D6: constraint tabel tenaga eksternal di PostgreSQL. Data dummy bertanda RUN.
const prisma = getPrisma();
const RUN = crypto.randomUUID().slice(0, 8);
const ACTOR = crypto.randomUUID();
const PREFIX = String(Math.floor(Math.random() * 1e10)).padStart(10, "9");
const nik = (n: number) => `${PREFIX}${String(n).padStart(6, "0")}`;
let vendorId: string;
let companyId: string;

const create = (n: number, data: Partial<Prisma.ExternalWorkerUncheckedCreateInput> = {}) =>
  (async () =>
    prisma.externalWorker.create({
      data: {
        type: "VENDOR",
        vendorId,
        companyId,
        fullName: `Dummy ${RUN}`,
        nationalId: nik(n),
        jobTitle: "Teknisi",
        joinDate: new Date("2026-11-02"),
        createdBy: ACTOR,
        updatedBy: ACTOR,
        ...data,
      },
    }))();

beforeAll(async () => {
  companyId = (await prisma.company.findUniqueOrThrow({ where: { code: "ACP" } })).id;
  vendorId = (
    await prisma.vendor.create({ data: { name: `PT ${RUN}`, normalizedName: `PT ${RUN}` } })
  ).id;
});
afterAll(async () => {
  await prisma.externalWorker.deleteMany({ where: { vendorId } });
  await prisma.vendor.delete({ where: { id: vendorId } });
  await disconnectPrisma();
});

describe("constraint tenaga eksternal", () => {
  test("NIK unik dan harus 16 digit", async () => {
    await create(1);
    await expect(create(1)).rejects.toMatchObject({ code: "P2002" });
    await expect(create(2, { nationalId: "123" })).rejects.toThrow();
  });

  test("nonaktif wajib bertanggal selesai, tidak sebelum tanggal masuk", async () => {
    await expect(create(3, { isActive: false })).rejects.toThrow();
    await expect(create(3, { isActive: false, endDate: new Date("2026-11-01") })).rejects.toThrow();
    await create(3, { isActive: false, endDate: new Date("2026-11-02") });
  });

  test("nama vendor baku unik; vendor yang dipakai tidak bisa dihapus", async () => {
    await expect(
      (async () => prisma.vendor.create({ data: { name: "Lain", normalizedName: `PT ${RUN}` } }))(),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      (async () => prisma.vendor.delete({ where: { id: vendorId } }))(),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  test("satu berkas per jenis; terhapus bersama orangnya", async () => {
    const worker = await create(4);
    const file = () =>
      (async () =>
        prisma.externalWorkerFile.create({
          data: { externalWorkerId: worker.id, kind: "KTP", createdBy: ACTOR },
        }))();
    await file();
    await expect(file()).rejects.toMatchObject({ code: "P2002" });
    await prisma.externalWorker.delete({ where: { id: worker.id } });
    expect(await prisma.externalWorkerFile.count({ where: { externalWorkerId: worker.id } })).toBe(
      0,
    );
  });
});
