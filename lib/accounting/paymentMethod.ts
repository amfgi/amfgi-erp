export const PAYMENT_METHODS = ['CASH', 'DEPOSIT', 'CHEQUE'] as const;

/** Cash is petty cash. Deposit goes straight to or from a bank account. A cheque waits until it clears. */
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function readPaymentMethod(value: unknown): PaymentMethod {
  return value === 'CHEQUE' || value === 'DEPOSIT' ? value : 'CASH';
}

export function paymentMethodLabel(method: PaymentMethod): string {
  if (method === 'CHEQUE') return 'Cheque';
  return method === 'DEPOSIT' ? 'Deposit' : 'Cash';
}

export function namedPettyCash(name: string): boolean {
  return /\bpetty\s*cash\b/i.test(name);
}

/** The mark on the account decides. An account that was never marked is petty cash when its name says so. */
export function isPettyCashAccount(account: { name: string; isPettyCash: boolean | null }): boolean {
  return account.isPettyCash ?? namedPettyCash(account.name);
}
