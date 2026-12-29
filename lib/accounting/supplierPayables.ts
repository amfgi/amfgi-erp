import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

import {
  BatchPaymentError,
  assertDocumentsOpen,
  assertOneParty,
  assertOpenUnchanged,
  assertSameShares,
  batchReplay,
  chequeDocumentLabel,
  dedupeDocumentIds,
  parsePaymentAmount,
  requireBatchKey,
  shareFils,
  shareOf,
  sumFils,
  supplierDocumentSteps,
  supplierSliceJournal,
  voidBatchDecision,
  type BatchShares,
} from '@/lib/accounting/batchPayment';
import { assertSettlementDate, nextChequeClearKey, reverseChequeClear } from '@/lib/accounting/customerCheques';
import { rememberPaymentAccount } from '@/lib/accounting/paymentAccountMemory';
import { insertSavedJournalTx, insertSavedReversalTx, AccountingError } from '@/lib/accounting/service';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { isPettyCashAccount, type PaymentMethod } from '@/lib/accounting/paymentMethod';
import { loadAccountPathName, loadAccountPathNames } from '@/lib/accounting/accountPath';
import { byLabel, paymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import {
  cashAccountProblem,
  chartAccountName,
  chequeBankProblem,
  filsToDecimalString,
  type CashAccountFacts,
  type ChartAccountKey,
} from '@/lib/accounting/rules';
import { createStockAccounts, nextStockEntryKey, reverseStockEntry, splitFils, stockEntryStands } from '@/lib/accounting/stockLedger';
import { readVatHundredths } from '@/lib/accounting/companyVat';
import { epsilonToFils, vatFils } from '@/lib/accounting/vatRate';
import { currencyDecimals } from '@/lib/money/currencies';
import { readRate } from '@/lib/money/documentCurrency';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { PayableError, resolvePayableForPosting, supplierBalanceReportRows } from '@/lib/suppliers/supplierPayable';
import { recomputeReceiptSettlement } from '@/lib/stock/lpoBillState';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';
import {
  buildStockBatchReceiptHeaderMeta,
  mergeStockBatchReceiptMeta,
  parseReceiptHeaderMetadata,
} from '@/lib/utils/receiptHeaderMetadata';
import { parseReceiptLineMetadata } from '@/lib/utils/receiptLineMetadata';

type Tx = Prisma.TransactionClient;
type Reader = Tx | PrismaClient;

export const ACCOUNTS_PAYABLE_NAME = chartAccountName('accounts_payable');
export const CHEQUES_PAYABLE_NAME = chartAccountName('cheques_payable');
export const VAT_ACCOUNT_NAME = chartAccountName('vat');

type ReceiptBatch = {
  materialId: string;
  supplierId: string | null;
  supplier: string | null;
  receivedDate: Date;
  totalCost: Prisma.Decimal;
  notes: string | null;
  meta: Prisma.JsonValue;
};

type BillFigures = {
  supplierId: string;
  supplierName: string;
  invoiceNumber: string | null;
  billDate: Date;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  /** What the receipt adds to stock, per material. */
  inventory: Array<{ materialId: string; fils: number }>;
  /** Units received earlier and billed now at another price. Their stock value stays, so the gap is a stock cost. */
  priceDifferenceFils: number;
  prepaidDebitFils: number;
  prepaidCreditFils: number;
  unbilledDebitFils: number;
  unbilledCreditFils: number;
};

function toFils(amount: number): number {
  return epsilonToFils(amount);
}

function utcDateOnly(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function dubaiToday(): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month, day] = parts.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function parseIsoDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AccountingError('Enter a valid date.');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new AccountingError('Enter a valid date.');
  }
  return date;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function accountByKey(tx: Tx, companyId: string, key: ChartAccountKey) {
  const row = await tx.ledgerAccount.findFirst({
    where: { companyId, systemKey: key },
    select: { id: true, accountTypeId: true, parentId: true },
  });
  if (!row) throw new AccountingError(`${chartAccountName(key)} is missing. Add that account before posting.`);
  return row;
}

async function payableAccountForBill(tx: Tx, companyId: string, supplierId: string) {
  try {
    return await resolvePayableForPosting(tx, companyId, supplierId);
  } catch (error) {
    if (error instanceof PayableError) throw new AccountingError(error.message);
    throw error;
  }
}

/** What the supplier billed for one receipt line, before VAT. */
function billedLineValue(batch: Pick<ReceiptBatch, 'meta' | 'totalCost'>): number {
  const line = parseReceiptLineMetadata(batch.meta);
  if (line.displayUnitCost == null) return decimalToNumberOrZero(batch.totalCost);
  const quantity = line.billQuantity ?? line.displayQuantity;
  return quantity == null ? decimalToNumberOrZero(batch.totalCost) : quantity * line.displayUnitCost;
}

export async function receiptBilledSubtotal(tx: Tx, companyId: string, receiptNumber: string): Promise<number> {
  const batches = await loadReceiptBatches(tx, companyId, receiptNumber);
  return batches.reduce((sum, batch) => sum + billedLineValue(batch), 0);
}

/**
 * VAT at the rate the bill had, and the total, once its lines add up to a new subtotal. A bill that was at the
 * company's VAT percent gets that percent of the new subtotal, so the rounding of the old VAT is not scaled up.
 */
export function correctedBillAmounts(input: {
  subtotalBefore: number;
  subtotalAfter: number;
  taxBefore: number;
  /** The company's VAT percent in hundredths. */
  vatHundredths?: number;
  /** How far, in fils, the old VAT may be off that percent because of rounding. */
  roundingFils?: number;
}) {
  const taxBeforeFils = toFils(input.taxBefore);
  const atCompanyRate = input.vatHundredths != null && taxBeforeFils > 0
    && Math.abs(taxBeforeFils - (toFils(input.subtotalBefore) * input.vatHundredths) / 10000) <= (input.roundingFils ?? 0.5) + 1e-6;
  const taxFils = atCompanyRate
    ? vatFils(toFils(input.subtotalAfter), input.vatHundredths ?? 0)
    : input.subtotalBefore > 0 ? Math.round((taxBeforeFils * input.subtotalAfter) / input.subtotalBefore) : taxBeforeFils;
  return { taxAmount: taxFils / 100, billAmount: (toFils(input.subtotalAfter) + taxFils) / 100 };
}

/** A corrected line price changes what the supplier billed, so the VAT and total saved on the receipt follow it. */
export async function followCorrectedBill(
  tx: Tx,
  input: { companyId: string; receiptNumber: string; subtotalBefore: number },
): Promise<void> {
  const subtotalAfter = await receiptBilledSubtotal(tx, input.companyId, input.receiptNumber);
  if (toFils(subtotalAfter) === toFils(input.subtotalBefore)) return;
  const batches = await tx.stockBatch.findMany({
    where: { companyId: input.companyId, receiptNumber: input.receiptNumber },
    select: { id: true, meta: true },
  });
  const vatHundredths = await readVatHundredths(tx, input.companyId);
  for (const batch of batches) {
    const header = parseReceiptHeaderMetadata(batch.meta);
    if (header.billAmount == null && header.taxAmount == null) continue;
    const rate = readRate(header.exchangeRate);
    const next = correctedBillAmounts({
      subtotalBefore: input.subtotalBefore,
      subtotalAfter,
      taxBefore: header.includeTax ? header.taxAmount ?? 0 : 0,
      vatHundredths,
      // VAT of a bill in another currency was rounded there first, then once more here.
      roundingFils: header.currencyCode && rate != null ? 1 + 50 / 10 ** currencyDecimals(header.currencyCode) / rate : 0.5,
    });
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: {
        meta: {
          ...(batch.meta as Prisma.JsonObject),
          ...(buildStockBatchReceiptHeaderMeta({
            ...header,
            ...(header.billAmount != null ? { billAmount: next.billAmount } : {}),
            ...(header.includeTax && header.taxAmount != null ? { taxAmount: next.taxAmount } : {}),
            // The correction is made in the default currency, so the bill's own currency no longer describes it.
            currencyCode: null,
            exchangeRate: null,
          }) as Prisma.JsonObject),
        },
      },
    });
  }
}

function figuresFromBatches(batches: ReceiptBatch[]): BillFigures | null {
  if (batches.length === 0) return null;
  if (batches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled)) {
    throw new AccountingError('A cancelled receipt cannot be billed.');
  }
  const header = parseReceiptHeaderMetadata(batches[0]?.meta);
  const supplierId = batches.find((batch) => batch.supplierId)?.supplierId ?? null;
  if (!supplierId) throw new AccountingError('Supplier is required. Search and select a supplier before posting.');
  let billSubtotal = 0;
  let inventory = 0;
  let priceDifference = 0;
  const byMaterial = new Map<string, number>();
  let prepaidDebit = 0;
  let prepaidCredit = 0;
  let unbilledDebit = 0;
  let unbilledCredit = 0;
  let explicitSettlement = false;
  for (const batch of batches) {
    const line = parseReceiptLineMetadata(batch.meta);
    const billed = billedLineValue(batch);
    billSubtotal += billed;
    if (line.inventoryValue != null) {
      explicitSettlement = true;
      inventory += line.inventoryValue;
      priceDifference += line.revalue ?? 0;
      byMaterial.set(batch.materialId, (byMaterial.get(batch.materialId) ?? 0) + line.inventoryValue);
      prepaidDebit += line.prepaidDebit ?? 0;
      prepaidCredit += line.prepaidCredit ?? 0;
      unbilledDebit += line.unbilledDebit ?? 0;
      unbilledCredit += line.unbilledCredit ?? 0;
    } else {
      inventory += billed;
      byMaterial.set(batch.materialId, (byMaterial.get(batch.materialId) ?? 0) + billed);
    }
  }
  const includeTax = header.includeTax === true;
  const tax = includeTax ? header.taxAmount ?? 0 : 0;
  const subtotalFils = toFils(billSubtotal);
  const taxFils = includeTax ? toFils(tax) : 0;
  const summedFils = subtotalFils + taxFils;
  const headerFils = header.billAmount == null ? null : toFils(header.billAmount);
  const combinedFils = toFils(billSubtotal + tax);
  if (headerFils != null && headerFils !== summedFils && headerFils !== combinedFils) {
    throw new AccountingError('The bill amount does not match the receipt subtotal and tax.');
  }
  const totalFils = headerFils ?? summedFils;
  const legacyInventoryFils = taxFils > 0 ? totalFils - taxFils : totalFils;
  const inventoryFils = explicitSettlement ? toFils(inventory) : legacyInventoryFils;
  const prepaidDebitFils = explicitSettlement ? toFils(prepaidDebit) : 0;
  const prepaidCreditFils = explicitSettlement ? toFils(prepaidCredit) : 0;
  const unbilledDebitFils = explicitSettlement ? toFils(unbilledDebit) : 0;
  const unbilledCreditFils = explicitSettlement ? toFils(unbilledCredit) : 0;
  const storedSubtotalFils = explicitSettlement ? subtotalFils : legacyInventoryFils;
  const storedTaxFils = explicitSettlement ? (taxFils > 0 ? totalFils - storedSubtotalFils : 0) : (taxFils > 0 ? totalFils - legacyInventoryFils : 0);
  const priceDifferenceFils = explicitSettlement ? toFils(priceDifference) : 0;
  const debitFils = inventoryFils + priceDifferenceFils + storedTaxFils + prepaidDebitFils + unbilledDebitFils;
  const creditFils = prepaidCreditFils + unbilledCreditFils + totalFils;
  return {
    supplierId,
    supplierName: batches.find((batch) => batch.supplier)?.supplier?.trim() || '',
    invoiceNumber: header.supplierInvoiceNumber,
    billDate: utcDateOnly(batches[0].receivedDate),
    subtotalFils: storedSubtotalFils,
    taxFils: storedTaxFils,
    totalFils,
    inventory: splitFils(
      inventoryFils + (creditFils - debitFils),
      [...byMaterial].map(([materialId, amount]) => ({ materialId, amount })),
    ).map(({ materialId, fils }) => ({ materialId, fils })),
    priceDifferenceFils,
    prepaidDebitFils,
    prepaidCreditFils,
    unbilledDebitFils,
    unbilledCreditFils,
  };
}

async function loadReceiptBatches(tx: Tx, companyId: string, receiptNumber: string): Promise<ReceiptBatch[]> {
  return tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
    select: {
      materialId: true,
      supplierId: true,
      supplier: true,
      receivedDate: true,
      totalCost: true,
      notes: true,
      meta: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

async function activeBill(tx: Tx, companyId: string, receiptNumber: string) {
  return tx.supplierBill.findFirst({
    where: { companyId, receiptNumber, voidedAt: null },
    include: { payments: { include: { cheque: true } } },
  });
}

function paidFils(payments: Array<{ voidedAt: Date | null; amount: Prisma.Decimal }>): number {
  return payments
    .filter((payment) => !payment.voidedAt)
    .reduce((sum, payment) => sum + toFils(decimalToNumberOrZero(payment.amount)), 0);
}

export async function assertReceiptHasNoActivePayment(tx: Tx, companyId: string, receiptNumber: string): Promise<void> {
  const bill = await activeBill(tx, companyId, receiptNumber);
  if (!bill) return;
  if (bill.payments.some((payment) => !payment.voidedAt)) {
    throw new AccountingError('Void the payment before changing this receipt.');
  }
}

export function receiptBillJournalLines(input: {
  inventory: Array<{ accountId: string; materialId: string; fils: number }>;
  priceDifferenceAccountId?: string | null;
  priceDifferenceFils?: number;
  vatAccountId: string | null;
  taxFils: number;
  billedNotReceivedAccountId: string | null;
  prepaidDebitFils: number;
  prepaidCreditFils: number;
  receivedNotBilledAccountId: string | null;
  unbilledDebitFils: number;
  unbilledCreditFils: number;
  payableAccountId: string | null;
  totalFils: number;
  memo: string;
  partyName: string;
}) {
  return [
    ...input.inventory.flatMap((row) => moneyLine(row.accountId, Math.max(0, row.fils), Math.max(0, -row.fils), input.memo, input.partyName)
      .map((line) => ({ ...line, materialId: row.materialId }))),
    ...(input.priceDifferenceAccountId
      ? moneyLine(input.priceDifferenceAccountId, Math.max(0, input.priceDifferenceFils ?? 0), Math.max(0, -(input.priceDifferenceFils ?? 0)), input.memo, input.partyName)
      : []),
    ...(input.vatAccountId ? moneyLine(input.vatAccountId, input.taxFils, 0, input.memo, input.partyName) : []),
    ...(input.billedNotReceivedAccountId ? moneyLine(input.billedNotReceivedAccountId, input.prepaidDebitFils, 0, input.memo, input.partyName) : []),
    ...(input.billedNotReceivedAccountId ? moneyLine(input.billedNotReceivedAccountId, 0, input.prepaidCreditFils, input.memo, input.partyName) : []),
    ...(input.receivedNotBilledAccountId ? moneyLine(input.receivedNotBilledAccountId, input.unbilledDebitFils, 0, input.memo, input.partyName) : []),
    ...(input.receivedNotBilledAccountId ? moneyLine(input.receivedNotBilledAccountId, 0, input.unbilledCreditFils, input.memo, input.partyName) : []),
    ...(input.payableAccountId ? moneyLine(input.payableAccountId, 0, input.totalFils, input.memo, input.partyName) : []),
  ];
}

function moneyLine(accountId: string, debitFils: number, creditFils: number, memo: string, partyName: string) {
  if (debitFils <= 0 && creditFils <= 0) return [];
  return [{
    accountId,
    debit: debitFils > 0 ? filsToDecimalString(debitFils) : '',
    credit: creditFils > 0 ? filsToDecimalString(creditFils) : '',
    memo,
    partyName,
  }];
}

async function rememberSettlementJournal(tx: Tx, companyId: string, receiptNumber: string, journalEntryId: string | null) {
  const batches = await tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
    select: { id: true, meta: true },
  });
  for (const batch of batches) {
    const header = parseReceiptHeaderMetadata(batch.meta);
    const receiptLine = batch.meta && typeof batch.meta === 'object' && !Array.isArray(batch.meta)
      ? (batch.meta as Record<string, unknown>).receiptLine
      : undefined;
    const lineMeta = receiptLine ? { receiptLine } : undefined;
    const headerMeta = buildStockBatchReceiptHeaderMeta({
      ...header,
      settlementJournalEntryId: journalEntryId,
    });
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: { meta: mergeStockBatchReceiptMeta(lineMeta as never, headerMeta) },
    });
  }
}

async function postBillFromFigures(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumber: string;
    figures: BillFigures;
  },
): Promise<void> {
  const figures = input.figures;
  const hasMovement = figures.totalFils > 0
    || figures.inventory.some((row) => row.fils !== 0)
    || figures.priceDifferenceFils !== 0
    || figures.prepaidDebitFils > 0
    || figures.prepaidCreditFils > 0
    || figures.unbilledDebitFils > 0
    || figures.unbilledCreditFils > 0;
  if (!hasMovement) return;
  await ensureAccountingDefaults(tx, input.companyId);
  const existing = await activeBill(tx, input.companyId, input.receiptNumber);
  if (existing) throw new AccountingError('This receipt already has a vendor bill.');

  const ledger = await payableAccountForBill(tx, input.companyId, figures.supplierId);
  const stockAccounts = createStockAccounts(tx, input.companyId);
  const inventory = [];
  for (const row of figures.inventory) {
    if (row.fils !== 0) inventory.push({ ...row, accountId: await stockAccounts.inventory(row.materialId) });
  }
  const priceDifference = figures.priceDifferenceFils !== 0
    ? await accountByKey(tx, input.companyId, 'inventory_adjustment')
    : null;
  const taxAccount = figures.taxFils > 0
    ? await accountByKey(tx, input.companyId, 'vat')
    : null;
  const billedNotReceived = figures.prepaidDebitFils > 0 || figures.prepaidCreditFils > 0
    ? await accountByKey(tx, input.companyId, 'goods_billed_not_received')
    : null;
  const receivedNotBilled = figures.unbilledDebitFils > 0 || figures.unbilledCreditFils > 0
    ? await accountByKey(tx, input.companyId, 'goods_received_not_billed')
    : null;
  const memo = [input.receiptNumber, figures.invoiceNumber].filter(Boolean).join(' · ');
  const partyName = ledger.supplierName;
  const lines = receiptBillJournalLines({
    inventory,
    priceDifferenceAccountId: priceDifference?.id ?? null,
    priceDifferenceFils: figures.priceDifferenceFils,
    vatAccountId: taxAccount?.id ?? null,
    taxFils: figures.taxFils,
    billedNotReceivedAccountId: billedNotReceived?.id ?? null,
    prepaidDebitFils: figures.prepaidDebitFils,
    prepaidCreditFils: figures.prepaidCreditFils,
    receivedNotBilledAccountId: receivedNotBilled?.id ?? null,
    unbilledDebitFils: figures.unbilledDebitFils,
    unbilledCreditFils: figures.unbilledCreditFils,
    payableAccountId: figures.totalFils > 0 ? ledger.accountId : null,
    totalFils: figures.totalFils,
    memo,
    partyName,
  });
  if (lines.length === 0) return;
  const billId = figures.totalFils > 0 ? randomUUID() : null;
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: figures.billDate,
    idempotencyKey: billId ? `supplier-bill:${billId}` : `supplier-receipt:${randomUUID()}`,
    lines,
  });
  if (billId) {
    await tx.supplierBill.create({
      data: {
        id: billId,
        companyId: input.companyId,
        receiptNumber: input.receiptNumber,
        supplierId: figures.supplierId,
        payableAccountId: ledger.accountId,
        journalEntryId,
        billDate: figures.billDate,
        subtotal: filsToDecimalString(figures.subtotalFils),
        taxAmount: filsToDecimalString(figures.taxFils),
        total: filsToDecimalString(figures.totalFils),
        supplierInvoiceNumber: figures.invoiceNumber,
      },
    });
    await rememberSettlementJournal(tx, input.companyId, input.receiptNumber, null);
    return;
  }
  await rememberSettlementJournal(tx, input.companyId, input.receiptNumber, journalEntryId);
}

export async function postReceiptVendorBill(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumber: string;
    supplierId: string;
    supplierName: string;
    receivedDate: Date;
    supplierInvoiceNumber: string | null;
    lines: Array<{ quantity: number; unitCost: number; billQuantity?: number }>;
    includeTax: boolean;
    taxAmount: number | null;
    headerBillAmount: number | null;
  },
): Promise<void> {
  await recomputeReceiptSettlement(tx, input.companyId, input.receiptNumber);
  const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const figures = figuresFromBatches(batches);
  if (!figures) return;
  await postBillFromFigures(tx, {
    companyId: input.companyId,
    userId: input.userId,
    receiptNumber: input.receiptNumber,
    figures,
  });
}

export async function voidReceiptVendorBill(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptNumber: string },
): Promise<void> {
  await assertReceiptHasNoActivePayment(tx, input.companyId, input.receiptNumber);
  await reverseStockEntry(tx, {
    companyId: input.companyId,
    userId: input.userId,
    baseKey: supplierReturnKey(input.receiptNumber),
    entryDate: dubaiToday(),
  });
  const bill = await activeBill(tx, input.companyId, input.receiptNumber);
  if (bill) {
    const reversalId = await insertSavedReversalTx(tx, {
      companyId: input.companyId,
      userId: input.userId,
      sourceId: bill.journalEntryId,
      idempotencyKey: `supplier-bill-void:${bill.id}`,
      entryDate: dubaiToday(),
    });
    await tx.supplierBill.update({
      where: { id: bill.id },
      data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
    });
  }
  const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const settlementJournalEntryId = batches
    .map((batch) => parseReceiptHeaderMetadata(batch.meta).settlementJournalEntryId)
    .find((id): id is string => Boolean(id));
  if (settlementJournalEntryId && settlementJournalEntryId !== bill?.journalEntryId) {
    const source = await tx.journalEntry.findFirst({
      where: { id: settlementJournalEntryId, companyId: input.companyId },
      select: { id: true, reversedById: true, status: true },
    });
    if (source && source.status === 'SAVED' && !source.reversedById) {
      await insertSavedReversalTx(tx, {
        companyId: input.companyId,
        userId: input.userId,
        sourceId: source.id,
        idempotencyKey: `supplier-receipt-void:${source.id}`,
        entryDate: dubaiToday(),
      });
    }
    await rememberSettlementJournal(tx, input.companyId, input.receiptNumber, null);
  }
}

function supplierReturnKey(receiptNumber: string): string {
  return `supplier-return:${receiptNumber}`;
}

/** Goods already sent back cannot be re-priced: the correction would bill them again. */
export async function assertReceiptNotReturned(tx: Tx, companyId: string, receiptNumber: string): Promise<void> {
  if (await stockEntryStands(tx, companyId, supplierReturnKey(receiptNumber))) {
    throw new AccountingError('Stock on this receipt was already adjusted and its bill reduced, so it cannot be corrected.', 409);
  }
}

export type ReturnedReceiptLine = {
  materialId: string;
  /** Share of the received quantity that goes back, 0 to 1. */
  share: number;
  /** What that quantity is worth in stock. */
  value: number;
  meta: Prisma.JsonValue;
};

/** How a receipt adjustment splits: stock out, less owed to the supplier, and the balances an LPO left open. */
export function supplierReturnFigures(
  lines: ReturnedReceiptLine[],
  bill: { subtotalFils: number; taxFils: number } | null,
) {
  let prepaid = 0;
  let unbilled = 0;
  let value = 0;
  const byMaterial = new Map<string, number>();
  for (const line of lines) {
    const settled = parseReceiptLineMetadata(line.meta);
    prepaid += (settled.prepaidCredit ?? 0) * line.share;
    unbilled += (settled.unbilledCredit ?? 0) * line.share;
    value += line.value;
    byMaterial.set(line.materialId, (byMaterial.get(line.materialId) ?? 0) + line.value);
  }
  const valueFils = toFils(value);
  const prepaidFils = Math.min(valueFils, toFils(prepaid));
  const unbilledFils = Math.min(valueFils - prepaidFils, toFils(unbilled));
  const billedFils = valueFils - prepaidFils - unbilledFils;
  const subtotalFils = bill ? Math.min(billedFils, bill.subtotalFils) : 0;
  const taxFils = bill && bill.subtotalFils > 0 ? Math.round((bill.taxFils * subtotalFils) / bill.subtotalFils) : 0;
  return {
    inventory: splitFils(valueFils, [...byMaterial].map(([materialId, amount]) => ({ materialId, amount })))
      .map(({ materialId, fils }) => ({ materialId, fils })),
    prepaidFils,
    unbilledFils,
    subtotalFils,
    taxFils,
    /** Stock value above what was billed, for example after rounding. */
    leftoverFils: billedFils - subtotalFils,
  };
}

/** Stock sent back on a receipt adjustment: takes it out of inventory and reduces the unpaid supplier bill. */
export async function postReceiptReturn(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptNumber: string; lines: ReturnedReceiptLine[] },
): Promise<void> {
  const bill = await activeBill(tx, input.companyId, input.receiptNumber);
  const settled = (await loadReceiptBatches(tx, input.companyId, input.receiptNumber))
    .some((batch) => parseReceiptHeaderMetadata(batch.meta).settlementJournalEntryId);
  if (!bill && !settled) return;
  const billSubtotalFils = bill ? toFils(decimalToNumberOrZero(bill.subtotal)) : 0;
  const billTaxFils = bill ? toFils(decimalToNumberOrZero(bill.taxAmount)) : 0;
  const figures = supplierReturnFigures(input.lines, bill ? { subtotalFils: billSubtotalFils, taxFils: billTaxFils } : null);
  const accounts = createStockAccounts(tx, input.companyId);
  const supplier = bill
    ? await tx.supplier.findFirst({ where: { id: bill.supplierId, companyId: input.companyId }, select: { name: true } })
    : null;
  const memo = `Receipt adjustment · ${input.receiptNumber}`;
  const partyName = supplier?.name ?? '';
  const lines = [
    ...(bill ? moneyLine(bill.payableAccountId, figures.subtotalFils + figures.taxFils, 0, memo, partyName) : []),
    ...(figures.prepaidFils > 0 ? moneyLine(await accounts.system('goods_billed_not_received'), figures.prepaidFils, 0, memo, partyName) : []),
    ...(figures.unbilledFils > 0 ? moneyLine(await accounts.system('goods_received_not_billed'), figures.unbilledFils, 0, memo, partyName) : []),
    ...(figures.leftoverFils > 0 ? moneyLine(await accounts.system('inventory_adjustment'), figures.leftoverFils, 0, memo, partyName) : []),
    ...(figures.taxFils > 0 ? moneyLine(await accounts.system('vat'), 0, figures.taxFils, memo, partyName) : []),
  ];
  const stockLines = [];
  for (const row of figures.inventory) {
    for (const line of moneyLine(await accounts.inventory(row.materialId), Math.max(0, -row.fils), Math.max(0, row.fils), memo, partyName)) {
      stockLines.push({ ...line, materialId: row.materialId });
    }
  }
  if (stockLines.length === 0) return;
  await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: dubaiToday(),
    idempotencyKey: await nextStockEntryKey(tx, input.companyId, supplierReturnKey(input.receiptNumber)),
    lines: [...lines, ...stockLines],
  });
  if (!bill) return;
  const subtotalFils = billSubtotalFils - figures.subtotalFils;
  const taxFils = billTaxFils - figures.taxFils;
  await tx.supplierBill.update({
    where: { id: bill.id },
    data: {
      subtotal: filsToDecimalString(subtotalFils),
      taxAmount: filsToDecimalString(taxFils),
      total: filsToDecimalString(subtotalFils + taxFils),
    },
  });
}

export async function resyncUnpaidReceiptBill(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptNumber: string },
): Promise<void> {
  const existingBill = await activeBill(tx, input.companyId, input.receiptNumber);
  const existingBatches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const hadSettlement = existingBatches.some((batch) => parseReceiptHeaderMetadata(batch.meta).settlementJournalEntryId);
  if (!existingBill && !hadSettlement) return;
  await voidReceiptVendorBill(tx, input);
  await recomputeReceiptSettlement(tx, input.companyId, input.receiptNumber);
  const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const figures = figuresFromBatches(batches);
  if (!figures) return;
  await postBillFromFigures(tx, { ...input, figures });
}

async function openFilsOf(tx: Tx, billId: string): Promise<{ totalFils: number; paid: number; open: number; billDate: Date; payableAccountId: string }> {
  const bill = await tx.supplierBill.findFirst({
    where: { id: billId },
    include: { payments: true },
  });
  if (!bill || bill.voidedAt) throw new AccountingError('This bill is not open.');
  const total = toFils(decimalToNumberOrZero(bill.total));
  const paid = paidFils(bill.payments);
  return {
    totalFils: total,
    paid,
    open: total - paid,
    billDate: bill.billDate,
    payableAccountId: bill.payableAccountId,
  };
}

function cashFacts(account: {
  name: string;
  isPettyCash: boolean | null;
  isActive: boolean;
  systemKey: string | null;
  accountType: {
    systemKey: string | null;
    increaseSide: CashAccountFacts['increaseSide'];
    statementGroup: { reportsOn: CashAccountFacts['reportsOn']; normalSide: CashAccountFacts['normalSide'] };
  };
  _count: { children: number };
}): CashAccountFacts {
  return {
    isActive: account.isActive,
    childCount: account._count.children,
    typeKey: account.accountType.systemKey,
    accountKey: account.systemKey,
    reportsOn: account.accountType.statementGroup.reportsOn,
    normalSide: account.accountType.statementGroup.normalSide,
    increaseSide: account.accountType.increaseSide,
    pettyCash: isPettyCashAccount(account),
  };
}

async function assertCashAccount(tx: Tx, companyId: string, accountId: string, payableAccountId: string) {
  const account = await tx.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    include: {
      accountType: { include: { statementGroup: true } },
      _count: { select: { children: true } },
    },
  });
  if (!account) throw new AccountingError('Choose the account the money leaves.');
  const problem = cashAccountProblem(cashFacts(account), await loadAccountPathName(tx, companyId, account));
  if (problem) throw new AccountingError(problem);
  if (account.id === payableAccountId) throw new AccountingError('Choose a different account from the supplier ledger.');
  return account;
}

async function assertBankAccount(tx: Tx, companyId: string, accountId: string) {
  const account = await tx.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    include: {
      accountType: { include: { statementGroup: true } },
      _count: { select: { children: true } },
    },
  });
  if (!account) throw new AccountingError('Choose a bank account.');
  const problem = chequeBankProblem(cashFacts(account), await loadAccountPathName(tx, companyId, account));
  if (problem) throw new AccountingError(problem);
  return account;
}

async function isChequeBank(tx: Tx, companyId: string, accountId: string): Promise<boolean> {
  const accounts = await listPaymentAccounts(tx, companyId);
  return accounts.bankAccounts.some((account) => account.id === accountId);
}

export async function paySupplierBill(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumber: string;
    method: PaymentMethod;
    paymentDate: string;
    amount: string;
    /** The open balance the user saw. A different balance now refuses the payment. */
    openBefore?: string | null;
    cashAccountId?: string | null;
    bankAccountId?: string | null;
    chequeNumber?: string | null;
    chequeDate?: string | null;
  },
): Promise<{ paymentId: string }> {
  const amount = parsePaymentAmount(input.amount);
  if (!amount.ok) throw new AccountingError(amount.error);
  if (amount.fils <= 0) throw new AccountingError('Enter an amount greater than zero.');
  const laterDay = documentDateProblem(input.paymentDate, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
  if (laterDay) throw new AccountingError(laterDay);
  const paymentDate = parseIsoDate(input.paymentDate);
  await ensureAccountingDefaults(tx, input.companyId);

  let bill = await activeBill(tx, input.companyId, input.receiptNumber);
  if (!bill) {
    const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
    if (batches.length === 0) throw new AccountingError('Receipt not found.', 404);
    const figures = figuresFromBatches(batches);
    if (!figures || figures.totalFils <= 0) throw new AccountingError('This receipt has nothing to pay.');
    await postBillFromFigures(tx, {
      companyId: input.companyId,
      userId: input.userId,
      receiptNumber: input.receiptNumber,
      figures,
    });
    bill = await activeBill(tx, input.companyId, input.receiptNumber);
  }
  if (!bill) throw new AccountingError('This receipt has nothing to pay.');

  await tx.$queryRaw`SELECT id FROM "SupplierBill" WHERE id = ${bill.id} FOR UPDATE`;
  const open = await openFilsOf(tx, bill.id);
  if (paymentDate < open.billDate) throw new AccountingError('The payment date cannot be before the bill date.');
  try {
    assertOpenUnchanged(input.openBefore, open.open, input.receiptNumber);
  } catch (error) {
    asBatchError(error);
  }
  if (amount.fils > open.open) throw new AccountingError('The amount is higher than the open balance.');

  const supplier = await tx.supplier.findFirst({
    where: { id: bill.supplierId, companyId: input.companyId },
    select: { name: true },
  });
  const partyName = supplier?.name ?? null;
  const memo = [input.receiptNumber, bill.supplierInvoiceNumber].filter(Boolean).join(' · ');
  let creditAccountId = '';
  if (input.method === 'CASH') {
    const cashId = input.cashAccountId?.trim() ?? '';
    if (!cashId) throw new AccountingError('Choose petty cash.');
    const cash = await assertCashAccount(tx, input.companyId, cashId, open.payableAccountId);
    creditAccountId = cash.id;
  } else if (input.method === 'DEPOSIT') {
    const bankId = input.bankAccountId?.trim() ?? '';
    if (!bankId) throw new AccountingError('Choose a bank account.');
    creditAccountId = (await assertBankAccount(tx, input.companyId, bankId)).id;
  } else {
    const bankId = input.bankAccountId?.trim() ?? '';
    const chequeNumber = input.chequeNumber?.trim() ?? '';
    if (!bankId) throw new AccountingError('Choose a bank account.');
    if (!chequeNumber) throw new AccountingError('Enter the cheque number.');
    if (!input.chequeDate?.trim()) throw new AccountingError('Enter the cheque date.');
    await assertBankAccount(tx, input.companyId, bankId);
    const duplicate = await tx.supplierCheque.findFirst({
      where: {
        companyId: input.companyId,
        status: { in: ['PENDING', 'CLEARED'] },
        chequeNumber: { equals: chequeNumber, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (duplicate) throw new AccountingError('That cheque number is already pending or cleared.');
    const clearing = await accountByKey(tx, input.companyId, 'cheques_payable');
    creditAccountId = clearing.id;
  }

  const paymentId = randomUUID();
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: paymentDate,
    idempotencyKey: `supplier-payment:${paymentId}`,
    lines: [
      { accountId: open.payableAccountId, debit: filsToDecimalString(amount.fils), credit: '', memo, partyName },
      { accountId: creditAccountId, debit: '', credit: filsToDecimalString(amount.fils), memo, partyName },
    ],
  });
  await tx.supplierPayment.create({
    data: {
      id: paymentId,
      companyId: input.companyId,
      billId: bill.id,
      journalEntryId,
      paymentDate,
      amount: filsToDecimalString(amount.fils),
      method: input.method,
      cashAccountId: input.method === 'CHEQUE' ? null : creditAccountId,
    },
  });
  if (input.method === 'CHEQUE') {
    const bankId = input.bankAccountId?.trim() ?? '';
    await tx.supplierCheque.create({
      data: {
        id: randomUUID(),
        companyId: input.companyId,
        paymentId,
        chequeNumber: input.chequeNumber?.trim() ?? '',
        bankAccountId: bankId,
        chequeDate: parseIsoDate(input.chequeDate?.trim() ?? ''),
        amount: filsToDecimalString(amount.fils),
        status: 'PENDING',
      },
    });
  }
  await rememberPaymentAccount(tx, {
    userId: input.userId,
    companyId: input.companyId,
    method: input.method,
    accountId: input.method === 'CHEQUE' ? (input.bankAccountId?.trim() ?? '') : creditAccountId,
  });
  return { paymentId };
}

async function lockReceiptBatches(tx: Tx, companyId: string, receiptNumber: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "StockBatch"
    WHERE "companyId" = ${companyId} AND "receiptNumber" = ${receiptNumber}
    ORDER BY id
    FOR UPDATE
  `;
  if (rows.length === 0) throw new AccountingError('Receipt not found.', 404);
}

function asBatchError(error: unknown): never {
  if (error instanceof BatchPaymentError) throw new AccountingError(error.message, error.status);
  throw error;
}

export async function paySupplierBills(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumbers: string[];
    /** Amount per receipt number. Left out, every receipt is paid in full. */
    shares?: BatchShares | null;
    batchKey: string;
    method: PaymentMethod;
    paymentDate: string;
    cashAccountId?: string | null;
    bankAccountId?: string | null;
    chequeNumber?: string | null;
    chequeDate?: string | null;
  },
): Promise<void> {
  let batchKey = '';
  let receiptNumbers: string[] = [];
  try {
    batchKey = requireBatchKey(input.batchKey);
    receiptNumbers = dedupeDocumentIds(input.receiptNumbers);
  } catch (error) {
    asBatchError(error);
  }
  const laterDay = documentDateProblem(input.paymentDate, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
  if (laterDay) throw new AccountingError(laterDay);
  const paymentDate = parseIsoDate(input.paymentDate);
  await ensureAccountingDefaults(tx, input.companyId);
  for (const receiptNumber of receiptNumbers) {
    await lockReceiptBatches(tx, input.companyId, receiptNumber);
    const batches = await loadReceiptBatches(tx, input.companyId, receiptNumber);
    if (batches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled)) {
      throw new AccountingError('A cancelled receipt cannot be billed.');
    }
    let bill = await activeBill(tx, input.companyId, receiptNumber);
    const steps = supplierDocumentSteps(Boolean(bill));
    if (steps.includes('bill')) {
      const figures = figuresFromBatches(batches);
      if (!figures || figures.totalFils <= 0) throw new AccountingError('This receipt has nothing to pay.');
      await postBillFromFigures(tx, {
        companyId: input.companyId,
        userId: input.userId,
        receiptNumber,
        figures,
      });
      bill = await activeBill(tx, input.companyId, receiptNumber);
    }
    if (!bill) throw new AccountingError('This receipt has nothing to pay.');
  }
  const bills = await tx.supplierBill.findMany({
    where: { companyId: input.companyId, receiptNumber: { in: receiptNumbers }, voidedAt: null },
    select: { id: true, receiptNumber: true },
  });
  if (bills.length !== receiptNumbers.length) throw new AccountingError('This receipt has nothing to pay.');
  const billIds = bills.map((bill) => bill.id).sort();
  for (const billId of billIds) {
    await tx.$queryRaw`SELECT id FROM "SupplierBill" WHERE id = ${billId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  }
  const stored = await tx.supplierPayment.findMany({
    where: { companyId: input.companyId, batchKey },
    select: { amount: true, bill: { select: { receiptNumber: true } } },
  });
  try {
    if (batchReplay(stored.length > 0 ? stored.map((row) => row.bill.receiptNumber) : null, receiptNumbers) === 'replay') {
      assertSameShares(
        stored.map((row) => ({ id: row.bill.receiptNumber, fils: toFils(decimalToNumberOrZero(row.amount)) })),
        input.shares,
      );
      return;
    }
  } catch (error) {
    asBatchError(error);
  }
  const opened: Array<{
    billId: string;
    receiptNumber: string;
    supplierId: string;
    payableAccountId: string;
    amountFils: number;
    memo: string;
    partyName: string | null;
  }> = [];
  for (const bill of bills) {
    const fresh = await tx.supplierBill.findFirst({
      where: { id: bill.id, companyId: input.companyId },
      include: { payments: true, supplier: { select: { name: true } } },
    });
    if (!fresh || fresh.voidedAt) throw new AccountingError('This bill is not open.');
    if (paymentDate < fresh.billDate) throw new AccountingError('The payment date cannot be before the bill date.');
    const open = toFils(decimalToNumberOrZero(fresh.total)) - paidFils(fresh.payments);
    if (open <= 0) throw new AccountingError('One of these documents is no longer open.');
    let amountFils = open;
    try {
      const share = shareOf(input.shares, fresh.receiptNumber, fresh.receiptNumber);
      assertOpenUnchanged(share?.open, open, fresh.receiptNumber);
      amountFils = shareFils(share?.amount, open, fresh.receiptNumber);
    } catch (error) {
      asBatchError(error);
    }
    opened.push({
      billId: fresh.id,
      receiptNumber: fresh.receiptNumber,
      supplierId: fresh.supplierId,
      payableAccountId: fresh.payableAccountId,
      amountFils,
      memo: [fresh.receiptNumber, fresh.supplierInvoiceNumber].filter(Boolean).join(' · '),
      partyName: fresh.supplier.name,
    });
  }
  try {
    assertDocumentsOpen(opened.map((row) => row.amountFils));
    assertOneParty(opened.map((row) => row.supplierId), 'supplier');
  } catch (error) {
    asBatchError(error);
  }
  opened.sort((a, b) => a.billId.localeCompare(b.billId));
  let creditAccountId = '';
  let bankAccountId = '';
  let chequeNumber = '';
  let chequeDate: Date | null = null;
  if (input.method === 'CASH') {
    const cashId = input.cashAccountId?.trim() ?? '';
    if (!cashId) throw new AccountingError('Choose petty cash.');
    for (const row of opened) {
      const cash = await assertCashAccount(tx, input.companyId, cashId, row.payableAccountId);
      creditAccountId = cash.id;
    }
  } else if (input.method === 'DEPOSIT') {
    const bankId = input.bankAccountId?.trim() ?? '';
    if (!bankId) throw new AccountingError('Choose a bank account.');
    creditAccountId = (await assertBankAccount(tx, input.companyId, bankId)).id;
  } else {
    bankAccountId = input.bankAccountId?.trim() ?? '';
    chequeNumber = input.chequeNumber?.trim() ?? '';
    if (!bankAccountId) throw new AccountingError('Choose a bank account.');
    if (!chequeNumber) throw new AccountingError('Enter the cheque number.');
    if (!input.chequeDate?.trim()) throw new AccountingError('Enter the cheque date.');
    await assertBankAccount(tx, input.companyId, bankAccountId);
    chequeDate = parseIsoDate(input.chequeDate.trim());
    const duplicate = await tx.supplierCheque.findFirst({
      where: {
        companyId: input.companyId,
        status: { in: ['PENDING', 'CLEARED'] },
        chequeNumber: { equals: chequeNumber, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (duplicate) throw new AccountingError('That cheque number is already pending or cleared.');
    creditAccountId = (await accountByKey(tx, input.companyId, 'cheques_payable')).id;
  }
  const posted: Array<{ paymentId: string; amountFils: number }> = [];
  for (const row of opened) {
    const paymentId = randomUUID();
    const journalEntryId = await insertSavedJournalTx(tx, {
      companyId: input.companyId,
      userId: input.userId,
      entryDate: paymentDate,
      idempotencyKey: `supplier-payment:${paymentId}`,
      lines: supplierSliceJournal({
        amountFils: row.amountFils,
        payableAccountId: row.payableAccountId,
        creditAccountId,
        memo: row.memo,
        partyName: row.partyName,
      }),
    });
    await tx.supplierPayment.create({
      data: {
        id: paymentId,
        companyId: input.companyId,
        billId: row.billId,
        journalEntryId,
        paymentDate,
        amount: filsToDecimalString(row.amountFils),
        method: input.method,
        cashAccountId: input.method === 'CHEQUE' ? null : creditAccountId,
        batchKey,
      },
    });
    posted.push({ paymentId, amountFils: row.amountFils });
  }
  if (input.method === 'CHEQUE' && posted[0] && chequeDate) {
    await tx.supplierCheque.create({
      data: {
        id: randomUUID(),
        companyId: input.companyId,
        paymentId: posted[0].paymentId,
        chequeNumber,
        bankAccountId,
        chequeDate,
        amount: filsToDecimalString(sumFils(posted.map((row) => row.amountFils))),
        status: 'PENDING',
      },
    });
  }
  await rememberPaymentAccount(tx, {
    userId: input.userId,
    companyId: input.companyId,
    method: input.method,
    accountId: input.method === 'CHEQUE' ? bankAccountId : creditAccountId,
  });
}

async function reverseSupplierJournalOnce(
  tx: Tx,
  input: { companyId: string; userId: string | null; sourceId: string; idempotencyKey: string; entryDate: Date },
) {
  const existing = await tx.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: input.idempotencyKey },
    select: { id: true },
  });
  if (existing) return existing.id;
  const source = await tx.journalEntry.findFirst({
    where: { id: input.sourceId, companyId: input.companyId },
    select: { reversedById: true },
  });
  if (!source) throw new AccountingError('Journal entry not found.', 404);
  if (source.reversedById) return source.reversedById;
  return insertSavedReversalTx(tx, input);
}

export async function closeSupplierChequeBatch(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    batchKey: string;
    entryDate: Date;
    mode: 'VOID' | 'BOUNCED';
  },
): Promise<boolean> {
  const batchKey = input.batchKey.trim();
  if (!batchKey) return false;
  const owner = await tx.supplierPayment.findFirst({
    where: { companyId: input.companyId, batchKey, cheque: { isNot: null } },
    select: { cheque: { select: { id: true } } },
  });
  if (!owner?.cheque) return false;
  await tx.$queryRaw`SELECT id FROM "SupplierCheque" WHERE id = ${owner.cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const cheque = await tx.supplierCheque.findFirst({
    where: { id: owner.cheque.id, companyId: input.companyId },
    select: { id: true, status: true },
  });
  if (!cheque) return false;
  const slices = await tx.supplierPayment.findMany({
    where: { companyId: input.companyId, batchKey },
    select: { id: true, billId: true, journalEntryId: true, voidedAt: true },
    orderBy: { billId: 'asc' },
  });
  const live = slices.filter((slice) => !slice.voidedAt);
  const decision = voidBatchDecision({
    method: 'CHEQUE',
    chequeStatus: cheque.status,
    liveSliceCount: live.length,
  });
  if (decision === 'refuse') throw new AccountingError('This cheque is cleared. Undo the clear on the Cheques page first.');
  if (decision === 'single') return true;
  const billIds = [...new Set(slices.map((slice) => slice.billId))].sort();
  for (const billId of billIds) {
    await tx.$queryRaw`SELECT id FROM "SupplierBill" WHERE id = ${billId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  }
  if (decision === 'reverse-all') {
    for (const slice of [...live].sort((a, b) => a.billId.localeCompare(b.billId))) {
      const reversalId = await reverseSupplierJournalOnce(tx, {
        companyId: input.companyId,
        userId: input.userId,
        sourceId: slice.journalEntryId,
        idempotencyKey: `supplier-payment-void:${slice.id}`,
        entryDate: input.entryDate,
      });
      await tx.supplierPayment.update({
        where: { id: slice.id },
        data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
      });
    }
  }
  if (cheque.status === 'PENDING') {
    await tx.supplierCheque.update({
      where: { id: cheque.id },
      data: input.mode === 'BOUNCED'
        ? { status: 'BOUNCED', bouncedOn: input.entryDate }
        : { status: 'VOID' },
    });
  }
  return true;
}

export async function voidSupplierPayment(
  tx: Tx,
  input: { companyId: string; userId: string | null; paymentId: string },
): Promise<void> {
  const payment = await tx.supplierPayment.findFirst({
    where: { id: input.paymentId, companyId: input.companyId },
    include: { cheque: true },
  });
  if (!payment) throw new AccountingError('Payment not found.', 404);
  if (payment.method === 'CHEQUE' && payment.batchKey) {
    const handled = await closeSupplierChequeBatch(tx, {
      companyId: input.companyId,
      userId: input.userId,
      batchKey: payment.batchKey,
      entryDate: dubaiToday(),
      mode: 'VOID',
    });
    if (handled) return;
  }
  if (payment.voidedAt) throw new AccountingError('This payment is already void.');
  if (payment.cheque?.status === 'CLEARED') {
    throw new AccountingError('This cheque is cleared. Undo the clear on the Cheques page first.');
  }
  const reversalId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: payment.journalEntryId,
    idempotencyKey: `supplier-payment-void:${payment.id}`,
    entryDate: dubaiToday(),
  });
  await tx.supplierPayment.update({
    where: { id: payment.id },
    data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
  });
  if (payment.cheque && payment.cheque.status === 'PENDING') {
    await tx.supplierCheque.update({
      where: { id: payment.cheque.id },
      data: { status: 'VOID' },
    });
  }
}

/**
 * The money leaves the bank the cheque was written on. Another bank is taken only when that account
 * can no longer be posted to, for example after subaccounts were added under it.
 */
export async function clearSupplierCheque(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string; clearedOn: string; bankAccountId?: string | null },
): Promise<void> {
  const cheque = await tx.supplierCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    include: { payment: { include: { bill: true } } },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  await tx.$queryRaw`SELECT id FROM "SupplierCheque" WHERE id = ${cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const current = await tx.supplierCheque.findFirst({
    where: { id: cheque.id, companyId: input.companyId },
    select: { status: true },
  });
  if (current?.status !== 'PENDING') throw new AccountingError('Only a pending cheque can be marked cleared.');
  const clearedOn = parseIsoDate(input.clearedOn);
  assertSettlementDate('CLEAR', input.clearedOn, cheque.chequeDate, cheque.payment.paymentDate);
  const issueBankUsable = await isChequeBank(tx, input.companyId, cheque.bankAccountId);
  const bankAccountId = issueBankUsable ? cheque.bankAccountId : (input.bankAccountId?.trim() || cheque.bankAccountId);
  await assertBankAccount(tx, input.companyId, bankAccountId);
  await ensureAccountingDefaults(tx, input.companyId);
  const clearing = await accountByKey(tx, input.companyId, 'cheques_payable');
  const documentNumber = await supplierChequeDocuments(tx, input.companyId, cheque.payment.batchKey, cheque.payment.bill.receiptNumber);
  const memo = `Cheque ${cheque.chequeNumber} · ${documentNumber}`;
  const journalId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: clearedOn,
    idempotencyKey: await nextChequeClearKey(tx, input.companyId, `supplier-cheque-clear:${cheque.id}`),
    lines: [
      { accountId: clearing.id, debit: filsToDecimalString(toFils(decimalToNumberOrZero(cheque.amount))), credit: '', memo },
      { accountId: bankAccountId, debit: '', credit: filsToDecimalString(toFils(decimalToNumberOrZero(cheque.amount))), memo },
    ],
  });
  await tx.supplierCheque.update({
    where: { id: cheque.id },
    data: { status: 'CLEARED', clearedOn, clearJournalEntryId: journalId, bankAccountId },
  });
}

/** Puts a cheque cleared by mistake back to pending. It keeps the bank it was written on. */
export async function undoSupplierChequeClear(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string },
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "SupplierCheque" WHERE id = ${input.chequeId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const cheque = await tx.supplierCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    select: { id: true, status: true, clearedOn: true, clearJournalEntryId: true },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  if (cheque.status !== 'CLEARED' || !cheque.clearedOn || !cheque.clearJournalEntryId) {
    throw new AccountingError('Only a cleared cheque can be put back to pending.');
  }
  await reverseChequeClear(tx, {
    companyId: input.companyId,
    userId: input.userId,
    clearJournalEntryId: cheque.clearJournalEntryId,
    clearedOn: cheque.clearedOn,
    keyPrefix: 'supplier-cheque-clear-undo',
  });
  await tx.supplierCheque.update({
    where: { id: cheque.id },
    data: { status: 'PENDING', clearedOn: null, clearJournalEntryId: null },
  });
}

async function supplierChequeDocuments(tx: Tx, companyId: string, batchKey: string | null, fallback: string) {
  if (!batchKey) return fallback;
  const slices = await tx.supplierPayment.findMany({
    where: { companyId, batchKey },
    select: { bill: { select: { receiptNumber: true } } },
  });
  return chequeDocumentLabel(slices.map((slice) => slice.bill.receiptNumber)) || fallback;
}

export async function bounceSupplierCheque(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string; bouncedOn: string },
): Promise<void> {
  const cheque = await tx.supplierCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    include: { payment: true },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  await tx.$queryRaw`SELECT id FROM "SupplierCheque" WHERE id = ${cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const current = await tx.supplierCheque.findFirst({
    where: { id: cheque.id, companyId: input.companyId },
    select: { status: true },
  });
  if (current?.status !== 'PENDING') throw new AccountingError('Only a pending cheque can be marked bounced.');
  if (cheque.payment.batchKey) {
    const bouncedOn = parseIsoDate(input.bouncedOn);
    assertSettlementDate('BOUNCE', input.bouncedOn, cheque.chequeDate, cheque.payment.paymentDate);
    await closeSupplierChequeBatch(tx, {
      companyId: input.companyId,
      userId: input.userId,
      batchKey: cheque.payment.batchKey,
      entryDate: bouncedOn,
      mode: 'BOUNCED',
    });
    return;
  }
  if (cheque.payment.voidedAt) throw new AccountingError('This payment is already void.');
  const bouncedOn = parseIsoDate(input.bouncedOn);
  assertSettlementDate('BOUNCE', input.bouncedOn, cheque.chequeDate, cheque.payment.paymentDate);
  const reversalId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: cheque.payment.journalEntryId,
    idempotencyKey: `supplier-cheque-bounce:${cheque.id}`,
    entryDate: bouncedOn,
  });
  await tx.supplierPayment.update({
    where: { id: cheque.paymentId },
    data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
  });
  await tx.supplierCheque.update({
    where: { id: cheque.id },
    data: { status: 'BOUNCED', bouncedOn },
  });
}

export type PayBillPreview = {
  receiptNumber: string;
  supplierId: string | null;
  supplierName: string;
  supplierInvoiceNumber: string | null;
  billDate: string | null;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  paidFils: number;
  openFils: number;
  cancelled: boolean;
  hasBill: boolean;
  payments: Array<{
    id: string;
    date: string;
    amountFils: number;
    method: PaymentMethod;
    voided: boolean;
    cheque: { id: string; number: string; status: string; bankName: string } | null;
    batchCheque: boolean;
  }>;
};

async function paymentViews(
  db: Reader,
  companyId: string,
  payments: Array<{
    id: string;
    paymentDate: Date;
    amount: Prisma.Decimal;
    method: PaymentMethod;
    voidedAt: Date | null;
    batchKey: string | null;
    cheque: { id: string; chequeNumber: string; status: string; bankAccount: { name: string } } | null;
  }>,
) {
  const missing = [...new Set(payments.flatMap((payment) => (
    payment.batchKey && payment.method === 'CHEQUE' && !payment.cheque ? [payment.batchKey] : []
  )))];
  const shared = new Map<string, NonNullable<(typeof payments)[number]['cheque']>>();
  if (missing.length > 0) {
    const owners = await db.supplierPayment.findMany({
      where: { companyId, batchKey: { in: missing }, cheque: { isNot: null } },
      include: { cheque: { include: { bankAccount: { select: { name: true } } } } },
    });
    for (const owner of owners) {
      if (owner.batchKey && owner.cheque) shared.set(owner.batchKey, owner.cheque);
    }
  }
  return payments.map((payment) => {
    const cheque = payment.cheque ?? (payment.batchKey ? shared.get(payment.batchKey) ?? null : null);
    return {
      id: payment.id,
      date: dateKey(payment.paymentDate),
      amountFils: toFils(decimalToNumberOrZero(payment.amount)),
      method: payment.method,
      voided: Boolean(payment.voidedAt),
      cheque: cheque
        ? { id: cheque.id, number: cheque.chequeNumber, status: cheque.status, bankName: cheque.bankAccount.name }
        : null,
      batchCheque: Boolean(payment.batchKey && payment.method === 'CHEQUE' && cheque),
    };
  });
}

export async function previewReceiptBill(
  db: Reader,
  companyId: string,
  receiptNumber: string,
): Promise<PayBillPreview | null> {
  const batches = await loadReceiptBatches(db, companyId, receiptNumber);
  if (batches.length === 0) return null;
  const cancelled = batches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled);
  const bill = await db.supplierBill.findFirst({
    where: { companyId, receiptNumber, voidedAt: null },
    include: {
      payments: { include: { cheque: { include: { bankAccount: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' } },
      supplier: { select: { name: true } },
    },
  });
  if (bill) {
    const total = toFils(decimalToNumberOrZero(bill.total));
    const paid = paidFils(bill.payments);
    return {
      receiptNumber,
      supplierId: bill.supplierId,
      supplierName: bill.supplier.name,
      supplierInvoiceNumber: bill.supplierInvoiceNumber,
      billDate: dateKey(bill.billDate),
      subtotalFils: toFils(decimalToNumberOrZero(bill.subtotal)),
      taxFils: toFils(decimalToNumberOrZero(bill.taxAmount)),
      totalFils: total,
      paidFils: paid,
      openFils: Math.max(0, total - paid),
      cancelled,
      hasBill: true,
      payments: await paymentViews(db, companyId, bill.payments),
    };
  }
  if (cancelled) {
    return {
      receiptNumber,
      supplierId: batches.find((batch) => batch.supplierId)?.supplierId ?? null,
      supplierName: batches.find((batch) => batch.supplier)?.supplier ?? '',
      supplierInvoiceNumber: parseReceiptHeaderMetadata(batches[0]?.meta).supplierInvoiceNumber,
      billDate: dateKey(utcDateOnly(batches[0].receivedDate)),
      subtotalFils: 0,
      taxFils: 0,
      totalFils: 0,
      paidFils: 0,
      openFils: 0,
      cancelled: true,
      hasBill: false,
      payments: [],
    };
  }
  let figures: BillFigures | null = null;
  try {
    figures = figuresFromBatches(batches);
  } catch {
    figures = null;
  }
  const supplier = figures
    ? await db.supplier.findFirst({ where: { id: figures.supplierId, companyId }, select: { name: true } })
    : null;
  return {
    receiptNumber,
    supplierId: figures?.supplierId ?? batches.find((batch) => batch.supplierId)?.supplierId ?? null,
    supplierName: supplier?.name || figures?.supplierName || batches.find((batch) => batch.supplier)?.supplier || '',
    supplierInvoiceNumber: figures?.invoiceNumber ?? null,
    billDate: figures ? dateKey(figures.billDate) : dateKey(utcDateOnly(batches[0].receivedDate)),
    subtotalFils: figures?.subtotalFils ?? 0,
    taxFils: figures?.taxFils ?? 0,
    totalFils: figures?.totalFils ?? 0,
    paidFils: 0,
    openFils: figures?.totalFils ?? 0,
    cancelled: false,
    hasBill: false,
    payments: [],
  };
}

export async function listUnpaidReceipts(db: Reader, companyId: string, query: string) {
  const batches = await db.stockBatch.findMany({
    where: { companyId, receiptNumber: { not: null } },
    select: {
      materialId: true,
      receiptNumber: true,
      supplierId: true,
      supplier: true,
      receivedDate: true,
      totalCost: true,
      notes: true,
      meta: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const grouped = new Map<string, ReceiptBatch[]>();
  for (const batch of batches) {
    if (!batch.receiptNumber) continue;
    const list = grouped.get(batch.receiptNumber) ?? [];
    list.push(batch);
    grouped.set(batch.receiptNumber, list);
  }
  const bills = await db.supplierBill.findMany({
    where: { companyId, voidedAt: null },
    include: { payments: true, supplier: { select: { name: true } } },
  });
  const billByReceipt = new Map(bills.map((bill) => [bill.receiptNumber, bill]));
  const needle = query.trim().toLowerCase();
  const rows: Array<{
    id: string;
    label: string;
    searchText: string;
    supplierName: string;
    invoice: string;
    billDate: string;
    subtotalFils: number;
    taxFils: number;
    totalFils: number;
    paidFils: number;
    openFils: number;
    supplierId: string | null;
  }> = [];
  for (const [receiptNumber, receiptBatches] of grouped) {
    if (receiptBatches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled)) continue;
    const bill = billByReceipt.get(receiptNumber);
    const headerInvoice = parseReceiptHeaderMetadata(receiptBatches[0]?.meta).supplierInvoiceNumber ?? '';
    let supplierId = receiptBatches.find((batch) => batch.supplierId)?.supplierId ?? null;
    let supplierName = receiptBatches.find((batch) => batch.supplier)?.supplier ?? '';
    let billDate = dateKey(utcDateOnly(receiptBatches[0].receivedDate));
    let subtotalFils = 0;
    let taxFils = 0;
    let totalFils = 0;
    let paid = 0;
    if (bill) {
      subtotalFils = toFils(decimalToNumberOrZero(bill.subtotal));
      taxFils = toFils(decimalToNumberOrZero(bill.taxAmount));
      totalFils = toFils(decimalToNumberOrZero(bill.total));
      paid = paidFils(bill.payments);
      supplierId = bill.supplierId;
      supplierName = bill.supplier.name;
      billDate = dateKey(bill.billDate);
    } else {
      try {
        const figures = figuresFromBatches(receiptBatches);
        if (!figures) continue;
        subtotalFils = figures.subtotalFils;
        taxFils = figures.taxFils;
        totalFils = figures.totalFils;
        billDate = dateKey(figures.billDate);
        supplierId = figures.supplierId;
        supplierName = figures.supplierName || supplierName;
      } catch {
        continue;
      }
    }
    const open = totalFils - paid;
    if (totalFils <= 0) continue;
    const invoice = bill?.supplierInvoiceNumber || headerInvoice;
    const label = `${receiptNumber} · ${supplierName || 'Supplier'}`;
    const searchText = `${receiptNumber} ${supplierName} ${invoice}`.toLowerCase();
    if (needle && !searchText.includes(needle)) continue;
    rows.push({
      id: receiptNumber,
      label,
      searchText,
      supplierName: supplierName || 'Supplier',
      invoice,
      billDate,
      subtotalFils,
      taxFils,
      totalFils,
      paidFils: paid,
      openFils: open,
      supplierId,
    });
  }
  rows.sort((a, b) => b.billDate.localeCompare(a.billDate) || b.id.localeCompare(a.id));
  return rows;
}

/** Petty cash for the Cash method, and the bank accounts for Deposit and Cheque. */
export async function listPaymentAccounts(db: Reader, companyId: string) {
  const accounts = await db.ledgerAccount.findMany({
    where: { companyId },
    include: {
      accountType: { include: { statementGroup: true } },
      _count: { select: { children: true } },
    },
    orderBy: { name: 'asc' },
  });
  const leaves = accounts.filter((account) => account.isActive && account._count.children === 0);
  return {
    cashAccounts: leaves
      .filter((account) => cashAccountProblem(cashFacts(account), account.name) == null)
      .map((account) => paymentAccountOption(account, accounts))
      .sort(byLabel),
    bankAccounts: leaves
      .filter((account) => chequeBankProblem(cashFacts(account), account.name) == null)
      .map((account) => paymentAccountOption(account, accounts))
      .sort(byLabel),
  };
}

/** The supplier's invoice number, or our receipt number when the bill has none. */
function billInvoiceNumber(bill: { receiptNumber: string; supplierInvoiceNumber: string | null }): string {
  return bill.supplierInvoiceNumber?.trim() || bill.receiptNumber;
}

export async function listCheques(db: Reader, companyId: string) {
  const rows = await db.supplierCheque.findMany({
    where: { companyId },
    include: {
      bankAccount: { select: { name: true } },
      payment: { include: { bill: { include: { supplier: { select: { name: true } } } } } },
    },
    orderBy: [{ chequeDate: 'desc' }, { createdAt: 'desc' }],
  });
  const paths = await loadAccountPathNames(db, companyId);
  const keys = [...new Set(rows.flatMap((row) => (row.payment.batchKey ? [row.payment.batchKey] : [])))];
  const labels = new Map<string, string>();
  if (keys.length > 0) {
    const slices = await db.supplierPayment.findMany({
      where: { companyId, batchKey: { in: keys } },
      select: { batchKey: true, bill: { select: { receiptNumber: true, supplierInvoiceNumber: true } } },
    });
    const grouped = new Map<string, string[]>();
    for (const slice of slices) {
      if (!slice.batchKey) continue;
      const list = grouped.get(slice.batchKey) ?? [];
      list.push(billInvoiceNumber(slice.bill));
      grouped.set(slice.batchKey, list);
    }
    for (const [key, numbers] of grouped) labels.set(key, chequeDocumentLabel(numbers));
  }
  return rows.map((row) => ({
    id: row.id,
    paymentId: row.paymentId,
    date: dateKey(row.chequeDate),
    issueDate: dateKey(row.payment.paymentDate),
    issuedAt: row.payment.createdAt.toISOString(),
    chequeNumber: row.chequeNumber,
    supplierName: row.payment.bill.supplier.name,
    invoiceNumber: (row.payment.batchKey && labels.get(row.payment.batchKey)) || billInvoiceNumber(row.payment.bill),
    bankAccountId: row.bankAccountId,
    bankName: paths.get(row.bankAccountId) ?? row.bankAccount.name,
    amountFils: toFils(decimalToNumberOrZero(row.amount)),
    status: row.status,
    clearedOn: row.clearedOn ? dateKey(row.clearedOn) : null,
    bouncedOn: row.bouncedOn ? dateKey(row.bouncedOn) : null,
  }));
}

export async function supplierBalanceReport(db: Reader, companyId: string) {
  const owned = await db.ledgerAccount.findMany({
    where: { companyId, supplierId: { not: null } },
    include: { supplier: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  const pointers = await db.supplier.findMany({
    where: { companyId, payableAccountId: { not: null } },
    select: { name: true, payableAccountId: true },
  });
  const ownedIds = new Set(owned.map((account) => account.id));
  const extraIds = [...new Set(pointers.flatMap((pointer) => (
    pointer.payableAccountId && !ownedIds.has(pointer.payableAccountId) ? [pointer.payableAccountId] : []
  )))];
  const extra = await db.ledgerAccount.findMany({
    where: {
      companyId,
      id: { notIn: [...ownedIds] },
      OR: [
        { id: { in: extraIds } },
        // A ledger the suppliers have moved away from can still hold what they are owed.
        { supplierBills: { some: {} } },
        { accountType: { systemKey: 'accounts_payable' }, journalLines: { some: { supplierId: { not: null } } } },
      ],
    },
    orderBy: { name: 'asc' },
  });
  const accounts = [...owned, ...extra];
  if (accounts.length === 0) return [];
  const grouped = await db.journalLine.groupBy({
    by: ['accountId'],
    where: {
      companyId,
      accountId: { in: accounts.map((account) => account.id) },
      journalEntry: { status: 'SAVED' },
    },
    _sum: { debit: true, credit: true },
  });
  const balanceByAccount = new Map(grouped.map((row) => {
    const debit = toFils(decimalToNumberOrZero(row._sum.debit));
    const credit = toFils(decimalToNumberOrZero(row._sum.credit));
    return [row.accountId, debit - credit] as const;
  }));
  return supplierBalanceReportRows({
    owned: owned.map((account) => ({
      id: account.id,
      name: account.name,
      ownerName: account.supplier?.name ?? null,
    })),
    extra: extra.map((account) => ({ id: account.id, name: account.name, ownerName: null })),
    pointers: pointers.flatMap((pointer) => (
      pointer.payableAccountId ? [{ supplierName: pointer.name, payableAccountId: pointer.payableAccountId }] : []
    )),
    balanceByAccount,
  });
}
