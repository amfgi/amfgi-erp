import { accountPathName } from '@/lib/accounting/accountPath';

export type PaymentAccountOption = {
  id: string;
  /** Account name with the accounts above it, such as "Bank:ABC Bank". */
  label: string;
  searchText: string;
};

export function paymentAccountOption(
  account: { id: string },
  accounts: ReadonlyArray<{ id: string; name: string; parentId: string | null }>,
): PaymentAccountOption {
  const label = accountPathName(account.id, accounts);
  return { id: account.id, label, searchText: label.replaceAll(':', ' ') };
}

export function byLabel(left: PaymentAccountOption, right: PaymentAccountOption): number {
  return left.label.localeCompare(right.label);
}
