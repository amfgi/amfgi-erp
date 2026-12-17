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
