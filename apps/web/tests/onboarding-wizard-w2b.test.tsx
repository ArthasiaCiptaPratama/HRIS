import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// ONB-D7 W2b: SIM & sertifikasi di langkah Dokumen (pilihan pengguna (a), tetap 6 langkah), berkas per baris
// setelah tersimpan, Lanjut menyimpan isian yang berubah dulu, error per baris; buku rekening & peringatan
// nama pemilik (K6) di langkah Rekening.
const EMP = "00000000-0000-4000-8000-000000000401";
const TRAINING_ID = "00000000-0000-4000-8000-0000000004a1";
const DOC_ID = "00000000-0000-4000-8000-0000000004d1";

const mine = (over: Record<string, unknown> = {}) => ({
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
  },
  emergency: { name: null, relationship: null, phone: null },
  family: [],
  bank: { bankName: null, accountNumber: null, accountHolder: null },
  educations: [],
  trainings: [],
  drivingLicenses: [],
  workExperiences: [],
  documents: [],
  photoUrl: null,
  missing: [],
  ...over,
});

type Call = { method: string; path: string; body: unknown };

function mockFetch(
  onboarding: Record<string, unknown>,
  putReply?: (body: unknown) => Response | Promise<Response>,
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
      if (path === "/me")
        return json(200, {
          data: {
            ...me("EMPLOYEE", false, EMP),
            onboarding: {
              status: "FILLING",
              completionRequired: false,
              submitted: false,
              locked: true,
            },
          },
        });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
      if (path === "/onboarding/me" && method === "GET") return json(200, { data: onboarding });
      if (path.startsWith("/onboarding/me/") && method === "PUT")
        return putReply ? putReply(body) : json(200, { data: onboarding });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

const openStep = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  const nav = await screen.findByRole("navigation", { name: "Navigasi pengisian" });
  await user.click(within(nav).getByRole("button", { name }));
};

describe("Wizard onboarding W2b", () => {
  it("tetap 6 langkah; SIM & sertifikasi ada di langkah Dokumen", async () => {
    const user = userEvent.setup();
    mockFetch(mine());
    renderAt("/onboarding");
    const nav = await screen.findByRole("navigation", { name: "Navigasi pengisian" });
    expect(within(nav).queryByRole("button", { name: /SIM & sertifikasi/ })).toBeNull();
    await openStep(user, /Dokumen/);
    const form = screen.getByRole("form", { name: "SIM & sertifikasi" });
    expect(within(form).getByText("Punya SIM?")).toBeInTheDocument();
    expect(within(form).getByText("Sertifikasi (opsional)")).toBeInTheDocument();
    // Kartu sertifikat & buku rekening tidak lagi di grid dokumen.
    expect(screen.queryByRole("checkbox", { name: /Unggah Sertifikat$/ })).toBeNull();
    expect(screen.queryByLabelText("Unggah Buku rekening (halaman depan)")).toBeNull();
  });

  it("simpan SIM & sertifikasi → PUT credentials; berkas baris baru menunggu disimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(mine());
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    const form = screen.getByRole("form", { name: "SIM & sertifikasi" });
    await user.click(within(form).getByRole("radio", { name: "Ya" }));
    await user.click(within(form).getByRole("combobox", { name: /Jenis SIM/ }));
    await user.click(await screen.findByRole("option", { name: "SIM A" }));
    await user.type(within(form).getByLabelText("Nomor SIM"), "123");
    await user.click(within(form).getByRole("button", { name: /Tambah sertifikasi/ }));
    await user.type(within(form).getByLabelText("Tahun terbit"), "2023");
    // Jenis sertifikasi kosong → error di baris itu, tidak dikirim.
    await user.click(within(form).getByRole("button", { name: "Simpan SIM & sertifikasi" }));
    await waitFor(() => expect(document.getElementById("cert-name-0-error")).not.toBeNull());
    expect(document.getElementById("cert-name-0-error")).toHaveTextContent(
      "Jenis sertifikasi wajib diisi.",
    );
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.click(within(form).getByRole("combobox", { name: /Jenis sertifikasi/ }));
    await user.click(await screen.findByRole("option", { name: "PROPER" }));
    expect(
      within(form).getAllByText("Simpan dulu untuk mengunggah berkas.").length,
    ).toBeGreaterThan(0);
    await user.click(within(form).getByRole("button", { name: "Simpan SIM & sertifikasi" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe("/onboarding/me/credentials");
    expect(put?.body).toEqual({
      drivingLicenses: [{ type: "A", number: "123" }],
      certifications: [{ trainingField: "PROPER", certificateNumber: null, trainingYear: 2023 }],
    });
  });

  it("Lanjut dengan isian berubah menyimpan dulu; error API per baris → tetap di langkah", async () => {
    const user = userEvent.setup();
    const data = mine({
      trainings: [
        {
          id: TRAINING_ID,
          trainingField: "ISO 9001",
          organizer: null,
          trainingYear: null,
          certificateNumber: null,
        },
      ],
    });
    const calls = mockFetch(
      data,
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: "VALIDATION_ERROR",
              message: "Data tidak valid.",
              requestId: "r",
              details: [
                {
                  path: "certifications.0.trainingYear",
                  message: "Tahun harus 4 digit antara 1950–2100.",
                },
              ],
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
    );
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    // Baris tersimpan (ber-id) → berkas bisa diunggah.
    expect(screen.getByLabelText("Unggah Sertifikat ISO 9001")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Tahun terbit"), "1900");
    await user.click(screen.getByRole("button", { name: /Lanjut/ }));
    await waitFor(() => expect(document.getElementById("cert-year-0-error")).not.toBeNull());
    expect(document.getElementById("cert-year-0-error")).toHaveTextContent(
      "Tahun harus 4 digit antara 1950–2100.",
    );
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.body).toMatchObject({
      certifications: [{ id: TRAINING_ID, trainingYear: 1900 }],
    });
    expect(screen.getByRole("heading", { name: "Dokumen", level: 2 })).toBeInTheDocument();
  });

  it("Lanjut tanpa perubahan tidak menyimpan; isian belum disimpan ikut draf saat pindah langkah", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(mine());
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    await user.click(screen.getByRole("button", { name: /Lanjut/ }));
    expect(await screen.findByRole("heading", { name: "Ringkasan & kirim" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await openStep(user, /Dokumen/);
    await user.click(screen.getByRole("button", { name: /Tambah sertifikasi/ }));
    await user.type(screen.getByLabelText("Nomor sertifikat"), "NO-1");
    await openStep(user, /Rekening/);
    await openStep(user, /Dokumen/);
    expect(screen.getByLabelText("Nomor sertifikat")).toHaveValue("NO-1");
    expect(screen.getByText(/Ada isian yang belum disimpan di langkah ini/)).toBeInTheDocument();
  });

  it("SIM tersimpan menampilkan berkasnya; Rekening: buku rekening + peringatan nama pemilik", async () => {
    const user = userEvent.setup();
    mockFetch(
      mine({
        drivingLicenses: [{ type: "C", number: "C-1" }],
        bank: { bankName: "BRI", accountNumber: "1234567890", accountHolder: "Siti Lain" },
        documents: [
          {
            id: DOC_ID,
            type: "OTHER",
            code: "SIM",
            licenseType: "C",
            trainingId: null,
            mimeType: "application/pdf",
            sizeBytes: 2048,
            url: "https://x/sim.pdf",
            removable: true,
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    const form = screen.getByRole("form", { name: "SIM & sertifikasi" });
    expect(within(form).getByText("Berkas SIM C")).toBeInTheDocument();
    expect(within(form).getByText(/Terunggah · 2 KB/)).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Hapus Berkas SIM C" })).toBeInTheDocument();
    await openStep(user, /Rekening/);
    expect(
      screen.getByText(/Nama pemilik rekening berbeda dengan nama lengkap/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Unggah Buku rekening (halaman depan)")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Nama pemilik rekening"));
    await user.type(screen.getByLabelText("Nama pemilik rekening"), "BUDI  calon");
    expect(screen.queryByText(/Nama pemilik rekening berbeda/)).toBeNull();
  });
});

describe("perbaikan review W2b (web)", () => {
  it("sertifikat lama tanpa baris tetap terlihat & bisa dihapus; calon ber-SIM tanpa banner kunci", async () => {
    const user = userEvent.setup();
    mockFetch(
      mine({
        drivingLicenses: [{ type: "A", number: null }],
        documents: [
          {
            id: DOC_ID,
            type: "CERTIFICATE",
            code: "CERT_OTHER",
            licenseType: null,
            trainingId: null,
            mimeType: "application/pdf",
            sizeBytes: 1024,
            url: "https://x/cert.pdf",
            removable: true,
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    expect(screen.getByText("Berkas SIM/sertifikat lain")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hapus Sertifikat" })).toBeInTheDocument();
    expect(screen.queryByText(/Kolom bergembok sudah terisi/)).toBeNull();
  });

  it("nama pemilik dengan gelar / huruf besar dianggap sama; nama lain tetap diperingatkan", async () => {
    const user = userEvent.setup();
    mockFetch(
      mine({
        personal: { ...mine().personal, fullName: "Budi Santoso, S.T." },
        bank: { bankName: "BRI", accountNumber: "1234567890", accountHolder: "BUDI SANTOSO" },
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Rekening/);
    expect(screen.queryByText(/Nama pemilik rekening berbeda/)).toBeNull();
    await user.clear(screen.getByLabelText("Nama pemilik rekening"));
    await user.type(screen.getByLabelText("Nama pemilik rekening"), "Siti Aminah");
    expect(screen.getByText(/Nama pemilik rekening berbeda/)).toBeInTheDocument();
  });

  it("nama pendek (Ng, Li) tetap dibandingkan; gelar Ir. diabaikan", async () => {
    const user = userEvent.setup();
    mockFetch(
      mine({
        personal: { ...mine().personal, fullName: "Ir. Ng Wei" },
        bank: { bankName: "BRI", accountNumber: "1234567890", accountHolder: "NG WEI" },
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Rekening/);
    expect(screen.queryByText(/Nama pemilik rekening berbeda/)).toBeNull();
    await user.clear(screen.getByLabelText("Nama pemilik rekening"));
    await user.type(screen.getByLabelText("Nama pemilik rekening"), "Li Wei");
    expect(screen.getByText(/Nama pemilik rekening berbeda/)).toBeInTheDocument();
  });

  it("Lanjut ditahan selama SIM & sertifikasi masih disimpan", async () => {
    const user = userEvent.setup();
    let release: (r: Response) => void = () => {};
    const data = mine({
      trainings: [
        {
          id: TRAINING_ID,
          trainingField: "ISO 9001",
          organizer: null,
          trainingYear: null,
          certificateNumber: null,
        },
      ],
    });
    const calls = mockFetch(
      data,
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    renderAt("/onboarding");
    await openStep(user, /Dokumen/);
    await user.type(screen.getByLabelText("Tahun terbit"), "2020");
    const next = screen.getByRole("button", { name: /Lanjut/ });
    await user.click(next);
    await waitFor(() => expect(next).toBeDisabled());
    await user.click(next);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    release(
      new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Dokumen", level: 2 })).toBeNull(),
    );
  });
});
