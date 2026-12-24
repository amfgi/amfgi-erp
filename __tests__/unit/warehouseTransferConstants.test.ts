import {
  isSubcontractWarehouseTransfer,
  parseWarehouseTransferNumber,
  SUBCONTRACT_ISSUE_REFERENCE_TYPE,
  SUBCONTRACT_RECEIVE_REFERENCE_TYPE,
  WAREHOUSE_TRANSFER_REFERENCE_TYPE,
  warehouseTransferNumber,
  warehouseTransferReceiptNumber,
} from '@/lib/stock/warehouseTransferConstants';

import { fitColumnWidth } from '@/lib/stock/lineGridAutoFit';

describe('warehouseTransferConstants', () => {
  it('detects subcontract warehouse transfers', () => {
    expect(isSubcontractWarehouseTransfer(SUBCONTRACT_ISSUE_REFERENCE_TYPE)).toBe(true);
    expect(isSubcontractWarehouseTransfer(SUBCONTRACT_RECEIVE_REFERENCE_TYPE)).toBe(true);
    expect(isSubcontractWarehouseTransfer(WAREHOUSE_TRANSFER_REFERENCE_TYPE)).toBe(false);
    expect(isSubcontractWarehouseTransfer(null)).toBe(false);
  });

  it('does not assign receipt numbers for subcontract transfers', () => {
    expect(
      warehouseTransferReceiptNumber(SUBCONTRACT_ISSUE_REFERENCE_TYPE, 'txn-abcdef12')
    ).toBeUndefined();
    expect(
      warehouseTransferReceiptNumber(SUBCONTRACT_RECEIVE_REFERENCE_TYPE, 'txn-abcdef12')
    ).toBeUndefined();
  });

  it('assigns WH-XFER receipt numbers for manual warehouse transfers', () => {
    expect(warehouseTransferReceiptNumber(WAREHOUSE_TRANSFER_REFERENCE_TYPE, 'txn-abcdef12')).toBe(
      'WH-XFER-ABCDEF12'
    );
  });

  it('reads the shown transfer number back from a search', () => {
    expect(warehouseTransferNumber(7)).toBe('WT-0007');
    expect(warehouseTransferNumber(12345)).toBe('WT-12345');
    for (const text of ['WT-0007', 'wt7', '7', ' wt 0007 ']) expect(parseWarehouseTransferNumber(text)).toBe(7);
    for (const text of ['', 'WT-', 'steel 7', '7mm']) expect(parseWarehouseTransferNumber(text)).toBeNull();
  });

  it('fits a column to its longest value, within its limits', () => {
    const fit = (texts: string[]) =>
      fitColumnWidth(texts, (text) => text.length * 10, { minWidth: 100, maxWidth: 200, padding: 20 });
    expect(fit([])).toBe(100);
    expect(fit(['short'])).toBe(100);
    expect(fit(['short', 'twelve chars'])).toBe(140);
    expect(fit(['x'.repeat(50)])).toBe(200);
  });
});
