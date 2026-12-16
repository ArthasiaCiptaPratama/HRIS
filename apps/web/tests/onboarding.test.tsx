import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "@/app/feature-flags";
import { authState, me, renderAt } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// D-045 bagian a (web): Penerimaan Karyawan Baru — daftar per status, kirim ulang, impor calon
// (unggah → pemetaan → pilih lolos → data kerja → konfirmasi undangan → pengiriman).
const ID = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
const health = {
  data: { status: "ok", checks: { database: "ok" }, time: new Date().toISOString() },
};
const masterData = {
  companies: [{ id: ID(1), code: "ACP", name: "PT Arthasia Cipta Pratama" }],
  departments: [{ id: ID(2), name: "Operasional", parentId: null, unitType: "DEPARTMENT" }],
  positions: [{ id: ID(3), name: "Operator", departmentId: ID(2), level: "L1A" }],
  employmentStatuses: [{ id: ID(4), name: "Magang", category: "INTERNSHIP" }],
  grades: [],
  workLocations: [],
};
const candidateRow = (n: number, status: string, extra: Record<string, unknown> = {}) => ({
  id: ID(5 + n),
  employeeNumber: `25.11.ACP.00${n}`,
  fullName: `Calon ${n}`,
  email: `calon${n}@example.test`,
  companyId: ID(1),
  positionId: ID(3),
  employmentStatusId: ID(4),
  joinDate: "2026-11-25",
  onboardingStatus: status,
  completionRequired: false,
  batchId: null,
  invitation: null,
  account: null,
  ...extra,
});
const counts = {
  NOT_INVITED: 1,
  INVITED: 1,
  FILLING: 0,
  SUBMITTED: 0,
  REVISION_REQUESTED: 0,
  APPROVED: 0,
  CANCELLED: 0,
};

// Jawaban kirim ulang massal; diganti per test.
let bulkResult: (ids: string[]) => Record<string, unknown> = (ids) => ({ queued: ids });

// Orang yang sudah masuk antrean → tidak lagi ada di mode pilih.
let queuedIds = new Set<string>();

type Call = { method: string; path: string; search: string; body: unknown };

function mockFetch(role: ReturnType<typeof me>) {
  const calls: Call[] = [];
  queuedIds = new Set();
  let processed = false;
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/me") return json(200, { data: role });
    if (path === "/health") return json(200, health);
    if (path === "/notifications")
      return json(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, unreadCount: 0 } });
    if (path === "/master-data") return json(200, { data: masterData });
    if (path === "/onboarding") {
      const all = [
        candidateRow(1, "NOT_INVITED"),
        candidateRow(2, "INVITED", {
          invitation: { status: "SENT", sentAt: "2026-10-02T03:00:00.000Z", errorCode: null },
        }),
        candidateRow(4, "APPROVED", {
          completionRequired: true,
          invitation: { status: "SENT", sentAt: "2026-10-02T03:00:00.000Z", errorCode: null },
          account: { hasLoggedIn: true },
          identityCheck: { verified: false, locked: true, failures: 5 },
          resendBlocked: { code: "LOGGED_IN", message: "Akun sudah pernah login." },
        }),
        candidateRow(3, "CANCELLED", {
          resendBlocked: { code: "CANCELLED", message: "Penerimaan ini dibatalkan." },
          account: { hasLoggedIn: true },
          cancellation: {
            cancelledAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
            restorableUntil: new Date(Date.now() + 25 * 86_400_000).toISOString(),
          },
        }),
      ];
      const q = url.searchParams.get("q")?.toLowerCase() ?? "";
      const only = url.searchParams.get("resendable") === "true";
      const data = all.filter(
        (r) =>
          (!only || (!("resendBlocked" in r) && !queuedIds.has(r.id))) &&
          r.fullName.toLowerCase().includes(q),
      );
      return json(200, { data, meta: { page: 1, pageSize: 20, total: data.length, counts } });
    }
    if (path === "/onboarding/resend-invitations") {
      const outcome = bulkResult(body.employeeIds as string[]);
      queuedIds = new Set((outcome.queued as string[] | undefined) ?? []);
      return json(200, {
        data: {
          queued: [],
          alreadyQueued: [],
          failed: [],
          sendLimits: { perRun: 10, perHour: 25 },
          ...outcome,
        },
      });
    }
    if (path === "/onboarding-batches/preview")
      return json(200, {
        data: {
          valid: true,
          rows: (body.candidates as { sourceRow: number }[]).map((c, i) => ({
            sourceRow: c.sourceRow,
            employeeNumber: `25.11.ACP.0${21 + i}`,
            suggested: true,
            issues: [],
          })),
        },
      });
    if (path === "/onboarding-batches" && method === "POST")
      return json(201, {
        data: {
          id: ID(9),
          name: "x",
          companyId: ID(1),
          createdCount: 2,
          invitedCount: 1,
          createdAt: "2026-10-02T03:00:00.000Z",
          invitations: { queued: 1, sent: 0, failed: 0 },
        },
      });
    if (path === `/onboarding-batches/${ID(9)}`)
      return json(200, {
        data: {
          id: ID(9),
          name: "x",
          companyId: ID(1),
          createdCount: 2,
          invitedCount: 1,
          createdAt: "2026-10-02T03:00:00.000Z",
          invitations: processed
            ? { queued: 0, sent: 1, failed: 0 }
            : { queued: 1, sent: 0, failed: 0 },
        },
      });
    if (path === "/onboarding-invitations/process") {
      processed = true;
      return json(200, {
        data: { processed: 1, sent: 1, failed: 0, remaining: 0, rateLimited: false },
      });
    }
    if (path.endsWith("/restore"))
      return json(200, { data: { employeeId: ID(8), status: "SUBMITTED" } });
    if (path.endsWith("/invitation-email") && method === "PUT")
      return json(200, {
        data: { employeeId: ID(7), email: body.email, queued: true, authUserRetired: true },
      });
    if (path.endsWith("/invitation") && method === "DELETE")
      return json(200, { data: { employeeId: ID(7), cancelled: true, authUserRetired: true } });
    if (path.endsWith("/identity-reset") && method === "POST")
      return json(200, { data: { employeeId: ID(9), reset: true } });
    if (path.endsWith("/resend-invitation"))
      return json(200, { data: { employeeId: ID(6), queued: true } });
    return json(404, { error: { code: "NOT_FOUND", message: "x", requestId: "r" } });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

beforeEach(() => {
  authState.session = { access_token: "t", user: { id: "u" } };
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

// D-043 rilis bertahap: suite fitur yang disembunyikan saklar FEATURES dilewati di jalur rilis.
/** UI Admin 2026-12-14: aksi per baris ada di menu "Kelola" (baris dicari dari teks di dalamnya). */
async function openRowMenu(user: ReturnType<typeof userEvent.setup>, text: string) {
  const row = (await screen.findByText(text)).closest("tr") as HTMLElement;
  await user.click(within(row).getByRole("button", { name: /^Kelola / }));
}

describe.skipIf(!FEATURES.onboarding)("Penerimaan Karyawan Baru (D-045)", () => {
  it("daftar: filter status, status & undangan per calon, Undang memanggil kirim ulang", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Penerimaan Karyawan Baru" }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Filter Status" }));
    await user.click(await screen.findByRole("button", { name: /Belum diundang/ }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === "/onboarding" && c.search.includes("status=NOT_INVITED")),
      ).toBe(true),
    );
    const table = await screen.findByRole("table", { name: "Daftar calon karyawan" });
    expect(await within(table).findByText("Calon 1")).toBeInTheDocument();
    expect(within(table).getByText(/Terkirim/)).toBeInTheDocument();
    await openRowMenu(user, "Calon 1");
    await user.click(await screen.findByRole("menuitem", { name: "Undang" }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === `/onboarding/${ID(6)}/resend-invitation`)).toBe(true),
    );
  });

  it("ONB-D9: sort Tanggal masuk & Undangan lewat server, tersimpan di URL", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan?sort=joinDate:desc");
    const table = await screen.findByRole("table", { name: "Daftar calon karyawan" });
    await within(table).findByText("Calon 1");
    expect(within(table).getByRole("columnheader", { name: "Nama" })).toBeInTheDocument();
    const header = (name: string) => within(table).getByRole("columnheader", { name });
    expect(header("Tanggal masuk")).toHaveAttribute("aria-sort", "descending");
    const sorts = () =>
      calls.filter((c) => c.path === "/onboarding").map((c) => new URLSearchParams(c.search));
    expect(sorts().at(-1)?.get("sort")).toBe("joinDate:desc");
    await user.click(within(table).getByRole("button", { name: "Undangan" }));
    await waitFor(() => expect(sorts().at(-1)?.get("sort")).toBe("invitation:asc"));
    expect(header("Undangan")).toHaveAttribute("aria-sort", "ascending");
    expect(header("Tanggal masuk")).not.toHaveAttribute("aria-sort");
  });

  const enterSelecting = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByText("Calon 4");
    await user.click(screen.getByRole("button", { name: "Kirim ulang undangan" }));
    await screen.findByText(/yang bisa dikirim ulang\. Centang/);
  };
  const bar = () => screen.getByRole("region", { name: "Aksi untuk yang dipilih" });
  const pickAll = () => screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" });
  const openConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
    await enterSelecting(user);
    await user.click(pickAll());
    await user.click(within(bar()).getByRole("button", { name: "Kirim ulang undangan" }));
    return screen.findByRole("dialog", { name: "Kirim ulang undangan" });
  };
  const closeResult = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
    user.click(within(dialog).getAllByRole("button", { name: "Tutup" })[0] as HTMLElement);

  it("ONB-D9: mode pilih hanya berisi yang layak (disaring server); keluar mengembalikan keadaan", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan?sort=joinDate:desc");
    await screen.findByText("Calon 4");
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.type(screen.getByLabelText("Cari calon"), "Calon");
    await enterSelecting(user);
    const last = () =>
      new URLSearchParams(calls.filter((c) => c.path === "/onboarding").at(-1)?.search);
    expect([last().get("resendable"), last().get("sort"), last().get("q")]).toEqual([
      "true",
      "invitation:asc",
      null,
    ]);
    expect(screen.getByText("2 orang")).toBeInTheDocument();
    expect(screen.queryByText("Calon 4")).toBeNull();
    expect(screen.queryByRole("region", { name: "Aksi untuk yang dipilih" })).toBeNull();

    await user.click(screen.getByRole("checkbox", { name: "Pilih Calon 1" }));
    expect(pickAll()).toBePartiallyChecked();
    expect(bar()).toHaveTextContent("1 orang dipilih");
    // Pilihan bertahan saat mencari orang lain.
    await user.type(screen.getByLabelText("Cari calon"), "Calon 2");
    await waitFor(() => expect(screen.queryByText("Calon 1")).toBeNull());
    await user.click(screen.getByRole("checkbox", { name: "Pilih Calon 2" }));
    expect(bar()).toHaveTextContent("2 orang dipilih");
    await user.click(within(bar()).getByRole("button", { name: "Hapus pilihan" }));
    expect(screen.queryByRole("region", { name: "Aksi untuk yang dipilih" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Pilih Calon 2" }));

    await user.click(screen.getByRole("button", { name: "Selesai memilih" }));
    expect(await screen.findByText("Calon 4")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByLabelText("Cari calon")).toHaveValue("Calon");
    // Daftar biasa diambil dari cache (tanpa permintaan baru), jadi yang diperiksa urutan yang tampil.
    expect(screen.getByRole("columnheader", { name: "Tanggal masuk" })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    await enterSelecting(user);
    expect(pickAll()).not.toBeChecked();
    expect(screen.queryByRole("region", { name: "Aksi untuk yang dipilih" })).toBeNull();
  });

  it("ONB-D9: dibuka langsung di mode pilih → Selesai memilih kembali ke daftar biasa", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan?pilih=1&sort=invitation:asc");
    await user.click(await screen.findByRole("button", { name: "Selesai memilih" }));
    expect(await screen.findByText("Calon 4")).toBeInTheDocument();
  });

  it("ONB-D9: Kelola menampilkan Kirim ulang nonaktif dengan alasan dari server", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan");
    await openRowMenu(user, "Calon 4");
    const item = await screen.findByRole("menuitem", { name: /Kirim ulang undangan/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveTextContent("Akun sudah pernah login.");
  });

  it("ONB-D9: konfirmasi berisi penerima, klik ganda satu permintaan, gangguan sesaat tetap terpilih", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    bulkResult = ([first, second]) => ({
      queued: [first],
      failed: [
        {
          employeeId: second,
          code: "INTERNAL_ERROR",
          message: "Terjadi kesalahan. Coba lagi.",
          retryable: true,
        },
      ],
    });
    renderAt("/penerimaan");
    const dialog = await openConfirm(user);
    const list = within(dialog).getByRole("list", { name: "Penerima" });
    expect(within(list).getByText("calon1@example.test")).toBeInTheDocument();
    expect(within(list).getByText("calon2@example.test")).toBeInTheDocument();
    const submit = within(dialog).getByRole("button", { name: "Masukkan 2 ke antrean" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    const result = await screen.findByRole("dialog", { name: "Hasil kirim ulang undangan" });
    expect(within(result).getByText(/1 undangan masuk antrean, 1 gagal/)).toBeInTheDocument();
    const failed = within(result).getByRole("region", { name: "Gagal, masih terpilih" });
    expect(within(failed).getByText("Terjadi kesalahan. Coba lagi.")).toBeInTheDocument();
    expect(within(result).queryByText(/per jam/)).toBeNull();
    const posts = calls.filter((c) => c.path === "/onboarding/resend-invitations");
    expect(posts.map((c) => c.body)).toEqual([{ employeeIds: [ID(6), ID(7)] }]);
    expect(calls.some((c) => c.path === "/onboarding-invitations/process")).toBe(false);
    await closeResult(user, result);
    // Yang masuk antrean hilang dari mode pilih; yang gagal tetap terpilih.
    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: "Pilih Calon 1" })).toBeNull(),
    );
    expect(screen.getByRole("checkbox", { name: "Pilih Calon 2" })).toBeChecked();
  });

  it("ONB-D9: sudah dalam antrean = netral, tidak layak = dengan alasan; keduanya dilepas", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"));
    bulkResult = ([first, second]) => ({
      alreadyQueued: [first],
      failed: [
        { employeeId: second, code: "LOGGED_IN", message: "Akun sudah login.", retryable: false },
      ],
    });
    renderAt("/penerimaan");
    const dialog = await openConfirm(user);
    await user.click(within(dialog).getByRole("button", { name: "Masukkan 2 ke antrean" }));
    const result = await screen.findByRole("dialog", { name: "Hasil kirim ulang undangan" });
    const region = (name: string) => within(result).getByRole("region", { name });
    expect(within(region("Sudah dalam antrean")).getByText("Calon 1")).toBeInTheDocument();
    const ineligible = region("Tidak bisa dikirimi undangan");
    expect(within(ineligible).getByText("Akun sudah login.")).toBeInTheDocument();
    expect(within(result).queryByRole("region", { name: "Gagal, masih terpilih" })).toBeNull();
    await closeResult(user, result);
    expect(screen.queryByRole("region", { name: "Aksi untuk yang dipilih" })).toBeNull();
  });

  it("ONB-D9: semua masuk antrean → batas dari server disebut, daftar mode pilih kosong", async () => {
    const user = userEvent.setup();
    mockFetch(me("HR_ADMIN"));
    bulkResult = (ids) => ({ queued: ids, sendLimits: { perRun: 1, perHour: 7 } });
    renderAt("/penerimaan");
    const dialog = await openConfirm(user);
    await user.click(within(dialog).getByRole("button", { name: "Masukkan 2 ke antrean" }));
    expect(await screen.findByText(/Maksimal 1 email per klik dan 7 per jam/)).toBeInTheDocument();
    await closeResult(user, screen.getByRole("dialog"));
    expect(await screen.findByText("Tidak ada yang perlu dikirim ulang")).toBeInTheDocument();
  });

  it("D-045 d: calon batal menampilkan sisa hari & bisa dipulihkan (dengan konfirmasi)", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true));
    renderAt("/penerimaan");
    expect(await screen.findByText("Dihapus permanen dalam 25 hari")).toBeInTheDocument();
    await openRowMenu(user, "Dihapus permanen dalam 25 hari");
    await user.click(await screen.findByRole("menuitem", { name: "Pulihkan" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Pulihkan" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "POST" && c.path === `/onboarding/${ID(8)}/restore`),
      ).toBe(true),
    );
  });

  it("ONB-D1: ubah email & batalkan undangan hanya untuk akun yang belum pernah login", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan");
    const table = await screen.findByRole("table", { name: "Daftar calon karyawan" });
    await within(table).findByText("Calon 2");
    // Sudah pernah login → tidak ada aksi undangan di menunya.
    const row4 = within(table).getByText("Calon 4").closest("tr") as HTMLElement;
    if (within(row4).queryByRole("button", { name: /^Kelola / })) {
      await openRowMenu(user, "Calon 4");
      expect(screen.queryByRole("menuitem", { name: /Ubah email undangan/ })).toBeNull();
      await user.keyboard("{Escape}");
    }

    await openRowMenu(user, "Calon 2");
    await user.click(await screen.findByRole("menuitem", { name: /Ubah email undangan/ }));
    const dialog = await screen.findByRole("dialog", { name: "Ubah email undangan" });
    await user.type(within(dialog).getByLabelText("Email baru"), "Benar@Example.test");
    await user.click(within(dialog).getByRole("button", { name: /Simpan & kirim ulang/ }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "PUT" && c.path === `/onboarding/${ID(7)}/invitation-email`)
          ?.body,
      ).toEqual({ email: "benar@example.test" }),
    );

    await openRowMenu(user, "Calon 2");
    await user.click(await screen.findByRole("menuitem", { name: /Batalkan undangan/ }));
    const confirm = await screen.findByRole("dialog", { name: "Batalkan undangan" });
    expect(within(confirm).getByText(/kembali ke status Belum diundang/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Batalkan undangan" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "DELETE" && c.path === `/onboarding/${ID(7)}/invitation`),
      ).toBe(true),
    );
  });

  it("EMP-D11: verifikasi identitas terkunci → badge + Buka kunci verifikasi", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("HR_ADMIN"));
    renderAt("/penerimaan");
    const table = await screen.findByRole("table", { name: "Daftar calon karyawan" });
    expect(await within(table).findByText("Verifikasi terkunci")).toBeInTheDocument();
    await openRowMenu(user, "Verifikasi terkunci");
    await user.click(await screen.findByRole("menuitem", { name: "Buka kunci verifikasi" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/identity-reset"))).toBe(
        true,
      ),
    );
  });

  it("MANAGER tidak bisa membuka menu Penerimaan", async () => {
    mockFetch(me("MANAGER", false, "emp-1"));
    renderAt("/penerimaan");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { level: 1, name: "Penerimaan Karyawan Baru" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("impor: file bisa diseret ke area unggah (seret-lepas) → lanjut ke pemetaan", async () => {
    mockFetch(me("SUPER_ADMIN", true));
    renderAt("/penerimaan/impor");
    const input = await screen.findByLabelText("Pilih file calon karyawan");
    const zone = input.closest("label") as HTMLElement;
    const file = new File(["Nama Lengkap;Email\nAni Calon;ani@example.test"], "calon.csv", {
      type: "text/csv",
    });
    fireEvent.dragEnter(zone, { dataTransfer: { files: [file], types: ["Files"] } });
    expect(zone).toHaveAttribute("data-dragging", "true");
    expect(screen.getByText("Lepaskan file di sini")).toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer: { files: [file], types: ["Files"] } });
    expect(await screen.findByRole("button", { name: /Lanjut \(1 calon\)/ })).toBeInTheDocument();
  });

  it("impor: unggah → pemetaan otomatis → pilih lolos → data kerja → konfirmasi → kirim", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(me("SUPER_ADMIN", true));
    renderAt("/penerimaan/impor");
    const csv = [
      "Nama Lengkap;Email;No HP",
      "Ani Calon;ani@example.test;081234567890",
      "Budi Calon;budi@example.test;081298765432",
      "Cici Tanpa Email;;0812",
    ].join("\n");
    await user.upload(
      await screen.findByLabelText("Pilih file calon karyawan"),
      new File([csv], "maganghub.csv", { type: "text/csv" }),
    );
    // Pemetaan otomatis: nama & email dikenali → lanjut.
    await user.click(await screen.findByRole("button", { name: /Lanjut \(3 calon\)/ }));
    // Baris tanpa email tidak bisa dipilih; pilih semua yang valid.
    expect(screen.getByRole("checkbox", { name: "Lolos: Cici Tanpa Email" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Pilih semua/ }));
    await user.click(screen.getByRole("button", { name: /Lanjut \(2 calon lolos\)/ }));

    // Data kerja bawaan (PT tunggal terisi otomatis).
    await user.click(screen.getByLabelText("Status kepegawaian"));
    await user.click(await screen.findByRole("option", { name: "Magang" }));
    await user.click(screen.getByLabelText("Unit organisasi"));
    await user.click(await screen.findByRole("option", { name: /Operasional/ }));
    await user.click(screen.getByLabelText("Jabatan"));
    await user.click(await screen.findByRole("option", { name: "Operator" }));
    await user.click(screen.getByRole("button", { name: /Pratinjau & isi NIP/ }));
    expect(await screen.findByDisplayValue("25.11.ACP.021")).toBeInTheDocument();
    // Regresi QA 2026-10-02: ubah tanggal masuk bawaan → semua baris ikut, nomor usulan & pratinjau
    // lama dibatalkan (nomor induk bergantung pada tanggal masuk).
    const defaultDate = screen.getByLabelText("Tanggal masuk");
    await user.clear(defaultDate);
    await user.type(defaultDate, "2026-12-01");
    expect(screen.getByLabelText("Tanggal masuk Ani Calon")).toHaveValue("2026-12-01");
    expect(screen.queryByDisplayValue("25.11.ACP.021")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Lanjut ke konfirmasi/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /Pratinjau & isi NIP/ }));
    expect(await screen.findByDisplayValue("25.11.ACP.021")).toBeInTheDocument();
    const lastPreview = calls.filter((c) => c.path === "/onboarding-batches/preview").at(-1)
      ?.body as { candidates: { joinDate: string }[] };
    expect(lastPreview.candidates.map((c) => c.joinDate)).toEqual(["2026-12-01", "2026-12-01"]);
    await user.click(screen.getByRole("button", { name: /Lanjut ke konfirmasi/ }));

    // Konfirmasi undangan: lepas centang Budi → disimpan "Belum diundang".
    await user.click(screen.getByRole("checkbox", { name: "Undang Budi Calon" }));
    await user.click(screen.getByRole("button", { name: /Simpan & kirim 1 undangan/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/onboarding-batches")).toBe(true),
    );
    const saved = calls.find((c) => c.method === "POST" && c.path === "/onboarding-batches")
      ?.body as { candidates: Record<string, unknown>[]; sourceFileName: string };
    expect(saved.sourceFileName).toBe("maganghub.csv");
    expect(saved.candidates).toEqual([
      expect.objectContaining({
        fullName: "Ani Calon",
        personalEmail: "ani@example.test",
        employeeNumber: "25.11.ACP.021",
        companyId: ID(1),
        employmentStatusId: ID(4),
        positionId: ID(3),
        invite: true,
      }),
      expect.objectContaining({ fullName: "Budi Calon", invite: false }),
    ]);
    // Pengiriman: antrean diproses otomatis selama halaman terbuka.
    expect(await screen.findByText(/2 calon disimpan/)).toBeInTheDocument();
    await waitFor(
      () => expect(calls.some((c) => c.path === "/onboarding-invitations/process")).toBe(true),
      { timeout: 4000 },
    );
    expect(await screen.findByText("1/1")).toBeInTheDocument();
  }, 15_000);
});
