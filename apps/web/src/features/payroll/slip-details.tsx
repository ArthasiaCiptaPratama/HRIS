import { COMPENSATION_COMPONENTS, PAYSLIP_BENEFIT_NOTE, PAYSLIP_COMPONENTS } from "@hris/shared";
import { cn } from "@/lib/utils";
import { formatDate, formatMoney, isZeroMoney } from "./format";
import type { Payslip } from "./schemas";

type Component = { code: string; label: string };

function Lines({ slip, components }: { slip: Payslip; components: readonly Component[] }) {
  return (
    <dl className="space-y-1.5">
      {components.map((c) => {
        const amount = slip.items.find((i) => i.componentCode === c.code)?.amount ?? "0.00";
        return (
          <div className="flex items-baseline justify-between gap-4" key={c.code}>
            <dt className="text-muted-foreground">{c.label}</dt>
            <dd
              className={cn(
                "shrink-0 tabular-nums",
                isZeroMoney(amount) && "text-muted-foreground",
              )}
            >
              {formatMoney(amount)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <p
      className={cn(
        "mt-2 flex items-baseline justify-between gap-4 border-t pt-2",
        strong && "font-semibold",
      )}
    >
      <span>{label}</span>
      <span className="tabular-nums">{formatMoney(value)}</span>
    </p>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wide uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** Isi slip mengikuti template pengguna (PAY-D3): kepala, Earnings/Deduction, THP, Benefits *, Kompensasi. */
export function SlipDetails({ slip, cutoffDate }: { slip: Payslip; cutoffDate: string }) {
  const h = slip.header;
  const head: [string, string | null][] = [
    ["Payroll CutOff", formatDate(cutoffDate)],
    ["ID/Name", `${h.employeeNumber ?? "—"} / ${h.fullName}`],
    ["Job Position", h.jobPosition],
    ["Organization", `${h.organization} · ${h.companyName}`],
    ["Grade / Level", h.gradeLevel],
    ["PTKP", h.ptkp],
    ["NPWP", h.npwp],
    ["Bank / Account Number", `${h.bankName ?? "—"} / ${h.accountNumber ?? "—"}`],
  ];
  return (
    <article className="space-y-5 text-sm">
      <div className="border-b pb-4">
        <p className="text-muted-foreground mb-3 text-right text-[0.7rem] font-semibold tracking-[0.2em]">
          CONFIDENTIAL
        </p>
        <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
          {head.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="font-medium break-words">{value || "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <Block title="Earnings">
          <Lines slip={slip} components={PAYSLIP_COMPONENTS.filter((c) => c.group === "EARNING")} />
          <Total label="Total in IDR" value={slip.totalEarnings} strong />
        </Block>
        <Block title="Deduction">
          <Lines
            slip={slip}
            components={PAYSLIP_COMPONENTS.filter((c) => c.group === "DEDUCTION")}
          />
          <Total label="Total in IDR" value={slip.totalDeductions} strong />
        </Block>
      </div>
      <p className="bg-muted flex items-baseline justify-between gap-4 rounded-lg px-4 py-3 font-semibold">
        <span>TAKE HOME PAY</span>
        <span className="text-lg tabular-nums">{formatMoney(slip.takeHomePay)}</span>
      </p>
      <div className="grid gap-6 sm:grid-cols-2">
        <Block title="Benefits *">
          <Lines slip={slip} components={PAYSLIP_COMPONENTS.filter((c) => c.group === "BENEFIT")} />
          <Total label="Total Benefits" value={slip.totalBenefits} />
          <p className="text-muted-foreground text-xs">{PAYSLIP_BENEFIT_NOTE}</p>
        </Block>
        <Block title="Kompensasi">
          <Lines slip={slip} components={COMPENSATION_COMPONENTS} />
          <Total label="Total bersih Kompensasi" value={slip.compensationNet} strong />
          <p className="text-muted-foreground text-xs">Tidak termasuk dalam Take Home Pay.</p>
        </Block>
      </div>
    </article>
  );
}
