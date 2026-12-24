import { formatMoney } from '@/lib/accounting/rules';

/** One piece of a ledger memo. A piece with an address opens the invoice or bill it names. */
export type MemoPart = { text: string; href?: string };

type MemoPiece = MemoPart | string | null | undefined | false;

export type MemoParty = string | null | undefined;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A date-only value as "20 Dec 2026", so day and month cannot be mixed up inside a sentence. */
export function memoDate(value: Date): string {
  return `${value.getUTCDate()} ${MONTHS[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
}

/** Joins the pieces with a space and leaves out the empty ones. Text next to text becomes one part. */
export function memoParts(...pieces: MemoPiece[]): MemoPart[] {
  const parts: MemoPart[] = [];
  for (const piece of pieces) {
    const part = typeof piece === 'string' ? { text: piece } : piece;
    if (!part || !part.text) continue;
    const last = parts[parts.length - 1];
    // A comma or a bracket after a link stays against it.
    const space = last && !/^[,:)]/.test(part.text) ? ' ' : '';
    if (part.href) {
      if (space && last) {
        if (last.href) parts.push({ text: space });
        else last.text += space;
      }
      parts.push({ ...part });
    } else if (last && !last.href) {
      last.text += space + part.text;
    } else {
      parts.push({ text: space + part.text });
    }
  }
  return parts;
}

/** The memo as plain text, for exports and tooltips. */
export function memoText(parts: ReadonlyArray<MemoPart>): string {
  return parts.map((part) => part.text).join('');
}

export type MemoDocument = {
  number: string;
  href?: string;
  /** The number on the supplier's own invoice. */
  supplierInvoiceNumber?: string | null;
};

function documentPieces(word: string, documents: ReadonlyArray<MemoDocument>): MemoPiece[] {
  return [
    documents.length > 1 ? `${word}s` : word,
    ...documents.flatMap((document, index): MemoPiece[] => [
      index > 0 && ',',
      { text: document.number, href: document.href },
      document.supplierInvoiceNumber && `(supplier invoice ${document.supplierInvoiceNumber})`,
    ]),
  ];
}

const party = (word: string, name: MemoParty) => name && `${word} ${name}`;
const on = (date: Date) => `on ${memoDate(date)}`;

export function invoiceMemo(input: { invoice: MemoDocument; customer: MemoParty; date: Date }): MemoPart[] {
  return memoParts('Invoice', { text: input.invoice.number, href: input.invoice.href }, 'issued', party('to', input.customer), on(input.date));
}

export function billMemo(input: { bill: MemoDocument; supplier: MemoParty; date: Date }): MemoPart[] {
  return memoParts('Bill', ...documentPieces('', [input.bill]), party('from', input.supplier), on(input.date));
}

export type MemoPayment = {
  method: 'CASH' | 'DEPOSIT' | 'CHEQUE' | null;
  /** The petty cash or bank account the money went into or came out of. */
  account: string | null | undefined;
  cheque: { number: string; date: Date } | null;
  party: MemoParty;
  documents: ReadonlyArray<MemoDocument>;
  date: Date;
};

const METHOD_WORDS = { CASH: 'in cash', DEPOSIT: 'by bank transfer' } as const;

function methodWords(payment: MemoPayment): string | null {
  if (payment.cheque) return `by cheque ${payment.cheque.number} (cheque date ${memoDate(payment.cheque.date)})`;
  if (payment.method === 'CHEQUE') return 'by cheque';
  return payment.method && METHOD_WORDS[payment.method];
}

export function customerPaymentMemo(payment: MemoPayment): MemoPart[] {
  return memoParts(
    'Payment received',
    methodWords(payment),
    payment.method !== 'CHEQUE' && party('into', payment.account),
    party('from', payment.party),
    'for',
    ...documentPieces('invoice', payment.documents),
    on(payment.date),
  );
}

export function supplierPaymentMemo(payment: MemoPayment): MemoPart[] {
  return memoParts(
    'Payment made',
    methodWords(payment),
    party('from', payment.account),
    party('to', payment.party),
    'for',
    ...documentPieces('bill', payment.documents),
    on(payment.date),
  );
}

export type MemoClearedCheque = {
  number: string;
  party: MemoParty;
  bank: string | null | undefined;
  documents: ReadonlyArray<MemoDocument>;
  date: Date;
};

export function customerChequeClearedMemo(cheque: MemoClearedCheque): MemoPart[] {
  return memoParts(
    `Cheque ${cheque.number}`,
    party('from', cheque.party),
    'cleared',
    party('into', cheque.bank),
    'for',
    ...documentPieces('invoice', cheque.documents),
    on(cheque.date),
  );
}

export function supplierChequeClearedMemo(cheque: MemoClearedCheque): MemoPart[] {
  return memoParts(
    `Cheque ${cheque.number}`,
    party('to', cheque.party),
    'cleared',
    party('from', cheque.bank),
    'for',
    ...documentPieces('bill', cheque.documents),
    on(cheque.date),
  );
}

export function depositMemo(input: {
  bank: string;
  customer: MemoParty;
  invoices: ReadonlyArray<MemoDocument>;
  /** Petty cash added to round the deposit, or held back when negative. */
  adjustmentFils: number;
  date: Date;
}): MemoPart[] {
  return memoParts(
    `Petty cash deposited to ${input.bank} ${on(input.date)},`,
    'received',
    party('from', input.customer),
    'for',
    ...documentPieces('invoice', input.invoices),
    input.adjustmentFils > 0 && `, with ${formatMoney(input.adjustmentFils)} adjustment added from petty cash`,
    input.adjustmentFils < 0 && `, with ${formatMoney(-input.adjustmentFils)} adjustment kept in petty cash`,
  );
}

/** Stock and other entries: what happened, the material when it is known, the document it belongs to, and the day. */
export function stockMemo(input: {
  what: string;
  material?: string | null;
  document?: { word: string; document: MemoDocument } | null;
  party?: MemoParty;
  date: Date;
}): MemoPart[] {
  return memoParts(
    input.material ? `${input.what}: ${input.material}` : input.what,
    ...(input.document ? ['for', ...documentPieces(input.document.word, [input.document.document])] : []),
    party('from', input.party),
    on(input.date),
  );
}

/** An entry that undoes another one says so first, then repeats what it undid. */
export function reversalMemo(kind: 'CANCELLED' | 'BOUNCED', date: Date, original: MemoPart[]): MemoPart[] {
  const [first, ...rest] = original;
  // The rest already carries its own spaces, so only the first piece is joined to the new start.
  return [...memoParts(`${kind === 'BOUNCED' ? 'Cheque bounced' : 'Cancelled'} ${on(date)}:`, first), ...rest];
}
