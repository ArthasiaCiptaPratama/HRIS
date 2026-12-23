import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { normalizeVendorName } from "@hris/shared";
import { createExternalFixture, type Login } from "./setup.ts";

// EXT-D3/D4: import tenaga eksternal — CREATE / SKIP / HOLD, vendor, dan data yang berubah sejak pratinjau.
const f = createExternalFixture("EI");
const { ids, call, data, error } = f;
const READ = { permission: "EMPLOYEE_PERSONAL_READ" as const };
const WRITE = { permission: "EMPLOYEE_PERSONAL_WRITE" as const };
const DOCS = { permission: "EMPLOYEE_DOCUMENTS_WRITE" as const };
const VENDOR = `PT. Impor ${f.RUN}`;
const drive = (n: number) => `https://drive.google.com/open?id=dummy${String(n).padStart(24, "0")}`;
let sa: Login;
let hr: Login;
let hrNoDocs: Login;
let hrOther: Login;

beforeAll(async () => {
  await f.setup();
  sa = await f.auth.loginAs("SUPER_ADMIN");
  hr = await f.auth.loginAs("HR_ADMIN", { grants: [READ, WRITE, DOCS] });
  hrNoDocs = await f.auth.loginAs("HR_ADMIN", { grants: [WRITE] });
  hrOther = await f.auth.loginAs("HR_ADMIN", {
    companies: [ids.other],
    grants: [READ, WRITE, DOCS],
  });
});
afterAll(f.cleanup);

type Raw = Record<string, unknown>;
const person = (extra: Raw = {}): Raw => ({
  fullName: `Impor ${f.RUN}`,
  ktpNumber: f.nik(),
  companyCode: VENDOR,
  positionName: `Teknisi ${f.RUN}`,
  joinDate: "2026-11-02",
  emergencyContactName: "Kontak",
  emergencyContactRelationship: "Istri",
  attachKtp: drive(1),
  attachPhoto: drive(2),
  ...extra,
});
const body = (raws: Raw[], extra: Raw = {}) => ({
  type: "VENDOR",
  companyId: ids.acp,
  rows: raws.map((raw, i) => ({ sourceRow: i + 2, raw })),
  ...extra,
});
const preview = async (who: Login, payload: unknown) => {
  const res = await call("POST", "/external-workers/import/preview", who, payload);
  expect(res.status).toBe(200);
  return data(res);
};
const commit = async (who: Login, payload: Raw) => {
  const { previewHash } = await preview(who, payload);
  const res = await call("POST", "/external-workers/import/commit", who, {
    ...payload,
    previewHash,
  });
  expect(res.status).toBe(201);
  return data(res);
};
// biome-ignore lint/suspicious/noExplicitAny: hasil pratinjau
const codes = (p: any) => p.rows.map((r: any) => [r.action, ...r.issues.map((i: any) => i.code)]);

describe("file form vendor", () => {
  const valid = Array.from({ length: 10 }, () => person());
  const mismatch = person({ birthDate: "1990-05-01" });
  const numeric = person({ ktpNumber: 6472010105900012 });

  test("12 baris: 11 dibuat, 1 ditahan, 1 peringatan; vendor & antrean berkas ikut dibuat", async () => {
    const payload = body([...valid, mismatch, numeric]);
    const p = await preview(sa, payload);
    expect(p.counts).toEqual({ total: 12, create: 11, skip: 0, hold: 1 });
    expect(p.rows[10].issues.map((i: { code: string }) => i.code)).toEqual(["NIK_MISMATCH"]);
    expect(p.rows[11].issues[0].message).toBe("Ketik ulang NIK dari KTP (16 angka)");
    expect(p.vendors).toMatchObject([{ status: "NEW", rowCount: 11 }]);
    // Pratinjau tidak menulis apa pun.
    expect(await f.prisma.vendor.count({ where: { name: VENDOR } })).toBe(0);

    expect(await commit(sa, payload)).toEqual({ counts: p.counts, vendorsCreated: 1 });
    const saved = await f.prisma.externalWorker.findMany({
      where: { vendor: { name: VENDOR } },
      include: { files: true },
    });
    expect(saved).toHaveLength(11);
    expect(saved.every((w) => w.emergencyContactName === "Kontak" && w.files.length === 2)).toBe(
      true,
    );
    // Nama vendor & jabatan tidak pernah menjadi PT atau jabatan master.
    expect(await f.prisma.position.count({ where: { name: `Teknisi ${f.RUN}` } })).toBe(0);
    expect(await f.prisma.company.count({ where: { name: { contains: `Impor ${f.RUN}` } } })).toBe(
      0,
    );
  });

  test("impor ulang tidak membuat apa pun; NIK yang dikoreksi menambah 1 orang", async () => {
    const again = body([...valid, mismatch, numeric]);
    expect((await commit(sa, again)).counts).toEqual({ total: 12, create: 0, skip: 11, hold: 1 });
    const fixed = body([...valid, mismatch, { ...numeric, ktpNumber: f.nik() }]);
    expect(await commit(sa, fixed)).toEqual({
      counts: { total: 12, create: 1, skip: 11, hold: 0 },
      vendorsCreated: 0,
    });
    expect(await f.prisma.externalWorker.count({ where: { vendor: { name: VENDOR } } })).toBe(12);
  });
});

describe("hasil per baris", () => {
  test("terdaftar: sama → SKIP dengan nama isian; vendor/PT/jenis berbeda atau nonaktif → HOLD", async () => {
    const raw = person({ phoneNumber: "081200000601" });
    await commit(sa, body([raw]));
    const [skipped] = (await preview(sa, body([{ ...raw, phoneNumber: "081200000602" }]))).rows;
    expect(skipped.action).toBe("SKIP");
    expect(skipped.issues[0].message).toContain("berbeda pada: ");
    expect(skipped.issues[0].message).not.toContain("0812");
    const hold = [["HOLD", "DIFFERENT_PLACEMENT"]];
    expect(codes(await preview(sa, body([raw], { type: "OUTSOURCING" })))).toEqual(hold);
    expect(codes(await preview(sa, body([raw], { companyId: ids.other })))).toEqual(hold);
    const other = { ...raw, companyCode: `CV Zebra Khatulistiwa ${f.RUN}` };
    const key = normalizeVendorName(other.companyCode);
    const choice = { vendorChoices: { [key]: { create: true } } };
    expect(codes(await preview(sa, body([other], choice)))).toEqual(hold);

    await f.prisma.externalWorker.update({
      where: { nationalId: raw.ktpNumber as string },
      data: { isActive: false, endDate: new Date("2026-12-01") },
    });
    expect(codes(await preview(sa, body([raw])))).toEqual([["HOLD", "INACTIVE"]]);
    // Kini karyawan aktif: arahkan ke masalah sebenarnya, bukan "Aktifkan kembali" yang akan ditolak.
    await f.employee({ personal: { create: { ktpNumber: raw.ktpNumber } } });
    expect(codes(await preview(sa, body([raw])))).toEqual([["HOLD", "NIK_INTERNAL_ACTIVE"]]);
  });

  test("tanpa izin baca data pribadi, isian pribadi yang berbeda tidak disebut", async () => {
    const raw = person({ birthPlace: "Samarinda" });
    await commit(sa, body([raw]));
    const [r] = (await preview(hrNoDocs, body([{ ...raw, birthPlace: "Tebakan" }]))).rows;
    expect(r.issues[0].message).toBe("Sudah terdaftar.");
  });

  test("NIK orang PT lain → pesan umum, tidak bisa ditebak lewat pratinjau", async () => {
    const raw = person();
    await commit(sa, body([raw]));
    const [r] = (await preview(hrOther, body([raw], { companyId: ids.other }))).rows;
    expect(r.action).toBe("HOLD");
    expect(r.issues.map((i: { message: string }) => i.message)).toEqual([
      "NIK sudah terdaftar. Hubungi Super Admin.",
    ]);
  });

  test("NIK karyawan internal aktif ditahan; calon tidak dihitung", async () => {
    const [active, candidate] = [person(), person()];
    await f.employee({ personal: { create: { ktpNumber: active.ktpNumber } } });
    await f.employee({
      onboardingStatus: "FILLING",
      personal: { create: { ktpNumber: candidate.ktpNumber } },
    });
    const p = await preview(hr, body([active, candidate]));
    expect(codes(p)).toEqual([["HOLD", "NIK_INTERNAL_ACTIVE"], ["CREATE"]]);
  });

  test("NIK berulang: identik → sisanya dilewati; bertentangan → semua ditahan", async () => {
    const [same, clash] = [person(), person()];
    const p = await preview(sa, body([same, same, clash, { ...clash, fullName: "Orang lain" }]));
    expect(codes(p)).toEqual([
      ["CREATE"],
      ["SKIP", "DUPLICATE_IN_FILE"],
      ["HOLD", "DUPLICATE_CONFLICT"],
      ["HOLD", "DUPLICATE_CONFLICT"],
    ]);
  });

  test("tanpa izin dokumen: orang tersimpan, KTP dan ID Drive-nya tidak", async () => {
    const raw = person();
    expect((await preview(hrNoDocs, body([raw]))).skippedFields).toEqual(["attachKtp"]);
    await commit(hrNoDocs, body([raw]));
    const saved = await f.prisma.externalWorker.findUniqueOrThrow({
      where: { nationalId: raw.ktpNumber as string },
      include: { files: true },
    });
    expect(saved.files.map((x) => x.kind)).toEqual(["PHOTO"]);
  });
});

describe("vendor mirip", () => {
  const base = `PT Garuda Nusantara ${f.RUN}`;
  const typo = `PT Garuda Nusantra ${f.RUN}`;
  const key = normalizeVendorName(typo);

  test("wajib dipilih; pakai yang ada tidak membuat vendor baru", async () => {
    await commit(
      sa,
      body([person({ companyCode: base })], {
        vendorChoices: { [normalizeVendorName(base)]: { create: true } },
      }),
    );
    const rows = [person({ companyCode: typo })];
    const p = await preview(sa, body(rows));
    expect(codes(p)).toEqual([["HOLD", "VENDOR_CHOICE_REQUIRED"]]);
    expect(p.vendors[0]).toMatchObject({ key, status: "CHOICE_REQUIRED", similar: { name: base } });
    const vendorId = p.vendors[0].similar.id;
    expect(await commit(sa, body(rows, { vendorChoices: { [key]: { vendorId } } }))).toMatchObject({
      counts: { create: 1 },
      vendorsCreated: 0,
    });
  });

  test("dua ejaan baru dalam satu file bisa disatukan", async () => {
    const [a, b] = [`CV Sinar Borneo ${f.RUN}`, `CV Sinar Borno ${f.RUN}`];
    const [ka, kb] = [normalizeVendorName(a), normalizeVendorName(b)];
    const rows = [person({ companyCode: a }), person({ companyCode: b })];
    const vendorChoices = { [ka]: { create: true }, [kb]: { sameAs: ka } };
    expect(
      codes(await preview(sa, body(rows, { vendorChoices: { [ka]: { create: true } } })))[1],
    ).toEqual(["HOLD", "VENDOR_CHOICE_REQUIRED"]);
    expect(await commit(sa, body(rows, { vendorChoices }))).toMatchObject({
      counts: { create: 2 },
      vendorsCreated: 1,
    });
  });
});

test("data berubah sejak pratinjau → 409 dan tidak ada yang tersimpan", async () => {
  const [first, second] = [person(), person()];
  const payload = body([first, second]);
  const { previewHash } = await preview(sa, payload);
  await commit(sa, body([first]));
  const res = await call("POST", "/external-workers/import/commit", sa, {
    ...payload,
    previewHash,
  });
  expect(res.status).toBe(409);
  expect((await error(res)).message).toContain("Ulangi pratinjau");
  expect(
    await f.prisma.externalWorker.count({ where: { nationalId: second.ktpNumber as string } }),
  ).toBe(0);
});
