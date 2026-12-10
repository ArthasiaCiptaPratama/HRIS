import { DEFAULT_TIME_SETTINGS } from "@hris/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { addDays, todayIn } from "@/features/time-management/components/display";
import { draftErrorMessage } from "@/features/time-management/components/leave-drafts";
import { ApiError } from "@/lib/api-client";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
vi.mock("@/features/time-management/capture", async (orig) => ({
  ...(await orig<typeof import("@/features/time-management/capture")>()),
  compressSelfie: async () => new Blob(["jpg"], { type: "image/jpeg" }),
}));
const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock("sonner", async (orig) => ({
  ...(await orig<typeof import("sonner")>()),
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

// TM-D81/D82/D84 — draf pengajuan (simpan, autosave, lanjutkan, kirim) dan "Ajukan mirip ini".

type Call = {
  method: string;
  path: string;
  body: Record<string, unknown> & { endDate?: string; attachmentPath?: string };
  headers: Headers;
};
type Draft = {
  id: string;
  leaveTypeId: string | null;
  startDate: string | null;
  endDate: string | null;
  reason: string | null;
  attachmentPath: string | null;
  resubmitOfId: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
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
const sick = {
  ...annual,
  id: "77777777-7777-4777-8777-777777777777",
  code: "SK",
  name: "Sakit",
  category: "SICK",
  sortOrder: 1,
  requiresLocationPhoto: true,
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
const approved = {
  id: "22222222-2222-4222-8222-222222222222",
  employee: { id: "emp-1", fullName: "Agus Pratama", employeeNumber: "ACP-1" },
  type: { id: annual.id, code: "CT", name: "Cuti Tahunan", category: "ANNUAL" },
  startDate: "2026-10-12",
  endDate: "2026-10-13",
  workDates: ["2026-10-12", "2026-10-13"],
  days: 2,
  annualDays: 2,
  reason: "Acara keluarga di kampung",
  attachmentUrl: "https://files.example.test/lampiran-lama",
  status: "APPROVED",
  createdAt: "2026-10-05T03:00:00.000Z",
  decidedAt: "2026-10-06T03:00:00.000Z",
  approval: null,
  canCancel: false,
  rejectionNote: null,
  resubmittedFrom: null,
  resubmitUntil: null,
  canResubmit: false,
};

const D1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const tomorrow = () => addDays(todayIn(), 1);
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: D1,
  leaveTypeId: annual.id,
  startDate: tomorrow(),
  endDate: addDays(tomorrow(), 1),
  reason: "Liburan keluarga",
  attachmentPath: "t/leave/emp-1/dokumen.pdf",
  resubmitOfId: null,
  expiresAt: "2099-01-01T00:00:00.000Z",
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  ...extra,
});

interface Opts {
  drafts?: Draft[];
  types?: unknown[];
  switchOn?: boolean;
  /** Respons galat per "METHOD path" (status + body error). */
  fail?: Record<string, { status: number; error: Record<string, unknown> }>;
  requests?: unknown[];
}

function mockFetch(opts: Opts = {}): Call[] {
  const calls: Call[] = [];
  const drafts = [...(opts.drafts ?? [])];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body, headers: new Headers(init?.headers) });
      const json = (status: number, payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      const failure = opts.fail?.[`${method} ${path}`];
      if (failure)
        return json(failure.status, {
          error: { code: "BUSINESS_RULE_VIOLATION", requestId: "r", ...failure.error },
        });
      const now = new Date().toISOString();
      if (path === "/me") return json(200, { data: me("EMPLOYEE", false, "emp-1") });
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
      if (path === "/time-settings")
        return json(200, {
          data: { ...DEFAULT_TIME_SETTINGS, leaveLocationPhotoRequired: opts.switchOn ?? false },
        });
      if (path === "/leave/me")
        return json(200, {
          data: {
            year: 2026,
            balances: [summary(2026, 8)],
            carryUntil: null,
            expiresOn: "2026-12-31",
            ledger: [],
            requests: opts.requests ?? [approved],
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
            shortfallDays: 0,
          },
        });
      if (path === "/leave/location-photo-upload")
        return json(200, {
          data: {
            bucket: "leave-location-photos",
            path: "t/leave-location/emp-1/abc.jpg",
            token: "tok",
            signedUrl: "https://signed.example.test/u",
            maxBytes: 1_000_000,
          },
        });
      if (path === "/leave-drafts" && method === "POST") {
        const made = { ...draft(), ...body, id: D1, updatedAt: now };
        drafts.push(made);
        return json(201, { data: made });
      }
      if (path === "/leave-drafts") return json(200, { data: drafts });
      const dm = path.match(/^\/leave-drafts\/([^/]+)(\/submit)?$/);
      if (dm?.[2] && method === "POST") {
        drafts.splice(0, drafts.length);
        return json(200, { data: { ...approved, id: "33333333-3333-4333-8333-333333333333" } });
      }
      if (dm && method === "PUT") return json(200, { data: { ...draft(), ...body, id: dm[1] } });
      if (dm && method === "DELETE") {
        drafts.splice(0, drafts.length);
        return json(200, { data: { id: dm[1] } });
      }
      if (path === "/leave-requests" && method === "POST")
        return json(201, { data: { ...approved, id: "44444444-4444-4444-8444-444444444444" } });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

function stubDevices() {
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
      enumerateDevices: async () => [{ kind: "videoinput" }],
    },
    geolocation: {
      watchPosition: (ok: PositionCallback) => {
        ok({
          coords: { latitude: -2.5, longitude: 118.1, accuracy: 8, altitude: null },
          timestamp: Date.now(),
        } as GeolocationPosition);
        return 1;
      },
      clearWatch: vi.fn(),
    },
  });
}

const posts = (calls: Call[], path: string, method = "POST") =>
  calls.filter((c) => c.path === path && c.method === method);

// Ada dua tombol "Tutup": X bawaan dialog dan tombol footer (muncul setelah draf ada).
const footerClose = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("button", { name: "Tutup" })
    .find(
      (b) => !b.hasAttribute("data-slot") || b.getAttribute("data-slot") !== "dialog-close",
    ) as HTMLElement;

async function openNew(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText("Saldo cuti 2026");
  await user.click(screen.getByRole("button", { name: /Ajukan$/ }));
  return screen.findByRole("dialog");
}
async function pickAnnual(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("button", { name: /Cuti tahunan/ }));
  await user.click(within(dialog).getByRole("button", { name: "Lanjut isi" }));
}
async function resume(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Lanjutkan" }));
  return screen.findByRole("dialog");
}

beforeAll(async () => {
  await import("@/features/time-management/pages/leave-page");
}, 60_000);
beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
  toastError.mockClear();
  toastSuccess.mockClear();
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("pesan galat draf", () => {
  const rule = (message: string, details?: unknown[]) =>
    new ApiError(422, "BUSINESS_RULE_VIOLATION", message, "r", details);

  it("batas draf, draf belum lengkap (nama field), details kosong/tak dikenal", () => {
    expect(draftErrorMessage(rule("x", [{ reason: "LEAVE_DRAFT_LIMIT" }]))).toBe(
      "Maksimal 10 draf. Hapus salah satu dulu.",
    );
    expect(
      draftErrorMessage(
        rule("x", [{ reason: "LEAVE_DRAFT_INCOMPLETE", fields: ["leaveTypeId", "reason"] }]),
      ),
    ).toBe("Draf belum lengkap: jenis, alasan.");
    for (const details of [undefined, [], [{ reason: "LEAVE_DRAFT_INCOMPLETE" }], [null], [{}]]) {
      const msg = draftErrorMessage(rule("Draf belum lengkap. Lengkapi lalu kirim lagi.", details));
      expect(msg).toBe(
        details?.some((d) => d && (d as { reason?: string }).reason)
          ? "Draf belum lengkap, periksa isian."
          : "Draf belum lengkap. Lengkapi lalu kirim lagi.",
      );
    }
    expect(
      draftErrorMessage(rule("x", [{ reason: "LEAVE_DRAFT_INCOMPLETE", fields: ["aneh"] }])),
    ).toBe("Draf belum lengkap, periksa isian.");
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Draf pengajuan (TM-D81)", () => {
  it("Simpan draf membuat draf (POST seluruh field), lalu tampil status tersimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch();
    renderAt("/time/cuti");
    const dialog = await openNew(user);
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    await user.click(within(dialog).getByRole("button", { name: "Simpan draf" }));
    await waitFor(() => expect(posts(calls, "/leave-drafts")).toHaveLength(1));
    expect(posts(calls, "/leave-drafts")[0]?.body).toEqual({
      leaveTypeId: annual.id,
      startDate: tomorrow(),
      endDate: tomorrow(),
      reason: "Liburan keluarga",
      attachmentPath: null,
      resubmitOfId: null,
    });
    expect(await within(dialog).findByText(/Tersimpan sebagai draf/)).toBeInTheDocument();
    expect(footerClose(dialog)).toBeInTheDocument();
  });

  it("membuka dialog tidak membuat draf; tutup dialog kosong tanpa konfirmasi", async () => {
    const user = userEvent.setup();
    const calls = mockFetch();
    renderAt("/time/cuti");
    const dialog = await openNew(user);
    await user.click(within(dialog).getByRole("button", { name: "Batal" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.some((c) => c.path === "/leave-drafts" && c.method !== "GET")).toBe(false);
  });

  it("tutup dialog berisi: konfirmasi 'Simpan sebagai draf?' → Buang tidak menyimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch();
    renderAt("/time/cuti");
    const dialog = await openNew(user);
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    await user.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(await within(dialog).findByText("Simpan sebagai draf?")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Buang" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.some((c) => c.path === "/leave-drafts" && c.method === "POST")).toBe(false);
  });

  it("tutup dialog berisi: 'Ya, simpan draf' membuat draf lalu menutup", async () => {
    const user = userEvent.setup();
    const calls = mockFetch();
    renderAt("/time/cuti");
    const dialog = await openNew(user);
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    await user.click(within(dialog).getByRole("button", { name: "Batal" }));
    await user.click(await within(dialog).findByRole("button", { name: "Ya, simpan draf" }));
    await waitFor(() => expect(posts(calls, "/leave-drafts")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("setelah draf ada, perubahan disimpan otomatis (PUT seluruh isi, lampiran dari DTO ikut)", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({ drafts: [draft()] });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    const reason = within(dialog).getByLabelText("Alasan");
    expect(reason).toHaveValue("Liburan keluarga");
    expect(within(dialog).getByText(/Lampiran tersimpan/)).toBeInTheDocument();
    // Dibuka tanpa perubahan: tidak ada PUT.
    expect(posts(calls, `/leave-drafts/${D1}`, "PUT")).toHaveLength(0);
    await user.type(reason, " lagi");
    expect(await within(dialog).findByText("Belum tersimpan")).toBeInTheDocument();
    await waitFor(() => expect(posts(calls, `/leave-drafts/${D1}`, "PUT")).toHaveLength(1), {
      timeout: 5000,
    });
    expect(posts(calls, `/leave-drafts/${D1}`, "PUT")[0]?.body).toEqual({
      leaveTypeId: annual.id,
      startDate: tomorrow(),
      endDate: addDays(tomorrow(), 1),
      reason: "Liburan keluarga lagi",
      attachmentPath: "t/leave/emp-1/dokumen.pdf",
      resubmitOfId: null,
    });
    expect(await within(dialog).findByText(/Tersimpan sebagai draf/)).toBeInTheDocument();
  }, 15_000);

  it("Hapus lampiran tersimpan mengirim attachmentPath null pada simpanan berikutnya", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({ drafts: [draft()] });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    await user.click(within(dialog).getByRole("button", { name: "Hapus lampiran" }));
    expect(within(dialog).queryByText(/Lampiran tersimpan/)).not.toBeInTheDocument();
    await user.click(footerClose(dialog));
    await waitFor(() => expect(posts(calls, `/leave-drafts/${D1}`, "PUT")).toHaveLength(1));
    expect(posts(calls, `/leave-drafts/${D1}`, "PUT")[0]?.body).toMatchObject({
      attachmentPath: null,
    });
  });

  it("lanjutkan & kirim: simpan (PUT) dulu, lalu submit draf dengan Idempotency-Key dan body kosong", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({ drafts: [draft()] });
    renderAt("/time/cuti");
    expect(await screen.findByText(/Draf: Cuti Tahunan/)).toBeInTheDocument();
    expect(screen.getByText("1/10 draf")).toBeInTheDocument();
    const dialog = await resume(user);
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(posts(calls, `/leave-drafts/${D1}/submit`)).toHaveLength(1));
    const order = calls.map((c) => `${c.method} ${c.path}`);
    expect(order.indexOf(`PUT /leave-drafts/${D1}`)).toBeLessThan(
      order.indexOf(`POST /leave-drafts/${D1}/submit`),
    );
    const submit = posts(calls, `/leave-drafts/${D1}/submit`)[0];
    expect(submit?.body).toEqual({});
    expect(submit?.headers.get("Idempotency-Key")).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(posts(calls, "/leave-requests")).toHaveLength(0);
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Pengajuan dikirim ke Atasan & HR."),
    );
  });

  it("simpan gagal saat kirim: pengajuan TIDAK dikirim dan galat ditampilkan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({
      drafts: [draft()],
      fail: {
        [`PUT /leave-drafts/${D1}`]: { status: 422, error: { message: "Tanggal tidak valid." } },
      },
    });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Pengajuan belum dikirim: Tanggal tidak valid."),
    );
    expect(posts(calls, `/leave-drafts/${D1}/submit`)).toHaveLength(0);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("422 saat kirim: galat berbahasa Indonesia, dialog & draf tetap ada", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({
      drafts: [draft()],
      fail: {
        [`POST /leave-drafts/${D1}/submit`]: {
          status: 422,
          error: {
            message: "Saldo cuti tahunan tidak cukup.",
            details: [{ reason: "ANNUAL_BALANCE_INSUFFICIENT" }],
          },
        },
      },
    });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Saldo cuti tahunan tidak cukup."));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("LEAVE_DRAFT_INCOMPLETE dari server menyebut field yang kurang", async () => {
    const user = userEvent.setup();
    mockFetch({
      drafts: [draft()],
      fail: {
        [`POST /leave-drafts/${D1}/submit`]: {
          status: 422,
          error: {
            message: "Draf belum lengkap. Lengkapi lalu kirim lagi.",
            details: [{ reason: "LEAVE_DRAFT_INCOMPLETE", fields: ["reason"] }],
          },
        },
      },
    });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Draf belum lengkap: alasan."));
  });

  it("foto lokasi wajib saat masa cuti: Kirim menunggu foto; foto ikut body submit draf", async () => {
    const user = userEvent.setup();
    stubDevices();
    const today = todayIn();
    const calls = mockFetch({
      drafts: [
        draft({ leaveTypeId: sick.id, startDate: today, endDate: today, attachmentPath: null }),
      ],
      types: [annual, sick],
      switchOn: true,
    });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await within(dialog).findByRole("button", { name: "Ambil foto lokasi" });
    expect(send).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Ambil foto lokasi" }));
    await user.click(await within(dialog).findByRole("button", { name: "Ambil foto" }));
    await within(dialog).findByAltText("Foto lokasi yang diambil");
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(posts(calls, `/leave-drafts/${D1}/submit`)).toHaveLength(1));
    expect(posts(calls, `/leave-drafts/${D1}/submit`)[0]?.body).toMatchObject({
      locationPhoto: { photoPath: "t/leave-location/emp-1/abc.jpg", accuracyM: 8 },
    });
    // Foto lokasi tidak pernah masuk simpanan draf.
    for (const c of calls.filter((x) => x.path === `/leave-drafts/${D1}` && x.method === "PUT"))
      expect(c.body).not.toHaveProperty("locationPhoto");
  });

  it("draf basi (tanggal lewat) dan jenis nonaktif ditandai; lanjutkan jenis nonaktif mulai dari pemilih", async () => {
    const user = userEvent.setup();
    mockFetch({
      drafts: [
        draft({
          leaveTypeId: sick.id,
          startDate: addDays(todayIn(), -3),
          endDate: addDays(todayIn(), -2),
        }),
      ],
      types: [annual, { ...sick, isActive: false }],
    });
    renderAt("/time/cuti");
    expect(await screen.findByText("Tanggal sudah lewat, pilih ulang.")).toBeInTheDocument();
    expect(screen.getByText("Jenis tidak aktif lagi, pilih jenis lain.")).toBeInTheDocument();
    expect(screen.getByText(/Draf: Belum pilih jenis/)).toBeInTheDocument();
    const dialog = await resume(user);
    expect(
      await within(dialog).findByText("Jenis tidak aktif lagi, pilih jenis lain."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Cuti tahunan/ })).toBeInTheDocument();
  });

  it("draf tanpa jenis/tanggal: kartu menampilkan teks cadangan", async () => {
    mockFetch({
      drafts: [draft({ leaveTypeId: null, startDate: null, endDate: null, reason: null })],
    });
    renderAt("/time/cuti");
    expect(
      await screen.findByText("Draf: Belum pilih jenis · Tanggal belum diisi"),
    ).toBeInTheDocument();
  });

  it("tanggal mulai draf sudah lewat: Kirim diblokir sampai dipilih ulang", async () => {
    const user = userEvent.setup();
    mockFetch({
      drafts: [draft({ startDate: addDays(todayIn(), -3), endDate: addDays(todayIn(), -2) })],
    });
    renderAt("/time/cuti");
    const dialog = await resume(user);
    expect(
      await within(dialog).findAllByText("Tanggal sudah lewat, pilih ulang."),
    ).not.toHaveLength(0);
    expect(within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" })).toBeDisabled();
  });

  it("Hapus draf meminta konfirmasi lalu memanggil DELETE", async () => {
    const user = userEvent.setup();
    const calls = mockFetch({ drafts: [draft()] });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: /Hapus draf Cuti Tahunan/ }));
    expect(screen.getByText("Hapus draf ini?")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Ya, hapus" }));
    await waitFor(() => expect(posts(calls, `/leave-drafts/${D1}`, "DELETE")).toHaveLength(1));
  });

  it("batas 10 draf: pesan jelas dan dialog tetap terbuka", async () => {
    const user = userEvent.setup();
    mockFetch({
      fail: {
        "POST /leave-drafts": {
          status: 422,
          error: { message: "x", details: [{ reason: "LEAVE_DRAFT_LIMIT" }] },
        },
      },
    });
    renderAt("/time/cuti");
    const dialog = await openNew(user);
    await pickAnnual(user, dialog);
    await user.type(within(dialog).getByLabelText("Alasan"), "Liburan keluarga");
    await user.click(within(dialog).getByRole("button", { name: "Simpan draf" }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Maksimal 10 draf. Hapus salah satu dulu."),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("gagal memuat draf tidak merusak halaman", async () => {
    mockFetch({ fail: { "GET /leave-drafts": { status: 500, error: { message: "x" } } } });
    renderAt("/time/cuti");
    expect(await screen.findByText("Saldo cuti 2026")).toBeInTheDocument();
    expect(screen.queryByText("Draf saya")).not.toBeInTheDocument();
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Ajukan mirip ini (TM-D84)", () => {
  it("jenis + alasan terisi, tanggal besok, petunjuk 'Sebelumnya N hari'; lampiran tidak ikut", async () => {
    const user = userEvent.setup();
    const calls = mockFetch();
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: "Ajukan mirip ini" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Alasan")).toHaveValue("Acara keluarga di kampung");
    expect(within(dialog).getByText("Sebelumnya 2 hari.")).toBeInTheDocument();
    expect(within(dialog).queryByText(/Lampiran tersimpan/)).not.toBeInTheDocument();
    const send = within(dialog).getByRole("button", { name: "Kirim ke Atasan & HR" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(posts(calls, "/leave-requests")).toHaveLength(1));
    const body = posts(calls, "/leave-requests")[0]?.body;
    expect(body).toMatchObject({
      leaveTypeId: annual.id,
      startDate: tomorrow(),
      endDate: tomorrow(),
      reason: "Acara keluarga di kampung",
    });
    expect(body).not.toHaveProperty("resubmitOfId");
    expect(body?.attachmentPath).toBeUndefined();
  });
});
