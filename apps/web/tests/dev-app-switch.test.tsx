import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DevAsPrompt,
  HC_DEV_URL_DEFAULT,
  hcDevUrl,
  OpenHcButton,
} from "@/features/system/components/dev-app-switch";
import { captureDevAs, PENDING_DEV_AS_KEY, parseDevAs } from "@/lib/dev-as";

// DEV-ONLY "pindah app" HRIS ⇄ HC Service: tombol Buka HC + penerima `?devAs=` (konfirmasi dulu).

const TAB_KEY = "sb-dev-tab-test";
vi.mock("@/lib/supabase", () => ({
  DEV_TAB_AUTH_KEY: "hris.dev.tabAuth",
  devTabAuthKey: "sb-dev-tab-test",
}));

// OpenHcButton membaca email sesi Supabase lewat useAuth (fallback bila tab tak memakai akun uji).
const authMock = vi.hoisted(() => ({ email: null as string | null }));
vi.mock("@/features/auth/auth-provider", () => ({
  useAuth: () => ({
    session: authMock.email ? { user: { email: authMock.email } } : null,
    loading: false,
    signOut: vi.fn(),
  }),
}));

const ACCOUNTS = [
  {
    email: "karyawan.lokal@arthasia.test",
    role: "EMPLOYEE",
    employeeId: "e1",
    fullName: "Rina Lestari",
  },
  { email: "hr.lokal@arthasia.test", role: "HR_ADMIN", employeeId: null, fullName: null },
];

function mockApi() {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/dev/test-accounts")) return Response.json({ data: ACCOUNTS });
    if (url.endsWith("/dev/test-session") && init?.method === "POST") {
      return Response.json({
        data: {
          access_token: "tok",
          user: { id: "akun-uji", email: "karyawan.lokal@arthasia.test" },
        },
      });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const tabAs = (email: string) =>
  sessionStorage.setItem(TAB_KEY, JSON.stringify({ user: { email } }));

beforeEach(() => {
  authMock.email = null;
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Buka HC", () => {
  it("URL bawaan localhost:5180; devAs hanya bila ada email", () => {
    expect(hcDevUrl(null)).toBe(`${HC_DEV_URL_DEFAULT}/`);
    expect(hcDevUrl("hr.lokal@arthasia.test")).toBe(
      "http://localhost:5180/?devAs=hr.lokal%40arthasia.test",
    );
  });

  it("VITE_HC_DEV_URL menimpa bawaan", () => {
    vi.stubEnv("VITE_HC_DEV_URL", "http://127.0.0.1:6000");
    expect(hcDevUrl(null)).toBe("http://127.0.0.1:6000/");
  });

  it.each(["localhost:5180", "http://", "bukan url", "javascript:alert(1)", " "])(
    "VITE_HC_DEV_URL salah isi (%s) → bawaan, tombol tidak error",
    (value) => {
      vi.stubEnv("VITE_HC_DEV_URL", value);
      expect(hcDevUrl(null)).toBe(`${HC_DEV_URL_DEFAULT}/`);
    },
  );

  it("tab akun uji → tab baru noopener dengan devAs", async () => {
    tabAs("manager.lokal@arthasia.test");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<OpenHcButton />);
    await userEvent.click(screen.getByRole("button", { name: /Buka HC/ }));
    expect(open).toHaveBeenCalledWith(
      "http://localhost:5180/?devAs=manager.lokal%40arthasia.test",
      "_blank",
      "noopener",
    );
  });

  it("email bukan akun uji tidak pernah masuk devAs", () => {
    expect(hcDevUrl("budi@perusahaan.co.id")).toBe("http://localhost:5180/");
  });

  it("login biasa di tab yang sebelumnya memakai akun uji → HC tanpa parameter", async () => {
    // Kunci sesi tab masih ada, tetapi isinya kini sesi akun biasa.
    tabAs("budi@perusahaan.co.id");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<OpenHcButton />);
    await userEvent.click(screen.getByRole("button", { name: /Buka HC/ }));
    expect(open).toHaveBeenCalledWith("http://localhost:5180/", "_blank", "noopener");
  });

  it("login biasa (tanpa kunci tab) memakai email sesi akun uji → devAs", async () => {
    authMock.email = "hr.lokal@arthasia.test";
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<OpenHcButton />);
    await userEvent.click(screen.getByRole("button", { name: /Buka HC/ }));
    expect(open).toHaveBeenCalledWith(
      "http://localhost:5180/?devAs=hr.lokal%40arthasia.test",
      "_blank",
      "noopener",
    );
  });

  it("login biasa dengan email sesi bukan akun uji → HC tanpa parameter", async () => {
    authMock.email = "budi@perusahaan.co.id";
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<OpenHcButton />);
    await userEvent.click(screen.getByRole("button", { name: /Buka HC/ }));
    expect(open).toHaveBeenCalledWith("http://localhost:5180/", "_blank", "noopener");
  });

  it("tab login biasa → HC tanpa parameter", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<OpenHcButton />);
    await userEvent.click(screen.getByRole("button", { name: /Buka HC/ }));
    expect(open).toHaveBeenCalledWith("http://localhost:5180/", "_blank", "noopener");
  });
});

describe("tangkap ?devAs=", () => {
  it("hanya email @arthasia.test (huruf kecil)", () => {
    expect(parseDevAs(" Karyawan.Lokal@Arthasia.TEST ")).toBe("karyawan.lokal@arthasia.test");
    expect(parseDevAs("orang@gmail.com")).toBeNull();
    expect(parseDevAs("x@arthasia.test.evil.com")).toBeNull();
    expect(parseDevAs("eyJhbGciOi.token")).toBeNull();
    expect(parseDevAs(null)).toBeNull();
  });

  it("valid → disimpan tertunda, parameter dihapus, query & hash lain tetap", () => {
    window.history.replaceState(null, "", "/karyawan?devAs=Karyawan.Lokal%40arthasia.test&x=1#h");
    expect(captureDevAs()).toBe("karyawan.lokal@arthasia.test");
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBe("karyawan.lokal@arthasia.test");
    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/karyawan?x=1#h");
  });

  it("tidak valid → parameter tetap dihapus, tidak disimpan", () => {
    window.history.replaceState(null, "", "/?devAs=orang%40gmail.com");
    expect(captureDevAs()).toBeNull();
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBeNull();
    expect(location.search).toBe("");
  });

  it("devAs baru tidak valid → permintaan lama dibatalkan", () => {
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hr.lokal@arthasia.test");
    window.history.replaceState(null, "", "/?devAs=orang%40gmail.com");
    expect(captureDevAs()).toBeNull();
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBeNull();
  });

  it("path berawalan // → parameter tetap terhapus, origin tidak berubah", () => {
    window.history.replaceState(null, "", "/.//karyawan?devAs=hr.lokal%40arthasia.test&x=1");
    expect(location.pathname).toBe("//karyawan");
    expect(captureDevAs()).toBe("hr.lokal@arthasia.test");
    expect(location.search).toBe("?x=1");
    expect(location.pathname).toBe("//karyawan");
    expect(location.origin).toBe(window.origin);
  });

  it("tanpa parameter → tidak berbuat apa-apa", () => {
    window.history.replaceState(null, "", "/absen?tab=1");
    expect(captureDevAs()).toBeNull();
    expect(location.search).toBe("?tab=1");
  });
});

describe("konfirmasi devAs", () => {
  it("menampilkan nama, Masuk → sesi akun uji tab ini", async () => {
    // Stub navigation in jsdom. Employee accounts go directly to Absen.
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = mockApi();
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "karyawan.lokal@arthasia.test");
    render(<DevAsPrompt local />);
    expect(await screen.findByText("Masuk sebagai Rina Lestari?")).toBeInTheDocument();
    expect(screen.getByText(/karyawan\.lokal@arthasia\.test · Karyawan/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Masuk" }));
    await waitFor(() => expect(sessionStorage.getItem("hris.dev.tabAuth")).toBe(TAB_KEY));
    expect(JSON.parse(sessionStorage.getItem(TAB_KEY) ?? "{}").access_token).toBe("tok");
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBeNull();
    const post = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/dev/test-session"));
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ email: "karyawan.lokal@arthasia.test" });
    expect(assign).toHaveBeenCalledWith("/absen");
  });

  it("konfirmasi akun HR menyiapkan penanda sesi dan membuka pemilih", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    mockApi();
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hr.lokal@arthasia.test");
    render(<DevAsPrompt local />);
    await userEvent.click(await screen.findByRole("button", { name: "Masuk" }));
    expect(sessionStorage.getItem("hris.fresh-login")).toBe("akun-uji");
    expect(assign).toHaveBeenCalledWith("/pilih-aplikasi");
  });

  it("tanpa nama → email; Batal → tidak membuat sesi", async () => {
    const fetchMock = mockApi();
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hr.lokal@arthasia.test");
    render(<DevAsPrompt local />);
    expect(await screen.findByText("Masuk sebagai hr.lokal@arthasia.test?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Batal" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/dev/test-session"))).toBe(false);
  });

  it("tab sudah memakai akun itu → tanpa konfirmasi", () => {
    const fetchMock = mockApi();
    tabAs("hr.lokal@arthasia.test");
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hr.lokal@arthasia.test");
    render(<DevAsPrompt local />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("DB/Auth bukan lokal → ditolak tanpa memanggil API", async () => {
    const fetchMock = mockApi();
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hr.lokal@arthasia.test");
    render(<DevAsPrompt local={false} />);
    expect(await screen.findByText(/hanya untuk DB & Auth lokal/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Masuk" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["API mati", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["API menolak", () => Promise.resolve(new Response(null, { status: 403 }))],
  ])('%s → pesan daftar tidak bisa dibaca, bukan "bukan akun uji"', async (_name, reply) => {
    vi.stubGlobal("fetch", vi.fn(reply));
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hr.lokal@arthasia.test");
    render(<DevAsPrompt local />);
    expect(await screen.findByText(/Daftar akun uji tidak bisa dibaca/)).toBeInTheDocument();
    expect(screen.queryByText(/bukan akun uji aktif/)).toBeNull();
    expect(sessionStorage.getItem(PENDING_DEV_AS_KEY)).toBeNull();
  });

  it("bukan akun uji aktif → ditolak", async () => {
    mockApi();
    sessionStorage.setItem(PENDING_DEV_AS_KEY, "hilang@arthasia.test");
    render(<DevAsPrompt local />);
    expect(
      await screen.findByText("hilang@arthasia.test bukan akun uji aktif."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Masuk" })).toBeNull();
  });
});
