/**
 * One rule for whether a journal entry can be changed. The API and the journal screen both use it.
 * A future period lock belongs here too, so every edit path picks it up at once.
 */
export type JournalEditabilityEntry = {
  status: 'DRAFT' | 'SAVED';
  idempotencyKey: string | null;
  reversedFromId: string | null;
  reversedById: string | null;
};

/**
 * Invoices, bills, payments, cheques and dispatches post with a `source:id` key, such as `supplier-bill:<id>`.
 * Manual journals use a plain UUID, so a colon marks a system entry.
 */
export function isSystemJournal(entry: Pick<JournalEditabilityEntry, 'idempotencyKey'>): boolean {
  return Boolean(entry.idempotencyKey && entry.idempotencyKey.includes(':'));
}

/** The part of the key before the colon, and the document it stands for. The first matching prefix wins. */
const SYSTEM_SOURCES: Array<[prefix: string, label: string]> = [
  ['sales-invoice-receipt', 'customer payment'],
  ['sales-invoice', 'sales invoice'],
  ['supplier-payment', 'supplier payment'],
  ['supplier-cheque', 'supplier cheque'],
  ['supplier-receipt', 'goods receipt'],
  ['supplier-bill', 'supplier bill'],
  ['customer-cheque', 'customer cheque'],
  ['petty-cash-deposit', 'petty cash deposit'],
  ['dispatch-cogs', 'dispatch'],
  ['opening-stock', 'opening stock'],
  ['material-opening', 'material opening stock'],
  ['material-import-opening', 'material opening stock'],
  ['material-removed', 'deleted material'],
  ['material-inventory-move', 'inventory account change'],
  ['stock-adjustment', 'stock adjustment'],
  ['production-stock', 'production'],
  ['supplier-return', 'receipt adjustment'],
];

/** What posted a system entry, such as "supplier bill". Null for a manual journal. */
export function systemJournalSource(entry: Pick<JournalEditabilityEntry, 'idempotencyKey'>): string | null {
  if (!isSystemJournal(entry)) return null;
  const key = entry.idempotencyKey ?? '';
  return SYSTEM_SOURCES.find(([prefix]) => key.startsWith(prefix))?.[1] ?? 'another document';
}

/** Null when the entry can be reversed from the Journal page, otherwise the reason it cannot. */
export function journalReverseBlockReason(entry: Pick<JournalEditabilityEntry, 'idempotencyKey' | 'reversedById'>): string | null {
  // Reversing only the entry would leave the bill, invoice or payment open while the ledger says otherwise.
  if (isSystemJournal(entry)) {
    return 'This entry was posted from another document. Cancel or void that document, and its entry is reversed too.';
  }
  if (entry.reversedById) return 'That entry has already been reversed.';
  return null;
}

/** Null when the entry can be edited, otherwise the reason it cannot. */
export function journalEditBlockReason(entry: JournalEditabilityEntry): string | null {
  if (entry.status === 'DRAFT') return null;
  if (isSystemJournal(entry)) {
    return 'This entry was posted from an invoice, bill, payment, cheque or dispatch. Change it there.';
  }
  if (entry.reversedById) return 'This entry has been reversed, so it cannot be edited.';
  if (entry.reversedFromId) return 'This entry reverses another entry, so it cannot be edited.';
  // Period lock goes here: block when the entry date falls on or before the company's lock date.
  return null;
}
