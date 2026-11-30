import { screen, waitFor, within } from "@testing-library/react";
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

  it("Beranda: kartu absen hari ini + saldo cuti; tanpa kartu keputusan untuk karyawan biasa", async () => {
    mockPortalBackend();
    renderAt("/absen");
    expect(await screen.findByText("Rina", {}, T)).toBeInTheDocument();
    const leave = await screen.findByRole("link", { name: "Saldo cuti" }, T);
    expect(leave).toHaveAttribute("href", "/absen/cuti");
    await waitFor(() => expect(leave).toHaveTextContent("Saldo cuti 20269hari"));
    expect(screen.queryByText("Perlu keputusan Anda")).not.toBeInTheDocument();
    // E1 belum aktif: kartu slip terakhir tidak tampil.
    if (!FEATURES.payslip) expect(screen.queryByText("Slip terakhir")).not.toBeInTheDocument();
  });

  it("Beranda: atasan/HR melihat 'Perlu keputusan Anda' dengan jumlah antrean", async () => {
    mockPortalBackend({ role: "MANAGER", queueTotal: 3 });
    renderAt("/absen");
    const card = await screen.findByRole("link", { name: /Perlu keputusan Anda/ }, T);
    expect(card).toHaveAttribute("href", "/absen/approval");
    expect(await within(card).findByText("3", {}, T)).toBeInTheDocument();
  });

  it("Pengajuan: ubin cuti/koreksi/lembur; Reimbursement & Form Administrasi 'Segera' bukan tautan", async () => {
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
      expect(screen.queryByRole("link", { name: new RegExp(label) })).not.toBeInTheDocument();
      const tile = screen.getByText(label).closest("[aria-disabled]");
      expect(tile).not.toBeNull();
      expect(within(tile as HTMLElement).getByText("Segera")).toBeInTheDocument();
    }
    if (FEATURES.selfService) {
      expect(screen.getByRole("link", { name: /Ubah Data/ })).toHaveAttribute(
        "href",
        "/absen/profil?tab=data",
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
      "/absen/profil?tab=requests",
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

  it("Profil: identitas & akun + isi Layanan Mandiri tanpa judul halaman web", async () => {
    mockPortalBackend();
    renderAt("/absen/profil");
    expect(await screen.findByRole("link", { name: /Akun Saya \(versi web\)/ }, T)).toHaveAttribute(
      "href",
      "/profil",
    );
    expect(screen.queryByText(/Absensi, cuti, dan slip gaji menyusul/)).not.toBeInTheDocument();
  });

  it.skipIf(!FEATURES.selfService)(
    "/ess?tab=sp (akun tertaut) dialihkan ke /absen/profil?tab=sp",
    async () => {
      mockPortalBackend();
      const { router } = renderAt("/ess?tab=sp");
      await portalNav();
      expect(router.state.location.pathname).toBe("/absen/profil");
      expect(router.state.location.search).toBe("?tab=sp");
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
