import { isSystemJournal, journalEditBlockReason } from '@/lib/accounting/journalEditability';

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
});
