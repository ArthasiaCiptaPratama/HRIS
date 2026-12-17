import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUploadDocument } from "@/features/onboarding/api";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// EMP-D16: wizard menolak file terlalu besar sebelum meminta URL unggah — KTP 7 MB, lainnya 5 MB.
const MB = 1024 * 1024;
const pdf = (size: number) =>
  new File([new Uint8Array(size)], "dokumen.pdf", { type: "application/pdf" });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

describe("batas ukuran dokumen wizard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["KTP", 7, {}],
    ["KK", 5, {}],
    ["CERTIFICATE", 5, { trainingId: "00000000-0000-4000-8000-0000000003d1" }],
  ] as const)(
    "%s: tepat %i MB lanjut ke server, lebih 1 byte ditolak",
    async (type, max, extra) => {
      const fetchMock = vi.fn(async () => new Response("{}", { status: 500 }));
      vi.stubGlobal("fetch", fetchMock);
      const { result } = renderHook(() => useUploadDocument(), { wrapper });

      await expect(
        result.current.mutateAsync({ type, file: pdf(max * MB + 1), ...extra }),
      ).rejects.toThrow(`Ukuran maksimal ${max} MB.`);
      expect(fetchMock).not.toHaveBeenCalled();

      // Server palsu menjawab 500: yang diuji hanya bahwa file sebesar batas tidak ditahan di browser.
      await expect(
        result.current.mutateAsync({ type, file: pdf(max * MB), ...extra }),
      ).rejects.not.toThrow("Ukuran maksimal");
      expect(fetchMock).toHaveBeenCalled();
    },
  );
});
