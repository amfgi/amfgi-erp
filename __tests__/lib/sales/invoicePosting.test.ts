import { prepareJournalLines } from '@/lib/accounting/posting';
import {
  assertDraftQuantity,
  assertIssueAllowed,
  assertVoidAllowed,
  invoiceIssueKey,
  invoiceJournalLines,
  invoiceVoidKey,
  missingInvoiceAccountName,
  scaledVatFils,
  shouldInsertInventoryAccount,
} from '@/lib/sales/invoicePosting';

const accounts = {
  receivableAccountId: 'ar',
  salesAccountId: 'sales',
  vatAccountId: 'vat',
  memo: 'Invoice INV26-0001',
  partyName: 'Customer',
};

function filsOf(lines: ReturnType<typeof invoiceJournalLines>) {
  const prepared = prepareJournalLines(lines);
  if (!prepared.ok) throw new Error(prepared.error);
  const debit = prepared.lines.reduce((sum, line) => sum + line.debitFils, 0);
  const credit = prepared.lines.reduce((sum, line) => sum + line.creditFils, 0);
  return { debit, credit, lines: prepared.lines };
}

describe('invoice journal', () => {
  it('posts receivable, sales, and VAT as a balanced journal', () => {
    const posted = filsOf(invoiceJournalLines({ ...accounts, subtotalFils: 100000, vatFils: 5000 }));
    expect(posted.debit).toBe(posted.credit);
    expect(posted.debit).toBe(105000);
    expect(posted.lines.map((line) => [line.accountId, line.debitFils, line.creditFils])).toEqual([
      ['ar', 105000, 0],
      ['sales', 0, 100000],
      ['vat', 0, 5000],
    ]);
  });

  it('omits the VAT line when VAT is zero and stays balanced', () => {
    const posted = filsOf(invoiceJournalLines({ ...accounts, subtotalFils: 80000, vatFils: 0 }));
    expect(posted.debit).toBe(80000);
    expect(posted.credit).toBe(80000);
    expect(posted.lines.map((line) => line.accountId)).toEqual(['ar', 'sales']);
  });

  it('names the missing chart account and does not build a journal for it', () => {
    expect(missingInvoiceAccountName({ receivable: true, sales: false, vat: true })).toBe('Sales');
    expect(missingInvoiceAccountName({ receivable: false, sales: true, vat: true })).toBe('Accounts Receivable');
    expect(missingInvoiceAccountName({ receivable: true, sales: true, vat: false })).toBe('VAT');
    expect(missingInvoiceAccountName({ receivable: true, sales: true, vat: true })).toBeNull();
  });

  it('rejects a second issue until the first invoice is voided', () => {
    expect(() => assertIssueAllowed({ status: 'DRAFT', otherIssued: true })).toThrow(/already has an issued invoice/);
    expect(assertIssueAllowed({ status: 'DRAFT', otherIssued: false })).toBe('issue');
    expect(assertIssueAllowed({ status: 'ISSUED', otherIssued: false })).toBe('already-issued');
  });

  it('voids only an issued invoice and keeps a separate reversal key', () => {
    expect(() => assertVoidAllowed('DRAFT')).toThrow(/issued invoice/);
    expect(() => assertVoidAllowed('VOID')).toThrow(/issued invoice/);
    expect(() => assertVoidAllowed('ISSUED')).not.toThrow();
    expect(invoiceVoidKey('inv-1')).not.toBe(invoiceIssueKey('inv-1'));
    const reversal = filsOf(invoiceJournalLines({ ...accounts, subtotalFils: 100000, vatFils: 5000 })).lines.map((line) => ({
      accountId: line.accountId,
      debitFils: line.creditFils,
      creditFils: line.debitFils,
    }));
    const debit = reversal.reduce((sum, line) => sum + line.debitFils, 0);
    const credit = reversal.reduce((sum, line) => sum + line.creditFils, 0);
    expect(debit).toBe(credit);
    expect(reversal[0]).toEqual({ accountId: 'ar', debitFils: 0, creditFils: 105000 });
  });

  it('lets a draft quantity go down but not above the copied quantity', () => {
    expect(() => assertDraftQuantity(2, 5)).not.toThrow();
    expect(() => assertDraftQuantity(5, 5)).not.toThrow();
    expect(() => assertDraftQuantity(6, 5)).toThrow(/cannot be higher/);
  });

  it('scales VAT with a reduced subtotal', () => {
    expect(scaledVatFils(100000, 5000, 50000)).toBe(2500);
    expect(scaledVatFils(100000, 0, 50000)).toBe(0);
  });

  it('inserts Inventory only when that name is missing and does not treat Cost of Goods Sold as Inventory', () => {
    expect(shouldInsertInventoryAccount([])).toBe(true);
    expect(shouldInsertInventoryAccount(['Cost of Goods Sold', 'Sales'])).toBe(true);
    expect(shouldInsertInventoryAccount(['inventory'])).toBe(false);
    const posted = filsOf(invoiceJournalLines({ ...accounts, subtotalFils: 1000, vatFils: 0 }));
    expect(posted.lines.every((line) => line.accountId !== 'cogs')).toBe(true);
  });
});
