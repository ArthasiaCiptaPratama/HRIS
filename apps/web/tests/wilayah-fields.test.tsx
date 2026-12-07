import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_WILAYAH,
  WilayahFields,
  type WilayahValue,
} from "@/features/onboarding/wilayah-fields";

// W1a (K1): wilayah bertingkat dari file statis; nama yang disimpan, tingkat bawah dikosongkan saat atas berganti,
// nilai di luar daftar / daftar gagal dimuat → ketik sendiri.
const FILES: Record<string, unknown> = {
  "provinsi.json": [
    ["35", "Jawa Timur"],
    ["33", "Jawa Tengah"],
  ],
  "kab/35.json": [["35.78", "Kota Surabaya"]],
  "kec/35.78.json": [["35.78.01", "Karang Pilang", [["35.78.01.1001", "Karang Pilang"]]]],
};
const fetched: string[] = [];

function stubFetch(fail = false) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.split(/kemendagri-2025-2430\//)[1] ?? "";
      fetched.push(path);
      const body = FILES[path];
      if (fail || body === undefined)
        return new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

let latest: WilayahValue = EMPTY_WILAYAH;
function Harness({ initial }: { initial: WilayahValue }) {
  const [value, setValue] = useState(initial);
  latest = value;
  return (
    <WilayahFields
      idPrefix="p-ktp"
      value={value}
      onChange={setValue}
      locked={{}}
      field={(id, label, control) => (
        <label htmlFor={id}>
          {label}
          {control}
        </label>
      )}
    />
  );
}
const renderWith = (initial: WilayahValue = EMPTY_WILAYAH) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness initial={initial} />
    </QueryClientProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  fetched.length = 0;
});

describe("WilayahFields", () => {
  it("memilih bertingkat, memuat per tingkat, dan menyimpan nama", async () => {
    stubFetch();
    const user = userEvent.setup();
    renderWith();
    await user.click(await screen.findByRole("button", { name: /^Provinsi/ }));
    await user.click(await screen.findByRole("option", { name: "Jawa Timur" }));
    expect(latest.province).toBe("Jawa Timur");
    expect(fetched).toEqual(["provinsi.json", "kab/35.json"]);
    await user.click(await screen.findByRole("button", { name: /^Kabupaten\/kota/ }));
    await user.click(await screen.findByRole("option", { name: "Kota Surabaya" }));
    await user.click(await screen.findByRole("button", { name: /^Kecamatan/ }));
    await user.click(await screen.findByRole("option", { name: "Karang Pilang" }));
    await user.click(await screen.findByRole("button", { name: /^Kelurahan\/desa/ }));
    await user.click(await screen.findByRole("option", { name: "Karang Pilang" }));
    expect(latest).toEqual({
      province: "Jawa Timur",
      city: "Kota Surabaya",
      district: "Karang Pilang",
      village: "Karang Pilang",
    });

    // Ganti provinsi → kab/kota, kecamatan, kel/desa dikosongkan.
    await user.click(screen.getByRole("button", { name: /^Provinsi/ }));
    await user.click(await screen.findByRole("option", { name: "Jawa Tengah" }));
    expect(latest).toEqual({ ...EMPTY_WILAYAH, province: "Jawa Tengah" });
  });

  it("nilai lama yang tidak ada di daftar langsung bisa diketik (tanpa diganti)", async () => {
    stubFetch();
    renderWith({ province: "JAWA TIMUR", city: "Kab. Sidoarjo", district: "", village: "" });
    await waitFor(() =>
      expect(screen.getByLabelText("Kabupaten/kota")).toHaveValue("Kab. Sidoarjo"),
    );
    expect(screen.getByLabelText("Provinsi")).toHaveValue("JAWA TIMUR");
    // Tidak terkunci → bisa kembali ke daftar; kab/kota yang tak cocok (dan di bawahnya) dikosongkan.
    await userEvent.setup().click(screen.getByRole("button", { name: "Pilih dari daftar" }));
    expect(latest.city).toBe("");
    expect(await screen.findByRole("button", { name: /^Kabupaten\/kota/ })).toBeInTheDocument();
  });

  it("tingkat terkunci yang tak cocok: tetap diketik, tanpa tombol kembali ke daftar", async () => {
    stubFetch();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WilayahFields
          idPrefix="p-dom"
          value={{ province: "KALTENG", city: "", district: "", village: "" }}
          onChange={() => {}}
          locked={{ province: true }}
          field={(id, label, control) => (
            <label htmlFor={id}>
              {label}
              {control}
            </label>
          )}
        />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText("Provinsi")).toBeDisabled());
    expect(screen.queryByRole("button", { name: "Pilih dari daftar" })).toBeNull();
  });

  it("ketik sendiri lalu kembali ke daftar: ketikan yang tidak cocok dikosongkan", async () => {
    stubFetch();
    const user = userEvent.setup();
    renderWith();
    await user.click(await screen.findByRole("button", { name: /Ketik sendiri/ }));
    await user.type(screen.getByLabelText("Provinsi"), "Jawa");
    expect(latest.province).toBe("Jawa");
    await user.click(screen.getByRole("button", { name: "Pilih dari daftar" }));
    expect(latest).toEqual(EMPTY_WILAYAH);
    expect(await screen.findByRole("button", { name: /^Provinsi/ })).toBeInTheDocument();
  });

  it("daftar gagal dimuat → kotak teks + pesan", async () => {
    stubFetch(true);
    const user = userEvent.setup();
    renderWith();
    expect(await screen.findByText(/gagal dimuat; ketik sendiri/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Provinsi"), "Papua Barat Daya");
    expect(latest.province).toBe("Papua Barat Daya");
  });
});
