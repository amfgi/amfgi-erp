import {
  BatchPaymentError,
  assertDocumentsOpen,
  assertOneParty,
  assertOpenUnchanged,
  assertSameShares,
  batchReplay,
  creditCheckJournalIds,
  customerSliceJournal,
  dedupeDocumentIds,
  requireBatchKey,
  shareFils,
  shareOf,
  sumFils,
  supplierDocumentSteps,
  supplierSliceJournal,
  voidBatchDecision,
} from '@/lib/accounting/batchPayment';

describe('batch payment books', () => {
  it('posts two customer cash journals and no third journal for the total', () => {
    const slices = [
      customerSliceJournal({ amountFils: 1050, paymentAccountId: 'cash', receivableAccountId: 'ar', memo: 'INV-A', partyName: 'Ada' }),
      customerSliceJournal({ amountFils: 2100, paymentAccountId: 'cash', receivableAccountId: 'ar', memo: 'INV-B', partyName: 'Ada' }),
    ];
    expect(slices).toHaveLength(2);
    const debits = slices.flatMap((lines) => lines.filter((line) => line.debit)).map((line) => line.debit);
    expect(debits).toEqual(['10.50', '21.00']);
    expect(sumFils([1050, 2100])).toBe(3150);
    expect(slices.flat().every((line) => line.accountId === 'cash' || line.accountId === 'ar')).toBe(true);
  });

  it('posts two supplier cheque journals and one cheque for the sum', () => {
    const slices = [
      supplierSliceJournal({ amountFils: 1050, payableAccountId: 'ap', creditAccountId: 'clearing', memo: 'R1', partyName: 'Gulf' }),
      supplierSliceJournal({ amountFils: 2100, payableAccountId: 'ap', creditAccountId: 'clearing', memo: 'R2', partyName: 'Gulf' }),
    ];
    expect(slices).toHaveLength(2);
    const credits = slices.flatMap((lines) => lines.filter((line) => line.credit)).map((line) => line.credit);
    expect(credits).toEqual(['10.50', '21.00']);
    expect(sumFils([1050, 2100])).toBe(3150);
  });

  it('rejects a blank key, a different document set, and a second use of the same set', () => {
    expect(() => requireBatchKey('  ')).toThrow(BatchPaymentError);
    expect(batchReplay(null, ['a', 'b'])).toBe('post');
    expect(batchReplay(['b', 'a'], ['a', 'b'])).toBe('replay');
    expect(() => batchReplay(['a', 'b'], ['a', 'c'])).toThrow(/different documents/);
    expect(dedupeDocumentIds(['b', 'a', 'b'])).toEqual(['a', 'b']);
  });

  it('refuses a cleared cheque from a document that does not own the row', () => {
    expect(voidBatchDecision({ method: 'CHEQUE', chequeStatus: 'CLEARED', liveSliceCount: 1 })).toBe('refuse');
  });

  it('refuses two parties and does not post when a document is no longer open', () => {
    expect(() => assertOneParty(['c1', 'c2'], 'customer')).toThrow(/one customer/);
    expect(() => assertOneParty(['s1', 's2'], 'supplier')).toThrow(/one supplier/);
    expect(() => assertDocumentsOpen([1050, 0])).toThrow(/no longer open/);
    expect(() => dedupeDocumentIds(['only-one'])).toThrow(/at least two/);
  });

  it('voids or bounces every live cheque slice once and does not reverse cash neighbours', () => {
    expect(voidBatchDecision({ method: 'CHEQUE', chequeStatus: 'PENDING', liveSliceCount: 2 })).toBe('reverse-all');
    expect(voidBatchDecision({ method: 'CHEQUE', chequeStatus: 'PENDING', liveSliceCount: 0 })).toBe('mark-cheque');
    expect(voidBatchDecision({ method: 'CASH', chequeStatus: null, liveSliceCount: 2 })).toBe('single');
  });

  it('bills a receipt once, then pays it, and does not bill a receipt that already has a bill', () => {
    expect(supplierDocumentSteps(false)).toEqual(['bill', 'payment']);
    expect(supplierDocumentSteps(true)).toEqual(['payment']);
  });

  it('keeps each invoice credit check on that invoice only', () => {
    const first = creditCheckJournalIds('issue-a', 'receipt-a');
    const second = creditCheckJournalIds('issue-b', 'receipt-b');
    expect(first).toEqual(['issue-a', 'receipt-a']);
    expect(first).not.toContain('receipt-b');
    expect(second).toEqual(['issue-b', 'receipt-b']);
  });

  it('pays a part of a document, the whole of it when no amount is given, and never more than is open', () => {
    expect(shareFils('40', 10000, 'R1')).toBe(4000);
    expect(shareFils('100.00', 10000, 'R1')).toBe(10000);
    expect(shareFils(undefined, 10000, 'R1')).toBe(10000);
    expect(() => shareFils('100.01', 10000, 'R1')).toThrow(/R1: the amount is higher/);
    expect(() => shareFils('', 10000, 'R1')).toThrow(/greater than zero/);
    expect(() => shareFils('0', 10000, 'R1')).toThrow(/greater than zero/);
    expect(() => shareFils('-5', 10000, 'R1')).toThrow('R1: The amount cannot be negative.');
    expect(() => shareFils('1.234', 10000, 'R1')).toThrow(/2 decimal/);
  });

  it('refuses a payment typed against a balance that has changed since', () => {
    expect(() => assertOpenUnchanged('100.00', 10000, 'R1')).not.toThrow();
    expect(() => assertOpenUnchanged(undefined, 6000, 'R1')).not.toThrow();
    expect(() => assertOpenUnchanged('100.00', 6000, 'R1')).toThrow(/balance of R1 has changed/);
  });

  it('refuses a document whose amount is missing when amounts were sent', () => {
    expect(shareOf(undefined, 'R1', 'R1')).toBeNull();
    expect(shareOf({ R1: { amount: '40', open: '100.00' } }, 'R1', 'R1')).toEqual({ amount: '40', open: '100.00' });
    expect(() => shareOf({ R2: { amount: '40', open: '100.00' } }, 'R1', 'R1')).toThrow('R1: enter an amount.');
  });

  it('takes a retry with the saved amounts and refuses one with other amounts', () => {
    const stored = [{ id: 'R1', fils: 4000 }];
    expect(() => assertSameShares(stored, { R1: { amount: '40', open: '100.00' } })).not.toThrow();
    expect(() => assertSameShares(stored, undefined)).not.toThrow();
    expect(() => assertSameShares(stored, { R1: { amount: '50', open: '100.00' } })).toThrow(/different amounts/);
  });
});
