import { journalLineName, linkJournalParties, matchJournalParty } from '@/lib/accounting/journalParty';
import { prepareJournalLines } from '@/lib/accounting/posting';

describe('journal line party', () => {
  it('shows the current name of a linked customer or supplier', () => {
    expect(journalLineName({ partyName: 'Old', customer: { name: 'New' } })).toBe('New');
    expect(journalLineName({ partyName: 'Old', supplier: { name: 'New' } })).toBe('New');
    expect(journalLineName({ partyName: 'Rent' })).toBe('Rent');
    expect(journalLineName({})).toBe('');
  });

  it('links a typed name only when it fits one', () => {
    const match = (accountTypeKey: string | null, customerIds: string[], supplierIds: string[]) =>
      matchJournalParty({ accountTypeKey, customerIds, supplierIds });
    expect(match(null, ['c'], [])).toEqual({ customerId: 'c', supplierId: null });
    expect(match(null, ['c'], ['s'])).toEqual({ customerId: null, supplierId: null });
    expect(match('accounts_receivable', ['c'], ['s'])).toEqual({ customerId: 'c', supplierId: null });
    expect(match('accounts_payable', ['c'], ['s'])).toEqual({ customerId: null, supplierId: 's' });
    expect(match('accounts_payable', ['c'], [])).toEqual({ customerId: 'c', supplierId: null });
    expect(match('accounts_receivable', ['c1', 'c2'], [])).toEqual({ customerId: null, supplierId: null });
  });

  it('keeps the picked one and ignores an id from elsewhere', async () => {
    const db = {
      customer: { findMany: async () => [{ id: 'c', name: 'Gulf' }] },
      supplier: { findMany: async () => [] },
      ledgerAccount: { findMany: async () => [] },
    } as unknown as Parameters<typeof linkJournalParties>[0];
    const prepared = prepareJournalLines([
      { accountId: 'a', debit: '5', partyName: 'old text', customerId: 'c' },
      { accountId: 'b', credit: '5', partyName: 'Someone', supplierId: 'other-company' },
    ]);
    if (!prepared.ok) throw new Error(prepared.error);
    const [first, second] = await linkJournalParties(db, 'company', prepared.lines);
    expect(first).toMatchObject({ customerId: 'c', supplierId: null, partyName: 'Gulf' });
    expect(second).toMatchObject({ customerId: null, supplierId: null, partyName: 'Someone' });
  });
});
