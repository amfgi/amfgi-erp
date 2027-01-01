'use client';

import { useCallback, useEffect, useState } from 'react';
import { Eye, HandCoins } from 'lucide-react';
import { useRouter } from 'next/navigation';

import { JobExportMenu, useJobReportHead } from '@/components/jobs/details/JobExport';
import { JobFigure, jobNumberCell, jobTable, jobTableHead, jobTableRow } from '@/components/jobs/details/JobDetailsParts';
import { materialCard, materialHeading, materialLink } from '@/components/materials/materialStyles';
import InvoiceDocumentModal from '@/components/sales/InvoiceDocumentModal';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { ListTable } from '@/components/ui/ListTable';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { sumJobMoney, type JobInvoiceShare, type JobTotalSource } from '@/lib/customers/customerJobMoney';
import { paymentsReport } from '@/lib/jobs/jobReports';
import { formatAmount } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';
import type { Job } from '@/store/api/endpoints/jobs';

/** The part of the customer's Jobs tab data that is used here. */
type CustomerJobsData = {
  jobs: Array<{ id: string; parentJobId: string | null; valueSource: JobTotalSource | null; addsToParent: boolean; totalFils: number | null }>;
  invoices: Array<{
    id: string;
    reference: string;
    occurredOn: string;
    status: string;
    counted: boolean;
    lastReceivedOn: string | null;
    href: string | null;
    jobNumbers: string[];
    variationNumbers: string[];
    shares: JobInvoiceShare[];
  }> | null;
};

const STATUS_VARIANT: Record<string, BadgeVariant> = { Paid: 'green', 'Part paid': 'blue', Unpaid: 'red', Draft: 'yellow' };

/** Invoiced, received and due on a parent job, worked out as on the customer's Jobs tab. */
function ParentPayments({ job, canReceive }: { job: Job; canReceive: boolean }) {
  const router = useRouter();
  const currencyCode = useCompanyCurrency();
  const head = useJobReportHead(job);
  const [data, setData] = useState<CustomerJobsData | null>(null);
  const [receiveId, setReceiveId] = useState<string | null>(null);
  /** Goes up after a payment, to load the figures again. */
  const [version, setVersion] = useState(0);
  const paymentsChanged = useCallback(() => setVersion((current) => current + 1), []);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    void (async () => {
      const res = await fetch(`/api/customers/${job.customerId}/jobs`, { cache: 'no-store' }).catch(() => null);
      const json = res ? await readApiJson<CustomerJobsData>(res) : null;
      if (stale) return;
      if (res?.ok && json?.data) setData(json.data);
      else setProblem(res?.status === 403 ? 'You do not have permission to see payments.' : 'Could not load the payments.');
    })();
    return () => {
      stale = true;
    };
  }, [job.customerId, version]);

  if (problem || (data && !data.invoices)) {
    return <p className={cn(materialCard, 'p-6 text-center text-sm text-muted-foreground')}>{problem ?? 'You do not have permission to see payments.'}</p>;
  }
  if (!data?.invoices) return <Skeleton className="h-56 rounded-2xl" />;

  const row = data.jobs.find((item) => item.id === job.id);
  const total = row?.totalFils ?? null;
  const invoices = data.invoices.flatMap(({ shares, ...invoice }) => {
    const share = shares.find((item) => item.jobId === job.id);
    return share ? [{ ...invoice, share }] : [];
  });
  const counted = invoices.filter((invoice) => invoice.counted);
  const sums = sumJobMoney(total, counted.map((invoice) => invoice.share));
  const lastReceived = counted.map((invoice) => invoice.lastReceivedOn ?? '').sort().at(-1);
  const extra = data.jobs.filter((item) => item.parentJobId === job.id && item.addsToParent).length;
  const money = (fils: number) => formatAmount(fils / 100, currencyCode);

  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="px-2.5 pb-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={materialHeading}>Invoices and payments</h2>
          <JobExportMenu build={() => paymentsReport(head, {
            totalFils: total,
            sums,
            invoices: invoices.map(({ share, ...invoice }) => ({
              ...invoice,
              variations: invoice.variationNumbers.join(', '),
              sharedWith: invoice.jobNumbers.filter((number) => number !== job.jobNumber).join(', '),
              totalFils: share.totalFils,
              paidFils: share.paidFils,
              openFils: share.openFils,
            })),
          })} />
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
          <JobFigure
            label="Job total"
            value={total == null ? 'Not set' : money(total)}
            hint={extra > 0 ? `With ${extra} variation${extra === 1 ? '' : 's'}` : row?.valueSource === 'work' ? 'Job work value' : row?.valueSource === 'lpo' ? 'LPO value' : 'No LPO value'}
          />
          <JobFigure label="Invoiced" value={money(sums.invoicedFils)} hint={counted.length > 0 ? 'With VAT' : 'No invoice yet'} />
          <JobFigure
            label="Received"
            value={money(sums.receivedFils)}
            hint={lastReceived ? `Last on ${formatDate(lastReceived)}` : 'Nothing received yet'}
            tone={sums.receivedFils > 0 ? 'text-emerald-800 dark:text-emerald-300' : undefined}
          />
          <JobFigure
            label="Due"
            value={money(sums.dueFils)}
            hint={sums.dueFils > 0 ? 'Invoiced, not received' : counted.length > 0 ? 'All invoices paid' : 'No invoice yet'}
            tone={sums.dueFils > 0 ? 'text-amber-800 dark:text-amber-200/90' : undefined}
          />
          <JobFigure
            label="Not invoiced yet"
            value={sums.toInvoiceFils == null ? '—' : money(sums.toInvoiceFils)}
            hint={sums.toInvoiceFils == null
              ? 'Needs a job total'
              : sums.overInvoicedFils > 0
                ? `Invoiced ${money(sums.overInvoicedFils)} above total`
                : sums.toInvoiceFils > 0 ? 'Job total less invoices' : 'Fully invoiced'}
          />
        </dl>
      </div>
      {invoices.length === 0 ? (
        <p className="border-t border-(--border-soft) px-2.5 py-6 text-center text-sm text-muted-foreground">No invoice or proforma for this job yet.</p>
      ) : (
        <ListTable>
          <table className={jobTable}>
            <thead className={jobTableHead}>
              <tr>
                <th>Invoice</th>
                <th className="text-right">Amount</th>
                <th className="text-right">Received</th>
                <th className="text-right">Due</th>
                <th>Status</th>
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
                    className={cn(jobTableRow, 'bg-card transition-colors', href && 'cursor-pointer hover:bg-muted/40')}
                  >
                    <td>
                      <p className="font-medium text-foreground">{invoice.reference}</p>
                      <p className="text-xs text-muted-foreground">
                        {[
                          formatDate(invoice.occurredOn),
                          invoice.variationNumbers.length > 0 ? `Made on ${invoice.variationNumbers.join(', ')}` : '',
                          others.length > 0 ? `Shared with ${others.join(', ')}` : '',
                        ].filter(Boolean).join(' · ')}
                      </p>
                    </td>
                    <td className={cn(jobNumberCell, !invoice.counted && 'text-muted-foreground')}>{money(invoice.share.totalFils)}</td>
                    <td className={jobNumberCell}>{invoice.counted ? money(invoice.share.paidFils) : '—'}</td>
                    <td className={jobNumberCell}>{invoice.counted ? money(invoice.share.openFils) : '—'}</td>
                    <td><Badge label={invoice.status} variant={STATUS_VARIANT[invoice.status] ?? 'gray'} /></td>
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
      {counted.some((invoice) => invoice.jobNumbers.length > 1) ? (
        <p className="px-2.5 pt-2 text-xs text-muted-foreground">
          A shared invoice shows only this job&apos;s part, split by the job totals, or equally when a job has no total.
        </p>
      ) : null}
      {receiveId ? (
        <InvoiceDocumentModal invoiceId={receiveId} canManage={canReceive} onClose={() => setReceiveId(null)} onChanged={paymentsChanged} />
      ) : null}
    </section>
  );
}

export default function JobPayments({ job, parentJobNumber, canReceive }: { job: Job; parentJobNumber: string | null; canReceive: boolean }) {
  const router = useRouter();
  if (!job.parentJobId) return <ParentPayments job={job} canReceive={canReceive} />;
  const href = `/customers/jobs/${job.parentJobId}?tab=payments`;
  return (
    <p className={cn(materialCard, 'p-6 text-center text-sm text-muted-foreground')}>
      Invoices and payments are on the parent job.{' '}
      <button type="button" className={materialLink} data-nav-href={href} onClick={() => router.push(href)}>Open {parentJobNumber ?? 'parent job'}</button>
    </p>
  );
}
