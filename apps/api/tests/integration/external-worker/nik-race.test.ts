import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { completeData } from "../../helpers/onboarding.ts";
import { createExternalFixture, type Login } from "./setup.ts";

// EXT-D7: satu NIK hanya aktif di satu tempat, juga bila karyawan & tenaga eksternal disimpan bersamaan.
const f = createExternalFixture("EN");
const { ids, call } = f;
const ROUNDS = 6;
let sa: Login;

beforeAll(async () => {
  await f.setup();
  sa = await f.auth.loginAs("SUPER_ADMIN");
});
afterAll(f.cleanup);

const personal = (ktpNumber: string) => ({ personal: { create: { ktpNumber } } });
const inactive = { isActive: false, endDate: new Date("2026-06-01") };
const importRow = (nationalId: string) => ({
  fullName: `Impor ${f.RUN}`,
  ktpNumber: nationalId,
  companyCode: `PT Vendor ${f.RUN}`,
  positionName: "Teknisi",
  joinDate: "2026-11-02",
});
async function externalImport(nationalId: string) {
  const payload = {
    type: "VENDOR",
    companyId: ids.acp,
    rows: [{ sourceRow: 2, raw: importRow(nationalId) }],
  };
  const res = await call("POST", "/external-workers/import/preview", sa, payload);
  const { previewHash } = await f.data(res);
  return () => call("POST", "/external-workers/import/commit", sa, { ...payload, previewHash });
}

/** Tiap jalur menyiapkan data untuk satu NIK, lalu mengembalikan aksi yang dilombakan. */
type Prepare = (nationalId: string) => Promise<() => Response | Promise<Response>>;

const internal: Record<string, Prepare> = {
  "tambah karyawan": async (nationalId) => () =>
    call("POST", "/employees", sa, {
      companyId: ids.acp,
      employeeNumber: `EXT-${f.RUN}-${nationalId.slice(-6)}`,
      fullName: `Internal ${f.RUN}`,
      joinDate: "2026-11-02",
      employmentStatusId: ids.status,
      positionId: ids.position,
      profile: { personal: { ktpNumber: nationalId } },
    }),
  "ubah NIK oleh HR": async (nationalId) => {
    const id = await f.employee();
    return () =>
      call("PATCH", `/employees/${id}/profile`, sa, { personal: { ktpNumber: nationalId } });
  },
  "aktifkan kembali": async (nationalId) => {
    const id = await f.employee({ ...inactive, ...personal(nationalId) });
    return () => call("POST", `/employees/${id}/reactivate`, sa, { effectiveDate: "2026-12-01" });
  },
  "setujui onboarding": async (nationalId) => {
    const id = await f.employee({ onboardingStatus: "SUBMITTED", ...personal(nationalId) });
    await completeData(id, sa.account.id);
    return () =>
      call("POST", `/onboarding/${id}/decision`, sa, { decision: "APPROVED", ptkpStatus: "TK0" });
  },
  "setujui ubah data": async (nationalId) => {
    const employeeId = await f.employee();
    const { id } = await f.prisma.dataChangeRequest.create({
      data: {
        employeeId,
        section: "PERSONAL",
        payload: { ktpNumber: nationalId },
        submittedBy: sa.account.id,
      },
    });
    return () => call("POST", `/data-changes/${id}/decision`, sa, { decision: "APPROVE" });
  },
  "karyawan melengkapi data": async (nationalId) => {
    const employeeId = await f.employee({
      completionRequired: true,
      identityVerifiedAt: new Date(),
      ...personal(f.nik()),
    });
    const self = await f.auth.loginAs("EMPLOYEE", { employeeId });
    return () => call("PUT", "/onboarding/me/personal", self, { ktpNumber: nationalId });
  },
  "import karyawan": async (nationalId) => {
    const position = await f.prisma.position.findUniqueOrThrow({
      where: { id: ids.position },
      include: { department: true },
    });
    const payload = {
      fileName: `${f.RUN}.xlsx`,
      fileSha256: "a".repeat(64),
      mode: "CREATE_ONLY",
      companyId: ids.acp,
      defaultEmploymentStatusId: ids.status,
      rows: [
        {
          sourceRow: 2,
          raw: {
            employeeNumber: `EXT-${f.RUN}-${nationalId.slice(-6)}`,
            fullName: `Internal ${f.RUN}`,
            joinDate: "2026-11-02",
            departmentName: position.department?.name,
            positionName: position.name,
            ktpNumber: nationalId,
          },
        },
      ],
    };
    const res = await call("POST", "/employee-imports/preview", sa, payload);
    const { previewHash } = await f.data(res);
    return () => call("POST", "/employee-imports", sa, { ...payload, previewHash });
  },
};
const external: Record<string, Prepare> = {
  "tambah eksternal": async (nationalId) => () =>
    call("POST", "/external-workers", sa, f.worker({ nationalId })),
  "import eksternal": externalImport,
  "ubah NIK eksternal": async (nationalId) => {
    const { id } = await f.data(await call("POST", "/external-workers", sa, f.worker()));
    return () => call("PATCH", `/external-workers/${id}`, sa, { nationalId });
  },
  "aktifkan kembali eksternal": async (nationalId) => {
    const res = await call("POST", "/external-workers", sa, f.worker({ nationalId }));
    const { id } = await f.data(res);
    await call("POST", `/external-workers/${id}/deactivate`, sa, { endDate: "2026-12-01" });
    return () => call("POST", `/external-workers/${id}/reactivate`, sa, {});
  },
};

async function activeOwners(nationalId: string) {
  const employees = await f.prisma.employee.count({
    where: { isActive: true, onboardingStatus: "APPROVED", personal: { ktpNumber: nationalId } },
  });
  const workers = await f.prisma.externalWorker.count({ where: { nationalId, isActive: true } });
  return employees + workers;
}

async function race(a: Prepare, b: Prepare, round: number) {
  const nationalId = f.nik();
  const [runA, runB] = [await a(nationalId), await b(nationalId)];
  // Urutan mulai bergantian supaya kedua sisi pernah menang.
  const pair = round % 2 ? [runA(), runB()] : [runB(), runA()];
  const statuses = (await Promise.all(pair)).map((r) => r.status);
  const wins = statuses.filter((s) => s < 300).length;
  return {
    wins,
    server: statuses.filter((s) => s >= 500).length,
    active: await activeOwners(nationalId),
  };
}

const EXACTLY_ONE = { wins: 1, server: 0, active: 1 };

describe("disimpan bersamaan: tepat satu berhasil", () => {
  const pairs = [
    ...Object.keys(internal).map((name) => [name, "tambah eksternal"]),
    ...Object.keys(external).map((name) => ["tambah karyawan", name]),
    ["aktifkan kembali", "aktifkan kembali eksternal"],
    ["ubah NIK oleh HR", "import eksternal"],
  ] as [string, string][];
  test.each(pairs)("%s vs %s", async (a, b) => {
    for (let round = 0; round < ROUNDS; round += 1)
      expect(await race(internal[a] as Prepare, external[b] as Prepare, round)).toEqual(
        EXACTLY_ONE,
      );
  });

  test("dua tenaga eksternal ber-NIK sama", async () => {
    const add = external["tambah eksternal"] as Prepare;
    for (let round = 0; round < ROUNDS; round += 1)
      expect(await race(add, externalImport, round)).toEqual(EXACTLY_ONE);
  });
});

test("NIK baru tidak lolos lewat Aktifkan kembali yang berjalan bersamaan", async () => {
  for (let round = 0; round < ROUNDS; round += 1) {
    const nationalId = f.nik();
    await call("POST", "/external-workers", sa, f.worker({ nationalId }));
    const id = await f.employee({ ...inactive, ...personal(f.nik()) });
    await Promise.all([
      call("PATCH", `/employees/${id}/profile`, sa, { personal: { ktpNumber: nationalId } }),
      call("POST", `/employees/${id}/reactivate`, sa, { effectiveDate: "2026-12-01" }),
    ]);
    expect(await activeOwners(nationalId)).toBe(1);
  }
});

describe("aturan", () => {
  test("calon boleh menyimpan NIK tenaga eksternal; persetujuannya ditolak", async () => {
    const nationalId = f.nik();
    await call("POST", "/external-workers", sa, f.worker({ nationalId }));
    const approve = await (internal["setujui onboarding"] as Prepare)(nationalId);
    const res = await approve();
    expect(res.status).toBe(422);
    expect((await f.error(res)).message).toContain("tenaga eksternal aktif");
  });

  test("setelah eksternal dinonaktifkan, orangnya bisa menjadi karyawan", async () => {
    const nationalId = f.nik();
    const { id } = await f.data(
      await call("POST", "/external-workers", sa, f.worker({ nationalId })),
    );
    const add = await (internal["tambah karyawan"] as Prepare)(nationalId);
    expect((await add()).status).toBe(422);
    await call("POST", `/external-workers/${id}/deactivate`, sa, { endDate: "2026-12-01" });
    expect((await add()).status).toBe(201);
    expect((await call("POST", `/external-workers/${id}/reactivate`, sa, {})).status).toBe(409);
  });

  test("HR tanpa akses ke PT eksternal hanya mendapat pesan umum", async () => {
    const nationalId = f.nik();
    await call("POST", "/external-workers", sa, f.worker({ nationalId, companyId: ids.other }));
    const hr = await f.auth.loginAs("HR_ADMIN", {
      grants: [{ permission: "EMPLOYEE_PERSONAL_WRITE" }],
    });
    const id = await f.employee();
    const res = await call("PATCH", `/employees/${id}/profile`, hr, {
      personal: { ktpNumber: nationalId },
    });
    expect(res.status).toBe(422);
    expect((await f.error(res)).message).toBe("NIK sudah terdaftar. Hubungi Super Admin.");
  });
});
