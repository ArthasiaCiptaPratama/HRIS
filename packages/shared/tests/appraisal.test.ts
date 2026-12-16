import { describe, expect, it } from "bun:test";
import {
  APPRAISAL_BULK_MAX,
  APPRAISAL_EVENT_ACTIONS,
  APPRAISAL_EVENT_LABELS,
  APPRAISAL_RATING_LABELS,
  APPRAISAL_STATUS_LABELS,
  APPRAISAL_STATUSES,
  APPRAISAL_TRANSITIONS,
  type AppraisalRating,
  appraisalBulkDraftInputSchema,
  appraisalCreateInputSchema,
  appraisalDecisionNoteSchema,
  appraisalListQuerySchema,
  appraisalReassignInputSchema,
  appraisalRecapQuerySchema,
  appraisalScorePatchSchema,
  appraisalUpdateInputSchema,
  computeResult,
  currentPeriod,
  findDuplicate,
  formatPercent,
  isComplete,
  maxScore,
  missingCriteria,
  percentage,
  periodLabel,
  periodStartDate,
  rating,
  TEMPLATE_CODES,
  TEMPLATES,
  type TemplateCode,
  templateFromGrade,
  totalScore,
} from "../src/index.ts";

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

  it("sama dengan pembulatan referensi untuk seluruh total tiap templat", () => {
    for (const code of TEMPLATE_CODES) {
      const max = maxScore(code);
      for (let total = 0; total <= max; total += 1) {
        expect(percentage(total, max)).toBe(Number(((100 * total) / max).toFixed(2)));
      }
    }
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
  const cases: [TemplateCode, number, AppraisalRating | null][] = [
    ["G12", 10, null],
    ["G12", 11, "POOR"],
    ["G12", 20, "POOR"],
    ["G12", 21, "AVERAGE"],
    ["G12", 29, "AVERAGE"],
    ["G12", 30, "GOOD"],
    ["G12", 33, "GOOD"],
    ["G12", 37, "GOOD"],
    ["G12", 38, "EXCELLENT"],
    ["G12", 44, "EXCELLENT"],
    ["G12", 45, null],
    ["G3", 12, null],
    ["G3", 13, "POOR"],
    ["G3", 24, "POOR"],
    ["G3", 25, "AVERAGE"],
    ["G3", 35, "AVERAGE"],
    ["G3", 36, "GOOD"],
    ["G3", 44, "GOOD"],
    ["G3", 45, "EXCELLENT"],
    ["G3", 52, "EXCELLENT"],
    ["G3", 53, null],
  ];
  it.each(cases)("%s total %i → %s", (code, total, expected) => {
    expect(rating(code, total)).toBe(expected);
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
    expect(result.rating).toBe("GOOD");
  });

  it("belum lengkap: total sementara, tanpa predikat", () => {
    const result = computeResult("G3", { KNOWLEDGE: 4, PRODUCTIVITY: 4 });
    expect(result).toMatchObject({ total: 8, max: 52, complete: false, rating: null });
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
  ] satisfies [string | null | undefined, TemplateCode | null][])("%s → %s", (grade, expected) => {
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

  it("awal semester berupa tanggal kalender", () => {
    expect(periodStartDate({ semester: "S1", year: 2000 })).toBe("2000-01-01");
    expect(periodStartDate({ semester: "S2", year: 2100 })).toBe("2100-07-01");
  });

  it("periode berjalan memilih semester dari bulan dan tahun", () => {
    expect(currentPeriod(new Date(2026, 5, 30))).toEqual({ semester: "S1", year: 2026 });
    expect(currentPeriod(new Date(2026, 6, 1))).toEqual({ semester: "S2", year: 2026 });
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

const employeeId = "00000000-0000-4000-8000-000000000001";
const companyId = "00000000-0000-4000-8000-000000000002";
const draft = { employeeId, templateCode: "G12", periodYear: 2026, periodSemester: "S2" } as const;

describe("skema input appraisal", () => {
  it.each([0, 5, 2.5])("skor %s ditolak", (score) => {
    const patch = { criterionCode: "KNOWLEDGE", score };
    expect(appraisalScorePatchSchema.safeParse(patch).success).toBe(false);
    expect(appraisalUpdateInputSchema.safeParse({ scores: [patch] }).success).toBe(false);
  });

  it("menerima perubahan sebagian dan null untuk menghapus skor", () => {
    const scores = [
      { criterionCode: "KNOWLEDGE", score: 4 },
      { criterionCode: "TEAMWORK", score: null },
    ];
    expect(appraisalUpdateInputSchema.parse({ scores })).toEqual({ scores });
    expect(appraisalUpdateInputSchema.safeParse({ scores: [scores[0], scores[0]] }).success).toBe(
      false,
    );
    expect(appraisalScorePatchSchema.safeParse({ ...scores[0], extra: true }).success).toBe(false);
  });

  it.each([
    ["total", 33],
    ["totalScore", 33],
    ["max", 44],
    ["maxScore", 44],
    ["percent", 75],
    ["percentage", 75],
    ["rating", "GOOD"],
    ["revision", 1],
    ["templateRevision", "Rev 00"],
    ["status", "APPROVED"],
  ])("field buatan server %s ditolak", (key, value) => {
    expect(appraisalCreateInputSchema.safeParse({ ...draft, [key]: value }).success).toBe(false);
    expect(appraisalUpdateInputSchema.safeParse({ [key]: value }).success).toBe(false);
  });

  it("draf menerima sendNow dan membedakan orang kosong dari nilai bawaan", () => {
    expect(appraisalCreateInputSchema.parse(draft)).toEqual(draft);
    expect(appraisalCreateInputSchema.parse({ ...draft, sendNow: true, superiorId: null })).toEqual(
      {
        ...draft,
        sendNow: true,
        superiorId: null,
      },
    );
    expect(appraisalCreateInputSchema.safeParse({ ...draft, sendNow: "true" }).success).toBe(false);
    expect(appraisalCreateInputSchema.safeParse({ ...draft, companyId }).success).toBe(false);
    expect(appraisalUpdateInputSchema.safeParse({ employeeId }).success).toBe(false);
  });

  it("bulk menerima paling banyak 200 karyawan dan memvalidasi override secara strict", () => {
    const { employeeId: _, ...defaults } = draft;
    const bulk = { companyId, ...defaults };
    const employeeIds = Array.from(
      { length: APPRAISAL_BULK_MAX },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(appraisalBulkDraftInputSchema.safeParse(bulk).success).toBe(true);
    expect(appraisalBulkDraftInputSchema.safeParse({ ...bulk, employeeIds }).success).toBe(true);
    expect(appraisalBulkDraftInputSchema.safeParse({ ...bulk, employeeIds: [] }).success).toBe(
      false,
    );
    expect(
      appraisalBulkDraftInputSchema.safeParse({ ...bulk, employeeIds: [...employeeIds, companyId] })
        .success,
    ).toBe(false);
    expect(
      appraisalBulkDraftInputSchema.safeParse({
        ...bulk,
        overrides: [{ employeeId, status: "DRAFT" }],
      }).success,
    ).toBe(false);
  });

  it("ganti orang membutuhkan alasan dan minimal satu UUID", () => {
    expect(appraisalReassignInputSchema.safeParse({ reason: "Rotasi" }).success).toBe(false);
    expect(
      appraisalReassignInputSchema.safeParse({ appraiserId: employeeId, reason: " " }).success,
    ).toBe(false);
    expect(
      appraisalReassignInputSchema.safeParse({ appraiserId: null, reason: "Rotasi" }).success,
    ).toBe(false);
    expect(
      appraisalReassignInputSchema.safeParse({
        appraiserId: employeeId,
        superiorId: employeeId,
        reason: "Rotasi",
      }).success,
    ).toBe(true);
  });

  it("catatan keputusan opsional, dipangkas dan dibatasi 2000 karakter", () => {
    expect(appraisalDecisionNoteSchema.parse({})).toEqual({});
    expect(appraisalDecisionNoteSchema.parse({ note: " Baik " })).toEqual({ note: "Baik" });
    expect(appraisalDecisionNoteSchema.safeParse({ note: "a".repeat(2001) }).success).toBe(false);
    expect(
      appraisalDecisionNoteSchema.safeParse({ note: "Baik", status: "APPROVED" }).success,
    ).toBe(false);
  });

  it("query daftar mengurai status dan paginasi serta membiarkan scope bawaan ke API", () => {
    expect(appraisalListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      sort: "period:desc",
    });
    expect(
      appraisalListQuerySchema.parse({
        page: "2",
        pageSize: "50",
        periodYear: "2026",
        status: "AWAITING_APPRAISER,AWAITING_SUPERIOR",
        scope: "hr",
        needsReassignment: "true",
      }),
    ).toMatchObject({
      page: 2,
      pageSize: 50,
      periodYear: 2026,
      status: ["AWAITING_APPRAISER", "AWAITING_SUPERIOR"],
      needsReassignment: true,
    });
    expect(appraisalListQuerySchema.safeParse({ status: "DRAFT,UNKNOWN" }).success).toBe(false);
    expect(appraisalListQuerySchema.safeParse({ pageSize: "101" }).success).toBe(false);
    expect(appraisalListQuerySchema.safeParse({ rating: "Good" }).success).toBe(false);
  });

  it("query rekap membutuhkan PT, tahun dan semester", () => {
    const query = { companyId, periodYear: "2026", periodSemester: "S2" } as const;
    expect(appraisalRecapQuerySchema.parse(query)).toEqual({ ...query, periodYear: 2026 });
    expect(appraisalRecapQuerySchema.safeParse({ ...query, periodYear: "2101" }).success).toBe(
      false,
    );
    expect(appraisalRecapQuerySchema.safeParse({ companyId, periodYear: "2026" }).success).toBe(
      false,
    );
  });
});

describe("tabel transisi appraisal", () => {
  it("label tersedia untuk semua status, event dan predikat formulir", () => {
    expect(Object.keys(APPRAISAL_STATUS_LABELS)).toEqual([...APPRAISAL_STATUSES]);
    expect(Object.keys(APPRAISAL_EVENT_LABELS)).toEqual([...APPRAISAL_EVENT_ACTIONS]);
    expect(APPRAISAL_RATING_LABELS).toEqual({
      POOR: "Poor",
      AVERAGE: "Average",
      GOOD: "Good",
      EXCELLENT: "Excellent",
    });
  });

  it("mencakup T0–T7 dengan aturan alasan dan revisi", () => {
    const rows = APPRAISAL_EVENT_ACTIONS.flatMap((action) =>
      APPRAISAL_TRANSITIONS[action].map(
        ({ fromStatus, toStatus, noteRequired, revisionIncrement }) => [
          action,
          fromStatus,
          toStatus,
          noteRequired,
          revisionIncrement,
        ],
      ),
    );
    expect(rows).toEqual([
      ["CREATE", null, "DRAFT", false, 0],
      ["SEND_TO_APPRAISER", "DRAFT", "AWAITING_APPRAISER", false, 0],
      ["SUBMIT", "AWAITING_APPRAISER", "AWAITING_SUPERIOR", false, 0],
      ["APPROVE", "AWAITING_SUPERIOR", "APPROVED", false, 0],
      ["REJECT", "AWAITING_SUPERIOR", "AWAITING_APPRAISER", true, 0],
      ["REOPEN", "APPROVED", "AWAITING_APPRAISER", true, 1],
      ["REASSIGN_APPRAISER", "AWAITING_APPRAISER", "AWAITING_APPRAISER", true, 0],
      ["REASSIGN_SUPERIOR", "AWAITING_APPRAISER", "AWAITING_APPRAISER", true, 0],
      ["REASSIGN_SUPERIOR", "AWAITING_SUPERIOR", "AWAITING_SUPERIOR", true, 0],
      ["DELETE", "DRAFT", null, false, 0],
      ["DELETE", "AWAITING_APPRAISER", null, true, 0],
    ]);
  });
});
