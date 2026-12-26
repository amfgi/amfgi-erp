import { formatMoney } from '@/lib/accounting/rules';

/** Column names for a ledger. Bank and petty cash read as money in and out, every other account as debit and credit. */
export function ledgerColumnLabels(isCash: boolean) {
  return isCash
    ? {
        debit: 'Cash in',
        credit: 'Cash out',
        netDebit: 'Net cash in',
        netCredit: 'Net cash out',
        debitClass: 'text-emerald-700 dark:text-emerald-400',
        creditClass: 'text-amber-700 dark:text-amber-400',
      }
    : { debit: 'Debit', credit: 'Credit', netDebit: 'Net debit', netCredit: 'Net credit', debitClass: '', creditClass: '' };
}

/** Totals of the two columns. Net is debit less credit, so a credit balance is below zero. */
export function ledgerColumnTotals(rows: ReadonlyArray<{ debitFils: number; creditFils: number }>) {
  const debitFils = rows.reduce((sum, row) => sum + row.debitFils, 0);
  const creditFils = rows.reduce((sum, row) => sum + row.creditFils, 0);
  return { debitFils, creditFils, netFils: debitFils - creditFils };
}

/** The balance after each row, debit less credit, carried on from the balance before the first one. */
export function runningBalances(openingFils: number, rows: ReadonlyArray<{ debitFils: number; creditFils: number }>): number[] {
  let balance = openingFils;
  return rows.map((row) => {
    balance += row.debitFils - row.creditFils;
    return balance;
  });
}

/** Splits a debit less credit balance into an amount without a sign and the side it is on. */
export function balanceSide(fils: number): { fils: number; side: 'Debit' | 'Credit' | '' } {
  return { fils: Math.abs(fils), side: fils > 0 ? 'Debit' : fils < 0 ? 'Credit' : '' };
}

/** A debit less credit balance for use inside a sentence, such as "500.00 Credit". */
export function balanceText(fils: number, format: (fils: number) => string = formatMoney): string {
  const balance = balanceSide(fils);
  return balance.side ? `${format(balance.fils)} ${balance.side}` : format(balance.fils);
}
