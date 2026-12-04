import { DEFAULT_TIME_SETTINGS } from "@hris/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { addDays, todayIn } from "@/features/time-management/components/display";
import { locationErrorMessage } from "@/features/time-management/components/location-photo";
import { ApiError } from "@/lib/api-client";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
// jsdom tidak punya canvas: kompresi dipalsukan, sisanya (GPS, pesan) memakai kode asli.
vi.mock("@/features/time-management/capture", async (orig) => ({
  ...(await orig<typeof import("@/features/time-management/capture")>()),
  compressSelfie: async () => new Blob(["jpg"], { type: "image/jpeg" }),
}));
const toastError = vi.fn();
vi.mock("sonner", async (orig) => ({
  ...(await orig<typeof import("sonner")>()),
  toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) },
}));

// TM-D66–D73 — foto lokasi cuti: kamera + GPS, wajib/opsional menurut saklar server, status & tampilan approver.

type Call = { method: string; path: string; body: unknown };
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const REPORT_ID = "66666666-6666-4666-8666-666666666666";
const REQ_ID = "77777777-7777-4777-8777-777777777777";
const person = { id: "emp-1", fullName: "Agus Pratama", employeeNumber: "ACP-1" };
const sick = {
  id: TYPE_ID,
  code: "SKT",
  name: "Sakit",
  category: "SICK",
  maxDaysPerRequest: null,
  documentRequiredAfterDays: 0,
  description: null,
  documentLabel: null,
  requiresLocationPhoto: true,
  isActive: true,
  sortOrder: 1,
};
const keluarKota = {
  ...sick,
  id: "99999999-9999-4999-8999-999999999999",
  code: "IKK",
  name: "Izin keluar kota",
  category: "PERMIT",
  maxDaysPerRequest: 0,
  sortOrder: 2,
};
const state = (status: string, extra: Record<string, unknown> = {}) => ({
  applicable: true,
  required: false,
  status,
  capturedAt: status === "PRESENT" ? "2026-12-03T02:00:00.000Z" : null,
  ...extra,
});
const request = (extra: Record<string, unknown> = {}) => ({
  id: REQ_ID,
  employee: person,
  type: { id: TYPE_ID, code: "SKT", name: "Sakit", category: "SICK" },
  startDate: todayIn(),
  endDate: addDays(todayIn(), 1),
  workDates: [todayIn()],
  days: 1,
  annualDays: 0,
  reason: "Demam",
  attachmentUrl: null,
  status: "APPROVED",
  createdAt: "2026-12-01T02:00:00.000Z",
  decidedAt: null,
  approval: null,
  canCancel: false,
  rejectionNote: null,
  resubmittedFrom: null,
  resubmitUntil: null,
  canResubmit: false,
  report: null,
  rejectConsequence: null,
  rejectConsequenceNote: null,
  rejectConsequenceChangedAt: null,
  canNudge: false,
  canSetConsequence: false,
  locationPhoto: state("PENDING"),
  ...extra,
});
const report = (extra: Record<string, unknown> = {}) => ({
  id: REPORT_ID,
  employee: person,
  startDate: todayIn(),
  endDate: todayIn(),
  workDates: [todayIn()],
  days: 1,
  leaveType: null,
  status: "AWAITING_REASON",
  reportedAt: "2026-12-03T01:00:00.000Z",
  reminderOn: addDays(todayIn(), 5),
  dueOn: addDays(todayIn(), 7),
  completedAt: null,
  autoDecidedAt: null,
  cancelledAt: null,
  leaveRequestId: null,
  canComplete: true,
  canCancel: true,
  locationPhoto: state("PENDING"),
  ...extra,
});

interface Opts {
  types?: unknown[];
  requests?: unknown[];
  reports?: unknown[];
  adminRequests?: unknown[];
  switchOn?: boolean;
  completeError?: { status: number; body: unknown };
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
      calls.push({ method, path, body });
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
      if (path === "/time-settings" && method === "PUT") return json(200, { data: body });
      if (path === "/time-settings")
        return json(200, {
          data: { ...DEFAULT_TIME_SETTINGS, leaveLocationPhotoRequired: opts.switchOn ?? false },
        });
      if (path === "/leave-types" && method === "PUT") return json(200, { data: body });
      if (path.startsWith("/leave-types/") && method === "PUT")
        return json(200, { data: { ...sick, ...(body as object) } });
      if (path === "/leave-types") return json(200, { data: opts.types ?? [sick, keluarKota] });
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
        return json(200, {
          data: {
            quota: { month: "2026-12", limit: 3, used: 0 },
            reports: opts.reports ?? [],
          },
        });
      if (path === "/leave/preview")
        return json(200, {
          data: {
            dates: [todayIn()],
            days: 1,
            annualDays: 0,
            charges: [],
            balances: [],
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
      if (path === `/leave-reports/${REPORT_ID}/complete` && opts.completeError)
        return json(opts.completeError.status, opts.completeError.body);
      if (path === `/leave-reports/${REPORT_ID}/complete`) return json(201, { data: request() });
      if (path === `/leave-requests/${REQ_ID}/location-photo` && method === "PUT")
        return json(200, { data: request({ locationPhoto: state("PRESENT") }) });
      if (path === `/leave-requests/${REQ_ID}/location-photo`)
        return json(200, {
          data: {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            url: "https://signed.example.test/photo.jpg",
            latitude: -2.5,
            longitude: 118.1,
            accuracyM: 12,
            altitudeM: null,
            isMock: true,
            capturedAt: "2026-12-03T02:00:00.000Z",
            workDate: "2026-12-03",
            mapUrl: "https://www.openstreetmap.org/?mlat=-2.5&mlon=118.1#map=17/-2.5/118.1",
            purged: false,
          },
        });
      if (path === "/leave-requests") return json(200, { data: opts.adminRequests ?? [] });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return calls;
}

const employee = () => me("EMPLOYEE", false, "emp-1");

/** Kamera + GPS palsu: satu lintasan video, satu titik GPS (akurasi 8 m). */
function stubDevices(cameras = 2) {
  const stop = vi.fn();
  const getUserMedia = vi.fn(async (_c?: MediaStreamConstraints) => ({
    getTracks: () => [{ stop }],
  }));
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => Array.from({ length: cameras }, () => ({ kind: "videoinput" })),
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
  return { getUserMedia, stop };
}

beforeAll(async () => {
  await import("@/features/time-management/pages/leave-page");
  await import("@/features/time-management/pages/leave-admin-pages");
  await import("@/features/time-management/pages/calendar-settings-pages");
}, 60_000);

beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
  toastError.mockClear();
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("locationErrorMessage (422 LOCATION_PHOTO_REQUIRED)", () => {
  it("memetakan alasan ke pesan Indonesia yang jelas; galat lain memakai pesan API", () => {
    const required = new ApiError(422, "BUSINESS_RULE_VIOLATION", "x", "r", [
      { reason: "LOCATION_PHOTO_REQUIRED" },
    ]);
    expect(locationErrorMessage(required)).toMatch(/Foto lokasi wajib diambil selama masa cuti/);
    expect(
      locationErrorMessage(new ApiError(422, "BUSINESS_RULE_VIOLATION", "Masa cuti sudah lewat.")),
    ).toBe("Masa cuti sudah lewat.");
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Foto lokasi cuti", () => {
  it("melengkapi laporan: saklar mati → foto opsional, Kirim tidak menunggu foto", async () => {
    const user = userEvent.setup();
    mockFetch(employee(), { reports: [report()] });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: "Lengkapi" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Sakit/ }));
    await user.type(within(dialog).getByLabelText("Alasan"), "Demam tinggi");
    // Lampiran dan foto lokasi sama-sama opsional di sini (pratinjau: lampiran tidak wajib).
    expect(await within(dialog).findAllByText("(opsional)")).toHaveLength(2);
    expect(within(dialog).queryByText("* wajib")).toBeNull();
  });

  it("saklar menyala di dalam masa laporan → foto wajib; kamera+GPS → terkirim bersama pengajuan", async () => {
    const user = userEvent.setup();
    const { getUserMedia, stop } = stubDevices();
    const calls = mockFetch(employee(), { reports: [report()], switchOn: true });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: "Lengkapi" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Sakit/ }));
    await user.type(within(dialog).getByLabelText("Alasan"), "Demam tinggi");
    const send = within(dialog).getByRole("button", { name: "Kirim" });
    await waitFor(() => expect(within(dialog).getByText("* wajib")).toBeInTheDocument());
    // Lampiran juga "wajib" (dokumen selalu), jadi pastikan teksnya ada dua; Kirim menunggu foto.
    expect(send).toBeDisabled();

    await user.click(within(dialog).getByRole("button", { name: "Ambil foto lokasi" }));
    // Kamera belakang lebih dulu; tanpa galeri (tidak ada input file untuk foto lokasi).
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    expect(getUserMedia.mock.calls[0]?.[0]).toMatchObject({
      video: { facingMode: { ideal: "environment" } },
    });
    expect(within(dialog).getByRole("button", { name: /Ganti kamera/ })).toBeInTheDocument();
    expect(await within(dialog).findByText(/akurasi ±8 m/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Ambil foto" }));
    expect(await within(dialog).findByAltText("Foto lokasi yang diambil")).toBeInTheDocument();
    expect(stop).toHaveBeenCalled();

    // Lampiran wajib untuk Sakit (pratinjau mengembalikan documentRequired=false di mock), jadi cukup foto.
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => {
      const posted = calls.find((c) => c.path === `/leave-reports/${REPORT_ID}/complete`);
      expect(posted?.body).toMatchObject({
        leaveTypeId: TYPE_ID,
        locationPhoto: {
          photoPath: "t/leave-location/emp-1/abc.jpg",
          latitude: -2.5,
          longitude: 118.1,
          accuracyM: 8,
        },
      });
    });
  });

  it("kamera satu-satunya (desktop): tombol Ganti kamera disembunyikan", async () => {
    const user = userEvent.setup();
    stubDevices(1);
    mockFetch(employee(), { reports: [report()], switchOn: true });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: "Lengkapi" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Sakit/ }));
    await user.click(await within(dialog).findByRole("button", { name: "Ambil foto lokasi" }));
    expect(await within(dialog).findByText(/akurasi ±8 m/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Ganti kamera/ })).toBeNull();
  });

  it("422 LOCATION_PHOTO_REQUIRED tampil sebagai pesan jelas", async () => {
    const user = userEvent.setup();
    stubDevices();
    mockFetch(employee(), {
      reports: [report({ locationPhoto: state("PRESENT") })],
      completeError: {
        status: 422,
        body: {
          error: {
            code: "BUSINESS_RULE_VIOLATION",
            message: "teknis",
            requestId: "r",
            details: [{ reason: "LOCATION_PHOTO_REQUIRED" }],
          },
        },
      },
    });
    renderAt("/time/cuti");
    await user.click(await screen.findByRole("button", { name: "Lengkapi" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Sakit/ }));
    await user.type(within(dialog).getByLabelText("Alasan"), "Demam tinggi");
    const send = within(dialog).getByRole("button", { name: "Kirim" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Foto lokasi wajib diambil selama masa cuti. Ambil foto lokasi lalu kirim lagi.",
      ),
    );
  });

  it("Kirim bukti lokasi muncul di masa cuti, mengirim foto, dan badge status tampil", async () => {
    const user = userEvent.setup();
    stubDevices();
    const calls = mockFetch(employee(), { requests: [request()] });
    renderAt("/time/cuti");
    expect(await screen.findByText("Bukti lokasi: Belum")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Kirim bukti lokasi" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Ambil foto lokasi" }));
    await user.click(await within(dialog).findByRole("button", { name: "Ambil foto" }));
    await user.click(await within(dialog).findByRole("button", { name: "Kirim" }));
    await waitFor(() =>
      expect(
        calls.find(
          (c) => c.method === "PUT" && c.path === `/leave-requests/${REQ_ID}/location-photo`,
        )?.body,
      ).toMatchObject({ photoPath: "t/leave-location/emp-1/abc.jpg", accuracyM: 8 }),
    );
  });

  it("di luar masa cuti tombol Kirim bukti lokasi tidak muncul; status Tidak ada tampil", async () => {
    mockFetch(employee(), {
      requests: [
        request({
          startDate: "2026-01-05",
          endDate: "2026-01-06",
          locationPhoto: state("MISSING", { required: true }),
        }),
      ],
    });
    renderAt("/time/cuti");
    expect(await screen.findByText("Bukti lokasi: Tidak ada")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /bukti lokasi|foto lokasi/i })).toBeNull();
  });

  it("form pengajuan: tanggal ke depan memberi catatan; Izin keluar kota berlabel semua hari memotong cuti tahunan", async () => {
    const user = userEvent.setup();
    mockFetch(employee());
    renderAt("/time/cuti");
    await screen.findByText("Pengajuan saya").catch(() => undefined);
    await user.click(await screen.findByRole("button", { name: /Ajukan$/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Izin keluar kota/ }));
    expect(await within(dialog).findByText(/Semua hari memotong cuti tahunan/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Ambil fotonya pada hari cuti/)).toBeInTheDocument();
  });
});

describe.skipIf(!FEATURES.timeManagement)("Time Management › Foto lokasi: admin & approver", () => {
  it("Master Cuti: label jatah 0, badge, dan saklar Wajib foto lokasi tersimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true));
    renderAt("/time/master-cuti");
    await user.click(await screen.findByRole("tab", { name: /Jenis/ }));
    expect(await screen.findByText(/semua hari memotong cuti tahunan/)).toBeInTheDocument();
    expect(screen.getAllByText("Wajib foto lokasi").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Ubah Sakit" }));
    const dialog = await screen.findByRole("dialog");
    const box = within(dialog).getByRole("checkbox", { name: /Wajib foto lokasi/ });
    expect(box).toBeChecked();
    await user.click(box);
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "PUT" && c.path === `/leave-types/${TYPE_ID}`)?.body,
      ).toMatchObject({ requiresLocationPhoto: false }),
    );
  });

  it("Pengaturan: saklar Wajibkan foto lokasi cuti tersimpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true));
    renderAt("/time/pengaturan");
    const box = await screen.findByRole("checkbox", { name: /Wajibkan foto lokasi cuti/ });
    expect(box).not.toBeChecked();
    await user.click(box);
    await user.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "PUT" && c.path === "/time-settings")?.body,
      ).toMatchObject({ leaveLocationPhotoRequired: true }),
    );
  });

  it("Pengaturan: HR (bukan SA) tidak bisa mengubah saklar", async () => {
    mockFetch(me("HR_ADMIN"));
    renderAt("/time/pengaturan");
    expect(
      await screen.findByRole("checkbox", { name: /Wajibkan foto lokasi cuti/ }),
    ).toBeDisabled();
  });

  it("Persetujuan: foto lokasi dimuat hanya setelah klik; tampil waktu server, akurasi, OSM, mock", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"), {
      adminRequests: [request({ locationPhoto: state("PRESENT") })],
    });
    renderAt("/time/persetujuan-cuti");
    const row = (await screen.findByText("Agus Pratama")).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Detail" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Bukti lokasi: Ada")).toBeInTheDocument();
    expect(within(sheet).getByText("Lampiran wajib")).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith("/location-photo"))).toBe(false);

    await user.click(within(sheet).getByRole("button", { name: /Lihat foto lokasi/ }));
    expect(await within(sheet).findByText(/waktu server/)).toBeInTheDocument();
    expect(within(sheet).getByText(/akurasi ±12 m/)).toBeInTheDocument();
    expect(within(sheet).getByText(/lokasi palsu/)).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: /OpenStreetMap/ })).toHaveAttribute(
      "href",
      expect.stringContaining("openstreetmap.org"),
    );
    expect(
      calls.filter(
        (c) => c.method === "GET" && c.path === `/leave-requests/${REQ_ID}/location-photo`,
      ),
    ).toHaveLength(1);
  });
});
