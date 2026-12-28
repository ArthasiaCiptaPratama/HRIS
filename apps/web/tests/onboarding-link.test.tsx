import { linkJoinDateRange } from "@hris/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

// Tanggal masuk relatif terhadap hari ini (form menolak di luar −30 s.d. +180 hari).
const JOIN_DATE = new Date(Date.parse(`${linkJoinDateRange().min}T00:00:00Z`) + 45 * 86_400_000)
  .toISOString()
  .slice(0, 10);

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
vi.mock("@/features/employee/api", async () => {
  const actual = await import("@/features/employee/api");
  return {
    ...actual,
    useMasterData: () => ({ data: masterData }),
    useCompanyScope: () => ({
      companies: masterData.companies,
      selectedId: COMPANY,
      showCompany: false,
    }),
  };
});

const COMPANY = "00000000-0000-4000-8000-000000000001";
const STATUS = "00000000-0000-4000-8000-000000000002";
const POSITION = "00000000-0000-4000-8000-000000000003";
const LINK = "00000000-0000-4000-8000-000000000004";
const activeLink = {
  id: LINK,
  name: "Penerimaan Desember",
  companyId: COMPANY,
  companyName: "PT Arthasia",
  employmentStatusId: STATUS,
  employmentStatusName: "Tetap",
  positionId: POSITION,
  positionName: "Operator",
  defaultJoinDate: null,
  maxRegistrations: 50,
  registrationCount: 3,
  expiresAt: "2027-01-20T16:59:59.000Z",
  closedAt: null,
  createdAt: "2026-12-20T00:00:00.000Z",
  state: "ACTIVE",
};
const masterData = {
  companies: [{ id: COMPANY, code: "ACP", name: "PT Arthasia" }],
  departments: [
    { id: "dept-1", name: "Produksi", parentId: null, unitType: "DEPARTMENT", companyId: null },
  ],
  positions: [{ id: POSITION, name: "Operator", departmentId: "dept-1", level: "L1A" }],
  employmentStatuses: [
    { id: STATUS, name: "Tetap", category: "PERMANENT" },
    { id: "status-ext", name: "Outsourcing", category: "OUTSOURCING" },
  ],
  grades: [],
  workLocations: [],
};
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
type Call = { method: string; path: string; body?: Record<string, unknown> };
function setup(
  options: { createStatus?: number; getLinkStatus?: number; registerStatus?: number } = {},
) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;
    calls.push({ method, path, body });
    const json = (status: number, payload: unknown) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/me") return json(200, { data: me("HR_ADMIN") });
    if (path === "/health") return json(200, health);
    if (path === "/notifications")
      return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
    if (path === "/master-data") return json(200, { data: masterData });
    if (path === "/onboarding-links" && method === "GET") return json(200, { data: [activeLink] });
    if (path === "/onboarding-links" && method === "POST")
      return options.createStatus === 422
        ? json(422, {
            error: {
              code: "BUSINESS_RULE_VIOLATION",
              message: "Tanggal tidak valid.",
              requestId: "r",
              details: [
                { path: "expiresOn", code: "INVALID", message: "Tanggal kedaluwarsa tidak valid." },
              ],
            },
          })
        : json(201, { data: { ...activeLink, url: "https://hris.test/daftar/secret-token" } });
    if (path === `/onboarding-links/${LINK}/close`)
      return json(200, { data: { ...activeLink, state: "CLOSED" } });
    if (path === "/public/onboarding-links/token")
      return options.getLinkStatus
        ? json(options.getLinkStatus, {
            error: {
              code: options.getLinkStatus === 410 ? "GONE" : "NOT_FOUND",
              message: "gone",
              requestId: "r",
            },
          })
        : json(200, {
            data: {
              companyName: "PT Arthasia",
              employmentStatusName: "Tetap",
              defaultJoinDate: null,
            },
          });
    if (path === "/public/onboarding-links/token/register")
      return options.registerStatus
        ? json(options.registerStatus, {
            error: {
              code: options.registerStatus === 429 ? "RATE_LIMITED" : "VALIDATION_ERROR",
              message: "Terlalu sering, coba lagi nanti.",
              requestId: "r",
            },
          })
        : json(202, { data: { accepted: true } });
    return json(404, { error: { code: "NOT_FOUND", message: "not found", requestId: "r" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}
beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("ONB-D11 link pendaftaran", () => {
  it("HR melihat status/kuota, membuat dan menyalin link, lalu menutupnya", async () => {
    const user = userEvent.setup();
    const calls = setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderAt("/penerimaan/link");
    expect(await screen.findByText("Aktif")).toBeInTheDocument();
    expect(screen.getByText(/Terpakai 3\/50/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Buat link" }));
    const dialog = await screen.findByRole("dialog", { name: "Buat link pendaftaran" });
    await user.type(within(dialog).getByLabelText("Nama link"), "Pendaftaran Desember");
    await user.click(within(dialog).getByRole("combobox", { name: "Perusahaan" }));
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(within(dialog).getByRole("combobox", { name: "Status kepegawaian" }));
    // ONB-D13: status eksternal tidak ditawarkan.
    expect(await screen.findByRole("option", { name: "Tetap" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Outsourcing" })).toBeNull();
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Jabatan awal" }));
    await user.keyboard("Opera{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Buat link" }));
    expect(
      await within(dialog).findByDisplayValue("https://hris.test/daftar/secret-token"),
    ).toBeInTheDocument();
    expect(
      calls.find((c) => c.method === "POST" && c.path === "/onboarding-links")?.body,
    ).toMatchObject({
      name: "Pendaftaran Desember",
      companyId: COMPANY,
      employmentStatusId: STATUS,
      positionId: POSITION,
      maxRegistrations: 50,
    });
    expect(
      calls.find((c) => c.method === "POST" && c.path === "/onboarding-links")?.body?.expiresOn,
    ).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await user.click(within(dialog).getByRole("button", { name: "Salin" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://hris.test/daftar/secret-token"),
    );
    // Dialog URL is closed with Escape; return to the list and close the active item.
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: /Tutup/ }));
    expect(await screen.findByText(/Link tidak bisa dibuka lagi/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tutup link" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "POST" && c.path === `/onboarding-links/${LINK}/close`),
      ).toBe(true),
    );
  });

  it("menampilkan galat kedaluwarsa dari API pada field", async () => {
    const user = userEvent.setup();
    setup({ createStatus: 422 });
    renderAt("/penerimaan/link");
    await user.click(await screen.findByRole("button", { name: "Buat link" }));
    const dialog = screen.getByRole("dialog", { name: "Buat link pendaftaran" });
    await user.type(within(dialog).getByLabelText("Nama link"), "Pendaftaran Desember");
    await user.click(within(dialog).getByRole("combobox", { name: "Perusahaan" }));
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(within(dialog).getByRole("combobox", { name: "Status kepegawaian" }));
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Jabatan awal" }));
    await user.keyboard("Opera{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Buat link" }));
    expect(await within(dialog).findByText("Tanggal kedaluwarsa tidak valid.")).toBeInTheDocument();
  });

  it("publik mengirim data yang valid dan menampilkan layar cek email", async () => {
    const user = userEvent.setup();
    const calls = setup();
    authState.session = null;
    renderAt("/daftar/token");
    expect(await screen.findByText("PT Arthasia · Tetap")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Nama lengkap (sesuai KTP)"), "Ani Calon");
    await user.type(screen.getByLabelText("Email pribadi"), "ani@example.test");
    await user.type(screen.getByLabelText("No. HP"), "081234567890");
    await user.type(screen.getByLabelText("Tanggal masuk"), JOIN_DATE);
    await user.click(screen.getByLabelText(/Saya setuju data ini/));
    await user.click(screen.getByRole("button", { name: "Daftar" }));
    expect(await screen.findByRole("heading", { name: "Cek email Anda" })).toBeInTheDocument();
    expect(
      calls.find((c) => c.method === "POST" && c.path.endsWith("/register"))?.body,
    ).toMatchObject({
      fullName: "Ani Calon",
      personalEmail: "ani@example.test",
      phoneNumber: "081234567890",
      joinDate: JOIN_DATE,
      consent: true,
      website: "",
    });
  });

  it("publik menangani link mati, rate limit, dan validasi HP tanpa request", async () => {
    authState.session = null;
    setup({ getLinkStatus: 410 });
    renderAt("/daftar/token");
    expect(
      await screen.findByText(
        "Link pendaftaran ini tidak berlaku. Hubungi HR untuk mendapatkan link baru.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Email pribadi")).not.toBeInTheDocument();
    const user = userEvent.setup();
    const calls = setup({ registerStatus: 429 });
    renderAt("/daftar/token");
    await screen.findByLabelText("Email pribadi");
    await user.type(screen.getByLabelText("Nama lengkap (sesuai KTP)"), "Ani Calon");
    await user.type(screen.getByLabelText("Email pribadi"), "ani@example.test");
    await user.type(screen.getByLabelText("No. HP"), "081234567890");
    await user.type(screen.getByLabelText("Tanggal masuk"), JOIN_DATE);
    await user.click(screen.getByLabelText(/Saya setuju data ini/));
    await user.click(screen.getByRole("button", { name: "Daftar" }));
    expect(await screen.findByText("Terlalu sering, coba lagi nanti.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("No. HP"));
    await user.type(screen.getByLabelText("No. HP"), "12");
    await user.click(screen.getByRole("button", { name: "Daftar" }));
    expect(await screen.findByText("Nomor HP tidak valid (08…).")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
});
