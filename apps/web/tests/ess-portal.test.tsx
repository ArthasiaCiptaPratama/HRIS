import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { portalOn } from "@/features/ess/portal";
import { portalTabFor } from "@/features/time-management/pages/absen-page";
import { mockPortalBackend } from "./ess-portal-backend";
import { authState, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// ESS-D1 (pilihan B pengguna 2026-11-30): Portal Karyawan 5 tab — Beranda · Absen · Pengajuan · Slip · Profil.

const T = { timeout: 15000 };
const portalNav = () => screen.findByRole("navigation", { name: "Menu portal" }, T);

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("portalTabFor", () => {
  it.each([
    ["/absen", "/absen"],
    ["/absen/", "/absen"],
    ["/absen/kehadiran", "/absen/kehadiran"],
    ["/absen/riwayat", "/absen/kehadiran"],
    ["/absen/roster", "/absen/kehadiran"],
    ["/absen/lembur-spl", "/absen/kehadiran"],
    ["/absen/cuti", "/absen/pengajuan"],
    ["/absen/lembur", "/absen/pengajuan"],
    ["/absen/approval", "/absen/pengajuan"],
    ["/absen/slip", "/absen/slip"],
    ["/absen/profil", "/absen/profil"],
    ["/absen/notifikasi", null],
  ])("%s → %s", (path, tab) => {
    expect(portalTabFor(path)).toBe(tab);
  });
});

describe.skipIf(!portalOn())("Portal Karyawan (essPortal)", () => {
  it("nav 5 tab dan tab aktif mengikuti halaman", async () => {
    mockPortalBackend();
    const cases: [string, string][] = [
      ["/absen", "Beranda"],
      ["/absen/kehadiran", "Absen"],
      ["/absen/riwayat", "Absen"],
      ["/absen/cuti", "Pengajuan"],
      ["/absen/slip", "Slip"],
      ["/absen/profil", "Profil"],
    ];
    for (const [path, active] of cases) {
      const { unmount } = renderAt(path);
      const nav = await portalNav();
      const links = within(nav).getAllByRole("link");
      expect(links.map((l) => l.textContent)).toEqual([
        "Beranda",
        "Absen",
        "Pengajuan",
        "Slip",
        "Profil",
      ]);
      expect(within(nav).getByRole("link", { current: "page" })).toHaveTextContent(active);
      unmount();
    }
  });

  it("Beranda (ESS-D16): sapaan, status hari ini, saldo cuti; tanpa banner & tanpa Perlu tindakan bila kosong", async () => {
    mockPortalBackend();
    renderAt("/absen");
    expect(await screen.findByText(/^Selamat \w+, Rina$/, {}, T)).toBeInTheDocument();
    // Hari OFF: tidak ada tombol absen di Beranda; lembur hari libur lewat tab Absen.
    expect(screen.getByText("Hari ini jadwal Anda libur.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Buka Absen" })).toHaveAttribute(
      "href",
      "/absen/kehadiran",
    );
    expect(screen.queryByRole("button", { name: /Absen datang/ })).not.toBeInTheDocument();
    const leave = await screen.findByRole("link", { name: "Saldo cuti" }, T);
    expect(leave).toHaveAttribute("href", "/absen/cuti");
    await waitFor(() => expect(leave).toHaveTextContent("Saldo cuti 20269hari"));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /^Perlu tindakan/ })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/Belum Clock In/)).not.toBeInTheDocument();
    // E1 belum aktif: kartu slip terakhir tidak tampil.
    if (!FEATURES.payslip) expect(screen.queryByText("Slip terakhir")).not.toBeInTheDocument();
  });

  it("Beranda: atasan/HR melihat antrean keputusan sebagai baris berjumlah di 'Perlu tindakan'", async () => {
    mockPortalBackend({ role: "MANAGER", queueTotal: 3 });
    renderAt("/absen");
    const card = await screen.findByRole("region", { name: "Perlu tindakan (1)" }, T);
    expect(within(card).getByRole("link", { name: /3 keputusan menunggu Anda/ })).toHaveAttribute(
      "href",
      "/absen/approval",
    );
  });

  it("Pengajuan: ubin cuti/koreksi/lembur; fitur yang belum aktif tidak tampil (ESS-D21)", async () => {
    mockPortalBackend();
    renderAt("/absen/pengajuan");
    expect(await screen.findByRole("link", { name: /Cuti & Izin/ }, T)).toHaveAttribute(
      "href",
      "/absen/cuti",
    );
    expect(screen.getByRole("link", { name: /Ajukan Lembur/ })).toHaveAttribute(
      "href",
      "/absen/lembur",
    );
    for (const label of ["Reimbursement", "Form Administrasi"] as const) {
      const flag = label === "Reimbursement" ? FEATURES.reimbursement : FEATURES.adminRequests;
      if (flag) continue;
      expect(screen.queryByText(label)).not.toBeInTheDocument();
      expect(screen.queryByText("Segera")).not.toBeInTheDocument();
    }
    if (FEATURES.selfService) {
      expect(screen.getByRole("link", { name: /Ubah Data/ })).toHaveAttribute(
        "href",
        "/absen/profil/data",
      );
    }
  });

  it("Pengajuan saya: cuti, koreksi, lembur, ubah data — terbaru dulu, status & tautan", async () => {
    mockPortalBackend({ withRequests: true });
    renderAt("/absen/pengajuan");
    const list = await screen.findByRole("list", { name: "Pengajuan saya" }, T);
    await waitFor(() => expect(within(list).getAllByRole("link")).toHaveLength(4));
    const rows = within(list).getAllByRole("link");
    // createdAt: ubah data 21 Okt > cuti 20 Okt > lembur 19 Okt > koreksi 15 Okt.
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      "/absen/pengajuan/ubah-data",
      "/absen/cuti",
      "/absen/lembur",
      "/absen/koreksi",
    ]);
    expect(rows[0]).toHaveTextContent("Data pribadi");
    expect(rows[1]).toHaveTextContent("Cuti Tahunan");
    expect(rows[1]).toHaveTextContent("Menunggu persetujuan");
    expect(rows[2]).toHaveTextContent("Ditolak");
    expect(rows[3]).toHaveTextContent("Disetujui");
  });

  it("Pengajuan saya kosong: teks 'Belum ada pengajuan.'", async () => {
    mockPortalBackend();
    renderAt("/absen/pengajuan");
    expect(await screen.findByText("Belum ada pengajuan.", {}, T)).toBeInTheDocument();
  });

  it.skipIf(FEATURES.payslip)("Slip: 'segera hadir' tanpa angka", async () => {
    mockPortalBackend();
    renderAt("/absen/slip");
    expect(await screen.findByText("Slip gaji segera hadir", {}, T)).toBeInTheDocument();
    expect(screen.queryByText(/Rp/)).not.toBeInTheDocument();
  });

  it("Profil: identitas + daftar bagian (layar sendiri) + tautan web + Keluar di paling bawah (S-9)", async () => {
    mockPortalBackend();
    const user = userEvent.setup();
    const { router } = renderAt("/absen/profil");
    expect(await screen.findByRole("link", { name: /Akun Saya \(versi web\)/ }, T)).toHaveAttribute(
      "href",
      "/profil",
    );
    expect(screen.getByRole("link", { name: /Data saya/ })).toHaveAttribute(
      "href",
      "/absen/profil/data",
    );
    expect(screen.getByRole("link", { name: /Dokumen saya/ })).toHaveAttribute(
      "href",
      "/absen/profil/documents",
    );
    // Riwayat pengajuan tidak lagi di Profil (ESS-D17); tanpa tab.
    expect(screen.queryByText("Riwayat pengajuan")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    expect(buttons.at(-1)).toHaveTextContent("Keluar");
    await user.click(screen.getByRole("link", { name: /Data saya/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/absen/profil/data"));
    expect(screen.queryByText(/Absensi, cuti, dan slip gaji menyusul/)).not.toBeInTheDocument();
  });

  it.skipIf(!FEATURES.selfService)(
    "/ess?tab=sp (akun tertaut) dialihkan ke bagian Surat peringatan /absen/profil/sp",
    async () => {
      mockPortalBackend();
      const { router } = renderAt("/ess?tab=sp");
      await portalNav();
      await waitFor(() => expect(router.state.location.pathname).toBe("/absen/profil/sp"), T);
    },
  );

  it.skipIf(!FEATURES.selfService)(
    "/ess untuk akun tanpa data karyawan tetap halaman web (tanpa portal)",
    async () => {
      mockPortalBackend({ role: "SUPER_ADMIN", employeeId: null });
      const { router } = renderAt("/ess");
      expect(
        await screen.findByRole("heading", { name: "Layanan Mandiri" }, T),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/ess");
      expect(screen.queryByRole("navigation", { name: "Menu portal" })).not.toBeInTheDocument();
    },
  );
});
