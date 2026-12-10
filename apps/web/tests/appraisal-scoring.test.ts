import { describe, expect, it } from "vitest";
import {
  computeResult,
  findDuplicate,
  formatPercent,
  isComplete,
  maxScore,
  missingCriteria,
  percentage,
  periodLabel,
  predikat,
  templateFromGrade,
  totalScore,
} from "@/features/appraisal/scoring";
import {
  appraisalSchema,
  loadAppraisals,
  STORAGE_KEY,
  saveAppraisals,
} from "@/features/appraisal/storage";
import {
  TEMPLATE_CODES,
  TEMPLATE_REVISION,
  TEMPLATES,
  type TemplateCode,
} from "@/features/appraisal/templates";

// PK-D2–D5: templat, rumus & predikat Penilaian Kinerja (RDA-FRM-HMC-06 Rev 00). Tidak bergantung saklar fitur.

const all = (code: TemplateCode, value: number) =>
  Object.fromEntries(TEMPLATES[code].criteria.map((c) => [c.code, value]));

describe("templat penilaian", () => {
  it("G12 = 11 kriteria (maks 44), G3 = 13 kriteria (maks 52)", () => {
    expect(TEMPLATES.G12.criteria).toHaveLength(11);
    expect(TEMPLATES.G3.criteria).toHaveLength(13);
    expect(maxScore("G12")).toBe(44);
    expect(maxScore("G3")).toBe(52);
  });

  it("urutan kriteria sesuai formulir dan kode unik", () => {
    expect(TEMPLATES.G12.criteria.map((c) => c.code).slice(-3)).toEqual([
      "ATTENDANCE",
      "K3L",
      "FIVE_R",
    ]);
    expect(TEMPLATES.G3.criteria.map((c) => c.code).slice(-4)).toEqual([
      "PRIORITY_SCALE",
      "LEADERSHIP",
      "K3L",
      "FIVE_R",
    ]);
    for (const code of TEMPLATE_CODES) {
      const codes = TEMPLATES[code].criteria.map((c) => c.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const c of TEMPLATES[code].criteria) {
        expect(c.descriptors).toHaveLength(4);
        for (const d of c.descriptors) expect(d.trim()).not.toBe("");
      }
    }
  });

  it("batas predikat tertutup tanpa celah dan menutupi rentang min–maks", () => {
    for (const code of TEMPLATE_CODES) {
      const { bands, criteria } = TEMPLATES[code];
      expect(bands[0]?.min).toBe(criteria.length);
      expect(bands.at(-1)?.max).toBe(maxScore(code));
      bands.slice(1).forEach((band, i) => {
        expect(band.min).toBe((bands[i]?.max ?? 0) + 1);
      });
    }
  });
});

describe("persentase (pembulatan 2 desimal, setengah naik)", () => {
  it("33/44 = 75.00 dan 29/52 = 55.77", () => {
    expect(percentage(33, 44)).toBe(75);
    expect(formatPercent(percentage(33, 44))).toBe("75.00%");
    expect(percentage(29, 52)).toBe(55.77);
    expect(formatPercent(percentage(29, 52))).toBe("55.77%");
  });

  it("kasus tepat setengah dibulatkan naik (1/32 = 3.125 → 3.13)", () => {
    expect(percentage(1, 32)).toBe(3.13);
  });

  it("batas: 0 dan penuh", () => {
    expect(percentage(0, 44)).toBe(0);
    expect(percentage(44, 44)).toBe(100);
    expect(percentage(5, 0)).toBe(0);
  });
});

describe("predikat dari total", () => {
  const cases: [TemplateCode, number, string | null][] = [
    ["G12", 10, null],
    ["G12", 11, "Poor"],
    ["G12", 20, "Poor"],
    ["G12", 21, "Average"],
    ["G12", 29, "Average"],
    ["G12", 30, "Good"],
    ["G12", 33, "Good"],
    ["G12", 37, "Good"],
    ["G12", 38, "Excellent"],
    ["G12", 44, "Excellent"],
    ["G12", 45, null],
    ["G3", 12, null],
    ["G3", 13, "Poor"],
    ["G3", 24, "Poor"],
    ["G3", 25, "Average"],
    ["G3", 35, "Average"],
    ["G3", 36, "Good"],
    ["G3", 44, "Good"],
    ["G3", 45, "Excellent"],
    ["G3", 52, "Excellent"],
    ["G3", 53, null],
  ];
  it.each(cases)("%s total %i → %s", (code, total, expected) => {
    expect(predikat(code, total)).toBe(expected);
  });
});

describe("kelengkapan & hasil", () => {
  it("nilai kosong, di luar 1–4, atau bukan bilangan bulat ditolak", () => {
    expect(isComplete("G12", all("G12", 3))).toBe(true);
    expect(isComplete("G12", {})).toBe(false);
    const partial = { ...all("G12", 3), K3L: undefined };
    expect(missingCriteria("G12", partial)).toEqual(["K3L"]);
    expect(isComplete("G12", { ...all("G12", 3), K3L: 5 })).toBe(false);
    expect(isComplete("G12", { ...all("G12", 3), K3L: 0 })).toBe(false);
    expect(isComplete("G12", { ...all("G12", 3), K3L: 2.5 })).toBe(false);
  });

  it("skor G12 tidak cukup untuk G3 (kriteria tambahan kosong)", () => {
    expect(missingCriteria("G3", all("G12", 4))).toEqual(["PRIORITY_SCALE", "LEADERSHIP"]);
  });

  it("G12 total 33 → 75.00% → Good", () => {
    const scores = { ...all("G12", 3) }; // 11 × 3 = 33
    const result = computeResult("G12", scores);
    expect(totalScore("G12", scores)).toBe(33);
    expect(result).toMatchObject({ total: 33, max: 44, percent: 75, complete: true });
    expect(result.predikat).toBe("Good");
  });

  it("belum lengkap: total sementara, tanpa predikat", () => {
    const result = computeResult("G3", { KNOWLEDGE: 4, PRODUCTIVITY: 4 });
    expect(result).toMatchObject({ total: 8, max: 52, complete: false, predikat: null });
  });
});

describe("templat dari grade (PK-D5)", () => {
  it.each([
    ["Grade 1", "G12"],
    ["Grade 2", "G12"],
    ["G-2", "G12"],
    ["Grade 3", "G3"],
    ["3", "G3"],
    ["4", null],
    ["Grade 12", null],
    ["Manager", null],
    [null, null],
    [undefined, null],
  ])("%s → %s", (grade, expected) => {
    expect(templateFromGrade(grade)).toBe(expected);
  });
});

describe("periode & duplikat (PK-D4)", () => {
  const rec = (id: string, employeeId: string, semester: "S1" | "S2", year: number) => ({
    id,
    employeeId,
    period: { semester, year },
  });
  const records = [
    rec("a", "e1", "S1", 2026),
    rec("b", "e1", "S2", 2026),
    rec("c", "e2", "S1", 2026),
  ];

  it("label periode", () => {
    expect(periodLabel({ semester: "S1", year: 2026 })).toBe("Januari s/d Juni 2026");
    expect(periodLabel({ semester: "S2", year: 2026 })).toBe("Juli s/d Desember 2026");
  });

  it("karyawan + semester + tahun yang sama = duplikat", () => {
    const dup = findDuplicate(records, {
      employeeId: "e1",
      period: { semester: "S1", year: 2026 },
    });
    expect(dup?.id).toBe("a");
  });

  it("periode atau karyawan lain bukan duplikat", () => {
    expect(
      findDuplicate(records, { employeeId: "e1", period: { semester: "S1", year: 2027 } }),
    ).toBeUndefined();
    expect(
      findDuplicate(records, { employeeId: "e3", period: { semester: "S1", year: 2026 } }),
    ).toBeUndefined();
  });

  it("mengubah rekaman yang sama tidak dianggap duplikat", () => {
    expect(
      findDuplicate(records, { employeeId: "e1", period: { semester: "S1", year: 2026 } }, "a"),
    ).toBeUndefined();
  });
});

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
    scores: all("G12", 3),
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
