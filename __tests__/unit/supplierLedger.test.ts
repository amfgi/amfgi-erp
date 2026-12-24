import { journalReverseBlockReason } from '@/lib/accounting/journalEditability';
import { presentHistoryRow } from '@/lib/suppliers/loadSupplierHistory';
import { splitSupplierPayable } from '@/lib/suppliers/supplierLedger';

const bill = (payableAccountId: string, total: number, paid = 0) => ({
  payableAccountId,
  total,
  payments: paid > 0 ? [{ amount: paid, voidedAt: null }] : [],
});

describe('supplier payable', () => {
  it('equals the ledger balance when the ledger is only theirs', () => {
    // Bill 1000, paid 400 on Pay bill, 150 paid by a manual journal.
    expect(splitSupplierPayable({
      scope: { ownIds: ['a'], sharedIds: [] },
      ownLedgerFils: 45000,
      sharedManualFils: 0,
      openBills: [bill('a', 1000, 400)],
    })).toEqual({ payableFils: 45000, unpaidBillsFils: 60000, otherEntriesFils: -15000 });
  });

  it('counts a manual entry with no bill at all', () => {
    expect(splitSupplierPayable({
      scope: { ownIds: ['a'], sharedIds: [] },
      ownLedgerFils: 50000,
      sharedManualFils: 0,
      openBills: [],
    })).toEqual({ payableFils: 50000, unpaidBillsFils: 0, otherEntriesFils: 50000 });
  });

  it('uses their bills and named manual lines on a shared ledger', () => {
    expect(splitSupplierPayable({
      scope: { ownIds: ['a'], sharedIds: ['s'] },
      ownLedgerFils: 10000,
      sharedManualFils: -2500,
      openBills: [bill('a', 100), bill('s', 300)],
    })).toEqual({ payableFils: 37500, unpaidBillsFils: 40000, otherEntriesFils: -2500 });
  });
});

describe('manual journal rows in supplier history', () => {
  const raw = {
    type: 'journal', id: 'entry-1:line-1', occurred_on: '2026-12-20', reference: '12', detail: '', cancelled: false,
    live_count: 0, void_count: 0, live_total: null, paid: null, cost_total: null, amount: '-150.00',
    cheque_status: null, payment_void: false, transit_status: null,
  };

  it('shows the side as the status and opens the journal', () => {
    const debit = presentHistoryRow(raw);
    expect(debit).toMatchObject({ reference: 'Journal 12', amount: 150, status: 'Manual debit', href: '/accounting/journal?id=entry-1' });
    expect(presentHistoryRow({ ...raw, amount: '150.00' }).status).toBe('Manual credit');
  });
});

describe('reversing from the Journal page', () => {
  it('is only for manual entries that are not reversed yet', () => {
    expect(journalReverseBlockReason({ idempotencyKey: 'plain-uuid', reversedById: null })).toBeNull();
    expect(journalReverseBlockReason({ idempotencyKey: 'supplier-payment:x', reversedById: null })).toMatch(/Cancel or void/);
    expect(journalReverseBlockReason({ idempotencyKey: 'plain-uuid', reversedById: 'r' })).toMatch(/already been reversed/);
  });
});
