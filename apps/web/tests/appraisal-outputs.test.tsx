import { currentPeriod } from "@hris/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { setSelectedCompany } from "@/features/employee/company-scope";
import { downloadBytes } from "@/lib/xlsx-write";
import { mockPortalBackend } from "./ess-portal-backend";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
vi.mock("@/lib/xlsx-write", async (original) => ({
  ...(await original<typeof import("@/lib/xlsx-write")>()),
  downloadBytes: vi.fn(),
}));

// PK T2b sisi web: unduh PDF, rekap per PT per periode + Excel, tautan notifikasi di portal.

const T = { timeout: 15_000 };
const LIST = "/personal/penilaian-kinerja";
const RECAP = `${LIST}/rekap`;
const file = (fileName: string) => ({ data: { fileName, contentBase64: btoa("isi") } });
const person = (id: string, fullName: string) => ({
  id,
  fullName,
  positionName: "Staf",
  isActive: true,
  hasActiveAccount: true,
});
const NO_CAN = {
  update: false,
  editScores: false,
  send: false,
  submit: false,
  approve: false,
  reject: false,
  reopen: false,
  reassignAppraiser: false,
  reassignSuperior: false,
  delete: false,
  pdf: false,
};
const appraisal = (pdf: boolean) => ({
  id: "a1",
  status: "APPROVED",
  revision: 1,
  employee: { id: "e9", fullName: "Dewi Uji", employeeNumber: "UJI-9" },
  companyId: "co",
  templateCode: "G12",
  templateRevision: "RDA-FRM-HMC-06 Rev 00",
  periodYear: 2026,
  periodSemester: "S2",
  employeePositionName: "Operator",
  employeeGradeName: "Grade 1",
  employeeDepartmentName: "Produksi",
  appraiser: person("m1", "Penilai Uji"),
  superior: person("s1", "Superior Uji"),
  maxScore: 44,
  totalScore: 33,
  percentage: 75,
  rating: "GOOD",
  submittedAt: "2026-12-01T00:00:00.000Z",
  approvedAt: "2026-12-02T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  scores: [],
  notes: "",
  developmentAreas: "",
  can: { ...NO_CAN, pdf },
});
const recap = (over: Record<string, unknown> = {}) => ({
  companyId: "co",
  periodYear: 2025,
  periodSemester: "S1",
  activeEmployees: 62,
  notCreated: 18,
  byStatus: { DRAFT: 20, AWAITING_APPRAISER: 12, AWAITING_SUPERIOR: 0, APPROVED: 7 },
  byRating: { POOR: 0, AVERAGE: 2, GOOD: 4, EXCELLENT: 1 },
  averagePercentage: 71.43,
  byTemplate: [
    { templateCode: "G12", approved: 7, averagePercentage: 71.43 },
    { templateCode: "G3", approved: 0, averagePercentage: null },
  ],
  needsReassignment: 2,
  ...over,
});

type Reply = [number, unknown] | Promise<[number, unknown]>;
const failure = (status: number, message: string): [number, unknown] => [
  status,
  { error: { code: "BUSINESS_RULE_VIOLATION", message, requestId: "r" } },
];
const company = (id: string, code: string) => ({ id, code, name: `PT ${code}` });

function mockFetch({
  companies = [company("co", "UJI")],
  notifications = [] as unknown[],
  handle,
}: {
  companies?: unknown[];
  notifications?: unknown[];
  handle?: (path: string) => Reply | undefined;
} = {}) {
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      paths.push(path + url.search);
      const meta = { page: 1, pageSize: 20 };
      let reply = await handle?.(path);
      if (!reply) {
        if (path === "/me") reply = [200, { data: me("HR_ADMIN") }];
        else if (path === "/notifications")
          reply = [200, { data: notifications, meta: { ...meta, total: 0, unreadCount: 0 } }];
        else if (path === "/master-data")
          reply = [
            200,
            {
              data: {
                companies,
                departments: [],
                positions: [],
                employmentStatuses: [],
                grades: [],
                workLocations: [],
              },
            },
          ];
        else if (path === "/appraisals") reply = [200, { data: [], meta: { ...meta, total: 0 } }];
        else if (path === "/appraisals/a1") reply = [200, { data: appraisal(true) }];
        else if (path === "/appraisals/a1/events") reply = [200, { data: [] }];
        else if (path === "/appraisals/a1/pdf") reply = [200, file("PK-UJI-9-2026S2.pdf")];
        else if (path === "/appraisal-recaps") reply = [200, { data: recap() }];
        else if (path === "/appraisal-recaps/export") reply = [200, file("rekap.xlsx")];
        else if (path === "/appraisal-templates") reply = [200, { data: [] }];
        else reply = failure(404, "Tidak ditemukan.");
      }
      return new Response(JSON.stringify(reply[1]), {
        status: reply[0],
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  return paths;
}
const count = (paths: string[], prefix: string) => paths.filter((p) => p.startsWith(prefix)).length;

beforeEach(() => {
  authState.session = { access_token: "tok", user: { id: "u1" } };
  setSelectedCompany(null);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!FEATURES.appraisal)("PK T2b: unduh PDF", () => {
  it("HR: satu permintaan walau diklik dua kali, berkas diunduh sebagai PDF", async () => {
    let release = (_: [number, unknown]) => {};
    const gate = new Promise<[number, unknown]>((resolve) => {
      release = resolve;
    });
    const paths = mockFetch({
      handle: (p) => (p === "/appraisals/a1/pdf" ? gate : undefined),
    });
    const user = userEvent.setup();
    renderAt(`${LIST}/a1`);
    const button = await screen.findByRole("button", { name: "Unduh PDF" }, T);
    expect(count(paths, "/appraisals/a1/pdf")).toBe(0);
    await user.dblClick(button);
    expect(await screen.findByRole("button", { name: "Mengunduh…" })).toBeDisabled();
    release([200, file("PK-UJI-9-2026S2.pdf")]);
    await waitFor(() => expect(downloadBytes).toHaveBeenCalledTimes(1));
    expect(vi.mocked(downloadBytes).mock.calls[0]?.slice(1)).toEqual([
      "PK-UJI-9-2026S2.pdf",
      "application/pdf",
    ]);
    expect(count(paths, "/appraisals/a1/pdf")).toBe(1);
  }, 60_000);

  it("akses HR dicabut saat halaman terbuka: isi penilaian tidak tampil lagi", async () => {
    let allowed = true;
    mockFetch({
      handle: (p) =>
        p === "/appraisals/a1" && !allowed ? failure(404, "Data tidak ditemukan.") : undefined,
    });
    renderAt(`${LIST}/a1`);
    await screen.findByRole("region", { name: "Hasil" }, T);
    allowed = false;
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("Penilaian tidak bisa dibuka", {}, T)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Hasil" })).not.toBeInTheDocument();
  });

  it("gagal: pesan API tampil, tidak diulang sendiri, tombol bisa ditekan lagi", async () => {
    const paths = mockFetch({
      handle: (p) => (p === "/appraisals/a1/pdf" ? failure(500, "Gangguan uji.") : undefined),
    });
    const toastError = vi.spyOn(toast, "error");
    const user = userEvent.setup();
    renderAt(`${LIST}/a1`);
    await user.click(await screen.findByRole("button", { name: "Unduh PDF" }, T));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Gangguan uji."));
    expect(screen.getByRole("button", { name: "Unduh PDF" })).toBeEnabled();
    expect(count(paths, "/appraisals/a1/pdf")).toBe(1);
    expect(downloadBytes).not.toHaveBeenCalled();
  }, 60_000);

  it.each([true, false])(
    "portal: tombol mengikuti can.pdf=%s",
    async (pdf) => {
      mockPortalBackend({ employeeId: "e9" });
      const portal = globalThis.fetch;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const path = new URL(String(input)).pathname.replace("/api/v1", "");
          if (!path.startsWith("/appraisal")) return portal(input, init);
          const data = path.endsWith("/pdf")
            ? file("PK.pdf")
            : path === "/appraisal-templates"
              ? { data: [] }
              : { data: appraisal(pdf) };
          return new Response(JSON.stringify(data), {
            headers: { "Content-Type": "application/json" },
          });
        }),
      );
      const user = userEvent.setup();
      renderAt("/absen/penilaian/a1");
      await screen.findByRole("region", { name: "Hasil" }, T);
      const button = screen.queryByRole("button", { name: "Unduh PDF" });
      expect(button !== null).toBe(pdf);
      if (!button) return;
      await user.click(button);
      await waitFor(() => expect(downloadBytes).toHaveBeenCalledTimes(1));
    },
    60_000,
  );
});

describe.skipIf(!FEATURES.appraisal)("PK T2b: rekap", () => {
  const value = (region: string, name: string | RegExp) =>
    within(screen.getByRole("region", { name: region })).getByRole("link", { name });

  it("daftar menautkan ke rekap; bawaan = periode berjalan dan PT satu-satunya", async () => {
    const paths = mockFetch();
    const user = userEvent.setup();
    const { router } = renderAt(LIST);
    await user.click(await screen.findByRole("link", { name: "Rekap" }, T));
    await screen.findByRole("region", { name: "Status" }, T);
    expect(router.state.location.pathname).toBe(RECAP);
    const { year, semester } = currentPeriod();
    expect(paths).toContain(
      `/appraisal-recaps?companyId=co&periodYear=${year}&periodSemester=${semester}`,
    );
    expect(count(paths, "/appraisal-recaps/export")).toBe(0);
    expect(count(paths, "/appraisals/rekap")).toBe(0);
  }, 60_000);

  it("angka, tautan ke daftar tersaring, rata-rata kosong, unduh Excel hanya saat ditekan", async () => {
    const paths = mockFetch();
    const user = userEvent.setup();
    renderAt(`${RECAP}?year=2025&semester=S1`);
    await screen.findByRole("region", { name: "Status" }, T);
    const period = "year=2025&semester=S1";
    expect(value("Status", /^Draf/)).toHaveAttribute("href", `${LIST}?${period}&status=DRAFT`);
    expect(value("Ringkasan", /Perlu ganti/)).toHaveAttribute(
      "href",
      `${LIST}?${period}&reassign=true`,
    );
    expect(value("Predikat", /^Good/)).toHaveAttribute(
      "href",
      `${LIST}?${period}&status=APPROVED&rating=GOOD`,
    );
    const summary = screen.getByRole("region", { name: "Ringkasan" });
    expect(summary).toHaveTextContent("Karyawan aktif62");
    expect(summary).toHaveTextContent("Belum dibuat18");
    expect(summary).toHaveTextContent("71.43%");
    // Nol tidak ditautkan.
    const status = screen.getByRole("region", { name: "Status" });
    expect(within(status).queryByRole("link", { name: /Superior/ })).not.toBeInTheDocument();
    const templates = screen.getByRole("region", { name: "Per templat" });
    expect(templates).toHaveTextContent("—");
    expect(templates).not.toHaveTextContent("0.00%");
    await user.click(screen.getByRole("button", { name: "Unduh Excel" }));
    await waitFor(() => expect(downloadBytes).toHaveBeenCalledTimes(1));
    expect(vi.mocked(downloadBytes).mock.calls[0]?.[1]).toBe("rekap.xlsx");
    expect(paths.filter((p) => p.startsWith("/appraisal-recaps/export"))).toEqual([
      "/appraisal-recaps/export?companyId=co&periodYear=2025&periodSemester=S1",
    ]);
  }, 60_000);

  it("ekspor 422: pesan tampil, tidak diulang", async () => {
    const paths = mockFetch({
      handle: (p) =>
        p === "/appraisal-recaps/export" ? failure(422, "Maksimal 10.000.") : undefined,
    });
    const toastError = vi.spyOn(toast, "error");
    const user = userEvent.setup();
    renderAt(RECAP);
    await user.click(await screen.findByRole("button", { name: "Unduh Excel" }, T));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Maksimal 10.000."));
    expect(count(paths, "/appraisal-recaps/export")).toBe(1);
  }, 60_000);

  it("beberapa PT tanpa pilihan: diminta memilih, tanpa panggilan", async () => {
    const paths = mockFetch({ companies: [company("co", "UJI"), company("c2", "DUA")] });
    renderAt(RECAP);
    expect(await screen.findByText("Pilih perusahaan dulu", {}, T)).toBeInTheDocument();
    // Pemilih di top bar + pemilih di halaman.
    expect(screen.getAllByRole("combobox", { name: "Perusahaan" }).length).toBeGreaterThan(1);
    expect(count(paths, "/appraisal-recaps")).toBe(0);
    expect(screen.queryByRole("button", { name: "Unduh Excel" })).not.toBeInTheDocument();
  });

  it("gagal lalu coba lagi", async () => {
    let down = true;
    mockFetch({
      handle: (p) =>
        p === "/appraisal-recaps" && down ? failure(404, "Tidak ditemukan uji.") : undefined,
    });
    const user = userEvent.setup();
    renderAt(RECAP);
    expect(await screen.findByText("Tidak ditemukan uji.", {}, T)).toBeInTheDocument();
    down = false;
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(await screen.findByRole("region", { name: "Status" }, T)).toBeInTheDocument();
  }, 60_000);

  it("PT tanpa karyawan maupun penilaian: keadaan kosong", async () => {
    mockFetch({
      handle: (p) =>
        p === "/appraisal-recaps"
          ? [
              200,
              {
                data: recap({
                  activeEmployees: 0,
                  notCreated: 0,
                  byStatus: {
                    DRAFT: 0,
                    AWAITING_APPRAISER: 0,
                    AWAITING_SUPERIOR: 0,
                    APPROVED: 0,
                  },
                }),
              },
            ]
          : undefined,
    });
    renderAt(RECAP);
    expect(await screen.findByText("Belum ada data", {}, T)).toBeInTheDocument();
  });
});

describe.skipIf(!FEATURES.appraisal)("PK T2b: tautan notifikasi di portal", () => {
  const links = [
    "/absen/penilaian/a1",
    "/absen/penilaian?antrean=nilai",
    "/personal/penilaian-kinerja/a1",
    "/lain",
  ];
  const open = async () => {
    mockPortalBackend({ role: "HR_ADMIN" });
    const portal = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname.replace("/api/v1", "");
        if (path !== "/notifications") return portal(input, init);
        const data = links.map((link, i) => ({
          id: `n${i}`,
          type: "x",
          title: `Notifikasi ${i}`,
          body: null,
          link,
          readAt: null,
          createdAt: "2026-12-01T00:00:00.000Z",
        }));
        return new Response(
          JSON.stringify({ data, meta: { page: 1, pageSize: 30, total: 4, unreadCount: 4 } }),
          { headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const { router } = renderAt("/absen/notifikasi");
    await screen.findByText("Notifikasi 3", {}, T);
    return router;
  };
  const hrefs = () =>
    screen.queryAllByRole("link", { name: /^Buka/ }).map((a) => a.getAttribute("href"));

  it("tautan Penilaian Kinerja bisa dibuka, yang lain tidak berubah", async () => {
    await open();
    expect(hrefs()).toEqual(links.slice(0, 3));
  });

  it.each(links.slice(0, 3))("tombol Buka membawa penerima ke %s", async (link) => {
    const router = await open();
    const button = screen
      .getAllByRole("link", { name: /^Buka/ })
      .find((a) => a.getAttribute("href") === link);
    await userEvent.click(button as HTMLElement);
    await waitFor(() => {
      const { pathname, search } = router.state.location;
      expect(pathname + search).toBe(link);
    }, T);
    expect(await screen.findByRole("heading", { name: /Penilaian/ }, T)).toBeInTheDocument();
  });

  it("saklar mati: tanpa tombol", async () => {
    const flags = FEATURES as { appraisal: boolean };
    flags.appraisal = false;
    try {
      await open();
      expect(hrefs()).toEqual([]);
    } finally {
      flags.appraisal = true;
    }
  });
});
