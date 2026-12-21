import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// ONB W3: Penerimaan › "Undang lewat email" (data kerja dari HR) + kartu "Data kerja" di Ringkasan
// wizard (calon memeriksa: sudah benar / perlu dikoreksi) + petunjuk Akun › Undang.
const ID = (n: number) => `00000000-0000-4000-8000-00000000040${n}`;
const EMP = ID(9);
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const masterData = {
  companies: [{ id: ID(1), code: "ACP", name: "PT Arthasia Cipta Pratama" }],
  departments: [{ id: ID(2), name: "Operasional", parentId: null, unitType: "DEPARTMENT" }],
  positions: [{ id: ID(3), name: "Operator", departmentId: ID(2), level: "L1A" }],
  employmentStatuses: [{ id: ID(4), name: "Magang", category: "INTERNSHIP" }],
  grades: [],
  workLocations: [],
};
const WORK = {
  companyName: "PT Arthasia Cipta Pratama",
  departmentName: "Operasional",
  positionName: "Operator",
  employmentStatusName: "Magang",
  joinDate: "2026-11-25",
  employeeNumber: "25.11.ACP.021",
  checkedAt: null as string | null,
  note: null as string | null,
};
const mine = (over: Record<string, unknown> = {}) => ({
  employeeId: EMP,
  profile: "INTERNAL",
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
    religion: null,
    maritalStatus: null,
    ktpAddress: null,
    domicileAddress: null,
    originCity: null,
    phoneNumber: "081234567890",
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
  workCheck: { ...WORK },
  ...over,
});

type Call = { method: string; path: string; body: unknown };

function mockFetch(
  role: Record<string, unknown>,
  options: {
    onboarding?: Record<string, unknown>;
    inviteFails?: boolean;
    workCheckFails?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  let onboarding = options.onboarding ?? mine();
  let invites = 0;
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
    if (path === "/master-data") return json(200, { data: masterData });
    if (path === "/onboarding")
      return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, counts: {} } });
    if (path === "/onboarding/invite-email") {
      invites += 1;
      if (options.inviteFails && invites === 1)
        return json(422, {
          error: {
            code: "BUSINESS_RULE_VIOLATION",
            message: "Data undangan belum valid.",
            requestId: "r",
            details: [
              {
                path: "personalEmail",
                code: "EMAIL_TAKEN",
                message: "Email sudah dipakai karyawan atau akun lain.",
              },
            ],
          },
        });
      return json(201, {
        data: { employeeId: EMP, employeeNumber: "25.11.ACP.021", invitation: "SENT" },
      });
    }
    if (path === "/onboarding/me" && method === "GET") return json(200, { data: onboarding });
    if (path === "/onboarding/me/work-check" && method === "PUT") {
      if (options.workCheckFails)
        return json(429, {
          error: { code: "RATE_LIMITED", message: "Terlalu sering.", requestId: "r" },
        });
      const { correct, note } = body as { correct: boolean; note?: string };
      onboarding = {
        ...onboarding,
        workCheck: {
          ...WORK,
          checkedAt: "2026-12-10T03:00:00.000Z",
          note: correct ? null : (note ?? null),
        },
      };
      return json(200, { data: onboarding });
    }
    if (path === "/onboarding/me/submit")
      return json(200, { data: { ...onboarding, status: "SUBMITTED", editable: false } });
    if (path === "/employees/summary")
      return json(200, { data: { total: 0, uncategorized: 0, inactive: 0, byCategory: {} } });
    if (path === "/accounts")
      return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0 } });
    return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
  });
  vi.stubGlobal("fetch", fn);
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

describe.skipIf(!FEATURES.onboarding)("ONB W3: undang lewat email", () => {
  it("isian wajib kosong → pesan per field tanpa memanggil API; lengkap → POST invite-email", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan");
    await user.click(await screen.findByRole("button", { name: /Undang lewat email/ }));
    const dialog = await screen.findByRole("dialog", {
      name: "Undang karyawan baru lewat email",
    });
    await user.click(within(dialog).getByRole("button", { name: "Undang" }));
    expect(within(dialog).getByText("Nama lengkap wajib diisi.")).toBeInTheDocument();
    expect(within(dialog).getByText("Pilih jabatan.")).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByLabelText("Nama lengkap")).toHaveFocus());
    expect(calls.some((c) => c.path === "/onboarding/invite-email")).toBe(false);

    await user.type(within(dialog).getByLabelText("Nama lengkap"), "Budi Baru");
    await user.type(within(dialog).getByLabelText("Email pribadi"), "Budi@Example.test");
    await user.click(within(dialog).getByLabelText("Status kepegawaian"));
    await user.click(await screen.findByRole("option", { name: "Magang" }));
    await user.click(within(dialog).getByLabelText("Unit organisasi"));
    await user.click(await screen.findByRole("option", { name: /Operasional/ }));
    await user.click(within(dialog).getByLabelText("Jabatan"));
    await user.click(await screen.findByRole("option", { name: "Operator" }));
    await user.type(within(dialog).getByLabelText("Tanggal masuk"), "2026-12-01");
    await user.click(within(dialog).getByRole("button", { name: "Undang" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/onboarding/invite-email")?.body).toEqual({
        fullName: "Budi Baru",
        personalEmail: "budi@example.test",
        companyId: ID(1),
        employmentStatusId: ID(4),
        positionId: ID(3),
        joinDate: "2026-12-01",
        workLocationId: null,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("422 dari API (email terpakai) tampil di bawah kolom email", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"), { inviteFails: true });
    renderAt("/penerimaan");
    await user.click(await screen.findByRole("button", { name: /Undang lewat email/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nama lengkap"), "Budi Baru");
    await user.type(within(dialog).getByLabelText("Email pribadi"), "dipakai@example.test");
    await user.click(within(dialog).getByLabelText("Status kepegawaian"));
    await user.click(await screen.findByRole("option", { name: "Magang" }));
    await user.click(within(dialog).getByLabelText("Unit organisasi"));
    await user.click(await screen.findByRole("option", { name: /Operasional/ }));
    await user.click(within(dialog).getByLabelText("Jabatan"));
    await user.click(await screen.findByRole("option", { name: "Operator" }));
    await user.type(within(dialog).getByLabelText("Tanggal masuk"), "2026-12-01");
    await user.click(within(dialog).getByRole("button", { name: "Undang" }));
    expect(
      await within(dialog).findByText("Email sudah dipakai karyawan atau akun lain."),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Email pribadi")).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(within(dialog).getByLabelText("Email pribadi")).toHaveFocus());
  });
});

describe.skipIf(!FEATURES.onboarding)("ONB W3: kartu Data kerja di Ringkasan", () => {
  it("belum dijawab → Kirim nonaktif; Sudah benar → PUT lalu Kirim aktif", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe);
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Ringkasan & kirim/ }));
    const card = screen.getByRole("region", { name: "Data kerja (dari HR)" });
    expect(within(card).getByText("Operator")).toBeInTheDocument();
    expect(within(card).getByText("25.11.ACP.021")).toBeInTheDocument();
    expect(within(card).getByText("Belum diperiksa")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /Saya menyatakan/ }));
    expect(screen.getByRole("button", { name: "Kirim untuk diperiksa HR" })).toBeDisabled();
    await user.click(within(card).getByRole("radio", { name: "Sudah benar" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/onboarding/me/work-check")?.body).toEqual({
        correct: true,
      }),
    );
    expect(await within(card).findByText(/Dikonfirmasi sudah benar/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kirim untuk diperiksa HR" })).toBeEnabled();
  });

  it("perlu dikoreksi: catatan kosong ditolak di field; terisi → PUT dengan catatan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe);
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Ringkasan & kirim/ }));
    const card = screen.getByRole("region", { name: "Data kerja (dari HR)" });
    await user.click(within(card).getByRole("radio", { name: "Ada yang perlu dikoreksi" }));
    await user.click(within(card).getByRole("button", { name: "Simpan koreksi" }));
    expect(within(card).getByText("Tulis bagian yang perlu dikoreksi.")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/onboarding/me/work-check")).toBe(false);
    await user.type(
      within(card).getByLabelText("Tulis yang perlu dikoreksi"),
      "Tanggal masuk saya 1 Desember.",
    );
    await user.click(within(card).getByRole("button", { name: "Simpan koreksi" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/onboarding/me/work-check")?.body).toEqual({
        correct: false,
        note: "Tanggal masuk saya 1 Desember.",
      }),
    );
    expect(await within(card).findByText(/Koreksi terkirim ke HR/)).toBeInTheDocument();
  });

  it("sudah benar lalu ganti ke koreksi tanpa disimpan → Kirim ditahan sampai koreksi tersimpan", async () => {
    const user = userEvent.setup();
    mockFetch(candidateMe, {
      onboarding: mine({ workCheck: { ...WORK, checkedAt: "2026-12-10T03:00:00.000Z" } }),
    });
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Ringkasan & kirim/ }));
    const card = screen.getByRole("region", { name: "Data kerja (dari HR)" });
    await user.click(screen.getByRole("checkbox", { name: /Saya menyatakan/ }));
    const send = screen.getByRole("button", { name: "Kirim untuk diperiksa HR" });
    expect(send).toBeEnabled();
    await user.click(within(card).getByRole("radio", { name: "Ada yang perlu dikoreksi" }));
    expect(send).toBeDisabled();
    await user.type(within(card).getByLabelText("Tulis yang perlu dikoreksi"), "NIP salah.");
    expect(
      within(card).getByText("Simpan koreksi dulu sebelum mengirim data."),
    ).toBeInTheDocument();
    expect(send).toBeDisabled();
    await user.click(within(card).getByRole("button", { name: "Simpan koreksi" }));
    await waitFor(() => expect(send).toBeEnabled());
  });

  it("simpan 'Sudah benar' gagal → pilihan dikembalikan agar bisa diulang", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(candidateMe, { workCheckFails: true });
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Ringkasan & kirim/ }));
    const card = screen.getByRole("region", { name: "Data kerja (dari HR)" });
    const correct = within(card).getByRole("radio", { name: "Sudah benar" });
    await user.click(correct);
    await waitFor(() => expect(correct).not.toBeChecked());
    await user.click(correct);
    await waitFor(() =>
      expect(calls.filter((c) => c.path === "/onboarding/me/work-check")).toHaveLength(2),
    );
  });

  it("mode lengkapi (workCheck null) tanpa kartu", async () => {
    const user = userEvent.setup();
    mockFetch(candidateMe, { onboarding: mine({ workCheck: null }) });
    renderAt("/onboarding");
    await user.click(await screen.findByRole("button", { name: /Ringkasan & kirim/ }));
    expect(screen.queryByRole("region", { name: "Data kerja (dari HR)" })).not.toBeInTheDocument();
  });
});

describe("ONB W3: Akun › Undang role Karyawan menunjuk ke Penerimaan", () => {
  it("petunjuk + tautan ke /penerimaan", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"));
    renderAt("/akun");
    await user.click(await screen.findByRole("button", { name: /Undang akun/ }));
    const dialog = await screen.findByRole("dialog", { name: "Undang akun" });
    expect(within(dialog).getByRole("link", { name: /Undang lewat Penerimaan/ })).toHaveAttribute(
      "href",
      "/penerimaan",
    );
  });
});
