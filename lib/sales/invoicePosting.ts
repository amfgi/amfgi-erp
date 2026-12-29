import { chartAccountName, filsToDecimalString, salesPostingProblem, vatPostingProblem, type PostingSideFacts } from '@/lib/accounting/rules';
import { DEFAULT_VAT_HUNDREDTHS, vatFils } from '@/lib/accounting/vatRate';
import type { JournalLineInput } from '@/lib/accounting/posting';

export const INVOICE_ACCOUNT_NAMES = {
  receivable: chartAccountName('accounts_receivable'),
  sales: chartAccountName('sales'),
  vat: chartAccountName('vat'),
} as const;

export const INVENTORY_ACCOUNT_NAME = chartAccountName('inventory');
export const SALES_ACCOUNT_TYPE = 'Income';
export const VAT_ACCOUNT_TYPE = 'Other Current Liability';

/** Sent by the convert popup when the customer does not have a ledger yet. */
export const CUSTOMER_LEDGER_CHOICE = 'customer';

export type InvoiceStatusName = 'DRAFT' | 'ISSUED' | 'VOID';
export type InvoiceListLabel = 'Pro forma' | 'Invoiced' | 'Draft' | 'Unpaid' | 'Part paid' | 'Paid' | 'Invoice' | 'Void';
export type InvoiceKindName = 'PROFORMA' | 'INVOICE';
export type InvoiceListScope = 'proforma' | 'invoice';

/** Proformas are drafts. Invoices are the issued and void documents that have been in the accounts. */
/**
 * Which rows each list shows. Proformas are proforma drafts, plus older proformas that were converted in
 * place (issued with a proforma number). Invoices are invoice drafts and every issued or void invoice.
 */
export function invoiceListWhere(scope: InvoiceListScope) {
  return scope === 'proforma'
    ? {
        OR: [
          { kind: 'PROFORMA' as const, status: 'DRAFT' as const },
          { status: 'ISSUED' as const, proformaNumber: { not: null }, sourceProformaId: null },
        ],
      }
    : { kind: 'INVOICE' as const };
}

/** A draft invoice has no number until it is posted. Its key only has to be unique. */
export function draftInvoiceIdentity(id: string) {
  return { invoiceNumber: 'Draft', invoiceNumberKey: `draft:${id}` };
}

export function invoiceIssueKey(invoiceId: string): string {
  return `sales-invoice-issue:${invoiceId}`;
}

export function invoiceReceiptKey(invoiceId: string): string {
  return `sales-invoice-receipt:${invoiceId}`;
}

export function invoiceVoidKey(invoiceId: string): string {
  return `sales-invoice-void:${invoiceId}`;
}

export function invoiceReceiptVoidKey(invoiceId: string): string {
  return `sales-invoice-receipt-void:${invoiceId}`;
}

/** Whole minor units of an amount: hundredths in the accounts, or the decimals of a sheet's own currency. */
export function decimalToFils(value: { toString(): string } | number | string, decimals = 2): number {
  const numeric = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(numeric) || numeric < 0) throw new Error('Use a number with up to 2 decimal places.');
  return Math.round(numeric * 10 ** decimals);
}

/** Quantity x unit price, times the billed percent (100 bills the whole line). */
export function lineTotalFils(quantity: number, unitPriceFils: number, percent = 100): number {
  if (percent === 100) return Math.round(quantity * unitPriceFils);
  return Math.round((quantity * unitPriceFils * percent) / 100);
}

/** What the sheet asks the customer to pay after the "payment received" rows. Never below zero. */
export function amountDueFils(totalFils: number, deductionFils: number): number {
  return Math.max(0, totalFils - deductionFils);
}

/** VAT on one subtotal. Hundredths are the company rate (500 is 5%). A proforma save posts nothing. */
export function proformaVatFils(subtotalFils: number, includeVat: boolean, hundredths = DEFAULT_VAT_HUNDREDTHS): number {
  if (!includeVat) return 0;
  if (!Number.isInteger(subtotalFils) || subtotalFils < 0) {
    throw new Error('The invoice total must be greater than zero.');
  }
  return vatFils(subtotalFils, hundredths);
}

/** Live receipt fils, unless an older invoice is already marked paid. Then the open balance is zero. */
export function invoiceOpenBalance(input: {
  totalFils: number;
  receiptPaidFils: number;
  legacyPaid: boolean;
}): { paidFils: number; openFils: number } {
  if (input.legacyPaid) return { paidFils: Math.max(0, input.totalFils), openFils: 0 };
  const paidFils = Math.max(0, input.receiptPaidFils);
  return { paidFils, openFils: Math.max(0, input.totalFils - paidFils) };
}

export function invoiceListLabel(input: {
  status: InvoiceStatusName;
  receivableAccountId: string | null;
  totalFils: number;
  receiptPaidFils: number;
  legacyPaid: boolean;
  kind?: InvoiceKindName;
  /** A proforma that has an invoice made from it (not void). */
  invoiced?: boolean;
}): InvoiceListLabel {
  if (input.status === 'DRAFT' && input.kind === 'INVOICE') return 'Draft';
  if (input.status === 'DRAFT') return input.invoiced ? 'Invoiced' : 'Pro forma';
  if (input.status === 'VOID') return 'Void';
  if (!input.receivableAccountId) return 'Invoice';
  const balance = invoiceOpenBalance(input);
  if (balance.openFils <= 0) return 'Paid';
  if (balance.paidFils > 0) return 'Part paid';
  return 'Unpaid';
}

export function salesAccountProblem(found: PostingSideFacts | null): string | null {
  return salesPostingProblem(found);
}

export function vatAccountProblem(needed: boolean, found: PostingSideFacts | null): string | null {
  return vatPostingProblem(needed, found);
}

/** A customer ledger is a leaf under Accounts Receivable. The parent control account is never a journal line. */
export function isCustomerLedgerAccount(input: {
  accountId: string;
  controlAccountId: string;
  parentId: string | null;
  childCount: number;
}): boolean {
  return input.accountId !== input.controlAccountId
    && input.parentId === input.controlAccountId
    && input.childCount === 0;
}

/** True when an Accounts Receivable child already uses this name for a different customer, or for nobody. */
export function customerLedgerNameClash(existingCustomerId: string | null, customerId: string): boolean {
  return existingCustomerId !== customerId;
}

export function journalsToReverse(hasReceipt: boolean): Array<'receipt' | 'invoice'> {
  return hasReceipt ? ['receipt', 'invoice'] : ['invoice'];
}

export function assertReceiptOnOrAfterInvoice(invoiceDate: string, receiptDate: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) || !/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) {
    throw new Error('Enter a valid date.');
  }
  if (receiptDate < invoiceDate) {
    throw new Error('The receipt date cannot be earlier than the invoice date.');
  }
}

export function invoiceJournalLines(input: {
  subtotalFils: number;
  vatFils: number;
  receivableAccountId: string;
  salesAccountId: string;
  /** Sales split over the materials' income accounts. Left out, all of it goes to salesAccountId. */
  sales?: Array<{ accountId: string; fils: number }>;
  vatAccountId: string | null;
  memo: string;
  partyName: string | null;
}): JournalLineInput[] {
  if (!Number.isInteger(input.subtotalFils) || input.subtotalFils <= 0) {
    throw new Error('The invoice total must be greater than zero.');
  }
  if (!Number.isInteger(input.vatFils) || input.vatFils < 0) {
    throw new Error('VAT cannot be negative.');
  }
  if (input.vatFils > 0 && !input.vatAccountId) {
    throw new Error('The VAT account is missing on the chart. Add it before converting this invoice.');
  }
  const sales = input.sales ?? [{ accountId: input.salesAccountId, fils: input.subtotalFils }];
  if (sales.reduce((sum, row) => sum + row.fils, 0) !== input.subtotalFils) {
    throw new Error('The invoice lines do not add up to its total.');
  }
  const totalFils = input.subtotalFils + input.vatFils;
  const lines: JournalLineInput[] = [
    {
      accountId: input.receivableAccountId,
      debit: filsToDecimalString(totalFils),
      credit: '',
      memo: input.memo,
      partyName: input.partyName,
    },
    ...sales.map((row) => ({
      accountId: row.accountId,
      debit: '',
      credit: filsToDecimalString(row.fils),
      memo: input.memo,
      partyName: input.partyName,
    })),
  ];
  if (input.vatFils > 0 && input.vatAccountId) {
    lines.push({
      accountId: input.vatAccountId,
      debit: '',
      credit: filsToDecimalString(input.vatFils),
      memo: input.memo,
      partyName: input.partyName,
    });
  }
  return lines;
}

export function receiptJournalLines(input: {
  totalFils: number;
  paymentAccountId: string;
  receivableAccountId: string;
  memo: string;
  partyName: string | null;
}): JournalLineInput[] {
  if (!Number.isInteger(input.totalFils) || input.totalFils <= 0) {
    throw new Error('The invoice total must be greater than zero.');
  }
  return [
    {
      accountId: input.paymentAccountId,
      debit: filsToDecimalString(input.totalFils),
      credit: '',
      memo: input.memo,
      partyName: input.partyName,
    },
    {
      accountId: input.receivableAccountId,
      debit: '',
      credit: filsToDecimalString(input.totalFils),
      memo: input.memo,
      partyName: input.partyName,
    },
  ];
}

export function assertVoidAllowed(status: InvoiceStatusName): void {
  if (status !== 'ISSUED') throw new Error('Only an issued invoice can be voided.');
}

export function shouldInsertInventoryAccount(existingNames: string[]): boolean {
  return !existingNames.some((name) => name.trim().toLowerCase() === INVENTORY_ACCOUNT_NAME.toLowerCase());
}
