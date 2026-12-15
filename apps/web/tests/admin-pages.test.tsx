import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, mockApi, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// Penyeragaman halaman Administrasi & Akun Saya dengan gaya Personal Management (2026-09-30):
// PageHeader (h1 + breadcrumb), DataTable + TablePagination, EmptyState.
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const meta = (total: number) => ({ page: 1, pageSize: 20, total });
const notifications = (items: unknown[]) => ({
  data: items,
  meta: { ...meta(items.length), unreadCount: items.length },
});
const account = {
  id: "acc-hr",
  email: "hr.uji@example.test",
  role: "HR_ADMIN",
  isActive: true,
  isPrimarySuperAdmin: false,
  employeeId: null,
  companyIds: [],
  lastLoginAt: null,
  createdAt: "2026-09-28T00:00:00.000Z",
};
const grant = {
  id: "g1",
  accountId: "acc-hr",
  permission: "employee.personal.read",
  expiresAt: null,
  reason: null,
  grantedBy: "acc-SUPER_ADMIN",
  revokedAt: null,
  revokedBy: null,
  isActive: true,
  createdAt: "2026-09-28T00:00:00.000Z",
};
const auditLog = {
  id: "a1",
  actorAccountId: "acc-SUPER_ADMIN",
  actorEmail: "super_admin@example.test",
  entityLabel: "hr.uji@example.test",
  action: "iam.grant.create",
  entityType: "permission_grant",
  entityId: "g1",
  before: null,
  after: { permission: "employee.personal.read" },
  reason: null,
  occurredAt: "2026-09-28T01:00:00.000Z",
};

function setup(routes: Record<string, [number, unknown]>, role = me("SUPER_ADMIN", true)) {
  return mockApi({
    "/me": [200, { data: role }],
    "/health": [200, health],
    "/notifications": [200, notifications([])],
    ...routes,
  });
}

/** Judul h1 + breadcrumb kelompok besar (PageHeader). */
async function expectHeader(title: string, group: string) {
  expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(group);
}

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("Administrasi", () => {
  it("cari berisi spasi saja tidak mengirim q; teks di-trim (bug 400 q=' ')", async () => {
    const fetch = setup({ "/accounts": [200, { data: [account], meta: meta(1) }] });
    renderAt("/akun");
    const box = await screen
      .findByRole("searchbox", { name: "Cari email atau nama" })
      .catch(() => screen.getByRole("textbox", { name: "Cari email atau nama" }));
    await userEvent.type(box, " ");
    await new Promise((r) => setTimeout(r, 400));
    const urls = () =>
      fetch.mock.calls.map(([url]) => String(url)).filter((u) => u.includes("/accounts"));
    expect(urls().some((u) => /[?&]q=/.test(u))).toBe(false);
    await userEvent.type(box, "hr ");
    await waitFor(() =>
      expect(urls().some((u) => u.includes("q=hr&") || u.endsWith("q=hr"))).toBe(true),
    );
    expect(
      urls().some((u) => /q=(%20|\+)/.test(u) || u.includes("q=hr+") || u.includes("q=hr%20")),
    ).toBe(false);
  });

  it("Akun: header, tabel berisi akun, paginasi dengan pilihan baris; ganti baris → pageSize", async () => {
    const fetch = setup({ "/accounts": [200, { data: [account], meta: meta(1) }] });
    renderAt("/akun");
    await expectHeader("Akun", "Administrasi");
    const table = await screen.findByRole("table", { name: "Daftar akun" });
    expect(await within(table).findByText("hr.uji@example.test")).toBeInTheDocument();
    // Badge role (desktop) + ringkasan HP di bawah email sama-sama berisi "HR Admin".
    expect(within(table).getAllByText("HR Admin").length).toBeGreaterThan(0);
    expect(screen.getByText("1–1 dari 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undang akun" })).toBeInTheDocument();

    const accountsUrls = () =>
      fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/accounts?"));
    expect(accountsUrls().some((url) => url.includes("pageSize=20"))).toBe(true);
    await userEvent.click(screen.getByRole("combobox", { name: "Baris per halaman" }));
    await userEvent.click(await screen.findByRole("option", { name: "50" }));
    await waitFor(() =>
      expect(accountsUrls().some((url) => url.includes("pageSize=50"))).toBe(true),
    );
  });

  it("Akun: daftar kosong → EmptyState", async () => {
    setup({ "/accounts": [200, { data: [], meta: meta(0) }] });
    renderAt("/akun");
    await expectHeader("Akun", "Administrasi");
    expect(await screen.findByText("Belum ada akun")).toBeInTheDocument();
  });

  it("Akun: filter Role dari header dikirim ke API dan URL", async () => {
    const fetch = setup({ "/accounts": [200, { data: [account], meta: meta(1) }] });
    renderAt("/akun");
    await userEvent.click(await screen.findByRole("button", { name: "Filter Role" }));
    await userEvent.click(await screen.findByRole("button", { name: "HR Admin" }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => String(url).includes("role=HR_ADMIN"))).toBe(true),
    );
  });

  it("Grant izin: header, tabel berisi izin & email penerima", async () => {
    setup({
      "/grants/accounts": [
        200,
        {
          data: [
            {
              accountId: grant.accountId,
              email: account.email,
              role: "HR_ADMIN",
              accountActive: true,
              activePermissions: [grant.permission],
              totalGrants: 1,
              nearestExpiry: null,
              status: "ACTIVE",
            },
          ],
          meta: meta(1),
        },
      ],
      "/accounts": [200, { data: [account], meta: meta(1) }],
    });
    renderAt("/grant");
    await expectHeader("Grant izin", "Administrasi");
    const table = await screen.findByRole("table", { name: "Grant per akun" });
    expect(await within(table).findByText("hr.uji@example.test")).toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Kelola" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Semua filter/ })).toBeInTheDocument();
    // PAY-D2: data gaji bisa di-grant lewat "Kelola slip gaji" — teks lama "tidak pernah bisa" tidak boleh kembali.
    expect(screen.getByText(/Data gaji hanya lewat izin Kelola slip gaji/)).toBeInTheDocument();
    expect(screen.queryByText(/tidak pernah bisa di-grant/)).not.toBeInTheDocument();
  });

  it("Audit log: header, tabel berisi aksi; kosong → EmptyState", async () => {
    setup({ "/audit-logs": [200, { data: [auditLog], meta: meta(1) }] });
    renderAt("/audit");
    await expectHeader("Audit log", "Administrasi");
    const table = await screen.findByRole("table", { name: "Daftar audit log" });
    expect(await within(table).findByText("iam.grant.create")).toBeInTheDocument();
    // Terbaca: label aksi Indonesia + email aktor + label entitas (audit UI 2026-09-30).
    expect(await within(table).findByText("Beri grant izin")).toBeInTheDocument();
    expect(within(table).getByText("super_admin@example.test")).toBeInTheDocument();
    expect(within(table).getByText("hr.uji@example.test")).toBeInTheDocument();
  });

  it("Audit log kosong → EmptyState", async () => {
    setup({ "/audit-logs": [200, { data: [], meta: meta(0) }] });
    renderAt("/audit");
    expect(await screen.findByText("Belum ada entri audit")).toBeInTheDocument();
  });

  it("Audit log: filter Entitas dikirim ke API dan URL", async () => {
    const fetch = setup({ "/audit-logs": [200, { data: [auditLog], meta: meta(1) }] });
    renderAt("/audit");
    await userEvent.click(await screen.findByRole("button", { name: "Filter Entitas" }));
    await userEvent.click(screen.getByRole("button", { name: "Grant izin" }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([url]) => String(url).includes("entityType=iam.permission_grant")),
      ).toBe(true),
    );
  });
});

describe("Akun Saya", () => {
  it("Profil: h1 + breadcrumb (sebelumnya tanpa h1)", async () => {
    setup({});
    renderAt("/profil");
    await expectHeader("Profil", "Akun Saya");
    expect(screen.getByText("Ganti password")).toBeInTheDocument();
  });

  it("Notifikasi: header, item, tandai semua; kosong → EmptyState", async () => {
    setup(
      {
        "/notifications": [
          200,
          notifications([
            {
              id: "n1",
              type: "grant.created",
              title: "Anda mendapat grant baru",
              body: null,
              link: null,
              readAt: null,
              createdAt: "2026-09-28T01:00:00.000Z",
            },
          ]),
        ],
      },
      me("EMPLOYEE"),
    );
    renderAt("/notifikasi");
    await expectHeader("Notifikasi", "Akun Saya");
    const list = await screen.findByRole("list", { name: "Daftar notifikasi" });
    expect(within(list).getByText("Anda mendapat grant baru")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tandai semua dibaca" })).toBeEnabled();
  });

  it("Notifikasi kosong → EmptyState", async () => {
    setup({}, me("EMPLOYEE"));
    renderAt("/notifikasi");
    expect(await screen.findByText("Belum ada notifikasi")).toBeInTheDocument();
  });
});
