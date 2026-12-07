export interface BankAccountRule {
  code: "BCA" | "Mandiri" | "BRI" | "BNI";
  label: string;
  digits: number[];
}

// Sumber: media (Bisnis.com 2022-01-23, Metro TV) + pola data staging 2026-12-04; belum dikonfirmasi resmi oleh bank/HR. Hanya peringatan.
export const BANK_ACCOUNT_RULES: BankAccountRule[] = [
  { code: "BCA", label: "BCA", digits: [10] },
  { code: "Mandiri", label: "Mandiri", digits: [13] },
  { code: "BRI", label: "BRI", digits: [15] },
  { code: "BNI", label: "BNI", digits: [10] },
];

const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const aliases: Record<BankAccountRule["code"], string[]> = {
  BCA: ["bca", "bankbca", "bankcentralasia"],
  Mandiri: ["mandiri", "bankmandiri", "livin"],
  BRI: ["bri", "brimo", "bankbri", "bankrakyatindonesia", "bankrakyakindonesia"],
  BNI: ["bni", "bankbni", "banknegaraindonesia"],
};

export function resolveBank(name: string | null | undefined): BankAccountRule | null {
  if (!name) return null;
  const key = normalized(name);
  // Explicitly exclude Islamic subsidiaries/banks before matching their parent-bank substrings.
  if (/(syariah|bsi)/.test(key)) return null;
  const rule = BANK_ACCOUNT_RULES.find((entry) => aliases[entry.code].includes(key));
  return rule ?? null;
}

export function accountLengthWarning(
  bankName: string | null | undefined,
  accountNumber: string | null | undefined,
): { bank: string; expected: number[]; actual: number } | null {
  const bank = resolveBank(bankName);
  const actual = (accountNumber ?? "").replace(/\D/g, "").length;
  if (!bank || actual === 0 || bank.digits.includes(actual)) return null;
  return { bank: bank.label, expected: bank.digits, actual };
}

export function accountLengthMessage(warning: {
  bank: string;
  expected: number[];
  actual: number;
}): string {
  const expected = warning.expected.map((length) => `${length}`).join(" atau ");
  return `No. rekening ${warning.bank} biasanya ${expected} angka; tertulis ${warning.actual} angka. Periksa lagi (angka 0 di depan mungkin hilang).`;
}

export function payslipAccountLengthWarning(
  bankName: string | null | undefined,
  accountNumber: string | null | undefined,
  hasOtherAccountWarning: boolean,
): { code: "ACCOUNT_LENGTH"; message: string } | null {
  if (hasOtherAccountWarning) return null;
  const warning = accountLengthWarning(bankName, accountNumber);
  return warning
    ? {
        code: "ACCOUNT_LENGTH",
        message: `${accountLengthMessage(warning)} Perbaiki di profil karyawan.`,
      }
    : null;
}

const bankNamesByLength = BANK_ACCOUNT_RULES.reduce<Map<number, string[]>>((groups, bank) => {
  for (const length of bank.digits) {
    groups.set(length, [...(groups.get(length) ?? []), bank.label]);
  }
  return groups;
}, new Map());

const usualLengths = [...bankNamesByLength]
  .sort(([a], [b]) => a - b)
  .map(([length, banks]) => `${banks.join("/")} ${length}`)
  .join(", ");

export const ACCOUNT_LENGTH_UNUSUAL_MESSAGE = `Panjang no. rekening tidak biasa untuk bank ini (${usualLengths} angka). Periksa lagi; angka 0 di depan mungkin hilang.`;
