import {
  COMPENSATION_COMPONENTS,
  PAYSLIP_BENEFIT_NOTE,
  PAYSLIP_COMPONENTS,
  payslipVisibleSections,
  SALARY_SCHEME_NETT_NOTE,
} from "@hris/shared";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { cn } from "@/lib/utils";
import { formatMonth, formatTemplateMoney } from "./format";
import type { Payslip } from "./schemas";

// Tampilan = template `Template_Kosong_Slip_Gaji.xlsx` (PAY-D3/D8), sama dengan PDF (`payslip-pdf.ts`):
// logo + CONFIDENTIAL, kepala dua kolom bergaris bawah, kotak Earnings | Deduction bergaris tebal dengan kepala &
// total abu-abu, TAKE HOME PAY kuning di bawah Deduction, Benefits *, catatan; Kompensasi = bagian tambahan bergaya
// Benefits. Di layar sempit satu kolom dengan urutan yang sama. Benefits/Kompensasi disembunyikan bila semuanya nol
// (PAY-D32); slip Nett diberi catatan kecil di bawah Deduction (PAY-D33). Penyesuaian 2026-12-02 (PAY-D36): Deduction
// memakai kolom "Rp" yang sama dengan Earnings (termasuk Total in IDR), satu baris kosong di bawah logo, dan label
// "Periode" = bulan + tahun periode slip (bukan tanggal cut-off).
const GRAY = "bg-[#d9d9d9] text-black";
const BOX = "border-2 border-foreground";
/** Kolom label | "Rp" | nominal — sama persis di Earnings dan Deduction supaya kedua kotak simetris. */
const MONEY_ROW = "grid grid-cols-[1fr_1.75rem_6.5rem] gap-2";

function HeadField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-start gap-2">
      <dt className="font-semibold">{label}</dt>
      <dd className="min-w-0 border-b pb-0.5 break-words">{value || "-"}</dd>
    </div>
  );
}

export function SlipDetails({
  slip,
  periodStart,
  support,
}: {
  slip: Payslip;
  /** Awal bulan periode slip ("2026-06-01"); ditampilkan "Juni 2026". */
  periodStart: string;
  /** Info pendukung tanpa rupiah (portal): jam lembur disetujui & hari Alpha. */
  support?: { overtimeHours: number; alphaDays: number };
}) {
  const h = slip.header;
  const values = new Map<string, string>(slip.items.map((i) => [i.componentCode, i.amount]));
  const amount = (code: string) => formatTemplateMoney(values.get(code) ?? "0.00");
  const earnings = PAYSLIP_COMPONENTS.filter((c) => c.group === "EARNING");
  const deductions = PAYSLIP_COMPONENTS.filter((c) => c.group === "DEDUCTION");
  const benefits = PAYSLIP_COMPONENTS.filter((c) => c.group === "BENEFIT");
  const visible = payslipVisibleSections(slip.items);
  return (
    <article className="space-y-5 text-[13px]">
      <div className="flex items-start justify-between gap-4">
        <BrandLogo className="h-14" decorative />
        <div className="text-right">
          <p className="text-base font-bold tracking-wide text-[#ff0000]">CONFIDENTIAL</p>
          {slip.version > 1 ? (
            <p className="text-muted-foreground text-xs">Revisi {slip.version - 1}</p>
          ) : null}
        </div>
      </div>
      {/* pt-5 = satu baris kosong antara logo dan kepala slip (PAY-D36). */}
      <dl className="grid gap-x-8 gap-y-1.5 pt-5 md:grid-cols-2">
        <div className="space-y-1.5">
          <HeadField label="Periode:" value={formatMonth(periodStart)} />
          {/* Nama karyawan tebal supaya jelas (PAY-D36); NIP tetap biasa. */}
          <HeadField
            label="ID/Name:"
            value={
              <>
                {h.employeeNumber ?? "-"} / <strong>{h.fullName}</strong>
              </>
            }
          />
          <HeadField label="Job Position:" value={h.jobPosition} />
          <HeadField label="Organization:" value={`${h.organization} · ${h.companyName}`} />
        </div>
        <div className="space-y-1.5">
          <HeadField label="Grade / Level:" value={h.gradeLevel} />
          <HeadField label="PTKP:" value={h.ptkp} />
          <HeadField label="NPWP:" value={h.npwp} />
          <HeadField
            label="Bank / Account Number:"
            value={`${h.bankName ?? "-"} / ${h.accountNumber ?? "-"}`}
          />
        </div>
      </dl>
      <div className="grid gap-4 md:grid-cols-2 md:gap-8">
        <section aria-label="Earnings" className={cn(BOX, "flex flex-col")}>
          <h3 className={cn(GRAY, "py-1 text-center font-bold")}>Earnings</h3>
          <dl className="flex-1 space-y-1 p-1.5 md:min-h-36">
            {earnings.map((c) => (
              <div key={c.code} className={MONEY_ROW}>
                <dt>{c.label}</dt>
                <dd>Rp</dd>
                <dd className="text-right tabular-nums">{amount(c.code)}</dd>
              </div>
            ))}
          </dl>
          <p className={cn(GRAY, MONEY_ROW, "px-1.5 py-1 font-bold")}>
            <span>Total in IDR</span>
            <span>Rp</span>
            <span className="text-right tabular-nums">
              {formatTemplateMoney(slip.totalEarnings)}
            </span>
          </p>
        </section>
        <section aria-label="Deduction" className={cn(BOX, "flex flex-col")}>
          <h3 className={cn(GRAY, "py-1 text-center font-bold")}>Deduction</h3>
          <dl className="flex-1 space-y-1 p-1.5 md:min-h-36">
            {deductions.map((c) => (
              <div key={c.code} className={MONEY_ROW}>
                <dt>{c.label}</dt>
                <dd>Rp</dd>
                <dd className="text-right tabular-nums">{amount(c.code)}</dd>
              </div>
            ))}
          </dl>
          <p className={cn(GRAY, MONEY_ROW, "px-1.5 py-1 font-bold")}>
            <span>Total in IDR</span>
            <span>Rp</span>
            <span className="text-right tabular-nums">
              {formatTemplateMoney(slip.totalDeductions)}
            </span>
          </p>
        </section>
        {slip.salaryScheme === "NETT" ? (
          <p className="text-muted-foreground -mt-2 text-xs italic md:col-start-2">
            {SALARY_SCHEME_NETT_NOTE}
          </p>
        ) : null}
        <p className="flex items-center justify-end gap-3 font-bold md:col-start-2">
          <span>TAKE HOME PAY</span>
          <span className="min-w-36 bg-[#fff200] px-1.5 py-0.5 text-right text-black tabular-nums">
            {formatTemplateMoney(slip.takeHomePay, true)}
          </span>
        </p>
      </div>
      {/* B:D = setengah kiri: Benefits *, catatan, lalu Kompensasi (tambahan PAY-D6); bagian kosong tidak tampil. */}
      {visible.benefits || visible.compensation ? (
        <div className="space-y-4 md:w-1/2 md:pr-4">
          {visible.benefits ? (
            <>
              <section aria-label="Benefits" className="space-y-1">
                <h3 className="border-foreground border-b-2 pb-0.5 font-bold">Benefits *</h3>
                <dl className="space-y-1">
                  {benefits.map((c) => (
                    <div key={c.code} className="grid grid-cols-[1fr_6rem] gap-2">
                      <dt>{c.label}</dt>
                      <dd className="text-center tabular-nums">{amount(c.code)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              <p className="text-muted-foreground text-xs italic">{PAYSLIP_BENEFIT_NOTE}</p>
            </>
          ) : null}
          {visible.compensation ? (
            <section aria-label="Kompensasi" className="space-y-1">
              <h3 className="border-foreground border-b-2 pb-0.5 font-bold">Kompensasi</h3>
              <dl className="space-y-1">
                {COMPENSATION_COMPONENTS.map((c) => (
                  <div key={c.code} className="grid grid-cols-[1fr_6rem] gap-2">
                    <dt>{c.label}</dt>
                    <dd className="text-center tabular-nums">{amount(c.code)}</dd>
                  </div>
                ))}
                <div className="grid grid-cols-[1fr_6rem] gap-2 font-bold">
                  <dt>Total bersih Kompensasi</dt>
                  <dd className="text-center tabular-nums">
                    {formatTemplateMoney(slip.compensationNet, true)}
                  </dd>
                </div>
              </dl>
              <p className="text-muted-foreground text-xs italic">
                {support
                  ? `${support.overtimeHours.toLocaleString("id-ID")} jam lembur disetujui · ${support.alphaDays} hari tidak hadir (Alpha). `
                  : ""}
                Kompensasi tidak termasuk take home pay.
              </p>
            </section>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
