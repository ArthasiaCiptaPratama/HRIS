import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// TM-D47: Master Data › Unit — kolom "Tingkat approval" (1–3 atau ikut induk), hanya bisa diubah bila berhak.
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const unit = {
  id: ID(3),
  name: "Teknologi Informasi",
  archived: false,
  employeeCount: 2,
  unitType: "DEPARTMENT",
  parentId: null,
  parentName: null,
  positionCount: 1,
  zone: null,
  canEditZone: false,
  approvalLevels: null,
  effectiveApprovalLevels: 2,
  canEditApprovalLevels: true,
};

type Call = { method: string; path: string; body: unknown };

function mockFetch(role: ReturnType<typeof me>, departments: unknown[]) {
  const calls: Call[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path === "/me") return json(200, { data: role });
      if (path === "/health")
        return json(200, { data: { status: "ok", checks: { database: "ok" }, time: "t" } });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
      if (method === "GET" && path === "/departments") return json(200, { data: departments });
      if (method !== "GET") return json(200, { data: { id: ID(9) } });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("TM-D47: tingkat approval per unit", () => {
  it("berhak: memilih 2 tingkat → PUT approval-levels; 'ikut induk' mengirim null", async () => {
    const calls = mockFetch(me("HR_ADMIN"), [unit]);
    renderAt("/master-data/unit-organisasi");
    const table = await screen.findByRole("table", { name: /Daftar unit/i });
    const select = await within(table).findByRole("combobox", {
      name: "Tingkat approval Teknologi Informasi",
    });
    expect(select).toHaveTextContent("Ikut induk (2)");
    await userEvent.click(select);
    await userEvent.click(await screen.findByRole("option", { name: "2 tingkat" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "PUT",
          path: `/departments/${ID(3)}/approval-levels`,
          body: { approvalLevels: 2 },
        },
      ]),
    );
  });

  it("berhak dengan nilai tersimpan: memilih 'Ikut induk' mengirim null", async () => {
    const calls = mockFetch(me("SUPER_ADMIN", true), [{ ...unit, approvalLevels: 3 }]);
    renderAt("/master-data/unit-organisasi");
    const table = await screen.findByRole("table", { name: /Daftar unit/i });
    await userEvent.click(
      await within(table).findByRole("combobox", { name: "Tingkat approval Teknologi Informasi" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Ikut induk (2)" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "PUT",
          path: `/departments/${ID(3)}/approval-levels`,
          body: { approvalLevels: null },
        },
      ]),
    );
  });

  it("tidak berhak: hanya teks/badge, tanpa pemilih", async () => {
    mockFetch(me("HR_ADMIN"), [
      { ...unit, canEditApprovalLevels: false },
      { ...unit, id: ID(4), name: "Site Lain", approvalLevels: 3, canEditApprovalLevels: false },
    ]);
    renderAt("/master-data/unit-organisasi");
    const table = await screen.findByRole("table", { name: /Daftar unit/i });
    expect(await within(table).findByText("3 tingkat")).toBeInTheDocument();
    expect(within(table).getByText("Ikut induk (2)")).toBeInTheDocument();
    expect(within(table).queryByRole("combobox", { name: /Tingkat approval/ })).toBeNull();
  });
});
