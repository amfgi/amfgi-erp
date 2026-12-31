import type { ReactNode } from 'react';

import { formatAmount } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';

export const jobTable = 'w-full text-left text-sm';
export const jobTableHead = 'text-xs text-muted-foreground [&_th]:px-2.5 [&_th]:py-2 [&_th]:font-medium';
export const jobTableRow = 'border-t border-(--border-soft) [&_td]:px-2.5 [&_td]:py-2 [&_td]:align-top';
export const jobNumberCell = 'whitespace-nowrap text-right tabular-nums';

/** Red over the budget, green under it. */
export function varianceTone(value: number) {
  if (Math.abs(value) < 0.005) return '';
  return value > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-800 dark:text-emerald-300';
}

export function signedAmount(value: number, currencyCode?: string) {
  const amount = currencyCode
    ? formatAmount(Math.abs(value), currencyCode)
    : Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Math.abs(value) < 0.005) return amount;
  return `${value > 0 ? '+' : '−'}${amount}`;
}

export function signedPercent(value: number) {
  return `${value >= 0.05 ? '+' : value <= -0.05 ? '−' : ''}${Math.abs(value).toFixed(1)}%`;
}

/** How much of a budget is used. Red once it is over. */
export function UseBar({ percent, className }: { percent: number; className?: string }) {
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)} aria-hidden="true">
      <div
        className={cn('h-full rounded-full', percent > 100 ? 'bg-rose-600 dark:bg-rose-400' : 'bg-teal-600/60 dark:bg-teal-400/60')}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </div>
  );
}

export function JobFigure({ label, value, hint, tone, bar }: {
  label: string;
  value: string;
  hint?: ReactNode;
  tone?: string;
  /** Percent of a bar under the value. */
  bar?: number;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 break-words text-lg font-semibold tabular-nums tracking-tight text-(--foreground-soft)', tone)}>{value}</dd>
      {bar == null ? null : <dd className="mt-1.5"><UseBar percent={bar} /></dd>}
      {hint ? <dd className="mt-0.5 break-words text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

export function JobFact({ label, value }: { label: string; value: ReactNode }) {
  const empty = value == null || value === '';
  return (
    <div className="flex items-baseline justify-between gap-4 py-1 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 break-words text-right tabular-nums', empty ? 'text-muted-foreground' : 'text-foreground')}>{empty ? 'Not set' : value}</dd>
    </div>
  );
}
