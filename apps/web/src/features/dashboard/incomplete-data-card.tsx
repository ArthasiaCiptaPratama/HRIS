import { Link } from "react-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ACTIVE_BASE, ALL_ACTIVE_VIEW } from "@/features/employee/active-views";
import type { EmployeeDashboard } from "@/features/employee/schemas";

// EMP-D11 (audit PM T9): hitungan karyawan aktif (cakupan PT aktor) yang datanya belum lengkap; tiap baris
// bertaut ke filter daftar Data Karyawan Aktif dengan definisi yang sama dengan hitungannya.

const ROWS = [
  ["noRosterToday", "Tanpa jadwal hari ini", "noRosterToday", "absennya berlabel Tanpa jadwal"],
  ["withoutManager", "Tanpa atasan", "withoutManager", null],
  ["managerWithoutAccount", "Atasan belum punya akun", "managerWithoutAccount", null],
  ["missingKtp", "Tanpa NIK KTP", "missingKtp", null],
] as const;

export function IncompleteDataCard({
  incomplete,
}: {
  incomplete: NonNullable<EmployeeDashboard["incomplete"]>;
}) {
  // missingKtp null = aktor tanpa grant data pribadi → barisnya tidak ditampilkan.
  const rows = ROWS.filter(([key]) => incomplete[key] !== null);
  if (rows.reduce((sum, [key]) => sum + (incomplete[key] ?? 0), 0) === 0) return null;
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Data belum lengkap</CardTitle>
        <CardDescription>Karyawan aktif yang datanya perlu dilengkapi</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2">
        {rows.map(([key, label, param, hint]) => {
          const count = incomplete[key] ?? 0;
          const content = (
            <>
              <span>
                <span className="block">{label}</span>
                {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
              </span>
              <span className="tabular-nums">{count}</span>
            </>
          );
          return count > 0 ? (
            <Link
              key={key}
              to={`${ACTIVE_BASE}/${ALL_ACTIVE_VIEW.slug}?${param}=true`}
              className="flex items-center justify-between rounded-lg border p-3 text-sm hover:bg-accent"
            >
              {content}
            </Link>
          ) : (
            <div
              key={key}
              className="text-muted-foreground flex items-center justify-between rounded-lg border p-3 text-sm opacity-60"
            >
              {content}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
