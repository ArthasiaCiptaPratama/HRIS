import { matchRoutes, type RouteObject } from "react-router";
import { expect, it, vi } from "vitest";

// Separate file: the router module is evaluated with DEV=false, so it must not share the module cache
// with tests that render the DEV router.

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
  DEV_TAB_AUTH_KEY: "hris.dev.tabAuth",
  devTabAuthKey: null,
}));

it("bukan DEV → rute /pilih-aplikasi tidak terdaftar (jatuh ke penanganan tidak ditemukan biasa)", async () => {
  vi.stubEnv("DEV", false);
  const { routes } = await import("@/app/router");
  const paths = (rs: RouteObject[]): string[] =>
    rs.flatMap((r) => [...(r.path ? [r.path] : []), ...paths(r.children ?? [])]);
  expect(paths(routes)).not.toContain("/pilih-aplikasi");
  const matches = matchRoutes(routes, "/pilih-aplikasi") ?? [];
  expect(matches.at(-1)?.route.path).toBe("*");
  vi.unstubAllEnvs();
});
