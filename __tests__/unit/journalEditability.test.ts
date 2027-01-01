import { isSystemJournal, journalAccountNames, journalEditBlockReason, systemJournalSource } from '@/lib/accounting/journalEditability';

const manual = {
  status: 'SAVED' as const,
  idempotencyKey: '3f1c2b0e-7f5a-4d8e-9b8a-0c1d2e3f4a5b',
  reversedFromId: null,
  reversedById: null,
};

describe('journal editability', () => {
  it('lets a saved manual journal be edited', () => {
    expect(journalEditBlockReason(manual)).toBeNull();
  });

  it('lets any draft be edited, a reversal draft too', () => {
    expect(journalEditBlockReason({ ...manual, status: 'DRAFT', idempotencyKey: null, reversedFromId: 'a' })).toBeNull();
  });

  it.each([
    'supplier-bill:abc',
    'sales-invoice-issue:abc',
    'supplier-payment:abc',
    'customer-cheque-clear:abc',
    'dispatch-cogs:abc',
  ])('locks a saved system journal (%s)', (key) => {
    expect(isSystemJournal({ idempotencyKey: key })).toBe(true);
    expect(journalEditBlockReason({ ...manual, idempotencyKey: key })).toMatch(/Change it there/);
  });

  it('locks both sides of a reversal', () => {
    expect(journalEditBlockReason({ ...manual, reversedById: 'r' })).toMatch(/has been reversed/);
    expect(journalEditBlockReason({ ...manual, reversedFromId: 'o' })).toMatch(/reverses another entry/);
  });

  it.each([
    ['supplier-bill:abc', 'supplier bill'],
    ['supplier-bill-void:abc', 'supplier bill'],
    ['sales-invoice-issue:abc', 'sales invoice'],
    ['sales-invoice-receipt:abc', 'customer payment'],
    ['petty-cash-deposit-cancel:abc', 'petty cash deposit'],
    ['dispatch-cogs-return:abc', 'dispatch'],
    ['something-new:abc', 'another document'],
  ])('says what posted a system journal (%s)', (key, source) => {
    expect(systemJournalSource({ idempotencyKey: key })).toBe(source);
  });

  it('does not mark a manual journal as system', () => {
    expect(systemJournalSource(manual)).toBeNull();
    expect(systemJournalSource({ idempotencyKey: null })).toBeNull();
  });
});

describe('journalAccountNames', () => {
  it('counts the employees of a salary entry, and keeps a single one by name', () => {
    const names = ['Staff Related Cost:Staff Salary:Sara', 'Salary Payable:Sara', 'Cost of Goods Sold:Labour Salary:Ali', 'Salary Payable:Ali', 'Cost of Goods Sold:Labour Salary:Rahim', 'Salary Payable:Rahim', 'Salary Payable:Rahim'];
    expect(journalAccountNames({ idempotencyKey: 'salary-month:1' }, names))
      .toBe('Staff Related Cost:Staff Salary:Sara, Salary Payable (3 employees), Cost of Goods Sold:Labour Salary (2 employees)');
    expect(journalAccountNames({ idempotencyKey: 'salary-payment-cancel:1' }, ['Salary Payable:Ali', 'Salary Payable:Sara', 'Bank:ABC Bank']))
      .toBe('Salary Payable (2 employees), Bank:ABC Bank');
  });

  it('leaves every other entry as it was', () => {
    const names = ['Accounts Payable:A', 'Accounts Payable:B', 'Bank:ABC Bank', 'Bank:ABC Bank'];
    for (const idempotencyKey of ['supplier-payment:1', 'employee-advance:1', null]) {
      expect(journalAccountNames({ idempotencyKey }, names)).toBe('Accounts Payable:A, Accounts Payable:B, Bank:ABC Bank');
    }
  });
});
