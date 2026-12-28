import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { addDays, todayIn } from "@/features/time-management/components/display";
import {
  allCollective,
  collectiveBlocks,
  collectiveReason,
  openBlocks,
  pickableTypes,
} from "@/features/time-management/components/leave-collective";
import { locationErrorMessage } from "@/features/time-management/components/location-photo";
import { ApiError } from "@/lib/api-client";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// TM-D93–D97 — cuti bersama: banner, dialog sederhana (tanpa alasan/lampiran/foto), pemilih, lapor cepat.

// Tanggal tetap: test memakai hari ini +3/+4; dekat 24–25 Des tanggal itu bertabrakan dengan libur Natal
// sungguhan sehingga rentang cuti terpotong. Hanya Date yang dipalsukan (timer & userEvent tetap asli).
vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-02T02:00:00.000Z") });
const today = todayIn();
const hol = (date: string, name: string, kind = "COLLECTIVE_LEAVE") => ({
  id: `h-${date}`,
  date,
  name,
  kind: kind as "COLLECTIVE_LEAVE" | "NATIONAL",
});
const type = (id: string, code: string, name: string, extra = {}) => ({
  id,
  code,
  name,
  category: "ANNUAL" as const,
  maxDaysPerRequest: null,
  documentRequiredAfterDays: null,
  description: null,
  documentLabel: null,
  requiresLocationPhoto: false,
  isActive: true,
  sortOrder: 0,
  ...extra,
});
const annual = type("11111111-1111-4111-8111-111111111111", "CT", "Cuti Tahunan");
const collectiveType = type("22222222-2222-4222-8222-222222222222", "CUTI_BERSAMA", "Cuti bersama");

describe("helper cuti bersama", () => {
  const d1 = addDays(today, 3);
  const days = [
    hol(d1, "Natal"),
    hol(addDays(d1, 1), "Cuti bersama Natal"),
    hol(addDays(d1, 5), "Tahun Baru"),
    hol(addDays(d1, 6), "Libur", "NATIONAL"),
  ];
  it("hari berurutan jadi satu blok; blok terpisah dipisah", () => {
    const blocks = collectiveBlocks(
      days.filter((h) => h.kind === "COLLECTIVE_LEAVE"),
      today,
      addDays(today, 14),
    );
    expect(blocks).toEqual([
      { start: d1, end: addDays(d1, 1), names: ["Natal", "Cuti bersama Natal"] },
      { start: addDays(d1, 5), end: addDays(d1, 5), names: ["Tahun Baru"] },
    ]);
  });
  it("blok tertutup pengajuan aktif disembunyikan; ditolak tidak menutup", () => {
    const blocks = [{ start: d1, end: addDays(d1, 1), names: ["x"] }];
    const req = (status: string, s: string, e: string) =>
      ({ status, startDate: s, endDate: e }) as never;
    expect(openBlocks(blocks, [req("PENDING", d1, addDays(d1, 1))])).toEqual([]);
    expect(openBlocks(blocks, [req("APPROVED", d1, d1)])).toHaveLength(1);
    expect(openBlocks(blocks, [req("REJECTED", d1, addDays(d1, 1))])).toHaveLength(1);
  });
  it("alasan bawaan, rentang seluruhnya cuti bersama, dan filter jenis", () => {
    expect(collectiveReason(days, d1, d1)).toBe("Cuti bersama: Natal");
    expect(allCollective(days.slice(0, 2), d1, addDays(d1, 1))).toBe(true);
    expect(allCollective(days.slice(0, 2), d1, addDays(d1, 2))).toBe(false);
    expect(pickableTypes([annual, collectiveType], false)).toEqual([annual]);
    expect(pickableTypes([annual, collectiveType], true)).toHaveLength(2);
  });
  it("422 LEAVE_NOT_COLLECTIVE_DAY → pesan Indonesia dengan tanggal", () => {
    const err = new ApiError(422, "BUSINESS_RULE_VIOLATION", "x", "r", [
      { reason: "LEAVE_NOT_COLLECTIVE_DAY", dates: [d1] },
    ]);
    expect(locationErrorMessage(err)).toMatch(/hanya untuk hari cuti bersama.*bukan cuti bersama/);
  });
});

type Call = { method: string; path: string; body: unknown; headers: Headers };

function mockFetch(opts: { holidays?: unknown[]; requests?: unknown[]; submitStatus?: number }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        headers: new Headers(init?.headers),
      });
      const json = (status: number, payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (path === "/me") return json(200, { data: me("EMPLOYEE", false, "emp-1") });
      if (path === "/health")
        return json(200, { data: { status: "ok", checks: { database: "ok" }, time: "x" } });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } });
      if (path === "/holidays") return json(200, { data: opts.holidays ?? [] });
      if (path === "/leave-types") return json(200, { data: [annual, collectiveType] });
      if (path === "/leave/me")
        return json(200, {
          data: {
            year: 2026,
            balances: [],
            carryUntil: null,
            expiresOn: null,
            ledger: [],
            requests: opts.requests ?? [],
          },
        });
      if (path === "/leave-reports/me")
        return json(200, { data: { quota: { month: "2026-12", limit: 2, used: 0 }, reports: [] } });
      if (path === "/leave-drafts") return json(200, { data: [] });
      if (path === "/leave-requests" && method === "POST") {
        if (opts.submitStatus === 422)
          return json(422, {
            error: {
              code: "BUSINESS_RULE",
              message: "bukan cuti bersama",
              requestId: "r",
              details: [{ reason: "LEAVE_NOT_COLLECTIVE_DAY", dates: [addDays(today, 3)] }],
            },
          });
        return json(201, { data: {} });
      }
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

beforeAll(async () => {
  await import("@/features/time-management/pages/leave-page");
}, 60_000);
beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => vi.useRealTimers());

const natal = () => [hol(addDays(today, 3), "Natal"), hol(addDays(today, 4), "Cuti bersama Natal")];

describe.skipIf(!FEATURES.timeManagement)("Time Management › Cuti bersama (karyawan)", () => {
  it("banner → dialog sederhana → kirim tanpa alasan/lampiran/foto", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({ holidays: natal() });
    renderAt("/time/cuti");
    expect(await screen.findByText(/Tidak masuk\?/)).toBeInTheDocument();
    await user.click(
      within(screen.getByRole("region", { name: "Cuti bersama" })).getByRole("button", {
        name: "Ajukan",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Memotong saldo cuti tahunan/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Alasan/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Kirim" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/leave-requests" && c.method === "POST")).toBeDefined(),
    );
    const sent = calls.find((c) => c.path === "/leave-requests" && c.method === "POST");
    expect(sent?.body).toEqual({
      leaveTypeId: collectiveType.id,
      startDate: addDays(today, 3),
      endDate: addDays(today, 4),
    });
    expect(sent?.headers.get("Idempotency-Key")).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("tanpa cuti bersama: tidak ada banner", async () => {
    mockFetch({ holidays: [hol(addDays(today, 3), "Libur", "NATIONAL")] });
    renderAt("/time/cuti");
    await screen.findByText("Belum ada pengajuan");
    expect(screen.queryByText(/Tidak masuk\?/)).not.toBeInTheDocument();
  });

  it("sudah ada pengajuan aktif yang menutup tanggalnya: banner hilang", async () => {
    mockFetch({
      holidays: natal(),
      requests: [
        {
          id: "7",
          employee: { id: "emp-1", fullName: "A", employeeNumber: null },
          type: {
            id: collectiveType.id,
            code: "CUTI_BERSAMA",
            name: "Cuti bersama",
            category: "ANNUAL",
          },
          startDate: addDays(today, 3),
          endDate: addDays(today, 4),
          workDates: [],
          days: 2,
          annualDays: 2,
          reason: "Cuti bersama: Natal",
          attachmentUrl: null,
          status: "PENDING",
          createdAt: `${today}T01:00:00.000Z`,
          decidedAt: null,
          approval: null,
          canCancel: false,
        },
      ],
    });
    renderAt("/time/cuti");
    await screen.findAllByText(/Cuti bersama/);
    expect(screen.queryByText(/Tidak masuk\?/)).not.toBeInTheDocument();
  });

  it("422 LEAVE_NOT_COLLECTIVE_DAY dari server → dialog tetap terbuka", async () => {
    const user = userEvent.setup();
    mockFetch({ holidays: natal(), submitStatus: 422 });
    renderAt("/time/cuti");
    await user.click(
      within(await screen.findByRole("region", { name: "Cuti bersama" })).getByRole("button", {
        name: "Ajukan",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Kirim" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Kirim" })).toBeEnabled(),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("lapor cepat hari H cuti bersama: info jenis otomatis + alasan baku", async () => {
    const user = userEvent.setup();
    mockFetch({ holidays: [hol(today, "Natal")] });
    renderAt("/time/cuti");
    const open = await screen.findByRole("button", { name: /Saya tidak masuk/ });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Cuti bersama: Natal/)).toBeInTheDocument();
    expect(within(dialog).getByText(/otomatis/)).toBeInTheDocument();
  });
});
