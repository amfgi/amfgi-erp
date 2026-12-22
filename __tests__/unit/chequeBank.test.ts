import { matchesChequeBankFilter, normalizeChequeBankFilter, NOT_DEPOSITED } from '@/lib/accounting/chequeBankFilter';
import { chequeSettlementDateProblem } from '@/lib/accounting/chequeSettlement';
import { nextPaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import { byLabel, paymentAccountOption } from '@/lib/accounting/paymentAccountOptions';

describe('cheque settlement date', () => {
  const base = { outcome: 'CLEAR' as const, chequeDate: '2026-12-10', recordedDate: '2026-12-15', today: '2026-12-22' };

  it('accepts a day from the later of the cheque and recorded dates up to today', () => {
    expect(chequeSettlementDateProblem({ ...base, date: '2026-12-15' })).toBeNull();
    expect(chequeSettlementDateProblem({ ...base, date: '2026-12-22' })).toBeNull();
  });

  it('rejects a day before the cheque date, before it was recorded, or in the future', () => {
    expect(chequeSettlementDateProblem({ ...base, date: '2026-12-09' })).toMatch(/cheque date/);
    expect(chequeSettlementDateProblem({ ...base, date: '2026-12-12' })).toMatch(/recorded/);
    expect(chequeSettlementDateProblem({ ...base, date: '2026-12-23' })).toMatch(/today or an earlier/);
  });
});

describe('cheque bank filter', () => {
  const cleared = { type: 'RECEIVABLE' as const, status: 'CLEARED' as const, bankAccountId: 'rak' };
  const waiting = { type: 'RECEIVABLE' as const, status: 'PENDING' as const, bankAccountId: null };

  it('shows everything when no bank is chosen and any of the chosen banks otherwise', () => {
    expect(matchesChequeBankFilter(cleared, [])).toBe(true);
    expect(matchesChequeBankFilter(cleared, ['abc', 'rak'])).toBe(true);
    expect(matchesChequeBankFilter(cleared, ['abc'])).toBe(false);
  });

  it('shows a received cheque without a bank only under Not deposited yet', () => {
    expect(matchesChequeBankFilter(waiting, ['rak'])).toBe(false);
    expect(matchesChequeBankFilter(waiting, ['rak', NOT_DEPOSITED])).toBe(true);
    expect(matchesChequeBankFilter({ ...waiting, status: 'BOUNCED' }, [NOT_DEPOSITED])).toBe(false);
  });

  it('cleans a saved value', () => {
    expect(normalizeChequeBankFilter({ bankIds: ['a', ' a ', '', 3, 'b'] })).toEqual(['a', 'b']);
    expect(normalizeChequeBankFilter(null)).toEqual([]);
  });
});

describe('payment account options', () => {
  const accounts = [
    { id: 'bank', name: 'BANK', parentId: null },
    { id: 'rak', name: 'RAK BANK', parentId: 'bank' },
    { id: 'abc', name: 'ABC BANK', parentId: 'bank' },
    { id: 'old', name: 'Old bank', parentId: null },
  ];

  it('shows a child account as Parent:Child and a top-level account by its name', () => {
    expect(paymentAccountOption({ id: 'abc' }, accounts).label).toBe('BANK:ABC BANK');
    expect(paymentAccountOption({ id: 'old' }, accounts).label).toBe('Old bank');
  });

  it('keeps accounts of one parent together', () => {
    const sorted = ['old', 'rak', 'abc'].map((id) => paymentAccountOption({ id }, accounts)).sort(byLabel);
    expect(sorted.map((row) => row.label)).toEqual(['BANK:ABC BANK', 'BANK:RAK BANK', 'Old bank']);
  });

  it('remembers the cheque method without a bank and keeps the last bank', () => {
    expect(nextPaymentAccountMemory({ method: 'CASH', cashAccountId: 'petty', bankAccountId: 'rak' }, 'CHEQUE', '')).toEqual({
      method: 'CHEQUE',
      cashAccountId: 'petty',
      bankAccountId: 'rak',
    });
  });
});
