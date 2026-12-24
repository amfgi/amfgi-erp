import type { Prisma, PrismaClient } from '@prisma/client';

import { isSystemJournal } from '@/lib/accounting/journalEditability';
import {
  billMemo,
  customerChequeClearedMemo,
  customerPaymentMemo,
  depositMemo,
  invoiceMemo,
  reversalMemo,
  stockMemo,
  supplierChequeClearedMemo,
  supplierPaymentMemo,
  type MemoDocument,
  type MemoPart,
} from '@/lib/accounting/ledgerMemo';

type Db = PrismaClient | Prisma.TransactionClient;

export type MemoLine = {
  accountId: string;
  debit: Prisma.Decimal;
  memo: string | null;
  partyName: string | null;
  materialId: string | null;
};

export type MemoEntry = {
  id: string;
  idempotencyKey: string | null;
  entryDate: Date;
  reversedFromId: string | null;
  lines: MemoLine[];
};

const entrySelect = {
  id: true,
  idempotencyKey: true,
  entryDate: true,
  reversedFromId: true,
  lines: { select: { accountId: true, debit: true, memo: true, partyName: true, materialId: true } },
} as const;

export type LedgerDescription = {
  /** Who the document is with, by the name they have now. Null where there is nobody, such as stock. */
  party: string | null;
  memo: (materialId: string | null) => MemoPart[];
};

/** Postgres takes a limited number of values in one query, and a busy ledger can have more entries than that. */
const CHUNK = 5000;

async function inChunks<T>(ids: Iterable<string | null | undefined>, load: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  const rows: T[] = [];
  for (let at = 0; at < unique.length; at += CHUNK) rows.push(...await load(unique.slice(at, at + CHUNK)));
  return rows;
}

/** `customer-cheque-clear:abc:r1` is the second clear of cheque abc. */
function splitKey(key: string | null): { source: string; id: string } {
  const text = key ?? '';
  const colon = text.indexOf(':');
  if (colon < 0) return { source: '', id: '' };
  return { source: text.slice(0, colon), id: text.slice(colon + 1).replace(/:r\d+$/, '') };
}

const INVOICE_CORRECTED = 'sales-invoice-correct';
const INVOICE_STOCK_MEMO = /^Invoice (.+)$/;

const STOCK_WORDS: Record<string, string> = {
  'dispatch-cogs': 'Stock issued',
  'dispatch-cogs-return': 'Stock returned',
  'stock-adjustment': 'Stock adjustment',
  'production-stock': 'Production',
  'opening-stock': 'Opening stock',
  'material-opening': 'Opening stock',
  'material-import-opening': 'Opening stock',
  'material-inventory-move': 'Inventory account changed',
};

/**
 * What the Memo column says for each entry: how it was paid, who it was with, which invoice or bill it was for and
 * when. It is read from the documents behind the entry, so older entries and renamed customers read right too.
 * An entry that is missing from the result, such as a manual journal, keeps the memo typed on its lines.
 */
export async function loadLedgerMemos(
  db: Db,
  input: { companyId: string; entries: MemoEntry[]; paths: ReadonlyMap<string, string>; canOpenInvoices: boolean },
): Promise<Map<string, LedgerDescription>> {
  const { companyId, paths } = input;
  const system = input.entries.filter((entry) => isSystemJournal(entry));
  const known = new Map(system.map((entry) => [entry.id, entry]));
  const loadEntries = async (ids: Iterable<string | null>) => {
    const missing = [...ids].filter((id) => id && !known.has(id));
    const rows = await inChunks(missing, (chunk) => db.journalEntry.findMany({ where: { companyId, id: { in: chunk } }, select: entrySelect }));
    for (const row of rows) known.set(row.id, row);
  };
  await loadEntries(system.map((entry) => entry.reversedFromId));
  const rootOf = (entry: MemoEntry) => (entry.reversedFromId && known.get(entry.reversedFromId)) || entry;
  const roots = [...new Map(system.map((entry) => [rootOf(entry).id, rootOf(entry)])).values()];

  // A corrected invoice points at the entry it replaced, back to the one that first issued it.
  const correctedFrom = (entry: MemoEntry) => {
    const key = splitKey(entry.idempotencyKey);
    return key.source === INVOICE_CORRECTED ? key.id : null;
  };
  let frontier = roots;
  while (frontier.length > 0) {
    const olderIds = frontier.map(correctedFrom).filter((id): id is string => Boolean(id));
    await loadEntries(olderIds);
    frontier = olderIds.flatMap((id) => known.get(id) ?? []);
  }
  const issuedInvoiceId = (entry: MemoEntry): string | null => {
    let current: MemoEntry | undefined = entry;
    while (current) {
      const olderId = correctedFrom(current);
      if (!olderId) break;
      current = known.get(olderId);
    }
    const key = splitKey(current?.idempotencyKey ?? null);
    return key.source === 'sales-invoice-issue' ? key.id : null;
  };

  const rootIds = roots.map((entry) => entry.id);
  const idsFrom = (...sources: string[]) => roots.flatMap((entry) => {
    const key = splitKey(entry.idempotencyKey);
    return sources.includes(key.source) ? [key.id] : [];
  });
  const invoiceStockNumber = (entry: MemoEntry) =>
    entry.lines.map((line) => line.memo?.match(INVOICE_STOCK_MEMO)?.[1]).find(Boolean) ?? null;
  /** A receipt without a bill is known only by the number the entry was saved with. */
  const receiptNumberOf = (entry: MemoEntry) => entry.lines.find((line) => line.memo)?.memo?.split(' · ')[0] ?? '';

  const [receipts, payments, bills, customerCheques, supplierCheques, deposits] = await Promise.all([
    inChunks(rootIds, (ids) => db.salesInvoiceReceipt.findMany({ where: { companyId, journalEntryId: { in: ids } } })),
    inChunks(rootIds, (ids) => db.supplierPayment.findMany({ where: { companyId, journalEntryId: { in: ids } } })),
    inChunks(rootIds, (ids) => db.supplierBill.findMany({ where: { companyId, journalEntryId: { in: ids } }, select: billSelect })),
    inChunks(idsFrom('customer-cheque-clear'), (ids) => db.customerCheque.findMany({ where: { companyId, id: { in: ids } }, include: { receipt: { select: { batchKey: true } } } })),
    inChunks(idsFrom('supplier-cheque-clear'), (ids) => db.supplierCheque.findMany({ where: { companyId, id: { in: ids } }, include: { payment: { select: { billId: true, batchKey: true } } } })),
    inChunks(rootIds, (ids) => db.pettyCashDeposit.findMany({ where: { companyId, journalEntryId: { in: ids } }, include: { items: { select: { receipt: { select: { invoiceId: true } } } } } })),
  ]);

  // One cheque can pay several documents; the cheque itself is kept on only one of the payments.
  const [customerSlices, supplierSlices] = await Promise.all([
    inChunks([...receipts.map((row) => row.batchKey), ...customerCheques.map((row) => row.receipt?.batchKey)], (keys) =>
      db.salesInvoiceReceipt.findMany({ where: { companyId, batchKey: { in: keys } }, select: { batchKey: true, invoiceId: true, cheque: true } })),
    inChunks([...payments.map((row) => row.batchKey), ...supplierCheques.map((row) => row.payment.batchKey)], (keys) =>
      db.supplierPayment.findMany({ where: { companyId, batchKey: { in: keys } }, select: { batchKey: true, billId: true, cheque: true } })),
  ]);
  const [singleCustomerCheques, singleSupplierCheques] = await Promise.all([
    inChunks(receipts.map((row) => row.id), (ids) => db.customerCheque.findMany({ where: { companyId, receiptId: { in: ids } } })),
    inChunks(payments.map((row) => row.id), (ids) => db.supplierCheque.findMany({ where: { companyId, paymentId: { in: ids } } })),
  ]);

  // Invoices paid before part payments existed have no receipt row, only a payment entry on the invoice.
  const receiptByJournal = new Map(receipts.map((row) => [row.journalEntryId, row]));
  const oldPaymentIds = roots.filter((entry) => splitKey(entry.idempotencyKey).source === 'sales-invoice-receipt' && !receiptByJournal.has(entry.id));
  const [oldPaidInvoices, oldCheques] = await Promise.all([
    inChunks(oldPaymentIds.map((entry) => entry.id), (ids) => db.salesInvoice.findMany({ where: { companyId, paymentJournalEntryId: { in: ids } }, select: { id: true, paymentJournalEntryId: true } })),
    inChunks(oldPaymentIds.map((entry) => splitKey(entry.idempotencyKey).id), (ids) => db.customerCheque.findMany({ where: { companyId, receiptId: null, OR: [{ id: { in: ids } }, { invoiceId: { in: ids } }] } })),
  ]);
  const oldInvoiceByJournal = new Map(oldPaidInvoices.map((row) => [row.paymentJournalEntryId, row.id]));

  const stockSources = roots.filter((entry) => splitKey(entry.idempotencyKey).source === 'dispatch-cogs');
  const materialIds = roots.flatMap((entry) => entry.lines.map((line) => line.materialId));
  const invoiceSelect = { id: true, invoiceNumber: true, journalEntryId: true, customer: { select: { id: true, name: true, receivableLedgers: { select: { id: true } } } } } as const;
  const [invoices, stockInvoices, otherBills, materials] = await Promise.all([
    inChunks([
      ...roots.map(issuedInvoiceId),
      ...receipts.map((row) => row.invoiceId),
      ...customerCheques.map((row) => row.invoiceId),
      ...customerSlices.map((row) => row.invoiceId),
      ...deposits.flatMap((row) => row.items.map((item) => item.receipt.invoiceId)),
      ...oldPaidInvoices.map((row) => row.id),
      ...oldPaymentIds.map((entry) => splitKey(entry.idempotencyKey).id),
    ], (ids) => db.salesInvoice.findMany({ where: { companyId, id: { in: ids } }, select: invoiceSelect })),
    inChunks(stockSources.map(invoiceStockNumber), (numbers) =>
      db.salesInvoice.findMany({ where: { companyId, kind: 'INVOICE', invoiceNumber: { in: numbers } }, select: invoiceSelect })),
    inChunks([
      ...payments.map((row) => row.billId),
      ...supplierCheques.map((row) => row.payment.billId),
      ...supplierSlices.map((row) => row.billId),
    ], (ids) => db.supplierBill.findMany({ where: { companyId, id: { in: ids } }, select: billSelect })),
    inChunks(materialIds, (ids) => db.material.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } })),
  ]);
  const billById = new Map([...bills, ...otherBills].map((row) => [row.id, row]));
  const receiptNumbers = [
    ...[...billById.values()].map((row) => row.receiptNumber),
    ...idsFrom('supplier-return'),
    ...roots.filter((entry) => splitKey(entry.idempotencyKey).source === 'supplier-receipt').map(receiptNumberOf),
  ];
  // The bill page opens from the receipt, so a receipt that was deleted has no page to link to.
  const openReceipts = new Set((await inChunks(receiptNumbers, (numbers) => db.stockBatch.findMany({
    where: { companyId, receiptNumber: { in: numbers } },
    select: { receiptNumber: true },
    distinct: ['receiptNumber'],
  }))).map((row) => row.receiptNumber));

  const invoiceById = new Map(invoices.map((row) => [row.id, row]));
  const stockInvoiceByNumber = new Map(stockInvoices.map((row) => [row.invoiceNumber, row]));
  const billByJournal = new Map(bills.map((row) => [row.journalEntryId, row]));
  const paymentByJournal = new Map(payments.map((row) => [row.journalEntryId, row]));
  const depositByJournal = new Map(deposits.map((row) => [row.journalEntryId, row]));
  const customerChequeById = new Map(customerCheques.map((row) => [row.id, row]));
  const supplierChequeById = new Map(supplierCheques.map((row) => [row.id, row]));
  const chequeByReceipt = new Map(singleCustomerCheques.map((row) => [row.receiptId, row]));
  const chequeByPayment = new Map(singleSupplierCheques.map((row) => [row.paymentId, row]));
  const materialName = new Map(materials.map((row) => [row.id, row.name]));
  const customerBatches = groupByBatch(customerSlices);
  const supplierBatches = groupByBatch(supplierSlices);

  const invoiceDocument = (invoice: { id: string; invoiceNumber: string }): MemoDocument => ({
    number: invoice.invoiceNumber,
    href: input.canOpenInvoices ? `/sales/invoices/form?id=${encodeURIComponent(invoice.id)}` : undefined,
  });
  const receiptDocument = (receiptNumber: string, supplierInvoiceNumber?: string | null): MemoDocument => ({
    number: receiptNumber,
    href: openReceipts.has(receiptNumber) ? `/accounting/pay-bill?receipt=${encodeURIComponent(receiptNumber)}` : undefined,
    supplierInvoiceNumber,
  });
  const invoiceDocuments = (ids: string[]) =>
    [...new Set(ids)].flatMap((id) => invoiceById.get(id) ?? []).map(invoiceDocument).sort(byNumber);
  const billDocuments = (ids: string[]) =>
    [...new Set(ids)].flatMap((id) => billById.get(id) ?? []).map((bill) => receiptDocument(bill.receiptNumber, bill.supplierInvoiceNumber)).sort(byNumber);
  const accountOn = (entry: MemoEntry, side: 'debit' | 'credit') => {
    const line = entry.lines.find((row) => row.debit.isZero() === (side === 'credit'));
    return line && paths.get(line.accountId);
  };
  const savedParty = (entry: MemoEntry) => entry.lines.find((line) => line.partyName)?.partyName ?? null;

  type Description = LedgerDescription & { bounced?: boolean };

  function describe(entry: MemoEntry): Description | null {
    const { source, id } = splitKey(entry.idempotencyKey);
    const date = entry.entryDate;
    const fixed = (party: string | null | undefined, parts: MemoPart[], bounced = false): Description => ({ party: party ?? null, memo: () => parts, bounced });

    const invoice = invoiceById.get(issuedInvoiceId(entry) ?? '');
    if (invoice) {
      // A correction can move the invoice to another customer; the entry it replaced keeps the one it was posted to.
      // Its own ledger tells that it was this customer all along, so a rename still follows.
      const own = new Set(invoice.customer.receivableLedgers.map((ledger) => ledger.id));
      const theirs = invoice.journalEntryId === entry.id || entry.lines.some((line) => own.has(line.accountId));
      const customer = theirs ? invoice.customer.name : savedParty(entry) ?? invoice.customer.name;
      return fixed(customer, invoiceMemo({ invoice: invoiceDocument(invoice), customer, date }));
    }

    const receipt = receiptByJournal.get(entry.id);
    if (receipt) {
      const cheque = chequeByReceipt.get(receipt.id) ?? customerBatches.get(receipt.batchKey ?? '')?.find((slice) => slice.cheque)?.cheque;
      const party = invoiceById.get(receipt.invoiceId)?.customer.name;
      return fixed(party, customerPaymentMemo({
        method: receipt.method,
        account: receipt.cashAccountId && paths.get(receipt.cashAccountId),
        cheque: cheque ? { number: cheque.chequeNumber, date: cheque.chequeDate } : null,
        party,
        documents: invoiceDocuments([receipt.invoiceId]),
        date,
      }), cheque?.status === 'BOUNCED');
    }
    if (source === 'sales-invoice-receipt') {
      const cheque = oldCheques.find((row) => row.id === id)
        ?? oldCheques.find((row) => row.invoiceId === id);
      const paid = invoiceById.get(oldInvoiceByJournal.get(entry.id) ?? cheque?.invoiceId ?? id);
      if (!paid) return null;
      return fixed(paid.customer.name, customerPaymentMemo({
        method: cheque ? 'CHEQUE' : null,
        account: accountOn(entry, 'debit'),
        cheque: cheque ? { number: cheque.chequeNumber, date: cheque.chequeDate } : null,
        party: paid.customer.name,
        documents: [invoiceDocument(paid)],
        date,
      }), cheque?.status === 'BOUNCED');
    }

    const clearedIn = source === 'customer-cheque-clear' ? customerChequeById.get(id) : null;
    if (clearedIn) {
      const slices = customerBatches.get(clearedIn.receipt?.batchKey ?? '') ?? [];
      const party = invoiceById.get(clearedIn.invoiceId)?.customer.name;
      return fixed(party, customerChequeClearedMemo({
        number: clearedIn.chequeNumber,
        party,
        bank: accountOn(entry, 'debit'),
        documents: invoiceDocuments([clearedIn.invoiceId, ...slices.map((slice) => slice.invoiceId)]),
        date,
      }));
    }

    const bill = billByJournal.get(entry.id);
    if (bill) return fixed(bill.supplier.name, billMemo({ bill: receiptDocument(bill.receiptNumber, bill.supplierInvoiceNumber), supplier: bill.supplier.name, date }));

    const payment = paymentByJournal.get(entry.id);
    if (payment) {
      const cheque = chequeByPayment.get(payment.id) ?? supplierBatches.get(payment.batchKey ?? '')?.find((slice) => slice.cheque)?.cheque;
      const party = billById.get(payment.billId)?.supplier.name;
      return fixed(party, supplierPaymentMemo({
        method: payment.method,
        account: paths.get(payment.cashAccountId ?? cheque?.bankAccountId ?? ''),
        cheque: cheque ? { number: cheque.chequeNumber, date: cheque.chequeDate } : null,
        party,
        documents: billDocuments([payment.billId]),
        date,
      }), cheque?.status === 'BOUNCED');
    }

    const clearedOut = source === 'supplier-cheque-clear' ? supplierChequeById.get(id) : null;
    if (clearedOut) {
      const slices = supplierBatches.get(clearedOut.payment.batchKey ?? '') ?? [];
      const party = billById.get(clearedOut.payment.billId)?.supplier.name;
      return fixed(party, supplierChequeClearedMemo({
        number: clearedOut.chequeNumber,
        party,
        bank: accountOn(entry, 'credit'),
        documents: billDocuments([clearedOut.payment.billId, ...slices.map((slice) => slice.billId)]),
        date,
      }));
    }

    const deposit = depositByJournal.get(entry.id);
    if (deposit) {
      const invoiceIds = deposit.items.map((item) => item.receipt.invoiceId);
      const customers = new Map(invoiceIds.flatMap((invoiceId) => invoiceById.get(invoiceId) ?? []).map((row) => [row.customer.id, row.customer.name]));
      const customer = customers.size === 1 ? [...customers.values()][0] : null;
      return fixed(customer, depositMemo({
        bank: paths.get(deposit.bankAccountId) ?? '',
        customer: customer ?? (customers.size > 1 ? `${customers.size} customers` : null),
        invoices: invoiceDocuments(invoiceIds),
        adjustmentFils: Math.round(Number(deposit.adjustment) * 100),
        date,
      }));
    }

    if (source === 'supplier-return') {
      return fixed(savedParty(entry), stockMemo({ what: 'Receipt adjustment', document: { word: 'bill', document: receiptDocument(id) }, party: savedParty(entry), date }));
    }
    if (source === 'supplier-receipt' && receiptNumberOf(entry)) {
      return fixed(savedParty(entry), stockMemo({ what: 'Stock received', document: { word: 'receipt', document: receiptDocument(receiptNumberOf(entry)) }, party: savedParty(entry), date }));
    }

    const what = STOCK_WORDS[source];
    if (!what) return null;
    const names = [...new Set(entry.lines.flatMap((line) => (line.materialId && materialName.get(line.materialId)) || []))];
    const stockInvoice = source === 'dispatch-cogs' ? stockInvoiceByNumber.get(invoiceStockNumber(entry) ?? '') : null;
    return {
      party: null,
      memo: (materialId) => {
        // An opening entry has a line per material; the balancing line belongs to all of them.
        const material = (materialId && materialName.get(materialId)) || (names.length === 1 ? names[0] : null);
        const saved = entry.lines.find((line) => line.memo)?.memo;
        return stockMemo({
          what: material || !saved ? what : saved,
          material,
          document: stockInvoice ? { word: 'invoice', document: invoiceDocument(stockInvoice) } : null,
          date,
        });
      },
    };
  }

  const memos = new Map<string, LedgerDescription>();
  for (const entry of system) {
    const root = rootOf(entry);
    const description = describe(root);
    if (!description) continue;
    memos.set(entry.id, {
      party: description.party,
      memo: root === entry
        ? description.memo
        : (materialId) => reversalMemo(description.bounced ? 'BOUNCED' : 'CANCELLED', entry.entryDate, description.memo(materialId)),
    });
  }
  return memos;
}

const billSelect = {
  id: true,
  receiptNumber: true,
  supplierInvoiceNumber: true,
  journalEntryId: true,
  supplier: { select: { name: true } },
} as const;

function byNumber(a: MemoDocument, b: MemoDocument) {
  return a.number.localeCompare(b.number, undefined, { numeric: true });
}

function groupByBatch<T extends { batchKey: string | null }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.batchKey) continue;
    groups.set(row.batchKey, [...(groups.get(row.batchKey) ?? []), row]);
  }
  return groups;
}
