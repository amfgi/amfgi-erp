'use client';

import type { MouseEvent, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight, Eye } from 'lucide-react';

import { Badge, StatusBadge } from '@/components/ui/Badge';
import { openOnDoubleClick, RowActions, type RowActionList } from '@/components/ui/RowActions';
import { Button } from '@/components/ui/shadcn/button';
import { formatCurrency, formatDate } from '@/lib/utils/formatters';
import { cn } from '@/lib/utils';
import type { Job } from '@/store/api/endpoints/jobs';

/** The list is a table from this width of the list itself, and a card for each job under it. */
export function jobListColumns(showMoney: boolean) {
  return cn(
    '@4xl:grid @4xl:gap-x-4',
    showMoney
      ? '@4xl:grid-cols-[minmax(11.75rem,1.1fr)_minmax(0,1.25fr)_minmax(0,0.75fr)_5.75rem_minmax(0,1.25fr)_minmax(7.5rem,0.75fr)_5.75rem_4.25rem]'
      : '@4xl:grid-cols-[minmax(11.75rem,1.1fr)_minmax(0,1.5fr)_minmax(0,0.9fr)_5.75rem_minmax(0,1.25fr)_5.75rem_4.25rem]',
  );
}

function variationsText(count: number) {
  return count === 0 ? 'No variations' : `${count} variation${count === 1 ? '' : 's'}`;
}

function DueText({ money, currencyCode }: { money: NonNullable<Job['money']>; currencyCode: string }) {
  if (money.dueFils == null) return null;
  if (money.dueFils > 0) {
    return <span className="font-medium text-amber-800 dark:text-amber-200">Due {formatCurrency(money.dueFils / 100, currencyCode)}</span>;
  }
  if (money.invoicedFils) return <span className="text-emerald-800 dark:text-emerald-300">No due</span>;
  return <span className="text-muted-foreground">Not invoiced</span>;
}

/** Two lines in the table, one line on a card. */
function Pair({ first, second }: { first: ReactNode; second: ReactNode }) {
  return (
    <>
      <span className="@4xl:block">{first}</span>
      {second ? (
        <>
          <span className="text-muted-foreground @4xl:hidden"> · </span>
          <span className="@4xl:mt-0.5 @4xl:block">{second}</span>
        </>
      ) : null}
    </>
  );
}

export default function JobListRow({
  job,
  parent,
  open,
  selected,
  showMoney,
  currencyCode,
  menu,
  onRowClick,
  onToggle,
  onKeyToggle,
  onContextMenu,
}: {
  job: Job;
  /** On a variation: its parent job. */
  parent?: Job;
  open: boolean;
  selected: boolean;
  showMoney: boolean;
  currencyCode: string;
  menu: RowActionList;
  onRowClick: (clicks: number) => void;
  onToggle: () => void;
  onKeyToggle: () => void;
  onContextMenu: (event: MouseEvent) => void;
}) {
  const router = useRouter();
  const href = `/customers/jobs/${job.id}`;
  const variationCount = job.variations?.length ?? 0;
  const canExpand = variationCount > 0;
  const start = formatDate(job.startDate);
  const end = formatDate(job.endDate);
  // A variation starts as a copy of its parent, so only what differs says something.
  const ownLpo = !parent || (job.lpoNumber ?? '') !== (parent.lpoNumber ?? '') ? job.lpoNumber : null;
  const ownQuotation = !parent || (job.quotationNumber ?? '') !== (parent.quotationNumber ?? '') ? job.quotationNumber : null;
  const hasPapers = Boolean(!parent || ownLpo || ownQuotation);
  const money = job.money;

  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    // A double click on the arrow counts as one click.
    if (event.detail < 2) onToggle();
  };

  return (
    <div
      role="row"
      tabIndex={0}
      aria-level={parent ? 2 : 1}
      aria-selected={selected}
      data-nav-href={href}
      onClick={(event) => onRowClick(event.detail)}
      {...openOnDoubleClick(() => router.push(href))}
      {...(canExpand
        ? { title: `Click to ${open ? 'hide' : 'show'} variations, double-click to open`, 'aria-expanded': open }
        : {})}
      onKeyDown={(event) => {
        if (event.key === 'Enter') router.push(href);
        if (event.key === ' ') {
          event.preventDefault();
          onKeyToggle();
        }
      }}
      onContextMenu={onContextMenu}
      className={cn(
        'grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5 border-t border-(--border-soft) px-4 py-3 text-[13px] transition-colors hover:bg-muted/70',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @4xl:px-3 @4xl:py-2.5',
        '[&>div]:min-w-0 [&>div]:break-words',
        jobListColumns(showMoney),
        parent && 'bg-muted/30 pl-8 @4xl:pl-3',
        open && 'bg-muted/60',
        parent && job.matchesFilter === false && 'opacity-60',
        selected && 'bg-primary/5 ring-1 ring-inset ring-primary/20 hover:bg-primary/10',
      )}
    >
      <div role="gridcell" className={cn('flex items-start gap-1.5', parent && '@4xl:pl-4')}>
        {canExpand ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mt-0.5 hidden size-6 shrink-0 cursor-pointer text-muted-foreground pointer-coarse:size-9 @4xl:inline-flex"
            aria-label={`${open ? 'Hide' : 'Show'} variations of ${job.jobNumber}`}
            aria-expanded={open}
            onClick={toggle}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} />
          </Button>
        ) : (
          <span className="hidden size-6 shrink-0 pointer-coarse:size-9 @4xl:block" aria-hidden />
        )}
        <div className="min-w-0">
          <span className="font-semibold text-foreground">{job.jobNumber}</span>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground empty:hidden">
            {parent ? <span>Variation</span> : <span className="hidden @4xl:inline">{variationsText(variationCount)}</span>}
            {!parent && job.source === 'EXTERNAL_API' ? <Badge label="API" variant="blue" /> : null}
            {!parent && job.isProvisional ? <Badge label="Provisional" variant="yellow" /> : null}
          </div>
        </div>
      </div>

      <div role="gridcell" className="order-1 col-span-2 @4xl:order-none @4xl:col-span-1">
        <Pair
          first={<span className="font-medium text-foreground">{job.customerName ?? 'Unknown customer'}</span>}
          second={<span className="text-muted-foreground @4xl:line-clamp-2">{job.description || 'No description'}</span>}
        />
      </div>

      <div role="gridcell" className="order-1 col-span-2 text-muted-foreground @4xl:order-none @4xl:col-span-1 @4xl:text-foreground">
        {job.site || 'Site not set'}
        <span className="@4xl:hidden"> · {start ? `Start ${start}` : 'Start not set'}{end ? `, end ${end}` : ''}</span>
      </div>

      <div role="gridcell" className="hidden whitespace-nowrap @4xl:block">
        <span className={start ? 'text-foreground' : 'text-muted-foreground'}>{start || 'Not set'}</span>
        {end ? <span className="mt-0.5 block text-muted-foreground">to {end}</span> : null}
      </div>

      <div role="gridcell" className={cn('order-1 col-span-2 @4xl:order-none @4xl:col-span-1', !hasPapers && 'hidden @4xl:block')}>
        {hasPapers ? (
          <Pair
            first={ownLpo ? <span className="text-foreground">{ownLpo}</span> : parent ? null : <span className="text-muted-foreground">No LPO</span>}
            second={ownQuotation || !parent ? <span className="text-xs text-muted-foreground">{ownQuotation || 'No quotation'}</span> : null}
          />
        ) : null}
      </div>

      {showMoney ? (
        <div
          role="gridcell"
          className={cn(
            'order-1 col-span-2 tabular-nums @4xl:order-none @4xl:col-span-1 @4xl:text-right',
            parent && money?.valueFils == null && 'hidden @4xl:block',
          )}
        >
          {!money || (parent && money.valueFils == null) ? null : (
            <Pair
              first={
                money.valueFils == null ? (
                  <span className="text-muted-foreground">
                    <span className="@4xl:hidden">Value not set</span>
                    <span className="hidden @4xl:inline">Not set</span>
                  </span>
                ) : (
                  <span className="font-medium text-foreground">{formatCurrency(money.valueFils / 100, currencyCode)}</span>
                )
              }
              second={
                <span className="text-xs">
                  {parent ? (
                    <span className="text-muted-foreground">In the parent value</span>
                  ) : money.dueFils == null ? null : (
                    <DueText money={money} currencyCode={currencyCode} />
                  )}
                </span>
              }
            />
          )}
        </div>
      ) : null}

      <div role="gridcell">
        <StatusBadge status={job.status} />
      </div>

      <div
        role="gridcell"
        className="order-2 col-span-2 mt-1 flex items-center justify-between gap-2 @4xl:order-none @4xl:col-span-1 @4xl:-mt-1 @4xl:justify-end @4xl:gap-0"
      >
        <span className="text-xs text-muted-foreground @4xl:hidden">
          {canExpand ? (
            <button
              type="button"
              className="flex items-center gap-1 py-2.5 pr-2 text-[13px] font-medium text-teal-700 dark:text-teal-300/90"
              aria-expanded={open}
              onClick={toggle}
              onDoubleClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {open ? 'Hide' : 'Show'} {variationsText(variationCount)}
              <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
            </button>
          ) : parent ? null : (
            'No variations'
          )}
        </span>
        <div className="flex items-center gap-1 @4xl:gap-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="pointer-coarse:h-10 @4xl:hidden"
            aria-label={`View ${job.jobNumber}`}
            data-nav-href={href}
            onClick={(event) => {
              event.stopPropagation();
              router.push(href);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            View
          </Button>
          <RowActions className="hidden @4xl:flex" actions={[{ label: 'View', icon: Eye, href }]} />
          <RowActions actions={menu} alwaysMenu />
        </div>
      </div>
    </div>
  );
}
