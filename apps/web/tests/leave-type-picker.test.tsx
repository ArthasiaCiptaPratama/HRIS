import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CompactTypePicker,
  groupLeaveTypes,
  LeaveTypePicker,
  recentLeaveTypes,
} from "@/features/time-management/components/leave-type-picker";
import type { LeaveRequest, LeaveType } from "@/features/time-management/leave-api";

// TM-D77 — pemilih jenis dua langkah; saklar foto lokasi server diganti stub (logika asli di useLocationRule).
const server = vi.hoisted(() => ({ photoOn: true }));
vi.mock("@/features/time-management/components/location-photo", () => ({
  useLocationRule: () => ({ switchOn: server.photoOn }),
}));

const mk = (id: string, name: string, category: LeaveType["category"], extra = {}): LeaveType => ({
  id,
  code: id,
  name,
  category,
  maxDaysPerRequest: null,
  documentRequiredAfterDays: null,
  description: null,
  documentLabel: null,
  requiresLocationPhoto: false,
  isActive: true,
  sortOrder: 0,
  ...extra,
});

const annual = mk("a", "Cuti Tahunan", "ANNUAL");
const sick = mk("s", "Sakit", "SICK", {
  documentLabel: "Surat dokter",
  requiresLocationPhoto: true,
});
const permits = [
  mk("p1", "Izin menikah", "PERMIT", { maxDaysPerRequest: 3, description: "Pernikahan sendiri" }),
  mk("p2", "Izin duka keluarga inti", "PERMIT", { documentLabel: "Surat kematian" }),
  mk("p3", "Izin keluar kota", "PERMIT", { maxDaysPerRequest: 0 }),
];

describe("groupLeaveTypes / recentLeaveTypes", () => {
  it("kelompok dari category, berurutan, tanpa kelompok kosong/nonaktif", () => {
    const g = groupLeaveTypes([...permits, mk("x", "Mati", "SICK", { isActive: false }), annual]);
    expect(g.map((x) => x.category)).toEqual(["ANNUAL", "PERMIT"]);
  });

  it("terakhir dipakai: unik, terbaru dulu, maks 3, hanya yang aktif", () => {
    const req = (id: string, typeId: string, createdAt: string) =>
      ({ id, type: { id: typeId }, createdAt }) as unknown as LeaveRequest;
    const out = recentLeaveTypes(
      [
        req("1", "p1", "2026-01-01"),
        req("2", "a", "2026-03-01"),
        req("3", "a", "2026-02-01"),
        req("4", "s", "2026-04-01"),
        req("5", "p2", "2026-05-01"),
        req("6", "gone", "2026-06-01"),
      ],
      [annual, sick, ...permits],
    );
    expect(out.map((t) => t.id)).toEqual(["p2", "s", "a"]);
  });
});

describe("LeaveTypePicker (wizard)", () => {
  it("kelompok 1 jenis melewati langkah 2 dan Lanjut isi mengirim jenisnya", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <LeaveTypePicker types={[annual, sick, ...permits]} annualLeft={8} onConfirm={onConfirm} />,
    );
    expect(screen.getByText("Sisa 8 hari · memotong saldo")).toBeInTheDocument();
    expect(screen.getByText("Tidak memotong saldo · perlu Surat dokter")).toBeInTheDocument();
    expect(screen.getByText(/menikah, duka keluarga inti, … · 3 jenis/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Cuti tahunan/ }));
    expect(screen.getByRole("heading", { name: "Sebelum mulai" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Lanjut isi" }));
    expect(onConfirm).toHaveBeenCalledWith(annual);
  });

  it("kelompok Izin: langkah 2 menampilkan chip syarat; Kembali dan Ganti jenis", async () => {
    const user = userEvent.setup();
    render(<LeaveTypePicker types={[annual, ...permits]} onConfirm={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Izin/ }));
    expect(screen.getByRole("heading", { name: "Pilih jenis izin" })).toBeInTheDocument();
    expect(screen.getByText("Jatah 3 hari")).toBeInTheDocument();
    expect(screen.getByText("Berkas: Surat kematian")).toBeInTheDocument();
    expect(screen.getByText("Memotong cuti tahunan")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Cari izin/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Izin menikah/ }));
    expect(screen.getByRole("heading", { name: "Sebelum mulai" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ganti jenis" }));
    expect(screen.getByRole("heading", { name: "Pilih kelompok" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Izin/ }));
    await user.click(screen.getByRole("button", { name: "Kembali" }));
    expect(screen.getByRole("heading", { name: "Pilih kelompok" })).toBeInTheDocument();
  });

  it("kolom cari muncul bila lebih dari 6 jenis dan menyaring", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 7 }, (_, i) => mk(`m${i}`, `Izin lain ${i}`, "PERMIT"));
    render(
      <LeaveTypePicker
        types={[...many, mk("d", "Izin duka", "PERMIT", { description: "Keluarga meninggal" })]}
        onConfirm={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Izin/ }));
    await user.type(screen.getByPlaceholderText("Cari izin, mis. duka"), "duka");
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    await user.clear(screen.getByPlaceholderText("Cari izin, mis. duka"));
    await user.type(screen.getByPlaceholderText("Cari izin, mis. duka"), "zzz");
    expect(screen.getByText("Tidak ada jenis yang cocok.")).toBeInTheDocument();
  });

  it("Terakhir dipakai langsung ke Sebelum mulai; butir foto hanya bila jenis wajib DAN saklar server menyala", async () => {
    const user = userEvent.setup();
    server.photoOn = true;
    const { unmount } = render(
      <LeaveTypePicker types={[annual, sick, ...permits]} recent={[sick]} onConfirm={vi.fn()} />,
    );
    await user.click(
      within(screen.getByText("Terakhir dipakai").parentElement as HTMLElement).getByRole(
        "button",
        { name: "Sakit" },
      ),
    );
    expect(screen.getByText(/Foto lokasi dengan kamera/)).toBeInTheDocument();
    expect(screen.getByText("Surat dokter.")).toBeInTheDocument();
    unmount();
    server.photoOn = false;
    render(<LeaveTypePicker types={[annual, sick]} recent={[sick]} onConfirm={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Sakit" }));
    expect(screen.queryByText(/Foto lokasi dengan kamera/)).not.toBeInTheDocument();
    server.photoOn = true;
  });

  it("layout split: kelompok di kiri, jenis + syarat di kanan", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<LeaveTypePicker types={[annual, ...permits]} layout="split" onConfirm={onConfirm} />);
    await user.click(screen.getByRole("button", { name: /Izin/ }));
    await user.click(screen.getByRole("radio", { name: /Izin menikah/ }));
    await user.click(screen.getByRole("button", { name: "Lanjut isi" }));
    expect(onConfirm).toHaveBeenCalledWith(permits[0]);
  });

  it("memuat: skeleton, bukan daftar", () => {
    render(<LeaveTypePicker types={[]} loading onConfirm={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("CompactTypePicker", () => {
  it("daftar radio per kategori dengan opsi Belum tahu / isi nanti", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CompactTypePicker types={[annual, sick]} value="" onChange={onChange} allowNone />);
    expect(screen.getByRole("radio", { name: "Belum tahu / isi nanti" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /Sakit/ }));
    expect(onChange).toHaveBeenCalledWith("s");
  });
});
