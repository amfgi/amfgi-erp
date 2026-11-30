import { filsToDecimalString } from '@/lib/accounting/rules';
import type { JournalLineInput } from '@/lib/accounting/posting';

export const INVOICE_ACCOUNT_NAMES = {
  receivable: 'Accounts Receivable',
  sales: 'Sales',
  vat: 'VAT',
} as const;

export const INVENTORY_ACCOUNT_NAME = 'Inventory';

export type InvoiceStatusName = 'DRAFT' | 'ISSUED' | 'VOID';

export function invoiceIssueKey(invoiceId: string): string {
  return `sales-invoice-issue:${invoiceId}`;
}

export function invoiceVoidKey(invoiceId: string): string {
  return `sales-invoice-void:${invoiceId}`;
}

export function decimalToFils(value: { toString(): string } | number | string): number {
  const numeric = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(numeric) || numeric < 0) throw new Error('Use a number with up to 2 decimal places.');
  return Math.round(numeric * 100);
}

export function lineTotalFils(quantity: number, unitPriceFils: number): number {
  return Math.round(quantity * unitPriceFils);
}

export function scaledVatFils(originalSubtotalFils: number, originalVatFils: number, subtotalFils: number): number {
  if (originalSubtotalFils <= 0 || originalVatFils <= 0 || subtotalFils <= 0) return 0;
  return Math.round((originalVatFils * subtotalFils) / originalSubtotalFils);
}

export function missingInvoiceAccountName(found: {
  receivable: boolean;
  sales: boolean;
  vat: boolean;
}): string | null {
  if (!found.receivable) return INVOICE_ACCOUNT_NAMES.receivable;
  if (!found.sales) return INVOICE_ACCOUNT_NAMES.sales;
  if (!found.vat) return INVOICE_ACCOUNT_NAMES.vat;
  return null;
}

export function invoiceJournalLines(input: {
  subtotalFils: number;
  vatFils: number;
  receivableAccountId: string;
  salesAccountId: string;
  vatAccountId: string;
  memo: string;
  partyName: string | null;
}): JournalLineInput[] {
  if (!Number.isInteger(input.subtotalFils) || input.subtotalFils <= 0) {
    throw new Error('The invoice total must be greater than zero.');
  }
  if (!Number.isInteger(input.vatFils) || input.vatFils < 0) {
    throw new Error('VAT cannot be negative.');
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
  if (input.vatFils > 0) {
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

export function assertDraftQuantity(quantity: number, sourceQuantity: number): void {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('Enter a quantity of zero or more.');
  }
  if (quantity > sourceQuantity + 1e-9) {
    throw new Error('Quantity cannot be higher than the purchase order line.');
  }
}

export function assertIssueAllowed(input: {
  status: InvoiceStatusName;
  otherIssued: boolean;
}): 'issue' | 'already-issued' {
  if (input.otherIssued) {
    throw new Error('This purchase order already has an issued invoice. Void it before issuing another.');
  }
  if (input.status === 'VOID') {
    throw new Error('This invoice is void. Create a new invoice from the purchase order.');
  }
  if (input.status === 'ISSUED') return 'already-issued';
  return 'issue';
}

export function assertVoidAllowed(status: InvoiceStatusName): void {
  if (status !== 'ISSUED') throw new Error('Only an issued invoice can be voided.');
}

export function shouldInsertInventoryAccount(existingNames: string[]): boolean {
  return !existingNames.some((name) => name.trim().toLowerCase() === INVENTORY_ACCOUNT_NAME.toLowerCase());
}
