import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { addDays, todayIn } from "@/features/time-management/components/display";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// TM-D9/TM-D104 — cuti: sisa tahun lalu s.d. 31 Maret, pengajuan ulang yang ditolak, hak cuti karyawan keluar.

type Role = Omit<ReturnType<typeof me>, "grants"> & {
  grants: { permission: string; expiresAt: string | null }[];
};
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

const summary = (year: number, balance: number) => ({
  year,
  granted: 12,
  adjusted: 0,
  used: 12 - balance,
  held: 0,
  collective: 0,
  expired: 0,
  settled: 0,
  balance,
});

const rejected = {
  id: "22222222-2222-4222-8222-222222222222",
  employee: { id: "emp-1", fullName: "Agus Pratama", employeeNumber: "ACP-1" },
  type: { id: annual.id, code: "CT", name: "Cuti Tahunan", category: "ANNUAL" },
  startDate: "2026-10-12",
  endDate: "2026-10-13",
  workDates: ["2026-10-12", "2026-10-13"],
  days: 2,
  annualDays: 2,
  reason: "Acara keluarga di kampung",
  attachmentUrl: null,
  status: "REJECTED",
  createdAt: "2026-10-05T03:00:00.000Z",
  decidedAt: "2026-10-06T03:00:00.000Z",
  approval: null,
  canCancel: false,
  rejectionNote: "Kapal sedang sandar, tim kurang orang",
  resubmittedFrom: null,
  resubmitUntil: "2027-04-06",
  canResubmit: true,
};

const exitRow = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  employee: { id: `emp-${id}`, fullName: name, employeeNumber: `ACP-${id}` },
  companyId: "co-acp",
  exitDate: "2026-10-15",
  exitReason: "RESIGNATION",
  year: 2026,
  remainingDays: 4,
  debtDays: 0,
  pendingDays: 0,
  formula: "SIX_DAY",
  divisor: 25,
  status: "OPEN",
  note: null,
  decidedAt: null,
  dailyWage: null,
  payAmount: null,
  debtAmount: null,
  wageMissing: false,
  ...extra,
});

function mockFetch(
  role: Role,
  opts: {
    preview?: Record<string, unknown>;
    exits?: unknown[];
    approval?: { canDecide: boolean; canOverride: boolean };
    types?: unknown[];
    /** Jumlah POST /leave-requests pertama yang gagal jaringan (uji retry kunci idempotensi). */
    failPosts?: number;
  } = {},
): Call[] {
  const calls: Call[] = [];
  let failLeft = opts.failPosts ?? 0;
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
            balances: [summary(2025, 3), summary(2026, 8)],
            carryUntil: "2026-03-31",
            expiresOn: "2027-03-31",
            ledger: [],
            requests: [rejected],
          },
        });
      if (path === "/leave-reports/me")
        return json(200, { data: { quota: { month: "2026-12", limit: 2, used: 0 }, reports: [] } });
      if (path === "/leave-types") return json(200, { data: opts.types ?? [annual] });
      if (path === "/leave/preview")
        return json(200, {
          data: {
            dates: [body.startDate],
            days: 1,
            annualDays: 1,
            charges: [{ year: 2026, days: 1 }],
            balances: [{ year: 2026, balance: 7 }],
            documentRequired: false,
            conflicts: [],
            expiredYear: null,
            ...opts.preview,
          },
        });
      if (path === "/leave-requests" && method === "POST" && failLeft-- > 0)
        throw new TypeError("network");
      if (path === "/leave-requests" && method === "POST")
        return json(201, {
          data: {
            ...rejected,
            id: "33333333-3333-4333-8333-333333333333",
            status: "PENDING",
            startDate: body.startDate,
            endDate: body.endDate,
            rejectionNote: null,
            resubmittedFrom: { ...rejected, rejectionNote: rejected.rejectionNote },
            resubmitUntil: null,
            canResubmit: false,
          },
        });
      if (path === "/leave-requests")
        return json(200, {
          data: [
            {
              ...rejected,
              id: "44444444-4444-4444-8444-444444444444",
              status: "PENDING",
              startDate: "2026-11-02",
              endDate: "2026-11-03",
              rejectionNote: null,
              resubmittedFrom: {
                id: rejected.id,
                startDate: rejected.startDate,
                endDate: rejected.endDate,
                rejectionNote: rejected.rejectionNote,
              },
              resubmitUntil: null,
              canResubmit: false,
              approval: opts.approval
                ? {
                    id: "55555555-5555-4555-8555-555555555555",
                    subjectType: "LEAVE",
                    subjectId: "44444444-4444-4444-8444-444444444444",
                    status: "PENDING",
                    createdAt: "2026-10-30T03:00:00.000Z",
                    decidedAt: null,
                    steps: [],
                    ...opts.approval,
                  }
                : null,
            },
          ],
        });
      if (/^\/approvals\/[^/]+\/decision$/.test(path))
        return json(200, { data: { requestId: path.split("/")[2], status: "APPROVED" } });
      if (path === "/leave-exit-settlements") return json(200, { data: opts.exits ?? [] });
      if (/^\/leave-exit-settlements\/[^/]+\/(paid|recalculate)$/.test(path)) {
        const id = path.split("/")[2];
        const row = (opts.exits as { id: string }[]).find((r) => r.id === id);
        return json(200, {
          data: { ...row, status: path.endsWith("/paid") ? "PAID" : "OPEN" },
        });
      }
      if (path === "/leave-balances") return json(200, { data: [] });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

// Pemilih dua langkah (TM-D77): kelompok dengan satu jenis langsung ke "Sebelum mulai".
async function pickAnnual(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("button", { name: /Cuti tahunan/ }));
  await user.click(within(dialog).getByRole("button", { name: "Lanjut isi" }));
}

const sick = {
  ...annual,
  id: "77777777-7777-4777-8777-777777777777",
  code: "SK",
  name: "Sakit",
  category: "SICK",
  documentLabel: "Surat dokter",
  sortOrder: 1,
};

const employee = (): Role => me("EMPLOYEE", false, "emp-1");
const withCost = (role: Role): Role => ({
  ...role,
  grants: [{ permission: "labor.cost.read", expiresAt: null }],
});

// Halaman dimuat malas; pemilih tanggal (react-day-picker) membuat muat pertama lebih lama dari batas findBy.
beforeAll(async () => {
  await import("@/features/time-management/pages/leave-page");
  await import("@/features/time-management/pages/leave-admin-pages");
}, 60_000);

beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
});
afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!FEATURES.timeManagement)("Time Management › Cuti (TM-D9)", () => {
  it("TM-D104: saldo berlaku s.d. 31 Mar tahun depan; sisa tahun lalu tidak tampil setelah 31 Mar", async () => {
    mockFetch(employee());
    renderAt("/time/cuti");
    expect(await screen.findByText("Saldo cuti 2026")).toBeInTheDocument();
    expect(screen.getByText(/Berlaku s\.d\. 31 Mar 2027/)).toBeInTheDocument();
    expect(screen.queryByText("Sisa 2025")).not.toBeInTheDocument();
  });

  it("pengajuan ditolak menampilkan alasan; Ajukan ulang mengisi form & mengirim resubmitOfId", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee());
    renderAt("/time/cuti");
    expect(
      await screen.findByText(/Alasan penolakan: Kapal sedang sandar, tim kurang orang/),
    ).toBeInTheDocument();
    expect(screen.getByText(/s\.d\. 06 Apr 2027/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ajukan ulang" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Ajukan ulang pengajuan yang ditolak")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Alasan")).toHaveValue("Acara keluarga di kampung");
    const tomorrow = addDays(todayIn(), 1);
    // Tanggal memakai pemilih rentang bersama (bukan input native); mulai terisi besok.
    const start = within(dialog).getByRole("button", { name: /Mulai/ });
    expect(start).toHaveTextContent(String(Number(tomorrow.slice(8))));
    expect(within(dialog).getByRole("button", { name: /Selesai/ })).toBeInTheDocument();

    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() =>
      expect(
        calls.find((c) => c.path === "/leave-requests" && c.method === "POST")?.body,
      ).toMatchObject({
        leaveTypeId: annual.id,
        startDate: tomorrow,
        endDate: tomorrow,
        reason: "Acara keluarga di kampung",
        resubmitOfId: rejected.id,
      }),
    );
  });

  it("pratinjau dengan saldo hangus menampilkan pesan & tombol Kirim nonaktif", async () => {
    const user = userEvent.setup();
    mockFetch(employee(), { preview: { expiredYear: 2025 } });
    renderAt("/time/cuti");
    await screen.findByText("Saldo cuti 2026");
    await user.click(screen.getByRole("button", { name: /Ajukan$/ }));
    const dialog = await screen.findByRole("dialog");
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    expect(await within(dialog).findByText(/Saldo cuti 2025 sudah hangus/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" })).toBeDisabled();
  });

  it("TM-D50: saldo tidak cukup menampilkan Alert & tombol Kirim nonaktif", async () => {
    const user = userEvent.setup();
    mockFetch(employee(), {
      preview: { shortfallDays: 1, balances: [{ year: 2026, balance: -2 }] },
    });
    renderAt("/time/cuti");
    await screen.findByText("Saldo cuti 2026");
    await user.click(screen.getByRole("button", { name: /Ajukan$/ }));
    const dialog = await screen.findByRole("dialog");
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    expect(
      await within(dialog).findByText(
        /Saldo cuti tahunan 2026 tidak cukup: sisa -2 hari \(hutang\)/,
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" })).toBeDisabled();
  });

  it("TM-D77: Idempotency-Key terkirim, sama saat retry setelah galat jaringan, bukan di body", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(employee(), { failPosts: 1 });
    renderAt("/time/cuti");
    await screen.findByText("Saldo cuti 2026");
    await user.click(screen.getByRole("button", { name: /Ajukan$/ }));
    const dialog = await screen.findByRole("dialog");
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() =>
      expect(calls.filter((c) => c.path === "/leave-requests" && c.method === "POST")).toHaveLength(
        2,
      ),
    );
    const posts = calls.filter((c) => c.path === "/leave-requests" && c.method === "POST");
    const key = posts[0]?.headers.get("Idempotency-Key");
    expect(key).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(posts[1]?.headers.get("Idempotency-Key")).toBe(key);
    expect(posts[1]?.body).not.toHaveProperty("idempotencyKey");
  });

  it("TM-D77: mulai hari ini + Sakit menampilkan tautan Lapor cepat yang membuka dialog laporan", async () => {
    const user = userEvent.setup();
    mockFetch(employee(), { types: [annual, sick] });
    renderAt("/time/cuti");
    await screen.findByText("Saldo cuti 2026");
    await user.click(screen.getByRole("button", { name: /Ajukan$/ }));
    let dialog = await screen.findByRole("dialog");
    // Desktop: dua kolom; kelompok Sakit berisi satu jenis → langsung "Sebelum mulai".
    await user.click(within(dialog).getByRole("button", { name: /Sakit/ }));
    expect(within(dialog).getByText(/Yang perlu disiapkan/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Lanjut isi" }));
    expect(within(dialog).queryByText(/Sedang sakit hari ini/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Mulai/ }));
    // Sel hari ini pada kalender (react-day-picker menandai `data-today`).
    await waitFor(() => expect(document.querySelector("[data-today] button")).not.toBeNull());
    await user.click(document.querySelector("[data-today] button") as HTMLElement);
    await user.click(
      await within(dialog).findByRole("button", {
        name: /Sedang sakit hari ini\? Pakai Lapor cepat/,
      }),
    );
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Saya tidak masuk")).toBeInTheDocument();
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Persetujuan Cuti (TM-D9)", () => {
  it("pengajuan ulang diberi badge & alasan penolakan sebelumnya", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"));
    renderAt("/time/persetujuan-cuti");
    const row = (await screen.findByText("Agus Pratama")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Pengajuan ulang")).toBeInTheDocument();
    expect(
      within(row).getByText(/Sebelumnya ditolak: Kapal sedang sandar, tim kurang orang/),
    ).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Detail" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Pengajuan ulang")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Sebelumnya ditolak: Kapal sedang sandar, tim kurang orang/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Pengajuan ulang dari/)).toBeInTheDocument();
    // Panel samping: judul, badge status dari peta tunggal, dan tanpa tombol keputusan.
    expect(within(dialog).getByText("Detail pengajuan")).toBeInTheDocument();
    expect(within(dialog).getByText("Menunggu persetujuan")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Setujui" })).toBeNull();
  });

  it("Tolak di panel samping membuka Dialog catatan wajib; Setujui langsung memanggil API", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), { approval: { canDecide: true, canOverride: false } });
    renderAt("/time/persetujuan-cuti");
    const row = (await screen.findByText("Agus Pratama")).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Detail" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Tolak" }));
    const note = await screen.findByLabelText("Catatan keputusan");
    const dialog = note.closest('[role="dialog"]') as HTMLElement;
    await user.click(within(dialog).getByRole("button", { name: "Tolak" }));
    expect(calls.some((c) => c.path.endsWith("/decision"))).toBe(false);
    await user.type(note, "Tim kurang orang");
    await user.click(within(dialog).getByRole("button", { name: "Tolak" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/decision"))?.body).toMatchObject({
        decision: "REJECTED",
        note: "Tim kurang orang",
      }),
    );
    await user.click(within(sheet).getByRole("button", { name: "Setujui" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path.endsWith("/decision")).at(-1)?.body).toMatchObject({
        decision: "APPROVED",
      }),
    );
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Saldo Cuti › Karyawan keluar", () => {
  it("HR tanpa grant Biaya: kolom rupiah tersembunyi; Tandai diproses memanggil endpoint paid", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), {
      exits: [
        exitRow("1", "Budi Santoso"),
        exitRow("2", "Citra Lestari", {
          status: "PAID",
          debtDays: 2,
          remainingDays: 0,
          formula: "FIVE_DAY",
          divisor: 21,
        }),
      ],
    });
    renderAt("/time/saldo-cuti");
    await user.click(await screen.findByRole("tab", { name: "Karyawan keluar" }));
    const budi = (await screen.findByText("Budi Santoso")).closest("tr") as HTMLElement;
    expect(within(budi).getByText("Mengundurkan diri")).toBeInTheDocument();
    expect(within(budi).getByText("÷25")).toBeInTheDocument();
    expect(within(budi).getByText("Belum diproses payroll")).toBeInTheDocument();
    const citra = screen.getByText("Citra Lestari").closest("tr") as HTMLElement;
    expect(within(citra).getByText("÷21")).toBeInTheDocument();
    expect(within(citra).queryByRole("button", { name: /Tandai diproses/ })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Rupiah" })).not.toBeInTheDocument();

    await user.click(within(budi).getByRole("button", { name: /Tandai diproses/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Catatan (opsional)"), "Payroll Oktober");
    await user.click(within(dialog).getByRole("button", { name: "Tandai diproses" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/leave-exit-settlements/1/paid")?.body).toEqual({
        note: "Payroll Oktober",
      }),
    );
  });

  it("HR ber-grant Biaya melihat upah harian & rupiah; upah kosong diberi tanda", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(withCost(me("HR_ADMIN")), {
      exits: [
        exitRow("1", "Budi Santoso", { dailyWage: 288_000, payAmount: 1_152_000 }),
        exitRow("2", "Citra Lestari", { wageMissing: true }),
      ],
    });
    renderAt("/time/saldo-cuti");
    await user.click(await screen.findByRole("tab", { name: "Karyawan keluar" }));
    const budi = (await screen.findByText("Budi Santoso")).closest("tr") as HTMLElement;
    expect(screen.getByRole("columnheader", { name: "Rupiah" })).toBeInTheDocument();
    expect(within(budi).getByText(/288\.000/)).toBeInTheDocument();
    expect(within(budi).getByText(/1\.152\.000/)).toBeInTheDocument();
    const citra = screen.getByText("Citra Lestari").closest("tr") as HTMLElement;
    expect(within(citra).getByText("upah grade belum diisi")).toBeInTheDocument();

    await user.click(within(citra).getByRole("button", { name: /Hitung ulang/ }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.method === "POST" && c.path === "/leave-exit-settlements/2/recalculate",
        ),
      ).toBe(true),
    );
  });
});
