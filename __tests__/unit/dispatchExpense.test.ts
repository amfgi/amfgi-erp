import { dispatchExpenseFils } from '@/lib/accounting/dispatchExpense';

describe('dispatch expense amounts', () => {
  it('turns a stock-out cost into fils and posts nothing for zero', () => {
    expect(dispatchExpenseFils(12.5, 0)).toEqual({ stockOutFils: 1250, returnFils: 0 });
    expect(dispatchExpenseFils(0, 4)).toEqual({ stockOutFils: 0, returnFils: 0 });
  });

  it('caps the return at the stock-out fils', () => {
    expect(dispatchExpenseFils(10, 4.25)).toEqual({ stockOutFils: 1000, returnFils: 425 });
    expect(dispatchExpenseFils(10, 10.009)).toEqual({ stockOutFils: 1000, returnFils: 1000 });
  });
});
