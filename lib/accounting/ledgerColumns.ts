/** Column names for a ledger. Bank and petty cash read as money in and out, every other account as debit and credit. */
export function ledgerColumnLabels(isCash: boolean) {
  return isCash
    ? {
        debit: 'Cash in',
        credit: 'Cash out',
        totalDebit: 'Total cash in',
        totalCredit: 'Total cash out',
        minusNote: 'Balance is cash in less cash out. A minus (-) means more went out than came in.',
        debitClass: 'text-emerald-700 dark:text-emerald-400',
        creditClass: 'text-amber-700 dark:text-amber-400',
      }
    : {
        debit: 'Debit',
        credit: 'Credit',
        totalDebit: 'Total debit',
        totalCredit: 'Total credit',
        minusNote: 'Balance is debit less credit. A minus (-) means a credit balance.',
        debitClass: '',
        creditClass: '',
      };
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
