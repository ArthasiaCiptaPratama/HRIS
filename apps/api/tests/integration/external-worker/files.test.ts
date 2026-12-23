import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Actor } from "../../../src/core/access/index.ts";
import type { GoogleDriveReader } from "../../../src/core/google-drive.ts";
import {
  processFiles,
  STALE_MS,
} from "../../../src/modules/external-worker/external-worker-files.service.ts";
import { sampleBytes } from "../../helpers/storage.ts";
import { createExternalFixture, type Login } from "./setup.ts";

// EXT-D9: berkas KTP & foto — antrean Drive (palsu), klaim, izin, ganti berkas. Storage palsu, data sintetis.
const driveFiles = new Map<string, { bytes: Uint8Array; mimeType: string }>();
const downloads: string[] = [];
const drive: GoogleDriveReader = {
  configured: true,
  async getMeta(id) {
    const file = driveFiles.get(id);
    return file
      ? { id, name: id, mimeType: file.mimeType, size: file.bytes.byteLength, sha256: null }
      : null;
  },
  async download(id) {
    downloads.push(id);
    return (driveFiles.get(id) as { bytes: Uint8Array }).bytes;
  },
};
const f = createExternalFixture("EF", drive);
const { ids, prisma, call, data, error, worker, storage } = f;
const READ = { permission: "EMPLOYEE_PERSONAL_READ" as const };
const WRITE = { permission: "EMPLOYEE_PERSONAL_WRITE" as const };
const DOCS_READ = { permission: "EMPLOYEE_DOCUMENTS_READ" as const };
const DOCS = { permission: "EMPLOYEE_DOCUMENTS_WRITE" as const };
const P = "/external-workers";
type Kind = "KTP" | "PHOTO";
// Semua orang uji ada di PT `other`, jadi antrean hr hanya berisi berkas test ini.
let hr: Login;
let hrNoDocs: Login;
let hrAcp: Login;
let personnel: Login;

const actorOf = (login: Login, companyIds = [ids.other]) =>
  ({
    accountId: login.account.id,
    role: "HR_ADMIN",
    companyIds,
    grants: new Set(["employee.documents.read", "employee.documents.write"]),
  }) as unknown as Actor;
const ctxOf = (login: Login, googleDrive = drive) => ({
  actor: actorOf(login),
  storage: storage.storage,
  storagePathPrefix: "",
  googleDrive,
});

let seq = 0;
const driveId = (bytes: Uint8Array | null, mimeType = "image/jpeg") => {
  seq += 1;
  const id = `drv-${f.RUN}-${String(seq).padStart(20, "0")}`;
  if (bytes) driveFiles.set(id, { bytes, mimeType });
  return id;
};
async function person(files: Partial<Record<Kind, string[]>> = {}) {
  const res = await call("POST", P, hr, worker({ companyId: ids.other }));
  expect(res.status).toBe(201);
  const { id } = await data(res);
  for (const [kind, driveFileIds] of Object.entries(files))
    await prisma.externalWorkerFile.create({
      data: { externalWorkerId: id, kind: kind as Kind, driveFileIds, createdBy: hr.account.id },
    });
  return id as string;
}
const fileOf = (externalWorkerId: string, kind: Kind) =>
  prisma.externalWorkerFile.findUniqueOrThrow({
    where: { externalWorkerId_kind: { externalWorkerId, kind } },
  });
const process = (who: Login, payload: unknown = {}) =>
  call("POST", `${P}/files/process`, who, payload);
const bucketOf = (kind: Kind) => (kind === "KTP" ? "employee-documents" : "employee-photos");

/** Alur layar: minta tautan → browser mengunggah → simpan. */
async function upload(id: string, kind: Kind, who = hr, type = "image/png") {
  const res = await call("POST", `${P}/${id}/files/${kind}/upload-url`, who, { contentType: type });
  expect(res.status).toBe(200);
  const { path, bucket } = await data(res);
  const bytes = await sampleBytes(type);
  storage.putObject(bucket, path, { size: bytes.byteLength, contentType: type }, bytes);
  return { path, save: () => call("POST", `${P}/${id}/files/${kind}`, who, { path }) };
}

beforeAll(async () => {
  await f.setup();
  const { loginAs } = f.auth;
  const companies = [ids.other];
  hr = await loginAs("HR_ADMIN", { companies, grants: [READ, WRITE, DOCS_READ, DOCS] });
  hrNoDocs = await loginAs("HR_ADMIN", { companies, grants: [READ, WRITE] });
  hrAcp = await loginAs("HR_ADMIN", { companies: [ids.acp], grants: [DOCS_READ, DOCS] });
  personnel = await loginAs("HR_PERSONNEL", { companies });
});
beforeEach(async () => {
  await prisma.externalWorkerFile.deleteMany({
    where: { externalWorker: { companyId: ids.other } },
  });
  downloads.length = 0;
});
afterAll(f.cleanup);

describe("antrean Google Drive", () => {
  test("KTP & foto tersimpan di folder orangnya; detail tanpa ID Drive; buka berkas diaudit", async () => {
    const pdf = driveId(await sampleBytes("application/pdf"), "application/pdf");
    const id = await person({ KTP: [pdf], PHOTO: [driveId(await sampleBytes("image/png"))] });
    const res = await process(hr);
    expect(await data(res)).toEqual({ driveConfigured: true, pending: 0, failed: 0, problems: [] });
    for (const kind of ["KTP", "PHOTO"] as const) {
      const file = await fileOf(id, kind);
      expect(file).toMatchObject({ status: "DONE", attempts: 1, claimedAt: null });
      expect(file.storagePath).toStartWith(`external/${id}/`);
      expect(storage.has(bucketOf(kind), file.storagePath as string)).toBe(true);
    }
    const detail = await data(await call("GET", `${P}/${id}`, hr));
    expect(detail.files).toHaveLength(2);
    expect(detail.photoUrl).toContain(`external/${id}/`);
    expect((await data(await call("GET", `${P}/${id}`, personnel))).photoUrl).toBeNull();
    expect(detail.files[0]).toMatchObject({
      kind: "KTP",
      status: "DONE",
      canOpen: true,
      canRetry: false,
    });
    expect(JSON.stringify(detail)).not.toContain(pdf);

    const opened = await call("GET", `${P}/${id}/files/KTP/url`, hr);
    expect((await data(opened)).expiresInSeconds).toBe(300);
    const audits = await prisma.auditLog.findMany({ where: { entityId: id } });
    expect(audits.filter((a) => a.action === "external_worker.file.read")).toHaveLength(1);
    expect(audits.filter((a) => a.action === "external_worker.file.update")).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain(pdf);
  });

  test("gagal → alasan tanpa ID Drive, lalu Ambil ulang; dokumen Google dilewati", async () => {
    const missing = driveId(null);
    const id = await person({
      KTP: [missing],
      PHOTO: [driveId(new Uint8Array(10), "application/vnd.google-apps.document")],
    });
    const queue = await data(await process(hr));
    expect(queue).toMatchObject({
      pending: 0,
      failed: 1,
      problems: [{ workerId: id, kind: "KTP" }],
    });
    expect(JSON.stringify(queue)).not.toContain(missing);
    expect((await fileOf(id, "PHOTO")).status).toBe("SKIPPED");

    driveFiles.set(missing, { bytes: await sampleBytes("image/jpeg"), mimeType: "image/jpeg" });
    const retried = await call("POST", `${P}/${id}/files/KTP/retry`, hr);
    expect(retried.status).toBe(200);
    expect((await data(retried)).files[0]).toMatchObject({ status: "DONE", stored: true });
    expect((await call("POST", `${P}/${id}/files/KTP/retry`, hr)).status).toBe(409);
  });

  test("retryFailed mengantrekan ulang semua yang gagal", async () => {
    const missing = driveId(null);
    const id = await person({ PHOTO: [missing] });
    await process(hr);
    driveFiles.set(missing, { bytes: await sampleBytes("image/jpeg"), mimeType: "image/jpeg" });
    expect(await data(await process(hr))).toMatchObject({ failed: 1 });
    expect(await data(await process(hr, { retryFailed: true }))).toMatchObject({ failed: 0 });
    expect((await fileOf(id, "PHOTO")).status).toBe("DONE");
  });

  test("dua pemroses bersamaan: setiap berkas diambil sekali", async () => {
    const jpeg = await sampleBytes("image/jpeg");
    const people: string[] = [];
    for (let i = 0; i < 4; i += 1) people.push(await person({ KTP: [driveId(jpeg)] }));
    await Promise.all([process(hr), process(hr)]);
    await process(hr);
    for (const id of people)
      expect(await fileOf(id, "KTP")).toMatchObject({ status: "DONE", attempts: 1 });
    expect(downloads).toHaveLength(4);
  });

  test("klaim kedaluwarsa diambil alih; hasil pemroses lama dibuang", async () => {
    const id = await person({ KTP: [driveId(await sampleBytes("image/jpeg"))] });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = () => {};
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const slowDrive: GoogleDriveReader = {
      ...drive,
      async download(fileId) {
        started();
        await gate;
        return drive.download(fileId);
      },
    };
    const uploadsBefore = storage.uploaded.length;
    const slow = processFiles(ctxOf(hr, slowDrive), {}, () => Date.now() - STALE_MS - 1000);
    await waiting;
    await processFiles(ctxOf(hr));
    const winner = await fileOf(id, "KTP");
    expect(winner.status).toBe("DONE");
    release();
    await slow;
    expect(await fileOf(id, "KTP")).toEqual(winner);
    const keys = storage.uploaded
      .slice(uploadsBefore)
      .map((u) => u.key.replace("employee-documents/", ""));
    expect(keys).toHaveLength(2);
    expect(keys.filter((path) => storage.has("employee-documents", path))).toEqual([
      winner.storagePath as string,
    ]);
  });

  test("gambar beresolusi raksasa dilewati dari header, tanpa didekode", async () => {
    const bomb = new Uint8Array(await sampleBytes("image/png"));
    const header = new DataView(bomb.buffer);
    header.setUint32(16, 50_000);
    header.setUint32(20, 50_000);
    const id = await person({ KTP: [driveId(bomb)], PHOTO: [driveId(bomb)] });
    await process(hr);
    for (const kind of ["KTP", "PHOTO"] as const)
      expect(await fileOf(id, kind)).toMatchObject({
        status: "SKIPPED",
        reason: expect.stringContaining("resolusinya terlalu besar"),
      });
  });

  test("berkas yang tiga kali mematikan pemrosesnya berhenti dicoba sampai Ambil ulang", async () => {
    const id = await person({ KTP: [driveId(await sampleBytes("image/png"))] });
    await prisma.externalWorkerFile.updateMany({
      where: { externalWorkerId: id },
      data: { status: "PROCESSING", attempts: 3, claimedAt: new Date(Date.now() - 2 * STALE_MS) },
    });
    expect(await data(await process(hr))).toMatchObject({ pending: 0, failed: 1 });
    expect(downloads).toEqual([]);
    expect((await call("POST", `${P}/${id}/files/KTP/retry`, hr)).status).toBe(200);
    expect(await fileOf(id, "KTP")).toMatchObject({ status: "DONE", attempts: 1 });
  });

  test("klaim yang masih baru tidak diambil proses lain", async () => {
    const id = await person({ KTP: [driveId(await sampleBytes("image/jpeg"))] });
    const claimedAt = new Date();
    await prisma.externalWorkerFile.updateMany({
      where: { externalWorkerId: id },
      data: { status: "PROCESSING", claimedAt },
    });
    expect(await data(await process(hr))).toMatchObject({ pending: 1 });
    expect(await fileOf(id, "KTP")).toMatchObject({ status: "PROCESSING", claimedAt });
  });
});

describe("ganti berkas", () => {
  test("berkas baru menggantikan yang lama, yang lama baru dihapus sesudahnya", async () => {
    const id = await person({ KTP: [driveId(await sampleBytes("image/jpeg"))] });
    await process(hr);
    const old = (await fileOf(id, "KTP")).storagePath as string;
    const next = await upload(id, "KTP");
    expect((await next.save()).status).toBe(200);
    const file = await fileOf(id, "KTP");
    expect(file.storagePath).not.toBe(old);
    expect(storage.has("employee-documents", file.storagePath as string)).toBe(true);
    expect(storage.has("employee-documents", old)).toBe(false);
    // Unggahan yang sama tidak bisa disimpan dua kali, dan berkas yang dipakai tidak ikut terhapus.
    expect((await next.save()).status).toBeGreaterThanOrEqual(400);
    expect(storage.has("employee-documents", file.storagePath as string)).toBe(true);
  });

  test("gagal menyimpan ke DB: berkas lama tetap ada, yang baru dibuang", async () => {
    const id = await person();
    expect((await (await upload(id, "PHOTO")).save()).status).toBe(200);
    const old = (await fileOf(id, "PHOTO")).storagePath as string;
    const next = await upload(id, "PHOTO");
    // Dinonaktifkan setelah berkas diperiksa: transaksi simpan menolak.
    const original = storage.storage.uploadObject;
    storage.storage.uploadObject = async (...args) => {
      await original(...args);
      await prisma.externalWorker.update({
        where: { id },
        data: { isActive: false, endDate: new Date("2026-12-01") },
      });
    };
    const objects = storage.uploaded.length;
    const res = await next.save();
    storage.storage.uploadObject = original;
    expect(res.status).toBe(422);
    expect((await fileOf(id, "PHOTO")).storagePath).toBe(old);
    expect(storage.has("employee-photos", old)).toBe(true);
    for (const { key } of storage.uploaded.slice(objects))
      expect(storage.has("employee-photos", key.replace("employee-photos/", ""))).toBe(false);
  });

  test("unggahan HR menang atas antrean Drive yang sedang berjalan", async () => {
    const id = await person({ KTP: [driveId(await sampleBytes("image/jpeg"))] });
    const slowDrive: GoogleDriveReader = {
      ...drive,
      async download(fileId) {
        expect((await (await upload(id, "KTP")).save()).status).toBe(200);
        return drive.download(fileId);
      },
    };
    await processFiles(ctxOf(hr, slowDrive));
    const file = await fileOf(id, "KTP");
    expect(file).toMatchObject({ status: "DONE", contentType: "image/png", driveFileIds: [] });
    expect(storage.has("employee-documents", file.storagePath as string)).toBe(true);
  });

  test("isi palsu dan path orang lain ditolak", async () => {
    const [id, other] = [await person(), await person()];
    const fake = await upload(id, "KTP");
    storage.putObject(
      "employee-documents",
      fake.path,
      { size: 20, contentType: "image/png" },
      new TextEncoder().encode("bukan gambar sungguh"),
    );
    expect((await fake.save()).status).toBe(422);
    const mine = await upload(id, "KTP");
    const res = await call("POST", `${P}/${other}/files/KTP`, hr, { path: mine.path });
    expect(res.status).toBe(422);
  });
});

describe("izin berkas", () => {
  test("PT lain 404; HR Kepegawaian 403; tanpa izin dokumen hanya foto", async () => {
    const jpeg = await sampleBytes("image/jpeg");
    const id = await person({ KTP: [driveId(jpeg)], PHOTO: [driveId(jpeg)] });
    // HR tanpa izin dokumen hanya mengambil foto; KTP tetap di antrean dan tidak disebut.
    expect(await data(await process(hrNoDocs))).toMatchObject({ pending: 0, failed: 0 });
    expect((await fileOf(id, "KTP")).status).toBe("PENDING");
    expect((await fileOf(id, "PHOTO")).status).toBe("DONE");
    await process(hr);

    const statuses = async (who: Login, kind: Kind) => [
      (await call("GET", `${P}/${id}/files/${kind}/url`, who)).status,
      (await call("POST", `${P}/${id}/files/${kind}/retry`, who)).status,
      (await call("POST", `${P}/${id}/files/${kind}/upload-url`, who, { contentType: "image/png" }))
        .status,
    ];
    expect(await statuses(hrNoDocs, "KTP")).toEqual([403, 403, 403]);
    expect(await statuses(hrNoDocs, "PHOTO")).toEqual([200, 409, 200]);
    expect(await statuses(hrAcp, "KTP")).toEqual([404, 404, 404]);
    expect(await statuses(personnel, "PHOTO")).toEqual([403, 403, 403]);
    expect((await process(personnel)).status).toBe(403);
    expect((await call("GET", `${P}/files/queue`, personnel)).status).toBe(403);

    const kinds = async (who: Login) =>
      (await data(await call("GET", `${P}/${id}`, who))).files.map((x: { kind: Kind }) => x.kind);
    expect(await kinds(hrNoDocs)).toEqual(["PHOTO"]);
    expect(await kinds(personnel)).toEqual([]);
  });

  test("Drive belum dikonfigurasi → 422 dan antrean tetap", async () => {
    const id = await person({ PHOTO: [driveId(await sampleBytes("image/jpeg"))] });
    const off = { ...drive, configured: false };
    await expect(processFiles(ctxOf(hr, off))).rejects.toThrow("belum dikonfigurasi");
    expect((await fileOf(id, "PHOTO")).status).toBe("PENDING");
  });
});

test("import: tautan bukan Drive → berkas dilewati dengan alasan", async () => {
  const payload = {
    type: "VENDOR",
    companyId: ids.other,
    rows: [
      {
        sourceRow: 2,
        raw: {
          fullName: `Berkas ${f.RUN}`,
          ktpNumber: f.nik(),
          companyCode: `PT Vendor ${f.RUN}`,
          positionName: "Teknisi",
          joinDate: "2026-11-02",
          attachKtp: "https://contoh.test/ktp.jpg",
        },
      },
    ],
  };
  const { previewHash } = await data(await call("POST", `${P}/import/preview`, hr, payload));
  const res = await call("POST", `${P}/import/commit`, hr, { ...payload, previewHash });
  expect(res.status).toBe(201);
  const file = await prisma.externalWorkerFile.findFirstOrThrow({
    where: { externalWorker: { fullName: `Berkas ${f.RUN}` } },
  });
  expect(file).toMatchObject({ kind: "KTP", status: "SKIPPED", driveFileIds: [] });
  expect(file.reason).toContain("Bukan tautan Google Drive");
  expect(
    await error(await call("POST", `${P}/${file.externalWorkerId}/files/KTP/retry`, hr)),
  ).toMatchObject({ code: "CONFLICT" });
});
