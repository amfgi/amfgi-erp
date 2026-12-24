'use client';

import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, BookOpen, MoreHorizontal, Pencil } from 'lucide-react';
import { useRouter } from 'next/navigation';

import InvoiceDocumentModal from '@/components/sales/InvoiceDocumentModal';
import { Badge, StatusBadge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/shadcn/button';
import type { CustomerJob, CustomerJobInvoiceRow } from '@/components/customers/CustomerJobs';
import type { JobMoney } from '@/lib/customers/customerJobMoney';
import { cn } from '@/lib/utils';
import { formatCurrency, formatDate } from '@/lib/utils/formatters';

const TOTAL_LABEL = { lpo: 'LPO value', work: 'Job work value' } as const;

function money(fils: number) {
  return formatCurrency(fils / 100);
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
  canReceive,
  editHref,
  onSelect,
  onBack,
  onMenu,
  onPaymentsChanged,
}: {
  job: CustomerJob;
  /** Null when this user may not see payments. */
  jobMoney: JobMoney | null;
  parent: CustomerJob | null;
  variations: Array<{ job: CustomerJob; money: JobMoney | null }>;
  invoices: CustomerJobInvoiceRow[];
  canViewTotals: boolean;
  canReceive: boolean;
  /** Null when this user may not edit jobs. */
  editHref: string | null;
  onSelect: (jobId: string) => void;
  onBack: () => void;
  /** Null when there is nothing in the menu for this user. */
  onMenu: ((event: MouseEvent) => void) | null;
  onPaymentsChanged: () => void;
}) {
  const router = useRouter();
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const ledgerHref = `/customers/jobs/${job.id}`;
  const total = job.totalFils;
  const title = job.projectName || job.description;
  const counted = invoices.filter((invoice) => invoice.counted);
  const lastReceived = counted.map((invoice) => invoice.lastReceivedOn ?? '').sort().at(-1);
  const shared = counted.some((invoice) => invoice.jobNumbers.length > 1);
  // A variation starts as a copy of its job, so the same LPO and value is most likely the same money.
  const sameLpo = parent && total != null && total === parent.totalFils && job.lpoNumber === parent.lpoNumber;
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

  const openOnEnter = (href: string | null) => (event: KeyboardEvent) => {
    if (href && event.key === 'Enter') router.push(href);
  };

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

        {canViewTotals ? (
          <div className={cn('mt-4 grid grid-cols-2 gap-2', jobMoney && 'xl:grid-cols-4')}>
            <Figure
              label="Job total"
              value={total == null ? 'Not set' : money(total)}
              hint={job.totalSource
                ? sameLpo ? `Same LPO as ${parent.jobNumber}` : TOTAL_LABEL[job.totalSource]
                : editHref
                  ? <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" data-nav-href={editHref} onClick={() => router.push(editHref)}>Add the LPO value</button>
                  : 'No LPO value'}
            />
            {jobMoney ? (
              <>
                <Figure
                  label="Received"
                  value={money(jobMoney.receivedFils)}
                  hint={lastReceived ? `Last on ${formatDate(lastReceived)}` : 'Nothing received yet'}
                  tone={jobMoney.receivedFils > 0 ? 'green' : undefined}
                />
                <Figure
                  label="Due"
                  value={money(jobMoney.dueFils)}
                  hint={jobMoney.dueFils > 0 ? 'Invoiced, not received' : counted.length > 0 ? 'All invoices paid' : 'No invoice yet'}
                  tone={jobMoney.dueFils > 0 ? 'amber' : undefined}
                />
                <Figure
                  label="Not invoiced yet"
                  value={jobMoney.toInvoiceFils == null ? '—' : money(jobMoney.toInvoiceFils)}
                  hint={jobMoney.toInvoiceFils == null
                    ? 'Needs a job total'
                    : jobMoney.overInvoicedFils > 0
                      ? `Invoiced ${money(jobMoney.overInvoicedFils)} above total`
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
              aria-label={`Received ${money(jobMoney.receivedFils)}, due ${money(jobMoney.dueFils)}, of ${money(bar)}`}
              className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted"
            >
              <span className="bg-emerald-600" style={{ width: share(jobMoney.receivedFils) }} />
              <span className="bg-amber-500" style={{ width: share(jobMoney.dueFils) }} />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {Math.floor((jobMoney.receivedFils / bar) * 100)}% {total == null ? 'of the invoices ' : ''}received. Invoiced {money(jobMoney.invoicedFils)} with VAT.
            </p>
          </div>
        ) : null}
      </section>

      {jobMoney ? (
        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <h3 className={HEADING}>Invoices</h3>
          {invoices.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No invoice or proforma for this job yet.</p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className={HEAD}>
                  <tr>
                    <th className="px-3 py-2 font-medium">Invoice</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 text-right font-medium">Received</th>
                    <th className="px-3 py-2 text-right font-medium">Due</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => {
                    const href = invoice.href;
                    const others = invoice.jobNumbers.filter((number) => number !== job.jobNumber);
                    return (
                      <tr
                        key={invoice.id}
                        {...(href ? { role: 'link', tabIndex: 0, 'data-nav-href': href, 'aria-label': `Open ${invoice.reference}`, onClick: () => router.push(href) } : {})}
                        onKeyDown={openOnEnter(href)}
                        className={cn('border-t border-border transition-colors', href && 'cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none')}
                      >
                        <td className="px-3 py-2">
                          <p className="whitespace-nowrap font-medium">{invoice.reference}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(invoice.occurredOn)}
                            {others.length > 0 ? <span title={others.join(', ')}> · Shared with {others.length === 1 ? others[0] : `${others.length} jobs`}</span> : null}
                          </p>
                        </td>
                        <td className={cn('whitespace-nowrap px-3 py-2 text-right tabular-nums', !invoice.counted && 'text-muted-foreground')}>{money(invoice.share.totalFils)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{invoice.counted ? money(invoice.share.paidFils) : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{invoice.counted ? money(invoice.share.openFils) : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2"><Badge label={invoice.status} variant={invoiceVariant(invoice.status)} /></td>
                        <td className="px-3 py-1.5 text-right">
                          {canReceive && invoice.share.openFils > 0 ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-3"
                              onClick={(event) => {
                                event.stopPropagation();
                                setReceiveId(invoice.id);
                              }}
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              Receive
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {shared ? (
            <p className="mt-2 text-xs text-muted-foreground">
              A shared invoice shows only this job&apos;s part, split by the job totals, or equally when a job has no total.
            </p>
          ) : null}
        </section>
      ) : null}

      {variations.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <h3 className={HEADING}>Variations</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Each has its own figures. They are not in the figures above.</p>
          <div className="mt-3 overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead className={HEAD}>
                <tr>
                  <th className="px-3 py-2 font-medium">Variation</th>
                  {canViewTotals ? <th className="px-3 py-2 text-right font-medium">Job total</th> : null}
                  {jobMoney ? <th className="px-3 py-2 text-right font-medium">Received</th> : null}
                  {jobMoney ? <th className="px-3 py-2 text-right font-medium">Due</th> : null}
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {variations.map(({ job: item, money: figures }) => (
                  <tr
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Show ${item.jobNumber}`}
                    onClick={() => onSelect(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') onSelect(item.id);
                    }}
                    className="cursor-pointer border-t border-border transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  >
                    <td className="px-3 py-2 font-medium">{item.jobNumber}</td>
                    {canViewTotals ? <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{item.totalFils == null ? '—' : money(item.totalFils)}</td> : null}
                    {figures ? <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(figures.receivedFils)}</td> : null}
                    {figures ? <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(figures.dueFils)}</td> : null}
                    <td className="px-3 py-2"><StatusBadge status={item.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
