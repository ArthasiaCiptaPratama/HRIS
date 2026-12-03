import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApprovalSteps, StepChips } from "@/features/time-management/components/display";
import { type Approval, approvalSchema } from "@/features/time-management/schemas";

// EMP-D8 P1: satu langkah HR memakai kind dari kontrak, bukan asumsi SINGLE = Atasan.
const approval: Approval = {
  id: "request",
  subjectType: "ATTENDANCE_PUNCH",
  subjectId: "punch",
  status: "PENDING",
  createdAt: "2026-11-24T03:30:00Z",
  decidedAt: null,
  canDecide: true,
  canOverride: false,
  mode: "SINGLE",
  steps: [
    {
      kind: "HR",
      decision: "PENDING",
      decidedAt: null,
      note: null,
      isOverride: false,
      myRight: "regular",
      level: 0,
      approverName: null,
    },
  ],
};
describe("EMP-D8 P1: HR-only approval", () => {
  it("accepts the one-step contract and renders HR in the detail", () => {
    const parsed = approvalSchema.parse(approval);
    render(<ApprovalSteps approval={parsed} />);
    expect(screen.getByText("HR")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(within(screen.getByRole("listitem")).getByText("Menunggu")).toBeInTheDocument();
    expect(screen.queryByText("Atasan")).not.toBeInTheDocument();
  });
  it("renders only HR in the compact mobile summary", () => {
    render(<StepChips approval={approval} />);
    expect(screen.getByText("HR")).toBeInTheDocument();
    expect(screen.queryByText("Atasan")).not.toBeInTheDocument();
  });
});

// TM-D47: approval berjenjang — beberapa langkah MANAGER, dibedakan oleh level.
const step = (
  kind: "MANAGER" | "HR",
  level: number,
  decision: Approval["steps"][number]["decision"] = "PENDING",
  approverName: string | null = null,
): Approval["steps"][number] => ({
  kind,
  level,
  approverName,
  decision,
  decidedAt: decision === "APPROVED" ? "2026-11-24T04:00:00Z" : null,
  note: null,
  isOverride: false,
  myRight: null,
});
const tiered = (steps: Approval["steps"]): Approval => ({
  ...approval,
  mode: "TIERED",
  steps,
});

describe("TM-D47: approval berjenjang", () => {
  it("renders every tier with its own label and approver, without duplicate keys", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ApprovalSteps
        approval={tiered([
          step("MANAGER", 1, "APPROVED", "Budi"),
          step("MANAGER", 2, "PENDING", "Sari"),
          step("MANAGER", 3),
          step("HR", 0),
        ])}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("Atasan tingkat 2")).toBeInTheDocument();
    expect(screen.getByText("Atasan tingkat 3")).toBeInTheDocument();
    expect(screen.getByText("· Budi")).toBeInTheDocument();
    expect(screen.getByText("· Sari")).toBeInTheDocument();
    expect(screen.getByText(/Berjenjang:/)).toBeInTheDocument();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("marks a tier waiting for the previous one, then drops the mark once it is approved", () => {
    const { rerender } = render(
      <ApprovalSteps approval={tiered([step("MANAGER", 1), step("MANAGER", 2), step("HR", 0)])} />,
    );
    expect(screen.getByText("Menunggu tingkat 1")).toBeInTheDocument();
    expect(screen.getByText("Menunggu (paralel dengan atasan)")).toBeInTheDocument();
    rerender(
      <ApprovalSteps
        approval={tiered([step("MANAGER", 1, "APPROVED"), step("MANAGER", 2), step("HR", 0)])}
      />,
    );
    expect(screen.queryByText("Menunggu tingkat 1")).not.toBeInTheDocument();
  });

  it("keeps the non-tiered view unchanged: no order, no tier text", () => {
    render(
      <ApprovalSteps
        approval={{
          ...approval,
          mode: "PARALLEL",
          steps: [step("MANAGER", 0), step("HR", 0)],
        }}
      />,
    );
    expect(screen.getByText("Atasan")).toBeInTheDocument();
    expect(screen.queryByText(/Berjenjang/)).not.toBeInTheDocument();
    expect(screen.queryByText(/tingkat/)).not.toBeInTheDocument();
    expect(screen.queryByText("1.")).not.toBeInTheDocument();
  });

  it("parses an old payload without the new fields into defaults", () => {
    const { mode: _m, ...rest } = approval;
    const old = {
      ...rest,
      steps: [
        {
          kind: "HR",
          decision: "PENDING",
          decidedAt: null,
          note: null,
          isOverride: false,
          myRight: null,
        },
      ],
    };
    const parsed = approvalSchema.parse(old);
    expect(parsed.mode).toBe("PARALLEL");
    expect(parsed.steps[0]).toMatchObject({ level: 0, approverName: null });
  });

  it("summarises each tier in the compact chips", () => {
    render(
      <StepChips approval={tiered([step("MANAGER", 1), step("MANAGER", 2), step("HR", 0)])} />,
    );
    expect(screen.getByText("Atasan tingkat 2")).toBeInTheDocument();
  });
});
