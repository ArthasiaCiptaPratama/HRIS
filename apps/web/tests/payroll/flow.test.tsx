import { COMPENSATION_COMPONENTS, PAYSLIP_COMPONENTS } from "@hris/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pages } from "@/app/route-preload";
import { setSelectedCompany } from "@/features/employee/company-scope";
import { parseImportFile } from "@/features/employee/import/parse-file";
import { authState, me, renderAt } from "../helpers";
import { reportWorkbook } from "./report-fixture";

const mocks = vi.hoisted(() => ({ download: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("../supabase-mock")).supabaseMock,
}));
vi.mock("@/app/feature-flags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/feature-flags")>();
  return { ...actual, FEATURES: { ...actual.FEATURES, payslip: true } };
});
vi.mock("@/lib/xlsx-write", () => ({ downloadBytes: mocks.download }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: mocks.toast },
  Toaster: () => null,
}));
vi.mock("@/features/employee/import/parse-file", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/employee/import/parse-file")>()),
  parseImportFile: vi.fn(async () => ({
    fileName: "slip.xlsx",
    sha256: "",
    sheets: [
      {
        name: "Slip",
        grid: [
          ["NIP", "Nama", ...PAYSLIP_COMPONENTS.map((c) => c.label)],
          ["001", "Ani", 1000],
        ],
      },
      {
        name: "Kompensasi",
        grid: [
          ["NIP", "Nama", ...COMPENSATION_COMPONENTS.map((c) => c.label)],
          ["001", "Ani"],
        ],
      },
    ],
  })),
}));
const companyId = "10000000-0000-4000-8000-000000000001";
const periodId = "10000000-0000-4000-8000-000000000002";
const slipId = "10000000-0000-4000-8000-000000000003";
const employeeId = "10000000-0000-4000-8000-000000000004";
function backend(
  role: Parameters<typeof me>[0] = "SUPER_ADMIN",
  grant = false,
  report = false,
  publishedInitially = false,
  revisionReasonRequired = false,
  slipTotal = 0,
) {
  let exists = false,
    populated = false,
    published = publishedInitially,
    version = 1,
    badPreview = !report;
  const calls: { path: string; method: string; body: unknown; auth: string | null }[] = [];
  const period = () => ({
    id: periodId,
    companyId,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    cutoffDate: "2026-11-25",
    kind: "REGULAR",
    source: "IMPORT",
    status: published ? "PUBLISHED" : "DRAFT",
    publishedAt: published ? "2026-11-30T00:00:00Z" : null,
    slipCount: populated ? 1 : 0,
    employeeCount: 3,
    publishedByName: published ? (publishedInitially ? "admin@uji.test" : "Admin Uji") : null,
    // Terbit sejak awal = akun tanpa karyawan (peran saja); terbit di alur = karyawan bertaut.
    publisher: published
      ? publishedInitially
        ? { employeeId: null, employeeName: null, role: "SUPER_ADMIN", email: "admin@uji.test" }
        : { employeeId, employeeName: "Admin Uji", role: "HR_ADMIN", email: "hr@uji.test" }
      : null,
  });
  const slip = () => ({
    id: slipId,
    periodId,
    employeeId,
    version,
    salaryScheme: "GROSS",
    header: {
      employeeNumber: "001",
      fullName: "Ani",
      jobPosition: "Staff",
      organization: "Operasional",
      companyName: "PT Uji",
      gradeLevel: "L1",
      ptkp: null,
      npwp: null,
      bankName: null,
      accountNumber: null,
    },
    items: [{ componentCode: "BASIC_SALARY", group: "EARNING", amount: "1000.00" }],
    totalEarnings: "1000.00",
    totalDeductions: "0.00",
    takeHomePay: "1000.00",
    totalBenefits: "0.00",
    compensationNet: "0.00",
    revisionReason: version > 1 ? "Koreksi gaji" : null,
    publishedAt: published ? "2026-11-30T00:00:00Z" : null,
    supersededAt: null,
  });
  const newChange = {
    employeeNumber: "001",
    fullName: "Ani",
    kind: "NEW",
    takeHomePayBefore: null,
    takeHomePayAfter: "1000.00",
  };
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify({ data }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ path, method, body, auth: new Headers(init?.headers).get("Authorization") });
      if (path === "/me")
        return json({
          ...me(role),
          grants: grant ? [{ permission: "payroll.payslip.manage", expiresAt: null }] : [],
        });
      if (path === "/master-data")
        return json({
          companies: [{ id: companyId, name: "PT Uji", code: "UJI" }],
          departments: [],
          positions: [],
          employmentStatuses: [],
          grades: [],
          workLocations: [],
        });
      if (path === "/payslip-periods" && method === "POST") {
        exists = true;
        return json(period(), 201);
      }
      if (path === "/payslip-periods") return json(exists ? [period()] : []);
      if (path.endsWith("/template") || path.endsWith("/pdf"))
        return new Response(new Uint8Array([1, 2]), { status: 200 });
      if (path.endsWith("/import/preview")) {
        const issues = badPreview
          ? [{ sheet: "Slip", row: 2, column: "Gaji Pokok", message: "Perbaiki angka" }]
          : [];
        badPreview = false;
        return json({
          issues,
          warnings: report
            ? [{ sheet: "Laporan", row: 5, column: "THP", message: "Selisih pembulatan" }]
            : [],
          revisionReasonRequired,
          summary: { new: 1, changed: 0, unchanged: 0, skipped: 2 },
          changes: issues.length ? [] : [newChange],
        });
      }
      if (path.endsWith("/import/commit")) {
        populated = true;
        return json({
          issues: [],
          warnings: [],
          revisionReasonRequired,
          summary: { new: 1, changed: 0, unchanged: 0, skipped: 2 },
          changes: [newChange],
        });
      }
      if (path.endsWith("/publish")) {
        published = true;
        return json(period());
      }
      if (path.endsWith("/payslips") && slipTotal)
        return json(
          Array.from({ length: slipTotal }, (_, i) => {
            const n = String(i + 1).padStart(3, "0");
            const base = slip();
            return {
              ...base,
              id: `10000000-0000-4000-8000-1${n.padStart(11, "0")}`,
              header: { ...base.header, employeeNumber: n, fullName: `Karyawan ${n}` },
              missingBirthDate: false,
            };
          }),
        );
      if (path.endsWith("/payslips"))
        return json(populated ? [{ ...slip(), missingBirthDate: false }] : []);
      if (path.endsWith("/versions"))
        return json([{ ...slip(), version: 1, revisionReason: null }, slip()]);
      if (path === `/payslips/${slipId}` && method === "PUT") {
        version = 2;
        return json(slip());
      }
      if (path === `/payslip-periods/${periodId}`) return json(period());
      return new Response(
        JSON.stringify({
          error: { code: "NOT_FOUND", message: "Tidak ditemukan", requestId: "test" },
        }),
        { status: 404 },
      );
    }),
  );
  return calls;
}
// Halaman slip lazy (ikut react-day-picker): dimuat saat berkas diimpor (top-level await, tanpa batas waktu)
// supaya langkah UI tidak bergantung pada lama muat chunk saat mesin sibuk (flake 2026-12-04, baris "Periode baru").
await Promise.all([pages.payslipPeriods(), pages.payslipPeriod()]);

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  setSelectedCompany(null);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("alur admin slip melalui HTTP", () => {
  it("buat, unduh, pratinjau masalah/valid, simpan, terbit, revisi, riwayat, PDF", async () => {
    const calls = backend();
    const user = userEvent.setup();
    renderAt("/payroll/slip");
    // Halaman lazy: muat pertama bisa > 1 dtk saat suite paralel.
    const create = await screen.findByRole("button", { name: "Periode baru" }, { timeout: 15_000 });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);
    // Bulan & tahun = pilihan (bukan teks bebas), cut-off = kalender Indonesia, bawaan tanggal 25.
    expect(screen.getByRole("combobox", { name: "Bulan" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tanggal cut-off" })).toHaveTextContent(/, 25 /);
    await user.click(screen.getByRole("button", { name: "Buat periode" }));
    await screen.findByRole("heading", { name: /^Slip Gaji November 2026/ });
    expect(calls.find((c) => c.method === "POST" && c.path === "/payslip-periods")?.body).toEqual(
      expect.objectContaining({
        month: expect.stringMatching(/^\d{4}-\d{2}$/),
        cutoffDate: expect.stringMatching(/-25$/),
      }),
    );
    // Kepala detail (Opsi A): satu cara kembali (tombol ←, tanpa breadcrumb); Hapus draf berlabel selama Draf.
    expect(screen.getByRole("link", { name: "Kembali ke Periode Slip Gaji" })).toHaveAttribute(
      "href",
      "/payroll/slip",
    );
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hapus draf" })).toBeInTheDocument();
    expect(screen.getByText("Slip terisi")).toBeInTheDocument();
    expect(screen.getByText("Cut-off")).toBeInTheDocument();
    expect(screen.getByText("Belum diterbitkan")).toBeInTheDocument();
    // H2: Draf kosong → aksi utama "Unduh template" di empty state.
    await user.click(await screen.findByRole("button", { name: "Unduh template" }));
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
    const upload = () =>
      fireEvent.change(screen.getByLabelText("File tabel massal"), {
        target: { files: [new File(["xlsx"], "slip.xlsx")] },
      });
    upload();
    await screen.findByText("Perbaiki angka");
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
    upload();
    expect(await screen.findByRole("table", { name: "Perubahan slip" })).toHaveTextContent("Ani");
    expect(screen.getByText(/Dilewati 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() =>
      expect(screen.getByRole("table", { name: "Slip gaji periode" })).toHaveTextContent("Ani"),
    );
    expect(calls.find((c) => c.path.endsWith("/import/commit"))?.body).toEqual(
      expect.objectContaining({
        slip: [expect.objectContaining({ employeeNumber: "001", rowNumber: 2 })],
      }),
    );
    await user.click(screen.getByRole("button", { name: "Terbitkan" }));
    const confirm = screen.getByRole("dialog");
    // H4: akibat terbit + karyawan aktif tanpa slip (3 − 1).
    expect(confirm).toHaveTextContent("langsung bisa melihat slipnya");
    expect(confirm).toHaveTextContent("Karyawan aktif tanpa slip");
    await user.click(within(confirm).getByRole("button", { name: "Terbitkan" }));
    // PAY-D37: penerbit = nama karyawan bertaut; tanggal + jam WIB; email tidak tampil sebagai teks.
    const publisherLink = await screen.findByRole("link", { name: "Admin Uji" });
    expect(publisherLink).toHaveAttribute(
      "href",
      `/personal/pegawai-aktif/semua?pegawai=${employeeId}`,
    );
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === "DD" &&
          /^\d{2} \w{3} \d{4} · \d{2}\.\d{2} WIB$/.test(el.textContent ?? ""),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/hr@uji\.test/)).not.toBeInTheDocument();
    expect(screen.getByText("Total THP")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hapus draf" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Terbitkan" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Aksi slip Ani" }));
    await user.click(await screen.findByRole("menuitem", { name: "Ubah" }));
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Alasan revisi"), { target: { value: "Koreksi gaji" } });
    expect(screen.getByRole("dialog").querySelectorAll("input")).toHaveLength(
      PAYSLIP_COMPONENTS.length + COMPENSATION_COMPONENTS.length,
    );
    await user.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual(
      expect.objectContaining({ revisionReason: "Koreksi gaji" }),
    );
    await user.click(screen.getByRole("button", { name: "Aksi slip Ani" }));
    await user.click(await screen.findByRole("menuitem", { name: "Riwayat versi" }));
    await screen.findByText("Koreksi gaji");
    // Kaki dialog menyebut pemilik sandi (nama bisa kembar), tanpa tanggal lahir.
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Sandi PDF: tanggal lahir 001 · Ani (DDMMYYYY)",
    );
    expect(screen.getByText("Revisi 1 (versi 2)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tutup" }));
    await user.click(screen.getByRole("button", { name: "Aksi slip Ani" }));
    await user.click(await screen.findByRole("menuitem", { name: "Unduh PDF" }));
    await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(2));
    expect(
      calls.filter((c) => /template|\/pdf$/.test(c.path)).every((c) => c.auth === "Bearer t"),
    ).toBe(true);
    // Alur panjang (±14 langkah UI); batas bawaan 5 dtk terlalu ketat saat suite berjalan paralel.
  }, 40_000);
  it("unggah laporan, tampilkan peringatan, lalu simpan format laporan", async () => {
    const calls = backend("SUPER_ADMIN", false, true);
    vi.mocked(parseImportFile).mockResolvedValueOnce(reportWorkbook());
    renderAt(`/payroll/slip/${periodId}`);
    await screen.findByRole("heading", { name: /^Slip Gaji November 2026/ }, { timeout: 15_000 });
    fireEvent.change(screen.getByLabelText("File tabel massal"), {
      target: { files: [new File(["xlsx"], "laporan-uji.xlsx")] },
    });
    expect(await screen.findByRole("list", { name: "Peringatan impor" })).toHaveTextContent(
      "Selisih pembulatan",
    );
    expect(screen.getByRole("button", { name: "Simpan" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/import/commit"))?.body).toEqual(
        expect.objectContaining({
          format: "PAYROLL_REPORT",
          compensation: [],
          slip: [
            expect.objectContaining({ employeeNumber: "9901.TST.001", rowNumber: 5 }),
            expect.objectContaining({ employeeNumber: "9901.TST.002", rowNumber: 6 }),
          ],
        }),
      ),
    );
    expect(calls.find((c) => c.path.endsWith("/import/commit"))?.body).not.toHaveProperty(
      "revisionReason",
    );
    expect(calls.find((c) => c.path.endsWith("/import/preview"))?.body).toMatchObject({
      format: "PAYROLL_REPORT",
    });
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Peringatan impor" })).not.toBeInTheDocument(),
    );
  });
  it.each([false, true])("laporan periode terbit: alasan umum wajib=%s", async (required) => {
    const calls = backend("SUPER_ADMIN", false, true, true, required);
    vi.mocked(parseImportFile).mockResolvedValueOnce(reportWorkbook());
    renderAt(`/payroll/slip/${periodId}`);
    await screen.findByRole("heading", { name: /^Slip Gaji November 2026/ }, { timeout: 15_000 });
    // Akun penerbit tanpa karyawan: tampil sebagai peran, email hanya tooltip.
    const summary = screen.getByRole("region", { name: "Ringkasan periode" });
    expect(within(summary).getByText("Super Admin")).toBeInTheDocument();
    expect(screen.queryByText(/admin@uji\.test/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("File tabel massal"), {
      target: { files: [new File(["xlsx"], "laporan-uji.xlsx")] },
    });
    const save = await screen.findByRole("button", { name: "Simpan revisi" });
    const reason = screen.getByLabelText("Alasan revisi");
    if (required) {
      expect(save).toBeDisabled();
      expect(reason).toBeRequired();
      fireEvent.change(reason, { target: { value: "Koreksi laporan" } });
    } else {
      expect(save).toBeEnabled();
      expect(reason).not.toBeRequired();
    }
    fireEvent.click(save);
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/import/commit"))).toBe(true));
    const body = calls.find((c) => c.path.endsWith("/import/commit"))?.body;
    if (required) expect(body).toHaveProperty("revisionReason", "Koreksi laporan");
    else expect(body).not.toHaveProperty("revisionReason");
    await waitFor(() => expect(screen.queryByLabelText("Alasan revisi")).not.toBeInTheDocument());
  });
  it("tabel slip dipaginasi: bawaan 10, pilihan diingat, cari/urut kembali ke halaman 1", async () => {
    localStorage.removeItem("hris.pageSize.payslips");
    backend("SUPER_ADMIN", false, false, false, false, 27);
    const user = userEvent.setup();
    renderAt(`/payroll/slip/${periodId}`);
    await screen.findByText("Karyawan 001", {}, { timeout: 15_000 });
    expect(screen.getByText("1–10 dari 27")).toBeInTheDocument();
    expect(screen.queryByText("Karyawan 011")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Halaman berikutnya" }));
    expect(await screen.findByText("Karyawan 011")).toBeInTheDocument();
    expect(screen.getByText("11–20 dari 27")).toBeInTheDocument();
    // Cari berlaku untuk seluruh data (bukan hanya halaman aktif) dan kembali ke halaman 1.
    await user.type(screen.getByRole("textbox", { name: "Cari slip" }), "Karyawan 02");
    expect(await screen.findByText("1–8 dari 8")).toBeInTheDocument();
    expect(screen.getByText("Karyawan 027")).toBeInTheDocument();
    await user.clear(screen.getByRole("textbox", { name: "Cari slip" }));
    // Ukuran halaman: pilihan 10/25/50, disimpan per peramban.
    await user.click(screen.getByRole("combobox", { name: "Baris per halaman" }));
    await user.click(await screen.findByRole("option", { name: "25" }));
    expect(await screen.findByText("1–25 dari 27")).toBeInTheDocument();
    expect(localStorage.getItem("hris.pageSize.payslips")).toBe("25");
    localStorage.removeItem("hris.pageSize.payslips");
  }, 30_000);
  it.each(["HR_ADMIN", "HR_PERSONNEL", "MANAGER", "EMPLOYEE"] as const)(
    "URL langsung ditolak untuk %s tanpa grant",
    async (role) => {
      const calls = backend(role);
      renderAt(`/payroll/slip/${periodId}`);
      await screen.findByText(/tidak memiliki akses/i, {}, { timeout: 15_000 });
      expect(calls.some((c) => c.path.startsWith("/payslip"))).toBe(false);
    },
  );
});
