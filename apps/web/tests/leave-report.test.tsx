import { DEFAULT_TIME_SETTINGS } from "@hris/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// TM-D38–D45 — lapor cepat "Saya tidak masuk", lonceng, konsekuensi penolakan, kuota.

type Call = {
  method: string;
  path: string;
  search: string;
  body: unknown;
  headers: Headers;
};

const annual = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "CT",
  name: "Cuti Tahunan",
  category: "ANNUAL",
  maxDaysPerRequest: null,
  documentRequiredAfterDays: null,
  description: null,
  documentLabel: null,
  isActive: true,
  sortOrder: 0,
};

const person = { id: "emp-1", fullName: "Agus Pratama", employeeNumber: "ACP-1" };
const REPORT_ID = "66666666-6666-4666-8666-666666666666";
const REQ_ID = "77777777-7777-4777-8777-777777777777";

const report = (extra: Record<string, unknown> = {}) => ({
  id: REPORT_ID,
  employee: person,
  startDate: "2026-11-30",
  endDate: "2026-12-01",
  workDates: ["2026-11-30", "2026-12-01"],
  days: 2,
  leaveType: null,
  status: "AWAITING_REASON",
  reportedAt: "2026-12-01T01:00:00.000Z",
  reminderOn: "2026-12-05",
  dueOn: "2026-12-07",
  completedAt: null,
  autoDecidedAt: null,
  cancelledAt: null,
  leaveRequestId: null,
  canComplete: true,
  canCancel: true,
  ...extra,
});

const request = (extra: Record<string, unknown> = {}) => ({
  id: REQ_ID,
  employee: person,
  type: { id: annual.id, code: "CT", name: "Cuti Tahunan", category: "ANNUAL" },
  startDate: "2026-11-30",
  endDate: "2026-12-01",
  workDates: ["2026-11-30", "2026-12-01"],
  days: 2,
  annualDays: 2,
  reason: "Demam",
  attachmentUrl: null,
  status: "PENDING",
  createdAt: "2026-12-01T02:00:00.000Z",
  decidedAt: null,
  approval: null,
  canCancel: true,
  rejectionNote: null,
  resubmittedFrom: null,
  resubmitUntil: null,
  canResubmit: false,
  report: { id: REPORT_ID, reportedAt: "2026-12-01T01:00:00.000Z", dueOn: "2026-12-07" },
  rejectConsequence: null,
  rejectConsequenceNote: null,
  rejectConsequenceChangedAt: null,
  canNudge: false,
  canSetConsequence: false,
  ...extra,
});

interface Opts {
  reports?: unknown[];
  quota?: { month: string; limit: number; used: number };
  requests?: unknown[];
  adminRequests?: unknown[];
  nudge?: { status: number; body: unknown };
  consequenceFails?: boolean;
  decideFails?: boolean;
  settings?: Record<string, unknown>;
}

function mockFetch(role: ReturnType<typeof me>, opts: Opts = {}): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, search: url.search, body, headers: new Headers(init?.headers) });
      const json = (status: number, payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      const err = (status: number, message: string) =>
        json(status, { error: { code: "BUSINESS_RULE", message, requestId: "r" } });
      if (path === "/me") return json(200, { data: role });
      if (path === "/health")
        return json(200, { data: { status: "ok", checks: { database: "ok" }, time: "x" } });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } });
      if (path === "/master-data")
        return json(200, {
          data: {
            companies: [{ id: "co-acp", code: "ACP", name: "PT Arthasia Cipta Pratama" }],
            departments: [],
            positions: [],
            employmentStatuses: [],
            grades: [],
            workLocations: [],
          },
        });
      if (path === "/leave/me")
        return json(200, {
          data: {
            year: 2026,
            balances: [],
            carryUntil: null,
            expiresOn: "2026-12-31",
            ledger: [],
            requests: opts.requests ?? [],
          },
        });
      if (path === "/leave-reports/me")
        return json(200, {
          data: {
            quota: opts.quota ?? { month: "2026-12", limit: 2, used: 1 },
            reports: opts.reports ?? [],
          },
        });
      if (path === "/leave-reports" && method === "POST") return json(201, { data: report() });
      if (path === "/leave-reports") return json(200, { data: opts.reports ?? [] });
      if (path === `/leave-reports/${REPORT_ID}/cancel`)
        return json(200, { data: report({ status: "CANCELLED", canCancel: false }) });
      if (path === `/leave-reports/${REPORT_ID}/complete`) return json(201, { data: request() });
      if (path === "/leave-types") return json(200, { data: [annual] });
      if (path === "/leave/preview")
        return json(200, {
          data: {
            dates: ["2026-11-30", "2026-12-01"],
            days: 2,
            annualDays: 2,
            charges: [{ year: 2026, days: 2 }],
            balances: [{ year: 2026, balance: 6 }],
            documentRequired: false,
            conflicts: [],
            expiredYear: null,
          },
        });
      if (path === `/leave-requests/${REQ_ID}/nudge`)
        return opts.nudge
          ? json(opts.nudge.status, opts.nudge.body)
          : json(200, {
              data: {
                sentAt: "2026-12-01T03:00:00.000Z",
                remainingToday: 1,
                nextAllowedAt: "2026-12-01T04:00:00.000Z",
              },
            });
      if (path === `/leave-requests/${REQ_ID}/reject-consequence`)
        return opts.consequenceFails
          ? err(422, "Periode absensi hari tersebut sudah ditutup.")
          : json(200, { data: request({ status: "REJECTED", rejectConsequence: "UNPAID" }) });
      if (path === "/leave-requests") return json(200, { data: opts.adminRequests ?? [] });
      if (/^\/approvals\/[^/]+\/decision$/.test(path))
        return opts.decideFails
          ? err(422, "Sudah diputuskan.")
          : json(200, { data: { requestId: path.split("/")[2], status: "REJECTED" } });
      if (path === "/time-settings")
        return json(200, {
          data: { ...DEFAULT_TIME_SETTINGS, quickReportsPerMonth: 2, ...opts.settings },
        });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

const employee = () => me("EMPLOYEE", false, "emp-1");
const pendingApproval = {
  id: "88888888-8888-4888-8888-888888888888",
  subjectType: "LEAVE",
  subjectId: REQ_ID,
  status: "PENDING",
  createdAt: "2026-12-01T02:00:00.000Z",
  decidedAt: null,
  steps: [],
  canDecide: true,
  canOverride: false,
};

beforeAll(async () => {
  await import("@/features/time-management/pages/leave-page");
  await import("@/features/time-management/pages/leave-admin-pages");
  await import("@/features/time-management/pages/calendar-settings-pages");
}, 60_000);

beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
});
afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!FEATURES.timeManagement)("Time Management › Lapor cepat (karyawan)", () => {
  it("dialog Saya tidak masuk menampilkan sisa kuota & jendela 7 hari, lalu mengirim laporan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee());
    renderAt("/time/cuti");
    const open = await screen.findByRole("button", { name: /Saya tidak masuk/ });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Sisa kuota lapor cepat bulan ini/)).toHaveTextContent(
      "Sisa kuota lapor cepat bulan ini: 1 dari 2",
    );
    expect(within(dialog).getByText(/maksimal 7 hari kalender/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Kirim laporan" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/leave-reports" && c.method === "POST")).toBeDefined(),
    );
    const sent = calls.find((c) => c.path === "/leave-reports" && c.method === "POST");
    expect(sent?.body).toMatchObject({
      startDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(sent?.body).not.toHaveProperty("leaveTypeId");
    expect(sent?.body).not.toHaveProperty("idempotencyKey");
    expect(sent?.headers.get("Idempotency-Key")).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("kuota habis: peringatan tampil dan Kirim laporan nonaktif", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee(), { quota: { month: "2026-12", limit: 2, used: 2 } });
    renderAt("/time/cuti");
    const open = await screen.findByRole("button", { name: /Saya tidak masuk/ });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Kuota lapor cepat bulan ini habis/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Kirim laporan" })).toBeDisabled();
    expect(calls.some((c) => c.path === "/leave-reports" && c.method === "POST")).toBe(false);
  });

  it("kartu laporan: status Menunggu alasan, batas putus otomatis, Batalkan memanggil cancel", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee(), { reports: [report()] });
    renderAt("/time/cuti");
    expect(await screen.findByText("Menunggu alasan")).toBeInTheDocument();
    expect(screen.getByText(/Lengkapi alasan sebelum 07 Des 2026/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Batalkan" }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === `/leave-reports/${REPORT_ID}/cancel`)).toBe(true),
    );
  });

  it("kartu laporan tanpa hak batal tidak menampilkan Batalkan", async () => {
    mockFetch(employee(), { reports: [report({ canCancel: false })] });
    renderAt("/time/cuti");
    expect(await screen.findByText("Menunggu alasan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Batalkan" })).not.toBeInTheDocument();
  });

  it("Lengkapi: jenis + alasan dikirim ke complete", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee(), { reports: [report()] });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: "Lengkapi" }));
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Kirim" });
    expect(send).toBeDisabled();
    await user.click(within(dialog).getByRole("radio", { name: /Cuti Tahunan/ }));
    await user.type(within(dialog).getByLabelText("Alasan"), "Demam tinggi");
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() =>
      expect(
        calls.find((c) => c.path === `/leave-reports/${REPORT_ID}/complete`)?.body,
      ).toMatchObject({ leaveTypeId: annual.id, reason: "Demam tinggi" }),
    );
  });

  it("lonceng: hanya pada pengajuan canNudge; menampilkan sisa & jeda berikutnya", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee(), {
      requests: [
        request({ canNudge: true }),
        request({ id: "99999999-9999-4999-8999-999999999999" }),
      ],
    });
    renderAt("/time/cuti");
    const buttons = await screen.findAllByRole("button", { name: /Ingatkan approver/ });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0] as HTMLElement);
    expect(await screen.findByText(/Sisa 1 kali hari ini; berikutnya/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === `/leave-requests/${REQ_ID}/nudge`)).toBe(true);
  });

  it("lonceng terakhir hari ini: tombol nonaktif & jatah habis", async () => {
    const user = userEvent.setup();
    mockFetch(employee(), {
      requests: [request({ canNudge: true })],
      nudge: {
        status: 200,
        body: {
          data: { sentAt: "2026-12-01T03:00:00.000Z", remainingToday: 0, nextAllowedAt: null },
        },
      },
    });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: /Ingatkan approver/ }));
    expect(await screen.findByText("Jatah lonceng hari ini habis.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ingatkan approver/ })).toBeDisabled();
  });

  it("pengajuan ditolak menampilkan konsekuensi & catatannya", async () => {
    mockFetch(employee(), {
      requests: [
        request({
          status: "REJECTED",
          rejectionNote: "Tidak ada surat",
          rejectConsequence: "UNPAID",
          rejectConsequenceNote: "Tidak ada surat",
        }),
      ],
    });
    renderAt("/time/cuti");
    expect(await screen.findByText("Tanpa upah")).toBeInTheDocument();
    expect(screen.getByText(/Catatan konsekuensi: Tidak ada surat/)).toBeInTheDocument();
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Lapor cepat (persetujuan)", () => {
  async function openReject(user: ReturnType<typeof userEvent.setup>) {
    const row = (await screen.findByText("Agus Pratama")).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Detail" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Tolak" }));
    const note = await screen.findByLabelText("Catatan keputusan");
    return { note, dialog: note.closest('[role="dialog"]') as HTMLElement };
  }

  it("tab Menunggu alasan memuat daftar laporan awaiting", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), { reports: [report()] });
    renderAt("/time/persetujuan-cuti");
    await user.click(await screen.findByRole("tab", { name: "Menunggu alasan" }));
    expect(await screen.findByText("Agus Pratama")).toBeInTheDocument();
    expect(screen.getByText("07 Des 2026")).toBeInTheDocument();
    expect(
      calls.some((c) => c.path === "/leave-reports" && c.search.includes("status=AWAITING_REASON")),
    ).toBe(true);
  });

  it("tolak lapor cepat dengan bawaan Potong cuti: tidak memanggil reject-consequence", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), {
      adminRequests: [request({ approval: pendingApproval })],
    });
    renderAt("/time/persetujuan-cuti");
    const { note, dialog } = await openReject(user);
    expect(within(dialog).getByRole("radio", { name: /Potong cuti tahunan/ })).toBeChecked();
    await user.type(note, "Tim kurang orang");
    await user.click(within(dialog).getByRole("button", { name: "Tolak" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/decision"))).toBe(true));
    expect(calls.some((c) => c.path.endsWith("/reject-consequence"))).toBe(false);
  });

  it("Tanpa upah: PUT reject-consequence dipanggil sesudah keputusan tolak, catatan = alasan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), {
      adminRequests: [request({ approval: pendingApproval })],
    });
    renderAt("/time/persetujuan-cuti");
    const { note, dialog } = await openReject(user);
    await user.click(within(dialog).getByRole("radio", { name: /Tanpa upah/ }));
    await user.type(note, "Tidak ada surat");
    await user.click(within(dialog).getByRole("button", { name: "Tolak" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/reject-consequence"))?.body).toEqual({
        consequence: "UNPAID",
        note: "Tidak ada surat",
      }),
    );
    const order = calls.map((c) => c.path);
    expect(order.findIndex((p) => p.endsWith("/decision"))).toBeLessThan(
      order.findIndex((p) => p.endsWith("/reject-consequence")),
    );
  });

  it("keputusan gagal: konsekuensi tidak dipanggil", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), {
      decideFails: true,
      adminRequests: [request({ approval: pendingApproval })],
    });
    renderAt("/time/persetujuan-cuti");
    const { note, dialog } = await openReject(user);
    await user.click(within(dialog).getByRole("radio", { name: /Tanpa upah/ }));
    await user.type(note, "Tidak ada surat");
    await user.click(within(dialog).getByRole("button", { name: "Tolak" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/decision"))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.some((c) => c.path.endsWith("/reject-consequence"))).toBe(false);
  });

  it("pengajuan biasa (bukan lapor cepat) tidak menampilkan pilihan konsekuensi", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"), {
      adminRequests: [request({ approval: pendingApproval, report: null })],
    });
    renderAt("/time/persetujuan-cuti");
    const { dialog } = await openReject(user);
    expect(within(dialog).queryByRole("radio")).not.toBeInTheDocument();
  });

  it("Ubah konsekuensi hanya bila canSetConsequence; mengirim PUT dengan alasan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), {
      adminRequests: [
        request({ status: "REJECTED", rejectConsequence: "ANNUAL", canSetConsequence: true }),
      ],
    });
    renderAt("/time/persetujuan-cuti");
    const row = (await screen.findByText("Agus Pratama")).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Detail" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: /Ubah konsekuensi/ }));
    const note = await screen.findByLabelText("Alasan perubahan");
    await user.type(note, "Ada surat susulan");
    const dialog = note.closest('[role="dialog"]') as HTMLElement;
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/reject-consequence"))?.body).toEqual({
        consequence: "UNPAID",
        note: "Ada surat susulan",
      }),
    );
  });

  it("tanpa canSetConsequence tidak ada tombol Ubah konsekuensi", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"), {
      adminRequests: [request({ status: "REJECTED", rejectConsequence: "ANNUAL" })],
    });
    renderAt("/time/persetujuan-cuti");
    const row = (await screen.findByText("Agus Pratama")).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Detail" }));
    const sheet = await screen.findByRole("dialog");
    expect(
      within(sheet).queryByRole("button", { name: /Ubah konsekuensi/ }),
    ).not.toBeInTheDocument();
  });
});

describe.skipIf(!FEATURES.timeManagement)(
  "Time Management › Pengaturan › kuota lapor cepat",
  () => {
    it("SA melihat dan menyimpan Kuota lapor cepat per bulan", async () => {
      const user = userEvent.setup();
      const calls = mockFetch(me("SUPER_ADMIN", true), { settings: { quickReportsPerMonth: 2 } });
      renderAt("/time/pengaturan");
      const input = await screen.findByLabelText("Kuota lapor cepat per bulan");
      expect(input).toHaveValue(2);
      await user.clear(input);
      await user.type(input, "3");
      await user.click(screen.getByRole("button", { name: "Simpan" }));
      await waitFor(() =>
        expect(
          calls.find((c) => c.path === "/time-settings" && c.method === "PUT")?.body,
        ).toMatchObject({ quickReportsPerMonth: 3 }),
      );
    });
  },
);
