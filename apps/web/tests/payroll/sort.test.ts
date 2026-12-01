import { describe, expect, it } from "vitest";
import { sortSlips } from "@/features/payroll/pages/period-page";
import type { AdminPayslip } from "@/features/payroll/schemas";

const slip = (nip: string, name: string, thp: string, version = 1) =>
  ({
    id: nip,
    version,
    header: { employeeNumber: nip, fullName: name },
    takeHomePay: thp,
    compensationNet: "0.00",
  }) as unknown as AdminPayslip;
const rows = [
  slip("003", "Citra", "900000.00"),
  slip("001", "Budi", "12000000.00", 2),
  slip("002", "Ani", "12000000.00"),
];
const ids = (r: AdminPayslip[]) => r.map((s) => s.id);

describe("sortSlips (urut klien tabel slip)", () => {
  it("bawaan NIP naik", () => {
    expect(ids(sortSlips(rows, { field: "employeeNumber", direction: "asc" }))).toEqual([
      "001",
      "002",
      "003",
    ]);
  });
  it("nama, THP turun (nominal besar tepat, seri → NIP), versi", () => {
    expect(ids(sortSlips(rows, { field: "fullName", direction: "asc" }))).toEqual([
      "002",
      "001",
      "003",
    ]);
    expect(ids(sortSlips(rows, { field: "takeHomePay", direction: "desc" }))).toEqual([
      "002",
      "001",
      "003",
    ]);
    expect(ids(sortSlips(rows, { field: "version", direction: "desc" }))[0]).toBe("001");
  });
});
