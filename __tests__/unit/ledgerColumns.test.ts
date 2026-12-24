import { balanceSide, balanceText, ledgerColumnLabels, ledgerColumnTotals } from '@/lib/accounting/ledgerColumns';

describe('ledger columns', () => {
  it('names the columns by the kind of account', () => {
    expect(ledgerColumnLabels(true)).toMatchObject({ debit: 'Cash in', credit: 'Cash out' });
    expect(ledgerColumnLabels(false)).toMatchObject({ debit: 'Debit', credit: 'Credit' });
  });

  it('totals each side and keeps net as debit less credit', () => {
    expect(ledgerColumnTotals([{ debitFils: 420000, creditFils: 0 }, { debitFils: 0, creditFils: 1260000 }]))
      .toEqual({ debitFils: 420000, creditFils: 1260000, netFils: -840000 });
  });

  it('shows a balance without a sign', () => {
    expect(balanceSide(500)).toEqual({ fils: 500, side: 'Debit' });
    expect(balanceSide(-500)).toEqual({ fils: 500, side: 'Credit' });
    expect(balanceSide(0)).toEqual({ fils: 0, side: '' });
    expect(balanceText(-50000)).toBe('500.00 Credit');
    expect(balanceText(0)).toBe('0.00');
  });
});
