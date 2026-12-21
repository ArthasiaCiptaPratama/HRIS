import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// W1b wizard onboarding (ONB-D5): keluarga bersyarat setara Form ACP, kontak darurat 1 + 2 (opsional) dengan
// hubungan "Lainnya", tahun masuk pendidikan; nilai lama di luar daftar tampil & tersimpan apa adanya.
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

const MOM = "00000000-0000-4000-8000-0000000003f2";
const DAD = "00000000-0000-4000-8000-0000000003f3";
const KID = "00000000-0000-4000-8000-0000000003f4";
const fam = (over: Record<string, unknown>) => ({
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
  ...over,
});
const putBody = (calls: Call[]) =>
  calls.filter((c) => c.method === "PUT").at(-1)?.body as Record<string, unknown> | undefined;
const radioIn = (group: string, name: RegExp | string) =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });

describe("Wizard onboarding W1b", () => {
  it("keluarga bersyarat: pasangan bila menikah, anak, ayah sudah meninggal, saudara kakak", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine({ personal: { ...mine().personal, maritalStatus: "MARRIED" } }),
    );
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    expect(await screen.findByRole("heading", { name: "Suami/istri" })).toBeInTheDocument();
    await user.type(document.getElementById("f-name-0") as HTMLElement, "Rina");
    await user.click(
      within(document.getElementById("f-gender-0") as HTMLElement).getByRole("radio", {
        name: "Perempuan",
      }),
    );
    await user.type(document.getElementById("f-job-0") as HTMLElement, "Guru");

    await user.click(radioIn("Punya anak?", "Ya"));
    expect(screen.queryByLabelText("Nama anak 1")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Tambah anak/ }));
    await user.type(screen.getByLabelText("Nama anak 1"), "Dimas");

    await user.type(screen.getByLabelText("Nama ayah"), "Slamet");
    const dad = screen.getByLabelText("Nama ayah").closest("div.relative") as HTMLElement;
    await user.click(within(dad).getByLabelText("Sudah meninggal"));
    expect(within(dad).queryByLabelText("Usia (tahun)")).toBeNull();
    await user.type(screen.getByLabelText("Nama ibu"), "Sri");

    await user.click(radioIn("Punya saudara kandung?", "Ya"));
    await user.click(screen.getByRole("button", { name: /Tambah saudara kandung/ }));
    await user.type(screen.getByLabelText("Nama saudara 1"), "Andi");
    await user.click(screen.getByRole("radio", { name: "Kakak" }));
    const sib = screen.getByLabelText("Nama saudara 1").closest("div.relative") as HTMLElement;
    await user.type(within(sib).getByLabelText("Usia (tahun)"), "34");

    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)).toBeDefined());
    const members = putBody(calls)?.members as Record<string, unknown>[];
    expect(members).toEqual([
      expect.objectContaining({
        relationship: "SPOUSE",
        name: "Rina",
        gender: "FEMALE",
        occupation: "Guru",
      }),
      expect.objectContaining({ relationship: "FATHER", name: "Slamet", isDeceased: true }),
      expect.objectContaining({ relationship: "MOTHER", name: "Sri", isDeceased: false }),
      expect.objectContaining({ relationship: "CHILD", name: "Dimas" }),
      expect.objectContaining({
        relationship: "SIBLING",
        name: "Andi",
        relationDetail: "Kakak",
        ageAtEntry: 34,
      }),
    ]);
  });

  it("pertanyaan anak/saudara belum dijawab → error di field, tidak dikirim", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    await user.click(await screen.findByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() =>
      expect(document.getElementById("f-has-children-error")).toHaveTextContent(
        "Jawab: punya anak?",
      ),
    );
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("Keluarga pernah disimpan tanpa anak/saudara → jawaban awal Belum; draf antar langkah didahulukan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine({
        familySaved: true,
        family: [
          fam({ id: DAD, name: "Slamet", relationship: "FATHER", isDeceased: true }),
          fam({ id: MOM, name: "Sri", relationship: "MOTHER", isDeceased: true }),
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    expect(await screen.findByRole("radiogroup", { name: "Punya anak?" })).toBeInTheDocument();
    expect(radioIn("Punya anak?", /Belum/)).toBeChecked();
    expect(radioIn("Punya saudara kandung?", "Tidak")).toBeChecked();
    // Jawaban di layar (draf) menang atas isian awal saat pindah langkah lalu kembali.
    await user.click(radioIn("Punya anak?", "Ya"));
    await openStep(user, /Rekening/);
    await openStep(user, /Keluarga/);
    expect(await screen.findByRole("radiogroup", { name: "Punya anak?" })).toBeInTheDocument();
    expect(radioIn("Punya anak?", "Ya")).toBeChecked();
    // Kartu anak kosong tidak dihitung sebagai jawaban "Ya".
    await user.click(screen.getByRole("button", { name: /Tambah anak/ }));
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() =>
      expect(document.getElementById("f-has-children-error")).toHaveTextContent(
        "Tambahkan data anak",
      ),
    );
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("status bukan menikah: data suami/istri lama tidak tampil dan tidak dikirim", async () => {
    const user = userEvent.setup();
    const SPOUSE = "00000000-0000-4000-8000-0000000003f5";
    const calls = mockFetch(
      candidateMe,
      mine({
        familySaved: true,
        personal: { ...mine().personal, maritalStatus: "SINGLE" },
        family: [
          fam({ id: SPOUSE, name: "Rina", relationship: "SPOUSE" }),
          fam({ id: DAD, name: "Slamet", relationship: "FATHER", isDeceased: true }),
          fam({ id: MOM, name: "Sri", relationship: "MOTHER", isDeceased: true }),
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    expect(await screen.findByLabelText("Nama ayah")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Suami/istri" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)).toBeDefined());
    expect(putBody(calls)?.members).toEqual([
      expect.objectContaining({ id: DAD }),
      expect.objectContaining({ id: MOM }),
    ]);
  });

  it("Keluarga belum pernah disimpan → jawaban awal kosong (wajib dijawab)", async () => {
    const user = userEvent.setup();
    mockFetch(candidateMe, mine({ familySaved: false }));
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    expect(await screen.findByRole("radiogroup", { name: "Punya anak?" })).toBeInTheDocument();
    for (const group of ["Punya anak?", "Punya saudara kandung?"]) {
      expect(radioIn(group, "Ya")).not.toBeChecked();
      expect(radioIn(group, group === "Punya anak?" ? "Belum" : "Tidak")).not.toBeChecked();
    }
  });

  it("mode lengkapi: usia terkunci di luar pola tidak menghalangi simpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      existingMe,
      mine({
        status: "APPROVED",
        mode: "completion",
        familySaved: true,
        family: [
          fam({ id: DAD, name: "Slamet", relationship: "FATHER", ageAtEntry: 1250 }),
          fam({ id: MOM, name: "Sri", relationship: "MOTHER", isDeceased: true }),
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    const dad = (await screen.findByLabelText("Nama ayah")).closest("div.relative") as HTMLElement;
    expect(within(dad).getByLabelText("Usia (tahun)")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)).toBeDefined());
  });

  it("mode lengkapi: ortu hasil import — nama terkunci, usia/pendidikan kosong bisa diisi; nilai lama di luar daftar tetap", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      existingMe,
      mine({
        status: "APPROVED",
        mode: "completion",
        family: [
          fam({ id: DAD, name: "Slamet", relationship: "FATHER", education: "Paket C" }),
          fam({ id: MOM, name: "Sri", relationship: "MOTHER" }),
          fam({ id: KID, name: "Dimas", relationship: "CHILD" }),
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Keluarga/);
    expect(await screen.findByLabelText("Nama ayah")).toBeDisabled();
    expect(screen.getByLabelText("Nama ibu")).toBeDisabled();
    // Anak lama tidak bisa dihapus → "Belum" tidak tersedia, kartu tampil.
    expect(radioIn("Punya anak?", "Ya")).toBeChecked();
    expect(
      within(screen.getByRole("radiogroup", { name: "Punya anak?" })).queryByRole("radio", {
        name: /Belum/,
      }),
    ).toBeNull();
    const dad = screen.getByLabelText("Nama ayah").closest("div.relative") as HTMLElement;
    expect(within(dad).getByRole("combobox")).toHaveTextContent("Paket C");
    const mom = screen.getByLabelText("Nama ibu").closest("div.relative") as HTMLElement;
    await user.type(within(mom).getByLabelText("Usia (tahun)"), "55");
    await user.click(within(mom).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "SMA/SMK" }));
    await user.click(radioIn("Punya saudara kandung?", "Tidak"));
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)).toBeDefined());
    expect(putBody(calls)?.members).toEqual([
      expect.objectContaining({ id: DAD, name: "Slamet", education: "Paket C" }),
      expect.objectContaining({ id: MOM, name: "Sri", ageAtEntry: 55, education: "SMA/SMK" }),
      expect.objectContaining({ id: KID, name: "Dimas" }),
    ]);
  });

  it("kontak darurat: hubungan Lainnya & nilai lama tampil apa adanya, kontak 2 opsional", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(
      candidateMe,
      mine({
        emergency: {
          name: "Budi",
          relationship: "Om",
          phone: "081234567890",
          address: null,
          contact2Name: null,
          contact2Relationship: null,
          contact2Phone: null,
          contact2Address: null,
        },
      }),
    );
    renderAt("/onboarding");
    await openStep(user, /Kontak darurat/);
    expect(await screen.findByLabelText("Hubungan lainnya")).toHaveValue("Om");
    await user.type(screen.getByLabelText("Alamat lengkap"), "Jl. Darurat 1");
    await user.click(screen.getByRole("button", { name: /Tambah kontak darurat ke-2/ }));
    await user.type(document.getElementById("e-name2") as HTMLElement, "Ani");
    await user.click(document.getElementById("e-rel2") as HTMLElement);
    await user.click(await screen.findByRole("option", { name: "Lainnya" }));
    await user.type(screen.getByLabelText("Hubungan lainnya (kontak 2)"), "Sepupu jauh");
    await user.type(document.getElementById("e-phone2") as HTMLElement, "081200000002");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)).toBeDefined());
    expect(putBody(calls)).toEqual({
      name: "Budi",
      relationship: "Om",
      phone: "081234567890",
      address: "Jl. Darurat 1",
      contact2Name: "Ani",
      contact2Relationship: "Sepupu jauh",
      contact2Phone: "081200000002",
      contact2Address: null,
    });
  });

  it("pendidikan: tahun masuk dikirim; lulus sebelum masuk → error di field", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await openStep(user, /Pendidikan & pengalaman/);
    await user.type(await screen.findByLabelText("Sekolah / kampus"), "SMAN 1 Palangka Raya");
    await user.type(screen.getByLabelText("Tahun masuk"), "2012");
    await user.type(screen.getByLabelText("Tahun lulus"), "2010");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() =>
      expect(document.getElementById("ed-year-0-error")).toHaveTextContent(
        "Tahun lulus tidak boleh sebelum tahun masuk.",
      ),
    );
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.clear(screen.getByLabelText("Tahun lulus"));
    await user.type(screen.getByLabelText("Tahun lulus"), "2015");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)).toBeDefined());
    expect(putBody(calls)?.educations).toMatchObject([{ entryYear: 2012, graduationYear: 2015 }]);
  });

  it("UX #6: urutan Keluarga = Form ACP (orang tua → suami/istri → anak → saudara)", async () => {
    const base = mine();
    mockFetch(candidateMe, mine({ personal: { ...base.personal, maritalStatus: "MARRIED" } }));
    renderAt("/onboarding");
    await openStep(userEvent.setup(), /Keluarga/);
    const order = ["Nama ayah", "Nama ibu", "Nama"].map(
      (label) => screen.getAllByLabelText(label)[0],
    );
    const kids = screen.getByRole("radiogroup", { name: "Punya anak?" });
    const sibs = screen.getByRole("radiogroup", { name: "Punya saudara kandung?" });
    const seq = [...order, kids, sibs];
    for (let n = 1; n < seq.length; n++)
      expect(
        (seq[n - 1] as Node).compareDocumentPosition(seq[n] as Node) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
  });

  it("UX #8: Ringkasan meringkas kekurangan alamat jadi satu baris per alamat", async () => {
    mockFetch(
      candidateMe,
      mine({
        missing: [
          { section: "personal", field: "ktpNumber", message: "NIK KTP wajib diisi." },
          {
            section: "personal",
            field: "ktpVillage",
            message: "Kelurahan/desa (alamat KTP) wajib diisi.",
          },
          {
            section: "personal",
            field: "ktpDistrict",
            message: "Kecamatan (alamat KTP) wajib diisi.",
          },
          {
            section: "personal",
            field: "domicileProvince",
            message: "Provinsi (alamat domisili) wajib diisi.",
          },
        ],
      }),
    );
    renderAt("/onboarding");
    await openStep(userEvent.setup(), /Ringkasan/);
    expect(screen.getByText("Masih perlu dilengkapi (3)")).toBeInTheDocument();
    expect(screen.getByText("NIK KTP wajib diisi.")).toBeInTheDocument();
    expect(
      screen.getByText("Alamat KTP: kelurahan/desa, kecamatan belum diisi."),
    ).toBeInTheDocument();
    expect(screen.getByText("Alamat domisili: provinsi belum diisi.")).toBeInTheDocument();
    expect(screen.queryByText(/Kecamatan \(alamat KTP\)/)).toBeNull();
  });

  it("UX #16: nama bank dipilih dari daftar", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await openStep(user, /Rekening/);
    await user.click(screen.getByRole("combobox", { name: "Nama bank" }));
    await user.click(await screen.findByRole("option", { name: "BCA" }));
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() => expect(putBody(calls)?.bankName).toBe("BCA"));
  });

  it("UX #16: bank lama di luar daftar → Lainnya + teks apa adanya", async () => {
    mockFetch(
      candidateMe,
      mine({ bank: { bankName: "Bank Kalbar", accountNumber: null, accountHolder: null } }),
    );
    renderAt("/onboarding");
    await openStep(userEvent.setup(), /Rekening/);
    expect(screen.getByRole("combobox", { name: "Nama bank" })).toHaveTextContent("Lainnya");
    expect(screen.getByLabelText("Nama bank lainnya")).toHaveValue("Bank Kalbar");
  });

  it("UX #1: mode lengkapi menampilkan catatan kolom bergembok", async () => {
    const base = mine();
    mockFetch(
      existingMe,
      mine({ mode: "completion", personal: { ...base.personal, birthPlace: "Sampit" } }),
    );
    renderAt("/onboarding");
    expect(
      await screen.findByText(/Kolom bergembok sudah terisi dari data HR/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Tempat lahir")).toBeDisabled();
  });

  it("HP: tombol 3/6 membuka lembar daftar langkah, bisa lompat (termasuk Ringkasan), draf tetap", async () => {
    const user = userEvent.setup();
    // W2c: pindah langkah memicu simpan otomatis; dibuat gagal supaya isian tetap berupa draf.
    const calls = mockFetch(candidateMe, mine(), {
      status: 400,
      payload: { error: { code: "VALIDATION_ERROR", message: "Data tidak valid", requestId: "r" } },
    });
    renderAt("/onboarding");
    await user.type(await screen.findByLabelText("Tempat lahir"), "Sampit");
    expect(screen.getByText("Langkah 1 dari 6")).toBeInTheDocument();
    const trigger = screen.getByRole("button", {
      name: "Langkah 1 dari 6: Data pribadi. Buka daftar langkah",
    });
    expect(trigger).toHaveTextContent("1/6");
    await user.click(trigger);
    const sheet = await screen.findByRole("dialog", { name: "Langkah pengisian" });
    await user.click(within(sheet).getByRole("button", { name: /Keluarga/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Langkah 3 dari 6")).toBeInTheDocument();
    const familyTrigger = screen.getByRole("button", { name: /^Langkah 3 dari 6: Keluarga/ });
    expect(familyTrigger).toHaveTextContent("3/6");
    await user.click(familyTrigger);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: /Ringkasan/ }),
    );
    expect(await screen.findByText("Langkah terakhir")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Langkah terakhir: .*Buka daftar langkah/ }),
    ).not.toHaveTextContent(/\d\/\d/);
    // Kembali ke Data pribadi lewat lembar: ketikan yang belum disimpan masih ada.
    await user.click(screen.getByRole("button", { name: /Buka daftar langkah/ }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: /Data pribadi/ }),
    );
    expect(await screen.findByLabelText("Tempat lahir")).toHaveValue("Sampit");
    expect(
      calls.filter((c) => c.method === "PUT" && c.path === "/onboarding/me/personal"),
    ).toHaveLength(1);
  });

  it("HP: lembar langkah tertutup sendiri bila layar melebar ke ≥ 1024 px (overlay tidak tertinggal)", async () => {
    const listeners = new Set<() => void>();
    const mq = {
      matches: false,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    vi.stubGlobal("matchMedia", () => mq);
    const user = userEvent.setup();
    mockFetch(candidateMe, mine());
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Buka daftar langkah/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    mq.matches = true;
    act(() => {
      for (const fn of listeners) fn();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("UX #1: catatan gembok hanya bila langkah itu menampilkan kolom terkunci", async () => {
    const user = userEvent.setup();
    const base = mine();
    mockFetch(
      existingMe,
      mine({
        mode: "completion",
        // KK/BPJS terisi tetapi tidak tampil di wizard; rekening: nama bank ada, nomor kosong → tidak terkunci.
        personal: { ...base.personal, fullName: "", kkNumber: "6271000000000001" },
        bank: { bankName: "BRI", accountNumber: null, accountHolder: null },
      }),
    );
    renderAt("/onboarding");
    await screen.findByLabelText("Tempat lahir");
    expect(screen.queryByText(/Kolom bergembok/)).toBeNull();
    await openStep(user, /Rekening/);
    expect(screen.queryByText(/Kolom bergembok/)).toBeNull();
    expect(screen.getByRole("combobox", { name: "Nama bank" })).not.toBeDisabled();
  });
});
