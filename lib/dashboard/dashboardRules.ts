import type { DashboardBalance, DashboardCheque } from '@/lib/dashboard/overview';
import { P } from '@/lib/permissions';

/** What each part of the dashboard needs. The same rules as the API behind it, so nothing is asked for and refused. */
export function dashboardAccess(can: (permission: string) => boolean, accounting: boolean, seesCost: boolean) {
  const materials = can(P.MATERIAL_VIEW);
  const batches = materials || can(P.TXN_STOCK_IN);
  const corrections =
    can(P.REPORT_VIEW) || can(P.TXN_RECEIPT_CORRECTION_APPROVE) || can(P.TXN_RECEIPT_CORRECTION_REQUEST);
  /** The company currency comes with the stock valuation, so it is read by some who do not see the value. */
  const valuation = batches || corrections || can(P.TXN_STOCK_OUT) || can(P.TXN_RECONCILE) || can(P.TXN_ADJUST);
  const attendance = can(P.HR_ATTENDANCE_VIEW);
  const access = {
    materials,
    batches,
    corrections,
    integrity: batches || can(P.TXN_STOCK_OUT),
    valuation,
    stock: valuation && seesCost,
    accounting,
    jobs: can(P.JOB_VIEW),
    employees: can(P.HR_EMPLOYEE_VIEW),
    attendance,
    leave: can(P.HR_LEAVE_VIEW) || can(P.HR_LEAVE_APPROVE) || can(P.HR_LEAVE_EDIT) || can(P.HR_LEAVE_DELETE),
    payPackages: can(P.HR_COMPENSATION_VIEW) && (attendance || can(P.HR_ATTENDANCE_EDIT)),
  };
  return { ...access, any: Object.values(access).some(Boolean) };
}

const MAIN_FIGURES = 4;

/** The large figures are the main ones the user may see. Small ones move up when there are fewer than four. */
export function pickDashboardFigures<T extends { key: string }>(
  main: Array<T | false>,
  stock: Array<T | false>,
  people: Array<T | false>,
): { main: T[]; stock: T[]; people: T[] } {
  const shown = (list: Array<T | false>) => list.filter((item): item is T => Boolean(item));
  const top = [...shown(main), ...shown(stock), ...shown(people)].slice(0, MAIN_FIGURES);
  const rest = (list: Array<T | false>) => shown(list).filter((item) => !top.includes(item));
  return { main: top, stock: rest(stock), people: rest(people) };
}

function plainAmount(value: number) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Under To receive and To pay: how much is unpaid invoices or bills, and what other journal entries add. */
export function balanceHint(balance: DashboardBalance, noun: 'invoice' | 'bill'): string {
  const other = Math.round((balance.total - balance.open) * 100) / 100;
  const count = `${balance.openCount} ${noun}${balance.openCount === 1 ? '' : 's'}`;
  if (other === 0) return balance.openCount === 0 ? `No unpaid ${noun}` : count.replace(' ', ' unpaid ');
  const entries = `other entries ${plainAmount(other)}`;
  return balance.openCount === 0 ? `No unpaid ${noun}, ${entries}` : `${count} ${plainAmount(balance.open)}, ${entries}`;
}

export function chequesDueText(cheques: DashboardCheque[], money: (amount: number) => string) {
  const total = (type: DashboardCheque['type']) => {
    const fils = cheques.filter((row) => row.type === type).reduce((sum, row) => sum + Math.round(row.amount * 100), 0);
    return fils / 100;
  };
  const [first] = cheques;
  if (cheques.length === 1) {
    return {
      title: `1 cheque to clear, ${money(first.amount)}`,
      detail: `${first.type === 'RECEIVABLE' ? 'From' : 'To'} ${first.partyName}. Cheque date ${shortDay(first.date)}, not cleared yet.`,
    };
  }
  const parts = [
    total('RECEIVABLE') > 0 ? `${money(total('RECEIVABLE'))} received` : '',
    total('PAYABLE') > 0 ? `${money(total('PAYABLE'))} given` : '',
  ].filter(Boolean);
  return {
    title: `${cheques.length} cheques to clear`,
    detail: `${parts.join(', ')}. Oldest is ${shortDay(first.date)}.`,
  };
}

/** "11 Nov" from a date or a YYYY-MM-DD text. */
export function shortDay(value: string | Date): string {
  const ymd = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const date = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return ymd;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function pendingLeaveText(
  requests: Array<{ employeeName: string; startDate: string; endDate: string }>,
  total: number,
): string {
  const rows = requests.map((row) => {
    const start = shortDay(row.startDate);
    return `${row.employeeName}, ${row.startDate === row.endDate ? start : `${start} to ${shortDay(row.endDate)}`}.`;
  });
  return [...rows, total > rows.length ? `And ${total - rows.length} more.` : ''].filter(Boolean).join(' ');
}
