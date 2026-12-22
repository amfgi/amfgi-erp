import type { PaymentMethod } from '@/lib/accounting/paymentMethod';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { receiptJournalLines } from '@/lib/sales/invoicePosting';
import type { JournalLineInput } from '@/lib/accounting/posting';

export class BatchPaymentError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'BatchPaymentError';
    this.status = status;
  }
}

export function requireBatchKey(raw: string): string {
  const key = raw.trim();
  if (!key) throw new BatchPaymentError('Save the payment again.');
  return key;
}

/** One id is posted once, in a stable order for locks. */
export function dedupeDocumentIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  unique.sort();
  if (unique.length < 2) throw new BatchPaymentError('Select at least two documents.');
  return unique;
}

export function assertDocumentsOpen(amounts: number[]) {
  if (amounts.some((amount) => amount <= 0)) {
    throw new BatchPaymentError('One of these documents is no longer open.');
  }
}

export function assertOneParty(partyIds: string[], kind: 'customer' | 'supplier') {
  if (new Set(partyIds).size !== 1) {
    throw new BatchPaymentError(
      kind === 'customer' ? 'Select invoices for one customer.' : 'Select bills for one supplier.',
    );
  }
}

/** Empty stored set means this key has not been posted. The same set is a retry. A different set is refused. */
export function batchReplay(storedIds: string[] | null, requestedIds: string[]): 'post' | 'replay' {
  if (!storedIds || storedIds.length === 0) return 'post';
  const stored = [...new Set(storedIds)].sort();
  const requested = [...requestedIds].sort();
  const same = stored.length === requested.length && stored.every((id, index) => id === requested[index]);
  if (same) return 'replay';
  throw new BatchPaymentError('This payment was already used for different documents.');
}

export function sumFils(amounts: number[]): number {
  return amounts.reduce((sum, amount) => sum + amount, 0);
}

export function chequeDocumentLabel(numbers: string[]): string {
  return [...new Set(numbers.map((number) => number.trim()).filter(Boolean))].sort().join(', ');
}

/** The credit check for one invoice. Other receipts in the batch are not included. */
export function creditCheckJournalIds(issueJournalId: string, receiptJournalId: string): string[] {
  return [issueJournalId, receiptJournalId];
}

/** A receipt that already has a bill is only paid. A receipt without a bill is billed, then paid. */
export function supplierDocumentSteps(hasBill: boolean): Array<'bill' | 'payment'> {
  return hasBill ? ['payment'] : ['bill', 'payment'];
}

export function customerSliceJournal(input: {
  openFils: number;
  paymentAccountId: string;
  receivableAccountId: string;
  memo: string;
  partyName: string;
}): JournalLineInput[] {
  return receiptJournalLines({
    totalFils: input.openFils,
    paymentAccountId: input.paymentAccountId,
    receivableAccountId: input.receivableAccountId,
    memo: input.memo,
    partyName: input.partyName,
  });
}

export function supplierSliceJournal(input: {
  openFils: number;
  payableAccountId: string;
  creditAccountId: string;
  memo: string;
  partyName: string | null;
}): JournalLineInput[] {
  const amount = filsToDecimalString(input.openFils);
  return [
    { accountId: input.payableAccountId, debit: amount, credit: '', memo: input.memo, partyName: input.partyName },
    { accountId: input.creditAccountId, debit: '', credit: amount, memo: input.memo, partyName: input.partyName },
  ];
}

export type ChequeBatchStatus = 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED';

/** Cash and a deposit stay on one document. A cheque batch closes every slice, and a cleared cheque cannot be voided. */
export function voidBatchDecision(input: {
  method: PaymentMethod;
  chequeStatus: ChequeBatchStatus | null;
  liveSliceCount: number;
}): 'single' | 'refuse' | 'reverse-all' | 'mark-cheque' {
  if (input.method !== 'CHEQUE' || !input.chequeStatus) return 'single';
  if (input.chequeStatus === 'CLEARED') return 'refuse';
  if (input.liveSliceCount === 0) return 'mark-cheque';
  return 'reverse-all';
}
