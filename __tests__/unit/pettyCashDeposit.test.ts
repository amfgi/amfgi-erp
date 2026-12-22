import { isPettyCashAccount, paymentMethodLabel, readPaymentMethod } from '@/lib/accounting/paymentMethod';
import { depositDateProblem, depositJournalLines } from '@/lib/accounting/pettyCashDepositRules';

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

  it('takes a date from the receipt day to today', () => {
    expect(depositDateProblem('2026-12-20', '2026-12-20', '2026-12-22')).toBeNull();
    expect(depositDateProblem('2026-12-22', '2026-12-20', '2026-12-22')).toBeNull();
    expect(depositDateProblem('2026-12-19', '2026-12-20', '2026-12-22')).toMatch(/before the day the cash was received/);
    expect(depositDateProblem('2026-12-23', '2026-12-20', '2026-12-22')).not.toBeNull();
    expect(depositDateProblem('2026-02-31', '2026-01-01', '2026-12-22')).toBe('Enter a valid date.');
  });
});
