import { describe, expect, test } from "bun:test";
import {
  APPRAISAL_STATUSES,
  APPRAISAL_TRANSITIONS,
  maxScore,
  TEMPLATE_CODES,
  TEMPLATE_REVISION,
  TEMPLATES,
} from "@hris/shared";
import type { Actor } from "../../../core/access/index.ts";
import { type Appraisal, Prisma } from "../../../generated/prisma/client.ts";
import { checkAppraisalPatch } from "../appraisal.policy.ts";
import type { AppraisalTx } from "../appraisal.repository.ts";
import { applyTransition, type FlowAction, lock } from "../appraisal-flow.service.ts";

const NOW = new Date("2026-01-01T18:00:00.000Z");
const NOTE = "__test";
const employeeId = crypto.randomUUID();
const appraiserId = crypto.randomUUID();
const superiorId = crypto.randomUUID();
const accountId = crypto.randomUUID();
const companyId = crypto.randomUUID();
const id = crypto.randomUUID();
const EVENT_ID = crypto.randomUUID();
const actor: Actor = {
  accountId,
  authUserId: crypto.randomUUID(),
  email: "__test@example.test",
  role: "SUPER_ADMIN",
  companyIds: null,
  employeeId: null,
  grants: new Set(),
  isPrimarySuperAdmin: false,
};

const actions = ["SEND_TO_APPRAISER", "SUBMIT", "APPROVE", "REJECT", "REOPEN", "DELETE"] as const;

const rowOf = (status: Appraisal["status"]): Appraisal => {
  const resulted = status === "AWAITING_SUPERIOR" || status === "APPROVED";
  return {
    id,
    employeeId,
    appraiserId,
    superiorId,
    companyId,
    status,
    revision: 2,
    templateCode: "G12",
    templateRevision: TEMPLATE_REVISION,
    periodYear: 2026,
    periodSemester: "S1",
    employeePositionName: "__test",
    employeeGradeName: null,
    employeeDepartmentName: "__test",
    appraiserPositionName: "__test",
    superiorPositionName: "__test",
    maxScore: 44,
    totalScore: resulted ? 33 : null,
    percentage: resulted ? new Prisma.Decimal(75) : null,
    rating: resulted ? "GOOD" : null,
    notes: NOTE,
    developmentAreas: NOTE,
    submittedAt: resulted ? NOW : null,
    approvedAt: status === "APPROVED" ? NOW : null,
    createdByAccountId: accountId,
    updatedByAccountId: accountId,
    deletedByAccountId: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
};

const contextFor = (action: FlowAction) => ({
  actor: {
    ...actor,
    employeeId:
      action === "SUBMIT"
        ? appraiserId
        : action === "APPROVE" || action === "REJECT"
          ? superiorId
          : null,
  },
});

const fullScores = TEMPLATES.G12.criteria.map(({ code }) => ({ criterionCode: code, score: 3 }));
function fixture(row: Appraisal, { scores = fullScores, conflict = false } = {}) {
  const calls: string[] = [];
  const events: Prisma.AppraisalEventUncheckedCreateInput[] = [];
  const audits: Prisma.AuditLogUncheckedCreateInput[] = [];
  let current = row;
  const tx = {
    appraisal: {
      updateManyAndReturn: async ({ where, data }: Prisma.AppraisalUpdateManyAndReturnArgs) => {
        calls.push("lock");
        expect(where).toMatchObject({
          id,
          revision: row.revision,
          appraiserId: row.appraiserId,
          status: row.status,
          deletedAt: null,
          updatedAt: row.updatedAt,
        });
        current = { ...current, ...data } as Appraisal;
        return conflict ? [] : [current];
      },
      update: async ({ data }: Prisma.AppraisalUpdateArgs) => {
        calls.push("result");
        current = { ...current, ...data } as Appraisal;
        return current;
      },
    },
    appraisalScore: {
      findMany: async () => {
        calls.push("scores");
        return scores;
      },
    },
    appraisalEvent: {
      create: async ({ data }: { data: Prisma.AppraisalEventUncheckedCreateInput }) => {
        calls.push("event");
        events.push(data);
        return { id: EVENT_ID };
      },
    },
    auditLog: {
      create: async ({ data }: { data: Prisma.AuditLogUncheckedCreateInput }) => {
        calls.push("audit");
        audits.push(data);
      },
    },
  } as unknown as AppraisalTx;
  return { tx, calls, events, audits };
}

describe("alur PK", () => {
  for (const action of actions) {
    for (const status of APPRAISAL_STATUSES) {
      const expected = APPRAISAL_TRANSITIONS[action].find(
        ({ fromStatus }) => fromStatus === status,
      );
      test(`${action} dari ${status}: ${expected ? "berhasil" : "422"}`, async () => {
        const row = rowOf(status);
        const { tx, calls, events, audits } = fixture(row);
        const result = applyTransition(tx, contextFor(action), row, action, {
          note: NOTE,
          now: NOW,
        });
        if (!expected) {
          await expect(result).rejects.toMatchObject({ status: 422 });
          expect(calls).toEqual([]);
          return;
        }
        const { row: next, eventId } = await result;
        expect(eventId).toBe(EVENT_ID);
        expect(next.status).toBe(expected.toStatus ?? status);
        expect(next.revision).toBe(row.revision + expected.revisionIncrement);
        expect(Boolean(next.deletedAt)).toBe(action === "DELETE");
        expect(events).toHaveLength(1);
        expect(events[0]?.action).toBe(action);
        expect(events[0]?.fromStatus).toBe(status);
        expect(events[0]?.toStatus).toBe(expected.toStatus);
        expect(events[0]?.revision).toBe(next.revision);
        expect(events[0]?.note === NOTE).toBe(true);
        expect(audits).toHaveLength(1);
        expect(audits[0]?.reason ?? null).toBeNull();
        const serialized = JSON.stringify([audits[0]?.before, audits[0]?.after]);
        expect(/__test|"reason"|"totalScore"|"percentage"|"rating"|"scores"/.test(serialized)).toBe(
          false,
        );
        if (action === "SUBMIT") {
          expect(calls).toEqual(["lock", "scores", "result", "event", "audit"]);
          expect(next.totalScore === 33 && next.submittedAt === NOW).toBe(true);
        }
        if (action === "REJECT" || action === "REOPEN") {
          expect(
            next.totalScore === null && next.submittedAt === null && next.approvedAt === null,
          ).toBe(true);
          expect(next.notes === NOTE && next.developmentAreas === NOTE).toBe(true);
        }
        if (action === "APPROVE") expect(next.approvedAt).toBe(NOW);
      });
    }
  }

  test("catatan penolakan wajib sebelum mengubah baris", async () => {
    const row = rowOf("AWAITING_SUPERIOR");
    const { tx, calls } = fixture(row);
    await expect(applyTransition(tx, contextFor("REJECT"), row, "REJECT")).rejects.toMatchObject({
      status: 400,
    });
    expect(calls).toEqual([]);
  });

  test("catatan opsional berisi spasi saja disimpan sebagai null", async () => {
    const row = rowOf("AWAITING_SUPERIOR");
    const { tx, events, audits } = fixture(row);
    await applyTransition(tx, contextFor("APPROVE"), row, "APPROVE", { note: "  \n " });
    expect(events[0]?.note).toBeNull();
    expect(JSON.stringify(audits[0]?.after)).not.toContain("decisionNoteChanged");
  });

  test("submit menolak skor kurang, periode depan dan orang tidak siap", async () => {
    const row = rowOf("AWAITING_APPRAISER");
    for (const [candidate, scores, warnings] of [
      [row, [], []],
      [{ ...row, periodYear: 2027 }, fullScores, []],
      [{ ...row, superiorId: null }, fullScores, ["SUPERIOR_MISSING"]],
      [row, fullScores, ["APPRAISER_NO_ACCOUNT"]],
    ] as const) {
      const { tx, events, audits } = fixture(candidate, { scores: [...scores] });
      await expect(
        applyTransition(tx, contextFor("SUBMIT"), candidate, "SUBMIT", {
          now: NOW,
          warnings: [...warnings],
        }),
      ).rejects.toMatchObject({ status: 422 });
      expect(events).toHaveLength(0);
      expect(audits).toHaveLength(0);
    }
  });

  // PK-T2 (2), review Oatse: DB tidak mengikat rating ke pita predikat, jadi service yang menjaga.
  // Sapuan setiap total yang mungkin per templat: rating tersimpan = pita yang memuat total itu.
  test.each([...TEMPLATE_CODES])("submit %s: rating selalu sesuai pita predikat", async (code) => {
    const { criteria, bands } = TEMPLATES[code];
    const max = maxScore(code);
    for (const band of bands) {
      for (let total = band.min; total <= band.max; total++) {
        // Bagi total ke kriteria, tiap nilai 1–4.
        let extra = total - criteria.length;
        const scores = criteria.map(({ code: criterionCode }) => {
          const add = Math.min(3, extra);
          extra -= add;
          return { criterionCode, score: 1 + add };
        });
        const row = { ...rowOf("AWAITING_APPRAISER"), templateCode: code, maxScore: max };
        const { tx } = fixture(row, { scores });
        const { row: next } = await applyTransition(tx, contextFor("SUBMIT"), row, "SUBMIT", {
          now: NOW,
        });
        expect([total, next.totalScore, next.rating]).toEqual([total, total, band.rating]);
      }
    }
  });

  test("versi basi dan update kondisional yang kalah menghasilkan 409", async () => {
    const row = rowOf("DRAFT");
    const { tx } = fixture(row, { conflict: true });
    const ctx = contextFor("SEND_TO_APPRAISER");
    await expect(
      lock(tx, ctx, row, {}, { expectedUpdatedAt: "2024-01-01T00:00:00.000Z" }),
    ).rejects.toMatchObject({
      status: 409,
    });
    await expect(lock(tx, ctx, row)).rejects.toMatchObject({ status: 409 });
  });

  test("kolom PATCH dibatasi per status dan pelaku", () => {
    const penilai = { ...actor, role: "EMPLOYEE" as const, employeeId: appraiserId };
    expect(checkAppraisalPatch(actor, rowOf("DRAFT"), ["periodYear"])).toBe("ok");
    expect(checkAppraisalPatch(actor, rowOf("DRAFT"), ["scores"])).toBe("invalid_state");
    expect(checkAppraisalPatch(penilai, rowOf("DRAFT"), ["scores"])).toBe("not_found");
    expect(checkAppraisalPatch(penilai, rowOf("AWAITING_APPRAISER"), ["scores", "notes"])).toBe(
      "ok",
    );
    expect(checkAppraisalPatch(actor, rowOf("AWAITING_APPRAISER"), ["scores"])).toBe("forbidden");
    for (const status of ["AWAITING_SUPERIOR", "APPROVED"] as const) {
      expect(checkAppraisalPatch(penilai, rowOf(status), ["scores"])).toBe("invalid_state");
      expect(checkAppraisalPatch(actor, rowOf(status), ["periodYear"])).toBe("invalid_state");
    }
  });
});
