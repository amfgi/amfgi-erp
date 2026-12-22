import { isRoundingDifference } from '@/lib/accounting/inventoryLedger';

describe('inventory check rounding', () => {
  it('allows half a fils for each entry', () => {
    expect(isRoundingDifference(1, 1)).toBe(true);
    expect(isRoundingDifference(-3, 6)).toBe(true);
    expect(isRoundingDifference(4, 6)).toBe(false);
  });

  it('never calls no difference, an account without entries, or more than one dirham rounding', () => {
    expect(isRoundingDifference(0, 10)).toBe(false);
    expect(isRoundingDifference(1, 0)).toBe(false);
    expect(isRoundingDifference(100, 100_000)).toBe(true);
    expect(isRoundingDifference(101, 100_000)).toBe(false);
  });
});
