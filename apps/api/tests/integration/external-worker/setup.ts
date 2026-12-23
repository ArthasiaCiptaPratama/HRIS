import type { ErrorBody } from "@hris/shared";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import type { GoogleDriveReader } from "../../../src/core/google-drive.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId, createTestCompany } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

export type Login = Awaited<ReturnType<ReturnType<typeof createAuthFixture>["loginAs"]>>;

/** Fixture bersama test tenaga eksternal: app, dua PT, jabatan/status internal, NIK acak, pembersihan. */
export function createExternalFixture(tag: string, googleDrive?: GoogleDriveReader) {
  const RUN = `${tag}${crypto.randomUUID().slice(0, 5)}`.toUpperCase();
  const prisma = getPrisma();
  const auth = createAuthFixture(RUN.toLowerCase());
  const storage = createFakeStorage();
  const app = createApp({
    logger: createLogger("error", () => {}),
    tokenVerifier: testVerifier,
    authAdmin: createFakeAuthAdmin().admin,
    appUrl: "http://localhost:5173",
    storage: storage.storage,
    storagePathPrefix: "",
    ...(googleDrive ? { googleDrive } : {}),
  });
  const ids = { acp: "", other: "", status: "", department: "", position: "" };
  const prefix = String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
  let counter = 0;
  /** NIK dummy 16 digit, unik per panggilan. */
  const nik = () => {
    counter += 1;
    return `9${prefix}${String(counter).padStart(6, "0")}`;
  };

  const call = (method: string, path: string, who: Login | null, payload?: unknown) =>
    app.request(`/api/v1${path}`, {
      method,
      headers: {
        ...who?.headers,
        ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
  // biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
  const data = async (res: Response) => ((await res.json()) as { data: any }).data;
  const error = async (res: Response) => ((await res.json()) as ErrorBody).error;

  const worker = (extra: Record<string, unknown> = {}) => ({
    type: "VENDOR",
    companyId: ids.acp,
    vendor: { name: `PT Vendor ${RUN}` },
    fullName: `Eksternal ${RUN}`,
    nationalId: nik(),
    jobTitle: "Teknisi",
    joinDate: "2026-11-02",
    ...extra,
  });
  async function employee(extra: Record<string, unknown> = {}) {
    counter += 1;
    const row = await prisma.employee.create({
      data: {
        companyId: ids.acp,
        employeeNumber: `EXT-${RUN}-${counter}`,
        fullName: `Internal ${RUN} ${counter}`,
        joinDate: new Date("2025-01-06"),
        employmentStatusId: ids.status,
        positionId: ids.position,
        ...extra,
      },
    });
    return row.id;
  }

  async function setup() {
    ids.acp = await acpCompanyId();
    ids.other = await createTestCompany(RUN, `PT Lain ${RUN}`);
    ids.status = (await prisma.employmentStatus.create({ data: { name: `St ${RUN}` } })).id;
    ids.department = (await prisma.department.create({ data: { name: `Dept ${RUN}` } })).id;
    ids.position = (
      await prisma.position.create({ data: { name: `Jab ${RUN}`, departmentId: ids.department } })
    ).id;
  }
  async function cleanup() {
    await prisma.externalWorker.deleteMany({ where: { vendor: { name: { contains: RUN } } } });
    await prisma.vendor.deleteMany({ where: { name: { contains: RUN } } });
    const employees = await prisma.employee.findMany({
      where: { positionId: ids.position },
      select: { id: true },
    });
    const employeeIds = employees.map((e) => e.id);
    await prisma.notification.deleteMany({ where: { body: { contains: RUN } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: employeeIds } } });
    await prisma.importJob.deleteMany({ where: { fileName: `${RUN}.xlsx` } });
    await auth.cleanup();
    await prisma.dataChangeRequest.deleteMany({ where: { employeeId: { in: employeeIds } } });
    await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    await prisma.position.delete({ where: { id: ids.position } });
    await prisma.department.delete({ where: { id: ids.department } });
    await prisma.employmentStatus.delete({ where: { id: ids.status } });
    await prisma.company.delete({ where: { id: ids.other } });
    await disconnectPrisma();
  }
  return {
    RUN,
    prisma,
    auth,
    storage,
    ids,
    nik,
    call,
    data,
    error,
    worker,
    employee,
    setup,
    cleanup,
  };
}
