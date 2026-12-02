import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";

// jsdom tidak punya API ini (dipakai Radix Popover).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

function Harness({ initial, onChange }: { initial: string; onChange: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <Label htmlFor="d">Tanggal cut-off</Label>
      <DatePicker
        id="d"
        value={value}
        defaultMonth="2026-11-01"
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
    </>
  );
}

describe("DatePicker", () => {
  it("menampilkan tanggal Indonesia, bukan format bawaan browser", () => {
    render(<Harness initial="2026-11-25" onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Tanggal cut-off" })).toHaveTextContent(
      "Rabu, 25 Nov 2026",
    );
  });

  it("kosong menampilkan placeholder; memilih tanggal mengirim ISO lalu menutup kalender", async () => {
    const onChange = vi.fn();
    render(<Harness initial="" onChange={onChange} />);
    const trigger = screen.getByRole("button", { name: "Tanggal cut-off" });
    expect(trigger).toHaveTextContent("Pilih tanggal");
    await userEvent.click(trigger);
    expect(screen.getByText("November 2026")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Jumat, 20 November 2026/ }));
    expect(onChange).toHaveBeenLastCalledWith("2026-11-20");
    expect(screen.queryByRole("grid")).toBeNull();
    expect(trigger).toHaveTextContent("Jumat, 20 Nov 2026");
  });
});
