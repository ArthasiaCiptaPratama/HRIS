import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES, tmOn } from "@/app/feature-flags";
import { mockPortalBackend } from "./ess-portal-backend";
import { authState, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// Jalur rilis (D-043): `essPortal` false → PWA absen lama utuh (TM-D30). Router dibangun saat import, jadi
// saklar dipaksa lewat vi.mock (di-hoist sebelum `@/app/router` dimuat oleh helpers).
vi.mock("@/app/feature-flags", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/app/feature-flags")>();
  const FEATURES = { ...mod.FEATURES, essPortal: false };
  return {
    ...mod,
    FEATURES,
    tmOn: (f: Parameters<typeof mod.tmOn>[0]) => FEATURES.timeManagement && FEATURES[f],
  };
});

const T = { timeout: 15000 };

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!tmOn("tmAbsen"))("essPortal mati: PWA absen lama", () => {
  it("saklar benar-benar mati di test ini", () => {
    expect(FEATURES.essPortal).toBe(false);
  });

  it("beranda absen lama: kartu Menu + nav Home/Riwayat/scan/Cuti/Profil, tanpa nav portal", async () => {
    mockPortalBackend();
    renderAt("/absen");
    const menu = await screen.findByRole("heading", { name: "Menu" }, T);
    expect(screen.queryByRole("navigation", { name: "Menu portal" })).not.toBeInTheDocument();
    for (const label of ["Home", "Riwayat", "Cuti", "Profil"]) {
      expect(screen.getAllByRole("link", { name: label }).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole("button", { name: /Absen wajah/ })).toBeInTheDocument();
    if (FEATURES.selfService) {
      const grid = menu.closest("section") as HTMLElement;
      expect(within(grid).getByRole("link", { name: "Layanan Mandiri" })).toHaveAttribute(
        "href",
        "/ess",
      );
    }
  });

  it.skipIf(!FEATURES.selfService)("/ess tetap halaman web Layanan Mandiri", async () => {
    mockPortalBackend();
    const { router } = renderAt("/ess");
    expect(await screen.findByRole("heading", { name: "Layanan Mandiri" }, T)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/ess");
  });
});
