import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockPortalBackend } from "./ess-portal-backend";
import { authState, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
vi.mock("@/app/feature-flags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/feature-flags")>();
  return { ...actual, FEATURES: { ...actual.FEATURES, essPortal: true, payslip: true } };
});

// E1c (PAY-D28/D29): tab Slip portal, rincian layar penuh, kartu Beranda.
const T = { timeout: 15000 };
const DES = "20000000-0000-4000-8000-000000000012";
const SEP = "20000000-0000-4000-8000-000000000009";
const slips = [
  { periodId: DES, month: "2026-12", version: 1, thp: "7795000.00" },
  { periodId: SEP, month: "2026-09", version: 2, thp: "8260000.00", reason: "Koreksi gaji pokok" },
];

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("Portal › Slip (E1c)", () => {
  it("tab Slip: slip terbaru dengan THP tampil langsung (PAY-D28), periode lama sebagai daftar", async () => {
    mockPortalBackend({ payslips: slips });
    renderAt("/absen/slip");
    expect(await screen.findByText("Desember 2026", {}, T)).toBeInTheDocument();
    expect(screen.getByText("Rp 7.795.000")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lihat rincian" })).toBeInTheDocument();
    const older = screen.getByRole("link", { name: /September 2026/ });
    expect(older).toHaveAttribute("href", `/absen/slip/${SEP}`);
    expect(older).toHaveTextContent("Revisi 1");
  });

  it("tanpa slip: satu kalimat", async () => {
    mockPortalBackend();
    renderAt("/absen/slip");
    expect(await screen.findByText("Belum ada slip yang terbit.", {}, T)).toBeInTheDocument();
  });

  it("rincian: template + info pendukung + alasan revisi versi berlaku (PAY-D29) + sandi PDF", async () => {
    mockPortalBackend({ payslips: slips });
    const user = userEvent.setup();
    renderAt(`/absen/slip/${SEP}`);
    expect(await screen.findByText("Slip September 2026", {}, T)).toBeInTheDocument();
    expect(screen.getByText("Koreksi gaji pokok")).toBeInTheDocument();
    expect(screen.getByText("CONFIDENTIAL")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Earnings" })).toHaveTextContent(
      "Gaji PokokRp8.260.000",
    );
    expect(screen.getByText(/12,5 jam lembur disetujui/)).toBeInTheDocument();
    expect(screen.getByText("Sandi PDF: tanggal lahir Anda (DDMMYYYY).")).toBeInTheDocument();
    // Riwayat versi lama tidak ditampilkan ke karyawan.
    expect(screen.queryByText("Riwayat versi")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unduh PDF" }));
  });

  it("tanggal lahir kosong: PDF nonaktif dengan tautan Ubah data (PAY-D11)", async () => {
    mockPortalBackend({ payslips: slips, pdfAvailable: false });
    renderAt(`/absen/slip/${DES}`);
    expect(await screen.findByText("Slip Desember 2026", {}, T)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unduh PDF" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Ubah data" })).toHaveAttribute(
      "href",
      "/absen/profil?tab=data",
    );
  });

  it("Beranda: kartu Slip terakhir menyebut bulan, tanpa rupiah", async () => {
    mockPortalBackend({ payslips: slips });
    renderAt("/absen");
    const tile = await screen.findByRole("link", { name: /Slip terakhir/ }, T);
    await waitFor(() => expect(tile).toHaveTextContent("Desember 2026"));
    expect(tile).toHaveAttribute("href", `/absen/slip/${DES}`);
    expect(tile).not.toHaveTextContent("Rp");
  });
});
