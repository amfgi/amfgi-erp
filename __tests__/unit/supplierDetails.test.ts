import { EXTRA_FILE_MAX_COUNT } from '@/lib/hr/employeeExtraFiles';
import { presentHistoryRow } from '@/lib/suppliers/loadSupplierHistory';
import { supplierDeleteDecision } from '@/lib/suppliers/supplierDeleteDecision';
import { supplierUploadCountError } from '@/lib/suppliers/supplierFolders';
import {
  compareHistoryOrder,
  historyOffset,
  historyRange,
  historyType,
  openPayableFils,
  paymentStatus,
  receiptStatus,
  stockBatchMatchesSupplier,
} from '@/lib/suppliers/supplierHistoryRules';

describe('supplier history rules', () => {
  it('orders by date descending, then type, then id', () => {
    const rows = [
      { sortAt: '2026-01-01', type: 'receipt', id: 'b' },
      { sortAt: '2026-02-01', type: 'payment', id: 'a' },
      { sortAt: '2026-02-01', type: 'lpo', id: 'z' },
      { sortAt: '2026-02-01', type: 'lpo', id: 'a' },
    ];
    expect([...rows].sort(compareHistoryOrder).map((row) => `${row.sortAt}:${row.type}:${row.id}`)).toEqual([
      '2026-02-01:lpo:a',
      '2026-02-01:lpo:z',
      '2026-02-01:payment:a',
      '2026-01-01:receipt:b',
    ]);
  });

  it('matches a nameless id and an empty-id exact name, and skips another supplier id', () => {
    const supplier = { id: 'sup-1', name: 'Acme' };
    expect(stockBatchMatchesSupplier({ supplierId: 'sup-1', supplier: 'Other' }, supplier)).toBe(true);
    expect(stockBatchMatchesSupplier({ supplierId: null, supplier: 'Acme' }, supplier)).toBe(true);
    expect(stockBatchMatchesSupplier({ supplierId: 'sup-2', supplier: 'Acme' }, supplier)).toBe(false);
    expect(stockBatchMatchesSupplier({ supplierId: null, supplier: 'Acme Trading' }, supplier)).toBe(false);
  });

  it('marks cancelled receipts before void, and void only when every bill is void', () => {
    expect(
      receiptStatus({ cancelled: true, liveCount: 1, voidCount: 0, liveTotal: 10, paid: 0 }),
    ).toBe('Cancelled');
    expect(
      receiptStatus({ cancelled: false, liveCount: 0, voidCount: 2, liveTotal: 0, paid: 0 }),
    ).toBe('Void');
    expect(
      receiptStatus({ cancelled: false, liveCount: 1, voidCount: 1, liveTotal: 25.5, paid: 10 }),
    ).toBe('Open');
    expect(
      receiptStatus({ cancelled: false, liveCount: 1, voidCount: 0, liveTotal: 10, paid: 10 }),
    ).toBe('Paid');
    expect(
      receiptStatus({ cancelled: false, liveCount: 0, voidCount: 0, liveTotal: 0, paid: 0 }),
    ).toBe('Received');
  });

  it('computes open payable in fils and ignores voided payments', () => {
    const fils = openPayableFils([
      {
        total: 10.1,
        payments: [
          { amount: 0.1, voidedAt: null },
          { amount: 5, voidedAt: new Date() },
        ],
      },
    ]);
    expect(fils).toBe(1000);
  });

  it('uses cheque status unless the payment itself is void', () => {
    expect(paymentStatus({ voided: true, chequeStatus: 'CLEARED' })).toBe('Void');
    expect(paymentStatus({ voided: false, chequeStatus: 'PENDING' })).toBe('Pending');
    expect(paymentStatus({ voided: false, chequeStatus: 'CLEARED' })).toBe('Cleared');
    expect(paymentStatus({ voided: false, chequeStatus: 'BOUNCED' })).toBe('Bounced');
    expect(paymentStatus({ voided: false, chequeStatus: null })).toBe('Cash');
    expect(paymentStatus({ voided: false, chequeStatus: 'DEPOSIT' })).toBe('Deposit');
  });

  it('rejects a from date after to, ignores dates for all time, and treats a negative offset as zero', () => {
    expect(historyRange({ all: false, from: '2026-02-02', to: '2026-02-01', today: '2026-03-01' })).toEqual({
      ok: false,
      error: 'The from date is after the to date.',
    });
    expect(historyRange({ all: true, from: '2020-01-01', to: '2020-01-02', today: '2026-03-01' })).toEqual({
      ok: true,
      from: null,
      to: null,
    });
    expect(historyRange({ all: false, from: null, to: null, today: '2026-03-15' })).toEqual({
      ok: true,
      from: '2025-03-15',
      to: '2026-03-15',
    });
    expect(historyOffset('-4')).toBe(0);
    expect(historyType('cheque')).toEqual({ ok: false, error: 'Unknown history type.' });
  });
});

describe('supplier history rows', () => {
  it('opens an orphan bill on pay-bill and pays only an open receipt', () => {
    const orphan = presentHistoryRow({
      type: 'receipt',
      id: 'bill:bill-1',
      occurred_on: '2026-01-02',
      reference: 'R-9',
      detail: 'INV-9',
      cancelled: false,
      live_count: 1,
      void_count: 0,
      live_total: 40,
      paid: 0,
      cost_total: 40,
      amount: null,
      cheque_status: null,
      payment_void: false,
      transit_status: null,
    });
    expect(orphan.href).toBe('/accounting/pay-bill?receipt=R-9');
    expect(orphan.payHref).toBe('/accounting/pay-bill?receipt=R-9');
    expect(orphan.type).toBe('receipt');

    const received = presentHistoryRow({
      type: 'receipt',
      id: 'receipt:R-1',
      occurred_on: '2026-01-02',
      reference: 'R-1',
      detail: '',
      cancelled: false,
      live_count: 0,
      void_count: 0,
      live_total: 0,
      paid: 0,
      cost_total: 12,
      amount: null,
      cheque_status: null,
      payment_void: false,
      transit_status: null,
    });
    expect(received.status).toBe('Received');
    expect(received.payHref).toBeNull();
    expect(received.href).toBe('/stock/goods-receipt/receive?edit=R-1');
    expect(received.amount).toBe(12);
  });

  it('leaves subcontract amount empty and opens the delivery note', () => {
    const row = presentHistoryRow({
      type: 'subcontract',
      id: 'dn-1',
      occurred_on: '2026-01-02',
      reference: '44',
      detail: '',
      cancelled: false,
      live_count: 0,
      void_count: 0,
      live_total: null,
      paid: null,
      cost_total: null,
      amount: null,
      cheque_status: null,
      payment_void: false,
      transit_status: 'ON_TRANSIT',
    });
    expect(row.amount).toBeNull();
    expect(row.status).toBe('On transit');
    expect(row.href).toBe('/stock/dispatch/delivery-note?deliveryNoteId=dn-1');
  });
});

describe('supplier files and delete', () => {
  it('rejects more than 10 files before upload', () => {
    expect(supplierUploadCountError(EXTRA_FILE_MAX_COUNT, EXTRA_FILE_MAX_COUNT)).toBeNull();
    expect(supplierUploadCountError(EXTRA_FILE_MAX_COUNT + 1, EXTRA_FILE_MAX_COUNT)).toBe(
      'Upload at most 10 files at once',
    );
    expect(supplierUploadCountError(0, EXTRA_FILE_MAX_COUNT)).toBe('Choose at least one file');
  });

  it('deactivates when a dedicated ledger exists and deletes when nothing is linked', () => {
    const linked = supplierDeleteDecision({
      source: 'LOCAL',
      batchCount: 0,
      orderCount: 0,
      billCount: 0,
      ledgerCount: 1,
      journalLineCount: 0,
      deliveryNoteCount: 0,
    });
    expect(linked.canHardDelete).toBe(false);
    expect(linked.canDeactivate).toBe(true);
    expect(linked.linkedBatchesCount).toBe(0);
    expect(linked.message).toContain('payable ledger');

    const clear = supplierDeleteDecision({
      source: 'LOCAL',
      batchCount: 0,
      orderCount: 0,
      billCount: 0,
      ledgerCount: 0,
      journalLineCount: 0,
      deliveryNoteCount: 0,
    });
    expect(clear.canHardDelete).toBe(true);
    expect(clear.canDeactivate).toBe(false);
  });
});
