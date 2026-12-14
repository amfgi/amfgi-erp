import {
  nextPaymentAccountMemory,
  normalizePaymentAccountMemory,
  selectionFromPaymentAccountMemory,
} from '@/lib/accounting/paymentAccountMemory';

describe('payment account memory', () => {
  it('keeps the last cash account and the last cheque bank separately', () => {
    const afterCash = nextPaymentAccountMemory(null, 'CASH', 'petty');
    const afterCheque = nextPaymentAccountMemory(afterCash, 'CHEQUE', 'bank-a');
    expect(afterCheque).toEqual({
      method: 'CHEQUE',
      cashAccountId: 'petty',
      bankAccountId: 'bank-a',
    });
    expect(nextPaymentAccountMemory(afterCheque, 'CASH', 'other')).toEqual({
      method: 'CASH',
      cashAccountId: 'other',
      bankAccountId: 'bank-a',
    });
  });

  it('drops an account that is no longer in the list and leaves that picker empty', () => {
    const memory = normalizePaymentAccountMemory({
      method: 'CASH',
      cashAccountId: 'gone',
      bankAccountId: 'gone-bank',
    });
    expect(selectionFromPaymentAccountMemory(memory, ['petty'], ['bank-a'])).toEqual({
      method: 'CASH',
      cashAccountId: '',
      bankAccountId: '',
    });
  });

  it('ignores a malformed saved value', () => {
    expect(normalizePaymentAccountMemory({ method: 'WIRE', cashAccountId: 4, bankAccountId: '  ' })).toEqual({
      method: 'CASH',
      cashAccountId: null,
      bankAccountId: null,
    });
  });
});
