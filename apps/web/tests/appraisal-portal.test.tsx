import { APPRAISAL_STALE, TEMPLATES } from "@hris/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { mockPortalBackend } from "./ess-portal-backend";
import { authState, renderAt, supabaseMock } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

const T = { timeout: 15000 };
const ID = "a1";
const codes = TEMPLATES.G12.criteria.map((c) => c.code);
const person = (id: string, fullName: string) => ({
  id,
  fullName,
  positionName: "Staf",
  isActive: true,
  hasActiveAccount: true,
});
const NO = {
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

function appraisal(over: Record<string, unknown> = {}, scored = 0) {
  return {
    id: ID,
    status: "AWAITING_APPRAISER",
    revision: 1,
    employee: { id: "e9", fullName: "Dewi Lestari", employeeNumber: "ACP-9" },
    companyId: "co1",
    templateCode: "G12",
    templateRevision: "RDA-FRM-HMC-06 Rev 00",
    periodYear: 2026,
    periodSemester: "S2",
    employeePositionName: "Operator",
    employeeGradeName: "Grade 1",
    employeeDepartmentName: "Produksi",
    appraiser: person("emp-1", "Budi Atasan"),
    superior: person("e2", "Hendra Kepala"),
    maxScore: 44,
    totalScore: null,
    percentage: null,
    rating: null,
    submittedAt: null,
    approvedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    scores: codes.map((criterionCode, i) => ({ criterionCode, score: i < scored ? 3 : null })),
    notes: "",
    developmentAreas: "",
    can: { ...NO, editScores: true, submit: true },
    ...over,
  };
}

type Call = {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
  token: string | null;
};
type Reply = [number, unknown] | Promise<[number, unknown]>;
const failure = (status: number, message: string, reason?: string): [number, unknown] => [
  status,
  {
    error: {
      code: status === 409 ? "CONFLICT" : status === 401 ? "UNAUTHENTICATED" : "INTERNAL_ERROR",
      message,
      requestId: "r",
      ...(reason ? { details: [{ reason }] } : {}),
    },
  },
];
const stale = () => failure(409, "Penilaian ini baru saja berubah.", APPRAISAL_STALE);
const V1 = "2026-12-01T00:00:00.000Z";
const V2 = "2026-12-02T00:00:00.000Z";
const V3 = "2026-12-03T00:00:00.000Z";
/** Dasar isian yang ikut dikirim setiap simpan otomatis. */
const BASE = { expectedRevision: 1, baseUpdatedAt: V1 };
function deferred<R>() {
  let resolve = (_: R) => {};
  const promise = new Promise<R>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** Portal + API appraisal palsu; `handle` boleh menimpa jawaban per panggilan. */
function backend(
  options: {
    row?: ReturnType<typeof appraisal>;
    handle?: (call: Call) => Reply | undefined;
    tasks?: [number, unknown];
    events?: unknown[];
    user?: Parameters<typeof mockPortalBackend>[0];
  } = {},
) {
  mockPortalBackend(options.user);
  const portal = globalThis.fetch;
  const calls: Call[] = [];
  let row = options.row ?? appraisal();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      if (!path.startsWith("/appraisals")) return portal(input, init);
      const call: Call = {
        method: init?.method ?? "GET",
        path: path + url.search,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        token: new Headers(init?.headers).get("Authorization"),
      };
      calls.push(call);
      let reply = await options.handle?.(call);
      if (!reply) {
        if (path === "/appraisals/my-tasks")
          reply = options.tasks ?? [200, { data: { toAppraise: 2, toApprove: 1 } }];
        else if (path === "/appraisals")
          reply = [200, { data: [row], meta: { page: 1, pageSize: 10, total: 1 } }];
        else if (path.endsWith("/events")) reply = [200, { data: options.events ?? [] }];
        else if (call.method === "PATCH") {
          const {
            scores,
            expectedRevision: _,
            baseUpdatedAt: __,
            ...text
          } = call.body as {
            scores?: { criterionCode: string; score: number }[];
            expectedRevision?: number;
            baseUpdatedAt?: string;
          };
          row = {
            ...row,
            ...text,
            scores: row.scores.map(
              (s) => scores?.find((n) => n.criterionCode === s.criterionCode) ?? s,
            ),
          };
          reply = [200, { data: row, warnings: [] }];
        } else {
          if (path.endsWith("/submit"))
            row = { ...row, status: "AWAITING_SUPERIOR", can: { ...NO } };
          if (path.endsWith("/approve")) row = { ...row, status: "APPROVED", can: { ...NO } };
          reply = [200, { data: row }];
        }
      }
      return new Response(JSON.stringify(reply[1]), {
        status: reply[0],
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  const of = (method: string) => calls.filter((c) => c.method === method);
  return { calls, of };
}

/** Jawaban detail; panggilan lain ikut bawaan. */
const one = (call: Call, row: unknown): Reply | undefined =>
  call.path === `/appraisals/${ID}` ? [200, { data: row }] : undefined;

/** Isi seluruh cache React Query sebagai teks. */
const dump = (client: { getQueryCache(): { getAll(): { state: { data: unknown } }[] } }) =>
  JSON.stringify(
    client
      .getQueryCache()
      .getAll()
      .map((q) => q.state.data),
  );

const notes = () => screen.findByRole("textbox", { name: "Catatan" }, T);
const type = async (text: string) => {
  fireEvent.change(await notes(), { target: { value: text } });
};
const confirmSubmit = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Ajukan" }));
  await userEvent.click(await screen.findByRole("button", { name: "Ya, ajukan" }));
};

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("PK T3b: Beranda & antrean", () => {
  const card = () => screen.findByRole("region", { name: /^Perlu tindakan/ }, T);

  it("menampilkan hitungan Penilai & Superior", async () => {
    backend();
    renderAt("/absen");
    expect(await screen.findByRole("link", { name: /Perlu saya nilai \(2\)/ }, T)).toHaveAttribute(
      "href",
      "/absen/penilaian?antrean=nilai",
    );
    expect(within(await card()).getByText("Perlu saya setujui (1)")).toBeInTheDocument();
  });

  it.each([
    ["nol", [200, { data: { toAppraise: 0, toApprove: 0 } }]],
    ["gagal", failure(500, "rusak")],
  ] as const)("hitungan %s: baris tersembunyi, Beranda tetap jalan", async (_, tasks) => {
    const api = backend({ tasks: [...tasks] });
    renderAt("/absen");
    expect(await screen.findByText(/^Selamat \w+, Rina$/, {}, T)).toBeInTheDocument();
    await waitFor(() => expect(api.calls.length).toBeGreaterThan(0));
    expect(screen.queryByText(/Perlu saya/)).not.toBeInTheDocument();
  });

  it("saklar mati: tidak memanggil API appraisal", async () => {
    const flags = FEATURES as { appraisal: boolean };
    flags.appraisal = false;
    try {
      const api = backend();
      renderAt("/absen");
      expect(await screen.findByRole("link", { name: "Saldo cuti" }, T)).toBeInTheDocument();
      expect(api.calls).toEqual([]);
    } finally {
      flags.appraisal = true;
    }
  });

  it("antrean memakai scope & status, lalu pindah tab", async () => {
    const api = backend();
    renderAt("/absen/penilaian?antrean=nilai");
    expect(await screen.findByRole("link", { name: /Dewi Lestari/ }, T)).toHaveAttribute(
      "href",
      `/absen/penilaian/${ID}`,
    );
    await userEvent.click(await screen.findByRole("link", { name: /Perlu saya setujui/ }));
    await waitFor(() =>
      expect(api.calls.map((c) => c.path)).toContain(
        "/appraisals?page=1&pageSize=10&scope=superior&status=AWAITING_SUPERIOR",
      ),
    );
    expect(api.calls.map((c) => c.path)).toContain(
      "/appraisals?page=1&pageSize=10&scope=appraiser&status=AWAITING_APPRAISER",
    );
  });
});

describe("PK T3b: form Penilai", () => {
  const open = async (options: Parameters<typeof backend>[0] = {}) => {
    const api = backend(options);
    const view = renderAt(`/absen/penilaian/${ID}`);
    await screen.findByRole("region", { name: "Data penilaian" }, T);
    return { ...api, ...view };
  };

  it("autosave berurutan, hanya field berubah, ajukan menunggu simpan terakhir", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let patches = 0;
    const api = await open({
      row: appraisal({}, codes.length),
      handle: (call) => {
        if (call.method !== "PATCH" || patches++ > 0) return undefined;
        return gate.then(() => [200, { data: appraisal({}, codes.length), warnings: [] }]);
      },
    });
    await type("satu");
    await waitFor(() => expect(api.of("PATCH")).toHaveLength(1), T);
    expect(api.of("PATCH")[0]?.body).toEqual({ notes: "satu", ...BASE });
    expect(screen.getByRole("status")).toHaveTextContent("Menyimpan…");
    await type("dua");
    await confirmSubmit();
    // PATCH pertama belum selesai: tidak ada PATCH kedua maupun pengajuan.
    expect(api.of("PATCH")).toHaveLength(1);
    expect(api.of("POST")).toHaveLength(0);
    release();
    await waitFor(() => expect(api.of("POST")).toHaveLength(1), T);
    expect(api.of("PATCH")[1]?.body).toEqual({ notes: "dua", ...BASE });
    expect(api.calls.filter((c) => c.method !== "GET").map((c) => c.method)).toEqual([
      "PATCH",
      "PATCH",
      "POST",
    ]);
    // Read-only setelah diajukan; tombol mengikuti `can`.
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Catatan" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: /Ajukan|Setujui|Tolak/ })).not.toBeInTheDocument();
  });

  it("simpan gagal: isian tetap ada, tidak diajukan, bisa dicoba lagi", async () => {
    let down = true;
    const api = await open({
      row: appraisal({}, codes.length),
      handle: (call) => (call.method === "PATCH" && down ? failure(500, "rusak") : undefined),
    });
    await type("jangan hilang");
    await confirmSubmit();
    expect(await screen.findByText(/jadi belum diajukan/, {}, T)).toBeInTheDocument();
    expect(api.of("POST")).toHaveLength(0);
    expect(await notes()).toHaveValue("jangan hilang");
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Tersimpan"), T);
    expect(await notes()).toHaveValue("jangan hilang");
  });

  it("belum lengkap: ditolak dengan daftar kriteria; skor memperbarui perkiraan", async () => {
    const api = await open({ row: appraisal({}, codes.length - 1) });
    await userEvent.click(screen.getByRole("button", { name: "Ajukan" }));
    expect(screen.getByText(/1 kriteria belum dinilai/)).toHaveTextContent("5R");
    expect(screen.queryByRole("button", { name: "Ya, ajukan" })).not.toBeInTheDocument();
    const group = screen.getByRole("group", { name: /5R/ });
    await userEvent.click(within(group).getByRole("radio", { name: /^4/ }));
    expect(screen.getByRole("region", { name: "Perkiraan hasil" })).toHaveTextContent(
      "34 / 44 · 77.27% · Predikat Good",
    );
    await waitFor(
      () =>
        expect(api.of("PATCH")[0]?.body).toEqual({
          scores: [{ criterionCode: "FIVE_R", score: 4 }],
          ...BASE,
        }),
      T,
    );
  });

  it("409: pesan jelas, teks bertahan, tidak diulang", async () => {
    const api = await open({
      handle: (call) =>
        call.method === "PATCH"
          ? failure(409, "Penilaian ini baru saja berubah. Muat ulang.")
          : undefined,
    });
    await type("teks penting");
    expect(await screen.findByText(/Salin isian/, {}, T)).toHaveTextContent(
      "baru saja berubah. Salin isian",
    );
    await type("teks penting");
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(api.of("PATCH")).toHaveLength(1);
    expect(await notes()).toHaveValue("teks penting");
    expect(await notes()).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Ajukan" })).toBeDisabled();
  });

  it("pindah halaman saat gagal simpan meminta konfirmasi", async () => {
    const api = await open({
      handle: (call) => (call.method === "PATCH" ? failure(500, "rusak") : undefined),
    });
    await type("belum aman");
    void api.router.navigate("/absen/penilaian");
    expect(await screen.findByText("Perubahan belum tersimpan", {}, T)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("rusak"), T);
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/mungkin tetap tersimpan/);
    expect(api.router.state.location.pathname).toBe(`/absen/penilaian/${ID}`);
  });

  it("alasan penolakan tampil ke Penilai", async () => {
    await open({
      events: [
        {
          id: "ev",
          revision: 1,
          action: "REJECT",
          fromStatus: "AWAITING_SUPERIOR",
          toStatus: "AWAITING_APPRAISER",
          actor: { fullName: "Hendra Kepala" },
          note: "Mohon tinjau kehadiran",
          details: null,
          createdAt: "2026-12-02T00:00:00.000Z",
        },
      ],
    });
    expect(await screen.findByText("Mohon tinjau kehadiran", {}, T)).toBeInTheDocument();
  });
});

describe("PK T3b: Superior", () => {
  const row = () =>
    appraisal(
      { status: "AWAITING_SUPERIOR", can: { ...NO, approve: true, reject: true } },
      codes.length,
    );

  it("setujui dengan catatan opsional", async () => {
    const api = backend({ row: row() });
    renderAt(`/absen/penilaian/${ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Setujui" }, T));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));
    await waitFor(() => expect(api.of("POST")[0]?.path).toBe(`/appraisals/${ID}/approve`), T);
    expect(api.of("POST")[0]?.body).toEqual({ expectedUpdatedAt: V1 });
    await waitFor(() => expect(screen.getByText("Disetujui")).toBeInTheDocument(), T);
    expect(screen.queryByRole("button", { name: "Tolak" })).not.toBeInTheDocument();
  });

  it("tolak wajib catatan, lalu kembali ke antrean", async () => {
    const api = backend({ row: row() });
    const view = renderAt(`/absen/penilaian/${ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Tolak" }, T));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("wajib diisi");
    expect(api.of("POST")).toHaveLength(0);
    await userEvent.type(within(dialog).getByRole("textbox"), " perbaiki ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/absen/penilaian"), T);
    expect(api.of("POST")[0]?.body).toEqual({ note: "perbaiki", expectedUpdatedAt: V1 });
  });

  it("sebelum diajukan (404): tampilan tidak bisa dibuka", async () => {
    backend({ handle: () => failure(404, "Data tidak ditemukan.") });
    renderAt(`/absen/penilaian/${ID}`);
    expect(await screen.findByText("Penilaian tidak bisa dibuka", {}, T)).toBeInTheDocument();
  });

  it("versi basi: catatan disimpan, isi terbaru dimuat, tidak dikirim ulang sendiri", async () => {
    let current = row();
    const toastError = vi.spyOn(toast, "error");
    const api = backend({
      handle: (call) => {
        if (call.path === `/appraisals/${ID}`) return [200, { data: current }];
        if (call.method === "POST" && call.body?.expectedUpdatedAt !== current.updatedAt)
          return stale();
        return undefined;
      },
    });
    const view = renderAt(`/absen/penilaian/${ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Setujui" }, T));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "sudah sesuai");
    // Diubah di tempat lain, lalu dimuat ulang di belakang dialog yang masih terbuka.
    current = { ...row(), notes: "isi baru", updatedAt: V2 };
    await act(() => view.queryClient.invalidateQueries({ queryKey: ["appraisals"] }));
    await waitFor(() => expect(screen.getByText("isi baru")).toBeInTheDocument(), T);
    await userEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), T);
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("baru saja berubah"));
    expect(screen.getByRole("alert")).toHaveTextContent("Periksa isi terbaru");
    expect(api.of("POST")).toHaveLength(1);
    expect(api.of("POST")[0]?.body).toEqual({ expectedUpdatedAt: V1, note: "sudah sesuai" });
    // Keputusan baru atas isi baru; catatan masih ada, dan tidak bocor ke dialog tolak.
    await userEvent.click(screen.getByRole("button", { name: "Tolak" }));
    expect(within(await screen.findByRole("dialog")).getByRole("textbox")).toHaveValue("");
    await userEvent.keyboard("{Escape}");
  });

  it("versi basi: catatan tetap ada saat dialog yang sama dibuka lagi", async () => {
    let current = row();
    const api = backend({
      handle: (call) => {
        if (call.path === `/appraisals/${ID}`) return [200, { data: current }];
        if (call.method === "POST" && call.body?.expectedUpdatedAt !== current.updatedAt)
          return stale();
        return undefined;
      },
    });
    renderAt(`/absen/penilaian/${ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Setujui" }, T));
    current = { ...row(), updatedAt: V2 };
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "sudah sesuai");
    await userEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), T);
    await userEvent.click(screen.getByRole("button", { name: "Setujui" }));
    const again = await screen.findByRole("dialog");
    expect(within(again).getByRole("textbox")).toHaveValue("sudah sesuai");
    await userEvent.click(within(again).getByRole("button", { name: "Setujui" }));
    await waitFor(() => expect(api.of("POST")).toHaveLength(2), T);
    expect(api.of("POST")[1]?.body).toEqual({ expectedUpdatedAt: V2, note: "sudah sesuai" });
  });

  it("404 saat konfirmasi (kembali ke Penilai): dialog ditutup dengan pesan", async () => {
    let gone = false;
    const toastError = vi.spyOn(toast, "error");
    const api = backend({
      row: row(),
      handle: (call) => {
        if (call.method === "POST") gone = true;
        return gone && call.path.startsWith(`/appraisals/${ID}`)
          ? failure(404, "Data tidak ditemukan.")
          : undefined;
      },
    });
    renderAt(`/absen/penilaian/${ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Setujui" }, T));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));
    expect(await screen.findByText("Penilaian tidak bisa dibuka", {}, T)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("tidak lagi menunggu"));
    expect(api.of("POST")).toHaveLength(1);
  });
});

describe("PK: versi, sesi, dan akun", () => {
  type Session = NonNullable<typeof authState.session>;
  const session = (id: string): Session => ({ access_token: `tok-${id}`, user: { id } });
  let notify: (event: string, next: Session | null) => void = () => {};
  const emit = (event: string, next: Session | null) =>
    act(async () => {
      authState.session = next;
      notify(event, next);
    });
  const path = `/absen/penilaian/${ID}`;

  beforeEach(() => {
    authState.session = session("u");
    supabaseMock.auth.onAuthStateChange.mockImplementation(((cb: typeof notify) => {
      notify = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
    supabaseMock.auth.signOut.mockImplementation(async () => {
      authState.session = null;
      notify("SIGNED_OUT", null);
      return { error: null };
    });
  });
  afterEach(async () => {
    // Isian di memori tab tidak boleh terbawa ke test berikutnya.
    await emit("SIGNED_IN", session("pembersih"));
    vi.restoreAllMocks();
    supabaseMock.auth.onAuthStateChange.mockImplementation(() => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    }));
    supabaseMock.auth.signOut.mockImplementation(async () => ({ error: null }));
  });

  const open = async (options: Parameters<typeof backend>[0] = {}) => {
    const api = backend(options);
    const view = renderAt(path);
    await screen.findByRole("region", { name: "Data penilaian" }, T);
    return { ...api, ...view };
  };
  const loggedOut = (view: { router: { state: { location: { pathname: string } } } }) =>
    waitFor(() => expect(view.router.state.location.pathname).toBe("/login"), T);

  it("401 saat simpan otomatis: masuk lagi dengan akun sama → isian dipulihkan & disimpan", async () => {
    let expired = true;
    const api = await open({
      handle: (call) =>
        call.method === "PATCH" && expired ? failure(401, "Sesi berakhir.") : undefined,
    });
    await type("jangan hilang");
    await loggedOut(api);
    expired = false;
    await emit("SIGNED_IN", session("u"));
    expect(await screen.findByText(/dipulihkan/, {}, T)).toBeInTheDocument();
    expect(await notes()).toHaveValue("jangan hilang");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Tersimpan"), T);
    expect(api.of("PATCH")[1]?.body).toEqual({ notes: "jangan hilang", ...BASE });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("jangan hilang");
  });

  it("server sudah berubah sementara itu: isian ditahan, tidak menimpa", async () => {
    let expired = true;
    const newer = appraisal({ notes: "dari perangkat lain", updatedAt: V2 });
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH") return failure(401, "Sesi berakhir.");
        return !expired && call.path === `/appraisals/${ID}` ? [200, { data: newer }] : undefined;
      },
    });
    await type("milik saya");
    await loggedOut(api);
    expired = false;
    await emit("SIGNED_IN", session("u"));
    expect(await screen.findByText(/data di server sudah berubah/i, {}, T)).toBeInTheDocument();
    expect(await notes()).toHaveValue("milik saya");
    expect(await notes()).toHaveAttribute("readonly");
    await pause(1200);
    expect(api.of("PATCH")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: /Buang isian/ }));
    await waitFor(async () => expect(await notes()).toHaveValue("dari perangkat lain"), T);
  });

  it("isian ternyata sudah diterima server: tidak ada pemberitahuan atau kirim ulang", async () => {
    let expired = true;
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH") return failure(401, "Sesi berakhir.");
        return !expired && call.path === `/appraisals/${ID}`
          ? [200, { data: appraisal({ notes: "sudah masuk", updatedAt: V2 }) }]
          : undefined;
      },
    });
    await type("sudah masuk");
    await loggedOut(api);
    expired = false;
    await emit("SIGNED_IN", session("u"));
    await waitFor(async () => expect(await notes()).toHaveValue("sudah masuk"), T);
    await pause(1000);
    expect(screen.queryByText(/dipulihkan/)).not.toBeInTheDocument();
    expect(api.of("PATCH")).toHaveLength(1);
  });

  it("akun lain yang masuk: tidak ada yang dipulihkan, juga setelah akun lama kembali", async () => {
    const api = await open({
      handle: (call) => (call.method === "PATCH" ? failure(401, "Sesi berakhir.") : undefined),
    });
    await type("rahasia u");
    await loggedOut(api);
    for (const id of ["lain", "u"]) {
      await emit("SIGNED_IN", session(id));
      await waitFor(async () => expect(await notes()).toHaveValue(""), T);
      expect(screen.queryByText(/dipulihkan/)).not.toBeInTheDocument();
    }
    expect(api.of("PATCH")).toHaveLength(1);
  });

  it("Keluar menghapus isian yang tertahan sejak sesi berakhir", async () => {
    const api = await open({
      handle: (call) => (call.method === "PATCH" ? failure(401, "Sesi berakhir.") : undefined),
    });
    await type("rahasia u");
    await loggedOut(api);
    await act(() => api.router.navigate("/absen/profil"));
    await emit("SIGNED_IN", session("u"));
    await userEvent.click(await screen.findByRole("button", { name: "Keluar" }, T));
    await loggedOut(api);
    await emit("SIGNED_IN", session("u"));
    await act(() => api.router.navigate(path));
    await waitFor(async () => expect(await notes()).toHaveValue(""), T);
    expect(screen.queryByText(/dipulihkan/)).not.toBeInTheDocument();
    expect(api.of("PATCH")).toHaveLength(1);
  });

  it("ganti akun langsung: cache dan simpan tertunda akun lama dibuang", async () => {
    const gate = deferred<[number, unknown]>();
    let blocked = true;
    const api = await open({
      row: appraisal({ notes: "catatan u" }),
      handle: (call) => {
        if (call.method === "PATCH") return gate.promise;
        return !blocked && call.path === `/appraisals/${ID}`
          ? failure(404, "Data tidak ditemukan.")
          : undefined;
      },
    });
    await type("sedang dikirim");
    await waitFor(() => expect(api.of("PATCH")).toHaveLength(1), T);
    await type("antre");
    blocked = false;
    await emit("SIGNED_IN", session("lain"));
    expect(await screen.findByText("Penilaian tidak bisa dibuka", {}, T)).toBeInTheDocument();
    gate.resolve([
      200,
      { data: appraisal({ notes: "sedang dikirim", updatedAt: V2 }), warnings: [] },
    ]);
    await pause(1200);
    expect(api.of("PATCH")).toHaveLength(1);
    expect(api.calls.filter((c) => c.method !== "GET" && c.token !== "Bearer tok-u")).toEqual([]);
    expect(dump(api.queryClient)).not.toContain("sedang dikirim");
    expect(dump(api.queryClient)).not.toContain("catatan u");
  });

  it("jawaban PATCH setelah sesi berakhir tidak menulis cache", async () => {
    const gate = deferred<[number, unknown]>();
    const api = await open({
      handle: (call) => (call.method === "PATCH" ? gate.promise : undefined),
    });
    await type("terlambat");
    await waitFor(() => expect(api.of("PATCH")).toHaveLength(1), T);
    await emit("SIGNED_OUT", null);
    await loggedOut(api);
    gate.resolve([200, { data: appraisal({ notes: "terlambat", updatedAt: V2 }), warnings: [] }]);
    await pause(200);
    expect(dump(api.queryClient)).not.toContain("terlambat");
  });

  it("Keluar tanpa menyimpan saat offline: tidak ada yang terkirim setelah tersambung lagi", async () => {
    let offline = true;
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => !offline);
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH" && offline) throw new TypeError("Failed to fetch");
        return undefined;
      },
    });
    act(() => void window.dispatchEvent(new Event("offline")));
    await type("dibuang");
    expect(await screen.findByText(/Tidak dapat terhubung/, {}, T)).toBeInTheDocument();
    void api.router.navigate("/absen/penilaian");
    await userEvent.click(await screen.findByRole("button", { name: "Keluar tanpa menyimpan" }, T));
    await waitFor(() => expect(api.router.state.location.pathname).toBe("/absen/penilaian"), T);
    const before = api.of("PATCH").length;
    offline = false;
    act(() => void window.dispatchEvent(new Event("online")));
    await pause(1200);
    expect(api.of("PATCH")).toHaveLength(before);
    await act(() => api.router.navigate(path));
    await waitFor(async () => expect(await notes()).toHaveValue(""), T);
    expect(screen.queryByText(/dipulihkan/)).not.toBeInTheDocument();
  });

  it("jawaban PATCH yang lebih tua tidak menimpa cache yang lebih baru", async () => {
    const gate = deferred<[number, unknown]>();
    let current = appraisal();
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH") return gate.promise;
        return call.path === `/appraisals/${ID}` ? [200, { data: current }] : undefined;
      },
    });
    await type("punya saya");
    await waitFor(() => expect(api.of("PATCH")).toHaveLength(1), T);
    current = appraisal({ notes: "punya saya", developmentAreas: "terbaru", updatedAt: V3 });
    await act(() => api.queryClient.invalidateQueries({ queryKey: ["appraisals"] }));
    const areas = () => screen.getByRole("textbox", { name: "Area pengembangan" });
    await waitFor(() => expect(areas()).toHaveValue("terbaru"), T);
    gate.resolve([200, { data: appraisal({ notes: "punya saya", updatedAt: V2 }), warnings: [] }]);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Tersimpan"), T);
    expect(areas()).toHaveValue("terbaru");
    await pause(1000);
    expect(api.of("PATCH")).toHaveLength(1);
  });

  it("ajukan memakai versi terakhir yang diterima simpan otomatis; basi = muat ulang", async () => {
    let current = appraisal({}, codes.length);
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH") {
          current = appraisal({ notes: "akhir", updatedAt: V2 }, codes.length);
          return [200, { data: current, warnings: [] }];
        }
        if (call.method === "POST") {
          current = appraisal({ notes: "akhir", updatedAt: V3 }, codes.length);
          return stale();
        }
        return call.path === `/appraisals/${ID}` ? [200, { data: current }] : undefined;
      },
    });
    await type("akhir");
    await confirmSubmit();
    await waitFor(() => expect(api.of("POST")).toHaveLength(1), T);
    expect(api.of("POST")[0]?.body).toEqual({ expectedUpdatedAt: V2 });
    expect((await screen.findAllByText(/Periksa isi terbaru/, {}, T)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.of("POST")).toHaveLength(1);
  });

  it("dibuka ulang di tempat lain: isian revisi lama tidak tersimpan maupun diajukan", async () => {
    let current = appraisal({}, codes.length);
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH")
          return call.body?.expectedRevision === current.revision
            ? [200, { data: { ...current, notes: "ketikan lama", updatedAt: V3 }, warnings: [] }]
            : stale();
        return call.path === `/appraisals/${ID}` ? [200, { data: current }] : undefined;
      },
    });
    await type("ketikan lama");
    // Dimuat ulang di belakang layar: revisi baru tampil, isian tetap berdasar revisi 1.
    current = appraisal({ revision: 2, updatedAt: V2 }, codes.length);
    await act(() => api.queryClient.invalidateQueries({ queryKey: ["appraisals"] }));
    await confirmSubmit();
    expect(await screen.findByText(/Salin isian/, {}, T)).toBeInTheDocument();
    expect(api.of("PATCH")).toHaveLength(1);
    expect(api.of("PATCH")[0]?.body).toEqual({ notes: "ketikan lama", ...BASE });
    expect(api.of("POST")).toHaveLength(0);
    expect(await notes()).toHaveValue("ketikan lama");
    expect(await notes()).toHaveAttribute("readonly");
  });

  it.each([
    ["Superior", { superior: person("e3", "Sari Pengganti") }, "Sari Pengganti"],
    ["teks", { developmentAreas: "dari tab lain" }, "dari tab lain"],
  ])("%s berubah di jawaban simpan terakhir: konfirmasi diulang", async (_, over, shown) => {
    let current = appraisal({}, codes.length);
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH") {
          current = appraisal({ notes: "akhir", updatedAt: V2, ...over }, codes.length);
          return [200, { data: current, warnings: [] }];
        }
        return call.path === `/appraisals/${ID}` ? [200, { data: current }] : undefined;
      },
    });
    await type("akhir");
    await confirmSubmit();
    expect(await screen.findByText(/belum diajukan/, {}, T)).toHaveTextContent("berubah");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(shown)).toBeInTheDocument();
    expect(api.of("POST")).toHaveLength(0);
    await confirmSubmit();
    await waitFor(() => expect(api.of("POST")).toHaveLength(1), T);
    expect(api.of("POST")[0]?.body).toEqual({ expectedUpdatedAt: V2 });
  });

  it("pulih setelah sesi berakhir: Superior diganti di antara baca dan simpan tetap tersimpan", async () => {
    let expired = true;
    const saved = appraisal({ notes: "milik saya", updatedAt: V3, superior: person("e3", "Sari") });
    const api = await open({
      handle: (call) => {
        if (call.method !== "PATCH") return undefined;
        if (expired) return failure(401, "Sesi berakhir.");
        // HR mengganti Superior sesudah GET: hanya `updatedAt` yang berbeda.
        return call.body?.expectedUpdatedAt ? stale() : [200, { data: saved, warnings: [] }];
      },
    });
    await type("milik saya");
    await loggedOut(api);
    expired = false;
    await emit("SIGNED_IN", session("u"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Tersimpan"), T);
    expect(await notes()).not.toHaveAttribute("readonly");
    expect(api.of("PATCH")[1]?.body).toEqual({ notes: "milik saya", ...BASE });
  });

  it("404 setelah masuk lagi: hanya isian sendiri yang tampil, bisa dibuang", async () => {
    let expired = true;
    const api = await open({
      row: appraisal({ developmentAreas: "isi server" }),
      handle: (call) => {
        if (call.method === "PATCH") return failure(401, "Sesi berakhir.");
        return !expired && call.path === `/appraisals/${ID}`
          ? failure(404, "Data tidak ditemukan.")
          : undefined;
      },
    });
    const group = screen.getByRole("group", { name: /5R/ });
    await userEvent.click(within(group).getByRole("radio", { name: /^4/ }));
    await type("ketikan saya");
    await loggedOut(api);
    expired = false;
    await emit("SIGNED_IN", session("u"));
    expect(await screen.findByText("Penilaian tidak bisa dibuka", {}, T)).toBeInTheDocument();
    const mine = screen.getByRole("region", { name: "Isian Anda yang belum tersimpan" });
    expect(mine).toHaveTextContent("ketikan saya");
    expect(mine).toHaveTextContent(/5R.*4/);
    expect(document.body).not.toHaveTextContent(/Dewi Lestari|Hendra Kepala|isi server/);
    await userEvent.click(within(mine).getByRole("button", { name: "Buang isian" }));
    expect(screen.queryByText("ketikan saya")).not.toBeInTheDocument();
    await act(() => api.router.navigate("/absen/profil"));
    await act(() => api.router.navigate(path));
    expect(await screen.findByText("Penilaian tidak bisa dibuka", {}, T)).toBeInTheDocument();
    expect(screen.queryByText("ketikan saya")).not.toBeInTheDocument();
  });

  it("keluar saat simpan masih berjalan: diberi tahu, dan masuk lagi memuat ulang", async () => {
    const gate = deferred<[number, unknown]>();
    let current = appraisal();
    const api = await open({
      handle: (call) => {
        if (call.method === "PATCH") return gate.promise;
        return call.path === `/appraisals/${ID}` ? [200, { data: current }] : undefined;
      },
    });
    await type("terlanjur dikirim");
    await waitFor(() => expect(api.of("PATCH")).toHaveLength(1), T);
    void api.router.navigate("/absen/penilaian");
    const dialog = await screen.findByRole("dialog", {}, T);
    expect(dialog).toHaveTextContent(/mungkin tetap tersimpan/);
    current = appraisal({ notes: "terlanjur dikirim", updatedAt: V2 });
    await userEvent.click(within(dialog).getByRole("button", { name: "Keluar tanpa menyimpan" }));
    await waitFor(() => expect(api.router.state.location.pathname).toBe("/absen/penilaian"), T);
    await act(() => api.router.navigate(path));
    await waitFor(async () => expect(await notes()).toHaveValue("terlanjur dikirim"), T);
    expect(api.of("PATCH")).toHaveLength(1);
    gate.resolve([200, { data: current, warnings: [] }]);
  });
});

describe("PK: paginasi antrean", () => {
  it("halaman di luar jumlah terbaru kembali ke halaman terakhir", async () => {
    const api = backend({
      handle: (call) => {
        if (!call.path.startsWith("/appraisals?")) return undefined;
        const page = Number(new URLSearchParams(call.path.split("?")[1]).get("page"));
        return [
          200,
          { data: page > 2 ? [] : [appraisal()], meta: { page, pageSize: 10, total: 12 } },
        ];
      },
    });
    const view = renderAt("/absen/penilaian?antrean=setujui&halaman=5");
    await waitFor(
      () => expect(view.router.state.location.search).toBe("?antrean=setujui&halaman=2"),
      T,
    );
    expect(await screen.findByRole("link", { name: /Dewi Lestari/ }, T)).toBeInTheDocument();
    expect(api.of("GET").length).toBeGreaterThan(1);
  });
});

describe("PK T3c: Penilaian Kinerja Saya", () => {
  const LIST = "/absen/profil/penilaian";
  const SELF = "/appraisals?page=1&pageSize=10&scope=self";
  const MENU = { name: "Penilaian Kinerja Saya" };
  const approved = () =>
    appraisal(
      {
        status: "APPROVED",
        totalScore: 33,
        percentage: 75,
        rating: "GOOD",
        notes: "Kerja bagus",
        developmentAreas: "Komunikasi",
        can: { ...NO, pdf: true },
      },
      codes.length,
    );
  const page = (total: number, data: unknown[]): [number, unknown] => [
    200,
    { data, meta: { page: 1, pageSize: 10, total } },
  ];

  it("baris Profil membuka daftar milik sendiri", async () => {
    const api = backend({ row: approved() });
    renderAt("/absen/profil");
    await userEvent.click(await screen.findByRole("link", MENU, T));
    const link = await screen.findByRole("link", { name: /2026/ }, T);
    expect(link).toHaveAttribute("href", `/absen/penilaian/${ID}`);
    expect(link).toHaveTextContent(TEMPLATES.G12.label);
    expect(link).toHaveTextContent("33 / 44");
    expect(link).toHaveTextContent("75.00%");
    expect(link).toHaveTextContent("Good");
    expect(api.calls.map((c) => c.path)).toContain(SELF);
  });

  it.each(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"] as const)(
    "%s tetap meminta scope=self",
    async (role) => {
      const api = backend({ row: approved(), user: { role } });
      renderAt(LIST);
      await screen.findByRole("link", { name: /2026/ }, T);
      expect(api.calls.filter((c) => c.path.startsWith("/appraisals?")).map((c) => c.path)).toEqual(
        [SELF],
      );
    },
  );

  // Seluruh bingkai /absen mensyaratkan karyawan tertaut.
  it("akun tanpa karyawan: akses ditolak, tanpa panggilan", async () => {
    const api = backend({ user: { role: "SUPER_ADMIN", employeeId: null } });
    renderAt(LIST);
    expect(await screen.findByText("Akses ditolak", {}, T)).toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });

  it("saklar mati: baris tersembunyi tanpa panggilan", async () => {
    const flags = FEATURES as { appraisal: boolean };
    flags.appraisal = false;
    try {
      const api = backend();
      renderAt("/absen/profil");
      expect(await screen.findByRole("button", { name: /Keluar/ }, T)).toBeInTheDocument();
      expect(screen.queryByRole("link", MENU)).not.toBeInTheDocument();
      expect(api.calls).toEqual([]);
    } finally {
      flags.appraisal = true;
    }
  });

  it("kosong: dijelaskan hasil muncul setelah disetujui", async () => {
    backend({ handle: () => page(0, []) });
    renderAt(LIST);
    expect(await screen.findByText(/setelah disetujui/, {}, T)).toBeInTheDocument();
  });

  it("gagal lalu coba lagi", async () => {
    let down = true;
    backend({ row: approved(), handle: () => (down ? failure(500, "rusak") : undefined) });
    renderAt(LIST);
    expect(await screen.findByText("Gagal memuat penilaian", {}, T)).toBeInTheDocument();
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(await screen.findByRole("link", { name: /2026/ }, T)).toBeInTheDocument();
  });

  it("paginasi", async () => {
    const api = backend({ handle: () => page(11, [approved()]) });
    renderAt(LIST);
    await userEvent.click(await screen.findByRole("button", { name: /berikutnya/i }, T));
    await waitFor(() =>
      expect(api.calls.map((c) => c.path)).toContain("/appraisals?page=2&pageSize=10&scope=self"),
    );
  });

  it("detail: hasil lengkap + unduh PDF, tanpa riwayat dan tanpa tombol aksi", async () => {
    const api = backend({ row: approved(), handle: (c) => one(c, approved()) });
    renderAt(`/absen/penilaian/${ID}`);
    const result = await screen.findByRole("region", { name: "Hasil" }, T);
    expect(result).toHaveTextContent("33 / 44");
    expect(screen.getByText("Kerja bagus")).toBeInTheDocument();
    expect(screen.getByText("Komunikasi")).toBeInTheDocument();
    expect(screen.getByText("Budi Atasan")).toBeInTheDocument();
    expect(screen.getByText("Hendra Kepala")).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.endsWith("/events"))).toEqual([]);
    expect(
      screen.queryByRole("button", { name: /Ajukan|Setujui|Tolak|Buka ulang/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unduh PDF" })).toBeInTheDocument();
  });

  it("dibuka ulang: hilang dari daftar, detail 404, data lama tidak tampil", async () => {
    let open = true;
    const api = backend({
      handle: (c) => {
        if (c.path === SELF) return page(open ? 1 : 0, open ? [approved()] : []);
        return open ? one(c, approved()) : failure(404, "Data tidak ditemukan.");
      },
    });
    const view = renderAt(LIST);
    await userEvent.click(await screen.findByRole("link", { name: /2026/ }, T));
    await screen.findByText("Kerja bagus", {}, T);
    open = false;
    await act(() => view.router.navigate(-1));
    expect(await screen.findByText(/setelah disetujui/, {}, T)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /2026/ })).not.toBeInTheDocument();
    await act(() => view.router.navigate(`/absen/penilaian/${ID}`));
    expect(screen.queryByText("Kerja bagus")).not.toBeInTheDocument();
    expect(await screen.findByText(/Bila sedang dibuka ulang/, {}, T)).toBeInTheDocument();
    expect(screen.queryByText("Kerja bagus")).not.toBeInTheDocument();
    expect(api.of("GET").filter((c) => c.path === `/appraisals/${ID}`)).toHaveLength(2);
  });

  it.each([
    ["daftar", LIST, /Juli s\/d Desember 2026/, /setelah disetujui/],
    ["detail", `/absen/penilaian/${ID}`, "Kerja bagus", /Bila sedang dibuka ulang/],
  ])(
    "dibuka ulang saat %s masih terbuka: hilang begitu halaman aktif lagi",
    async (_, path, shown, gone) => {
      let open = true;
      backend({
        handle: (c) => {
          if (c.path === SELF) return page(open ? 1 : 0, open ? [approved()] : []);
          return open ? one(c, approved()) : failure(404, "Data tidak ditemukan.");
        },
      });
      renderAt(path);
      await screen.findByText(shown, {}, T);
      open = false;
      act(() => {
        window.dispatchEvent(new Event("visibilitychange"));
      });
      expect(await screen.findByText(gone, {}, T)).toBeInTheDocument();
      expect(screen.queryByText(shown)).not.toBeInTheDocument();
    },
  );
});
