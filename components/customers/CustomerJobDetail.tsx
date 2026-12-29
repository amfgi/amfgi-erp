'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, BookOpen, Eye, HandCoins, MoreHorizontal, Pencil } from 'lucide-react';
import { useRouter } from 'next/navigation';

import InvoiceDocumentModal from '@/components/sales/InvoiceDocumentModal';
import { Badge, StatusBadge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/shadcn/button';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import type { CustomerJob, CustomerJobInvoiceRow } from '@/components/customers/CustomerJobs';
import { ListTable } from '@/components/ui/ListTable';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import type { JobMoney } from '@/lib/customers/customerJobMoney';
import { cn } from '@/lib/utils';
import { formatCurrency, formatDate } from '@/lib/utils/formatters';

const TOTAL_LABEL = { lpo: 'LPO value', work: 'Job work value' } as const;

function money(fils: number, currencyCode: string) {
  return formatCurrency(fils / 100, currencyCode);
}

function invoiceVariant(status: string): BadgeVariant {
  if (status === 'Paid') return 'green';
  if (status === 'Part paid') return 'blue';
  if (status === 'Unpaid') return 'red';
  if (status === 'Draft') return 'yellow';
  return 'gray';
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint: ReactNode; tone?: 'green' | 'amber' }) {
  return (
    <div className={cn(
      'min-w-0 rounded-xl border px-3 py-2.5',
      tone === 'amber' ? 'border-amber-500/40 bg-amber-500/10' : tone === 'green' ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-border bg-background/70',
    )}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn(
        'mt-1 break-words text-base font-semibold leading-tight tabular-nums sm:text-lg',
        tone === 'amber' && 'text-amber-800 dark:text-amber-200',
        tone === 'green' && 'text-emerald-700 dark:text-emerald-400',
      )}>{value.replace('\u00a0', ' ')}</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{value}</dd>
    </div>
  );
}

const HEAD = 'bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground';
const HEADING = 'text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400';

export default function CustomerJobDetail({
  job,
  jobMoney,
  parent,
  variations,
  invoices,
  canViewTotals,
  canViewMoney,
  canReceive,
  editHref,
  onSelect,
  onBack,
  onMenu,
  onPaymentsChanged,
}: {
  job: CustomerJob;
  /** Null on a variation, which is billed on its parent job, and when this user may not see payments. */
  jobMoney: JobMoney | null;
  parent: CustomerJob | null;
  variations: CustomerJob[];
  invoices: CustomerJobInvoiceRow[];
  canViewTotals: boolean;
  canViewMoney: boolean;
  canReceive: boolean;
  /** Null when this user may not edit jobs. */
  editHref: string | null;
  onSelect: (jobId: string) => void;
  onBack: () => void;
  /** Null when there is nothing in the menu for this user. */
  onMenu: ((event: MouseEvent) => void) | null;
  onPaymentsChanged: () => void;
}) {
  const currencyCode = useCompanyCurrency();
  const router = useRouter();
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const ledgerHref = `/customers/jobs/${job.id}`;
  const total = job.totalFils;
  const title = job.projectName || job.description;
  const counted = invoices.filter((invoice) => invoice.counted);
  const lastReceived = counted.map((invoice) => invoice.lastReceivedOn ?? '').sort().at(-1);
  const shared = counted.some((invoice) => invoice.jobNumbers.length > 1);
  // The parent job first, then its variations.
  const family = [job, ...variations];
  const costFils = job.cost ? family.reduce((sum, item) => sum + (item.cost?.costFils ?? 0), 0) : null;
  const madeFils = family.reduce((sum, item) => sum + (item.cost?.madeFils ?? 0), 0);
  const extraCount = variations.filter((item) => item.addsToParent).length;
  const variationWord = variations.length === 1 ? '1 variation' : `${variations.length} variations`;
  const bar = jobMoney ? Math.max(total ?? 0, jobMoney.invoicedFils) : 0;
  const share = (fils: number) => `${bar > 0 ? (fils / bar) * 100 : 0}%`;
  const facts = [
    ['LPO', [job.lpoNumber, job.lpoDate ? formatDate(job.lpoDate) : ''].filter(Boolean).join(' · ')],
    ['Quotation', [job.quotationNumber, job.quotationDate ? formatDate(job.quotationDate) : ''].filter(Boolean).join(' · ')],
    ['Start', formatDate(job.startDate)],
    ['End', formatDate(job.endDate)],
    ['Progress', job.progressPercent > 0 ? `${job.progressPercent}%` : ''],
    ['Contact', job.contactPerson],
    ['Sales person', job.salesPerson],
    ['Type', job.projectType],
    ['Quantity or area', job.projectQtyArea],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <button
          type="button"
          onClick={onBack}
          className="mb-3 inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 lg:hidden"
        >
          <ArrowLeft className="size-4" />
          All jobs
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-all text-lg font-semibold">{job.jobNumber}</h2>
              <StatusBadge status={job.status} />
              {job.isProvisional ? <Badge label="Provisional" variant="yellow" /> : null}
            </div>
            <p className="mt-0.5 line-clamp-2 break-words text-sm text-muted-foreground" title={title || undefined}>
              {[title, job.site && job.site !== title ? job.site : ''].filter(Boolean).join(' · ') || 'No project name'}
            </p>
            {parent ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Variation of{' '}
                <button type="button" onClick={() => onSelect(parent.id)} className="font-medium text-foreground underline-offset-2 hover:underline">
                  {parent.jobNumber}
                </button>
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button type="button" size="sm" variant="outline" data-nav-href={ledgerHref} onClick={() => router.push(ledgerHref)}>
              <BookOpen className="size-4" />
              Job ledger
            </Button>
            {editHref ? (
              <Button type="button" size="sm" variant="outline" data-nav-href={editHref} onClick={() => router.push(editHref)}>
                <Pencil className="size-4" />
                Edit
              </Button>
            ) : null}
            {onMenu ? (
              <Button type="button" size="sm" variant="outline" aria-label={`More actions for ${job.jobNumber}`} onClick={onMenu}>
                <MoreHorizontal className="size-4" />
              </Button>
            ) : null}
          </div>
        </div>

        {canViewTotals || costFils != null ? (
          <div className={cn('mt-4 grid grid-cols-2 gap-2', jobMoney && 'sm:grid-cols-3')}>
            {canViewTotals ? (
              <Figure
                label={parent ? 'Variation value' : 'Job total'}
                value={total == null ? 'Not set' : money(total, currencyCode)}
                hint={total == null
                  ? parent
                    ? 'Part of the parent job'
                    : editHref
                      ? <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" data-nav-href={editHref} onClick={() => router.push(editHref)}>Add the LPO value</button>
                      : 'No LPO value'
                  : parent
                    ? job.addsToParent
                      ? 'Added to the parent job total'
                      : job.valueSource === 'work' ? 'Job work value, part of the parent job' : 'Same as the parent job, not added'
                    : extraCount > 0
                      ? `With ${extraCount === 1 ? '1 variation' : `${extraCount} variations`}`
                      : job.valueSource ? TOTAL_LABEL[job.valueSource] : ''}
              />
            ) : null}
            {jobMoney ? (
              <Figure
                label="Invoiced"
                value={money(jobMoney.invoicedFils, currencyCode)}
                hint={jobMoney.invoicedFils > 0 ? 'With VAT' : 'No invoice yet'}
              />
            ) : null}
            {costFils != null ? (
              <Figure
                label="Material cost"
                value={money(costFils, currencyCode)}
                hint={variations.length > 0 ? `With ${variationWord}` : 'Issued less returned'}
              />
            ) : null}
            {jobMoney ? (
              <>
                <Figure
                  label="Received"
                  value={money(jobMoney.receivedFils, currencyCode)}
                  hint={lastReceived ? `Last on ${formatDate(lastReceived)}` : 'Nothing received yet'}
                  tone={jobMoney.receivedFils > 0 ? 'green' : undefined}
                />
                <Figure
                  label="Due"
                  value={money(jobMoney.dueFils, currencyCode)}
                  hint={jobMoney.dueFils > 0 ? 'Invoiced, not received' : counted.length > 0 ? 'All invoices paid' : 'No invoice yet'}
                  tone={jobMoney.dueFils > 0 ? 'amber' : undefined}
                />
                <Figure
                  label="Not invoiced yet"
                  value={jobMoney.toInvoiceFils == null ? '—' : money(jobMoney.toInvoiceFils, currencyCode)}
                  hint={jobMoney.toInvoiceFils == null
                    ? 'Needs a job total'
                    : jobMoney.overInvoicedFils > 0
                      ? `Invoiced ${money(jobMoney.overInvoicedFils, currencyCode)} above total`
                      : jobMoney.toInvoiceFils > 0 ? 'Job total less invoices' : 'Fully invoiced'}
                />
              </>
            ) : null}
          </div>
        ) : null}

        {jobMoney && bar > 0 ? (
          <div className="mt-3">
            <div
              role="img"
              aria-label={`Received ${money(jobMoney.receivedFils, currencyCode)}, due ${money(jobMoney.dueFils, currencyCode)}, of ${money(bar, currencyCode)}`}
              className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted"
            >
              <span className="bg-emerald-600" style={{ width: share(jobMoney.receivedFils) }} />
              <span className="bg-amber-500" style={{ width: share(jobMoney.dueFils) }} />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {Math.floor((jobMoney.receivedFils / bar) * 100)}% {total == null ? 'of the invoices ' : 'of the job total '}received.
            </p>
          </div>
        ) : null}
        {madeFils > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {money(madeFils, currencyCode)} of items made on this job and then delivered is left out of the cost, because the material they were made from is already in it.
          </p>
        ) : null}
        {parent && canViewMoney ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Invoices and payments are on the parent job.{' '}
            <button type="button" onClick={() => onSelect(parent.id)} className="font-medium text-foreground underline-offset-2 hover:underline">
              Open {parent.jobNumber}
            </button>
          </p>
        ) : null}
      </section>

      {variations.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <h3 className={HEADING}>{costFils == null ? 'Parent job and variations' : 'Cost by variation'}</h3>
          <ListTable className="mt-3 rounded-xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className={HEAD}>
                <tr>
                  <th className="px-3 py-2 font-medium">Job</th>
                  {canViewTotals ? <th className="px-3 py-2 text-right font-medium">Value</th> : null}
                  {costFils != null ? <th className="px-3 py-2 text-right font-medium">Material cost</th> : null}
                  {costFils != null ? <th className="px-3 py-2 text-right font-medium">% of cost</th> : null}
                  <th className="px-3 py-2 font-medium">Status</th>
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {family.map((item) => {
                  const isParent = item.id === job.id;
                  const detail = isParent ? 'Parent job itself, delivery notes included' : item.description || item.projectName;
                  const cost = item.cost?.costFils ?? 0;
                  const added = isParent || item.addsToParent;
                  return (
                    <tr
                      key={item.id}
                      {...(isParent ? undefined : openOnDoubleClick(() => onSelect(item.id)))}
                      className={cn('border-t border-border transition-colors', !isParent && 'cursor-pointer hover:bg-muted/50')}
                    >
                      <td className="px-3 py-2">
                        <p className="font-medium">{item.jobNumber}</p>
                        {detail ? <p className="line-clamp-1 break-words text-xs text-muted-foreground">{detail}</p> : null}
                      </td>
                      {canViewTotals ? (
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          {item.valueFils == null ? '—' : <span className={cn(!added && 'text-muted-foreground')}>{money(item.valueFils, currencyCode)}</span>}
                          {item.valueFils != null && !added ? <span className="block text-xs text-muted-foreground">Not added</span> : null}
                        </td>
                      ) : null}
                      {costFils != null ? <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(cost, currencyCode)}</td> : null}
                      {costFils != null ? (
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {costFils > 0 ? `${((cost / costFils) * 100).toFixed(1)}%` : '—'}
                        </td>
                      ) : null}
                      <td className="px-3 py-2"><StatusBadge status={item.status} /></td>
                      <RowActionsCell actions={[!isParent && { label: 'View', icon: Eye, onClick: () => onSelect(item.id) }]} />
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-border bg-muted/30 font-semibold">
                  <td className="px-3 py-2">Total</td>
                  {canViewTotals ? <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{total == null ? '—' : money(total, currencyCode)}</td> : null}
                  {costFils != null ? <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(costFils, currencyCode)}</td> : null}
                  <td colSpan={costFils != null ? 3 : 2} />
                </tr>
              </tfoot>
            </table>
          </ListTable>
        </section>
      ) : null}

      {jobMoney ? (
        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <h3 className={HEADING}>Invoices</h3>
          {invoices.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No invoice or proforma for this job yet.</p>
          ) : (
            <ListTable className="mt-3 rounded-xl border border-border">
              <table className="w-full text-left text-sm">
                <thead className={HEAD}>
                  <tr>
                    <th className="px-3 py-2 font-medium">Invoice</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 text-right font-medium">Received</th>
                    <th className="px-3 py-2 text-right font-medium">Due</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <RowActionsHead />
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => {
                    const href = invoice.href;
                    const others = invoice.jobNumbers.filter((number) => number !== job.jobNumber);
                    return (
                      <tr
                        key={invoice.id}
                        data-nav-href={href ?? undefined}
                        {...(href ? openOnDoubleClick(() => router.push(href)) : undefined)}
                        className={cn('border-t border-border transition-colors', href && 'cursor-pointer hover:bg-muted/50')}
                      >
                        <td className="px-3 py-2">
                          <p className="whitespace-nowrap font-medium">{invoice.reference}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(invoice.occurredOn)}
                            {invoice.variationNumbers.length > 0 ? ` · Made on ${invoice.variationNumbers.join(', ')}` : null}
                            {others.length > 0 ? <span title={others.join(', ')}> · Shared with {others.length === 1 ? others[0] : `${others.length} jobs`}</span> : null}
                          </p>
                        </td>
                        <td className={cn('whitespace-nowrap px-3 py-2 text-right tabular-nums', !invoice.counted && 'text-muted-foreground')}>{money(invoice.share.totalFils, currencyCode)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{invoice.counted ? money(invoice.share.paidFils, currencyCode) : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{invoice.counted ? money(invoice.share.openFils, currencyCode) : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2"><Badge label={invoice.status} variant={invoiceVariant(invoice.status)} /></td>
                        <RowActionsCell
                          actions={[
                            href && { label: 'View', icon: Eye, href },
                            canReceive && invoice.share.openFils > 0 && {
                              label: 'Receive payment',
                              icon: HandCoins,
                              onClick: () => setReceiveId(invoice.id),
                            },
                          ]}
                        />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ListTable>
          )}
          {shared ? (
            <p className="mt-2 text-xs text-muted-foreground">
              A shared invoice shows only this job&apos;s part, split by the job totals, or equally when a job has no total.
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <h3 className={HEADING}>Job information</h3>
        {facts.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No LPO, quotation or dates saved.</p>
        ) : (
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 xl:grid-cols-4">
            {facts.map(([label, value]) => <Fact key={label} label={label} value={value} />)}
          </dl>
        )}
      </section>

      {receiveId ? (
        <InvoiceDocumentModal invoiceId={receiveId} canManage={canReceive} onClose={() => setReceiveId(null)} onChanged={onPaymentsChanged} />
      ) : null}
    </div>
  );
}
