import { customerDeleteDecision } from '@/lib/customers/customerDeleteDecision';
import { CUSTOMER_FOLDER_KEYS, customerUploadCountError, isCustomerFolder } from '@/lib/customers/customerFolders';
import {
  canViewCustomerHistory,
  canViewCustomerPayments,
  parseCustomerHistoryType,
  salesRecordHref,
  salesRecordStatus,
  visibleCustomerSalesFilters,
} from '@/lib/customers/customerHistoryRules';
import { customerLedgerScopes, openInvoicesFils, splitCustomerReceivable } from '@/lib/customers/customerLedger';
import { presentPaymentRow } from '@/lib/customers/loadCustomerHistory';
import type { SalesAccess } from '@/lib/sales/access';

function invoice(subtotal: number, vatAmount: number, paid: number[] = [], receivableAccountId = 'own') {
  return {
    receivableAccountId,
    subtotal,
    vatAmount,
    paymentJournalEntryId: null,
    receipts: paid.map((amount) => ({ amount, voidedAt: null as Date | null })),
  };
}

describe('customer receivable', () => {
  it('leaves out paid amounts and ignores voided receipts', () => {
    const voided = invoice(1000, 50, [400]);
    voided.receipts.push({ amount: 650, voidedAt: new Date() });
    expect(openInvoicesFils([voided, invoice(500, 25, [525])])).toBe(65000);
  });

  it('counts manual entries on a ledger only this customer uses', () => {
    expect(splitCustomerReceivable({
      scope: { ownIds: ['own'], sharedIds: [] },
      ownLedgerFils: 47000,
      sharedManualFils: 0,
      invoices: [invoice(400, 20)],
    })).toEqual({ receivableFils: 47000, unpaidInvoicesFils: 42000, otherEntriesFils: 5000 });
  });

  it('takes only this customer invoices and named lines from a shared ledger', () => {
    expect(splitCustomerReceivable({
      scope: { ownIds: [], sharedIds: ['shared'] },
      ownLedgerFils: 0,
      sharedManualFils: -2000,
      invoices: [invoice(300, 15, [], 'shared')],
    })).toEqual({ receivableFils: 29500, unpaidInvoicesFils: 31500, otherEntriesFils: -2000 });
  });
});

describe('customer ledger scopes', () => {
  it('tells an own ledger from a shared one and ignores repeats', () => {
    const scopes = customerLedgerScopes([
      { customerId: 'a', accountId: 'one' },
      { customerId: 'a', accountId: 'one' },
      { customerId: 'a', accountId: 'two' },
      { customerId: 'b', accountId: 'two' },
      { customerId: null, accountId: 'three' },
    ]);
    expect(scopes.get('a')).toEqual({ ownIds: ['one'], sharedIds: ['two'] });
    expect(scopes.get('b')).toEqual({ ownIds: [], sharedIds: ['two'] });
    expect(scopes.size).toBe(2);
  });
});

describe('customer delete decision', () => {
  const none = { source: 'LOCAL', jobCount: 0, salesRecordCount: 0, invoiceCount: 0, ledgerCount: 0, journalLineCount: 0 };

  it('removes a customer nothing links to', () => {
    expect(customerDeleteDecision(none)).toMatchObject({ canDelete: true, canHardDelete: true, canDeactivate: false });
  });

  it.each(['jobCount', 'salesRecordCount', 'invoiceCount', 'ledgerCount', 'journalLineCount'] as const)('deactivates when %s is not zero', (key) => {
    expect(customerDeleteDecision({ ...none, [key]: 1 })).toMatchObject({ canHardDelete: false, canDeactivate: true });
  });

  it('blocks a synced customer', () => {
    expect(customerDeleteDecision({ ...none, source: 'PARTY_API_SYNC' })).toMatchObject({
      canDelete: false,
      deleteBlockedReason: 'synced_from_party_api',
    });
  });
});

describe('customer history rules', () => {
  const noAccess = { purchaseOrdersView: false } as SalesAccess;

  it('reads only known types', () => {
    expect(parseCustomerHistoryType(' invoice ')).toBe('invoice');
    expect(parseCustomerHistoryType('payment')).toBe('payment');
    expect(parseCustomerHistoryType('bill')).toBeNull();
    expect(parseCustomerHistoryType(null)).toBeNull();
  });

  it('hides money lists from a user without sales or accounting access', () => {
    expect(visibleCustomerSalesFilters(noAccess)).toEqual([]);
    expect(canViewCustomerPayments(noAccess, false)).toBe(false);
    expect(canViewCustomerPayments(noAccess, true)).toBe(true);
    expect(canViewCustomerHistory('invoice', noAccess, true)).toBe(false);
  });

  it('names and opens a sales record by its stage', () => {
    expect(salesRecordStatus('PURCHASE_ORDER', 'OPEN')).toBe('PO received');
    expect(salesRecordStatus('QUOTATION', 'LOST')).toBe('Lost');
    expect(salesRecordHref('QUERY', 'a b')).toBe('/sales/queries/form?id=a%20b');
  });

  it('shows a journal entry by what it does to the balance', () => {
    const raw = {
      type: 'journal' as const, id: 'j', occurred_on: '2026-12-21', reference: '10', detail: null,
      amount: -50, invoice_id: null, cheque_status: null, payment_void: false,
    };
    expect(presentPaymentRow(raw)).toMatchObject({ reference: 'Journal 10', detail: 'Manual entry', status: 'Manual credit', href: null });
    expect(presentPaymentRow({ ...raw, amount: 50 }).status).toBe('Manual debit');
  });

  it('offers Receive only on an unpaid invoice', () => {
    const raw = {
      type: 'unpaid' as const, id: 'i', occurred_on: '2026-12-13', reference: 'INV26-0002', detail: null,
      amount: 2100, invoice_id: 'inv', cheque_status: null, payment_void: false,
    };
    expect(presentPaymentRow(raw, '2026-12-23')).toMatchObject({ receiveInvoiceId: 'inv', detail: 'Invoice, 10 days old' });
    expect(presentPaymentRow(raw, '2026-12-14').detail).toBe('Invoice, 1 day old');
    expect(presentPaymentRow(raw, '2026-12-13').detail).toBe('Invoice');
    expect(presentPaymentRow(raw, '2026-12-13').status).toBe('Unpaid');
    expect(presentPaymentRow({ ...raw, part_paid: true }, '2026-12-13').status).toBe('Part paid');
    expect(presentPaymentRow({ ...raw, type: 'payment', detail: 'CHQ-1', cheque_status: 'PENDING' })).toMatchObject({
      detail: 'Cheque CHQ-1', status: 'Pending', receiveInvoiceId: null,
    });
  });
});

describe('customer folders', () => {
  it('accepts only the listed folders', () => {
    expect(CUSTOMER_FOLDER_KEYS.every(isCustomerFolder)).toBe(true);
    expect(isCustomerFolder('../x')).toBe(false);
  });

  it('limits how many files go up at once', () => {
    expect(customerUploadCountError(0, 10)).toBe('Choose at least one file');
    expect(customerUploadCountError(11, 10)).toBe('Upload at most 10 files at once');
    expect(customerUploadCountError(10, 10)).toBeNull();
  });
});
