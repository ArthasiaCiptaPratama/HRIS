import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postLoginPath } from "@/features/auth/pages/login-page";
import { authState, me, mockApi, renderAt } from "./helpers";

// DEV-ONLY portal "Pilih Aplikasi" (/apps): hanya di DEV, butuh sesi, kartu HRIS & HC Service.

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
  DEV_TAB_AUTH_KEY: "hris.dev.tabAuth",
  devTabAuthKey: null,
}));

const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const emptyNotifications = { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } };

function signInAs(email: string) {
  authState.session = { access_token: "t", user: { id: "u", email } } as never;
  mockApi({
    "/me": [200, { data: me("HR_ADMIN") }],
    "/notifications": [200, emptyNotifications],
    "/health": [200, health],
  });
}

const assign = vi.fn();
beforeEach(() => {
  authState.session = null;
  assign.mockClear();
  sessionStorage.clear();
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("/apps (Pilih Aplikasi)", () => {
  it("tanpa sesi → halaman login", async () => {
    mockApi({});
    renderAt("/apps");
    expect(
      await screen.findByRole("heading", { name: "Masuk ke Akselerasi Arthasia" }),
    ).toBeInTheDocument();
  });

  it("?next hanya menerima path internal (bukan // atau URL luar)", async () => {
    signInAs("hr.lokal@arthasia.test");
    for (const bad of ["%2F%2Fevil.com", "https%3A%2F%2Fevil.com", "evil"]) {
      const { router, unmount } = renderAt(`/apps?next=${bad}`);
      await userEvent.click(await screen.findByRole("button", { name: "Masuk HRIS" }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/"));
      unmount();
    }
  });

  it("akun uji → HC aktif, buka di tab yang sama dengan devAs", async () => {
    signInAs("hr.lokal@arthasia.test");
    renderAt("/apps");
    expect(await screen.findByRole("heading", { name: "Pilih Aplikasi" })).toBeInTheDocument();
    expect(screen.getByText("hr.lokal@arthasia.test")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Masuk HC Service" }));
    expect(assign).toHaveBeenCalledWith("http://localhost:5180/?devAs=hr.lokal%40arthasia.test");
  });

  it("akun asli → tombol HC nonaktif", async () => {
    signInAs("budi@perusahaan.co.id");
    renderAt("/apps");
    const hc = await screen.findByRole("button", { name: "Hanya akun uji di mode lokal" });
    expect(hc).toBeDisabled();
    expect(screen.getByRole("button", { name: "Masuk HRIS" })).toBeEnabled();
  });

  it("Masuk HRIS → tujuan ?next", async () => {
    signInAs("hr.lokal@arthasia.test");
    const { router } = renderAt("/apps?next=%2Fakun");
    await userEvent.click(await screen.findByRole("button", { name: "Masuk HRIS" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"));
  });
});

describe("/apps di aplikasi layar utama (standalone)", () => {
  it("lolos guard standalone; kartu HRIS tetap ke /absen", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("display-mode: standalone"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        onchange: null,
        dispatchEvent: vi.fn(),
      })),
    );
    signInAs("hr.lokal@arthasia.test");
    const { router } = renderAt("/apps?next=%2Ftime%2Fcuti");
    const hris = await screen.findByRole("button", { name: "Masuk HRIS" });
    expect(router.state.location.pathname).toBe("/apps");
    await userEvent.click(hris);
    await waitFor(() => expect(router.state.location.pathname).toBe("/absen"));
  });
});

describe("tujuan setelah login", () => {
  it("DEV → /apps; tujuan eksplisit dibawa lewat ?next", () => {
    expect(postLoginPath(null, false)).toBe("/apps");
    expect(postLoginPath("/", false)).toBe("/apps");
    expect(postLoginPath("/apps", false)).toBe("/apps");
    expect(postLoginPath("/akun?x=1", false)).toBe("/apps?next=%2Fakun%3Fx%3D1");
    expect(postLoginPath("//evil.com", false)).toBe("/apps");
  });

  it("bukan DEV → tidak berubah", () => {
    vi.stubEnv("DEV", false);
    expect(postLoginPath(null, false)).toBe("/");
    expect(postLoginPath("/akun", false)).toBe("/akun");
  });

  it("aplikasi layar utama (DEV) → /apps, tujuan /absen dibawa lewat ?next", () => {
    expect(postLoginPath(null, true)).toBe("/apps?next=%2Fabsen");
    expect(postLoginPath("/time/cuti", true)).toBe("/apps?next=%2Fabsen");
  });

  it("aplikasi layar utama (bukan DEV) → /absen", () => {
    vi.stubEnv("DEV", false);
    expect(postLoginPath(null, true)).toBe("/absen");
  });

  it("sesi sudah ada lalu buka /login → /apps (DEV)", async () => {
    signInAs("hr.lokal@arthasia.test");
    const { router } = renderAt("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/apps"));
  });

  it("sesi sudah ada lalu buka /login (bukan DEV) → Beranda", async () => {
    vi.stubEnv("DEV", false);
    signInAs("hr.lokal@arthasia.test");
    const { router } = renderAt("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });
});
