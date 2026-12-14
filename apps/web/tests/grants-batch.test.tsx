import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// IAM-D2 (2026-11-26): grant banyak akun × banyak izin + "Cabut terpilih".
const meta = (total: number) => ({ page: 1, pageSize: 20, total });
const acc = (id: string, email: string, role: "HR_ADMIN" | "MANAGER") => ({
  id,
  email,
  role,
  isActive: true,
  isPrimarySuperAdmin: false,
  employeeId: null,
  companyIds: [],
  lastLoginAt: null,
  createdAt: "2026-09-28T00:00:00.000Z",
});
const hr = acc("acc-hr", "hr.uji@example.test", "HR_ADMIN");
const mgr = acc("acc-mgr", "mgr.uji@example.test", "MANAGER");
const grant = (id: string, accountId: string, permission: string) => ({
  id,
  accountId,
  permission,
  expiresAt: null,
  reason: null,
  grantedBy: "acc-SUPER_ADMIN",
  revokedAt: null,
  revokedBy: null,
  isActive: true,
  createdAt: "2026-09-28T00:00:00.000Z",
});
const batchItems = [
  { accountId: "acc-hr", permission: "contract.manage", status: "created", grantId: "n1" },
  {
    accountId: "acc-mgr",
    permission: "contract.manage",
    status: "skipped_not_grantable",
    grantId: null,
  },
];

type Call = { path: string; query: URLSearchParams; method: string; body: unknown };
function stubApi() {
  const calls: Call[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ path, query: url.searchParams, method, body });
    switch (path) {
      case "/me":
        return json(200, { data: me("SUPER_ADMIN", true) });
      case "/health":
        return json(200, { data: { status: "ok", checks: { database: "ok" }, time: "x" } });
      case "/notifications":
        return json(200, { data: [], meta: { ...meta(0), unreadCount: 0 } });
      case "/master-data":
        return json(200, { data: { companies: [] } });
      case "/accounts": {
        const rows = url.searchParams.get("role") === "MANAGER" ? [mgr] : [hr];
        return json(200, { data: rows, meta: meta(1) });
      }
      case "/grants/accounts":
        return json(200, {
          data: [
            {
              accountId: "acc-hr",
              email: "hr.uji@example.test",
              role: "HR_ADMIN",
              accountActive: true,
              activePermissions: ["employee.personal.read", "employee.bank.read"],
              totalGrants: 3,
              nearestExpiry: null,
              status: "ACTIVE",
            },
          ],
          meta: meta(1),
        });
      case "/grants":
        return json(200, {
          data: [
            grant("g1", "acc-hr", "employee.bank.read"),
            grant("g2", "acc-hr", "employee.personal.read"),
            {
              ...grant("g3", "acc-hr", "contract.manage"),
              isActive: false,
              revokedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
          meta: meta(3),
        });
      case "/grants/batch": {
        const dry = (body as { dryRun?: boolean }).dryRun === true;
        return json(200, {
          data: {
            batchId: dry ? null : "00000000-0000-4000-8000-000000000001",
            items: batchItems,
            created: 1,
            skipped: 1,
          },
        });
      }
      case "/grants/revoke-batch":
        return json(200, {
          data: {
            batchId: "00000000-0000-4000-8000-000000000002",
            items: [
              {
                id: "g1",
                accountId: "acc-hr",
                permission: "employee.bank.read",
                status: "revoked",
              },
              { id: "g2", accountId: "acc-mgr", permission: "asset.manage", status: "revoked" },
            ],
            revoked: 2,
            skipped: 0,
          },
        });
      default:
        return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("Grant izin — banyak sekaligus (IAM-D2)", () => {
  it("dialog: pilih akun × izin → pratinjau dryRun dari server → simpan → hasil per baris", async () => {
    const calls = stubApi();
    renderAt("/grant");
    await userEvent.click(await screen.findByRole("button", { name: /Beri grant/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Pilih minimal satu akun dan satu izin.")).toBeInTheDocument();

    await userEvent.click(await within(dialog).findByRole("checkbox", { name: /hr\.uji/ }));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /mgr\.uji/ }));
    const contract = within(dialog).getByRole("checkbox", { name: /^Kelola kontrak/ });
    await userEvent.click(contract);
    // Peringatan per izin: contract.manage tidak untuk Manager.
    expect(contract.closest("label")).toHaveTextContent("Tidak untuk Manager — dilewati");

    expect(await within(dialog).findByText(/2 akun × 1 izin = 2 kombinasi/)).toBeInTheDocument();
    expect(within(dialog).getByText("1 dibuat")).toBeInTheDocument();
    expect(within(dialog).getByText("1 dilewati · tidak sesuai role")).toBeInTheDocument();
    const preview = calls.find((c) => c.path === "/grants/batch");
    expect(preview?.body).toMatchObject({
      accountIds: ["acc-hr", "acc-mgr"],
      permissions: ["contract.manage"],
      dryRun: true,
    });

    await userEvent.click(within(dialog).getByRole("button", { name: "Beri 1 grant" }));
    const result = await within(dialog).findByRole("table", { name: "Hasil per kombinasi" });
    expect(within(result).getByText("Dibuat")).toBeInTheDocument();
    expect(within(result).getByText("Dilewati · tidak sesuai role")).toBeInTheDocument();
    const saves = calls.filter(
      (c) => c.path === "/grants/batch" && !(c.body as { dryRun?: boolean }).dryRun,
    );
    expect(saves).toHaveLength(1);
  });

  it("daftar per akun: Kelola → izin dikelompokkan, riwayat terlipat → cabut satu izin + alasan", async () => {
    const calls = stubApi();
    renderAt("/grant");
    const table = await screen.findByRole("table", { name: "Grant per akun" });
    const row = (await within(table).findByText("hr.uji@example.test")).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("2 izin")).toBeInTheDocument();
    expect(within(row).getByText(/Data pribadi, Rekening/)).toBeInTheDocument();
    // Status bawaan "punya izin aktif" dikirim ke server.
    expect(calls.find((c) => c.path === "/grants/accounts")?.query.get("status")).toBe("ACTIVE");

    await userEvent.click(within(row).getByRole("button", { name: "Kelola" }));
    const dialog = await screen.findByRole("dialog", {
      name: /Kelola izin — hr\.uji@example\.test/,
    });
    await within(dialog).findByText("Lihat nomor rekening");
    expect(calls.some((c) => c.path === "/grants" && c.query.get("accountIds") === "acc-hr")).toBe(
      true,
    );
    expect(within(dialog).getByRole("region", { name: "Rekening" })).toBeInTheDocument();
    // Riwayat (dicabut) terlipat.
    expect(within(dialog).queryByText(/Dicabut 1 Des/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /Riwayat/ }));
    expect(within(dialog).getByText(/Dicabut/)).toBeInTheDocument();

    const bank = within(dialog).getByRole("region", { name: "Rekening" });
    await userEvent.click(within(bank).getByRole("button", { name: "Cabut" }));
    const confirm = await screen.findByRole("dialog", { name: "Cabut 1 izin?" });
    await userEvent.type(within(confirm).getByLabelText(/Alasan/), "selesai audit");
    await userEvent.click(within(confirm).getByRole("button", { name: "Cabut 1 izin" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/grants/revoke-batch")?.body).toEqual({
        ids: ["g1"],
        reason: "selesai audit",
      }),
    );
  });

  it("filter Izin dari ikon corong di header → permissions ke server + chip filter aktif", async () => {
    const calls = stubApi();
    renderAt("/grant");
    const table = await screen.findByRole("table", { name: "Grant per akun" });
    await userEvent.click(within(table).getByRole("button", { name: "Filter Izin" }));
    await userEvent.click(await screen.findByRole("button", { name: "Lihat nomor rekening" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.path === "/grants/accounts" && c.query.get("permissions") === "employee.bank.read",
        ),
      ).toBe(true),
    );
    expect(screen.getByRole("button", { name: "Hapus filter Izin" })).toBeInTheDocument();
    // Status bawaan + Izin = 2 filter aktif.
    expect(screen.getByRole("button", { name: "Semua filter (2 aktif)" })).toBeInTheDocument();
  });
});
