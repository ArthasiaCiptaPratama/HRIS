// ONB-D7 W2c (K2): simpan otomatis ke server (30 dtk sejak perubahan terakhir, pindah langkah, tab
// tersembunyi; gagal = diam; mode lengkapi tidak), salinan draf terenkripsi di perangkat (pulih bila data
// server belum berubah, tanpa NIK/NPWP/no. rekening, per akun), dihapus saat keluar / wizard tak bisa diisi.
import "fake-indexeddb/auto";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadDraft,
  resumeDraftWrites,
  saveDraft,
  wipeAllDrafts,
} from "@/features/onboarding/draft-vault";
import { adoptIds } from "@/features/onboarding/wizard-drafts";
import { authState, me, renderAt } from "./helpers";
import { supabaseMock } from "./supabase-mock";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

const EMP = "00000000-0000-4000-8000-000000000302";
const ACCOUNT = "u";

const mine = (over: Record<string, unknown> = {}, personal: Record<string, unknown> = {}) => ({
  employeeId: EMP,
  profile: "INTERNAL",
  status: "FILLING",
  mode: "candidate",
  editable: true,
  submittedAt: null,
  revision: null,
  personal: {
    fullName: "Budi Calon",
    gender: null,
    birthPlace: null,
    birthDate: null,
    ktpNumber: null,
    kkNumber: null,
    religion: null,
    maritalStatus: null,
    ktpAddress: null,
    domicileAddress: null,
    originCity: null,
    phoneNumber: null,
    npwpNumber: null,
    npwpAbsent: false,
    bpjsEmploymentNumber: null,
    bpjsEmploymentAbsent: false,
    bpjsHealthNumber: null,
    bpjsHealthAbsent: false,
    ...personal,
  },
  emergency: { name: null, relationship: null, phone: null },
  family: [],
  bank: { bankName: null, accountNumber: null, accountHolder: null },
  educations: [],
  trainings: [],
  workExperiences: [],
  documents: [],
  photoUrl: null,
  missing: [],
  ...over,
});

type Call = { method: string; path: string; body: unknown };
const REJECT = {
  status: 400,
  payload: { error: { code: "VALIDATION_ERROR", message: "Data tidak valid", requestId: "r" } },
};

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** `put`: balasan PUT (default 200 + data yang sama); boleh berupa Promise untuk menahan balasan. */
function mockFetch(
  role: Record<string, unknown>,
  onboarding: Record<string, unknown>,
  put?: () => Promise<Response> | Response,
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path === "/me") return json(200, { data: role });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
      if (path === "/onboarding/me" && method === "GET") return json(200, { data: onboarding });
      if (path.startsWith("/onboarding/me/") && method === "PUT")
        return put ? put() : json(200, { data: onboarding });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}
const puts = (calls: Call[]) => calls.filter((c) => c.method === "PUT");
const reject = () => json(REJECT.status, REJECT.payload);
const eduId = (call: Call | undefined) =>
  (call?.body as { educations?: { id?: string }[] } | undefined)?.educations?.[0]?.id;

const candidateMe = {
  ...me("EMPLOYEE", false, EMP),
  onboarding: { status: "FILLING", completionRequired: false, submitted: false, locked: true },
};
const existingMe = {
  ...me("EMPLOYEE", false, EMP),
  onboarding: { status: "APPROVED", completionRequired: true, submitted: false, locked: false },
};

const openStep = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  const nav = await screen.findByRole("navigation", { name: "Navigasi pengisian" });
  await user.click(within(nav).getByRole("button", { name }));
};
const navButton = (name: RegExp) =>
  within(screen.getByRole("navigation", { name: "Navigasi pengisian" })).getByRole("button", {
    name,
  });
const advance = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });
/** Salinan perangkat ditulis setelah jeda ±1 dtk. */
const vaultEntries = async (account = ACCOUNT) =>
  Object.fromEntries((await loadDraft(account))?.entries ?? []);
const waitForVault = (check: (entries: Record<string, unknown>) => void) =>
  waitFor(async () => check(await vaultEntries()), { timeout: 4000 });
function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(async () => {
  authState.session = { access_token: "t", user: { id: ACCOUNT } };
  vi.clearAllMocks();
  await wipeAllDrafts();
  resumeDraftWrites();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("Wizard onboarding W2c — simpan otomatis", () => {
  it("30 dtk sejak perubahan terakhir → PUT bagian langkah ini (tanpa toast); sebelum itu belum", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const success = vi.spyOn(toast, "success");
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await advance(20_000);
    await user.type(screen.getByLabelText("Tempat lahir"), " Kota");
    await advance(29_000);
    expect(puts(calls)).toHaveLength(0);
    await advance(1_500);
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]).toMatchObject({
      path: "/onboarding/me/personal",
      body: { birthPlace: "Sampit Kota" },
    });
    await waitFor(() => expect(navButton(/Data pribadi/)).not.toHaveTextContent("Belum disimpan"));
    expect(success).not.toHaveBeenCalled();
  });

  it("tab disembunyikan → PUT langsung", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    expect(puts(calls)).toHaveLength(0);
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toMatchObject({ birthPlace: "Sampit" });
  });

  it("pindah langkah → PUT langkah yang ditinggalkan; berhasil → tidak lagi Belum disimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await openStep(user, /Kontak darurat/);
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.path).toBe("/onboarding/me/personal");
    await waitFor(() => expect(navButton(/Data pribadi/)).not.toHaveTextContent("Belum disimpan"));
  });

  it("isian gagal diperiksa browser → tidak dikirim, tanpa pesan error (diam); tetap Belum disimpan", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const error = vi.spyOn(toast, "error");
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await openStep(user, /Pendidikan & pengalaman/);
    await user.type(screen.getByLabelText("Sekolah / kampus"), "SMA 1");
    await user.type(screen.getByLabelText("Tahun lulus"), "20");
    await advance(31_000);
    setVisibility("hidden");
    await openStep(user, /Data pribadi/);
    await advance(1_000);
    expect(puts(calls)).toHaveLength(0);
    expect(screen.queryByText("Periksa lagi isian berikut:")).toBeNull();
    expect(error).not.toHaveBeenCalled();
    expect(navButton(/Pendidikan/)).toHaveTextContent("Belum disimpan");
  });

  it("server menolak → diam (tanpa toast error), isian tetap", async () => {
    const error = vi.spyOn(toast, "error");
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine(), reject);
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(error).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Tempat lahir")).toHaveValue("Sampit");
    expect(navButton(/Data pribadi/)).toHaveTextContent("Belum disimpan");
  });

  it("ketikan baru selama simpan otomatis berjalan tidak ikut terhapus", async () => {
    let release: (r: Response) => void = () => {};
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine(),
      () => new Promise<Response>((resolve) => (release = resolve)),
    );
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    setVisibility("visible");
    await user.type(screen.getByLabelText("Tempat lahir"), " Kota");
    release(json(200, { data: mine() }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText("Tempat lahir")).toHaveValue("Sampit Kota");
    expect(navButton(/Data pribadi/)).toHaveTextContent("Belum disimpan");
  });

  it("mode lengkapi: tanpa simpan otomatis ke server (30 dtk, pindah langkah, tab), salinan tetap di perangkat", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const calls = mockFetch(existingMe, mine({ status: "APPROVED", mode: "completion" }));
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await advance(31_000);
    setVisibility("hidden");
    await openStep(user, /Kontak darurat/);
    await advance(2_000);
    expect(puts(calls)).toHaveLength(0);
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit" }),
    );
  });
});

describe("Wizard onboarding W2c — salinan draf di perangkat", () => {
  it("muat ulang → isian dipulihkan (sekali toast); NIK tidak disalin", async () => {
    const info = vi.spyOn(toast, "info");
    const user = userEvent.setup();
    mockFetch(candidateMe, mine(), reject);
    const first = renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await user.type(screen.getByLabelText("NIK KTP (16 digit)"), "6271010101000001");
    await waitForVault((entries) => {
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit" });
      expect(entries.personal).not.toHaveProperty("ktpNumber");
    });
    first.unmount();

    renderAt("/onboarding");
    expect(await screen.findByLabelText("Tempat lahir")).toHaveValue("Sampit");
    expect(screen.getByLabelText("NIK KTP (16 digit)")).toHaveValue("");
    expect(navButton(/Data pribadi/)).toHaveTextContent("Belum disimpan");
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0]?.[0]).toMatch(/dipulihkan/);
  });

  it("data server langkah itu sudah berubah → draf lama tidak menimpa (tidak dipulihkan)", async () => {
    const info = vi.spyOn(toast, "info");
    const user = userEvent.setup();
    mockFetch(candidateMe, mine(), reject);
    const first = renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit" }),
    );
    first.unmount();

    mockFetch(candidateMe, mine({}, { birthPlace: "Palangka Raya" }), reject);
    renderAt("/onboarding");
    expect(await screen.findByLabelText("Tempat lahir")).toHaveValue("Palangka Raya");
    expect(info).not.toHaveBeenCalled();
  });

  it("W4c: daftar jabatan berubah → draf Kepegawaian tetap dipulihkan", async () => {
    const user = userEvent.setup();
    const employment = {
      companyName: "PT ACP",
      employmentStatusName: "Kontrak",
      positionId: "pos-1",
      positionOptions: [{ id: "pos-1", name: "Operator", unit: "Produksi" }],
      joinDate: "2026-12-01",
      contractEndDate: null,
      contractRequired: true,
    };
    mockFetch(candidateMe, mine({ employment }), reject);
    const first = renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Kepegawaian/ }));
    await user.type(screen.getByLabelText("Tanggal berakhir kontrak"), "2027-12-01");
    await waitForVault((entries) =>
      expect(entries.employment).toMatchObject({ contractEndDate: "2027-12-01" }),
    );
    first.unmount();

    const positionOptions = [
      ...employment.positionOptions,
      { id: "pos-2", name: "Mekanik", unit: "Perawatan" },
    ];
    mockFetch(candidateMe, mine({ employment: { ...employment, positionOptions } }), reject);
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Kepegawaian/ }));
    expect(screen.getByLabelText("Tanggal berakhir kontrak")).toHaveValue("2027-12-01");
  });

  it("akun lain di browser yang sama tidak memulihkan draf akun sebelumnya", async () => {
    const user = userEvent.setup();
    mockFetch(candidateMe, mine(), reject);
    const first = renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit" }),
    );
    first.unmount();

    authState.session = { access_token: "t2", user: { id: "akun-lain" } };
    renderAt("/onboarding");
    expect(await screen.findByLabelText("Tempat lahir")).toHaveValue("");
  });

  it("Keluar → seluruh salinan di perangkat dihapus", async () => {
    const user = userEvent.setup();
    mockFetch(candidateMe, mine(), reject);
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await waitForVault((entries) => expect(entries.personal).toBeDefined());
    await user.click(screen.getByRole("button", { name: "Keluar" }));
    await waitFor(async () => expect(await loadDraft(ACCOUNT)).toBeNull());
  });

  it("wizard sudah tidak bisa diisi (terkirim) → salinan akun ini dihapus", async () => {
    await saveDraft(ACCOUNT, { entries: [["personal", { birthPlace: "x" }]], baselines: {} });
    mockFetch(
      candidateMe,
      mine({ status: "SUBMITTED", editable: false, submittedAt: "2026-12-10T01:00:00Z" }),
    );
    renderAt("/onboarding");
    expect(await screen.findByText("Data Anda sudah dikirim")).toBeInTheDocument();
    await waitFor(async () => expect(await loadDraft(ACCOUNT)).toBeNull());
  });

  it("revisi (REVISION_REQUESTED) tetap memakai salinan perangkat", async () => {
    const user = userEvent.setup();
    const revision = mine({
      status: "REVISION_REQUESTED",
      revision: { notes: { personal: "Perbaiki tempat lahir" }, decidedAt: "2026-12-09T01:00:00Z" },
    });
    mockFetch(candidateMe, revision, reject);
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit" }),
    );
  });

  it("draf pulihan ikut jeda 30 dtk → disimpan otomatis tanpa perlu diketik ulang", async () => {
    await saveDraft(ACCOUNT, { entries: [], baselines: {} });
    // Draf ditulis lewat wizard supaya sidik data server-nya benar.
    const user = userEvent.setup();
    mockFetch(candidateMe, mine(), reject);
    const first = renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit" }),
    );
    first.unmount();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    expect(await screen.findByLabelText("Tempat lahir")).toHaveValue("Sampit");
    expect(puts(calls)).toHaveLength(0);
    await advance(31_000);
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]?.body).toMatchObject({ birthPlace: "Sampit" });
  });

  it("ketikan baru selama simpan otomatis: sidik diperbarui dari respons → tetap dipulihkan setelah muat ulang", async () => {
    let release: (r: Response) => void = () => {};
    const saved = mine({}, { birthPlace: "Sampit" });
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine(),
      () => new Promise<Response>((resolve) => (release = resolve)),
    );
    const first = renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    setVisibility("visible");
    await user.type(screen.getByLabelText("Tempat lahir"), " Kota");
    release(json(200, { data: saved }));
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit Kota" }),
    );
    // Tunggu sidik baru ikut tertulis (jeda salinan berikutnya).
    await user.type(screen.getByLabelText("Tempat lahir"), "!");
    await waitForVault((entries) =>
      expect(entries.personal).toMatchObject({ birthPlace: "Sampit Kota!" }),
    );
    first.unmount();

    mockFetch(candidateMe, saved, reject);
    renderAt("/onboarding");
    await waitFor(() => expect(screen.getByLabelText("Tempat lahir")).toHaveValue("Sampit Kota!"));
  });
});

describe("Wizard onboarding W2c — temuan review", () => {
  it("baris baru tersimpan otomatis memakai id server: simpan berikutnya mengirim id yang sama (tanpa hapus-buat ulang)", async () => {
    const EDU = "00000000-0000-4000-8000-0000000003e9";
    const user = userEvent.setup();
    // GET berikutnya (invalidasi setelah simpan) mengembalikan data tersimpan, seperti server sungguhan.
    const onboarding = mine();
    const calls = mockFetch(candidateMe, onboarding, () => {
      Object.assign(onboarding, {
        educations: [
          {
            id: EDU,
            level: null,
            schoolName: "SMA 1",
            major: null,
            entryYear: null,
            graduationYear: 2015,
          },
        ],
      });
      return json(200, { data: onboarding });
    });
    renderAt("/onboarding");
    await openStep(user, /Pendidikan & pengalaman/);
    await user.type(screen.getByLabelText("Sekolah / kampus"), "SMA 1");
    await user.type(screen.getByLabelText("Tahun lulus"), "2015");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(eduId(puts(calls)[0])).toBeUndefined();
    setVisibility("visible");
    await waitFor(() => expect(navButton(/Pendidikan/)).not.toHaveTextContent("Belum disimpan"));
    await user.type(screen.getByLabelText("Jurusan"), "IPA");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(2));
    expect(eduId(puts(calls)[1])).toBe(EDU);
  });

  it("Simpan manual menunggu simpan otomatis langkah yang sama selesai (yang terakhir dikirim = yang tersimpan)", async () => {
    const releases: ((r: Response) => void)[] = [];
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine(),
      () => new Promise<Response>((resolve) => releases.push(resolve)),
    );
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    setVisibility("visible");
    await user.type(screen.getByLabelText("Tempat lahir"), " Kota");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(puts(calls)).toHaveLength(1);
    releases[0]?.(json(200, { data: mine() }));
    await waitFor(() => expect(puts(calls)).toHaveLength(2));
    expect(puts(calls)[1]?.body).toMatchObject({ birthPlace: "Sampit Kota" });
    releases[1]?.(json(200, { data: mine() }));
  });

  it("Kirim ditahan bila masih ada langkah belum tersimpan; pesan menyebut langkahnya", async () => {
    const error = vi.spyOn(toast, "error");
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine(), reject);
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    await openStep(user, /Ringkasan/);
    await user.click(await screen.findByRole("checkbox", { name: /Saya menyatakan/ }));
    await user.click(screen.getByRole("button", { name: "Kirim untuk diperiksa HR" }));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls.at(-1)?.[0]).toMatch(/Data pribadi/);
    expect(calls.some((c) => c.path === "/onboarding/me/submit")).toBe(false);
  });

  it("ONB-D10: draf perangkat untuk bagian di luar profil (Rekening) dibuang → Kirim tidak tertahan", async () => {
    const user = userEvent.setup();
    // Draf Rekening ditulis saat profil masih INTERNAL (sidik data server benar).
    mockFetch(candidateMe, mine(), reject);
    const first = renderAt("/onboarding");
    await openStep(user, /Rekening/);
    const holder = await screen.findByLabelText("Nama pemilik rekening");
    await user.clear(holder);
    await user.type(holder, "Budi");
    await waitForVault((entries) => expect(entries.bank).toMatchObject({ accountHolder: "Budi" }));
    first.unmount();

    // Status calon kini Outsourcing: Rekening tidak tampil, draf-nya tidak boleh menahan Kirim.
    const error = vi.spyOn(toast, "error");
    const calls = mockFetch(candidateMe, mine({ profile: "EXTERNAL" }), reject);
    renderAt("/onboarding");
    await screen.findByLabelText("Tempat lahir");
    expect(screen.queryByRole("button", { name: /Rekening/ })).toBeNull();
    await openStep(user, /Ringkasan/);
    await user.click(await screen.findByRole("checkbox", { name: /Saya menyatakan/ }));
    await user.click(screen.getByRole("button", { name: "Kirim untuk diperiksa HR" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/onboarding/me/submit")).toBe(true));
    expect(error.mock.calls.some(([m]) => /belum tersimpan/.test(String(m)))).toBe(false);
    await waitForVault((entries) => expect(entries).not.toHaveProperty("bank"));
  });

  it("centang Sama dengan alamat KTP & blok Kontak darurat 2 tetap setelah simpan otomatis", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    const same = await screen.findByRole("checkbox", { name: /Sama dengan alamat KTP/ });
    if (!(same as HTMLInputElement).checked) await user.click(same);
    await user.type(screen.getByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    setVisibility("visible");
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("checkbox", { name: /Sama dengan alamat KTP/ })).toBeChecked();

    await openStep(user, /Kontak darurat/);
    await user.click(await screen.findByRole("button", { name: /Tambah kontak darurat ke-2/ }));
    await user.type(screen.getByLabelText("Nama", { selector: "#e-name" }), "Ibu");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(2));
    setVisibility("visible");
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText("Kontak darurat 2 (opsional)")).toBeInTheDocument();
  });
});

describe("Wizard onboarding W2c — reviewer supervisor", () => {
  it("status kawin dari Kawin tidak dikirim otomatis; isian lain tetap tersimpan, langkah tetap belum disimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine({}, { maritalStatus: "MARRIED" }));
    renderAt("/onboarding");
    await user.click(await screen.findByRole("combobox", { name: /Status perkawinan/ }));
    await user.click(await screen.findByRole("option", { name: "Belum menikah" }));
    await user.type(screen.getByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    setVisibility("visible");
    const body = puts(calls)[0]?.body as Record<string, unknown>;
    expect(body.birthPlace).toBe("Sampit");
    expect("maritalStatus" in body).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(navButton(/Data pribadi/)).toHaveTextContent("Belum disimpan");
    // Simpan manual tetap mengirim status kawin.
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(puts(calls)).toHaveLength(2));
    expect(puts(calls)[1]?.body).toMatchObject({ maritalStatus: "SINGLE" });
  });

  it("isian Dokumen dikembalikan seperti tersimpan → bukan belum disimpan, Kirim tidak tertahan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine({
        trainings: [
          {
            id: "00000000-0000-4000-8000-0000000007d1",
            trainingField: "PROPER",
            organizer: null,
            trainingYear: 2020,
            certificateNumber: null,
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    const year = await screen.findByLabelText("Tahun terbit");
    await user.type(year, "{Backspace}");
    expect(year).toHaveValue("202");
    await user.type(year, "0");
    expect(year).toHaveValue("2020");
    await openStep(user, /Ringkasan/);
    await waitFor(() => expect(navButton(/Dokumen/)).not.toHaveTextContent("Belum disimpan"));
    expect(puts(calls)).toHaveLength(0);
    await user.click(await screen.findByRole("checkbox", { name: /Saya menyatakan/ }));
    await user.click(screen.getByRole("button", { name: "Kirim untuk diperiksa HR" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/onboarding/me/submit")).toBe(true));
  });

  it("simpan otomatis berjalan + ulang tertunda + Simpan manual: tidak ada simpan paralel, manual = terakhir", async () => {
    const releases: ((r: Response) => void)[] = [];
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine(),
      () => new Promise<Response>((resolve) => releases.push(resolve)),
    );
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    setVisibility("hidden");
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    setVisibility("visible");
    await user.type(screen.getByLabelText("Tempat lahir"), " Kota");
    // Simpan otomatis kedua saat yang pertama masih berjalan → ditandai "ulang".
    setVisibility("hidden");
    setVisibility("visible");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    releases[0]?.(json(200, { data: mine() }));
    await waitFor(() => expect(puts(calls)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(puts(calls)).toHaveLength(2);
    expect(puts(calls)[1]?.body).toMatchObject({ birthPlace: "Sampit Kota" });
    releases[1]?.(json(200, { data: mine({}, { birthPlace: "Sampit Kota" }) }));
    await new Promise((r) => setTimeout(r, 50));
    expect(puts(calls)).toHaveLength(2);
  });

  it("adoptIds: dua sertifikat bernama sama beda tahun tidak tertukar id; isian berubah selama simpan tetap dapat id bila tunggal", () => {
    type Row = { id?: string; trainingField: string; trainingYear: string };
    const exact = (r: Row, t: { trainingField: string; trainingYear: number | null }) =>
      r.trainingField === t.trainingField && r.trainingYear === String(t.trainingYear ?? "");
    const loose = (r: Row, t: { trainingField: string }) => r.trainingField === t.trainingField;
    const rows: Row[] = [
      { trainingField: "K3", trainingYear: "2019" },
      { trainingField: "K3", trainingYear: "2021" },
      { trainingField: "ISO", trainingYear: "2023" },
    ];
    const saved = [
      { id: "b", trainingField: "K3", trainingYear: 2021 },
      { id: "a", trainingField: "K3", trainingYear: 2019 },
      { id: "c", trainingField: "ISO", trainingYear: 2022 },
    ];
    expect(adoptIds(rows, saved, exact, loose).map((r) => r.id)).toEqual(["a", "b", "c"]);
    // Dua baris ambigu tanpa kecocokan penuh → tidak ditebak.
    const both: Row[] = [
      { trainingField: "K3", trainingYear: "2018" },
      { trainingField: "K3", trainingYear: "2017" },
    ];
    expect(adoptIds(both, saved, exact, loose)).toBe(both);
  });

  it("akun berganti tanpa keluar → salinan akun lama dihapus", async () => {
    let listener: ((event: string, session: unknown) => void) | undefined;
    supabaseMock.auth.onAuthStateChange.mockImplementation(((
      cb: (event: string, session: unknown) => void,
    ) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
    try {
      mockFetch(candidateMe, mine(), reject);
      renderAt("/onboarding");
      await screen.findByLabelText("Tempat lahir");
      await saveDraft(ACCOUNT, { entries: [["personal", { birthPlace: "x" }]], baselines: {} });
      expect(await loadDraft(ACCOUNT)).not.toBeNull();
      await act(async () => {
        listener?.("SIGNED_IN", { access_token: "t2", user: { id: "akun-lain" } });
      });
      resumeDraftWrites();
      await waitFor(async () => expect(await loadDraft(ACCOUNT)).toBeNull());
    } finally {
      supabaseMock.auth.onAuthStateChange.mockImplementation(
        () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) as never,
      );
    }
  });
});
