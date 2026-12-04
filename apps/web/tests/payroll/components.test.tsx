import { PAYSLIP_BENEFIT_NOTE } from "@hris/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { formatMoney, formatTemplateMoney } from "@/features/payroll/format";
import type { FileRowPerson } from "@/features/payroll/import";
import { groupEntries, ImportPreview, splitMessage } from "@/features/payroll/import-preview";
import type { ImportIssue, Payslip } from "@/features/payroll/schemas";
import { SlipDetails } from "@/features/payroll/slip-details";

const slip: Payslip = {
  id: "00000000-0000-4000-8000-000000000001",
  periodId: "00000000-0000-4000-8000-000000000002",
  employeeId: "00000000-0000-4000-8000-000000000003",
  version: 1,
  salaryScheme: "GROSS",
  header: {
    employeeNumber: "001",
    fullName: "Ani Uji",
    jobPosition: "Staff",
    organization: "Operasional",
    companyName: "PT Uji",
    gradeLevel: "L1",
    ptkp: "TK/0",
    npwp: "••••0001",
    bankName: "Bank Uji",
    accountNumber: "••••0002",
  },
  // Benefits & Kompensasi berisi supaya kedua bagian tampil (bagian kosong disembunyikan, PAY-D32).
  items: [
    { componentCode: "BASIC_SALARY", group: "EARNING", amount: "1500000.00" },
    { componentCode: "BPJS_JKM_COMPANY", group: "BENEFIT", amount: "100000.00" },
    { componentCode: "ATTENDANCE_DEDUCTION", group: "COMPENSATION", amount: "1000.25" },
  ],
  totalEarnings: "1500000.00",
  totalDeductions: "100000.50",
  takeHomePay: "1399999.50",
  totalBenefits: "100000.00",
  compensationNet: "-1000.25",
  revisionReason: null,
  publishedAt: null,
  supersededAt: null,
};
const summary = { new: 1, changed: 2, unchanged: 3, skipped: 0 };
const entry = (
  e: Pick<ImportIssue, "sheet" | "row" | "column" | "message"> & Partial<ImportIssue>,
): ImportIssue => ({ code: "OTHER", fullName: null, employeeId: null, ...e });
const changes = [
  {
    employeeNumber: "001",
    fullName: "Ani Uji",
    kind: "CHANGED" as const,
    takeHomePayBefore: "1000000.00",
    takeHomePayAfter: "1250000.00",
  },
];
describe("pratinjau impor", () => {
  it("menampilkan isu lengkap dan tidak mengizinkan simpan", () => {
    const save = vi.fn();
    render(
      <ImportPreview
        result={{
          warnings: [],
          revisionReasonRequired: false,
          summary,
          changes: [],
          issues: [
            entry({ sheet: "Slip", row: 2, column: "Gaji Pokok", message: "Angka tidak valid" }),
          ],
        }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={save}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Berubah 2/)).not.toBeInTheDocument();
    expect(screen.getByText("Perbaiki di Excel, lalu unggah ulang.")).toBeInTheDocument();
    // Tabel massal: kelompok berjudul pesannya, baris menyebut kolom + sheet & baris Excel.
    const list = screen.getByRole("list", { name: "Masalah impor" });
    expect(list).toHaveTextContent("Angka tidak valid");
    expect(list).toHaveTextContent("Kolom Gaji Pokok");
    expect(list).toHaveTextContent("Slip baris 2");
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(save).not.toHaveBeenCalled();
  });
  it("mewajibkan alasan revisi untuk periode Terbit", () => {
    const props = {
      result: { summary, warnings: [], revisionReasonRequired: true, issues: [], changes },
      published: true,
      reason: "",
      onReasonChange: vi.fn(),
      pending: false,
      onSave: vi.fn(),
      onCancel: vi.fn(),
    };
    const { rerender } = render(<ImportPreview {...props} />);
    expect(screen.getByLabelText("Alasan revisi")).toBeRequired();
    expect(screen.getByRole("button", { name: "Simpan revisi" })).toBeDisabled();
    rerender(<ImportPreview {...props} reason="abc" />);
    expect(screen.getByRole("button", { name: "Simpan revisi" })).toBeDisabled();
    rerender(<ImportPreview {...props} reason="Koreksi angka" />);
    expect(screen.getByRole("button", { name: "Simpan revisi" })).toBeEnabled();
    // H3: siapa yang berubah + THP sebelum → sesudah.
    const table = screen.getByRole("table", { name: "Perubahan slip" });
    expect(table).toHaveTextContent("Ani Uji");
    expect(table).toHaveTextContent("Rp 1.000.000");
    expect(table).toHaveTextContent("Rp 1.250.000");
  });
  it.each([false, true])(
    "peringatan tidak memblok simpan; alasan opsional saat terbit=%s",
    (published) => {
      const save = vi.fn();
      render(
        <ImportPreview
          result={{
            summary,
            issues: [],
            changes,
            revisionReasonRequired: false,
            warnings: [
              entry({
                sheet: "Laporan",
                row: 5,
                column: "THP",
                message: "Selisih pembulatan",
                code: "ROUNDING",
              }),
            ],
          }}
          published={published}
          reason=""
          onReasonChange={vi.fn()}
          pending={false}
          onSave={save}
          onCancel={vi.fn()}
        />,
      );
      const table = screen.getByRole("list", { name: "Peringatan impor" });
      // Laporan payroll: tanpa nama sheet; baris Excel jadi info sekunder.
      expect(table).not.toHaveTextContent("Laporan payroll");
      expect(table).toHaveTextContent("Selisih pembulatan ke sen");
      expect(table).toHaveTextContent("baris 5");
      expect(screen.queryByRole("list", { name: "Masalah impor" })).not.toBeInTheDocument();
      if (published) {
        expect(screen.getByLabelText("Alasan revisi")).not.toBeRequired();
        expect(
          screen.getByText(
            "Keterangan Perubahan di file dipakai sebagai alasan revisi per karyawan.",
          ),
        ).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole("button", { name: published ? "Simpan revisi" : "Simpan" }));
      expect(save).toHaveBeenCalledOnce();
    },
  );
  it("draf tanpa masalah dapat disimpan tanpa alasan", () => {
    const save = vi.fn();
    render(
      <ImportPreview
        result={{
          summary: { ...summary, skipped: 131 },
          warnings: [],
          revisionReasonRequired: false,
          issues: [],
          changes,
        }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={save}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/Dilewati 131 \(semua angka kosong\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(save).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Alasan revisi")).not.toBeInTheDocument();
  });
});
describe("PAY-D38: pratinjau per orang", () => {
  const people = new Map<string, FileRowPerson>([
    ["Laporan-5", { employeeNumber: "9999.AAA.001", name: "Nama Di File" }],
    ["Laporan-6", { employeeNumber: "9999.AAA.002", name: "Budi File" }],
    ["Laporan-7", { employeeNumber: "9999.AAA.003", name: null }],
    ["Laporan-8", { employeeNumber: "9999.AAA.004", name: "Citra File" }],
    ["Laporan-9", { employeeNumber: "9999.AAA.005", name: "Dewi File" }],
  ]);
  const ZERO =
    "Angka 0 di depan nomor rekening hilang di data HRIS. Perbaiki di profil karyawan; slip memakai rekening sistem.";
  const differ = (a: string, b: string) =>
    `Berbeda dengan rekening di HRIS (HRIS ••••${a}, file ••••${b}); slip memakai rekening sistem.`;
  const acct = (row: number, code: ImportIssue["code"], message: string, id: string | null) =>
    entry({
      sheet: "Laporan",
      row,
      column: "Nomor Rekening",
      message,
      code,
      fullName: id ? `HRIS ${row}` : null,
      employeeId: id,
    });
  const warnings = [
    acct(5, "ACCOUNT_LEADING_ZERO", ZERO, "e5"),
    acct(6, "ACCOUNT_LEADING_ZERO", ZERO, "e6"),
    acct(7, "ACCOUNT_DIFFERENT", differ("0001", "0002"), "e7"),
    acct(8, "ACCOUNT_DIFFERENT", differ("0003", "0004"), null),
    ...["Upah Gross", "Upah Nett", "THP"].map((column) =>
      entry({
        sheet: "Laporan",
        row: 9,
        column,
        message: "Selisih pembulatan ke sen (≤ Rp1); slip memakai hasil hitung ulang.",
        code: "ROUNDING",
      }),
    ),
  ];
  const issues = [
    entry({
      sheet: "Laporan",
      row: 5,
      column: "NIP",
      code: "NIP_UNKNOWN",
      message: "NIP tidak ditemukan di HRIS. Tambahkan karyawan atau periksa NIP.",
    }),
    entry({
      sheet: "Laporan",
      row: 6,
      column: "NIP",
      code: "NIP_UNKNOWN",
      message: "NIP tidak ditemukan di HRIS. Tambahkan karyawan atau periksa NIP.",
    }),
    entry({
      sheet: "Laporan",
      row: 7,
      column: "NIP",
      code: "ENDED_BEFORE",
      message: "Sudah keluar per 15 Nov 2026, sebelum periode ini.",
      fullName: "Eko HRIS",
      employeeId: "e7",
    }),
  ];

  it.each([
    [
      "NIP_UNKNOWN",
      "NIP tidak ditemukan di PT yang Anda kelola. Periksa NIP atau minta Super Admin.",
      "Periksa NIP atau minta Super Admin.",
      null,
    ],
    [
      "ACCOUNT_LEADING_ZERO",
      "Angka 0 di depan nomor rekening hilang di data HRIS. Perbaiki di profil karyawan; slip memakai rekening sistem.",
      "Perbaiki di profil karyawan; slip memakai rekening sistem.",
      null,
    ],
    ["OTHER_COMPANY", "Terdaftar di PT lain: PT Contoh (Dummy).", null, "PT Contoh (Dummy)"],
    ["OTHER_COMPANY", "Terdaftar di PT lain.", null, null],
    [
      "ACCOUNT_DIFFERENT",
      "Berbeda dengan rekening di HRIS (HRIS ••••0001, file ••••0002); slip memakai rekening sistem.",
      "Slip memakai rekening sistem.",
      "HRIS ••••0001, file ••••0002",
    ],
    [
      "JOINED_AFTER",
      "Mulai bekerja 10 Jun 2027, setelah periode ini.",
      null,
      "Mulai bekerja 10 Jun 2027",
    ],
  ] as const)("splitMessage %s: tanpa mengulang judul", (code, message, shared, own) => {
    expect(splitMessage(code, message)).toEqual({ shared, own });
  });

  it("judul NIP tak dikenal mengikuti pesan (SA vs akun bercakupan terbatas)", () => {
    const limited = entry({
      sheet: "Laporan",
      row: 5,
      column: "NIP",
      code: "NIP_UNKNOWN",
      message: "NIP tidak ditemukan di PT yang Anda kelola. Periksa NIP atau minta Super Admin.",
    });
    expect(groupEntries([limited], people)[0]).toMatchObject({
      title: "NIP tidak ditemukan di PT yang Anda kelola",
      description: "Periksa NIP atau minta Super Admin.",
    });
  });

  it("kelompok per jenis, satu baris per orang; pesan sama ditulis sekali", () => {
    const groups = groupEntries(warnings, people);
    expect(groups.map((g) => [g.code, g.people.length, g.description])).toEqual([
      ["ACCOUNT_LEADING_ZERO", 2, "Perbaiki di profil karyawan; slip memakai rekening sistem."],
      ["ACCOUNT_DIFFERENT", 2, "Slip memakai rekening sistem."],
      ["ROUNDING", 1, "Slip memakai hasil hitung ulang."],
    ]);
    // Tiga kolom pembulatan pada satu orang = satu baris.
    expect(groups[2]?.people[0]).toMatchObject({
      employeeNumber: "9999.AAA.005",
      places: ["baris 9"],
    });
    // Rincian per orang = masker saja (judul & tindakan tidak diulang per baris).
    expect(groups[1]?.people.map((p) => p.lines)).toEqual([
      ["HRIS ••••0001, file ••••0002"],
      ["HRIS ••••0003, file ••••0004"],
    ]);
    // Nama HRIS diutamakan; tanpa nama HRIS → nama di file (ditandai).
    expect(groups[1]?.people.map((p) => [p.name, p.nameFromFile])).toEqual([
      ["HRIS 7", false],
      ["Citra File", true],
    ]);
  });

  it("masalah: ringkasan jumlah orang, nama di file ditandai, tanpa kolom Sheet", () => {
    render(
      <ImportPreview
        result={{ summary, issues, changes: [], revisionReasonRequired: false, warnings: [] }}
        people={people}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "3 masalah pada 3 karyawan — belum ada yang disimpan.",
    );
    const unknown = screen.getByRole("list", { name: "Daftar: NIP tidak ditemukan di HRIS" });
    expect(unknown).toHaveTextContent("Nama Di File");
    expect(unknown).toHaveTextContent("9999.AAA.001");
    expect(screen.getAllByText("(nama di file)")).toHaveLength(2);
    // Keterangan kelompok = tindakannya saja (judul tidak diulang).
    expect(screen.getByText("Tambahkan karyawan atau periksa NIP.")).toBeVisible();
    expect(screen.queryByText(/NIP tidak ditemukan di HRIS\. /)).not.toBeInTheDocument();
    const ended = screen.getByRole("list", { name: "Daftar: Sudah keluar sebelum periode" });
    expect(ended).toHaveTextContent("Eko HRIS");
    expect(ended).toHaveTextContent("Keluar per 15 Nov 2026");
    expect(ended).not.toHaveTextContent("sebelum periode ini");
    expect(screen.queryByText("Laporan payroll")).not.toBeInTheDocument();
    expect(screen.queryByText("Sheet")).not.toBeInTheDocument();
    // Tidak ada tautan profil untuk masalah NIP.
    expect(screen.queryByRole("button", { name: "Buka profil" })).not.toBeInTheDocument();
  });

  it("peringatan rekening: Buka profil hanya bila id dikirim API; bulan file ≠ periode di atas", () => {
    const open = vi.fn();
    const save = vi.fn();
    render(
      <ImportPreview
        result={{ summary, issues: [], changes, revisionReasonRequired: false, warnings }}
        people={people}
        fileMonth="2026-11"
        periodMonth="2026-12"
        onOpenEmployee={open}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={save}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        "File tampaknya untuk November 2026, sedangkan periode ini Desember 2026. Pastikan periodenya benar sebelum menyimpan.",
      ),
    ).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Peringatan impor" });
    expect(list.querySelectorAll(":scope > li")).toHaveLength(3);
    expect(screen.getAllByText("2 karyawan")).toHaveLength(2);
    // e5, e6, e7 punya id → 3 tautan; baris 8 tanpa id (di luar cakupan) tanpa tautan.
    const links = screen.getAllByRole("button", { name: "Buka profil", hidden: true });
    expect(links).toHaveLength(3);
    fireEvent.click(links[0] as HTMLElement);
    expect(open).toHaveBeenCalledWith("e5");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(save).toHaveBeenCalledOnce();
  });

  it("bulan sama atau tidak terdeteksi → tanpa peringatan bulan", () => {
    const base = {
      result: { summary, issues: [], changes, revisionReasonRequired: false, warnings: [] },
      published: false,
      reason: "",
      onReasonChange: vi.fn(),
      pending: false,
      onSave: vi.fn(),
      onCancel: vi.fn(),
    };
    const { rerender } = render(
      <ImportPreview {...base} fileMonth="2026-12" periodMonth="2026-12" />,
    );
    expect(screen.queryByText(/File tampaknya untuk/)).not.toBeInTheDocument();
    rerender(<ImportPreview {...base} fileMonth={null} periodMonth="2026-12" />);
    expect(screen.queryByText(/File tampaknya untuk/)).not.toBeInTheDocument();
  });
});
describe("pratinjau tanpa perubahan", () => {
  it("Simpan nonaktif dengan alasan", () => {
    render(
      <ImportPreview
        result={{
          warnings: [],
          revisionReasonRequired: false,
          summary: { new: 0, changed: 0, unchanged: 3, skipped: 0 },
          issues: [],
          changes: [],
        }}
        published={false}
        reason=""
        onReasonChange={vi.fn()}
        pending={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
    expect(screen.getByText("Tidak ada perubahan untuk disimpan.")).toBeInTheDocument();
  });
});
describe("rincian template slip", () => {
  it("mengikuti template: label sel, kotak Earnings/Deduction, THP, Benefits, Kompensasi", () => {
    render(
      <SlipDetails
        slip={slip}
        periodStart="2026-11-01"
        support={{ overtimeHours: 12.5, alphaDays: 2 }}
      />,
    );
    for (const label of [
      "CONFIDENTIAL",
      "Periode:",
      "ID/Name:",
      "Job Position:",
      "Organization:",
      "Grade / Level:",
      "PTKP:",
      "NPWP:",
      "Bank / Account Number:",
      "Earnings",
      "Deduction",
      "TAKE HOME PAY",
      "Benefits *",
      "Kompensasi",
      PAYSLIP_BENEFIT_NOTE,
    ])
      expect(screen.getByText(label)).toBeInTheDocument();
    // PAY-D36: "Periode" = bulan + tahun saja (bukan tanggal cut-off).
    expect(screen.getByText("November 2026")).toBeInTheDocument();
    expect(screen.queryByText("Payroll CutOff")).not.toBeInTheDocument();
    // Nama karyawan tebal di nilai ID/Name.
    expect(screen.getByText("Ani Uji").tagName).toBe("STRONG");
    expect(screen.getAllByText("Total in IDR")).toHaveLength(2);
    // THP memakai "Rp"; Earnings & Deduction sama-sama berkolom "Rp" (baris komponen + Total in IDR); nol = "-".
    expect(screen.getByText("Rp 1.399.999,50")).toBeInTheDocument();
    expect(screen.getByText("(Rp 1.000,25)")).toBeInTheDocument();
    const earnings = screen.getByRole("region", { name: "Earnings" });
    expect(earnings).toHaveTextContent("Gaji PokokRp1.500.000");
    const deduction = screen.getByRole("region", { name: "Deduction" });
    expect(deduction).toHaveTextContent("PPh 21Rp-");
    expect(deduction).toHaveTextContent("Total in IDRRp100.000,50");
    expect(earnings).toHaveTextContent("Total in IDRRp1.500.000");
    expect(screen.getByText(/12,5 jam lembur disetujui · 2 hari tidak hadir/)).toBeInTheDocument();
  });
  it("format template: nol '-', negatif dalam kurung, sen hanya bila ada", () => {
    expect(formatTemplateMoney("0.00")).toBe("-");
    expect(formatTemplateMoney("0.00", true)).toBe("-");
    expect(formatTemplateMoney("12910000.00", true)).toBe("Rp 12.910.000");
    expect(formatTemplateMoney("750000.50")).toBe("750.000,50");
    expect(formatTemplateMoney("-1000.25", true)).toBe("(Rp 1.000,25)");
  });
  it("format id-ID tepat hingga batas nilai Decimal", () => {
    expect(formatMoney("9999999999999.99")).toBe("Rp 9.999.999.999.999,99");
    expect(formatMoney("1000.00")).toBe("Rp 1.000");
    expect(formatMoney("0.50")).toBe("Rp 0,50");
    expect(formatMoney("-1000.25")).toBe("-Rp 1.000,25");
  });
});
