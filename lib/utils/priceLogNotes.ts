export const RECEIPT_PRICE_LOG_NOTE_PREFIX = 'Updated via goods receipt: ';

export function buildReceiptPriceLogNote(receiptNumber: string) {
  return `${RECEIPT_PRICE_LOG_NOTE_PREFIX}${receiptNumber}`;
}

/** Receipt number is the full remainder of the note, including spaces. `N/A` is not a receipt. */
export function receiptNumberFromPriceLogNote(notes?: string | null): string | null {
  if (!notes?.startsWith(RECEIPT_PRICE_LOG_NOTE_PREFIX)) return null;
  const receiptNumber = notes.slice(RECEIPT_PRICE_LOG_NOTE_PREFIX.length).trim();
  if (!receiptNumber || receiptNumber === 'N/A') return null;
  return receiptNumber;
}
