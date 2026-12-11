import { TEMPLATE_REVISION } from "@hris/shared";
import { describe, expect, it } from "vitest";
import {
  appraisalSchema,
  loadAppraisals,
  STORAGE_KEY,
  saveAppraisals,
} from "@/features/appraisal/storage";

describe("penyimpanan localStorage", () => {
  const sample = {
    id: "r1",
    employeeId: "e1",
    employee: {
      name: "Karyawan Uji",
      position: "Staf",
      grade: "Grade 2",
      department: "Divisi Uji",
    },
    templateCode: "G12",
    templateRevision: TEMPLATE_REVISION,
    period: { semester: "S1", year: 2026 },
    scores: { ATTENDANCE: 3 },
    appraiser: { id: "m1", name: "Atasan Uji", position: "Kepala" },
    superior: null,
    notes: "",
    developmentAreas: "",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  };
  const fake = (initial?: string) => {
    let value = initial ?? null;
    return {
      getItem: () => value,
      setItem: (_: string, v: string) => {
        value = v;
      },
    };
  };

  it("simpan lalu baca kembali, memakai kunci berversi", () => {
    const store = fake();
    const parsed = appraisalSchema.parse(sample);
    expect(saveAppraisals([parsed], store)).toBe(true);
    expect(loadAppraisals(store)).toEqual([parsed]);
    expect(STORAGE_KEY).toBe("hris.appraisalPrototype.v1");
  });

  it("data rusak tidak membuat error: JSON salah / bentuk salah → kosong", () => {
    expect(loadAppraisals(fake("{bukan json"))).toEqual([]);
    expect(loadAppraisals(fake(JSON.stringify({ version: 2, items: [] })))).toEqual([]);
    expect(loadAppraisals(fake(JSON.stringify([1, 2])))).toEqual([]);
  });

  it("rekaman rusak dilewati, yang valid tetap terbaca", () => {
    const raw = JSON.stringify({
      version: 1,
      items: [
        sample,
        { ...sample, id: "r2", templateCode: "G9" },
        { ...sample, id: "r3", scores: { K3L: 9 } },
      ],
    });
    expect(loadAppraisals(fake(raw)).map((r) => r.id)).toEqual(["r1"]);
  });

  it("penyimpanan yang melempar error mengembalikan false", () => {
    const full = {
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(saveAppraisals([], full)).toBe(false);
  });
});
