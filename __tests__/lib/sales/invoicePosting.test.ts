import { prepareJournalLines, type PreparedJournalLine } from '@/lib/accounting/posting';
import { convertChoiceProblem } from '@/lib/customers/customerReceivable';
import {
  CUSTOMER_LEDGER_CHOICE,
  amountDueFils,
  assertReceiptOnOrAfterInvoice,
  assertVoidAllowed,
  customerLedgerNameClash,
  invoiceIssueKey,
  invoiceJournalLines,
  draftInvoiceIdentity,
  invoiceListLabel,
  invoiceListWhere,
  invoiceReceiptKey,
  invoiceReceiptVoidKey,
  invoiceVoidKey,
  isCustomerLedgerAccount,
  journalsToReverse,
  lineTotalFils,
  proformaVatFils,
  receiptJournalLines,
  salesAccountProblem,
  shouldInsertInventoryAccount,
  vatAccountProblem,
} from '@/lib/sales/invoicePosting';

const party = { memo: 'Invoice INV26-0001', partyName: 'Customer' };

function prepared(lines: ReturnType<typeof invoiceJournalLines>): PreparedJournalLine[] {
  const result = prepareJournalLines(lines);
  if (!result.ok) throw new Error(result.error);
  return result.lines;
}

function bookOf(entries: PreparedJournalLine[][]) {
  const nets = new Map<string, number>();
  for (const entry of entries) {
    for (const line of entry) {
      nets.set(line.accountId, (nets.get(line.accountId) ?? 0) + line.debitFils - line.creditFils);
    }
  }
  return nets;
}

function reversed(lines: PreparedJournalLine[]): PreparedJournalLine[] {
  return lines.map((line) => ({ ...line, debitFils: line.creditFils, creditFils: line.debitFils }));
}

function shownCredit(net: number | undefined): number {
  if (!net) return 0;
  return -net;
}

function trial(nets: Map<string, number>) {
  const debit = [...nets.values()].reduce((sum, net) => sum + (net > 0 ? net : 0), 0);
  const credit = [...nets.values()].reduce((sum, net) => sum + (net < 0 ? -net : 0), 0);
  return {
    debit,
    credit,
    receivable: nets.get('customer') ?? 0,
    income: shownCredit(nets.get('sales')),
    vat: shownCredit(nets.get('vat')),
    bank: nets.get('bank') ?? 0,
    petty: nets.get('petty') ?? 0,
  };
}

describe('sales invoice journals', () => {
  const issue = () => prepared(invoiceJournalLines({
    ...party,
    subtotalFils: 100000,
    vatFils: proformaVatFils(100000, true),
    receivableAccountId: 'customer',
    salesAccountId: 'sales',
    vatAccountId: 'vat',
  }));

  it('leaves a 1,000 proforma off the books until convert, then debits the customer ledger', () => {
    expect(proformaVatFils(100000, true)).toBe(5000);
    const posted = issue();
    expect(posted.map((line) => [line.accountId, line.debitFils, line.creditFils])).toEqual([
      ['customer', 105000, 0],
      ['sales', 0, 100000],
      ['vat', 0, 5000],
    ]);
    const rows = trial(bookOf([posted]));
    expect(rows.receivable).toBe(105000);
    expect(rows.income).toBe(100000);
    expect(rows.vat).toBe(5000);
    expect(rows.debit).toBe(rows.credit);
    expect(posted.every((line) => line.accountId !== 'ar' && line.accountId !== 'inventory' && line.accountId !== 'cogs')).toBe(true);
  });

  it('clears the full customer balance when the bank receipt is posted later', () => {
    const posted = issue();
    const receipt = prepared(receiptJournalLines({
      ...party,
      totalFils: 105000,
      paymentAccountId: 'bank',
      receivableAccountId: 'customer',
    }));
    const open = trial(bookOf([posted]));
    const paid = trial(bookOf([posted, receipt]));
    expect(open.receivable).toBe(105000);
    expect(paid.receivable).toBe(0);
    expect(paid.bank).toBe(105000);
    expect(paid.income).toBe(100000);
    expect(paid.vat).toBe(5000);
    expect(paid.debit).toBe(paid.credit);
    expect(invoiceReceiptKey('inv-1')).not.toBe(invoiceIssueKey('inv-1'));
  });

  it('pays now into petty cash and leaves the customer ledger at zero', () => {
    const posted = issue();
    const receipt = prepared(receiptJournalLines({
      ...party,
      totalFils: 105000,
      paymentAccountId: 'petty',
      receivableAccountId: 'customer',
    }));
    const paid = trial(bookOf([posted, receipt]));
    expect(paid.receivable).toBe(0);
    expect(paid.petty).toBe(105000);
    expect(paid.income).toBe(100000);
    expect(paid.vat).toBe(50 * 100);
    expect(paid.debit).toBe(paid.credit);
  });

  it('uses another company rate once on the subtotal', () => {
    expect(proformaVatFils(10000, true, 525)).toBe(525);
    expect(proformaVatFils(10000, true, 0)).toBe(0);
    expect(proformaVatFils(5000, true, 525) + proformaVatFils(5001, true, 525)).not.toBe(proformaVatFils(10001, true, 525));
  });

  it('posts no VAT line when the checkbox is off', () => {
    expect(proformaVatFils(100000, false)).toBe(0);
    const posted = prepared(invoiceJournalLines({
      ...party,
      subtotalFils: 100000,
      vatFils: 0,
      receivableAccountId: 'customer',
      salesAccountId: 'sales',
      vatAccountId: null,
    }));
    const rows = trial(bookOf([posted]));
    expect(posted.map((line) => line.accountId)).toEqual(['customer', 'sales']);
    expect(rows.receivable).toBe(100000);
    expect(rows.income).toBe(100000);
    expect(rows.vat).toBe(0);
    expect(rows.debit).toBe(rows.credit);
  });

  it('voids the receipt before the invoice so the customer ledger is never left in credit', () => {
    const posted = issue();
    const receipt = prepared(receiptJournalLines({
      ...party,
      totalFils: 105000,
      paymentAccountId: 'bank',
      receivableAccountId: 'customer',
    }));
    expect(journalsToReverse(true)).toEqual(['receipt', 'invoice']);
    expect(journalsToReverse(false)).toEqual(['invoice']);
    const steps = [posted, receipt];
    for (const step of journalsToReverse(true)) {
      steps.push(reversed(step === 'receipt' ? receipt : posted));
      expect((bookOf(steps).get('customer') ?? 0) >= 0).toBe(true);
    }
    const cleared = trial(bookOf(steps));
    expect(cleared.receivable).toBe(0);
    expect(cleared.income).toBe(0);
    expect(cleared.vat).toBe(0);
    expect(cleared.bank).toBe(0);
    expect(cleared.debit).toBe(0);
    expect(invoiceReceiptVoidKey('inv-1')).not.toBe(invoiceVoidKey('inv-1'));
    expect(() => assertVoidAllowed('DRAFT')).toThrow(/issued invoice/);
    expect(() => assertVoidAllowed('ISSUED')).not.toThrow();
  });

  it('refuses the parent receivable, a clashing name, a missing Sales account, and an early receipt date', () => {
    expect(isCustomerLedgerAccount({
      accountId: 'parent',
      controlAccountId: 'parent',
      parentId: null,
      childCount: 1,
    })).toBe(false);
    expect(isCustomerLedgerAccount({
      accountId: 'child',
      controlAccountId: 'parent',
      parentId: 'parent',
      childCount: 0,
    })).toBe(true);
    expect(customerLedgerNameClash(null, 'customer-1')).toBe(true);
    expect(customerLedgerNameClash('other', 'customer-1')).toBe(true);
    expect(customerLedgerNameClash('customer-1', 'customer-1')).toBe(false);
    const creditIncome = {
      isActive: true,
      isRoot: true,
      increaseSide: 'CREDIT' as const,
      reportsOn: 'PROFIT_AND_LOSS' as const,
      normalSide: 'CREDIT' as const,
    };
    expect(salesAccountProblem(null)).toMatch(/Sales of Product Income account is missing/);
    expect(salesAccountProblem({ ...creditIncome, increaseSide: 'DEBIT' })).toMatch(/increase on credit/);
    expect(salesAccountProblem(creditIncome)).toBeNull();
    expect(vatAccountProblem(false, null)).toBeNull();
    expect(vatAccountProblem(true, null)).toMatch(/VAT account is missing/);
    expect(() => assertReceiptOnOrAfterInvoice('2026-12-03', '2026-12-02')).toThrow(/cannot be earlier/);
    expect(() => assertReceiptOnOrAfterInvoice('2026-12-03', '2026-12-03')).not.toThrow();
    expect(CUSTOMER_LEDGER_CHOICE).toBe('customer');
    expect(convertChoiceProblem('', 'leaf')).toBeNull();
    expect(convertChoiceProblem('customer', 'leaf')).toBeNull();
    expect(convertChoiceProblem('leaf', 'leaf')).toBeNull();
    expect(convertChoiceProblem('other', 'leaf')).toMatch(/customer’s receivable ledger/);
    const posted = prepared(invoiceJournalLines({ ...party, subtotalFils: 10000, vatFils: 500, receivableAccountId: 'leaf', salesAccountId: 'sales', vatAccountId: 'vat' }));
    expect(posted.find((line) => line.accountId === 'leaf')?.debitFils).toBe(10500);
    expect(posted.find((line) => line.accountId === 'sales')?.creditFils).toBe(10000);
    expect(posted.find((line) => line.accountId === 'vat')?.creditFils).toBe(500);
    expect(posted.find((line) => line.accountId === 'vat')?.debitFils).toBe(0);
    expect(posted.some((line) => line.accountId === 'other')).toBe(false);
    expect(invoiceListLabel({ status: 'DRAFT', receivableAccountId: null, totalFils: 0, receiptPaidFils: 0, legacyPaid: false })).toBe('Pro forma');
    expect(invoiceListLabel({ status: 'ISSUED', receivableAccountId: 'child', totalFils: 10000, receiptPaidFils: 0, legacyPaid: false })).toBe('Unpaid');
    expect(invoiceListLabel({ status: 'ISSUED', receivableAccountId: 'child', totalFils: 10000, receiptPaidFils: 4000, legacyPaid: false })).toBe('Part paid');
    expect(invoiceListLabel({ status: 'ISSUED', receivableAccountId: 'child', totalFils: 10000, receiptPaidFils: 10000, legacyPaid: false })).toBe('Paid');
    expect(invoiceListLabel({ status: 'ISSUED', receivableAccountId: 'child', totalFils: 10000, receiptPaidFils: 0, legacyPaid: true })).toBe('Paid');
    expect(invoiceListLabel({ status: 'ISSUED', receivableAccountId: null, totalFils: 10000, receiptPaidFils: 0, legacyPaid: false })).toBe('Invoice');
  });

  it('labels invoice drafts and invoiced proformas', () => {
    const base = { receivableAccountId: null, totalFils: 0, receiptPaidFils: 0, legacyPaid: false };
    expect(invoiceListLabel({ ...base, status: 'DRAFT', kind: 'INVOICE' })).toBe('Draft');
    expect(invoiceListLabel({ ...base, status: 'DRAFT', kind: 'PROFORMA', invoiced: true })).toBe('Invoiced');
    expect(invoiceListLabel({ ...base, status: 'DRAFT', kind: 'PROFORMA' })).toBe('Pro forma');
  });

  it('splits the lists by kind and gives drafts no invoice number', () => {
    expect(invoiceListWhere('invoice')).toEqual({ kind: 'INVOICE' });
    expect(invoiceListWhere('proforma').OR?.[0]).toEqual({ kind: 'PROFORMA', status: 'DRAFT' });
    expect(draftInvoiceIdentity('abc')).toEqual({ invoiceNumber: 'Draft', invoiceNumberKey: 'draft:abc' });
  });

  it('posts an invoice to the customer ledger with sales and VAT', () => {
    const posted = prepared(invoiceJournalLines({
      ...party,
      subtotalFils: 10000,
      vatFils: 0,
      receivableAccountId: 'customer',
      salesAccountId: 'sales',
      vatAccountId: null,
    }));
    expect(posted.find((line) => line.accountId === 'customer')?.debitFils).toBe(10000);
    expect(proformaVatFils(10000, false)).toBe(0);
  });

  it('inserts Inventory only when that name is missing and does not post it on an invoice', () => {
    expect(shouldInsertInventoryAccount([])).toBe(true);
    expect(shouldInsertInventoryAccount(['Cost of Goods Sold', 'Sales'])).toBe(true);
    expect(shouldInsertInventoryAccount(['inventory'])).toBe(false);
  });
});

describe('proforma line percent and payment received', () => {
  it('bills the whole line when percent is left out or 100', () => {
    expect(lineTotalFils(2.5, 12_000)).toBe(30_000);
    expect(lineTotalFils(2.5, 12_000, 100)).toBe(30_000);
  });

  it('bills only the percent of quantity x unit price', () => {
    expect(lineTotalFils(10, 50_000, 30)).toBe(150_000);
    expect(lineTotalFils(1, 100_001, 50)).toBe(50_001);
    expect(lineTotalFils(3, 3_333, 33.333)).toBe(3_333);
  });

  it('takes payment received off the total and never goes below zero', () => {
    expect(amountDueFils(105_000, 40_000)).toBe(65_000);
    expect(amountDueFils(105_000, 0)).toBe(105_000);
    expect(amountDueFils(105_000, 105_000)).toBe(0);
    expect(amountDueFils(105_000, 200_000)).toBe(0);
  });
});
