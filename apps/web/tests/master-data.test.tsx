import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// Leaflet butuh browser sungguhan; di jsdom peta diganti tombol "klik peta" + tampilan titik/radius.
vi.mock("@/features/organization/components/geofence-map", () => ({
  GeofenceMap: ({
    point,
    radius,
    onPick,
  }: {
    point: { lat: number; lng: number } | null;
    radius: number | null;
    onPick: (p: { lat: number; lng: number }) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onPick({ lat: -1.5, lng: 116.25 })}>
        klik peta
      </button>
      <output aria-label="titik peta">
        {point ? `${point.lat},${point.lng}` : "kosong"}|{radius ?? "-"}
      </output>
    </div>
  ),
}));

// D-049: Administrasi › Master Data — SA kelola (tambah, ubah, arsip, hapus, gabungkan), HR lihat saja.
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
// ORG-D8: Grade tidak lagi dikelola di Master Data → contoh halaman generik memakai Homebase.
const homebase = {
  id: ID(1),
  name: "Jakarta Selatan",
  archived: false,
  employeeCount: 4,
  city: null,
  province: null,
  note: null,
};
const position = {
  id: ID(2),
  name: "Staff IT",
  archived: false,
  employeeCount: 2,
  departmentId: ID(3),
  departmentName: "Teknologi Informasi",
};
const department = {
  id: ID(3),
  name: "Teknologi Informasi",
  archived: false,
  employeeCount: 2,
  unitType: "DEPARTMENT",
  parentId: null,
  parentName: null,
  positionCount: 1,
};

type Call = { method: string; path: string; body: unknown };

/** fetch palsu yang membedakan method (POST/PATCH/DELETE) dan mencatat body. */
function mockFetch(role: ReturnType<typeof me>, lists: Record<string, unknown[]>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/me") return json(200, { data: role });
    if (path === "/health") return json(200, health);
    if (path === "/notifications")
      return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
    if (url.hostname === "nominatim.openstreetmap.org")
      return json(200, [
        { display_name: "Kuala Kapuas, Kalimantan Tengah", lat: "-3.0088", lon: "114.3878" },
      ]);
    if (method === "GET" && path.slice(1) in lists)
      return json(200, { data: lists[path.slice(1)] });
    if (method !== "GET")
      return json(method === "POST" && !path.includes("/", 1) ? 201 : 200, {
        data: { id: ID(9) },
      });
    return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("Master Data (D-049)", () => {
  it("SA: judul, breadcrumb Administrasi, tabel jabatan + departemennya, tombol tambah, menu Master Data", async () => {
    mockFetch(me("SUPER_ADMIN", true), { positions: [position], departments: [department] });
    renderAt("/master-data/jabatan");
    expect(await screen.findByRole("heading", { level: 1, name: "Jabatan" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(
      "Administrasi",
    );
    const table = await screen.findByRole("table", { name: "Daftar jabatan" });
    expect(await within(table).findByText("Staff IT")).toBeInTheDocument();
    expect(within(table).getByText("Teknologi Informasi")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tambah jabatan" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Site \/ lokasi kerja/ }).length).toBeGreaterThan(0);
  });

  it("ORG-D5: HR ber-izin mengubah zona unit PT-nya → PUT /departments/:id/zone; unit lain baca saja", async () => {
    const calls = mockFetch(me("HR_ADMIN"), {
      departments: [
        { ...department, zone: null, canEditZone: true },
        { ...department, id: ID(4), name: "Site Lain", zone: "SITE", canEditZone: false },
      ],
    });
    renderAt("/master-data/unit-organisasi");
    const table = await screen.findByRole("table", { name: /Daftar unit/i });
    expect(await within(table).findByText("Site")).toBeInTheDocument();
    await userEvent.click(
      within(table).getByRole("combobox", { name: "Zona Teknologi Informasi" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Site" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `/departments/${ID(3)}/zone`, body: { zone: "SITE" } },
      ]),
    );
    expect(within(table).queryByRole("combobox", { name: "Zona Site Lain" })).toBeNull();
  });

  it("HR: hanya melihat — tanpa tombol tambah & aksi, ada penjelasan", async () => {
    mockFetch(me("HR_ADMIN"), { homebases: [homebase] });
    renderAt("/master-data/homebase");
    const table = await screen.findByRole("table", { name: /Daftar homebase/ });
    expect(await within(table).findByText("Jakarta Selatan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tambah/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Aksi untuk/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Hanya Super Admin yang dapat mengubah master data/),
    ).toBeInTheDocument();
  });

  it("MANAGER tidak bisa membuka halaman master data", async () => {
    mockFetch(me("MANAGER", false, "emp-1"), { homebases: [homebase] });
    renderAt("/master-data/homebase");
    await waitFor(() =>
      expect(screen.queryByRole("heading", { level: 1, name: /Homebase/ })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("table", { name: /Daftar homebase/ })).not.toBeInTheDocument();
  });

  it("lokasi: geofence tidak lengkap ditolak di form; tempel koordinat mengisi latitude & longitude", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true), { "work-locations": [] });
    renderAt("/master-data/lokasi-kerja");
    await user.click(await screen.findByRole("button", { name: "Tambah lokasi" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nama"), "Site Kapuas");
    fireEvent.paste(within(dialog).getByLabelText("Latitude"), {
      clipboardData: { getData: () => "-2.2136, 113.9213" },
    });
    expect(within(dialog).getByLabelText("Latitude")).toHaveValue("-2.2136");
    expect(within(dialog).getByLabelText("Longitude")).toHaveValue("113.9213");
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    expect(
      await within(dialog).findByText(/Isi latitude, longitude, dan radius sekaligus/),
    ).toBeInTheDocument();
    expect(writes(calls)).toHaveLength(0);

    await user.type(within(dialog).getByLabelText("Radius (m)"), "150");
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({
      method: "POST",
      path: "/work-locations",
      body: { name: "Site Kapuas", latitude: -2.2136, longitude: 113.9213, radiusM: 150 },
    });
  });

  it("peta: klik mengisi latitude/longitude + radius bawaan 100 m; ketik angka menggeser titik; cari tempat", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true), { "work-locations": [] });
    renderAt("/master-data/lokasi-kerja");
    await user.click(await screen.findByRole("button", { name: "Tambah lokasi" }));
    const dialog = await screen.findByRole("dialog");
    const titik = await within(dialog).findByRole("status", { name: "titik peta" });
    expect(titik).toHaveTextContent("kosong|-");

    await user.click(within(dialog).getByRole("button", { name: "klik peta" }));
    expect(within(dialog).getByLabelText("Latitude")).toHaveValue("-1.5");
    expect(within(dialog).getByLabelText("Longitude")).toHaveValue("116.25");
    expect(within(dialog).getByLabelText("Radius (m)")).toHaveValue("100");
    expect(titik).toHaveTextContent("-1.5,116.25|100");

    // Ketik angka → titik peta mengikuti; radius yang sudah diisi tidak ditimpa klik berikutnya.
    const radius = within(dialog).getByLabelText("Radius (m)");
    await user.clear(radius);
    await user.type(radius, "250");
    const lat = within(dialog).getByLabelText("Latitude");
    await user.clear(lat);
    await user.type(lat, "-2.75");
    expect(titik).toHaveTextContent("-2.75,116.25|250");

    // Cari tempat (Nominatim) → pilih hasil → titik pindah.
    await user.type(within(dialog).getByLabelText("Cari tempat di peta"), "Kuala Kapuas");
    await user.click(within(dialog).getByRole("button", { name: "Cari" }));
    await user.click(
      await within(dialog).findByRole("button", { name: /Kuala Kapuas, Kalimantan/ }),
    );
    expect(within(dialog).getByLabelText("Latitude")).toHaveValue("-3.0088");
    expect(within(dialog).getByLabelText("Radius (m)")).toHaveValue("250");
    const search = calls.find((c) => c.path.startsWith("/search"));
    expect(search).toBeDefined();
  });

  it("D-050: /master-data/departemen dialihkan ke Unit Organisasi; kolom Jenis; induk tersaring sesuai jenis", async () => {
    const user = userEvent.setup();
    const directorate = {
      ...department,
      id: ID(5),
      name: "Direktorat Utama",
      unitType: "DIRECTORATE",
      positionCount: 0,
    };
    const calls = mockFetch(me("SUPER_ADMIN", true), { departments: [department, directorate] });
    renderAt("/master-data/departemen");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Unit organisasi" }),
    ).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Daftar unit organisasi" });
    expect(await within(table).findByText("Direktorat")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Tambah unit" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nama"), "Divisi Engineering");
    // Jenis Divisi → induk hanya Direktorat (Departemen tidak ditawarkan).
    await user.click(within(dialog).getByLabelText("Jenis unit"));
    await user.click(await screen.findByRole("option", { name: "Divisi" }));
    await user.click(within(dialog).getByLabelText(/Unit induk/));
    expect(await screen.findByRole("option", { name: /Direktorat Utama/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Teknologi Informasi/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /Direktorat Utama/ }));
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({
      method: "POST",
      path: "/departments",
      body: { name: "Divisi Engineering", unitType: "DIVISION", parentId: ID(5) },
    });
  });

  it("D-050: jabatan ber-level — kolom Level & level terkirim saat simpan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true), {
      positions: [{ ...position, level: "L1A" }],
      departments: [department],
    });
    renderAt("/master-data/jabatan");
    const table = await screen.findByRole("table", { name: "Daftar jabatan" });
    expect(await within(table).findByText("L1a · Staff / Officer")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tambah jabatan" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nama"), "Supervisor IT");
    await user.click(within(dialog).getByLabelText("Unit organisasi"));
    await user.click(await screen.findByRole("option", { name: /Teknologi Informasi/ }));
    await user.click(within(dialog).getByLabelText(/Level/));
    await user.click(await screen.findByRole("option", { name: "L3 · Supervisor / Manager" }));
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({
      name: "Supervisor IT",
      departmentId: ID(3),
      level: "L3",
    });
  });

  it("arsipkan lewat menu aksi + konfirmasi memanggil POST /:id/archive", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true), { homebases: [homebase] });
    renderAt("/master-data/homebase");
    await user.click(await screen.findByRole("button", { name: "Aksi untuk Jakarta Selatan" }));
    await user.click(await screen.findByRole("menuitem", { name: /Arsipkan/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("4 karyawan aktif masih memakai");
    await user.click(within(dialog).getByRole("button", { name: "Arsipkan" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "POST", path: `/homebases/${ID(1)}/archive`, body: undefined },
      ]),
    );
  });
  it("ORG-D8: tab Level (baca saja) — jumlah jabatan & karyawan per level; /grade dialihkan", async () => {
    mockFetch(me("HR_ADMIN"), {
      positions: [
        { ...position, level: "L3" },
        { ...position, id: ID(4), name: "Operator", employeeCount: 5, level: null },
      ],
    });
    renderAt("/master-data/grade");
    expect(await screen.findByRole("heading", { level: 1, name: "Level" })).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Daftar level" });
    const rowOf = (label: RegExp) => within(table).getByText(label).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(rowOf(/L3 · Supervisor/)).getAllByText("2")).toHaveLength(1));
    expect(within(rowOf(/L3 · Supervisor/)).getByText("1")).toBeInTheDocument();
    expect(within(rowOf(/Belum ber-level/)).getByText("5")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tambah/ })).not.toBeInTheDocument();
  });

  it("EXT-D7: Outsourcing/Vendor bukan pilihan kategori; kategori status lama terkunci; bukan tujuan gabung", async () => {
    const statusOf = (n: number, name: string, category: string | null) => ({
      id: ID(n),
      name,
      category,
      archived: false,
      employeeCount: 0,
    });
    mockFetch(me("SUPER_ADMIN", true), {
      "employment-statuses": [
        statusOf(1, "Vendor", "VENDOR"),
        statusOf(2, "Kontrak lama", null),
        statusOf(3, "Karyawan Tetap", "PERMANENT"),
      ],
    });
    renderAt("/master-data/status-kepegawaian");
    const open = async (name: string, item: RegExp) => {
      await userEvent.click(await screen.findByRole("button", { name: `Aksi untuk ${name}` }));
      await userEvent.click(await screen.findByRole("menuitem", { name: item }));
      return screen.findByRole("dialog");
    };
    const options = async (box: HTMLElement) => {
      await userEvent.click(box);
      const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
      await userEvent.keyboard("{Escape}");
      return names.join("|");
    };
    let dialog = await open("Kontrak lama", /Ubah/);
    expect(await options(within(dialog).getByRole("combobox", { name: /Kategori/ }))).not.toMatch(
      /Vendor|Outsourcing/,
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    dialog = await open("Vendor", /Ubah/);
    expect(within(dialog).getByRole("combobox", { name: /Kategori/ })).toBeDisabled();
    expect(within(dialog).getByText(/dicatat di Tenaga Kerja Eksternal/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    dialog = await open("Kontrak lama", /Gabungkan/);
    const targets = await options(within(dialog).getByRole("combobox"));
    expect(targets).toContain("Karyawan Tetap");
    expect(targets).not.toContain("Vendor");
  });

  it("EMP-D6: halaman Homebase (Kota, Provinsi, jumlah karyawan) & tambah mengirim body benar", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true), {
      homebases: [
        {
          id: ID(6),
          name: "Palangka Raya",
          archived: false,
          employeeCount: 7,
          city: "Palangka Raya",
          province: "Kalimantan Tengah",
          note: null,
        },
      ],
    });
    renderAt("/master-data/homebase");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Homebase (POH)" }),
    ).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Daftar homebase (poh)" });
    expect(await within(table).findByText("Kalimantan Tengah")).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Provinsi" })).toBeInTheDocument();
    expect(within(table).getByText("7")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Homebase \(POH\)/ }).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Tambah homebase" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nama"), "Sampit");
    await user.type(within(dialog).getByLabelText(/Kota/), "Kotawaringin Timur");
    await user.type(within(dialog).getByLabelText(/Provinsi/), "Kalimantan Tengah");
    await user.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: "/homebases",
      body: {
        name: "Sampit",
        city: "Kotawaringin Timur",
        province: "Kalimantan Tengah",
        note: null,
      },
    });
  });

  it("EMP-D6: HR hanya melihat halaman Homebase (tanpa tambah & aksi)", async () => {
    mockFetch(me("HR_ADMIN"), {
      homebases: [
        {
          id: ID(6),
          name: "Palangka Raya",
          archived: false,
          employeeCount: 0,
          city: null,
          province: null,
          note: null,
        },
      ],
    });
    renderAt("/master-data/homebase");
    const table = await screen.findByRole("table", { name: "Daftar homebase (poh)" });
    expect(await within(table).findByText("Palangka Raya")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tambah/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Aksi untuk/ })).not.toBeInTheDocument();
  });
});
