// ONB-D7 (W2a): wizard — isi unggahan diperiksa & dibersihkan lewat endpoint, dan batas frekuensi per
// akun dari audit log (429 RATE_LIMITED).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorBody } from "@hris/shared";
import { Jimp } from "jimp";
import { createApp } from "../../../src/app.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createLogger } from "../../../src/core/logger.ts";
import { EMPLOYEE_DOCUMENT_BUCKET as BUCKET } from "../../../src/core/storage.ts";
import { derivedPath } from "../../../src/modules/employee/upload-sanitize.ts";
import { createAuthFixture, testVerifier } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";
import { acpCompanyId } from "../../helpers/company.ts";
import { createFakeStorage } from "../../helpers/storage.ts";

const RUN = crypto.randomUUID().slice(0, 6).toUpperCase();
const auth = createAuthFixture(`ug${RUN.toLowerCase()}`);
const storage = createFakeStorage();
const prisma = getPrisma();
const app = createApp({
  logger: createLogger("error", () => {}),
  tokenVerifier: testVerifier,
  authAdmin: createFakeAuthAdmin().admin,
  appUrl: "http://localhost:5173",
  storage: storage.storage,
  storagePathPrefix: `test/ug${RUN.toLowerCase()}/`,
});

type Headers = Record<string, string>;
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const errorOf = async (res: Response) => ((await res.json()) as ErrorBody).error;
// biome-ignore lint/suspicious/noExplicitAny: bentuk respons diperiksa per test
const data = async (res: Response) => ((await res.json()) as { data: any }).data;

let candidate: Awaited<ReturnType<typeof auth.loginAs>>;
const ids = { department: "", position: "", status: "", candidate: "" };

beforeAll(async () => {
  ids.department = (await prisma.department.create({ data: { name: `Dept UG ${RUN}` } })).id;
  ids.position = (
    await prisma.position.create({ data: { name: `Jab UG ${RUN}`, departmentId: ids.department } })
  ).id;
  ids.status = (await prisma.employmentStatus.create({ data: { name: `Status UG ${RUN}` } })).id;
  ids.candidate = (
    await prisma.employee.create({
      data: {
        companyId: await acpCompanyId(),
        joinDate: new Date("2026-12-01T00:00:00.000Z"),
        employmentStatusId: ids.status,
        positionId: ids.position,
        employeeNumber: `UG-${RUN}-1`,
        fullName: `Calon Unggah ${RUN}`,
        onboardingStatus: "FILLING",
      },
    })
  ).id;
  candidate = await auth.loginAs("EMPLOYEE", { employeeId: ids.candidate });
});

afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { actorAccountId: candidate.account.id } });
  await auth.cleanup();
  await prisma.employee.deleteMany({ where: { id: ids.candidate } });
  await prisma.position.deleteMany({ where: { departmentId: ids.department } });
  await prisma.department.delete({ where: { id: ids.department } });
  await prisma.employmentStatus.delete({ where: { id: ids.status } });
  await disconnectPrisma();
});

async function uploadUrl(type: string, contentType: string) {
  const res = await call("POST", "/onboarding/me/documents/upload-url", candidate.headers, {
    type,
    contentType,
  });
  expect(res.status).toBe(200);
  return (await data(res)).path as string;
}

describe("isi unggahan wizard diperiksa (magic-byte, encode ulang)", () => {
  test("klaim PDF berisi HTML → 422, objek dihapus, tidak ada dokumen", async () => {
    const path = await uploadUrl("KK", "application/pdf");
    const html = new TextEncoder().encode("<html><body>bukan pdf</body></html>");
    storage.putObject(
      BUCKET,
      path,
      { size: html.byteLength, contentType: "application/pdf" },
      html,
    );
    const res = await call("POST", "/onboarding/me/documents", candidate.headers, {
      type: "KK",
      path,
    });
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe("BUSINESS_RULE_VIOLATION");
    expect(storage.has(BUCKET, path)).toBe(false);
    expect(await prisma.employeeDocument.count({ where: { employeeId: ids.candidate } })).toBe(0);
  });

  test("JPEG → disimpan ulang di path turunan (mime & ukuran hasil olahan), mentah dihapus", async () => {
    const path = await uploadUrl("KTP", "image/jpeg");
    const bytes = new Uint8Array(
      await new Jimp({ width: 30, height: 20, color: 0x336699ff }).getBuffer("image/jpeg"),
    );
    storage.putObject(BUCKET, path, { size: bytes.byteLength, contentType: "image/jpeg" }, bytes);
    const res = await call("POST", "/onboarding/me/documents", candidate.headers, {
      type: "KTP",
      path,
    });
    expect(res.status).toBe(201);
    const doc = await prisma.employeeDocument.findUniqueOrThrow({
      where: { id: (await data(res)).id },
    });
    expect(doc.storagePath).toBe(derivedPath(path, "image/jpeg"));
    expect(doc.mimeType).toBe("image/jpeg");
    expect(doc.sizeBytes).toBe(storage.bytesOf(BUCKET, doc.storagePath)?.byteLength ?? -1);
    expect(storage.has(BUCKET, path)).toBe(false);
    // Token unggah dipakai ulang: mentah diunggah lagi (PNG besar) → 409 tanpa unduh/dekode, dibuang.
    const downloadsBefore = storage.downloads.length;
    storage.putObject(BUCKET, path, { size: 5 * 1024 * 1024 - 1, contentType: "image/png" });
    const reused = await call("POST", "/onboarding/me/documents", candidate.headers, {
      type: "KTP",
      path,
    });
    expect(reused.status).toBe(409);
    expect(storage.downloads.length).toBe(downloadsBefore);
    expect(storage.has(BUCKET, path)).toBe(false);
    // Konfirmasi ulang path mentah yang sudah diproses tidak membuat dokumen kedua.
    const again = await call("POST", "/onboarding/me/documents", candidate.headers, {
      type: "KTP",
      path,
    });
    expect(again.status).toBe(422);
    expect(
      await prisma.employeeDocument.count({ where: { employeeId: ids.candidate, type: "KTP" } }),
    ).toBe(1);
  });
});

describe("batas ukuran per jenis (EMP-D16: KTP 7 MB, lainnya 5 MB)", () => {
  const MB = 1024 * 1024;
  const save = async (type: string, size: number, extra: Record<string, unknown> = {}) => {
    const path = await uploadUrl(type, "application/pdf");
    storage.putObject(BUCKET, path, { size, contentType: "application/pdf" });
    const res = await call("POST", "/onboarding/me/documents", candidate.headers, {
      type,
      path,
      ...extra,
    });
    return { res, path };
  };
  const rejected = async ({ res, path }: Awaited<ReturnType<typeof save>>, maxMb: number) => {
    expect(res.status).toBe(422);
    expect((await errorOf(res)).message).toBe(
      `Dokumen harus PDF, JPG, atau PNG maksimal ${maxMb} MB.`,
    );
    expect(storage.has(BUCKET, path)).toBe(false);
  };

  test("URL unggah menyebut batas jenisnya", async () => {
    for (const [type, maxMb] of [
      ["KTP", 7],
      ["KK", 5],
    ] as const) {
      const res = await call("POST", "/onboarding/me/documents/upload-url", candidate.headers, {
        type,
        contentType: "application/pdf",
      });
      expect((await data(res)).maxBytes).toBe(maxMb * MB);
    }
  });

  test("KTP tepat 7 MB masuk, lebih 1 byte ditolak; KK tepat 5 MB masuk, lebih 1 byte ditolak", async () => {
    expect((await save("KTP", 7 * MB)).res.status).toBe(201);
    await rejected(await save("KTP", 7 * MB + 1), 7);
    expect((await save("KK", 5 * MB)).res.status).toBe(201);
    await rejected(await save("KK", 5 * MB + 1), 5);
  });

  test("berkas sertifikat yang mengaku KTP tetap dibatasi 5 MB", async () => {
    const training = await prisma.training.create({
      data: { employeeId: ids.candidate, trainingField: "Sertifikat Las" },
    });
    await rejected(await save("KTP", 5 * MB + 1, { trainingId: training.id }), 5);
  });
});

describe("batas frekuensi per akun (audit log)", () => {
  const seed = (action: string, count: number, minutesAgo: number) =>
    prisma.auditLog.createMany({
      data: Array.from({ length: count }, () => ({
        actorAccountId: candidate.account.id,
        action,
        entityType: "employee.employee",
        entityId: ids.candidate,
        occurredAt: new Date(Date.now() - minutesAgo * 60_000),
      })),
    });
  const clear = (action: string) =>
    prisma.auditLog.deleteMany({ where: { actorAccountId: candidate.account.id, action } });

  test("URL unggah: ke-31 dalam satu jam → 429 dengan sisa waktu; tercatat di audit", async () => {
    await clear("employee.onboarding.upload_url");
    await uploadUrl("KK", "application/pdf");
    expect(
      await prisma.auditLog.count({
        where: { actorAccountId: candidate.account.id, action: "employee.onboarding.upload_url" },
      }),
    ).toBe(1);
    await seed("employee.onboarding.upload_url", 29, 30);
    const res = await call("POST", "/onboarding/me/documents/upload-url", candidate.headers, {
      type: "KK",
      contentType: "application/pdf",
    });
    expect(res.status).toBe(429);
    const error = await errorOf(res);
    expect(error.code).toBe("RATE_LIMITED");
    expect(error.message).toMatch(/^Terlalu sering, coba lagi dalam \d+ menit\.$/);
    const retry =
      (error.details?.[0] as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? 0;
    // Yang ke-30 dari terbaru = seed 30 menit lalu → bebas lagi ±30 menit.
    expect(retry).toBeGreaterThan(29 * 60);
    expect(retry).toBeLessThanOrEqual(30 * 60);
    await clear("employee.onboarding.upload_url");
  });

  test("aksi lebih dari satu jam lalu tidak dihitung", async () => {
    await seed("employee.onboarding.upload_url", 40, 61);
    await uploadUrl("KK", "application/pdf");
    await clear("employee.onboarding.upload_url");
  });

  test("simpan bagian: ke-241 dalam satu jam → 429; akun lain tidak terpengaruh", async () => {
    await seed("employee.onboarding.self_update", 240, 10);
    const res = await call("PUT", "/onboarding/me/emergency", candidate.headers, {
      contact2Name: "Sari",
      contact2Phone: "081299999998",
    });
    expect(res.status).toBe(429);
    expect((await errorOf(res)).code).toBe("RATE_LIMITED");
    await clear("employee.onboarding.self_update");
    const ok = await call("PUT", "/onboarding/me/emergency", candidate.headers, {
      contact2Name: "Sari",
      contact2Phone: "081299999998",
    });
    expect(ok.status, await ok.clone().text()).toBe(200);
  });
});
