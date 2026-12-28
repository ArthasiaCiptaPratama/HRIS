import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSelectedCompany } from "@/features/employee/company-scope";
import { parseImportFile } from "@/features/employee/import/parse-file";
import { RETRY } from "@/lib/retry";
import { downloadBytes } from "@/lib/xlsx-write";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
vi.mock("@/lib/xlsx-write", async (original) => ({
  ...(await original<typeof import("@/lib/xlsx-write")>()),
  downloadBytes: vi.fn(),
}));

// EXT-D1 (web): daftar tenaga Vendor/Outsourcing dan mode importnya. Aturan data diuji di api. Semua data sintetis.
const ACP = {
  id: "5b0c1f0e-8a52-4c52-9b57-0c9a7f3a1c01",
  code: "ACP",
  name: "PT Arthasia Cipta Pratama",
};
const VENDOR = { id: "5b0c1f0e-8a52-4c52-9b57-0c9a7f3a1c02", name: "PT Contoh Jasa" };
const worker = {
  id: "5b0c1f0e-8a52-4c52-9b57-0c9a7f3a1c03",
  type: "VENDOR",
  fullName: "Ani Contoh",
  jobTitle: "Teknisi",
  vendor: VENDOR,
  company: ACP,
  joinDate: "2026-11-02",
  isActive: true,
  endDate: null,
};
const fileRow = (kind: string, extra: Record<string, unknown> = {}) => ({
  kind,
  status: null,
  reason: null,
  stored: false,
  canOpen: false,
  canUpload: true,
  canRetry: false,
  ...extra,
});
const queueOf = (pending: number, failed = 0) => ({
  driveConfigured: true,
  pending,
  failed,
  problems: failed
    ? [
        {
          workerId: worker.id,
          fullName: worker.fullName,
          kind: "KTP",
          reason: "File tidak bisa dibuka.",
        },
      ]
    : [],
});
const detail = {
  ...worker,
  exitNote: null,
  personal: null,
  photoUrl: null,
  files: [
    fileRow("KTP", { status: "FAILED", reason: "File tidak bisa dibuka.", canRetry: true }),
    fileRow("PHOTO", { status: "DONE", stored: true, canOpen: true }),
  ],
  can: { manage: true, writePersonal: true },
};
type Body = {
  rows: { sourceRow: number; raw: Record<string, unknown> }[];
  vendorChoices: Record<string, unknown>;
  [key: string]: unknown;
};

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

const issue = (field: string, code: string, message: string, severity = "ERROR") => ({
  field,
  code,
  severity,
  message,
});

/** Server tiruan: menahan NIK bukan teks 16 angka; vendor "PT Contoh Jaza" mirip vendor terdaftar. */
function previewOf(body: Body) {
  const similar = body.rows.some((r) => r.raw.companyCode === "PT Contoh Jaza");
  const undecided = similar && Object.keys(body.vendorChoices).length === 0;
  const rows = body.rows.map(({ sourceRow, raw }) => {
    const ok = typeof raw.ktpNumber === "string" && /^\d{16}$/.test(raw.ktpNumber);
    const issues = [
      ...(ok ? [] : [issue("ktpNumber", "NIK_RETYPE", "Ketik ulang NIK dari KTP (16 angka)")]),
      ...(ok && undecided ? [issue("companyCode", "VENDOR_CHOICE_REQUIRED", "Pilih vendor")] : []),
    ];
    return { sourceRow, action: issues.length ? "HOLD" : "CREATE", issues };
  });
  const hold = rows.filter((r) => r.action === "HOLD").length;
  return {
    counts: { total: rows.length, create: rows.length - hold, skip: 0, hold },
    rows,
    vendors: similar
      ? [
          {
            key: "PT CONTOH JAZA",
            name: "PT Contoh Jaza",
            status: undecided ? "CHOICE_REQUIRED" : "EXISTING",
            rowCount: 2,
            similar: { id: VENDOR.id, key: "PT CONTOH JASA", name: VENDOR.name },
          },
        ]
      : [],
    skippedFields: [],
    previewHash: "a".repeat(64),
  };
}

function backend({
  role = "SUPER_ADMIN" as Parameters<typeof me>[0],
  items = [worker],
  commitStatus = [201],
  queue = [queueOf(0)],
  detailExtra = {},
  busy = 0,
}: {
  role?: Parameters<typeof me>[0];
  items?: (typeof worker)[];
  commitStatus?: number[];
  /** Banyaknya jawaban 503 sebelum antrean berkas dilayani. */
  busy?: number;
  detailExtra?: Partial<Record<keyof typeof detail, unknown>>;
  /** Isi antrean berkas: yang pertama untuk GET, berikutnya per panggilan proses. */
  queue?: ReturnType<typeof queueOf>[];
} = {}) {
  const requests: { method: string; path: string; query: URLSearchParams; body: Body }[] = [];
  const statuses = [...commitStatus];
  const queues = [...queue];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ method, path, query: url.searchParams, body });
      if (path === "/me") return json(200, { data: me(role, false, "emp-1") });
      if (path === "/master-data")
        return json(200, {
          data: {
            companies: [ACP],
            departments: [],
            positions: [],
            employmentStatuses: [],
            grades: [],
            workLocations: [],
          },
        });
      if (path === "/external-workers/counts")
        return json(200, { data: { VENDOR: items.length, OUTSOURCING: 0 } });
      if (path === "/external-workers/vendors") return json(200, { data: [VENDOR] });
      if (path === "/external-workers/import/preview") return json(200, { data: previewOf(body) });
      if (path === "/external-workers/import/commit") {
        const status = statuses.shift() ?? 201;
        return status === 201
          ? json(201, { data: { counts: previewOf(body).counts, vendorsCreated: 0 } })
          : json(status, { error: { code: "CONFLICT", message: "Berubah", requestId: "r" } });
      }
      if (path === "/external-workers" && method === "GET")
        return json(200, { data: items, meta: { page: 1, pageSize: 20, total: items.length } });
      if (path === "/external-workers/files/queue") return json(200, { data: queues[0] });
      if (path === "/external-workers/files/process") {
        if (busy-- > 0)
          return json(503, { error: { code: "INTERNAL", message: "sibuk", requestId: "r" } });
        if (queues.length > 1) queues.shift();
        return json(200, { data: queues[0] });
      }
      if (path.endsWith("/files/KTP/upload-url"))
        return json(200, {
          data: {
            bucket: "b",
            path: "external/x/1.pdf",
            token: "t",
            signedUrl: "u",
            maxBytes: 100,
          },
        });
      if (path.startsWith("/external-workers"))
        return json(200, { data: { ...detail, ...detailExtra } });
      return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
    }),
  );
  const last = (method: string, path: string) =>
    requests.findLast((r) => r.method === method && r.path === path);
  return { requests, last };
}

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  setSelectedCompany(null);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("daftar tenaga eksternal", () => {
  it("membaca registri eksternal menurut jenis, tanpa Ekspor, dengan filter Nonaktif", async () => {
    const api = backend();
    renderAt("/personal/pegawai-aktif/vendor");
    const table = await screen.findByRole("table", { name: "Daftar tenaga eksternal" });
    expect(await within(table).findByText("Ani Contoh")).toBeInTheDocument();
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Nama", "Vendor", "Jenis", "Jabatan", "PT", "Tanggal masuk", "Status"]);
    expect(api.last("GET", "/external-workers")?.query.get("type")).toBe("VENDOR");
    expect(api.requests.some((r) => r.path === "/employees")).toBe(false);
    expect(screen.queryByRole("button", { name: /Ekspor/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Import" })).toHaveAttribute(
      "href",
      "/personal/import?dari=vendor",
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Filter status" }));
    await userEvent.click(await screen.findByRole("option", { name: "Nonaktif" }));
    await waitFor(() =>
      expect(api.last("GET", "/external-workers")?.query.get("status")).toBe("INACTIVE"),
    );
  });

  it("daftar kosong menawarkan Import; HR tanpa izin data pribadi melihat alasannya", async () => {
    backend({ items: [] });
    const view = renderAt("/personal/pegawai-aktif/eksternal");
    expect(await screen.findByText(/Belum ada tenaga eksternal/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Import dari Excel" })).toBeInTheDocument();
    view.unmount();

    backend({ role: "HR_ADMIN", items: [] });
    renderAt("/personal/pegawai-aktif/eksternal");
    expect(await screen.findByText(/butuh izin data pribadi/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tambah" })).toBeNull();
  });

  it("Manager dialihkan dari daftar eksternal", async () => {
    const api = backend({ role: "MANAGER" });
    const { router } = renderAt("/personal/pegawai-aktif/vendor");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/personal/pegawai-aktif/semua"),
    );
    expect(api.requests.some((r) => r.path.startsWith("/external-workers"))).toBe(false);
  });

  it("detail: Nonaktifkan mewajibkan tanggal selesai; Ubah hanya mengirim yang berubah", async () => {
    const api = backend();
    renderAt("/personal/pegawai-aktif/vendor");
    await userEvent.click(await screen.findByText("Ani Contoh"));
    await userEvent.click(await screen.findByRole("button", { name: "Nonaktifkan" }));
    const off = await screen.findByRole("dialog", { name: /Nonaktifkan Ani Contoh/ });
    await userEvent.click(within(off).getByRole("button", { name: "Nonaktifkan" }));
    expect(within(off).getByText("Isi tanggal yang benar.")).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith("/deactivate"))).toBe(false);
    await userEvent.click(within(off).getByRole("button", { name: "Batal" }));

    await userEvent.click(await screen.findByRole("button", { name: "Ubah data" }));
    const edit = await screen.findByRole("dialog", { name: /Ubah data/ });
    const job = within(edit).getByLabelText(/Jabatan/);
    await userEvent.clear(job);
    await userEvent.type(job, "Operator");
    await userEvent.click(within(edit).getByRole("button", { name: "Simpan perubahan" }));
    await waitFor(() =>
      expect(api.last("PATCH", `/external-workers/${worker.id}`)?.body).toEqual({
        jobTitle: "Operator",
      }),
    );
  });

  it("Pindahkan: tanggal setelah hari ini ditolak di form", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T03:00:00Z") });
    try {
      const api = backend();
      renderAt(`/personal/pegawai-aktif/vendor?tenaga=${worker.id}`);
      const sheet = await screen.findByRole("dialog", { name: "Ani Contoh" });
      await userEvent.click(within(sheet).getByRole("button", { name: "Pindahkan" }));
      const dialog = await screen.findByRole("dialog", { name: "Pindahkan Ani Contoh" });
      await userEvent.click(within(dialog).getByLabelText(/Berlaku mulai/));
      await userEvent.click(screen.getByRole("button", { name: /^Jumat, 20 November 2026/ }));
      await userEvent.type(within(dialog).getByLabelText(/Alasan/), "Uji");
      await userEvent.click(within(dialog).getByRole("button", { name: "Pindahkan" }));
      expect(
        await within(dialog).findByText("Tanggal pindah tidak boleh setelah hari ini."),
      ).toBeInTheDocument();
      expect(api.last("POST", `/external-workers/${worker.id}/transfer`)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("detail lewat ?tenaga=: tiga tab, data pribadi terkunci tanpa izin, Kembali menutup", async () => {
    backend();
    renderAt(`/personal/pegawai-aktif/vendor?tenaga=${worker.id}`);
    const sheet = await screen.findByRole("dialog", { name: "Ani Contoh" });
    expect(sheet).toHaveTextContent("Profil Tenaga Eksternal");
    expect(
      within(sheet)
        .getAllByRole("tab")
        .map((t) => t.textContent?.trim()),
    ).toEqual(["Kepegawaian", "Data Pribadi", "Dokumen"]);
    await userEvent.click(within(sheet).getByRole("tab", { name: "Data Pribadi" }));
    expect(within(sheet).getByText("Data pribadi dilindungi")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Kembali" }));
    await waitFor(() => expect(screen.queryByText("Profil Tenaga Eksternal")).toBeNull());
  });

  it("HR Kepegawaian hanya melihat tab Kepegawaian, tanpa aksi", async () => {
    backend({
      role: "HR_PERSONNEL",
      detailExtra: { files: [], can: { manage: false, writePersonal: false } },
    });
    renderAt(`/personal/pegawai-aktif/vendor?tenaga=${worker.id}`);
    const sheet = await screen.findByRole("dialog", { name: "Ani Contoh" });
    expect(within(sheet).getAllByRole("tab")).toHaveLength(1);
    for (const name of ["Ubah data", "Pindahkan", "Nonaktifkan"])
      expect(within(sheet).queryByRole("button", { name })).toBeNull();
  });

  it("berkas: Ambil ulang yang gagal; Unggah mengirim path-nya; terlalu besar ditolak", async () => {
    const api = backend();
    renderAt("/personal/pegawai-aktif/vendor");
    await userEvent.click(await screen.findByText("Ani Contoh"));
    await userEvent.click(await screen.findByRole("tab", { name: "Dokumen" }));
    expect(await screen.findByText("File tidak bisa dibuka.")).toBeInTheDocument();
    // Foto yang sudah ada cukup di header.
    expect(screen.queryByRole("button", { name: /Foto$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lihat KTP" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ambil ulang KTP" }));
    const base = `/external-workers/${worker.id}/files/KTP`;
    await waitFor(() => expect(api.last("POST", `${base}/retry`)).toBeDefined());

    const pdf = (size: number) =>
      new File(["x".repeat(size)], "ktp.pdf", { type: "application/pdf" });
    const input = screen.getByLabelText("Pilih file KTP");
    await userEvent.upload(input, pdf(200));
    await waitFor(() => expect(api.last("POST", `${base}/upload-url`)).toBeDefined());
    expect(api.last("POST", base)).toBeUndefined();
    await waitFor(() => expect(screen.getByRole("button", { name: "Unggah KTP" })).toBeEnabled());
    await userEvent.upload(input, pdf(50));
    await waitFor(() => expect(api.last("POST", base)?.body).toEqual({ path: "external/x/1.pdf" }));
  });

  it("antrean berkas terputus bisa dilanjutkan dari daftar; yang gagal disebut namanya", async () => {
    const api = backend({ queue: [queueOf(3), queueOf(1), queueOf(0, 1)] });
    renderAt("/personal/pegawai-aktif/vendor");
    const panel = await screen.findByRole("region", { name: "Berkas dari Google Drive" });
    expect(panel).toHaveTextContent("3 KTP/foto menunggu");
    await userEvent.click(within(panel).getByRole("button", { name: "Ambil sekarang" }));
    await waitFor(() =>
      expect(panel).toHaveTextContent("Ani Contoh · KTP: File tidak bisa dibuka."),
    );
    await userEvent.click(within(panel).getByRole("button", { name: "Coba lagi" }));
    await waitFor(() =>
      expect(api.last("POST", "/external-workers/files/process")?.body).toEqual({
        retryFailed: true,
      }),
    );
  });

  it("Tambah menampilkan pesan per isian sebelum mengirim", async () => {
    const api = backend();
    renderAt("/personal/pegawai-aktif/vendor");
    await userEvent.click(await screen.findByRole("button", { name: "Tambah" }));
    const dialog = await screen.findByRole("dialog", { name: "Tambah tenaga eksternal" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Simpan" }));
    for (const text of [
      "Pilih vendor, atau isi nama vendor baru.",
      "Nama wajib diisi.",
      "Tanggal masuk wajib diisi.",
      "NIK harus 16 angka.",
    ])
      expect(within(dialog).getByText(text)).toBeInTheDocument();
    expect(api.last("POST", "/external-workers")).toBeUndefined();
  });
});

const HEADER = "Nama Lengkap;NIK;Nama Perusahaan Vendor;Jabatan;Tanggal Masuk";
const csv = (vendor = "PT Contoh Jasa", nik = "9171010101900002") =>
  [
    HEADER,
    `Ani Contoh;9171010101900001;${vendor};Teknisi;02/11/2026`,
    `Budi Contoh;${nik};${vendor};Operator;02/11/2026`,
  ].join("\n");
const upload = async (text: string) =>
  userEvent.upload(
    await screen.findByLabelText("Pilih file import"),
    new File([text], "vendor.csv", { type: "text/csv" }),
  );

describe("import mode Vendor / Outsourcing", () => {
  it("kartu mode: bawaan internal; dari daftar vendor → eksternal + jenis terpilih", async () => {
    backend();
    const view = renderAt("/personal/import");
    expect(await screen.findByRole("radio", { name: /Karyawan internal/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Tambah \+ perbarui/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Vendor \/ Outsourcing/ }));
    // Jenis belum dipilih → file belum bisa diunggah, dan alasannya tertulis.
    expect(screen.getByText("Pilih jenis tenaga dulu")).toBeInTheDocument();
    expect(screen.getByLabelText("Pilih file import")).toBeDisabled();
    expect(screen.queryByRole("radio", { name: /Tambah \+ perbarui/ })).toBeNull();
    view.unmount();

    renderAt("/personal/import?dari=vendor");
    expect(await screen.findByRole("radio", { name: /Vendor \/ Outsourcing/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Vendor" })).toBeChecked();
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
  });

  it("HR tanpa izin data pribadi: kartu eksternal terkunci dengan alasan", async () => {
    backend({ role: "HR_ADMIN" });
    renderAt("/personal/import?dari=vendor");
    const card = await screen.findByRole("radio", { name: /Vendor \/ Outsourcing/ });
    expect(card).toBeDisabled();
    expect(card).toHaveTextContent("Butuh izin data pribadi");
  });

  it("baris ditahan diperbaiki di Pratinjau, lalu semua tersimpan; profil pemetaan tidak dipakai", async () => {
    const api = backend({ commitStatus: [409, 201] });
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv("PT Contoh Jasa", "12345"));
    const held = await screen.findByRole("region", { name: "Baris ditahan" });
    expect(held).toHaveTextContent("Budi Contoh");
    expect(held).toHaveTextContent("Ketik ulang NIK");
    expect(screen.getByRole("button", { name: "Simpan 1 orang" })).toBeEnabled();
    const grid = screen.getByRole("grid", { name: "Pratinjau baris import" });
    expect(within(grid).getByText("Perusahaan vendor")).toBeInTheDocument();

    await userEvent.click(within(held).getByRole("button", { name: /Budi Contoh/ }));
    await userEvent.keyboard("9171010101900002{Enter}");
    const save = await screen.findByRole("button", { name: "Simpan 2 orang" }, { timeout: 4000 });
    await userEvent.click(save);
    // 409 → diperiksa ulang, lalu disimpan lagi.
    await waitFor(() =>
      expect(api.requests.filter((r) => r.path.endsWith("/import/commit"))).toHaveLength(1),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Simpan 2 orang" }));
    expect(await screen.findByText("Import selesai")).toBeInTheDocument();
    expect(screen.getByText(/Hasil per baris tidak disimpan/)).toBeInTheDocument();
    const body = api.last("POST", "/external-workers/import/commit")?.body;
    expect(body).toMatchObject({ type: "VENDOR", companyId: ACP.id, previewHash: "a".repeat(64) });
    expect(body?.rows[1]?.raw).toMatchObject({
      ktpNumber: "9171010101900002",
      companyCode: "PT Contoh Jasa",
      positionName: "Operator",
    });
    expect(api.requests.some((r) => r.path.startsWith("/employee-imports"))).toBe(false);
  });

  it("vendor mirip → Lengkapi data dulu; pilihan dikirim sebagai vendor lama", async () => {
    const api = backend();
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv("PT Contoh Jaza"));
    const next = await screen.findByRole("button", { name: "Lanjut" });
    expect(next).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: /Sama dengan PT Contoh Jasa/ }));
    await waitFor(() => expect(next).toBeEnabled());
    expect(api.last("POST", "/external-workers/import/preview")?.body.vendorChoices).toEqual({
      "PT CONTOH JAZA": { vendorId: VENDOR.id },
    });
    await userEvent.click(next);
    expect(await screen.findByRole("button", { name: "Simpan 2 orang" })).toBeEnabled();
  });

  it("unduhan hanya berisi baris ditahan beserta alasannya", async () => {
    backend();
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv("PT Contoh Jasa", "12345"));
    await userEvent.click(await screen.findByRole("button", { name: "Unduh 1 baris" }));
    const [bytes, name] = vi.mocked(downloadBytes).mock.calls[0] ?? [];
    expect(name).toBe("vendor - ditahan.xlsx");
    const book = await parseImportFile(new File([bytes as Uint8Array<ArrayBuffer>], "hasil.xlsx"));
    expect(book.sheets[0]?.grid.slice(1).map((row) => row.at(-1))).toEqual([
      "Baris 3: NIK KTP: Ketik ulang NIK dari KTP (16 angka)",
    ]);
    // Pemetaan bisa dibuka lagi; di mode ini tidak ada pilihan mengingat pemetaan.
    await userEvent.click(screen.getByRole("button", { name: "Kembali" }));
    expect(await screen.findByRole("button", { name: "Lanjut" })).toBeEnabled();
    expect(screen.queryByText(/Ingat pilihan kolom/)).toBeNull();
  });

  it("kolom wajib tidak dikenali → Pemetaan terbuka sendiri dan menyebut kolomnya", async () => {
    const api = backend();
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv().replace("Jabatan", "Kolom X"));
    expect(await screen.findByText(/Kolom wajib yang belum ada: Jabatan/)).toBeInTheDocument();
    expect(screen.getByText("Pemetaan kolom")).toBeInTheDocument();
    expect(api.last("POST", "/external-workers/import/preview")).toBeUndefined();
  });

  it("tebakan kolom bisa dikoreksi dari Pratinjau lewat Ubah kolom", async () => {
    backend();
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv());
    expect(screen.queryByText("Pemetaan kolom")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Ubah kolom" }));
    expect(screen.getByText("Pemetaan kolom")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Lanjut" }));
    expect(await screen.findByRole("button", { name: "Simpan 2 orang" })).toBeEnabled();
  });

  it("setelah tersimpan, KTP dan foto langsung diambil dari Google Drive", async () => {
    const api = backend({ queue: [queueOf(4), queueOf(2), queueOf(0)] });
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv());
    await userEvent.click(await screen.findByRole("button", { name: "Simpan 2 orang" }));
    expect(await screen.findByText(/Pengambilan selesai/)).toBeInTheDocument();
    expect(api.requests.filter((r) => r.path.endsWith("/files/process"))).toHaveLength(2);
  });

  it("server sibuk sesaat: pengambilan berkas dicoba lagi sendiri", async () => {
    const saved = { ...RETRY };
    Object.assign(RETRY, { baseMs: 5, jitterMs: 0 });
    try {
      const api = backend({ busy: 2, queue: [queueOf(1), queueOf(0)] });
      renderAt("/personal/import?dari=vendor");
      await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
      await upload(csv());
      await userEvent.click(await screen.findByRole("button", { name: "Simpan 2 orang" }));
      expect(await screen.findByText(/Pengambilan selesai/)).toBeInTheDocument();
      expect(api.requests.filter((r) => r.path.endsWith("/files/process"))).toHaveLength(3);
    } finally {
      Object.assign(RETRY, saved);
    }
  });

  it("ganti mode setelah file dipilih minta konfirmasi; Batal mempertahankan isian", async () => {
    backend();
    renderAt("/personal/import?dari=vendor");
    await waitFor(() => expect(screen.getByLabelText("Pilih file import")).toBeEnabled());
    await upload(csv());
    await screen.findByRole("button", { name: "Simpan 2 orang" });
    await userEvent.click(screen.getByRole("button", { name: "Ganti" }));
    const dialog = await screen.findByRole("dialog", { name: "Ganti ke Karyawan internal?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(screen.getByRole("button", { name: "Simpan 2 orang" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ganti" }));
    await userEvent.click(await screen.findByRole("button", { name: "Ya, ganti" }));
    expect(await screen.findByRole("radio", { name: /Karyawan internal/ })).toBeChecked();
  });
});
