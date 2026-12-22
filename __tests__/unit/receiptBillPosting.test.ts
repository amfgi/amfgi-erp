import { prepareJournalLines } from '@/lib/accounting/posting';
import { receiptBillJournalLines } from '@/lib/accounting/supplierPayables';

describe('receipt bill posting', () => {
  it('debits Inventory and VAT and credits the supplier', () => {
    const lines = receiptBillJournalLines({
      inventory: [
        { accountId: 'inventory', materialId: 'resin', fils: 10000 },
      ],
      vatAccountId: 'vat',
      taxFils: 500,
      billedNotReceivedAccountId: null,
      prepaidDebitFils: 0,
      prepaidCreditFils: 0,
      receivedNotBilledAccountId: null,
      unbilledDebitFils: 0,
      unbilledCreditFils: 0,
      payableAccountId: 'payable',
      totalFils: 10500,
      memo: 'GR-1',
      partyName: 'Supplier',
    });
    const prepared = prepareJournalLines(lines);
    if (!prepared.ok) throw new Error(prepared.error);
    expect(prepared.lines.find((line) => line.accountId === 'inventory')?.debitFils).toBe(10000);
    expect(prepared.lines.find((line) => line.accountId === 'inventory')?.creditFils).toBe(0);
    expect(prepared.lines.find((line) => line.accountId === 'vat')?.debitFils).toBe(500);
    expect(prepared.lines.find((line) => line.accountId === 'vat')?.creditFils).toBe(0);
    expect(prepared.lines.find((line) => line.accountId === 'payable')?.creditFils).toBe(10500);
  });
});
