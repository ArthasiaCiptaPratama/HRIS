import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

const EMP = "00000000-0000-4000-8000-000000000901";
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const mine = (profile = "INTERNAL") => ({
  employeeId: EMP,
  profile,
  status: "FILLING",
  mode: "candidate",
  editable: true,
  submittedAt: null,
  revision: null,
  personal: {
    fullName: "Ani Calon",
    gender: null,
    birthPlace: null,
    birthDate: null,
    ktpNumber: null,
    kkNumber: null,
    religion: "ISLAM",
    maritalStatus: "SINGLE",
    ktpAddress: null,
    domicileAddress: null,
    originCity: null,
    phoneNumber: "081234567890",
    npwpNumber: "123",
    npwpAbsent: false,
    bpjsEmploymentNumber: null,
    bpjsEmploymentAbsent: false,
    bpjsHealthNumber: null,
    bpjsHealthAbsent: false,
  },
  emergency: {
    name: null,
    relationship: null,
    phone: null,
    address: "Jalan lama",
    contact2Name: "Kontak 2",
  },
  family: [],
  bank: { bankName: null, accountNumber: null, accountHolder: null },
  educations: [],
  trainings: [],
  workExperiences: [],
  documents: [],
  photoUrl: null,
  missing: [],
});

function mockFetch(onboarding: Record<string, unknown>, review = false) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const json = (payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      if (path === "/me")
        return json({
          data: review
            ? {
                ...me("HR_ADMIN"),
                grants: [{ permission: "employee.onboarding.review", expiresAt: null }],
              }
            : me("EMPLOYEE", false, EMP),
        });
      if (path === "/health") return json(health);
      if (path === "/notifications")
        return json({ data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
      if (path === "/onboarding/me") return json({ data: onboarding });
      if (path.startsWith("/onboarding/me/") && method === "PUT") return json({ data: onboarding });
      if (path === `/onboarding/${EMP}`)
        return json({
          data: {
            ...onboarding,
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
          },
        });
      if (path === "/master-data")
        return json({
          data: {
            companies: [],
            departments: [],
            positions: [],
            employmentStatuses: [],
            grades: [],
            workLocations: [],
            homebases: [],
          },
        });
      return new Response(
        JSON.stringify({ error: { code: "NOT_FOUND", message: "x", requestId: "r" } }),
        { status: 404 },
      );
    }),
  );
  return calls;
}

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("profil onboarding", () => {
  it("EXTERNAL hanya menampilkan langkah dan isian minimal, lalu hanya mengirim field yang terlihat", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(mine("EXTERNAL"));
    renderAt("/onboarding");
    await screen.findByRole("heading", { name: "Lengkapi data karyawan" });
    const steps = within(screen.getByRole("list", { name: "Langkah pengisian" })).getAllByRole(
      "button",
    );
    expect(steps.map((button) => button.textContent)).toEqual([
      "1Data pribadi(lengkap)",
      "Kontak darurat(lengkap)",
      "Dokumen(lengkap)",
      "Ringkasan & kirim",
    ]);
    expect(screen.getByText("Langkah 1 dari 3")).toBeInTheDocument();
    for (const label of ["Agama", "Status perkawinan", "Suku", "Golongan darah", "NPWP"])
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("NIK KTP (16 digit)"), "6271010101000001");
    await user.click(screen.getByRole("button", { name: "Simpan & lanjut" }));
    await waitFor(() =>
      expect(calls.some((call) => call.path === "/onboarding/me/personal")).toBe(true),
    );
    const body = calls.find((call) => call.path === "/onboarding/me/personal")?.body as Record<
      string,
      unknown
    >;
    for (const key of [
      "religion",
      "maritalStatus",
      "ethnicity",
      "bloodType",
      "npwpNumber",
      "npwpAbsent",
    ])
      expect(body).not.toHaveProperty(key);
    expect(body.ktpNumber).toBe("6271010101000001");
    expect(screen.queryByLabelText("Alamat lengkap")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Kontak darurat 2 (opsional)" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Dokumen/ }));
    expect(screen.getByText("KTP")).toBeInTheDocument();
    expect(screen.queryByText("Kartu Keluarga")).not.toBeInTheDocument();
    expect(screen.queryByText("Ijazah terakhir")).not.toBeInTheDocument();
    expect(screen.queryByText("Buku tabungan")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "SIM" })).not.toBeInTheDocument();
    expect(screen.queryByText("Sertifikasi (opsional)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Ringkasan & kirim/ }));
    expect(screen.getByText("Langkah terakhir")).toBeInTheDocument();
  });

  it("INTERNSHIP tetap menggunakan daftar langkah dan field INTERNAL", async () => {
    mockFetch(mine("INTERNSHIP"));
    renderAt("/onboarding");
    await screen.findByLabelText("Agama");
    const steps = within(screen.getByRole("list", { name: "Langkah pengisian" })).getAllByRole(
      "button",
    );
    expect(steps).toHaveLength(7);
    for (const label of [
      "Data pribadi",
      "Kontak darurat",
      "Keluarga",
      "Rekening",
      "Pendidikan & pengalaman",
      "Dokumen",
      "Ringkasan & kirim",
    ])
      expect(steps.some((button) => button.textContent?.includes(label))).toBe(true);
    expect(screen.getByLabelText("Agama")).toBeInTheDocument();
    expect(screen.getByLabelText("NPWP")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /^Kontak darurat/ }));
    expect(
      screen.getByRole("heading", { name: "Kontak darurat 2 (opsional)" }),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /^Dokumen/ }));
    expect(screen.getByText("Sertifikasi (opsional)")).toBeInTheDocument();
  });

  it("review HR EXTERNAL hanya menghitung KTP sebagai dokumen wajib", async () => {
    mockFetch(mine("EXTERNAL"), true);
    renderAt(`/penerimaan/${EMP}`);
    expect(await screen.findByText("0/1 wajib")).toBeInTheDocument();
    expect(screen.queryByText("Kartu Keluarga wajib diunggah.")).not.toBeInTheDocument();
    expect(screen.queryByText("Ijazah terakhir wajib diunggah.")).not.toBeInTheDocument();
    expect(screen.queryByText("Buku rekening wajib diunggah.")).not.toBeInTheDocument();
  });
});
