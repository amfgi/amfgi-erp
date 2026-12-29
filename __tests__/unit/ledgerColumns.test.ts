import { ledgerColumnLabels, ledgerColumnTotals, runningBalances } from '@/lib/accounting/ledgerColumns';

describe('ledger columns', () => {
  it('names the columns by the kind of account', () => {
    expect(ledgerColumnLabels(true)).toMatchObject({ debit: 'Cash in', credit: 'Cash out' });
    expect(ledgerColumnLabels(false)).toMatchObject({ debit: 'Debit', credit: 'Credit' });
  });

  it('totals each side and keeps net as debit less credit', () => {
    const rows = [{ debitFils: 420000, creditFils: 0 }, { debitFils: 0, creditFils: 1260000 }];
    const totals = ledgerColumnTotals(rows);
    expect(totals).toEqual({ debitFils: 420000, creditFils: 1260000, netFils: -840000 });
    // The closing balance under the Balance column is the balance after the last row.
    expect(1000000 + totals.netFils).toBe(runningBalances(1000000, rows).at(-1));
  });

  it('carries the balance on from before the first row', () => {
    const rows = [{ debitFils: 500, creditFils: 0 }, { debitFils: 0, creditFils: 2000 }, { debitFils: 500, creditFils: 0 }];
    expect(runningBalances(1000, rows)).toEqual([1500, -500, 0]);
    expect(runningBalances(1000, [])).toEqual([]);
  });
});
