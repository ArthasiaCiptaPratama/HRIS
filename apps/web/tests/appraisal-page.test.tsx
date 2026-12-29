import { APPRAISAL_PERIOD_EXISTS, APPRAISAL_STALE, TEMPLATES } from "@hris/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { setSelectedCompany } from "@/features/employee/company-scope";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// PK T3a: halaman HR Penilaian Kinerja di atas API (saklar `appraisal`).

const LIST = "/personal/penilaian-kinerja";
const ref = (id: string, name: string) => ({ id, name });
const person = (id: string, fullName: string, extra: Record<string, unknown> = {}) => ({
  id,
  employeeNumber: null,
  fullName,
  workEmail: null,
  phoneNumber: null,
  gender: null,
  joinDate: "2024-01-02",
  endDate: null,
  isActive: true,
  exitReason: null,
  employmentStatus: { id: "st", name: "Karyawan Tetap", category: "PERMANENT" },
  company: { id: "co", name: "PT Uji", code: "UJI" },
  position: ref("p-staff", "Staf Uji"),
  department: ref("d1", "Divisi Uji"),
  workLocation: null,
  grade: ref("g2", "Grade 2"),
  manager: null,
  photoUrl: null,
  ...extra,
});
const people = [
  person("e1", "Karyawan Uji", { manager: ref("m1", "Penilai Uji") }),
  person("e2", "Karyawan Tiga", { grade: ref("g3", "Grade 3") }),
  person("m1", "Penilai Uji", { manager: ref("s1", "Superior Uji") }),
  person("s1", "Superior Uji"),
];
const detailOf = (p: (typeof people)[number]) => ({
  ...p,
  emergencyPhone: null,
  emergencyContactName: null,
  emergencyContactRelationship: null,
  account: null,
  access: {
    manage: true,
    deactivate: false,
    personal: false,
    bank: false,
    print: false,
    photo: false,
  },
  educations: [],
  trainings: [],
  histories: [],
});

const assignee = (id: string, fullName: string) => ({
  id,
  fullName,
  positionName: "Kepala Uji",
  isActive: true,
  hasActiveAccount: true,
});
const NO_CAN = {
  update: false,
  editScores: false,
  send: false,
  submit: false,
  approve: false,
  reject: false,
  reopen: false,
  reassignAppraiser: false,
  reassignSuperior: false,
  delete: false,
  pdf: false,
};
function appraisal(extra: Record<string, unknown> = {}, can: Partial<typeof NO_CAN> = {}) {
  return {
    id: "a1",
    status: "DRAFT",
    revision: 1,
    employee: { id: "e1", fullName: "Karyawan Uji", employeeNumber: "UJI-1" },
    companyId: "co",
    templateCode: "G12",
    templateRevision: "RDA-FRM-HMC-06 Rev 00",
    periodYear: 2026,
    periodSemester: "S2",
    employeePositionName: "Staf Uji",
    employeeGradeName: "Grade 2",
    employeeDepartmentName: "Divisi Uji",
    appraiser: assignee("m1", "Penilai Uji"),
    superior: assignee("s1", "Superior Uji"),
    maxScore: 44,
    totalScore: null,
    percentage: null,
    rating: null,
    submittedAt: null,
    approvedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
    scores: [],
    notes: "",
    developmentAreas: "",
    can: { ...NO_CAN, ...can },
    ...extra,
  };
}

const V1 = "2026-12-02T00:00:00.000Z";
const V2 = "2026-12-05T00:00:00.000Z";

type Reply = [number, unknown];
interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown> | undefined;
}
const error = (status: number, message: string, reason?: string): Reply => [
  status,
  {
    error: {
      code: status === 409 ? "CONFLICT" : "BUSINESS_RULE_VIOLATION",
      message,
      requestId: "r",
      ...(reason ? { details: [{ reason }] } : {}),
    },
  },
];

function mockFetch({
  role = me("HR_ADMIN"),
  rows = [appraisal()],
  detail = appraisal(),
  handle,
}: {
  role?: ReturnType<typeof me>;
  rows?: ReturnType<typeof appraisal>[];
  detail?: ReturnType<typeof appraisal>;
  handle?: (call: Call) => Reply | undefined;
} = {}) {
  const calls: Call[] = [];
  const meta = { page: 1, pageSize: 20 };
  const reply = (call: Call): Reply => {
    const { path } = call;
    const custom = handle?.(call);
    if (custom) return custom;
    if (path === "/me") return [200, { data: role }];
    if (path === "/notifications")
      return [200, { data: [], meta: { ...meta, total: 0, unreadCount: 0 } }];
    if (path === "/master-data")
      return [
        200,
        {
          data: {
            companies: [{ id: "co", code: "UJI", name: "PT Uji" }],
            departments: [],
            positions: [],
            employmentStatuses: [],
            grades: [],
            workLocations: [],
          },
        },
      ];
    if (path === "/employees")
      return [200, { data: people, meta: { ...meta, total: people.length } }];
    const found = people.find((p) => path === `/employees/${p.id}`);
    if (found) return [200, { data: detailOf(found) }];
    if (path === "/appraisal-templates")
      return [
        200,
        {
          data: [
            {
              ...TEMPLATES.G12,
              revision: "RDA-FRM-HMC-06 Rev 00",
              maxScore: 44,
            },
          ],
        },
      ];
    if (path === "/appraisals" && call.method === "GET")
      return [200, { data: rows, meta: { ...meta, total: rows.length } }];
    if (path === "/appraisals/a1/events")
      return [
        200,
        {
          data: [
            {
              id: "ev1",
              revision: 1,
              action: "CREATE",
              fromStatus: null,
              toStatus: "DRAFT",
              actor: { accountId: "acc", employeeId: null, fullName: "HR Uji" },
              note: null,
              details: null,
              createdAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        },
      ];
    if (path === "/appraisals/a1" && call.method === "GET") return [200, { data: detail }];
    return [404, { error: { code: "NOT_FOUND", message: "Tidak ditemukan.", requestId: "r" } }];
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const call: Call = {
        method: init?.method ?? "GET",
        path: url.pathname.replace("/api/v1", ""),
        query: url.searchParams,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      const [status, body] = reply(call);
      return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  return calls;
}

const lastList = (calls: Call[]) =>
  calls.filter((c) => c.method === "GET" && c.path === "/appraisals").at(-1)?.query;
const sent = (calls: Call[], method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);
const click = async (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) =>
  user.click(await screen.findByRole("button", { name }));
type User = ReturnType<typeof userEvent.setup>;
// Tombol di dialog membuka daftar karyawan; pilih satu baris di sana.
async function pick(user: User, scope: HTMLElement, button: string, name: RegExp) {
  await user.click(within(scope).getByRole("button", { name: button }));
  await user.click(await screen.findByRole("button", { name }));
}

beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
});
afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!FEATURES.appraisal)("Penilaian Kinerja (HR)", () => {
  it("daftar: filter dari URL sampai ke permintaan, hasil kosong bukan nol, lencana", async () => {
    const calls = mockFetch({
      rows: [
        appraisal({ needsReassignment: true, employeeInactive: true }),
        appraisal({
          id: "a2",
          status: "APPROVED",
          percentage: 75,
          totalScore: 33,
          rating: "GOOD",
        }),
      ],
    });
    const user = userEvent.setup();
    const { router } = renderAt(
      `${LIST}?status=DRAFT,APPROVED&year=2026&semester=S2&template=G12&rating=GOOD&reassign=true&q=uji&sort=percentage%3Aasc`,
    );
    const table = await screen.findByRole("table", { name: "Daftar penilaian kinerja" });
    expect(
      (await within(table).findAllByText("Perlu ganti penilai atau superior")).length,
    ).toBeGreaterThan(0);
    expect(within(table).getAllByText("Karyawan nonaktif").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("75.00%").length).toBeGreaterThan(0);
    expect(within(table).queryByText("0.00%")).not.toBeInTheDocument();
    expect(Object.fromEntries(lastList(calls) ?? [])).toMatchObject({
      scope: "hr",
      status: "DRAFT,APPROVED",
      periodYear: "2026",
      periodSemester: "S2",
      templateCode: "G12",
      rating: "GOOD",
      needsReassignment: "true",
      q: "uji",
      sort: "percentage:asc",
      page: "1",
    });
    await user.click(within(table).getByRole("button", { name: "Periode" }));
    await waitFor(() => expect(lastList(calls)?.get("sort")).toBe("period:asc"));
    expect(router.state.location.search).toContain("sort=period%3Aasc");
  }, 60_000);

  it.each([
    [LIST, "Belum ada penilaian"],
    [`${LIST}?status=DRAFT`, "Tidak ada yang cocok"],
  ])("keadaan kosong %s", async (path, title) => {
    mockFetch({ rows: [] });
    renderAt(path);
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it("gagal memuat daftar menampilkan pesan API", async () => {
    mockFetch({
      handle: (c) => (c.path === "/appraisals" ? error(500, "Gangguan uji.") : undefined),
    });
    renderAt(LIST);
    expect(await screen.findByText("Gangguan uji.", {}, { timeout: 15_000 })).toBeInTheDocument();
  });

  it("buat draf: penilai/superior bawaan tidak dikirim, 409 tampil; Buat dan kirim", async () => {
    let first = true;
    const calls = mockFetch({
      handle: (c) => {
        if (c.method !== "POST" || c.path !== "/appraisals") return undefined;
        if (first) {
          first = false;
          return error(409, "Penilaian untuk periode ini sudah ada.", APPRAISAL_PERIOD_EXISTS);
        }
        return [201, { data: appraisal(), warnings: [{ code: "SUPERIOR_NO_ACCOUNT" }] }];
      },
    });
    const user = userEvent.setup();
    const { router } = renderAt(LIST);
    await click(user, "Buat draf");
    const dialog = await screen.findByRole("dialog", { name: "Buat draf penilaian" });
    await pick(user, dialog, "Pilih karyawan yang dinilai", /Karyawan Uji/);
    expect(await within(dialog).findByText("Superior Uji")).toBeInTheDocument();
    expect(within(dialog).getByText("Penilai Uji")).toBeInTheDocument();
    expect(within(dialog).getByText(/Bawaan dari grade: Grade 1/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Simpan draf" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("sudah ada");
    await user.click(within(dialog).getByRole("button", { name: "Buat dan kirim" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`${LIST}/a1`));
    const [draft, send] = sent(calls, "POST", "/appraisals");
    expect(draft?.body).toEqual({
      employeeId: "e1",
      templateCode: "G12",
      periodYear: expect.any(Number),
      periodSemester: expect.stringMatching(/S[12]/),
    });
    expect(send?.body).toMatchObject({ sendNow: true });
  }, 60_000);

  it("buat draf: hanya orang yang diganti yang dikirim, 422 tampil apa adanya", async () => {
    const calls = mockFetch({
      handle: (c) =>
        c.method === "POST" && c.path === "/appraisals"
          ? error(422, "Penilai dan superior harus orang yang berbeda.")
          : undefined,
    });
    const user = userEvent.setup();
    renderAt(LIST);
    await click(user, "Buat draf");
    const dialog = await screen.findByRole("dialog", { name: "Buat draf penilaian" });
    await pick(user, dialog, "Pilih karyawan yang dinilai", /Karyawan Uji/);
    await within(dialog).findByText("Superior Uji");
    await pick(user, dialog, "Ganti superior", /Karyawan Tiga/);
    await user.click(within(dialog).getByRole("button", { name: "Simpan draf" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Penilai dan superior harus orang yang berbeda.",
    );
    const body = sent(calls, "POST", "/appraisals")[0]?.body;
    expect(body).toMatchObject({ superiorId: "e2" });
    expect(body).not.toHaveProperty("appraiserId");
  }, 60_000);

  it("draf massal: templat per grade, hasil dibuat/dilewati/peringatan per karyawan", async () => {
    const calls = mockFetch({
      handle: (c) =>
        c.path === "/appraisals/bulk-drafts"
          ? [
              200,
              {
                data: {
                  created: 1,
                  skipped: 1,
                  results: [
                    {
                      employeeId: "e1",
                      outcome: "SEND_BLOCKED",
                      appraisalId: "a1",
                      warnings: ["APPRAISER_MISSING"],
                    },
                    { employeeId: "e2", outcome: "EXISTS" },
                  ],
                },
              },
            ]
          : undefined,
    });
    const user = userEvent.setup();
    renderAt(LIST);
    await click(user, "Draf massal");
    const dialog = await screen.findByRole("dialog", { name: "Draf massal" });
    await user.click(await within(dialog).findByRole("checkbox", { name: /Karyawan Uji/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Karyawan Tiga/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Langsung kirim ke Penilai" }));
    await user.click(within(dialog).getByRole("button", { name: "Buat 2 draf" }));
    const result = await screen.findByRole("dialog", { name: "Hasil draf massal" });
    expect(result).toHaveTextContent("1 dibuat, 1 dilewati.");
    const [uji, tiga] = within(result).getAllByRole("listitem");
    expect(uji).toHaveTextContent("Karyawan Uji");
    expect(uji).toHaveTextContent("belum terkirim");
    expect(uji).toHaveTextContent("Penilai belum diisi");
    expect(tiga).toHaveTextContent("Karyawan Tiga");
    expect(tiga).toHaveTextContent("sudah ada penilaian");
    // `EXISTS` di luar cakupan dikirim tanpa id: tidak ada tautan.
    expect(within(uji as HTMLElement).getByRole("link")).toHaveAttribute("href", `${LIST}/a1`);
    expect(within(tiga as HTMLElement).queryByRole("link")).not.toBeInTheDocument();
    expect(sent(calls, "POST", "/appraisals/bulk-drafts")[0]?.body).toMatchObject({
      companyId: "co",
      templateCode: "G12",
      employeeIds: ["e1", "e2"],
      overrides: [{ employeeId: "e2", templateCode: "G3" }],
      sendNow: true,
    });
  }, 60_000);

  it("detail: tombol mengikuti `can`; skor kosong bukan nol", async () => {
    mockFetch({ detail: appraisal({ status: "AWAITING_APPRAISER" }) });
    renderAt(`${LIST}/a1`);
    expect(await screen.findByText(/Hasil dihitung setelah Penilai/)).toBeInTheDocument();
    expect((await screen.findAllByText("Belum dinilai")).length).toBe(11);
    expect(await screen.findByText("Draf dibuat")).toBeInTheDocument();
    expect(screen.queryByText(/revisi 1/i)).not.toBeInTheDocument();
    for (const name of [/Kirim ke Penilai/, /Ubah draf/, /Ganti penilai/, /Buka ulang/, /Hapus/])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("detail: kirim 422 tampil apa adanya; ubah draf mengirim expectedUpdatedAt, 409 memuat ulang", async () => {
    const calls = mockFetch({
      detail: appraisal({}, { send: true, update: true }),
      handle: (c) => {
        if (c.path === "/appraisals/a1/send")
          return error(422, "Penilai dan superior wajib diisi.");
        if (c.method === "PATCH")
          return error(409, "Penilaian ini baru saja berubah.", APPRAISAL_STALE);
        return undefined;
      },
    });
    const user = userEvent.setup();
    renderAt(`${LIST}/a1`);
    await click(user, "Kirim ke Penilai");
    const send = await screen.findByRole("dialog", { name: "Kirim ke Penilai?" });
    await user.click(within(send).getByRole("button", { name: "Kirim" }));
    expect(await within(send).findByRole("alert")).toHaveTextContent(
      "Penilai dan superior wajib diisi.",
    );
    await user.click(within(send).getByRole("button", { name: "Batal" }));

    const toastError = vi.spyOn(toast, "error");
    await click(user, "Ubah draf");
    const edit = await screen.findByRole("dialog", { name: "Ubah draf" });
    const year = within(edit).getByLabelText("Tahun");
    await user.clear(year);
    await user.type(year, "2025");
    const reads = sent(calls, "GET", "/appraisals/a1").length;
    await user.click(within(edit).getByRole("button", { name: "Simpan perubahan" }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringContaining("baru saja berubah")),
    );
    await waitFor(() => expect(sent(calls, "GET", "/appraisals/a1").length).toBeGreaterThan(reads));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(calls, "PATCH", "/appraisals/a1")[0]?.body).toEqual({
      periodYear: 2025,
      expectedUpdatedAt: "2026-12-02T00:00:00.000Z",
    });
  }, 60_000);

  it("ubah draf: periode bentrok → dialog tetap terbuka, isian utuh, pesan di dialog", async () => {
    const calls = mockFetch({
      detail: appraisal({}, { update: true }),
      handle: (c) =>
        c.method === "PATCH"
          ? error(409, "Penilaian untuk periode ini sudah ada.", APPRAISAL_PERIOD_EXISTS)
          : undefined,
    });
    const user = userEvent.setup();
    renderAt(`${LIST}/a1`);
    await click(user, "Ubah draf");
    const edit = await screen.findByRole("dialog", { name: "Ubah draf" });
    const year = within(edit).getByLabelText("Tahun");
    await user.clear(year);
    await user.type(year, "2025");
    await user.click(within(edit).getByRole("button", { name: "Simpan perubahan" }));
    expect(await within(edit).findByRole("alert")).toHaveTextContent("sudah ada");
    expect(within(edit).getByLabelText("Tahun")).toHaveValue("2025");
    expect(sent(calls, "PATCH", "/appraisals/a1")).toHaveLength(1);
  }, 60_000);

  it("buka ulang basi: versi saat dialog dibuka, alasan tetap ada saat dibuka lagi", async () => {
    let current = appraisal({ status: "APPROVED" }, { reopen: true });
    const calls = mockFetch({
      handle: (c) => {
        if (c.path === "/appraisals/a1") return [200, { data: current }];
        return c.path === "/appraisals/a1/reopen"
          ? error(409, "Penilaian ini baru saja berubah.", APPRAISAL_STALE)
          : undefined;
      },
    });
    const user = userEvent.setup();
    const { queryClient } = renderAt(`${LIST}/a1`);
    await click(user, "Buka ulang");
    const dialog = await screen.findByRole("dialog", { name: "Buka ulang penilaian?" });
    await user.type(within(dialog).getByLabelText("Alasan (wajib)"), "Salah isi");
    current = appraisal({ status: "APPROVED", notes: "isi baru", updatedAt: V2 }, { reopen: true });
    await act(() => queryClient.invalidateQueries({ queryKey: ["appraisals"] }));
    expect(await screen.findByText("isi baru")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Buka ulang" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(calls, "POST", "/appraisals/a1/reopen").map((c) => c.body)).toEqual([
      { reason: "Salah isi", expectedUpdatedAt: V1 },
    ]);
    await click(user, "Buka ulang");
    const again = await screen.findByRole("dialog", { name: "Buka ulang penilaian?" });
    expect(within(again).getByLabelText("Alasan (wajib)")).toHaveValue("Salah isi");
  }, 60_000);

  it("kirim menyertakan versi yang dilihat", async () => {
    const calls = mockFetch({
      detail: appraisal({}, { send: true }),
      handle: (c) => (c.path === "/appraisals/a1/send" ? [200, { data: appraisal() }] : undefined),
    });
    const user = userEvent.setup();
    renderAt(`${LIST}/a1`);
    await click(user, "Kirim ke Penilai");
    const send = await screen.findByRole("dialog", { name: "Kirim ke Penilai?" });
    await user.click(within(send).getByRole("button", { name: "Kirim" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(calls, "POST", "/appraisals/a1/send")[0]?.body).toEqual({ expectedUpdatedAt: V1 });
  }, 60_000);

  it("draf massal: pilih semua di atas 200 menyebut jumlah yang terpilih", async () => {
    const many = Array.from({ length: 230 }, (_, i) => person(`x${i}`, `Orang ${i}`));
    mockFetch({
      handle: (c) => {
        if (c.path !== "/employees") return undefined;
        const page = Number(c.query.get("page"));
        return [
          200,
          {
            data: many.slice((page - 1) * 100, page * 100),
            meta: { page, pageSize: 100, total: many.length },
          },
        ];
      },
    });
    renderAt(LIST);
    fireEvent.click(await screen.findByRole("button", { name: "Draf massal" }));
    const dialog = await screen.findByRole("dialog", { name: "Draf massal" });
    await within(dialog).findByText("Orang 229", {}, { timeout: 15_000 });
    fireEvent.click(within(dialog).getByRole("button", { name: "Pilih semua" }));
    expect(
      within(dialog).getByText(/Hanya 200 dari 230 karyawan yang cocok terpilih/),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kosongkan" }));
    expect(within(dialog).queryByText(/Hanya 200/)).not.toBeInTheDocument();
  }, 60_000);

  it("daftar: halaman dijepit saat jumlah menyusut, kembali ke 1 saat cakupan PT berganti", async () => {
    let total = 60;
    const calls = mockFetch({
      handle: (c) => {
        if (c.path === "/appraisals")
          return [
            200,
            {
              data: [appraisal()],
              meta: { page: Number(c.query.get("page")), pageSize: 20, total },
            },
          ];
        return c.path === "/master-data"
          ? [
              200,
              {
                data: {
                  companies: [
                    { id: "co", code: "UJI", name: "PT Uji" },
                    { id: "co2", code: "DUA", name: "PT Dua" },
                  ],
                  departments: [],
                  positions: [],
                  employmentStatuses: [],
                  grades: [],
                  workLocations: [],
                },
              },
            ]
          : undefined;
      },
    });
    const user = userEvent.setup();
    const { queryClient } = renderAt(LIST);
    await click(user, "3");
    await waitFor(() => expect(lastList(calls)?.get("page")).toBe("3"));
    await waitFor(() => expect(screen.getByText("41–60 dari 60")).toBeInTheDocument());
    total = 25;
    await act(() => queryClient.invalidateQueries({ queryKey: ["appraisals"] }));
    await waitFor(() => expect(lastList(calls)?.get("page")).toBe("2"));
    expect(await screen.findByText("21–25 dari 25")).toBeInTheDocument();
    act(() => setSelectedCompany("co2"));
    await waitFor(() => expect(lastList(calls)?.get("companyId")).toBe("co2"));
    expect(lastList(calls)?.get("page")).toBe("1");
    act(() => setSelectedCompany(null));
  }, 60_000);

  it("detail: ganti superior & buka ulang wajib alasan", async () => {
    const calls = mockFetch({
      detail: appraisal({ status: "APPROVED" }, { reopen: true, reassignSuperior: true }),
      handle: (c) => {
        if (c.path === "/appraisals/a1/reopen") return [200, { data: appraisal(), warnings: [] }];
        if (c.path === "/appraisals/a1/reassign") return [200, { data: appraisal() }];
        return undefined;
      },
    });
    const user = userEvent.setup();
    renderAt(`${LIST}/a1`);
    await click(user, "Ganti penilai/superior");
    const reassign = await screen.findByRole("dialog", { name: /Ganti penilai atau superior/ });
    expect(
      within(reassign).queryByRole("button", { name: "Ganti penilai" }),
    ).not.toBeInTheDocument();
    await pick(user, reassign, "Ganti superior", /Karyawan Tiga/);
    await user.click(within(reassign).getByRole("button", { name: "Ganti" }));
    expect(await within(reassign).findByRole("alert")).toHaveTextContent("Alasan wajib");
    await user.type(within(reassign).getByLabelText("Alasan (wajib)"), "Pindah tim");
    await user.click(within(reassign).getByRole("button", { name: "Ganti" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(calls, "POST", "/appraisals/a1/reassign")[0]?.body).toEqual({
      superiorId: "e2",
      reason: "Pindah tim",
      expectedUpdatedAt: V1,
    });

    await click(user, "Buka ulang");
    const reopen = await screen.findByRole("dialog", { name: "Buka ulang penilaian?" });
    await user.click(within(reopen).getByRole("button", { name: "Buka ulang" }));
    expect(await within(reopen).findByRole("alert")).toHaveTextContent("Alasan wajib");
    expect(sent(calls, "POST", "/appraisals/a1/reopen")).toHaveLength(0);
    await user.type(within(reopen).getByLabelText("Alasan (wajib)"), "Salah isi");
    await user.click(within(reopen).getByRole("button", { name: "Buka ulang" }));
    await waitFor(() =>
      expect(sent(calls, "POST", "/appraisals/a1/reopen")[0]?.body).toEqual({
        reason: "Salah isi",
        expectedUpdatedAt: V1,
      }),
    );
  }, 60_000);

  it.each([
    ["DRAFT", "Alasan (opsional)", false],
    ["AWAITING_APPRAISER", "Alasan (wajib)", true],
  ])(
    "hapus di %s: %s",
    async (status, label, required) => {
      const calls = mockFetch({
        detail: appraisal({ status }, { delete: true }),
        handle: (c) => (c.method === "DELETE" ? [200, { data: { id: "a1" } }] : undefined),
      });
      const user = userEvent.setup();
      const { router } = renderAt(`${LIST}/a1`);
      await click(user, "Hapus");
      const dialog = await screen.findByRole("dialog", { name: "Hapus penilaian?" });
      expect(within(dialog).getByLabelText(label)).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Hapus" }));
      if (required) {
        expect(await within(dialog).findByRole("alert")).toHaveTextContent("Alasan wajib");
        expect(sent(calls, "DELETE", "/appraisals/a1")).toHaveLength(0);
        await user.type(within(dialog).getByLabelText(label), "Salah orang");
        await user.click(within(dialog).getByRole("button", { name: "Hapus" }));
      }
      await waitFor(() => expect(router.state.location.pathname).toBe(LIST));
      expect(sent(calls, "DELETE", "/appraisals/a1")[0]?.body).toEqual({
        ...(required ? { reason: "Salah orang" } : {}),
        expectedUpdatedAt: V1,
      });
    },
    60_000,
  );

  it.each(["EMPLOYEE", "MANAGER", "HR_PERSONNEL"] as const)(
    "%s tidak bisa membuka daftar maupun detail",
    async (role) => {
      for (const path of [LIST, `${LIST}/a1`]) {
        const calls = mockFetch({ role: me(role, false, "e1") });
        const view = renderAt(path);
        // Karyawan dialihkan; Manager & HR Kepegawaian mendapat "Akses ditolak".
        await waitFor(() =>
          expect(
            view.router.state.location.pathname !== path ||
              screen.queryByText(/akses ditolak/i) !== null,
          ).toBe(true),
        );
        expect(
          screen.queryByRole("heading", { name: "Penilaian Kinerja" }),
        ).not.toBeInTheDocument();
        // Beranda portal (T3b) boleh menghitung antrean sendiri; data penilaian tidak.
        expect(
          calls.some(
            (c) => c.path.startsWith("/appraisals") && !c.path.startsWith("/appraisals/my-tasks"),
          ),
        ).toBe(false);
        view.unmount();
      }
    },
  );
});
