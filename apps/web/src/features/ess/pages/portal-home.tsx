import { ChevronRight, LogIn, LogOut, Wallet } from "lucide-react";
import { Link } from "react-router";
import { FEATURES } from "@/app/feature-flags";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppraisalTasks } from "@/features/appraisal/api";
import type { Me } from "@/features/auth/schemas";
import { useMyPayslips } from "@/features/payroll/api";
import { versionLabel } from "@/features/payroll/components";
import { formatMonth } from "@/features/payroll/format";
import { tmAccess } from "@/features/time-management/access";
import {
  hhmm,
  timeIn,
  todayIn,
  workDateLabel,
} from "@/features/time-management/components/display";
import { LeaveBalanceTile } from "@/features/time-management/components/home-insights";
import { useMobileApp } from "@/features/time-management/pages/absen-page";
import { ABSEN_TASK_LINKS, usePersonalTasks } from "@/features/time-management/personal-tasks";
import { useTimeQueue } from "@/features/time-management/queue-api";
import { useMyAttendanceRecord } from "@/features/time-management/record-api";
import type { Today } from "@/features/time-management/schemas";
import { errorMessage } from "@/lib/errors";
import { webLinkClick } from "@/lib/standalone";
import { cn } from "@/lib/utils";

// ESS-D16: Beranda = ringkasan hari ini + satu tombol absen + satu daftar "Perlu tindakan" + saldo cuti/slip.
// Jam, jadwal, riwayat & aturan tetap di tab Absen. Komponen & data Time Management hanya dipakai, tidak diubah.

type Tone = "danger" | "warning" | "normal";

const TONE_TEXT: Record<Tone, string> = {
  danger: "text-red-700 dark:text-red-400",
  warning: "text-amber-700 dark:text-amber-400",
  normal: "text-muted-foreground",
};

function greeting(date: Date, timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone }).format(date),
  );
  if (hour < 11) return "Selamat pagi";
  if (hour < 15) return "Selamat siang";
  if (hour < 18) return "Selamat sore";
  return "Selamat malam";
}

/** Menit sejak tengah malam di zona waktu jadwal. */
function minuteOfDay(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (get("hour") % 24) * 60 + get("minute");
}

const durationText = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} jam ${minutes % 60} menit` : `${minutes} menit`;

/**
 * Status hari ini dalam satu kalimat + tombol yang tepat. Kasus khusus (istirahat, pulang darurat, lembur hari
 * libur) diarahkan ke tab Absen agar alurnya tidak diduplikasi di sini.
 */
export function todayStatus(
  data: Today,
  now: Date,
): { schedule: string; text: string; tone: Tone; action: "IN" | "OUT" | "ABSEN" | null } {
  const tz = data.timezone;
  const date = todayIn(tz, now);
  const shift = data.roster.find((r) => r.date === date)?.shift ?? null;
  const schedule = shift
    ? `${shift.code} ${hhmm(shift.startMinute)}–${hhmm(shift.endMinute)}`
    : "Tanpa jadwal";
  const current = data.openDay ?? data.recent.find((d) => d.workDate === date) ?? null;
  const inAt = current?.punches.find((p) => p.kind === "IN")?.at ?? null;
  const outAt = current?.punches.find((p) => p.kind === "OUT")?.at ?? null;

  if (data.next === "DONE" || (inAt && outAt)) {
    return {
      schedule,
      text: `Selesai · datang ${timeIn(inAt, tz)}, pulang ${timeIn(outAt, tz)}`,
      tone: "normal",
      action: null,
    };
  }
  if (data.next === "OUT") {
    const came = `Datang ${timeIn(inAt, tz)}`;
    if (data.breakState === "ON_BREAK")
      return { schedule, text: `${came} · sedang istirahat`, tone: "normal", action: "ABSEN" };
    const opensAt = data.checkOutOpensAt ? Date.parse(data.checkOutOpensAt) : null;
    if (opensAt !== null && now.getTime() < opensAt)
      return {
        schedule,
        text: `${came} · pulang mulai ${timeIn(data.checkOutOpensAt, tz)}`,
        tone: "normal",
        action: null,
      };
    const end = data.openDay?.scheduledEnd ? Date.parse(data.openDay.scheduledEnd) : null;
    if (end !== null && now.getTime() >= end)
      return {
        schedule,
        text: `Jam pulang ${timeIn(data.openDay?.scheduledEnd, tz)} sudah lewat. Absen pulang agar hari ini bisa disetujui.`,
        tone: "warning",
        action: "OUT",
      };
    return { schedule, text: came, tone: "normal", action: "OUT" };
  }
  if (data.offDay)
    return {
      schedule: "Libur (OFF)",
      text: "Hari ini jadwal Anda libur.",
      tone: "normal",
      action: "ABSEN",
    };
  if (shift) {
    const nowMinute = minuteOfDay(now, tz);
    const late = nowMinute - shift.startMinute;
    if (late > shift.lateToleranceMin)
      return {
        schedule,
        text: `Belum absen · lewat ${durationText(late)} dari jam masuk. Tanpa absen, hari ini dihitung Alpha.`,
        tone: "danger",
        action: "IN",
      };
  }
  return { schedule, text: "Belum absen", tone: "normal", action: "IN" };
}

function TodaySummary() {
  const { data, todayQuery, clock, online, startPunch } = useMobileApp();
  if (todayQuery.isPending) return <Skeleton className="h-36 rounded-2xl" />;
  if (todayQuery.isError || !data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {errorMessage(todayQuery.error)}{" "}
          <button type="button" className="underline" onClick={() => void todayQuery.refetch()}>
            Muat ulang
          </button>
        </AlertDescription>
      </Alert>
    );
  }
  const now = clock ?? new Date();
  const status = todayStatus(data, now);
  const firstName = data.employee.fullName.split(" ")[0];
  return (
    <section aria-label="Hari ini" className="bg-card rounded-2xl border p-4 shadow-xs">
      <p className="text-base font-semibold">
        {greeting(now, data.timezone)}, {firstName}
      </p>
      <p className="text-muted-foreground text-xs">
        {workDateLabel(todayIn(data.timezone, now))} · {status.schedule}
      </p>
      <p
        className={cn(
          "mt-3 text-sm",
          TONE_TEXT[status.tone],
          status.tone !== "normal" && "font-medium",
        )}
      >
        {status.text}
      </p>
      {status.action === "IN" || status.action === "OUT" ? (
        <Button
          variant="brand"
          className="mt-3 h-12 w-full"
          disabled={!online}
          onClick={() => startPunch(status.action as "IN" | "OUT")}
        >
          {status.action === "IN" ? <LogIn /> : <LogOut />}
          {status.action === "IN" ? "Absen datang" : "Absen pulang"}
        </Button>
      ) : null}
      {status.action === "ABSEN" ? (
        <Button variant="outline" className="mt-3 h-12 w-full" asChild>
          <Link to="/absen/kehadiran">Buka Absen</Link>
        </Button>
      ) : null}
      {!online && (status.action === "IN" || status.action === "OUT") ? (
        <p className="text-muted-foreground mt-2 text-xs">Tidak ada koneksi internet.</p>
      ) : null}
    </section>
  );
}

interface ActionRow {
  id: string;
  title: string;
  detail?: string | undefined;
  to: string;
  tone: Tone;
  web?: boolean;
}

/** Semua yang perlu ditindaklanjuti dalam satu daftar berjumlah (tanpa banner). */
function useActionRows(me: Me): { rows: ActionRow[]; loading: boolean } {
  const { tasks, loading } = usePersonalTasks(me, ABSEN_TASK_LINKS);
  const record = useMyAttendanceRecord(me.employeeId !== null).data;
  const approver = tmAccess.approvalInbox(me);
  const queue = useTimeQueue(approver).data?.total ?? 0;
  // PK-D16: gagal memuat = tanpa baris; tidak ikut `loading` supaya Beranda tidak menunggu atau rusak.
  const appraisals = useAppraisalTasks(FEATURES.appraisal && me.employeeId !== null).data;
  const rows: ActionRow[] = [];

  if (me.onboarding?.completionRequired && !me.onboarding.submitted)
    rows.push({
      id: "complete-data",
      title: "Lengkapi data karyawan",
      detail: "Diminta HR: data pribadi, rekening, dokumen.",
      to: "/onboarding",
      tone: "warning",
      web: true,
    });

  const correctable = (record?.items ?? [])
    .filter((i) => i.outcome === "ALPHA_CORRECTABLE")
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
  const first = correctable[0];
  if (record && first) {
    const left = Math.round(
      (Date.parse(`${first.deadline}T00:00:00Z`) - Date.parse(`${record.today}T00:00:00Z`)) / 864e5,
    );
    rows.push({
      id: "alpha-correctable",
      title: `${correctable.length} hari Alpha masih bisa dikoreksi`,
      detail: `Tercepat berakhir ${workDateLabel(first.deadline)} (${left <= 0 ? "hari ini terakhir" : `sisa ${left} hari`})`,
      to: "/absen/koreksi",
      tone: "danger",
    });
  }

  // Clock In/Out sudah di ringkasan; antrean keputusan (rute web /time/*) digabung ke satu baris di bawah.
  for (const t of tasks) {
    if (t.id === "clock-in" || t.id === "clock-out" || t.to.startsWith("/time/")) continue;
    rows.push({
      id: t.id,
      title: t.title,
      detail: t.detail,
      to: t.to,
      tone: t.tone === "info" ? "normal" : t.tone,
    });
  }

  if (approver && queue > 0)
    rows.push({
      id: "decisions",
      title: `${queue} keputusan menunggu Anda`,
      to: "/absen/approval",
      tone: "normal",
    });

  if (appraisals?.toAppraise)
    rows.push({
      id: "appraise",
      title: `Perlu saya nilai (${appraisals.toAppraise})`,
      detail: "Penilaian Kinerja",
      to: "/absen/penilaian?antrean=nilai",
      tone: "normal",
    });
  if (appraisals?.toApprove)
    rows.push({
      id: "approve-appraisal",
      title: `Perlu saya setujui (${appraisals.toApprove})`,
      detail: "Penilaian Kinerja",
      to: "/absen/penilaian?antrean=setujui",
      tone: "normal",
    });

  return { rows, loading };
}

function ActionCard({ me }: { me: Me }) {
  const { rows, loading } = useActionRows(me);
  if (loading || rows.length === 0) return null;
  return (
    <section aria-labelledby="perlu-tindakan" className="bg-card rounded-2xl border shadow-xs">
      <h2 id="perlu-tindakan" className="px-4 pt-3 pb-1 text-sm font-semibold">
        Perlu tindakan <span className="text-muted-foreground font-normal">({rows.length})</span>
      </h2>
      <ul className="divide-y">
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              to={row.to}
              onClick={row.web ? webLinkClick(row.to) : undefined}
              className="hover:bg-muted/50 flex items-center gap-3 px-4 py-3 transition"
            >
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  row.tone === "danger"
                    ? "bg-destructive"
                    : row.tone === "warning"
                      ? "bg-amber-500"
                      : "bg-muted-foreground/40",
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{row.title}</span>
                {row.detail ? (
                  <span className="text-muted-foreground block truncate text-xs">{row.detail}</span>
                ) : null}
              </span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Kartu Beranda (E1c): bulan slip terakhir (+ "Revisi n"); tanpa angka rupiah di beranda. */
function LatestSlipTile() {
  const slips = useMyPayslips();
  const latest = slips.data?.[0];
  return (
    <Link
      to={latest ? `/absen/slip/${latest.period.id}` : "/absen/slip"}
      className="bg-card flex flex-col gap-1 rounded-2xl border p-3 shadow-xs"
    >
      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Wallet className="size-4" /> Slip terakhir
      </span>
      <span className="text-sm font-semibold">
        {slips.isPending ? "…" : latest ? formatMonth(latest.period.periodStart) : "Belum ada"}
      </span>
      {latest && latest.version > 1 ? (
        <span className="text-muted-foreground text-xs">{versionLabel(latest.version)}</span>
      ) : null}
    </Link>
  );
}

/** Beranda Portal Karyawan (ESS-D1, ESS-D16). */
export function PortalHomePage() {
  const { me } = useMobileApp();
  return (
    <>
      <TodaySummary />
      <ActionCard me={me} />
      {/* Kartu slip terakhir (E1c) di samping saldo cuti; saklar mati → saldo cuti selebar penuh. */}
      <div className={FEATURES.payslip ? "grid grid-cols-2 gap-3" : "grid gap-3"}>
        <LeaveBalanceTile />
        {FEATURES.payslip ? <LatestSlipTile /> : null}
      </div>
    </>
  );
}
