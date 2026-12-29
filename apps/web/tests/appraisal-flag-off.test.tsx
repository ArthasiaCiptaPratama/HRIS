import { matchRoutes, type RouteObject } from "react-router";
import { expect, it, vi } from "vitest";

// File terpisah: router & saklar dievaluasi dengan DEV=false, jadi tidak boleh berbagi cache modul.

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
  DEV_TAB_AUTH_KEY: "hris.dev.tabAuth",
  devTabAuthKey: null,
}));

it("PK-D12: saklar `appraisal` mati → rute Penilaian Kinerja tidak terdaftar", async () => {
  vi.stubEnv("DEV", false);
  const { routes } = await import("@/app/router");
  const { FEATURES } = await import("@/app/feature-flags");
  expect(FEATURES.appraisal).toBe(false);
  const paths = (rs: RouteObject[]): string[] =>
    rs.flatMap((r) => [...(r.path ? [r.path] : []), ...paths(r.children ?? [])]);
  expect(paths(routes).join(" ")).not.toContain("penilaian-kinerja");
  for (const path of [
    "/personal/penilaian-kinerja",
    "/personal/penilaian-kinerja/x",
    "/personal/penilaian-kinerja/rekap",
  ]) {
    expect(matchRoutes(routes, path)?.at(-1)?.route.path).toBe("*");
  }
  // T3b: rute portal jatuh ke penangkap "*" milik /absen.
  expect(paths(routes)).not.toContain("penilaian");
  expect(matchRoutes(routes, "/absen/penilaian/x")?.at(-1)?.route.path).toBe("*");
  // T3c: tidak ada rute daftar milik sendiri.
  expect(paths(routes)).not.toContain("profil/penilaian");
  vi.unstubAllEnvs();
});
