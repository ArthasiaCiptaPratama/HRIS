import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { computeOvertimeDay } from "@hris/shared";
import { Prisma } from "../../../generated/prisma/client.ts";
import * as overtime from "../overtime.repository.ts";
import * as calculation from "../overtime.service.ts";
import { alphaDaysByEmployee, overtimeHoursByEmployee } from "../payroll-facts.ts";

const from = "2026-11-01",
  to = "2026-11-30";
const range = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) };
type Day = Awaited<ReturnType<typeof overtime.daysWithPunches>>[number];
const day = (status: Day["status"], workDate = from): Day => ({
  id: crypto.randomUUID(),
  employeeId: "employee",
  companyId: "company",
  managerEmployeeId: null,
  workDate: new Date(`${workDate}T00:00:00Z`),
  shiftId: null,
  shiftCode: null,
  scheduledStart: null,
  scheduledEnd: null,
  checkOutDeadline: null,
  workLocationId: null,
  status,
  labels: [],
  alphaVerification: null,
  alphaVerificationNote: null,
  alphaVerifiedBy: null,
  alphaVerifiedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  punches: [
    {
      id: "punch",
      dayId: "day",
      kind: "IN",
      at: new Date(),
      latitude: null,
      longitude: null,
      accuracyM: null,
      altitudeM: null,
      distanceM: null,
      workLocationId: null,
      insideGeofence: true,
      labels: [],
      reason: null,
      selfiePath: null,
      selfiePurgedAt: null,
      userAgent: null,
      status: "APPROVED",
      source: "DEVICE",
      channel: "PWA",
      appVersion: null,
      idempotencyKey: null,
      manualByAccountId: null,
      decidedAt: null,
      createdAt: new Date(),
    },
  ],
});
afterEach(() => mock.restore());
describe("payroll facts", () => {
  test("approved actual minutes plus approved routine overtime; no equivalent multipliers; inclusive range", async () => {
    spyOn(overtime, "scheduledRosterDays").mockResolvedValue([]);
    const days = spyOn(overtime, "daysWithPunches").mockResolvedValue([
      day("APPROVED", from),
      day("APPROVED", to),
      day("PENDING"),
      day("REJECTED"),
      day("ALPHA"),
    ]);
    const approved = spyOn(overtime, "approvedOvertimeTotals").mockResolvedValue([
      { employeeId: "employee", proposedMin: 90, equivalentHours: new Prisma.Decimal("99") },
    ]);
    spyOn(calculation, "loadCalcContext").mockResolvedValue({
      shifts: new Map(),
      holidays: new Set(),
      formulas: new Map(),
      breakLocations: new Set(),
      orders: new Map(),
    });
    const computed = computeOvertimeDay({
      dayType: "WORKDAY",
      formula: "SIX_DAY",
      scheduledStart: 0,
      scheduledEnd: 9 * 3_600_000,
      regularOvertimeMin: 60,
      lateToleranceMin: 0,
      breakMin: 0,
      breakPaid: true,
      breakRequired: false,
      checkIn: 0,
      checkOut: 9 * 3_600_000,
      breakStart: null,
      breakEnd: null,
    });
    const calc = spyOn(calculation, "calcDay").mockReturnValue({
      dayType: "WORKDAY",
      formula: "SIX_DAY",
      result: { ...computed, regularMin: 60, regularEquivalentHours: 20 },
    });
    const result = await overtimeHoursByEmployee(["employee", "none", "employee"], from, to);
    expect(result.get("employee")).toBe(3.5);
    expect(result.get("none")).toBe(0);
    expect(calc).toHaveBeenCalledTimes(2);
    expect(days).toHaveBeenCalledWith({
      employeeId: { in: ["employee", "none", "employee"] },
      workDate: range,
    });
    expect(approved).toHaveBeenCalledWith(["employee", "none", "employee"], range);
  });
  test("Alpha only, inclusive work dates; missing employees get zero", async () => {
    const read = spyOn(overtime, "daysWithPunches").mockResolvedValue([
      day("ALPHA", from),
      day("ALPHA", to),
    ]);
    const result = await alphaDaysByEmployee(["employee", "none"], from, to);
    expect([...result]).toEqual([
      ["employee", 2],
      ["none", 0],
    ]);
    expect(read).toHaveBeenCalledWith({
      employeeId: { in: ["employee", "none"] },
      status: "ALPHA",
      workDate: range,
    });
  });
  test("empty employee lists never query", async () => {
    const read = spyOn(overtime, "daysWithPunches");
    expect(await alphaDaysByEmployee([], from, to)).toEqual(new Map());
    expect(await overtimeHoursByEmployee([], from, to)).toEqual(new Map());
    expect(read).not.toHaveBeenCalled();
  });
});
