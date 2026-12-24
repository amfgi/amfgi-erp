import { canListSales, type SalesAccess } from '@/lib/sales/access';

export const CUSTOMER_HISTORY_PAGE_SIZE = 50;

/** Lists on the Sales tab. `quotation` holds queries, quotations, and the orders they became. */
export const CUSTOMER_SALES_FILTERS = ['invoice', 'proforma', 'quotation'] as const;

export type CustomerSalesFilter = (typeof CUSTOMER_SALES_FILTERS)[number];

/** `payment` is the Payments tab: money received, unpaid invoices, and manual journal entries. */
export type CustomerHistoryType = CustomerSalesFilter | 'payment';

export function parseCustomerHistoryType(value: string | null | undefined): CustomerHistoryType | null {
  const key = value?.trim();
  if (key === 'payment') return key;
  return (CUSTOMER_SALES_FILTERS as readonly string[]).includes(key ?? '') ? (key as CustomerSalesFilter) : null;
}

export function canViewCustomerPayments(access: SalesAccess, canManageAccounting: boolean): boolean {
  return access.purchaseOrdersView || canManageAccounting;
}

/** The Sales lists a user may open, by the same permissions as the Sales pages. */
export function visibleCustomerSalesFilters(access: SalesAccess): CustomerSalesFilter[] {
  return CUSTOMER_SALES_FILTERS.filter((item) => (item === 'quotation' ? canListSales(access) : access.purchaseOrdersView));
}

export function canViewCustomerHistory(type: CustomerHistoryType, access: SalesAccess, canManageAccounting: boolean): boolean {
  if (type === 'payment') return canViewCustomerPayments(access, canManageAccounting);
  return visibleCustomerSalesFilters(access).includes(type);
}

export function salesRecordStatus(stage: 'QUERY' | 'QUOTATION' | 'PURCHASE_ORDER', closure: 'OPEN' | 'LOST' | 'CANCELLED' | 'REJECTED'): string {
  if (closure !== 'OPEN') return closure.charAt(0) + closure.slice(1).toLowerCase();
  if (stage === 'QUERY') return 'Query';
  return stage === 'QUOTATION' ? 'Quotation' : 'PO received';
}

export function salesRecordHref(stage: 'QUERY' | 'QUOTATION' | 'PURCHASE_ORDER', id: string): string {
  const page = stage === 'QUERY' ? 'queries' : stage === 'QUOTATION' ? 'quotations' : 'purchase-orders';
  return `/sales/${page}/form?id=${encodeURIComponent(id)}`;
}

export function customerInvoiceHref(id: string): string {
  return `/sales/invoices/form?id=${encodeURIComponent(id)}`;
}
