import { attendanceFacts } from "./analytics-facts.ts";
import * as repository from "./overtime.repository.ts";

/** PAY-D21/D23, A6: approved real hours, including routine shift overtime; no TM-D6 multipliers. */
export async function overtimeHoursByEmployee(
  employeeIds: string[],
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const facts = await attendanceFacts(employeeIds, from, to);
  return new Map(
    [...new Set(employeeIds)].map((id) => [id, (facts.get(id)?.overtimeMin ?? 0) / 60]),
  );
}

/** PAY-D22/D23, A7: only Alpha, with inclusive calendar dates. */
export async function alphaDaysByEmployee(
  employeeIds: string[],
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const out = new Map([...new Set(employeeIds)].map((id) => [id, 0]));
  if (!employeeIds.length) return out;
  const days = await repository.daysWithPunches({
    employeeId: { in: employeeIds },
    status: "ALPHA",
    workDate: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
  });
  for (const day of days) out.set(day.employeeId, (out.get(day.employeeId) ?? 0) + 1);
  return out;
}
