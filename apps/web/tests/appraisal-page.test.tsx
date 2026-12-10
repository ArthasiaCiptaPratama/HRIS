import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { STORAGE_KEY } from "@/features/appraisal/storage";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// PK-D1–D10: halaman prototipe Penilaian Kinerja (hanya saat saklar `appraisalPrototype` aktif).

const ref = (id: string, name: string) => ({ id, name });
const person = (id: string, fullName: string, extra: Record<string, unknown> = {}) => ({
  id,
  employeeNumber: null,
  fullName,
  workEmail: null,
  phoneNumber: null,
  gender: null,
  joinDate: "2024-01-02",
  endDate: null,
  isActive: true,
  exitReason: null,
  employmentStatus: { id: "st", name: "Karyawan Tetap", category: "PERMANENT" },
  company: { id: "co", name: "PT Uji", code: "UJI" },
  position: ref("p-staff", "Staf Uji"),
  department: ref("d1", "Divisi Uji"),
  workLocation: null,
  grade: ref("g2", "Grade 2"),
  manager: null,
  photoUrl: null,
  ...extra,
});
const people: Record<string, ReturnType<typeof person>> = {
  e1: person("e1", "Karyawan Uji", { manager: ref("m1", "Penilai Uji") }),
  m1: person("m1", "Penilai Uji", {
    position: ref("p-head", "Kepala Uji"),
    grade: ref("g3", "Grade 3"),
    manager: ref("s1", "Superior Uji"),
  }),
  s1: person("s1", "Superior Uji", { position: ref("p-dir", "Direktur Uji"), grade: null }),
};
const detail = (p: ReturnType<typeof person>) => ({
  ...p,
  managerHasActiveAccount: null,
  emergencyPhone: null,
  emergencyContactName: null,
  emergencyContactRelationship: null,
  account: null,
  access: {
    manage: true,
    deactivate: false,
    personal: false,
    bank: false,
    print: false,
    photo: false,
  },
  educations: [],
  trainings: [],
  histories: [],
});

function mockFetch(role: ReturnType<typeof me>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname.replace("/api/v1", "");
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (path === "/me") return json(200, { data: role });
      if (path === "/health")
        return json(200, { data: { status: "ok", checks: { database: "ok" }, time: "x" } });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } });
      if (path === "/master-data")
        return json(200, {
          data: {
            companies: [{ id: "co", code: "UJI", name: "PT Uji" }],
            departments: [],
            positions: [],
            employmentStatuses: [],
            grades: [],
            workLocations: [],
          },
        });
      if (path === "/employees") {
        const rows = [people.e1];
        return json(200, { data: rows, meta: { page: 1, pageSize: 50, total: rows.length } });
      }
      const match = path.match(/^\/employees\/(\w+)$/);
      const found = match?.[1] ? people[match[1]] : undefined;
      if (found) return json(200, { data: detail(found) });
      return json(404, { error: { code: "NOT_FOUND", message: "Tidak ditemukan." } });
    }),
  );
}

beforeEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  authState.session = { access_token: "tok", user: { id: "u1" } };
});
afterEach(() => vi.unstubAllGlobals());

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Tambah penilaian/ }));
  const dialog = await screen.findByRole("dialog", { name: /Tambah penilaian kinerja/ });
  await user.click(within(dialog).getByRole("button", { name: "Pilih" }));
  const picker = await screen.findByRole("dialog", { name: /Pilih karyawan yang dinilai/ });
  await user.click(await within(picker).findByRole("button", { name: /Karyawan Uji/ }));
  return dialog;
}

describe.skipIf(!FEATURES.appraisalPrototype)("Penilaian Kinerja (prototipe PK)", () => {
  it("HR_ADMIN: pilih karyawan → auto-isi, penilai & superior default, hasil langsung, simpan, duplikat ditolak", async () => {
    mockFetch(me("HR_ADMIN"));
    const user = userEvent.setup();
    renderAt("/personal/penilaian-kinerja");
    expect(await screen.findByRole("heading", { name: "Penilaian Kinerja" })).toBeInTheDocument();
    expect(screen.getByText("Belum ada penilaian")).toBeInTheDocument();

    const dialog = await fillForm(user);
    expect(within(dialog).getByLabelText("Jabatan")).toHaveValue("Staf Uji");
    expect(within(dialog).getByLabelText("Grade")).toHaveValue("Grade 2");
    expect(within(dialog).getByLabelText("Divisi")).toHaveValue("Divisi Uji");
    // Penilai = atasan langsung, superior = atasan penilai (jabatan dari data HRIS).
    expect(await within(dialog).findByText("Kepala Uji")).toBeInTheDocument();
    expect(await within(dialog).findByText("Superior Uji")).toBeInTheDocument();
    expect(await within(dialog).findByText("Direktur Uji")).toBeInTheDocument();
    // Grade 2 → Grade 1&2 (11 kriteria).
    expect(within(dialog).getAllByRole("group")).toHaveLength(11);

    // Simpan tanpa nilai ditolak.
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    expect(await within(dialog).findByText(/11 kriteria yang belum dinilai/)).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    // Nilai 3 di semua kriteria → 33/44 = 75.00% Good.
    for (const radio of within(dialog).getAllByRole("radio", { name: /^3\./ }))
      await user.click(radio);
    expect(within(dialog).getByTestId("result-total")).toHaveTextContent("33 / 44");
    expect(within(dialog).getByTestId("result-percent")).toHaveTextContent("75.00%");
    expect(within(dialog).getByTestId("result-predikat")).toHaveTextContent("Good");
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));

    const row = await screen.findByRole("row", { name: /Karyawan Uji/ });
    expect(row).toHaveTextContent("33 / 44");
    expect(row).toHaveTextContent("75.00%");
    expect(row).toHaveTextContent("Good");
    expect(row).toHaveTextContent(/(Januari s\/d Juni|Juli s\/d Desember) \d{4}/);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored.items[0]).toMatchObject({
      templateCode: "G12",
      templateRevision: "RDA-FRM-HMC-06 Rev 00",
      appraiser: { name: "Penilai Uji", position: "Kepala Uji" },
    });

    // Periode sama untuk karyawan sama ditolak.
    const dup = await fillForm(user);
    expect(await within(dup).findByText(/sudah ada/)).toBeInTheDocument();
    for (const radio of within(dup).getAllByRole("radio", { name: /^2\./ }))
      await user.click(radio);
    await user.click(within(dup).getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(within(dup).getAllByText(/sudah ada/).length).toBeGreaterThan(0));
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").items).toHaveLength(1);
  }, 60_000);

  it("ubah rekaman yang sama tidak kena duplikat, hapus lewat dialog konfirmasi", async () => {
    mockFetch(me("SUPER_ADMIN", true));
    const user = userEvent.setup();
    renderAt("/personal/penilaian-kinerja");
    const dialog = await fillForm(user);
    for (const radio of within(dialog).getAllByRole("radio", { name: /^4\./ }))
      await user.click(radio);
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    expect(await screen.findByRole("row", { name: /Karyawan Uji/ })).toHaveTextContent("Excellent");

    await user.click(screen.getByRole("button", { name: /Ubah penilaian Karyawan Uji/ }));
    const edit = await screen.findByRole("dialog", { name: /Ubah penilaian kinerja/ });
    await user.click(within(edit).getAllByRole("radio", { name: /^3\./ })[0] as HTMLElement);
    await user.click(within(edit).getByRole("button", { name: "Simpan" }));
    expect(await screen.findByRole("row", { name: /Karyawan Uji/ })).toHaveTextContent("43 / 44");

    await user.click(screen.getByRole("button", { name: /Hapus penilaian Karyawan Uji/ }));
    const confirm = await screen.findByRole("dialog", { name: "Hapus penilaian?" });
    await user.click(within(confirm).getByRole("button", { name: "Hapus" }));
    expect(await screen.findByText("Belum ada penilaian")).toBeInTheDocument();
  }, 60_000);

  it("EMPLOYEE tidak bisa membuka halaman", async () => {
    mockFetch(me("EMPLOYEE", false, "e1"));
    renderAt("/personal/penilaian-kinerja");
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Penilaian Kinerja" })).not.toBeInTheDocument(),
    );
  });
});
