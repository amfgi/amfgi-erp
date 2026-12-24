import { epsilonToFils } from '@/lib/accounting/vatRate';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

export const SUPPLIER_HISTORY_PAGE_SIZE = 50;

/**
 * `unpaid` is a bill with money still owed and `journal` is a manual journal entry on the supplier's ledger.
 * Both are listed with payments.
 */
export const SUPPLIER_HISTORY_TYPES = ['lpo', 'receipt', 'payment', 'unpaid', 'journal', 'subcontract'] as const;

export type SupplierHistoryType = (typeof SUPPLIER_HISTORY_TYPES)[number];

/** Subcontract delivery notes are hidden from supplier history for now. Set to true to show them again. */
export const SUPPLIER_HISTORY_SHOW_SUBCONTRACT = false;

/**
 * Filters offered on supplier history and accepted by the history API.
 * `purchase` lists LPOs and goods receipts together in one list.
 */
export const SUPPLIER_HISTORY_FILTERS = ['purchase', 'payment', 'subcontract'] as const;

export type SupplierHistoryFilter = (typeof SUPPLIER_HISTORY_FILTERS)[number];

export const SUPPLIER_HISTORY_VISIBLE_FILTERS: readonly SupplierHistoryFilter[] = SUPPLIER_HISTORY_FILTERS.filter(
  (item) => item !== 'subcontract' || SUPPLIER_HISTORY_SHOW_SUBCONTRACT,
);

/** Older links used `lpo` or `receipt`; both now open the combined purchase list. */
const LEGACY_HISTORY_FILTERS: Record<string, SupplierHistoryFilter> = { lpo: 'purchase', receipt: 'purchase' };

/** Reads a history filter from a query value; unknown or empty values give null. */
export function parseHistoryFilter(value: string | null | undefined): SupplierHistoryFilter | null {
  const key = value?.trim();
  if (!key) return null;
  if ((SUPPLIER_HISTORY_VISIBLE_FILTERS as readonly string[]).includes(key)) return key as SupplierHistoryFilter;
  return LEGACY_HISTORY_FILTERS[key] ?? null;
}

/** Row types that a history filter shows. */
export function historyFilterTypes(filter: SupplierHistoryFilter | null): ReadonlySet<SupplierHistoryType> {
  if (filter === 'purchase') return new Set(['lpo', 'receipt']);
  if (filter === 'payment') return new Set(['payment', 'unpaid', 'journal']);
  if (filter) return new Set([filter]);
  return new Set(SUPPLIER_HISTORY_TYPES.filter((item) => item !== 'subcontract' || SUPPLIER_HISTORY_SHOW_SUBCONTRACT));
}

export type ReceiptStatus = 'Cancelled' | 'Void' | 'Open' | 'Paid' | 'Received';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

export function isYmd(value: string): boolean {
  if (!YMD.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function localTodayYmd(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function shiftYmdMonths(ymd: string, months: number): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const date = new Date(year, month - 1 + months, day);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function localDayStart(ymd: string): Date {
  const [year, month, day] = ymd.split('-').map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

export function localDayEnd(ymd: string): Date {
  const [year, month, day] = ymd.split('-').map(Number);
  return new Date(year, month - 1, day, 23, 59, 59, 999);
}

export type HistoryRange =
  | { ok: true; from: string | null; to: string | null }
  | { ok: false; error: string };

export function historyRange(input: {
  all: boolean;
  from: string | null;
  to: string | null;
  today: string;
}): HistoryRange {
  if (input.all) return { ok: true, from: null, to: null };
  const from = input.from?.trim() || null;
  const to = input.to?.trim() || null;
  if (from && !isYmd(from)) return { ok: false, error: 'Enter a valid from date.' };
  if (to && !isYmd(to)) return { ok: false, error: 'Enter a valid to date.' };
  if (!from && !to) {
    return { ok: true, from: shiftYmdMonths(input.today, -12), to: input.today };
  }
  if (from && to && from > to) return { ok: false, error: 'The from date is after the to date.' };
  return { ok: true, from, to };
}

export function historyOffset(value: string | null): number {
  if (!value) return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

export function historyType(value: string | null): { ok: true; type: SupplierHistoryFilter | null } | { ok: false; error: string } {
  if (!value || !value.trim()) return { ok: true, type: null };
  const filter = parseHistoryFilter(value);
  if (filter) return { ok: true, type: filter };
  return { ok: false, error: 'Unknown history type.' };
}

export function receiptStatus(input: {
  cancelled: boolean;
  liveCount: number;
  voidCount: number;
  liveTotal: number;
  paid: number;
}): ReceiptStatus {
  if (input.cancelled) return 'Cancelled';
  if (input.liveCount === 0 && input.voidCount > 0) return 'Void';
  if (input.liveCount > 0) {
    const open = epsilonToFils(input.liveTotal) - epsilonToFils(input.paid);
    return open > 0 ? 'Open' : 'Paid';
  }
  return 'Received';
}

export function openPayableFils(
  bills: Array<{ total: unknown; payments: Array<{ amount: unknown; voidedAt: Date | string | null }> }>,
): number {
  let total = 0;
  let paid = 0;
  for (const bill of bills) {
    total += epsilonToFils(decimalToNumberOrZero(bill.total));
    for (const payment of bill.payments) {
      if (payment.voidedAt) continue;
      paid += epsilonToFils(decimalToNumberOrZero(payment.amount));
    }
  }
  return total - paid;
}

export function filsToAmount(fils: number): number {
  return fils / 100;
}

export function stockBatchMatchesSupplier(
  batch: { supplierId: string | null; supplier: string | null },
  supplier: { id: string; name: string },
): boolean {
  if (batch.supplierId === supplier.id) return true;
  return !batch.supplierId && batch.supplier === supplier.name;
}

export function paymentStatus(input: { voided: boolean; chequeStatus: string | null }): string {
  if (input.voided) return 'Void';
  if (!input.chequeStatus) return 'Cash';
  if (input.chequeStatus === 'DEPOSIT') return 'Deposit';
  if (input.chequeStatus === 'PENDING') return 'Pending';
  if (input.chequeStatus === 'CLEARED') return 'Cleared';
  if (input.chequeStatus === 'BOUNCED') return 'Bounced';
  if (input.chequeStatus === 'VOID') return 'Void';
  return input.chequeStatus;
}

export function transitStatusLabel(status: string | null): string {
  if (status === 'ON_TRANSIT') return 'On transit';
  if (status === 'PARTIALLY_RECEIVED') return 'Partially received';
  if (status === 'RECEIVED') return 'Received';
  return status?.trim() || 'Subcontract';
}

export function compareHistoryOrder(
  a: { sortAt: string; type: string; id: string },
  b: { sortAt: string; type: string; id: string },
): number {
  if (a.sortAt !== b.sortAt) return a.sortAt < b.sortAt ? 1 : -1;
  if (a.type !== b.type) return a.type < b.type ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
