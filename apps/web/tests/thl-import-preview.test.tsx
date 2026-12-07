import { IMPORT_ISSUE_MESSAGES } from "@hris/shared";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { previewSchema } from "@/features/employee/import/api";
import { issueText } from "@/features/employee/import/labels";
import { PreviewSheet } from "@/features/employee/import/sheet/preview-sheet";
import type { SheetColumn, SheetRowData } from "@/features/employee/import/sheet/sheet-grid";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));
// Grid virtualization is covered separately; expose the supplied columns/cells here.
vi.mock("@/features/employee/import/sheet/sheet-grid", () => ({
  SheetGrid: ({ columns, rows }: { columns: SheetColumn[]; rows: SheetRowData[] }) => (
    <table>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            {columns.map((c) => (
              <td
                key={c.key}
                title={r.cells[c.key]?.hint}
                className={r.cells[c.key]?.muted ? "text-muted-foreground" : undefined}
              >
                {r.cells[c.key]?.text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
}));

it("menandai Email Pribadi turunan dari Form dengan gaya muted dan hint; ubahan manual menggantikannya", () => {
  localStorage.setItem("hris.import.sheet.extraColumns", JSON.stringify(["personalEmail"]));
  const preview = previewSchema.parse({
    counts: { total: 1, create: 1, update: 0, skip: 0, error: 0, blank: 0, attachments: 0 },
    rows: [
      {
        sourceRow: 2,
        action: "CREATE",
        employeeNumber: "ACP-1",
        fullName: "Ani Contoh",
        companyCode: "ACP",
        newEmployee: true,
        personalEmailFromForm: true,
        employmentStatusId: null,
        changes: [],
        issues: [],
        attachments: 0,
      },
    ],
    masterData: { departments: [], positions: [], grades: [], workLocations: [] },
    skippedFields: [],
    previewHash: "h",
  });
  const props = {
    preview,
    rows: preview.rows,
    rawBySource: new Map([[2, { formAccountEmail: "akun@example.test" }]]),
    fields: ["personalEmail" as const],
    pending: new Set<string>(),
    onEdit: () => {},
    fillEmpty: false,
    columnOf: () => undefined,
    companyOptions: [{ value: "co", label: "ACP" }],
    companyOverrides: {},
    onCompanyOverride: () => {},
    statusOptions: [],
    statusOverrides: {},
    onStatusOverride: () => {},
    holders: { column: false, all: false },
    holderOptions: () => [],
    onChartHolderChoice: () => {},
    toolbar: (button: ReactNode) => button,
  };
  const { rerender } = render(<PreviewSheet {...props} edits={{}} />);
  const fallback = screen.getByText("akun@example.test").closest("td");
  expect(fallback).toHaveClass("text-muted-foreground");
  expect(fallback).toHaveAttribute("title", "dari Email Address Form");

  rerender(
    <PreviewSheet
      {...props}
      edits={{ 2: { personalEmail: "manual@example.test" } }}
      pending={new Set(["2:personalEmail"])}
    />,
  );
  const edited = screen.getByText("manual@example.test").closest("td");
  expect(edited).not.toHaveClass("text-muted-foreground");
  expect(edited).not.toHaveAttribute("title", "dari Email Address Form");
  localStorage.removeItem("hris.import.sheet.extraColumns");
});

describe("K4 pratinjau import upah harian", () => {
  it.each(["SET", "KEEP"] as const)(
    "menampilkan rencana %s dan nominal dari respons API",
    (action) => {
      const preview = previewSchema.parse({
        counts: { total: 1, create: 0, update: 1, skip: 0, error: 0, blank: 0, attachments: 0 },
        rows: [
          {
            sourceRow: 2,
            action: "UPDATE",
            employeeNumber: "THL-1",
            fullName: "Contoh THL",
            companyCode: "ACP",
            newEmployee: false,
            employmentStatusId: null,
            changes: [],
            issues: [],
            attachments: 0,
            dailyWage: { action, amount: 150000, effectiveFrom: "2026-08-01" },
          },
        ],
        masterData: { departments: [], positions: [], grades: [], workLocations: [] },
        skippedFields: [],
        previewHash: "h",
      });
      render(
        <PreviewSheet
          preview={preview}
          rows={preview.rows}
          rawBySource={new Map([[2, { fullName: "Contoh THL", dailyWage: "150000" }]])}
          fields={["fullName", "dailyWage"]}
          edits={{}}
          pending={new Set()}
          onEdit={() => {}}
          fillEmpty={false}
          columnOf={() => undefined}
          companyOptions={[{ value: "co", label: "ACP" }]}
          companyOverrides={{}}
          onCompanyOverride={() => {}}
          statusOptions={[]}
          statusOverrides={{}}
          onStatusOverride={() => {}}
          holders={{ column: false, all: false }}
          holderOptions={() => []}
          onChartHolderChoice={() => {}}
          toolbar={(button) => button}
        />,
      );
      expect(screen.getByRole("columnheader", { name: "Upah harian" })).toBeVisible();
      expect(screen.getByRole("columnheader", { name: "Upah harian · rencana" })).toBeVisible();
      expect(screen.getByText(new RegExp(`${action}.*Rp 150\\.000`))).toBeVisible();
    },
  );
  it.each([
    "INVALID_DAILY_WAGE",
    "DAILY_WAGE_NO_PERMISSION",
    "DAILY_WAGE_IGNORED",
    "DAILY_WAGE_BEFORE_JOIN",
  ])("pesan %s memakai kamus bersama", (code) => {
    expect(issueText({ field: "dailyWage", code }, () => undefined)).toBe(
      `Upah harian: ${IMPORT_ISSUE_MESSAGES[code]}`,
    );
  });
});
