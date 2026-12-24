export const WAREHOUSE_TRANSFER_REFERENCE_TYPE = 'warehouse_transfer';
export const SUBCONTRACT_ISSUE_REFERENCE_TYPE = 'subcontract_issue';
export const SUBCONTRACT_RECEIVE_REFERENCE_TYPE = 'subcontract_receive';

/** Subcontract send/receive moves stock between warehouses — not a supplier purchase receipt. */
export function isSubcontractWarehouseTransfer(referenceType?: string | null): boolean {
  return (
    referenceType === SUBCONTRACT_ISSUE_REFERENCE_TYPE ||
    referenceType === SUBCONTRACT_RECEIVE_REFERENCE_TYPE
  );
}

export function warehouseTransferReceiptNumber(
  referenceType: string,
  transferOutTransactionId: string
): string | undefined {
  if (isSubcontractWarehouseTransfer(referenceType)) return undefined;
  return `${WAREHOUSE_TRANSFER_RECEIPT_PREFIX}${transferOutTransactionId.slice(-8).toUpperCase()}`;
}

export function warehouseTransferNumber(number: number): string {
  return `WT-${String(number).padStart(4, '0')}`;
}

/** The number typed in a search: "WT-0012", "wt12" and "12" all mean 12. */
export function parseWarehouseTransferNumber(search: string): number | null {
  const match = /^(?:wt[-\s]*)?0*(\d{1,9})$/i.exec(search.trim());
  return match ? Number(match[1]) : null;
}

export const WAREHOUSE_TRANSFER_RECEIPT_PREFIX = 'WH-XFER-';

export function isWarehouseTransferReceiptNumber(receiptNumber: string): boolean {
  return receiptNumber.startsWith(WAREHOUSE_TRANSFER_RECEIPT_PREFIX);
}

export const WAREHOUSE_TRANSFER_RECEIPT_LOCKED =
  'This stock came from a warehouse transfer. Open the transfer from Stock > Warehouse transfers to change it.';
