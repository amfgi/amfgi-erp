import { nextChequeClearKey } from '@/lib/accounting/customerCheques';

const withUsed = (used: number) => ({ journalEntry: { count: jest.fn(async () => used) } }) as never;

describe('cheque clear key', () => {
  it('uses the plain key first and a new one after each undo', async () => {
    expect(await nextChequeClearKey(withUsed(0), 'co', 'customer-cheque-clear:a')).toBe('customer-cheque-clear:a');
    expect(await nextChequeClearKey(withUsed(1), 'co', 'customer-cheque-clear:a')).toBe('customer-cheque-clear:a:r1');
    expect(await nextChequeClearKey(withUsed(2), 'co', 'customer-cheque-clear:a')).toBe('customer-cheque-clear:a:r2');
  });
});
