import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { FilePicker } from "@/components/file-picker";
import { todayStatus } from "@/features/ess/pages/portal-home";
import type { Today } from "@/features/time-management/schemas";
import { today as base } from "./ess-portal-backend";

// ESS-D16: satu kalimat status di Beranda menggantikan banner "Belum Clock In"/"Waktunya Clock Out".
// Zona Asia/Makassar (UTC+8); shift HO 08:00–17:00, toleransi 15 menit.

const shift = {
  id: "s",
  code: "HO",
  startMinute: 480,
  endMinute: 1020,
  lateToleranceMin: 15,
};
const day = (over: Record<string, unknown>) =>
  ({
    ...base,
    roster: [{ date: "2026-10-21", code: "HO", shift }],
    offDay: false,
    ...over,
  }) as unknown as Today;
const at = (wita: string) => new Date(`2026-10-21T${wita}:00+08:00`);
const punchIn = {
  workDate: "2026-10-21",
  scheduledEnd: "2026-10-21T09:00:00.000Z",
  punches: [{ kind: "IN", at: "2026-10-21T00:02:00.000Z" }],
};

describe("todayStatus (Beranda portal)", () => {
  it("belum absen sebelum batas toleransi: kalimat netral + tombol Absen datang", () => {
    const s = todayStatus(day({}), at("08:10"));
    expect(s).toMatchObject({ schedule: "HO 08:00–17:00", text: "Belum absen", tone: "normal" });
    expect(s.action).toBe("IN");
  });

  it("lewat toleransi: peringatan Alpha tetap tersampaikan, tanpa banner", () => {
    const s = todayStatus(day({}), at("09:05"));
    expect(s.tone).toBe("danger");
    expect(s.text).toBe(
      "Belum absen · lewat 1 jam 5 menit dari jam masuk. Tanpa absen, hari ini dihitung Alpha.",
    );
    expect(s.action).toBe("IN");
  });

  it("sudah datang: jam datang; pulang dibuka nanti → tanpa tombol", () => {
    const s = todayStatus(
      day({ next: "OUT", openDay: punchIn, checkOutOpensAt: "2026-10-21T09:00:00.000Z" }),
      at("12:00"),
    );
    expect(s).toMatchObject({ text: "Datang 08.02 · pulang mulai 17.00", action: null });
  });

  it("jam pulang lewat: peringatan + tombol Absen pulang", () => {
    const s = todayStatus(day({ next: "OUT", openDay: punchIn }), at("17:30"));
    expect(s.tone).toBe("warning");
    expect(s.text).toMatch(/^Jam pulang 17.00 sudah lewat/);
    expect(s.action).toBe("OUT");
  });

  it("sedang istirahat → arahkan ke tab Absen", () => {
    const s = todayStatus(
      day({ next: "OUT", openDay: punchIn, breakState: "ON_BREAK" }),
      at("12:00"),
    );
    expect(s).toMatchObject({ text: "Datang 08.02 · sedang istirahat", action: "ABSEN" });
  });

  it("selesai hari ini: tanpa tombol", () => {
    const done = {
      ...punchIn,
      punches: [...punchIn.punches, { kind: "OUT", at: "2026-10-21T09:05:00.000Z" }],
    };
    const s = todayStatus(day({ next: "DONE", openDay: null, recent: [done] }), at("18:00"));
    expect(s).toMatchObject({ text: "Selesai · datang 08.02, pulang 17.05", action: null });
  });

  it("hari OFF → tab Absen (lembur hari libur)", () => {
    expect(todayStatus(base as unknown as Today, at("09:00"))).toMatchObject({
      schedule: "Libur (OFF)",
      action: "ABSEN",
    });
  });
});

function Picker() {
  const [file, setFile] = useState<File | null>(null);
  return (
    <>
      <label htmlFor="f">Lampiran</label>
      <FilePicker id="f" file={file} onChange={setFile} />
    </>
  );
}

describe("FilePicker (ESS-D19)", () => {
  it("teks Indonesia; menampilkan nama & ukuran; bisa dihapus", async () => {
    render(<Picker />);
    expect(screen.getByRole("button", { name: "Pilih foto/berkas" })).toBeInTheDocument();
    expect(screen.queryByText(/Browse|No file/)).not.toBeInTheDocument();
    await userEvent.upload(
      screen.getByLabelText("Lampiran"),
      new File(["x".repeat(2048)], "surat.pdf", { type: "application/pdf" }),
    );
    expect(screen.getByText("surat.pdf")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hapus berkas" }));
    expect(screen.queryByText("surat.pdf")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pilih foto/berkas" })).toBeInTheDocument();
  });
});
