import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// W0 wizard onboarding: error per field (path API → baris tampilan), isian tidak hilang saat pindah
// langkah, id baris dikirim ulang, mode lengkapi hanya menambah/mengisi yang kosong, konfirmasi hapus dokumen.
const EMP = "00000000-0000-4000-8000-000000000301";
const EDU_ID = "00000000-0000-4000-8000-0000000003e1";
const FAM_ID = "00000000-0000-4000-8000-0000000003f1";
const DOC_ID = "00000000-0000-4000-8000-0000000003d1";

const mine = (over: Record<string, unknown> = {}) => ({
  employeeId: EMP,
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
type PutReply = { status: number; payload: unknown };

function mockFetch(
  role: Record<string, unknown>,
  onboarding: Record<string, unknown>,
  putReply?: PutReply,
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
      const json = (status: number, payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (path === "/me") return json(200, { data: role });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
      if (path === "/onboarding/me" && method === "GET") return json(200, { data: onboarding });
      if (path.startsWith("/onboarding/me/documents/") && method === "DELETE")
        return json(200, { data: { id: DOC_ID } });
      if (path.startsWith("/onboarding/me/") && method === "PUT")
        return putReply ? json(putReply.status, putReply.payload) : json(200, { data: onboarding });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

const candidateMe = {
  ...me("EMPLOYEE", false, EMP),
  onboarding: { status: "FILLING", completionRequired: false, submitted: false, locked: true },
};
const existingMe = {
  ...me("EMPLOYEE", false, EMP),
  onboarding: { status: "APPROVED", completionRequired: true, submitted: false, locked: false },
};

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

const openStep = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  const nav = await screen.findByRole("navigation", { name: "Navigasi pengisian" });
  await user.click(within(nav).getByRole("button", { name }));
};

describe("Wizard onboarding W0", () => {
  it("error API per field: educations.0 (baris kosong pertama tidak dikirim) → baris tampilan ke-2", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine(), {
      status: 400,
      payload: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Data tidak valid.",
          requestId: "r",
          details: [{ path: "educations.0.level", message: "Pilih jenjang pendidikan." }],
        },
      },
    });
    renderAt("/onboarding");
    await openStep(user, /Pendidikan & pengalaman/);
    await user.click(screen.getByRole("button", { name: /Tambah pendidikan/ }));
    await user.type(
      screen.getByLabelText("Sekolah / kampus", { selector: "#ed-school-1" }),
      "SMA 1",
    );
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(document.getElementById("ed-level-1-error")).not.toBeNull());
    expect(document.getElementById("ed-level-1-error")).toHaveTextContent(
      "Pilih jenjang pendidikan.",
    );
    expect(document.getElementById("ed-level-0-error")).toBeNull();
    // Ringkasan di atas form.
    expect(screen.getByText("Periksa lagi isian berikut:")).toBeInTheDocument();
    const put = calls.find((c) => c.method === "PUT")?.body as { educations: unknown[] };
    // Baris kosong tidak dikirim; jenjang kosong dikirim null (bukan "OTHER").
    expect(put.educations).toEqual([
      { level: null, schoolName: "SMA 1", major: null, entryYear: null, graduationYear: null },
    ]);
  });

  it("tahun lulus bukan 4 digit → error di field, tidak ada PUT", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await openStep(user, /Pendidikan & pengalaman/);
    await user.type(screen.getByLabelText("Sekolah / kampus"), "SMA 1");
    await user.type(screen.getByLabelText("Tahun lulus"), "20");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    expect(await screen.findByText("Periksa lagi isian berikut:")).toBeInTheDocument();
    expect(document.getElementById("ed-year-0-error")).toHaveTextContent("4 digit");
    expect(screen.getByLabelText("Tahun lulus")).toHaveAttribute("aria-invalid", "true");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  // W2c: pindah langkah = simpan otomatis; bila gagal (di sini 400), isian tetap ada & ditandai.
  it("isian tidak hilang saat pindah langkah dan simpan otomatis gagal; langkah ditandai Belum disimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine(), {
      status: 400,
      payload: { error: { code: "VALIDATION_ERROR", message: "Data tidak valid", requestId: "r" } },
    });
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("NIK KTP (16 digit)"), "6271010101000001");
    await openStep(user, /Kontak darurat/);
    expect(await screen.findByLabelText("Hubungan")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Navigasi pengisian" });
    expect(within(nav).getByRole("button", { name: /Data pribadi/ })).toHaveTextContent(
      "Belum disimpan",
    );
    await openStep(user, /Data pribadi/);
    expect(await screen.findByLabelText("NIK KTP (16 digit)")).toHaveValue("6271010101000001");
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0]?.path).toBe("/onboarding/me/personal");
    // NIK baru hanya dikirim lewat Simpan manual (jatah upaya ganti NIK terbatas).
    expect(puts[0]?.body).not.toHaveProperty("ktpNumber");
  });

  it("id baris lama dikirim ulang saat simpan keluarga", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine({
        family: [
          {
            id: FAM_ID,
            name: "Siti",
            relationship: "MOTHER",
            birthDate: null,
            phoneNumber: null,
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    const name = await screen.findByDisplayValue("Siti");
    await user.clear(name);
    await user.type(name, "Siti Aminah");
    // W1b: pertanyaan anak/saudara wajib dijawab; kartu ayah kosong otomatis tidak dikirim.
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Punya anak?" })).getByRole("radio", {
        name: /Belum/,
      }),
    );
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Punya saudara kandung?" })).getByRole(
        "radio",
        {
          name: "Tidak",
        },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      members: [
        {
          id: FAM_ID,
          name: "Siti Aminah",
          relationship: "MOTHER",
          birthDate: null,
          phoneNumber: null,
          gender: null,
          birthPlace: null,
          education: null,
          occupation: null,
          ageAtEntry: null,
          workAddress: null,
          relationDetail: null,
          isDeceased: false,
        },
      ],
    });
  });

  it("mode lengkapi: baris lama tidak bisa dihapus, kolom terisi terkunci, kolom kosong & baris baru boleh", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      existingMe,
      mine({
        status: "APPROVED",
        mode: "completion",
        educations: [
          {
            id: EDU_ID,
            level: "SMA",
            schoolName: "SMA Negeri 2",
            major: null,
            graduationYear: 2010,
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Pendidikan & pengalaman/);
    expect(await screen.findByDisplayValue("SMA Negeri 2")).toBeDisabled();
    expect(screen.getByDisplayValue("2010")).toBeDisabled();
    const major = document.getElementById("ed-major-0") as HTMLInputElement;
    expect(major).not.toBeDisabled();
    expect(screen.queryByRole("button", { name: "Hapus pendidikan 1" })).not.toBeInTheDocument();
    await user.type(major, "IPA");
    await user.click(screen.getByRole("button", { name: /Tambah pendidikan/ }));
    expect(screen.getByRole("button", { name: "Hapus pendidikan 2" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const body = calls.find((c) => c.method === "PUT")?.body as { educations: unknown[] };
    expect(body.educations).toEqual([
      {
        id: EDU_ID,
        level: "SMA",
        schoolName: "SMA Negeri 2",
        major: "IPA",
        entryYear: null,
        graduationYear: 2010,
      },
    ]);
  });

  it("hapus dokumen minta konfirmasi dulu; Batal tidak menghapus", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine({
        documents: [
          {
            id: DOC_ID,
            type: "KTP",
            mimeType: "image/png",
            sizeBytes: 2048,
            url: null,
            removable: true,
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    await user.click(await screen.findByRole("button", { name: "Hapus KTP" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Hapus KTP\?/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Hapus KTP" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Hapus" }),
    );
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "DELETE" && c.path === `/onboarding/me/documents/${DOC_ID}`),
      ).toBe(true),
    );
  });
});
