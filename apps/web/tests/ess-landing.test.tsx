import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { portalOn } from "@/features/ess/portal";
import { mockPortalBackend } from "./ess-portal-backend";
import { authState, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// ESS-D18: tujuan setelah login untuk akun bertaut karyawan (atasan/HR) bergantung lebar layar.
const narrow = (matches: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("max-width") ? matches : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    })),
  );

beforeEach(() => {
  // Post-login redirect to the app picker is DEV-only; these tests cover the non-DEV (staging/production) flow.
  vi.stubEnv("DEV", false);
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.skipIf(!portalOn())("mendarat setelah login (ESS-D18)", () => {
  it("atasan bertaut karyawan di layar sempit → portal /absen", async () => {
    narrow(true);
    mockPortalBackend({ role: "MANAGER" });
    const { router } = renderAt("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/absen"), { timeout: 15_000 });
  });

  it("layar lebar → tetap dashboard /", async () => {
    narrow(false);
    mockPortalBackend({ role: "MANAGER" });
    const { router } = renderAt("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"), { timeout: 15_000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(router.state.location.pathname).toBe("/");
  });

  it("membuka / lewat menu (bukan setelah login) di layar sempit tetap dashboard", async () => {
    narrow(true);
    mockPortalBackend({ role: "MANAGER" });
    const { router } = renderAt("/");
    await new Promise((r) => setTimeout(r, 1500));
    expect(router.state.location.pathname).toBe("/");
  });
});
