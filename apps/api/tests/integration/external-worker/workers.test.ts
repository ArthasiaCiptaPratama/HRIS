import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { jakartaToday, shiftIsoDate } from "@hris/shared";
import { getPrisma } from "../../../src/core/db.ts";
import { createExternalFixture, type Login } from "./setup.ts";

// EXT-D5/D6: izin, cakupan PT, dan aksi tenaga eksternal.
const f = createExternalFixture("EW");
const { ids, call, data, error, worker } = f;
const prisma = getPrisma();
const READ = { permission: "EMPLOYEE_PERSONAL_READ" as const };
const WRITE = { permission: "EMPLOYEE_PERSONAL_WRITE" as const };
const P = "/external-workers";

type Who =
  | "sa"
  | "hrFull"
  | "hrRead"
  | "hrPlain"
  | "hrOther"
  | "personnel"
  | "manager"
  | "employee";
const logins = {} as Record<Who, Login>;
let subject: { id: string; nationalId: string };

beforeAll(async () => {
  await f.setup();
  const { loginAs } = f.auth;
  logins.sa = await loginAs("SUPER_ADMIN");
  logins.hrFull = await loginAs("HR_ADMIN", { grants: [READ, WRITE] });
  logins.hrRead = await loginAs("HR_ADMIN", { grants: [READ] });
  logins.hrPlain = await loginAs("HR_ADMIN");
  logins.hrOther = await loginAs("HR_ADMIN", { companies: [ids.other], grants: [READ, WRITE] });
  logins.personnel = await loginAs("HR_PERSONNEL", { companies: [ids.acp] });
  // MANAGER boleh diberi izin data pribadi untuk timnya; tetap tidak berlaku untuk tenaga eksternal.
  logins.manager = await loginAs("MANAGER", { grants: [READ, WRITE] });
  logins.employee = await loginAs("EMPLOYEE");
  const input = worker({ phoneNumber: "081200000501", birthDate: "1990-05-01" });
  const res = await call("POST", P, logins.sa, input);
  expect(res.status).toBe(201);
  subject = { id: (await data(res)).id, nationalId: input.nationalId };
});
afterAll(f.cleanup);

const importBody = (extra: Record<string, unknown> = {}) => ({
  type: "VENDOR",
  companyId: ids.acp,
  rows: [{ sourceRow: 2, raw: { fullName: "x" } }],
  ...extra,
});

describe("matriks izin", () => {
  // Kolom: daftar/jumlah/vendor · detail · tambah/import · ubah kerja · ubah pribadi · aksi · lihat pribadi
  const matrix: [Who, number, number, number, number, number, number, boolean][] = [
    ["sa", 200, 200, 201, 200, 200, 200, true],
    ["hrFull", 200, 200, 201, 200, 200, 200, true],
    ["hrRead", 200, 200, 403, 200, 403, 200, true],
    ["hrPlain", 200, 200, 403, 200, 403, 200, false],
    ["hrOther", 200, 404, 403, 404, 404, 404, false],
    ["personnel", 200, 200, 403, 403, 403, 403, false],
    ["manager", 403, 403, 403, 403, 403, 403, false],
    ["employee", 403, 403, 403, 403, 403, 403, false],
  ];
  test.each(matrix)(
    "%s",
    async (name, list, detail, add, editWork, editPersonal, act, personal) => {
      const who = logins[name];
      const status = async (method: string, path: string, payload?: unknown) =>
        (await call(method, path, who, payload)).status;
      for (const path of ["", "/counts", "/vendors"])
        expect(await status("GET", P + path)).toBe(list);
      // Saringan PT tidak membuka jumlah PT lain.
      const other = await call("GET", `${P}/counts?companyId=${ids.other}`, who);
      if (other.status === 200) expect(await data(other)).toEqual({ VENDOR: 0, OUTSOURCING: 0 });

      const res = await call("GET", `${P}/${subject.id}`, who);
      expect(res.status).toBe(detail);
      if (detail === 200) {
        const body = await data(res);
        expect(body.personal?.nationalId ?? null).toBe(personal ? subject.nationalId : null);
        if (!personal) expect(JSON.stringify(body)).not.toContain(subject.nationalId);
      }
      expect(await status("POST", P, worker())).toBe(add);
      expect(await status("POST", `${P}/import/preview`, importBody())).toBe(
        add === 201 ? 200 : add,
      );
      expect(
        await status("POST", `${P}/import/commit`, importBody({ previewHash: "0".repeat(64) })),
      ).toBe(add === 201 ? 409 : add);
      const one = `${P}/${subject.id}`;
      expect(await status("PATCH", one, { jobTitle: `Teknisi ${name}` })).toBe(editWork);
      expect(await status("PATCH", one, { birthPlace: `Kota ${name}` })).toBe(editPersonal);
      expect(await status("POST", `${one}/deactivate`, { endDate: "2026-12-01" })).toBe(act);
      expect(await status("POST", `${one}/reactivate`, {})).toBe(act);
      expect(
        await status("POST", `${one}/transfer`, {
          type: "VENDOR",
          companyId: ids.acp,
          vendor: { name: `PT Vendor ${f.RUN} ${name}` },
          effectiveDate: "2026-12-01",
          reason: "Uji",
        }),
      ).toBe(act);
    },
  );

  test("tanpa login 401; isian tidak sah 400", async () => {
    expect((await call("GET", P, null)).status).toBe(401);
    expect((await call("POST", P, logins.sa, worker({ nationalId: "123" }))).status).toBe(400);
    expect((await call("GET", `${P}/bukan-uuid`, logins.sa)).status).toBe(400);
  });
});

describe("cakupan PT", () => {
  const total = async (who: Login, query: string) =>
    ((await (await call("GET", `${P}?${query}`, who)).json()) as { meta: { total: number } }).meta
      .total;

  test("HR PT lain tidak menemukan orang ini lewat daftar, nama, NIK, atau penyaring PT", async () => {
    for (const query of [
      "status=ALL",
      `search=${f.RUN}`,
      `search=${subject.nationalId}`,
      `companyId=${ids.acp}`,
    ])
      expect(await total(logins.hrOther, query)).toBe(0);
    expect(await data(await call("GET", `${P}/counts`, logins.hrOther))).toEqual({
      VENDOR: 0,
      OUTSOURCING: 0,
    });
  });

  test("pencarian NIK hanya untuk pemegang izin data pribadi", async () => {
    expect(await total(logins.hrRead, `search=${subject.nationalId}`)).toBe(1);
    expect(await total(logins.hrPlain, `search=${subject.nationalId}`)).toBe(0);
    expect(await total(logins.personnel, `search=${subject.nationalId}`)).toBe(0);
  });

  test("HR tidak bisa menambah atau memindahkan ke PT di luar cakupan", async () => {
    expect((await call("POST", P, logins.hrFull, worker({ companyId: ids.other }))).status).toBe(
      403,
    );
    const res = await call("POST", `${P}/${subject.id}/transfer`, logins.hrFull, {
      type: "VENDOR",
      companyId: ids.other,
      vendor: { name: `PT Vendor ${f.RUN}` },
      effectiveDate: "2026-12-01",
      reason: "Uji",
    });
    expect(res.status).toBe(403);
  });

  test("Pindahkan bertanggal besok ditolak: PT dan akses KTP berubah saat itu juga", async () => {
    const tomorrow = shiftIsoDate(jakartaToday(), 1);
    const transfer = (effectiveDate: string) =>
      call("POST", `${P}/${subject.id}/transfer`, logins.sa, {
        type: "VENDOR",
        companyId: ids.other,
        vendor: { name: `PT Vendor ${f.RUN}` },
        effectiveDate,
        reason: "Uji",
      });
    const before = await prisma.externalWorker.findUniqueOrThrow({ where: { id: subject.id } });
    const res = await transfer(tomorrow);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Tanggal pindah tidak boleh setelah hari ini.");
    expect(await prisma.externalWorker.findUniqueOrThrow({ where: { id: subject.id } })).toEqual(
      before,
    );
  });

  test("NIK milik PT lain → pesan umum tanpa nama, PT, atau vendor", async () => {
    const res = await call(
      "POST",
      P,
      logins.hrOther,
      worker({ companyId: ids.other, nationalId: subject.nationalId }),
    );
    expect(res.status).toBe(409);
    expect((await error(res)).message).toBe("NIK sudah terdaftar. Hubungi Super Admin.");
  });
});

describe("aksi", () => {
  test("beda ejaan memakai vendor yang sama", async () => {
    const a = await data(
      await call("POST", P, logins.sa, worker({ vendor: { name: `PT. Ejaan ${f.RUN}` } })),
    );
    const b = await data(
      await call("POST", P, logins.sa, worker({ vendor: { name: `pt ejaan  ${f.RUN}` } })),
    );
    expect(b.vendor.id).toBe(a.vendor.id);
  });

  test("nonaktif: tanggal dicek, data terkunci, lalu bisa diaktifkan lagi", async () => {
    const { id } = await data(await call("POST", P, logins.sa, worker()));
    const off = (endDate: string) =>
      call("POST", `${P}/${id}/deactivate`, logins.sa, { endDate, note: "Kontrak selesai" });
    expect((await off("2026-11-01")).status).toBe(422);
    expect(await data(await off("2026-12-01"))).toMatchObject({
      isActive: false,
      endDate: "2026-12-01",
      exitNote: "Kontrak selesai",
    });
    expect((await off("2026-12-01")).status).toBe(409);
    expect((await call("PATCH", `${P}/${id}`, logins.sa, { jobTitle: "Lain" })).status).toBe(422);
    const on = await call("POST", `${P}/${id}/reactivate`, logins.sa, {});
    expect(await data(on)).toMatchObject({ isActive: true, endDate: null, exitNote: null });
  });

  test("audit mencatat nama isian yang berubah, tanpa nilainya", async () => {
    const { id } = await data(await call("POST", P, logins.sa, worker()));
    const nationalId = f.nik();
    await call("PATCH", `${P}/${id}`, logins.sa, { nationalId, ktpAddress: "Jl. Rahasia 1" });
    const logs = await f.prisma.auditLog.findMany({ where: { entityId: id } });
    expect(logs.map((l) => l.action).sort()).toEqual([
      "external_worker.worker.create",
      "external_worker.worker.update",
    ]);
    const text = JSON.stringify(logs);
    expect(text).toContain("ktpAddress");
    expect(text).not.toContain("Rahasia");
    expect(text).not.toContain(nationalId);
  });
});
