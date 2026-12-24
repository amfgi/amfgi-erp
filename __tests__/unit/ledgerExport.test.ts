import { ledgerFileName, wrapToWidth } from '@/lib/accounting/ledgerExport';

describe('ledger export', () => {
  const measure = (text: string) => text.length;

  it('wraps on words and breaks a word that is too wide, without losing text', () => {
    expect(wrapToWidth('one two three', 7, measure)).toEqual(['one two', 'three']);
    expect(wrapToWidth('abcdefghij kl', 4, measure)).toEqual(['abcd', 'efgh', 'ij', 'kl']);
    expect(wrapToWidth('', 4, measure)).toEqual(['']);
  });

  it('keeps line breaks', () => {
    expect(wrapToWidth('a\nb', 10, measure)).toEqual(['a', 'b']);
  });

  it('makes a file name Windows accepts', () => {
    expect(ledgerFileName({ accountName: 'Accounts Payable (A/P):Supplier B', from: '2026-01-01', to: '2026-12-23' }, 'pdf'))
      .toBe('Ledger Accounts Payable (A P) Supplier B 2026-01-01 to 2026-12-23.pdf');
  });
});
