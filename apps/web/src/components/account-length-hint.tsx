import { accountLengthMessage, accountLengthWarning } from "@hris/shared";

export function AccountLengthHint({
  bankName,
  accountNumber,
}: {
  bankName: string | null | undefined;
  accountNumber: string | null | undefined;
}) {
  const warning = accountLengthWarning(bankName, accountNumber);
  if (!warning) return null;
  return <p className="text-xs text-warning-soft-foreground">{accountLengthMessage(warning)}</p>;
}
