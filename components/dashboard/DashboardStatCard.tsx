import type { ReactNode } from 'react';

import { DashboardTipLink, type DashboardTipText } from '@/components/dashboard/DashboardTip';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { cn } from '@/lib/utils';

export type DashboardStat = {
  key: string;
  label: string;
  /** Null while loading. */
  value: string | null;
  hint?: string;
  warn?: boolean;
  /** The figure could not be loaded, which is not the same as 0. */
  failed?: boolean;
  href?: string;
  tip?: DashboardTipText;
};

function StatLink({ stat, className, children }: { stat: DashboardStat; className?: string; children: ReactNode }) {
  if (!stat.href || !stat.tip) return <div className={cn('min-w-0', className)}>{children}</div>;
  return (
    <DashboardTipLink
      href={stat.href}
      tip={stat.tip}
      className={cn(
        'group block min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {children}
    </DashboardTipLink>
  );
}

const HOVER = 'transition-colors group-hover:text-teal-700 dark:group-hover:text-teal-300/90';

function valueTone(stat: DashboardStat) {
  if (stat.failed) return 'font-medium text-muted-foreground';
  return cn(stat.warn ? 'text-amber-800 dark:text-amber-200/90' : 'text-(--foreground-soft)', HOVER);
}

/** The large figures at the top. */
export function DashboardFigures({ stats }: { stats: DashboardStat[] }) {
  return (
    <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
      {stats.map((stat) => (
        <div
          key={stat.key}
          className="min-w-0 lg:border-l lg:border-(--border-soft) lg:pl-6 lg:first:border-l-0 lg:first:pl-0"
        >
          <StatLink stat={stat}>
            <p className={cn('text-xs text-muted-foreground', stat.href && HOVER)}>{stat.label}</p>
            {stat.value === null && !stat.failed ? (
              <Skeleton className="mt-1.5 h-6 w-28 max-w-full" />
            ) : (
              <p className={cn('mt-0.5 break-words text-xl font-semibold tabular-nums tracking-tight', valueTone(stat))}>
                {stat.failed ? 'Not loaded' : stat.value}
              </p>
            )}
            {stat.hint && !stat.failed && stat.value !== null ? (
              <p className="mt-0.5 text-xs text-muted-foreground">{stat.hint}</p>
            ) : null}
          </StatLink>
        </div>
      ))}
    </div>
  );
}

/** A row of small figures under a name, such as Stock or People. */
export function DashboardStatRow({ title, stats }: { title: string; stats: DashboardStat[] }) {
  if (stats.length === 0) return null;
  return (
    <div className="grid grid-cols-2 items-baseline gap-x-4 gap-y-2.5 py-2 sm:grid-cols-3 lg:grid-cols-[4rem_repeat(6,minmax(0,1fr))]">
      <h2 className="col-span-full text-[13px] font-semibold text-foreground lg:col-span-1">{title}</h2>
      {stats.map((stat) => (
        <StatLink key={stat.key} stat={stat}>
          <p className={cn('text-xs text-muted-foreground', stat.href && HOVER)}>{stat.label}</p>
          {stat.value === null && !stat.failed ? (
            <Skeleton className="mt-1 h-5 w-10" />
          ) : (
            <p className={cn('text-[15px] font-semibold tabular-nums', valueTone(stat))}>
              {stat.failed ? 'Not loaded' : stat.value}
            </p>
          )}
        </StatLink>
      ))}
    </div>
  );
}
