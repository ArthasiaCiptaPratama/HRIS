import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/providers";
import { routes } from "@/app/router";
import { AuthProvider } from "@/features/auth/auth-provider";
import { PICKER_APPS } from "@/features/auth/components/app-picker-apps";
import { clearFreshLogin, markDevLogin } from "@/features/auth/fresh-login";
import { safeNext } from "@/features/auth/pages/login-page";

import { mockPortalBackend } from "./ess-portal-backend";
import { authState, me, mockApi, renderAt, supabaseMock } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
  DEV_TAB_AUTH_KEY: "hris.dev.tabAuth",
  devTabAuthKey: null,
}));

const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const notif = { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } };
const assign = vi.fn();
const session = {
  access_token: "t",
  user: { id: "u", email: "hr.lokal@arthasia.test" },
};
const HC_HANDOFF_URL = "http://localhost:5180/?devAs=hr.lokal%40arthasia.test";

function backend(role: Parameters<typeof me>[0] = "SUPER_ADMIN", employeeId: string | null = null) {
  mockApi({
    "/me": [200, { data: me(role, role === "SUPER_ADMIN", employeeId) }],
    "/health": [200, health],
    "/notifications": [200, notif],
  });
}
const CARD_HRIS = "Akselerasi Arthasia — HRIS";
const CARD_HC = "Akselerasi Arthasia — HC Service";
const HRIS_CARD = (pressed: boolean) => screen.getByRole("button", { name: CARD_HRIS, pressed });
const HC_CARD = (pressed: boolean) => screen.getByRole("button", { name: CARD_HC, pressed });
const cards = () => screen.getAllByRole("button", { name: /— (HRIS|HC Service)$/ });
const hrisButton = () =>
  screen.findByRole("button", { name: /^Masuk ke HRIS/ }, { timeout: 15_000 });

beforeEach(() => {
  authState.session = session;
  sessionStorage.clear();
  clearFreshLogin();
  vi.clearAllMocks();
  vi.stubGlobal("location", { ...window.location, assign });
  backend();
});
afterEach(() => vi.unstubAllGlobals());

describe("pemilih aplikasi (HCS)", () => {
  it("sesi aktif membuka /login → langsung ke tujuan, tanpa pemilih", async () => {
    const { router } = renderAt("/login?next=%2Fakun");
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
  });

  it("login sukses dari form (sesi kosong) → pemilih → HRIS ke tujuan", async () => {
    authState.session = null;
    let notify: ((e: string, s: unknown) => void) | undefined;
    supabaseMock.auth.onAuthStateChange.mockImplementation(((cb: typeof notify) => {
      notify = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
    supabaseMock.auth.signInWithPassword.mockImplementationOnce((async () => {
      authState.session = session;
      notify?.("SIGNED_IN", session);
      return { data: { session }, error: null };
    }) as never);
    const { router } = renderAt("/login?next=%2Fakun");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("NIP atau email"), "sa@example.test");
    await user.type(screen.getByLabelText("Password"), "rahasia-123");
    await user.click(screen.getByRole("button", { name: "Masuk" }));
    await user.click(await hrisButton());
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
    supabaseMock.auth.onAuthStateChange.mockImplementation(() => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    }));
  });

  it("login ESS (absenHome) melewati pemilih ke /absen", async () => {
    backend("EMPLOYEE", "emp-1");
    markDevLogin("u");
    const { router } = renderAt("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/absen"), { timeout: 15_000 });
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
  });

  it("penanda sekali pakai: reload pemilih tidak memicu lewati lagi, pemilih langsung tetap tampil", async () => {
    markDevLogin("u");
    renderAt("/pilih-aplikasi");
    await screen.findByRole("group", { name: "Pilih aplikasi" });
    expect(sessionStorage.getItem("hris.fresh-login")).toBeNull();
  });

  it("tanpa sesi → login; kunjungan langsung ke pemilih → login → HRIS sampai di /", async () => {
    authState.session = null;
    const first = renderAt("/pilih-aplikasi");
    expect(
      await screen.findByRole("heading", { name: "Masuk ke Akselerasi Arthasia" }),
    ).toBeInTheDocument();
    expect(first.router.state.location.search).toContain("next=%2Fpilih-aplikasi");
    first.unmount();
    // After sign-in, the picker itself resolves to the HRIS home.
    authState.session = session;
    markDevLogin("u");
    const { router } = renderAt("/login?next=%2Fpilih-aplikasi");
    await userEvent.click(await hrisButton());
    await waitFor(() => expect(router.state.location.pathname).toBe("/"), { timeout: 15_000 });
  });

  it("2 kartu saja; kartu awal aktif = HRIS; nama sama, label berbeda", async () => {
    renderAt("/pilih-aplikasi");
    await screen.findByRole("group", { name: "Pilih aplikasi" });
    expect(cards()).toHaveLength(2);
    expect(HRIS_CARD(true)).toBeInTheDocument();
    expect(HC_CARD(false)).toBeInTheDocument();
    expect(screen.getByText(/→ 01 · HRIS/)).toBeInTheDocument();
    expect(PICKER_APPS.map((a) => a.label)).toEqual(["HRIS", "HC Service"]);
  });

  it("Tab lalu Enter pada kartu: Enter mengikuti tombol yang fokus (aktifkan, bukan buka)", async () => {
    renderAt("/pilih-aplikasi");
    await screen.findByRole("group", { name: "Pilih aplikasi" });
    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: CARD_HC })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(assign).not.toHaveBeenCalled();
    expect(HC_CARD(true)).toBeInTheDocument();
  });

  it("panah memindahkan pilihan dan fokus; Enter pada kartu HC aktif membuka HC", async () => {
    renderAt("/pilih-aplikasi");
    await screen.findByRole("group", { name: "Pilih aplikasi" });
    const user = userEvent.setup();
    await user.tab();
    await user.keyboard("{ArrowRight}");
    expect(HC_CARD(true)).toHaveFocus();
    expect(screen.getByText(/→ 02 · HC Service/)).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(HRIS_CARD(true)).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    await user.keyboard("{Enter}");
    expect(assign).toHaveBeenCalledWith(HC_HANDOFF_URL);
  }, 40_000);

  it("klik spine mengaktifkan; klik kartu aktif atau tombol Masuk membuka aplikasinya", async () => {
    renderAt("/pilih-aplikasi");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: CARD_HC }));
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Masuk ke HC Service/ })).toBeInTheDocument();
    await user.click(HC_CARD(true));
    expect(assign).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /^Masuk ke HC Service/ }));
    expect(assign).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenLastCalledWith(HC_HANDOFF_URL);
  }, 40_000);

  it("akun biasa dapat memilih kartu HC; tombol masuk nonaktif dan kartu tidak membuka HC", async () => {
    const regularSession = { ...session, user: { ...session.user, email: "hr@example.com" } };
    authState.session = regularSession;
    renderAt("/pilih-aplikasi");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: CARD_HC }));
    expect(screen.getByRole("button", { name: "Hanya akun uji di mode lokal" })).toBeDisabled();
    expect(HC_CARD(true)).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(assign).not.toHaveBeenCalled();
  });

  it("kartu HRIS aktif → Masuk ke HRIS (tujuan HRIS, bukan HC)", async () => {
    const { router } = renderAt("/pilih-aplikasi");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Masuk ke HRIS/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"), { timeout: 15_000 });
    expect(assign).not.toHaveBeenCalled();
  });

  it("drag menggeser kartu dan tidak membuka aplikasi lewat klik susulan", async () => {
    renderAt("/pilih-aplikasi");
    const group = await screen.findByRole("group", { name: "Pilih aplikasi" });
    fireEvent.pointerDown(group, { pointerId: 1, isPrimary: true, clientX: 300 });
    fireEvent.pointerMove(group, { pointerId: 1, isPrimary: true, clientX: 200 });
    fireEvent.pointerUp(group, { pointerId: 1, isPrimary: true, clientX: 200 });
    const next = HC_CARD(true);
    fireEvent.click(next);
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Pilih aplikasi" })).toBeInTheDocument();
  });

  it("wheel (termasuk deltaMode baris) berpindah kartu", async () => {
    renderAt("/pilih-aplikasi");
    const group = await screen.findByRole("group", { name: "Pilih aplikasi" });
    fireEvent.wheel(group, { deltaY: 3, deltaMode: 1 });
    expect(HC_CARD(true)).toBeInTheDocument();
  });

  it("HRIS: state next eksternal diabaikan → /", async () => {
    const { router } = renderAt("/pilih-aplikasi");
    await screen.findByRole("group", { name: "Pilih aplikasi" });
    await router.navigate("/pilih-aplikasi", { state: { next: "//evil.example" } });
    await userEvent.click(await hrisButton());
    await waitFor(() => expect(router.state.location.pathname).toBe("/"), { timeout: 15_000 });
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("safeNext", () => {
  it.each(["/\\evil.com", "/\\\\evil.com", "//evil", "https://evil", "/a\tb", "/a\nb", "evil"])(
    "menolak %j",
    (x) => {
      expect(safeNext(x, false)).toBe("/");
      expect(safeNext(x, true)).toBe("/absen");
    },
  );
  it.each(["/login", "/LOGIN/", "/pilih-aplikasi", "/Pilih-Aplikasi/", "/login?x=1"])(
    "tujuan HRIS menolak %s",
    (x) => {
      expect(safeNext(x, false)).toBe("/");
    },
  );
  it.each([
    "/%6Cogin",
    "/pilih%2Daplikasi",
    "/LOGIN%2F",
    "/%50ilih-aplikasi/",
    "/%5Cevil",
    "/a%00b",
  ])("menolak bentuk terenkode/berbahaya %s", (x) => {
    expect(safeNext(x, false)).toBe("/");
  });
  it("menerima path internal biasa", () => {
    expect(safeNext("/akun?x=1#a", false)).toBe("/akun?x=1#a");
  });
});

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

function renderStrict(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const visited: string[] = [];
  router.subscribe((st) => {
    if (visited.at(-1) !== st.location.pathname) visited.push(st.location.pathname);
  });
  const view = render(
    <StrictMode>
      <QueryClientProvider client={createQueryClient()}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return { router, visited, ...view };
}

/** Login dari form: sesi baru tiba lewat onAuthStateChange, /me sengaja tertunda. */
async function formLoginStrict(delayMe: number) {
  authState.session = null;
  const orig = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/me")) await new Promise((r) => setTimeout(r, delayMe));
    return orig(input, init);
  });
  let notify: ((e: string, s: unknown) => void) | undefined;
  supabaseMock.auth.onAuthStateChange.mockImplementation(((cb: typeof notify) => {
    notify = cb;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  }) as never);
  supabaseMock.auth.signInWithPassword.mockImplementationOnce((async () => {
    authState.session = session;
    notify?.("SIGNED_IN", session);
    return { data: { session }, error: null };
  }) as never);
  const r = renderStrict("/login");
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("NIP atau email"), "x@example.test");
  await user.type(screen.getByLabelText("Password"), "rahasia-123");
  await user.click(screen.getByRole("button", { name: "Masuk" }));
  return r;
}

describe("login form × layar × StrictMode (ESS-D18 + HCS)", () => {
  afterEach(() => {
    supabaseMock.auth.onAuthStateChange.mockImplementation(() => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    }));
  });

  it("atasan di layar sempit (/me tertunda) → pemilih dilewati → /absen", async () => {
    narrow(true);
    mockPortalBackend({ role: "MANAGER" });
    const { router, visited } = await formLoginStrict(300);
    await waitFor(() => expect(router.state.location.pathname).toBe("/absen"), { timeout: 15_000 });
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
    expect(visited.length).toBeLessThanOrEqual(5);
  });

  it("ESS absenHome (/me tertunda) → /absen tanpa pemilih", async () => {
    narrow(false);
    mockPortalBackend({ role: "EMPLOYEE" });
    const { router, visited } = await formLoginStrict(300);
    await waitFor(() => expect(router.state.location.pathname).toBe("/absen"), { timeout: 15_000 });
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
    expect(visited.length).toBeLessThanOrEqual(5);
  });

  it("HR/atasan di layar lebar (/me tertunda) → pemilih, lalu HRIS → /", async () => {
    narrow(false);
    mockPortalBackend({ role: "MANAGER" });
    const { router, visited } = await formLoginStrict(300);
    await userEvent.click(await hrisButton());
    await waitFor(() => expect(router.state.location.pathname).toBe("/"), { timeout: 15_000 });
    expect(visited.filter((p) => p === "/pilih-aplikasi")).toHaveLength(1);
    expect(visited.length).toBeLessThanOrEqual(5);
  });

  it("login gagal tidak meninggalkan penanda; sesi aktif lalu buka /login → langsung tujuan", async () => {
    authState.session = null;
    const first = renderAt("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("NIP atau email"), "x@example.test");
    await user.type(screen.getByLabelText("Password"), "salah");
    await user.click(screen.getByRole("button", { name: "Masuk" }));
    await screen.findByText(/atau password salah/);
    first.unmount();
    authState.session = session;
    backend();
    const { router } = renderAt("/login?next=%2Fakun");
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
  });

  it("penanda dev milik akun lain tidak berlaku", async () => {
    markDevLogin("akun-lain");
    const { router } = renderAt("/login?next=%2Fakun");
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
  });

  it("reload sungguhan: penanda dev terpakai sekali; remount berikutnya menampilkan pemilih langsung", async () => {
    mockPortalBackend({ role: "EMPLOYEE" });
    markDevLogin("u");
    const first = renderAt("/pilih-aplikasi");
    await waitFor(() => expect(first.router.state.location.pathname).toBe("/absen"), {
      timeout: 15_000,
    });
    expect(sessionStorage.getItem("hris.fresh-login")).toBeNull();
    first.unmount();
    renderAt("/pilih-aplikasi");
    expect(await screen.findByRole("group", { name: "Pilih aplikasi" })).toBeInTheDocument();
  });
});

describe("drag pemilih: pointer utama & id", () => {
  const down = (g: Element, o: object = {}) =>
    fireEvent.pointerDown(g, {
      pointerId: 1,
      isPrimary: true,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
      clientX: 300,
      ...o,
    });
  const move = (g: Element, x: number, o: object = {}) =>
    fireEvent.pointerMove(g, {
      pointerId: 1,
      isPrimary: true,
      pointerType: "mouse",
      buttons: 1,
      clientX: x,
      ...o,
    });
  const hcActive = () => screen.queryByRole("button", { name: CARD_HC, pressed: true });

  it("lepas di luar dek sebelum ambang, lalu gerakan tanpa tombol → tidak berpindah", async () => {
    renderAt("/pilih-aplikasi");
    const g = await screen.findByRole("group", { name: "Pilih aplikasi" });
    down(g);
    fireEvent.pointerLeave(g, { pointerId: 1 });
    move(g, 100, { buttons: 0 });
    expect(hcActive()).not.toBeInTheDocument();
  });

  it("gerakan dengan buttons=0 membatalkan pelacakan", async () => {
    renderAt("/pilih-aplikasi");
    const g = await screen.findByRole("group", { name: "Pilih aplikasi" });
    down(g);
    move(g, 250, { buttons: 0 });
    move(g, 100);
    expect(hcActive()).not.toBeInTheDocument();
  });

  it("tombol kanan mouse dan pointer non-primer tidak memulai drag", async () => {
    renderAt("/pilih-aplikasi");
    const g = await screen.findByRole("group", { name: "Pilih aplikasi" });
    down(g, { button: 2 });
    move(g, 100);
    expect(hcActive()).not.toBeInTheDocument();
    down(g, { isPrimary: false, pointerId: 2 });
    move(g, 100, { pointerId: 2, isPrimary: false });
    expect(hcActive()).not.toBeInTheDocument();
  });

  it("tombol samping stylus (button != 0) tidak memulai drag", async () => {
    renderAt("/pilih-aplikasi");
    const g = await screen.findByRole("group", { name: "Pilih aplikasi" });
    down(g, { pointerType: "pen", button: 2 });
    move(g, 100, { pointerType: "pen" });
    expect(hcActive()).not.toBeInTheDocument();
    down(g, { pointerType: "pen", button: 5 });
    move(g, 100, { pointerType: "pen" });
    expect(hcActive()).not.toBeInTheDocument();
  });

  it("pointerup dari pointer lain tidak menghapus pelacakan; id cocok → berpindah", async () => {
    renderAt("/pilih-aplikasi");
    const g = await screen.findByRole("group", { name: "Pilih aplikasi" });
    down(g, { pointerType: "touch" });
    fireEvent.pointerUp(g, { pointerId: 2, isPrimary: false, pointerType: "touch" });
    fireEvent.pointerMove(g, {
      pointerId: 2,
      isPrimary: false,
      pointerType: "touch",
      clientX: 100,
    });
    expect(hcActive()).not.toBeInTheDocument();
    fireEvent.pointerMove(g, { pointerId: 1, isPrimary: true, pointerType: "touch", clientX: 200 });
    expect(await screen.findByRole("button", { name: CARD_HC, pressed: true })).toBeInTheDocument();
  });
});

describe("login form: urutan akun & sesi tab lain", () => {
  const sess = (id: string) => ({ access_token: `t-${id}`, user: { id } });
  let notify: ((e: string, s: unknown) => void) | undefined;

  beforeEach(() => {
    notify = undefined;
    supabaseMock.auth.onAuthStateChange.mockImplementation(((cb: typeof notify) => {
      notify = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
  });
  afterEach(() => {
    supabaseMock.auth.onAuthStateChange.mockImplementation(() => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    }));
  });

  async function fillAndSubmit() {
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("NIP atau email"), "x@example.test");
    await user.type(screen.getByLabelText("Password"), "rahasia-123");
    await user.click(screen.getByRole("button", { name: "Masuk" }));
  }

  it("akun A → keluar → login form akun B di tab yang sama → pemilih untuk B", async () => {
    authState.session = sess("a");
    const { router } = renderAt("/akun");
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
    // After sign-out the guard sends the user to /login.
    authState.session = null;
    notify?.("SIGNED_OUT", null);
    await screen.findByLabelText("NIP atau email", {}, { timeout: 15_000 });
    supabaseMock.auth.signInWithPassword.mockImplementationOnce((async () => {
      authState.session = sess("b");
      notify?.("SIGNED_IN", sess("b"));
      return { data: { session: sess("b") }, error: null };
    }) as never);
    await fillAndSubmit();
    expect(
      await screen.findByRole("group", { name: "Pilih aplikasi" }, { timeout: 15_000 }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/pilih-aplikasi");
  });

  it("sesi tab lain (id berbeda) tiba saat form berjalan → keputusan ditunda, tidak ada pemilih untuk akun itu", async () => {
    authState.session = null;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    supabaseMock.auth.signInWithPassword.mockImplementationOnce((async () => {
      authState.session = sess("lain");
      notify?.("SIGNED_IN", sess("lain"));
      await gate;
      authState.session = sess("b");
      notify?.("SIGNED_IN", sess("b"));
      return { data: { session: sess("b") }, error: null };
    }) as never);
    const { router } = renderAt("/login?next=%2Fakun");
    await fillAndSubmit();
    await waitFor(() => expect(supabaseMock.auth.signInWithPassword).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 300));
    // Keep the form visible until the sign-in result arrives.
    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
    release();
    // An account change clears the marker and sends the user directly to the destination.
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
  });

  it("form gagal saat sesi tab lain sudah ada → langsung ke tujuan, tanpa pemilih", async () => {
    authState.session = null;
    supabaseMock.auth.signInWithPassword.mockImplementationOnce((async () => {
      authState.session = sess("lain");
      notify?.("SIGNED_IN", sess("lain"));
      return { data: {}, error: { message: "Invalid login credentials" } };
    }) as never);
    const { router } = renderAt("/login?next=%2Fakun");
    await fillAndSubmit();
    await waitFor(() => expect(router.state.location.pathname).toBe("/akun"), { timeout: 15_000 });
    expect(screen.queryByRole("group", { name: "Pilih aplikasi" })).not.toBeInTheDocument();
  });
});
