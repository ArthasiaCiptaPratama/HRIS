import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// D-045 c / D-047: halaman review isian onboarding (SA / HR + grant) — baca data, setujui (+PTKP),
// minta revisi per bagian, batalkan; HR tanpa grant tidak bisa membuka halaman.
const EMP = "00000000-0000-4000-8000-000000000301";
const HB = "00000000-0000-4000-8000-0000000000b1";
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};

const review = (over: Record<string, unknown> = {}) => ({
  employeeId: EMP,
  profile: "INTERNAL",
  status: "SUBMITTED",
  mode: "candidate",
  editable: false,
  submittedAt: null,
  revision: null,
  personal: {
    fullName: "Ani Calon",
    gender: "FEMALE",
    birthPlace: "Palangka Raya",
    birthDate: "2001-02-03",
    ktpNumber: "6271010101000001",
    kkNumber: "6271010101000002",
    religion: "ISLAM",
    maritalStatus: "SINGLE",
    ktpAddress: "Jl. A",
    domicileAddress: "Jl. B",
    originCity: "Kapuas",
    phoneNumber: "0812",
    npwpNumber: null,
    npwpAbsent: true,
    bpjsEmploymentNumber: null,
    bpjsEmploymentAbsent: true,
    bpjsHealthNumber: null,
    bpjsHealthAbsent: true,
  },
  emergency: { name: "Budi", relationship: "Ayah", phone: "0813" },
  family: [],
  bank: { bankName: "BRI", accountNumber: "123", accountHolder: "Ani" },
  educations: [{ level: "S1", schoolName: "Univ", major: null, graduationYear: 2023 }],
  trainings: [],
  workExperiences: [],
  documents: [
    {
      id: "00000000-0000-4000-8000-000000000401",
      type: "KTP",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      url: "https://files.test/ktp.pdf",
      removable: false,
    },
  ],
  photoUrl: null,
  missing: [],
  reviewMode: "candidate",
  employeeNumber: "25.11.ACP.023",
  personalEmail: "ani@example.test",
  work: {
    companyId: "c1",
    employmentStatusId: "s1",
    positionId: "p1",
    workLocationId: null,
    gradeId: null,
    managerId: null,
    joinDate: "2026-11-25",
  },
  ptkpStatus: null,
  canDecide: true,
  reviews: [],
  ...over,
});

type Call = { method: string; path: string; body: unknown };

function mockFetch(role: Record<string, unknown>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
    if (path === "/health") return json(200, health);
    if (path === "/notifications")
      return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
    if (path === "/master-data")
      return json(200, {
        data: {
          companies: [{ id: "c1", name: "PT ACP", code: "ACP" }],
          departments: [],
          positions: [],
          employmentStatuses: [{ id: "s1", name: "Kontrak", category: null }],
          grades: [],
          workLocations: [],
          homebases: [{ id: HB, name: "Palangka Raya", city: null, province: null }],
        },
      });
    if (path === `/onboarding/${EMP}` && method === "GET")
      return json(200, { data: review(reviewOver) });
    if (path === `/onboarding/${EMP}/decision`)
      return json(200, {
        data: { employeeId: EMP, decision: (body as { decision: string }).decision },
      });
    if (path === "/onboarding")
      return json(200, {
        data: [],
        meta: { page: 1, pageSize: 20, total: 0, counts: {} },
      });
    return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

let reviewOver: Record<string, unknown> = {};

const hrWithGrant = {
  ...me("HR_ADMIN"),
  grants: [{ permission: "employee.onboarding.review", expiresAt: null }],
};

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  reviewOver = {};
});

// D-043 rilis bertahap: suite fitur yang disembunyikan saklar FEATURES dilewati di jalur rilis.
describe.skipIf(!FEATURES.onboarding)("Review onboarding (D-045 c)", () => {
  it("HR ber-grant melihat isian + dokumen; setujui mengirim PTKP", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByRole("heading", { name: "Ani Calon" })).toBeInTheDocument();
    expect(screen.getByText("6271010101000001")).toBeInTheDocument();
    // Regresi ONB-D10: profil INTERNAL tetap menampilkan No. KK & kota asal.
    expect(screen.getByText("6271010101000002")).toBeInTheDocument();
    expect(screen.getByText("Kapuas")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "KTP" })).toHaveAttribute(
      "href",
      "https://files.test/ktp.pdf",
    );
    await user.click(screen.getByRole("button", { name: "Setujui" }));
    const confirm = screen.getAllByRole("button", { name: "Setujui" }).at(-1) as HTMLElement;
    expect(confirm).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: /PTKP/ }));
    await user.click(await screen.findByRole("option", { name: "K/1" }));
    await user.click(confirm);
    await waitFor(() =>
      expect(calls.find((c) => c.path === `/onboarding/${EMP}/decision`)?.body).toEqual({
        decision: "APPROVED",
        ptkpStatus: "K1",
      }),
    );
  });

  it("ONB-D7 W2b: SIM & sertifikasi tampil di kartu Dokumen, berkasnya berlabel jenis/nama", async () => {
    const TR = "00000000-0000-4000-8000-0000000009a1";
    reviewOver = {
      drivingLicenses: [{ type: "B1_UMUM", number: "B1-77" }],
      trainings: [
        {
          id: TR,
          trainingField: "ISO 9001",
          organizer: null,
          trainingYear: 2022,
          certificateNumber: "ISO-1",
        },
      ],
      documents: [
        {
          id: "00000000-0000-4000-8000-0000000009d1",
          type: "OTHER",
          code: "SIM",
          licenseType: "B1_UMUM",
          trainingId: null,
          mimeType: "application/pdf",
          sizeBytes: 1024,
          url: "https://files.test/sim.pdf",
          removable: false,
        },
        {
          id: "00000000-0000-4000-8000-0000000009d2",
          type: "CERTIFICATE",
          code: "CERT_OTHER",
          licenseType: null,
          trainingId: TR,
          mimeType: "application/pdf",
          sizeBytes: 1024,
          url: "https://files.test/iso.pdf",
          removable: false,
        },
      ],
    };
    mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByText("SIM B1 Umum · B1-77")).toBeInTheDocument();
    expect(screen.getByText(/No\. ISO-1 · 2022/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Berkas SIM B1 Umum" })).toHaveAttribute(
      "href",
      "https://files.test/sim.pdf",
    );
    expect(screen.getByRole("link", { name: "Sertifikat ISO 9001" })).toBeInTheDocument();
  });

  it("EMP-D6: setujui calon dengan Homebase (POH) → work.homebaseId terkirim", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    await screen.findByRole("heading", { name: "Ani Calon" });
    await user.click(screen.getByRole("button", { name: "Setujui" }));
    await user.click(screen.getByRole("combobox", { name: /PTKP/ }));
    await user.click(await screen.findByRole("option", { name: "K/1" }));
    await user.click(screen.getByRole("combobox", { name: /Homebase/ }));
    await user.click(await screen.findByRole("option", { name: "Palangka Raya" }));
    await user.click(screen.getAllByRole("button", { name: "Setujui" }).at(-1) as HTMLElement);
    await waitFor(() =>
      expect(calls.find((c) => c.path === `/onboarding/${EMP}/decision`)?.body).toEqual({
        decision: "APPROVED",
        ptkpStatus: "K1",
        work: { homebaseId: HB },
      }),
    );
  });

  it("W4c: menampilkan asal link dan membolehkan persetujuan tanpa NIP", async () => {
    const user = userEvent.setup();
    reviewOver = {
      employeeNumber: null,
      profile: "EXTERNAL",
      link: { name: "Penerimaan Kontrak", positionId: "pos-1" },
      work: { ...review().work, contractEndDate: null },
    };
    mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByText("Daftar lewat link: Penerimaan Kontrak")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Setujui" }));
    expect(screen.getByText("NIP diisi otomatis saat disetujui.")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: /PTKP/ }));
    await user.click(await screen.findByRole("option", { name: "K/1" }));
    expect(screen.getAllByRole("button", { name: "Setujui" }).at(-1)).toBeEnabled();
  });

  it("W4c: jabatan calon yang sudah tidak tersedia diberi peringatan di dialog Setujui", async () => {
    const user = userEvent.setup();
    reviewOver = { work: { ...review().work, positionId: "pos-arsip" } };
    mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    await user.click(await screen.findByRole("button", { name: "Setujui" }));
    expect(await screen.findByText(/Jabatan calon tidak tersedia lagi/)).toBeInTheDocument();
  });

  it("ONB W3: koreksi data kerja dari calon tampil di kartu Data kerja & dialog Setujui", async () => {
    const user = userEvent.setup();
    reviewOver = {
      workCheck: {
        companyName: "PT ACP",
        departmentName: "Operasional",
        positionName: "Operator",
        employmentStatusName: "Kontrak",
        joinDate: "2026-11-25",
        employeeNumber: "25.11.ACP.001",
        checkedAt: "2026-12-10T03:00:00.000Z",
        note: "Tanggal masuk saya 1 Desember.",
      },
    };
    mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByText("Tanggal masuk saya 1 Desember.")).toBeInTheDocument();
    expect(screen.getByText("Koreksi dari calon")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Setujui" }));
    expect(await screen.findAllByText("Tanggal masuk saya 1 Desember.")).toHaveLength(2);
  });

  it("ONB W3: calon yang mengonfirmasi data kerja ditandai", async () => {
    reviewOver = {
      workCheck: {
        companyName: "PT ACP",
        departmentName: "Operasional",
        positionName: "Operator",
        employmentStatusName: "Kontrak",
        joinDate: "2026-11-25",
        employeeNumber: null,
        checkedAt: "2026-12-10T03:00:00.000Z",
        note: null,
      },
    };
    mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByText("Dikonfirmasi calon sudah benar")).toBeInTheDocument();
  });

  it("ONB W3: belum diperiksa hanya ditandai saat menunggu review", async () => {
    const unchecked = {
      companyName: "PT ACP",
      departmentName: "Operasional",
      positionName: "Operator",
      employmentStatusName: "Kontrak",
      joinDate: "2026-11-25",
      employeeNumber: null,
      checkedAt: null,
      note: null,
    };
    reviewOver = { workCheck: unchecked };
    mockFetch(hrWithGrant);
    const first = renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByText("Calon belum memeriksa data kerja.")).toBeInTheDocument();
    first.unmount();
    // Sudah disetujui (jawaban dikosongkan karena HR mengubah data kerja) → tanpa label.
    reviewOver = { status: "APPROVED", workCheck: unchecked };
    mockFetch(hrWithGrant);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByRole("heading", { name: /Data kerja/ })).toBeInTheDocument();
    expect(screen.queryByText("Calon belum memeriksa data kerja.")).not.toBeInTheDocument();
  });

  it("minta revisi: catatan per bagian dikirim", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({ ...me("SUPER_ADMIN") });
    renderAt(`/penerimaan/${EMP}`);
    await user.click(await screen.findByRole("button", { name: "Minta revisi" }));
    const send = screen.getByRole("button", { name: "Kirim permintaan revisi" });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText("Rekening"), "Nomor salah");
    await user.click(send);
    await waitFor(() =>
      expect(calls.find((c) => c.path === `/onboarding/${EMP}/decision`)?.body).toEqual({
        decision: "REVISION_REQUESTED",
        sectionNotes: { bank: "Nomor salah" },
      }),
    );
  });

  it("HR tanpa grant tidak bisa membuka halaman review", async () => {
    const calls = mockFetch({ ...me("HR_ADMIN") });
    renderAt(`/penerimaan/${EMP}`);
    await waitFor(() => expect(calls.some((c) => c.path === "/me")).toBe(true));
    expect(screen.queryByRole("heading", { name: "Ani Calon" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === `/onboarding/${EMP}`)).toBe(false);
  });
});
