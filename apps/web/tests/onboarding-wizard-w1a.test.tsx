import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// W1a wizard onboarding: langkah Pribadi setara Form ACP — suku & golongan darah, tanggal lahir 3 kotak,
// wilayah KTP/domisili (daftar gagal dimuat → ketik sendiri), "sama dengan KTP", KK/kota asal/BPJS tidak dikirim.
const EMP = "00000000-0000-4000-8000-000000000301";
const DOC_ID = "00000000-0000-4000-8000-0000000003d1";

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

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

const putOf = (calls: Call[]) =>
  calls.filter((c) => c.method === "PUT").at(-1)?.body as Record<string, unknown> | undefined;

describe("Wizard onboarding W1a: data pribadi", () => {
  it("mengirim suku, gol. darah lainnya, tgl lahir 3 kotak, wilayah; domisili = KTP; tanpa KK/BPJS", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Suku"), "Dayak");
    // Klik label grup tidak diam-diam memilih opsi pertama; grup tetap bernama.
    await user.click(screen.getByText("Jenis kelamin", { selector: "label" }));
    expect(screen.getByRole("radio", { name: "Laki-laki" })).not.toBeChecked();
    // Gol. darah = dropdown (tanpa "Lainnya"): 12 golongan + "Belum tahu".
    await user.click(screen.getByRole("combobox", { name: "Golongan darah" }));
    expect(await screen.findAllByRole("option")).toHaveLength(13);
    expect(screen.queryByRole("option", { name: "Lainnya" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "AB+" }));
    await user.type(screen.getByLabelText("Tanggal lahir: tanggal"), "5");
    await user.type(screen.getByLabelText("Tanggal lahir: bulan"), "3");
    await user.type(screen.getByLabelText("Tanggal lahir: tahun"), "1990");
    await user.type(
      screen.getByLabelText("Jalan, nomor rumah, RT/RW (KTP)"),
      "Jl. Contoh 1 RT 01/02",
    );
    // Daftar wilayah tidak tersedia di test → kotak teks.
    await screen.findAllByText(/gagal dimuat; ketik sendiri/);
    await user.type(screen.getByLabelText("Provinsi (KTP)"), "Kalimantan Tengah");
    await user.type(screen.getByLabelText("Kabupaten/kota (KTP)"), "Kota Palangka Raya");
    await user.type(screen.getByLabelText("Kecamatan (KTP)"), "Jekan Raya");
    await user.type(screen.getByLabelText("Kelurahan/desa (KTP)"), "Menteng");
    await user.click(screen.getByLabelText("Sama dengan alamat KTP"));
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putOf(calls)).toBeDefined());
    const body = putOf(calls) as Record<string, unknown>;
    expect(body).toMatchObject({
      ethnicity: "Dayak",
      bloodType: "AB+",
      birthDate: "1990-03-05",
      ktpAddress: "Jl. Contoh 1 RT 01/02",
      ktpProvince: "Kalimantan Tengah",
      ktpVillage: "Menteng",
      domicileAddress: "Jl. Contoh 1 RT 01/02",
      domicileProvince: "Kalimantan Tengah",
      domicileCity: "Kota Palangka Raya",
      domicileDistrict: "Jekan Raya",
      domicileVillage: "Menteng",
    });
    for (const key of ["kkNumber", "originCity", "bpjsEmploymentNumber", "bpjsHealthAbsent"])
      expect(body).not.toHaveProperty(key);
  });

  it('gol. darah "Belum tahu" dikirim sebagai penanda ?', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await user.click(await screen.findByRole("combobox", { name: "Golongan darah" }));
    await user.click(await screen.findByRole("option", { name: "Belum tahu" }));
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putOf(calls)?.bloodType).toBe("?"));
  });

  it('nilai gol. darah lama yang valid langsung terpilih (minus disimpan "-", tampil "−")', async () => {
    const base = mine();
    mockFetch(candidateMe, mine({ personal: { ...base.personal, bloodType: "O-" } }));
    renderAt("/onboarding");
    expect(await screen.findByRole("combobox", { name: "Golongan darah" })).toHaveTextContent(
      "O\u2212",
    );
  });

  it("gol. darah lama di luar daftar (tidak terkunci): petunjuk pilih ulang, tidak dikirim (tidak dihapus)", async () => {
    const user = userEvent.setup();
    const base = mine();
    const calls = mockFetch(
      candidateMe,
      mine({ personal: { ...base.personal, bloodType: "AB0" } }),
    );
    renderAt("/onboarding");
    expect(await screen.findByRole("combobox", { name: "Golongan darah" })).toHaveTextContent(
      "Pilih",
    );
    expect(
      screen.getByText(/Nilai tersimpan "AB0" tidak dikenali; pilih ulang\./),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putOf(calls)).toBeDefined());
    expect(putOf(calls)).not.toHaveProperty("bloodType");
  });

  it("tanggal lahir tidak lengkap/tidak ada → error di field, tidak dikirim; error API wilayah per field", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine(), {
      status: 422,
      payload: {
        error: {
          code: "BUSINESS_RULE_VIOLATION",
          message: "Data yang sudah terisi tidak bisa diubah sendiri.",
          requestId: "r",
          details: [
            { path: "ktpProvince", message: "Sudah terisi; koreksi lewat HR." },
            { path: "domicileCity", message: "Kolom domisili terkunci." },
          ],
        },
      },
    });
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tanggal lahir: tanggal"), "31");
    await user.type(screen.getByLabelText("Tanggal lahir: bulan"), "2");
    await user.type(screen.getByLabelText("Tanggal lahir: tahun"), "1990");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() =>
      expect(document.getElementById("p-birthDate-error")).toHaveTextContent(
        /Tanggal lahir belum lengkap atau tidak ada/,
      ),
    );
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    await user.clear(screen.getByLabelText("Tanggal lahir: tanggal"));
    await user.type(screen.getByLabelText("Tanggal lahir: tanggal"), "28");
    await user.click(screen.getByLabelText("Sama dengan alamat KTP"));
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(document.getElementById("p-ktpProvince-error")).not.toBeNull());
    expect(document.getElementById("p-ktpProvince-error")).toHaveTextContent(
      "Sudah terisi; koreksi lewat HR.",
    );
    // "Sama dengan KTP": error domisili tampil di dekat centang, bukan di field KTP.
    expect(document.getElementById("p-sameAsKtp-error")).toHaveTextContent(
      "Alamat domisili: Kolom domisili terkunci.",
    );
    expect(document.getElementById("p-ktpCity-error")).toBeNull();
  });
});
