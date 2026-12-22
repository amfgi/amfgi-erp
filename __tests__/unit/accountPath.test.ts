import { accountPathName, accountPathNames, childAccountName } from '@/lib/accounting/accountPath';

const accounts = [
  { id: 'ap', name: 'Accounts Payable (A/P)', parentId: null },
  { id: 'asif', name: 'Asif Ali', parentId: 'ap' },
  { id: 'bank', name: 'Bank', parentId: null },
  { id: 'abc', name: 'ABC Bank', parentId: 'bank' },
  { id: 'abc-usd', name: 'USD', parentId: 'abc' },
];

describe('account path names', () => {
  it('puts the parent in front of the child', () => {
    expect(accountPathName('asif', accounts)).toBe('Accounts Payable (A/P):Asif Ali');
    expect(childAccountName('Accounts Receivable', 'Asif Ali')).toBe('Accounts Receivable:Asif Ali');
  });

  it('names every level above the account', () => {
    expect(accountPathName('abc-usd', accounts)).toBe('Bank:ABC Bank:USD');
  });

  it('leaves an account without a parent as it is', () => {
    expect(accountPathNames(accounts).get('ap')).toBe('Accounts Payable (A/P)');
  });

  it('stops when the accounts point at each other', () => {
    const loop = [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }];
    expect(accountPathName('a', loop)).toBe('B:A');
  });
});
