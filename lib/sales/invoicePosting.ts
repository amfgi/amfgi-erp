import { filsToDecimalString } from '@/lib/accounting/rules';
import type { JournalLineInput } from '@/lib/accounting/posting';

export const INVOICE_ACCOUNT_NAMES = {
  receivable: 'Accounts Receivable',
  sales: 'Sales',
  vat: 'VAT',
} as const;

export const INVENTORY_ACCOUNT_NAME = 'Inventory';
export const SALES_ACCOUNT_TYPE = 'Income';
export const VAT_ACCOUNT_TYPE = 'Other Current Liability';

/** Sent by the convert popup when the customer does not have a ledger yet. */
export const CUSTOMER_LEDGER_CHOICE = 'customer';

export type InvoiceStatusName = 'DRAFT' | 'ISSUED' | 'VOID';
export type InvoiceListLabel = 'Pro forma' | 'Unpaid' | 'Paid' | 'Invoice' | 'Void';
export type InvoiceListScope = 'proforma' | 'invoice';

/** Proformas are drafts. Invoices are the issued and void documents that have been in the accounts. */
export function invoiceListStatuses(scope: InvoiceListScope): InvoiceStatusName[] {
  return scope === 'proforma' ? ['DRAFT'] : ['ISSUED', 'VOID'];
}

/** A direct invoice is issued immediately and never receives a proforma number. */
export function directInvoiceIdentity(): { status: 'ISSUED'; proformaNumber: null } {
  return { status: 'ISSUED', proformaNumber: null };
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

export function decimalToFils(value: { toString(): string } | number | string): number {
  const numeric = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(numeric) || numeric < 0) throw new Error('Use a number with up to 2 decimal places.');
  return Math.round(numeric * 100);
}

export function lineTotalFils(quantity: number, unitPriceFils: number): number {
  return Math.round(quantity * unitPriceFils);
}

/** VAT is 5 percent of the subtotal fils, rounded to the nearest fil. A proforma save uses this and posts nothing. */
export function proformaVatFils(subtotalFils: number, includeVat: boolean): number {
  if (!includeVat) return 0;
  if (!Number.isInteger(subtotalFils) || subtotalFils < 0) {
    throw new Error('The invoice total must be greater than zero.');
  }
  return Math.round((subtotalFils * 5) / 100);
}

export function invoiceListLabel(input: {
  status: InvoiceStatusName;
  receivableAccountId: string | null;
  paymentJournalEntryId: string | null;
}): InvoiceListLabel {
  if (input.status === 'DRAFT') return 'Pro forma';
  if (input.status === 'VOID') return 'Void';
  if (input.receivableAccountId && input.paymentJournalEntryId) return 'Paid';
  if (input.receivableAccountId) return 'Unpaid';
  return 'Invoice';
}

export function salesAccountProblem(found: { exists: boolean; income: boolean }): string | null {
  if (!found.exists) return 'The Sales account is missing on the chart. Add it before converting this invoice.';
  if (!found.income) return 'Sales has to be an Income account before this invoice can be posted.';
  return null;
}

export function vatAccountProblem(needed: boolean, found: { exists: boolean; liability: boolean }): string | null {
  if (!needed) return null;
  if (!found.exists) return 'The VAT account is missing on the chart. Add it before converting this invoice.';
  if (!found.liability) return 'VAT has to be an Other Current Liability account before this invoice can be posted.';
  return null;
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
  const totalFils = input.subtotalFils + input.vatFils;
  const lines: JournalLineInput[] = [
    {
      accountId: input.receivableAccountId,
      debit: filsToDecimalString(totalFils),
      credit: '',
      memo: input.memo,
      partyName: input.partyName,
    },
    {
      accountId: input.salesAccountId,
      debit: '',
      credit: filsToDecimalString(input.subtotalFils),
      memo: input.memo,
      partyName: input.partyName,
    },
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
