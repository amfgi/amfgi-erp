import { isPettyCashAccount, paymentMethodLabel, readPaymentMethod } from '@/lib/accounting/paymentMethod';
import {
  autoAdjustmentFils,
  depositDateProblem,
  depositJournalLines,
  depositLineMemo,
  depositTotalProblem,
  lowestBalanceFrom,
  parseAdjustment,
  roundDownAdjustmentFils,
} from '@/lib/accounting/pettyCashDepositRules';

describe('petty cash account', () => {
  it('follows the mark, and the name only while the account was never marked', () => {
    expect(isPettyCashAccount({ name: 'Petty cash', isPettyCash: null })).toBe(true);
    expect(isPettyCashAccount({ name: 'Site Petty  Cash', isPettyCash: null })).toBe(true);
    expect(isPettyCashAccount({ name: 'RAK Bank', isPettyCash: null })).toBe(false);
    expect(isPettyCashAccount({ name: 'Cash box', isPettyCash: true })).toBe(true);
    expect(isPettyCashAccount({ name: 'Petty cash', isPettyCash: false })).toBe(false);
  });
});

describe('payment method', () => {
  it('reads and names all three', () => {
    expect(['CASH', 'DEPOSIT', 'CHEQUE', 'WIRE'].map(readPaymentMethod)).toEqual(['CASH', 'DEPOSIT', 'CHEQUE', 'CASH']);
    expect(paymentMethodLabel('DEPOSIT')).toBe('Deposit');
  });
});

describe('petty cash deposit', () => {
  it('debits the bank, credits petty cash and touches nothing else', () => {
    const lines = depositJournalLines({ amountFils: 105050, bankAccountId: 'rak', cashAccountId: 'petty', memo: 'm', partyName: 'p' });
    expect(lines.map((line) => [line.accountId, line.debit, line.credit])).toEqual([
      ['rak', '1050.50', ''],
      ['petty', '', '1050.50'],
    ]);
  });

  it('fills the adjustment up to the next full ten', () => {
    expect([202300, 203000, 202301, 202999, 1, 100000].map(autoAdjustmentFils)).toEqual([700, 0, 699, 1, 999, 0]);
  });

  it('reads the adjustment with a plus or a minus', () => {
    expect(parseAdjustment('7')).toEqual({ ok: true, fils: 700 });
    expect(parseAdjustment('+7')).toEqual({ ok: true, fils: 700 });
    expect(parseAdjustment(' -3.50 ')).toEqual({ ok: true, fils: -350 });
    expect(parseAdjustment('')).toEqual({ ok: true, fils: 0 });
    expect(parseAdjustment('-0')).toEqual({ ok: true, fils: 0 });
    expect(parseAdjustment('--3').ok).toBe(false);
    expect(parseAdjustment('abc').ok).toBe(false);
  });

  it('takes only a deposit in full tens', () => {
    expect(depositTotalProblem(202300, 700)).toBeNull();
    expect(depositTotalProblem(202300, 1700)).toBeNull();
    expect(depositTotalProblem(202300, -300)).toBeNull();
    expect(depositTotalProblem(202300, 0)).toMatch(/full ten.*2,023\.00/);
    expect(depositTotalProblem(202300, -1300)).toMatch(/less than 10\.00/);
    expect(depositTotalProblem(300, -300)).toMatch(/more than zero/);
  });

  it('offers the full ten below when there is one', () => {
    expect([202300, 203000, 700, 1050].map(roundDownAdjustmentFils)).toEqual([-300, null, null, -50]);
  });

  it('takes the lowest day from the deposit date on as the money there is', () => {
    const days = [{ date: '2026-12-23', fils: 50000 }, { date: '2026-12-20', fils: 100000 }, { date: '2026-12-22', fils: -80000 }];
    expect(lowestBalanceFrom(days, '2026-12-20')).toEqual({ fils: 20000, date: '2026-12-22' });
    expect(lowestBalanceFrom(days, '2026-12-23')).toEqual({ fils: 70000, date: '2026-12-23' });
    expect(lowestBalanceFrom(days, '2026-12-24')).toEqual({ fils: 70000, date: '2026-12-24' });
    expect(lowestBalanceFrom([], '2026-12-24')).toEqual({ fils: 0, date: '2026-12-24' });
  });

  it('writes the invoices and the adjustment on the journal lines', () => {
    expect(depositLineMemo(['INV-1'], 0)).toBe('Deposit · Invoice INV-1');
    expect(depositLineMemo(['INV-1', 'INV-2', 'INV-1'], 700)).toBe('Deposit · Invoices INV-1, INV-2 · Adjustment 7.00');
  });

  it('takes a date from the receipt day to today', () => {
    expect(depositDateProblem('2026-12-20', '2026-12-20', '2026-12-22')).toBeNull();
    expect(depositDateProblem('2026-12-22', '2026-12-20', '2026-12-22')).toBeNull();
    expect(depositDateProblem('2026-12-19', '2026-12-20', '2026-12-22')).toMatch(/before the day the cash was received/);
    expect(depositDateProblem('2026-12-23', '2026-12-20', '2026-12-22')).not.toBeNull();
    expect(depositDateProblem('2026-02-31', '2026-01-01', '2026-12-22')).toBe('Enter a valid date.');
  });
});
