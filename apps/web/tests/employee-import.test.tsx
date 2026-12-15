import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSelectedCompany } from "@/features/employee/company-scope";
import {
  FORM_ACP_KANDIDAT_HEADERS,
  FORM_ACP_KARYAWAN_HEADERS,
} from "../../../packages/shared/tests/fixtures/form-acp-headers";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// D-042 (web): halaman Import Data Karyawan — unggah → pemetaan otomatis → pratinjau → simpan.
// Validasi & penulisan sesungguhnya diuji di api (tests/integration/employee/import.test.ts).
const ACP = { id: "co-acp", code: "ACP", name: "PT Arthasia Cipta Pratama" };
const CD2 = { id: "co-cd2", code: "CD2", name: "PT Contoh Dua (Dummy)" };
const STATUSES = [
  { id: "st-1", name: "Karyawan Tetap", category: "PERMANENT" },
  { id: "st-2", name: "PKWT", category: "PKWT" },
];

const CSV = [
  "NO;NIK KARYAWAN;NAMA;JABATAN;DEPARTEMEN",
  "1;ACP-9001;Ani Contoh;Staff Uji;Divisi Uji",
  "2;ACP-9002;Budi Contoh;Staff Uji;Divisi Uji",
].join("\n");

const preview = {
  counts: { total: 2, create: 1, update: 0, skip: 0, error: 1, blank: 0, attachments: 0 },
  rows: [
    {
      sourceRow: 2,
      action: "CREATE",
      employeeNumber: "ACP-9001",
      fullName: "Ani Contoh",
      companyCode: "ACP",
      newEmployee: true,
      employmentStatusId: "st-1" as string | null,
      changes: [],
      issues: [],
      attachments: 0,
    },
    {
      sourceRow: 3,
      action: "ERROR",
      employeeNumber: "ACP-9002",
      fullName: "Budi Contoh",
      companyCode: "ACP",
      newEmployee: false,
      employmentStatusId: null as string | null,
      changes: [],
      issues: [{ field: "workEmail", code: "EMAIL_TAKEN", severity: "ERROR" }],
      attachments: 0,
    },
  ],
  // D-064: nilai Departemen/Divisi → unit organisasi (departemen baru tampil di blok unit).
  units: [
    {
      key: "divisiuji",
      name: "Divisi Uji",
      columns: ["departmentName"],
      rows: 1,
      status: "NEW",
      unitId: null,
      sameAs: null,
      create: { unitType: "DEPARTMENT", parentUnitId: null, parentKey: null },
      suggestions: [],
    },
  ],
  masterData: {
    departments: ["Divisi Uji"],
    positions: [{ department: "Divisi Uji", name: "Staff Uji" }],
    grades: [],
    workLocations: [],
    homebases: [] as string[],
  },
  skippedFields: ["ktpNumber"],
  previewHash: "hash-1",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function mockBackend({
  role = "HR_ADMIN" as "SUPER_ADMIN" | "HR_ADMIN" | "EMPLOYEE",
  companies = [ACP],
  commitStatus = [201],
  previewData = preview,
  holdPreview,
}: {
  role?: "SUPER_ADMIN" | "HR_ADMIN" | "EMPLOYEE";
  companies?: (typeof ACP)[];
  commitStatus?: number[];
  previewData?: typeof preview;
  /** Pratinjau ulang (setelah yang pertama) menunggu janji ini → meniru server lambat. */
  holdPreview?: () => Promise<void>;
} = {}) {
  let previews = 0;
  const requests: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const path = url.pathname.replace("/api/v1", "");
      requests.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === "/me") return json(200, { data: me(role) });
      if (path === "/health")
        return json(200, { data: { status: "ok", checks: { database: "ok" }, time: "x" } });
      if (path === "/notifications")
        return json(200, { data: [], meta: { page: 1, pageSize: 5, total: 0, unreadCount: 0 } });
      if (path === "/master-data")
        return json(200, {
          data: {
            companies,
            departments: [
              { id: "d1", name: "Operasional", parentId: null, unitType: "DEPARTMENT" },
            ],
            positions: [],
            employmentStatuses: STATUSES,
            grades: [],
            workLocations: [],
            homebases: [{ id: "hb-1", name: "Palangka Raya", city: null, province: null }],
          },
        });
      if (path.startsWith("/employee-imports/mappings/"))
        return method === "PUT"
          ? json(200, { data: { signature: "s", mapping: {}, updatedAt: "2026-09-30T00:00:00Z" } })
          : json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
      if (path === "/employee-imports/attachments/open") return json(200, { data: [] });
      if (path === "/employee-imports/preview") {
        if (previews++ > 0 && holdPreview) await holdPreview();
        return json(200, { data: previewData });
      }
      // D-060: lampiran job-1 — satu masih menunggu; panggilan proses tidak pernah selesai (sedang berjalan).
      if (path === "/employee-imports/job-1/attachments")
        return json(200, {
          data: {
            jobId: "job-1",
            driveConfigured: true,
            counts: { total: 1, pending: 1, done: 0, skipped: 0, failed: 0 },
            items: [
              {
                id: "a1",
                sourceRow: 2,
                employeeNumber: "ACP-9001",
                fullName: "Ani Contoh",
                field: "attachPhoto",
                target: "PHOTO",
                fileCount: 1,
                status: "PENDING",
                reason: null,
              },
            ],
          },
        });
      if (path === "/employee-imports/job-1/attachments/process")
        return new Promise<Response>(() => {});
      if (path === "/employee-imports" && method === "POST") {
        const status = commitStatus.shift() ?? 201;
        return status === 409
          ? json(409, { error: { code: "PREVIEW_STALE", message: "Data berubah", requestId: "r" } })
          : json(201, { data: { jobId: "job-1", counts: previewData.counts } });
      }
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  return requests;
}

const csvFile = (name = "karyawan.csv", content = CSV) =>
  new File([content], name, { type: "text/csv" });

function acpFormCsv(headers: string[]): string {
  const cell = (header: string, row: number) => {
    const h = header.toLowerCase().split(/\r?\n|_x000a_/i)[0] ?? "";
    if (/timestamp|stempel waktu|cap waktu/.test(h)) return `2026-12-0${row} 08:00:00`;
    if (/^nip/.test(h)) return `ACP-IMP-D7-${row}`;
    if (/^nik\b/.test(h)) return `647200000000000${row}`;
    if (/email/.test(h)) return `dummy${row}@example.test`;
    if (/tanggal|date/.test(h)) return "14/02/1995";
    if (/jenis kelamin 2/.test(h)) return "Laki-laki";
    if (/jenis kelamin/.test(h)) return "Perempuan";
    if (/no\.? hp|no telepon|nomor telepon/.test(h)) return "081200000301";
    if (/usia/.test(h)) return "35";
    if (/tahun/.test(h)) return "2020";
    if (/agama/.test(h)) return "Islam";
    if (/status perkawinan/.test(h)) return "Menikah";
    if (/\?$/.test(h)) return "Ya";
    if (
      /^(foto|unggah|upload|ktp|npwp 2|kartu keluarga|ijazah|buku rekening|sertifikasi|smkp|smk3|proper|iso|sim [ac])/.test(
        h,
      )
    )
      return "";
    return `Dummy ${row}`;
  };
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  return [
    headers.map(quote).join(";"),
    ...[1, 2, 3].map((row) => headers.map((header) => quote(cell(header, row))).join(";")),
  ].join("\n");
}

// Paket B (IMP-D6): sel grid Pratinjau berdasarkan urutan baris tampil & judul kolom.
const sheet = () => screen.getByRole("grid", { name: "Pratinjau baris import" });
function cell(rowIndex: number, header: string): HTMLElement {
  const head = within(sheet())
    .getAllByRole("columnheader")
    .find((h) => h.textContent?.trim() === header);
  if (!head) throw new Error(`kolom ${header} tidak ada`);
  const col = Number(head.getAttribute("aria-colindex")) - 1;
  const el = sheet().querySelector<HTMLElement>(`[data-row="${rowIndex}"] [data-col="${col}"]`);
  if (!el) throw new Error(`sel ${rowIndex}:${header} tidak ada`);
  return el;
}
const lastPreview = (requests: { path: string; body: unknown }[]) =>
  requests.filter((r) => r.path === "/employee-imports/preview").at(-1)?.body as {
    rows: { sourceRow: number; raw: Record<string, unknown> }[];
  } & Record<string, unknown>;

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  setSelectedCompany(null);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("Import Data Karyawan", () => {
  it.each([
    ["Formulir Data Karyawan", FORM_ACP_KARYAWAN_HEADERS],
    ["Formulir Data Kandidat", FORM_ACP_KANDIDAT_HEADERS],
  ])(
    "Form ACP %s dilewati otomatis saat judul dan isi sintetis diunggah",
    async (_name, headers) => {
      mockBackend();
      const user = userEvent.setup();
      renderAt("/personal/import");
      await user.upload(
        await screen.findByLabelText("Pilih file import"),
        csvFile("form-acp-sintetis.csv", acpFormCsv(headers)),
      );
      expect(await screen.findByText(/siap disimpan/)).toBeInTheDocument();
      const stepper = screen.getByRole("list", { name: "Langkah import" });
      expect(within(stepper).queryByText(/Pemetaan/)).not.toBeInTheDocument();
    },
  );

  it("menampilkan dan mengubah baris judul kolom yang ditemukan otomatis", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    const content = [
      "Karyawan ACP",
      "Ekspor sintetis",
      "Catatan",
      "NIP;NAMA;JABATAN;Kolom tidak dikenal",
      "ACP-1001;Ani Contoh;Staff Uji;dummy",
      "ACP-1002;Budi Contoh;Staff Uji;dummy",
    ].join("\n");
    await user.upload(
      await screen.findByLabelText("Pilih file import"),
      csvFile("kop.csv", content),
    );
    expect(await screen.findByText(/judul kolom di baris 4/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ubah" }));
    const headerSelect = screen.getByRole("combobox", { name: "Baris judul kolom" });
    await user.click(headerSelect);
    await user.click(await screen.findByRole("option", { name: "Baris 1" }));
    await waitFor(() => expect(screen.queryByText(/judul kolom di baris/)).not.toBeInTheDocument());
    expect(screen.getByRole("combobox", { name: "Baris judul kolom" })).toHaveTextContent(
      "Baris 1",
    );
  });

  it("baris judul pertama tidak menampilkan pilihan baris judul", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await user.click(await screen.findByRole("button", { name: "Ubah" }));
    expect(screen.queryByText(/judul kolom di baris/)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Baris judul kolom" })).not.toBeInTheDocument();
  });

  it("D-060: tanpa perubahan data tetapi ada lampiran Drive → tetap bisa disimpan", async () => {
    const onlyAttachments = {
      ...preview,
      counts: { ...preview.counts, create: 0, error: 0, skip: 2, attachments: 3 },
      rows: preview.rows.map((r) => ({ ...r, action: "SKIP", issues: [], attachments: 1 })),
    };
    mockBackend({ previewData: onlyAttachments });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    expect(
      await screen.findByText(/3 foto\/dokumen dari Google Drive diambil setelah disimpan/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Simpan 3 lampiran" })).toBeEnabled();
  });

  it("HR: unggah CSV → kolom dikenali otomatis → pratinjau → simpan; PT tunggal terisi otomatis", async () => {
    const requests = mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import?dari=pkwt");
    // IMP-D5: stepper 4 langkah sejak awal (Pemetaan hanya disisipkan bila perlu).
    expect(
      within(await screen.findByRole("list", { name: "Langkah import" })).queryByText(/Pemetaan/),
    ).not.toBeInTheDocument();

    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());

    // IMP-D5: semua kolom dikenali + ada NIP → langkah Pemetaan dilewati otomatis (kolom NO diabaikan,
    // NIK KARYAWAN → nomor induk, NAMA → nama lengkap); stepper tinggal 4 langkah.
    expect(await screen.findByText(/siap disimpan/)).toBeInTheDocument();
    expect(screen.getByText(/✔ 4 kolom dikenali/)).toBeInTheDocument();
    const stepper = screen.getByRole("list", { name: "Langkah import" });
    expect(within(stepper).queryByText(/Pemetaan/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pilih kolom mana yang berisi/)).not.toBeInTheDocument();
    // Pratinjau dibuka dengan "Semua" (bukan hanya Error) supaya pilihan per baris terlihat.
    expect(screen.getByRole("button", { name: /^Semua/ })).toHaveAttribute("aria-pressed", "true");

    const previewReq = requests.find((r) => r.path === "/employee-imports/preview");
    const body = previewReq?.body as {
      mode: string;
      companyId?: string;
      rows: { sourceRow: number; raw: Record<string, unknown> }[];
    };
    expect(body.mode).toBe("UPSERT");
    expect(body.companyId).toBe(ACP.id);
    expect(body.rows).toHaveLength(2);
    expect(body.rows[0]).toEqual({
      sourceRow: 2,
      raw: {
        employeeNumber: "ACP-9001",
        fullName: "Ani Contoh",
        positionName: "Staff Uji",
        departmentName: "Divisi Uji",
      },
    });
    // Profil pemetaan disimpan untuk file berformat sama.
    expect(
      requests.some((r) => r.method === "PUT" && r.path.startsWith("/employee-imports/mappings/")),
    ).toBe(true);

    // Tidak ada pilihan wajib → langkah Lengkapi data dilewati, langsung Pratinjau. Ringkasan
    // pengaturan, kolom sensitif dilewati, masalah per baris dengan letak kolom.
    expect(screen.queryByText("Lengkapi data", { selector: "h2" })).not.toBeInTheDocument();
    expect(screen.getByText(/1 nilai unit \(1 unit baru\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/kolom data pribadi tidak tersimpan untuk akun Anda/),
    ).toBeInTheDocument();
    // IMP-D5: baris error dirangkum di atas tabel dengan pesan sehari-hari + nama isian & kolom.
    const fix = screen.getByRole("region", { name: "Perlu diperbaiki" });
    expect(within(fix).getByText(/Perlu diperbaiki \(1 baris\)/)).toBeInTheDocument();
    expect(within(fix).getByText(/Email sudah dipakai/)).toBeInTheDocument();
    expect(within(fix).getByRole("button", { name: "Unduh 1 baris" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Simpan 1 karyawan" }));
    // IMP-D5: ada baris yang perlu diperbaiki → konfirmasi simpan.
    const save = await screen.findByRole("dialog", { name: "Simpan 1 karyawan?" });
    expect(
      within(save).getByText(/1 baris yang perlu diperbaiki tidak ikut disimpan/),
    ).toBeInTheDocument();
    expect(within(save).getByRole("button", { name: /Unduh 1 baris/ })).toBeInTheDocument();
    await user.click(within(save).getByRole("button", { name: "Ya, simpan 1" }));
    expect(await screen.findByText("Import selesai")).toBeInTheDocument();
    const commitReq = requests.find((r) => r.path === "/employee-imports" && r.method === "POST");
    expect(commitReq?.body).toMatchObject({ previewHash: "hash-1" });
    expect(screen.getByRole("link", { name: /Lihat Data Karyawan Aktif/ })).toHaveAttribute(
      "href",
      "/personal/pegawai-aktif/pkwt",
    );
  });

  it("EMP-D13: Import Data Magang mengirim population INTERNSHIP di pratinjau & simpan; tanpa pilihan status", async () => {
    const requests = mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import-magang?dari=magang");
    expect(await screen.findByRole("heading", { name: "Import Data Magang" })).toBeInTheDocument();
    expect(screen.getByTestId("intern-import-note")).toHaveTextContent(/otomatis Magang/);
    expect(
      screen.getAllByRole("link", { name: "Data Magang" }).map((a) => a.getAttribute("href")),
    ).toContain("/personal/pegawai-aktif/magang");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    expect(await screen.findByText(/siap disimpan/)).toBeInTheDocument();
    expect(screen.getByText(/status: Magang/)).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Status/ })).not.toBeInTheDocument();
    const previewReq = requests.find((r) => r.path === "/employee-imports/preview");
    expect(previewReq?.body).toMatchObject({ population: "INTERNSHIP" });
    expect(previewReq?.body).not.toHaveProperty("defaultEmploymentStatusId");
    await user.click(screen.getByRole("button", { name: "Simpan 1 karyawan" }));
    await user.click(await screen.findByRole("button", { name: "Ya, simpan 1" }));
    expect(await screen.findByText("Import selesai")).toBeInTheDocument();
    const commitReq = requests.find((r) => r.path === "/employee-imports" && r.method === "POST");
    expect(commitReq?.body).toMatchObject({ population: "INTERNSHIP", previewHash: "hash-1" });
  });

  it("EMP-D13: import biasa tidak mengirim population & menampilkan label USE_INTERN_IMPORT", async () => {
    const withIntern = {
      ...preview,
      rows: preview.rows.map((r, i) =>
        i === 1
          ? {
              ...r,
              issues: [
                { field: "employmentStatusText", code: "USE_INTERN_IMPORT", severity: "ERROR" },
              ],
            }
          : r,
      ),
    };
    const requests = mockBackend({ previewData: withIntern as unknown as typeof preview });
    const user = userEvent.setup();
    renderAt("/personal/import");
    expect(
      await screen.findByRole("heading", { name: "Import Data Karyawan" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("intern-import-note")).not.toBeInTheDocument();
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    expect((await screen.findAllByText(/Gunakan Import Data Magang/)).length).toBeGreaterThan(0);
    const previewReq = requests.find((r) => r.path === "/employee-imports/preview");
    expect(previewReq?.body).not.toHaveProperty("population");
  });

  it("lampiran masih diproses: status jujur, Import file lain minta konfirmasi lalu kembali ke Unggah", async () => {
    mockBackend({
      previewData: { ...preview, counts: { ...preview.counts, attachments: 1 } },
    });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await user.click(await screen.findByRole("button", { name: "Simpan 1 karyawan + 1 lampiran" }));
    // IMP-D5: ada baris yang perlu diperbaiki → konfirmasi simpan.
    await user.click(await screen.findByRole("button", { name: "Ya, simpan 1" }));

    expect(await screen.findByText("Data karyawan tersimpan")).toBeInTheDocument();
    expect(screen.getByText("Memproses lampiran")).toBeInTheDocument();
    expect(await screen.findByText("Mengunduh…")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Import file lain/ }));
    const dialog = await screen.findByRole("dialog", { name: "Foto & dokumen masih diambil" });
    await user.click(within(dialog).getByRole("button", { name: "Tetap di sini" }));
    expect(screen.getByText("Data karyawan tersimpan")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Import file lain/ }));
    await user.click(await screen.findByRole("button", { name: "Ya, import file lain" }));
    expect(await screen.findByLabelText("Pilih file import")).toBeInTheDocument();
  });

  it("commit 409 (data berubah sejak pratinjau) → pratinjau diulang, lalu simpan lagi berhasil", async () => {
    const requests = mockBackend({ commitStatus: [409, 201] });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await user.click(await screen.findByRole("button", { name: "Simpan 1 karyawan" }));
    // IMP-D5: ada baris yang perlu diperbaiki → konfirmasi simpan.
    await user.click(await screen.findByRole("button", { name: "Ya, simpan 1" }));
    await waitFor(() =>
      expect(requests.filter((r) => r.path === "/employee-imports/preview")).toHaveLength(2),
    );
    await user.click(await screen.findByRole("button", { name: "Simpan 1 karyawan" }));
    // IMP-D5: ada baris yang perlu diperbaiki → konfirmasi simpan.
    await user.click(await screen.findByRole("button", { name: "Ya, simpan 1" }));
    expect(await screen.findByText("Import selesai")).toBeInTheDocument();
  });

  it("pemetaan: daftar field baru dipasang saat dibuka, bisa dicari, dan pilihan manual tercatat", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    // Pemetaan dilewati otomatis → "Ubah" membukanya lagi (dan langkahnya kembali ke stepper).
    await user.click(await screen.findByRole("button", { name: "Ubah" }));
    expect(
      within(screen.getByRole("list", { name: "Langkah import" })).getByText(/Pemetaan/),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Lihat / ubah rincian" }));
    await screen.findByRole("table", { name: "Pemetaan kolom" });
    // Tertutup: tidak ada pilihan field di DOM (penyebab lag pada file ratusan kolom).
    expect(screen.queryAllByRole("option")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Field untuk kolom A" }));
    await user.type(screen.getByRole("textbox", { name: "Cari pilihan" }), "nama panggilan");
    await user.click(screen.getByRole("option", { name: /Nama panggilan/ }));
    expect(screen.getByRole("button", { name: "Field untuk kolom A" })).toHaveTextContent(
      "Nama panggilan",
    );
    expect(screen.getByText("Dipilih manual")).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("D-062/D-064: pilihan wajib → langkah Lengkapi data; lanjut terkunci; status bawaan & saran unit dikirim", async () => {
    const pending = {
      ...preview,
      counts: { ...preview.counts, create: 0, error: 2 },
      rows: preview.rows.map((r) => ({
        ...r,
        action: "ERROR",
        newEmployee: true,
        employmentStatusId: null,
        issues: [{ field: "employmentStatusText", code: "CATEGORY_REQUIRED", severity: "ERROR" }],
      })),
      units: [
        {
          key: "hrga",
          name: "HRGA",
          columns: ["departmentName"],
          rows: 2,
          status: "NEEDS_REVIEW",
          unitId: null,
          sameAs: null,
          create: null,
          suggestions: [{ unitId: "dept-hr", key: null, name: "HR & GA", reason: "CONTAINS" }],
        },
      ],
    };
    const requests = mockBackend({ previewData: pending as unknown as typeof preview });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());

    expect(await screen.findByText("Lengkapi data", { selector: "h2" })).toBeInTheDocument();
    expect(screen.getByText(/2 karyawan baru belum punya status/)).toBeInTheDocument();
    expect(screen.getByText("— 1 perlu dipilih")).toBeInTheDocument();
    expect(screen.getByText("2 hal perlu dipilih")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lanjut" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Pakai saran untuk 1 nilai/ }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({ unitMapping: { hrga: { unitId: "dept-hr" } } });
    });

    await user.click(screen.getByRole("combobox", { name: "Status kepegawaian bawaan" }));
    await user.click(await screen.findByRole("option", { name: "PKWT" }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({ defaultEmploymentStatusId: "st-2" });
    });

    // IMP-D5: sudah ada pilihan → "Ganti file" minta konfirmasi; Batal mempertahankan langkah.
    await user.click(screen.getByRole("button", { name: "Kembali" }));
    await user.click(await screen.findByRole("button", { name: /Ganti file/ }));
    const dialog = await screen.findByRole("dialog", { name: "Ganti file?" });
    await user.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(screen.getByRole("button", { name: /Ganti file/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Ganti file/ }));
    await user.click(await screen.findByRole("button", { name: "Ya, ganti file" }));
    expect(await screen.findByLabelText("Pilih file import")).toBeInTheDocument();
  });

  it("IMP-D5: Ganti file tanpa pilihan apa pun langsung kembali ke Unggah (tanpa dialog)", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await user.click(await screen.findByRole("button", { name: "Ubah" }));
    await user.click(await screen.findByRole("button", { name: /Ganti file/ }));
    expect(screen.queryByRole("dialog", { name: "Ganti file?" })).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Pilih file import")).toBeInTheDocument();
  });

  it("EMP-D6: homebase baru tampil di master data baru; pemetaan ke homebase yang ada dikirim", async () => {
    const withHomebase = {
      ...preview,
      counts: { ...preview.counts, create: 0, error: 2 },
      rows: preview.rows.map((r) => ({
        ...r,
        action: "ERROR",
        newEmployee: true,
        employmentStatusId: null,
        issues: [{ field: "employmentStatusText", code: "CATEGORY_REQUIRED", severity: "ERROR" }],
      })),
      masterData: { ...preview.masterData, homebases: ["Palangkaraya"] },
    };
    const requests = mockBackend({ previewData: withHomebase as unknown as typeof preview });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());

    expect(await screen.findByText("Lengkapi data", { selector: "h2" })).toBeInTheDocument();
    // IMP-D5: daftar master baru selalu terlihat; yang mirip data lama diberi tanda + "Pakai yang ada".
    const fresh = screen.getByRole("region", { name: "Akan dibuat baru" });
    expect(within(fresh).getByText("Akan dibuat baru (2)")).toBeInTheDocument();
    expect(within(fresh).getByText(/Mirip: Palangka Raya/)).toBeInTheDocument();
    expect(
      within(fresh).getByRole("combobox", { name: "Pemetaan Homebase: Palangkaraya" }),
    ).toBeInTheDocument();
    await user.click(within(fresh).getByRole("button", { name: "Pakai yang ada" }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({
        masterDataMapping: { homebases: { palangkaraya: "hb-1" } },
      });
    });
  });

  it("D-062: status per baris di Pratinjau", async () => {
    const noStatus = {
      ...preview,
      rows: preview.rows.map((r) => ({ ...r, newEmployee: true, employmentStatusId: null })),
    };
    const requests = mockBackend({ previewData: noStatus });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    // Paket B: status per baris = sel pilihan di grid (klik dua kali → daftar).
    await screen.findByText(/siap disimpan/);
    await user.dblClick(cell(1, "Status"));
    expect(screen.getByRole("combobox", { name: "Status baris 3" })).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "PKWT" }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({ employmentStatusOverrides: { "3": "st-2" } });
    });
  });

  it("IMP-D2: mode Isi yang kosong saja dikirim; Pratinjau menampilkan Diisi & Dibiarkan", async () => {
    const fill = {
      ...preview,
      counts: { ...preview.counts, update: 1, error: 0 },
      rows: [
        preview.rows[0],
        {
          ...preview.rows[1],
          action: "UPDATE",
          issues: [],
          changes: ["workLocationName", "originCity"],
          kept: ["positionName", "phoneNumber"],
          deactivate: { reason: "RESIGNATION", date: "2026-05-31" },
        },
      ],
    } as unknown as typeof preview;
    const requests = mockBackend({ previewData: fill });
    const user = userEvent.setup();
    renderAt("/personal/import");
    // IMP-D5 (pengguna 2026-11-24): tiga pilihan mode selalu tampil tanpa klik "Ubah".
    const group = await screen.findByRole("radiogroup", { name: "Mode import" });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Ubah/ })).not.toBeInTheDocument();
    const card = within(group).getByRole("radio", { name: /Isi yang kosong saja/ });
    expect(within(group).getByRole("radio", { name: /Tambah \+ perbarui/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(card);
    // Setelah memilih, kartu tetap tampil dan yang terpilih bertanda.
    expect(card).toHaveAttribute("aria-checked", "true");
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    await user.upload(screen.getByLabelText("Pilih file import"), csvFile());
    expect(await screen.findByText(/siap disimpan/)).toBeInTheDocument();
    const body = requests.find((r) => r.path === "/employee-imports/preview")?.body as {
      mode: string;
    };
    expect(body.mode).toBe("FILL_EMPTY");
    expect(screen.getByText(/Isi yang kosong saja · PT ACP/)).toBeInTheDocument();
    // Paket B (pengguna 19 Nov): rincian non-error ada di tooltip sel Hasil; di bawah grid hanya pesan error.
    const info = cell(1, "Hasil").getAttribute("title") ?? "";
    expect(info).toMatch(/^Diisi: /m);
    expect(info).toMatch(/^Dibiarkan \(sudah berisi, beda\): /m);
    expect(info).not.toMatch(/^Berubah: /m);
    // IMP-D3: karyawan yang cocok & masih aktif dinonaktifkan dari kolom status keluar.
    expect(info).toMatch(/^Akan dinonaktifkan: Mengundurkan diri per 31 Mei 2026/m);
    await user.click(cell(1, "NIP"));
    expect(screen.queryByText(/^⚠/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Baris 3 · /)).not.toBeInTheDocument();
  });

  it("IMP-D1: saran pemegang bagan per baris + daftar belum dilengkapi; pilihan dikirim", async () => {
    const withHolders = {
      ...preview,
      rows: preview.rows.map((r) =>
        r.sourceRow === 2
          ? { ...r, chartHolder: { candidates: [{ id: "h-1", match: "NAME" }], choice: null } }
          : { ...r, chartHolder: { candidates: [], choice: null } },
      ),
      chartHolders: [
        {
          id: "h-1",
          fullName: "Ani Contoh",
          employeeNumber: "ASLI-ACP-X-1",
          companyId: ACP.id,
          postLabel: "Staff Uji · Divisi Uji",
        },
        {
          id: "h-2",
          fullName: "Budi C.",
          employeeNumber: "ASLI-ACP-Y-1",
          companyId: ACP.id,
          postLabel: null,
        },
      ],
    };
    const requests = mockBackend({ previewData: withHolders });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    expect(
      await screen.findByText("1 nama mirip orang di Struktur Organisasi"),
    ).toBeInTheDocument();
    // Paket B: kolom Struktur Organisasi di grid; baris mirip ditandai sampai dipilih.
    expect(cell(0, "Struktur Organisasi")).toHaveAttribute(
      "title",
      "Nama mirip orang di Struktur Organisasi — pilih dulu",
    );
    expect(cell(0, "Struktur Organisasi")).toHaveAttribute("aria-invalid", "true");
    // IMP-D5: baris tanpa kemiripan tidak bisa dipilih sampai dibuka.
    expect(cell(1, "Struktur Organisasi")).toHaveAttribute("aria-readonly", "true");
    await user.dblClick(cell(0, "Struktur Organisasi"));
    await user.click(screen.getByRole("option", { name: /Ani Contoh · ASLI-ACP-X-1/ }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({ chartHolderChoices: { "2": "h-1" } });
    });
    // Baris tanpa saran tetap bisa memilih manual dari pemegang bagan lain.
    // IMP-D5 (opsi a): satu tautan di atas tabel membuka pilihan untuk semua baris.
    await user.click(
      screen.getByRole("button", {
        name: /Nama lain di Struktur Organisasi/,
      }),
    );
    await user.dblClick(cell(1, "Struktur Organisasi"));
    await user.click(screen.getByRole("option", { name: /Budi C\. · ASLI-ACP-Y-1/ }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({ chartHolderChoices: { "2": "h-1", "3": "h-2" } });
    });
  });

  it("panduan '?' menjelaskan urutan & menandai langkah yang sedang dibuka", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.click(await screen.findByRole("button", { name: "Panduan import" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Panduan import data karyawan")).toBeInTheDocument();
    // IMP-D5: hanya langkah aktif yang terbuka; langkah lain berupa judul yang bisa diklik.
    expect(within(dialog).getByRole("button", { name: /Unggah file/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const complete = within(dialog).getByRole("button", { name: /Lengkapi data/ });
    expect(complete).toHaveAttribute("aria-expanded", "false");
    await user.click(complete);
    expect(within(dialog).getByText(/Pakai saran/)).toBeInTheDocument();
    const current = within(dialog)
      .getAllByRole("listitem")
      .find((li) => li.getAttribute("aria-current") === "step");
    expect(current).toHaveTextContent(/Unggah file/);
  });

  it("file .xls ditolak dengan pesan jelas; tidak ada request ke server", async () => {
    const requests = mockBackend();
    const user = userEvent.setup({ applyAccept: false });
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile("lama.xls"));
    expect(
      await screen.findByText(/\.xls \(Excel versi lama\) belum bisa dibaca/),
    ).toBeInTheDocument();
    // Isi file tidak dikirim (cek lampiran tertunda D-060 bukan kiriman file).
    expect(
      requests.some(
        (r) =>
          r.path.startsWith("/employee-imports") && r.path !== "/employee-imports/attachments/open",
      ),
    ).toBe(false);
  });

  it("tanpa kolom NIP maupun NIK KTP: tombol lanjut nonaktif + peringatan (D-063)", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(
      await screen.findByLabelText("Pilih file import"),
      csvFile("x.csv", "NAMA;JABATAN\nAni Contoh;Staff\nBudi Contoh;Staff"),
    );
    expect(await screen.findByText(/Pilih kolom mana yang berisi/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lanjut" })).toBeDisabled();
    // Pemetaan perlu dicek → langkahnya disisipkan ke stepper.
    expect(
      within(screen.getByRole("list", { name: "Langkah import" })).getByText(/Pemetaan/),
    ).toBeInTheDocument();
  });

  it("SA dengan 2 PT: PT tidak dipilih di langkah Unggah, tetapi di Lengkapi data (per baris di Pratinjau)", async () => {
    const noCompany = {
      ...preview,
      rows: preview.rows.map((r) => ({
        ...r,
        action: "ERROR",
        companyCode: null,
        issues: [{ field: "companyCode", code: "COMPANY_REQUIRED", severity: "ERROR" }],
      })),
    };
    const requests = mockBackend({
      role: "SUPER_ADMIN",
      companies: [ACP, CD2],
      previewData: noCompany as unknown as typeof preview,
      holdPreview: () => held,
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await screen.findByLabelText("Pilih file import");
    expect(screen.queryByText("Perusahaan bawaan")).not.toBeInTheDocument();
    await user.upload(screen.getByLabelText("Pilih file import"), csvFile());
    expect(await screen.findByText(/2 karyawan belum punya PT/)).toBeInTheDocument();
    expect(screen.getByText("1 hal perlu dipilih")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Perusahaan bawaan" }));
    await user.click(await screen.findByRole("option", { name: /CD2/ }));
    await waitFor(() => {
      const last = requests.filter((r) => r.path === "/employee-imports/preview").at(-1);
      expect(last?.body).toMatchObject({ companyId: CD2.id });
    });
    // Temuan uji staging 19 Nov: selama pratinjau dihitung ulang, hitungan langsung ikut pilihan.
    expect(screen.getByText("Semua sudah lengkap")).toBeInTheDocument();
    expect(screen.queryByText(/karyawan belum punya PT/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lanjut" })).toBeDisabled();
    // Pratinjau kembali → hasil server yang dipakai (di sini server tetap menolak).
    release();
    expect(await screen.findByText("1 hal perlu dipilih")).toBeInTheDocument();
  });

  it("Paket B: ubah sel di grid → pratinjau diulang dengan nilai baru, penanda ubahan, Ctrl+Z membatalkan", async () => {
    const requests = mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await screen.findByText(/siap disimpan/);
    // Kolom penting + kolom yang punya error (Email kantor) tampil; sel salah ditandai.
    expect(cell(1, "Email kantor")).toHaveAttribute("aria-invalid", "true");
    expect(cell(1, "Email kantor")).toHaveAttribute(
      "title",
      expect.stringMatching(/Email kantor: Email ini sudah dipakai/),
    );

    await user.dblClick(cell(1, "NIP"));
    const input = screen.getByRole("textbox", { name: "NIP baris 3" });
    await user.clear(input);
    await user.type(input, "ACP-9999{Enter}");
    expect(cell(1, "NIP")).toHaveTextContent("ACP-9999");
    expect(within(cell(1, "NIP")).getByLabelText("diubah")).toBeInTheDocument();
    await waitFor(
      () => expect(lastPreview(requests).rows[1]?.raw.employeeNumber).toBe("ACP-9999"),
      { timeout: 4000 },
    );

    await user.click(cell(1, "NIP"));
    await user.keyboard("{Control>}z{/Control}");
    expect(cell(1, "NIP")).toHaveTextContent("ACP-9002");
    expect(within(cell(1, "NIP")).queryByLabelText("diubah")).not.toBeInTheDocument();
  });

  it("Paket B3: Simpan setelah mengubah sel → editedCells (baris + isian, tanpa nilai) ikut dikirim", async () => {
    const requests = mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await screen.findByText(/siap disimpan/);
    await user.dblClick(cell(1, "NIP"));
    const input = screen.getByRole("textbox", { name: "NIP baris 3" });
    await user.clear(input);
    await user.type(input, "ACP-9999{Enter}");
    await waitFor(
      () => expect(lastPreview(requests).rows[1]?.raw.employeeNumber).toBe("ACP-9999"),
      { timeout: 4000 },
    );
    await user.click(screen.getByRole("button", { name: "Simpan 1 karyawan" }));
    await user.click(await screen.findByRole("button", { name: "Ya, simpan 1" }));
    await screen.findByText("Import selesai");
    const commit = requests.find((r) => r.path === "/employee-imports" && r.method === "POST");
    expect(commit?.body).toMatchObject({
      editedCells: [{ sourceRow: 3, field: "employeeNumber" }],
    });
    const sent = commit?.body as { editedCells?: unknown } | undefined;
    expect(JSON.stringify(sent?.editedCells)).not.toContain("ACP-9999");
  });

  it("Paket B: sel dikosongkan → langsung ditandai (cek di browser) sebelum server memeriksa", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await screen.findByText(/siap disimpan/);
    await user.click(cell(0, "NIP"));
    await user.keyboard("{Delete}");
    expect(cell(0, "NIP")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/^⚠ NIP \(kolom B\): /, { selector: "p" })).toBeInTheDocument();
    // Sel tanpa masalah dipilih → tidak ada teks di bawah grid.
    await user.click(cell(1, "Nama lengkap"));
    expect(screen.queryByText(/^⚠/)).not.toBeInTheDocument();
  });

  it("Paket B: kolom 🔒 (akun tanpa izin) terkunci; tempel blok dari Excel melewatinya", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(
      await screen.findByLabelText("Pilih file import"),
      csvFile(
        "ktp.csv",
        "NO;NIK KARYAWAN;NAMA;NO KTP;NO HP\n1;ACP-9001;Ani Contoh;3201010101010001;0812-abc\n2;ACP-9002;Budi Contoh;3201010101010002;081299990002",
      ),
    );
    await screen.findByText(/siap disimpan/);
    // skippedFields = ktpNumber → kolom NIK KTP abu-abu, isi disamarkan, tidak bisa diubah.
    await user.click(screen.getByRole("button", { name: /Tampilkan kolom lain/ }));
    await user.click(screen.getByRole("checkbox", { name: /NIK KTP/ }));
    await user.keyboard("{Escape}");
    const ktp = cell(0, "NIK KTP");
    expect(ktp).toHaveTextContent("••••0001");
    expect(ktp).toHaveAttribute("aria-readonly", "true");
    await user.dblClick(ktp);
    expect(screen.queryByRole("textbox", { name: /NIK KTP baris/ })).not.toBeInTheDocument();
    expect(screen.getByText(/NIK KTP tidak tersimpan untuk akun Anda/)).toBeInTheDocument();

    // Tempel 1 baris × 2 sel mulai kolom NIK KTP: KTP dilewati, sel sesudahnya terisi.
    const header = within(sheet())
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim());
    const next = header[header.indexOf("NIK KTP") + 1] as string;
    await user.click(ktp);
    fireEvent.paste(sheet(), {
      clipboardData: { getData: () => "3209999999999999\tisi baru\r\n" },
    });
    expect(screen.getByText(/1 sel ditempel, 1 dilewati/)).toBeInTheDocument();
    expect(cell(0, next)).toHaveTextContent("isi baru");
    expect(cell(0, "NIK KTP")).toHaveTextContent("••••0001");
  });

  it("tanpa baris siap & tanpa lampiran → tombol nonaktif berlabel Simpan (bukan Simpan 0 lampiran)", async () => {
    mockBackend({
      previewData: {
        ...preview,
        counts: { ...preview.counts, create: 0, error: 2 },
        rows: preview.rows.map((r) => ({
          ...r,
          action: "ERROR",
          issues: [{ field: "workEmail", code: "EMAIL_TAKEN", severity: "ERROR" }],
        })),
      },
    });
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    expect(await screen.findByRole("button", { name: "Simpan" })).toBeDisabled();
    expect(screen.queryByText("Simpan 0 lampiran")).not.toBeInTheDocument();
  });

  it("Paket B2: pilih blok (Shift+panah / Shift+klik), salin blok TSV, Delete blok, Ctrl+Z satu langkah, Esc", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await screen.findByText(/siap disimpan/);
    await user.click(cell(0, "NIP"));
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(cell(0, "NIP")).toHaveAttribute("aria-selected", "true");
    expect(cell(1, "NIP")).toHaveAttribute("aria-selected", "true");
    expect(cell(1, "Nama lengkap")).toHaveAttribute("aria-selected", "false");

    // Shift+klik memperluas blok sampai kolom Jabatan.
    await user.keyboard("{Shift>}");
    await user.click(cell(1, "Jabatan"));
    await user.keyboard("{/Shift}");
    expect(cell(0, "Jabatan")).toHaveAttribute("aria-selected", "true");
    expect(cell(0, "PT")).toHaveAttribute("aria-selected", "true");

    // Salin blok → TSV dari NIP s.d. Jabatan, dua baris.
    let copied = "";
    fireEvent.copy(sheet(), {
      clipboardData: { setData: (_type: string, text: string) => (copied = text) },
    });
    const lines = copied.split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]?.split("\t")[0]).toBe("ACP-9001");
    expect(lines[1]?.split("\t").at(-1)).toBe("Staff Uji");

    // Esc membatalkan blok; pilih ulang NIP dua baris lalu Delete → keduanya kosong, Ctrl+Z sekali kembali.
    await user.keyboard("{Escape}");
    expect(cell(0, "NIP")).toHaveAttribute("aria-selected", "false");
    await user.click(cell(0, "NIP"));
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}{Delete}");
    expect(cell(0, "NIP")).toHaveTextContent("");
    expect(cell(1, "NIP")).toHaveTextContent("");
    expect(screen.getByText("2 sel dikosongkan.")).toBeInTheDocument();
    await user.keyboard("{Control>}z{/Control}");
    expect(cell(0, "NIP")).toHaveTextContent("ACP-9001");
    expect(cell(1, "NIP")).toHaveTextContent("ACP-9002");
  });

  it("Paket B2: satu nilai ditempel ke blok → mengisi seluruh blok", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await screen.findByText(/siap disimpan/);
    await user.click(cell(0, "Jabatan"));
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    fireEvent.paste(sheet(), { clipboardData: { getData: () => "Operator\r\n" } });
    expect(cell(0, "Jabatan")).toHaveTextContent("Operator");
    expect(cell(1, "Jabatan")).toHaveTextContent("Operator");
    expect(screen.getByText("2 sel ditempel.")).toBeInTheDocument();
  });

  it("Paket B3: cari nama/NIP menyaring baris grid (termasuk NIP yang sudah diubah)", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    await screen.findByText(/siap disimpan/);
    const search = screen.getByRole("searchbox", { name: "Cari nama atau NIP" });
    await user.type(search, "budi");
    expect(cell(0, "Nama lengkap")).toHaveTextContent("Budi Contoh");
    expect(sheet().querySelector('[data-row="1"]')).toBeNull();
    await user.clear(search);
    await user.dblClick(cell(0, "NIP"));
    const input = screen.getByRole("textbox", { name: "NIP baris 2" });
    await user.clear(input);
    await user.type(input, "BARU-77{Enter}");
    await user.type(search, "baru-77");
    expect(cell(0, "Nama lengkap")).toHaveTextContent("Ani Contoh");
    expect(sheet().querySelector('[data-row="1"]')).toBeNull();
  });

  it("Paket B: klik baris di kotak Perlu diperbaiki → sel yang salah aktif di grid", async () => {
    mockBackend();
    const user = userEvent.setup();
    renderAt("/personal/import");
    await user.upload(await screen.findByLabelText("Pilih file import"), csvFile());
    const fix = await screen.findByRole("region", { name: "Perlu diperbaiki" });
    await user.click(within(fix).getByRole("button", { name: /Budi Contoh/ }));
    const target = cell(1, "Email kantor");
    expect(target).toHaveAttribute("aria-selected", "true");
    expect(sheet()).toHaveAttribute("aria-activedescendant", target.id);
    expect(sheet()).toHaveFocus();
  });

  it("Data Karyawan Aktif menampilkan tombol Import untuk HR; EMPLOYEE tidak bisa membuka halaman import", async () => {
    mockBackend();
    const view = renderAt("/personal/pegawai-aktif/semua");
    expect(await screen.findByRole("link", { name: "Import" })).toHaveAttribute(
      "href",
      "/personal/import?dari=semua",
    );
    view.unmount();

    mockBackend({ role: "EMPLOYEE" });
    renderAt("/personal/import");
    await waitFor(() => expect(screen.queryByText("Import Data Karyawan")).not.toBeInTheDocument());
    expect(screen.queryByLabelText("Pilih file import")).not.toBeInTheDocument();
  });
});
