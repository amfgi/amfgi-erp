import Link from 'next/link';
import type { ReactNode } from 'react';

import { DashboardTip, DashboardTipLink, type DashboardTipText } from '@/components/dashboard/DashboardTip';
import { materialLink, materialRow } from '@/components/materials/materialStyles';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { cn } from '@/lib/utils';

export type DashboardTask = {
  key: string;
  title: string;
  detail: ReactNode;
  action: { label: string; tip: DashboardTipText; href?: string; onClick?: () => void };
};

/** Things waiting for someone, each with the link that deals with it. */
export function DashboardTasks({ tasks, loading }: { tasks: DashboardTask[]; loading: boolean }) {
  if (tasks.length === 0) {
    return loading ? (
      <Skeleton className="h-11 w-full" />
    ) : (
      <p className="text-sm text-muted-foreground">Nothing is waiting right now.</p>
    );
  }
  return (
    <ul>
      {tasks.map((task) => (
        <li key={task.key} className={cn(materialRow, 'flex items-center justify-between gap-4 py-2.5')}>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{task.title}</p>
            <p className="mt-0.5 break-words text-xs text-muted-foreground">{task.detail}</p>
          </div>
          {task.action.href ? (
            <DashboardTipLink href={task.action.href} tip={task.action.tip} align="end" className={cn(materialLink, 'shrink-0')}>
              {task.action.label}
            </DashboardTipLink>
          ) : (
            <DashboardTip tip={task.action.tip} align="end">
              <button type="button" className={cn(materialLink, 'shrink-0 cursor-pointer')} onClick={task.action.onClick}>
                {task.action.label}
              </button>
            </DashboardTip>
          )}
        </li>
      ))}
    </ul>
  );
}

export type DashboardFeedItem = {
  key: string;
  primary: string;
  secondary?: string;
  meta?: string;
  href: string;
  tip: DashboardTipText;
};

/** A short list under its own small heading. */
export function DashboardFeed({
  title,
  items,
  emptyText,
  failed,
  loading,
}: {
  title: string;
  items: DashboardFeedItem[];
  emptyText: string;
  failed?: boolean;
  loading?: boolean;
}) {
  if (loading || failed || items.length === 0) {
    return (
      <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
        <h3 className="text-muted-foreground">{title}</h3>
        {loading ? <Skeleton className="h-4 w-16" /> : <p className="text-foreground">{failed ? 'Not loaded' : emptyText}</p>}
      </div>
    );
  }
  return (
    <div className="py-1.5">
      <h3 className="text-sm text-muted-foreground">{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.key} className={materialRow}>
            <DashboardTip tip={item.tip}>
              <Link
                href={item.href}
                className="group -mx-2 flex items-baseline justify-between gap-4 rounded px-2 py-2 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground group-hover:text-teal-700 dark:group-hover:text-teal-300/90">
                    {item.primary}
                  </span>
                  {item.secondary ? <span className="block truncate text-xs text-muted-foreground">{item.secondary}</span> : null}
                </span>
                {item.meta ? <span className="shrink-0 text-xs text-muted-foreground">{item.meta}</span> : null}
              </Link>
            </DashboardTip>
          </li>
        ))}
      </ul>
    </div>
  );
}
