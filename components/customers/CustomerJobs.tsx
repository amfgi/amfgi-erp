'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';

import CustomerJobDetail from '@/components/customers/CustomerJobDetail';
import JobDeleteModal from '@/components/jobs/JobDeleteModal';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Select } from '@/components/ui/shadcn/select';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { sumJobMoney, type JobCost, type JobInvoiceShare, type JobMoney, type JobTotalSource } from '@/lib/customers/customerJobMoney';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { useGlobalContextMenu } from '@/providers/ContextMenuProvider';

export type CustomerJob = {
  id: string;
  jobNumber: string;
  parentJobId: string | null;
  projectName: string | null;
  description: string | null;
  site: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'ON_HOLD' | 'CANCELLED';
  startDate: string | null;
  endDate: string | null;
  lpoNumber: string | null;
  lpoDate: string | null;
  quotationNumber: string | null;
  quotationDate: string | null;
  projectType: string | null;
  projectQtyArea: string | null;
  contactPerson: string | null;
  salesPerson: string | null;
  progressPercent: number;
  isProvisional: boolean;
  /** The job's own value. */
  valueFils: number | null;
  valueSource: JobTotalSource | null;
  /** On a variation: its value is extra work on top of the parent job. */
  addsToParent: boolean;
  /** The value with the variations. */
  totalFils: number | null;
  /** The job's own material cost. Null when this user may not see it. */
  cost: JobCost | null;
};

type JobInvoice = {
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
};

/** An invoice as one job sees it. */
export type CustomerJobInvoiceRow = Omit<JobInvoice, 'shares'> & { share: JobInvoiceShare };

type JobsData = {
  canViewTotals: boolean;
  jobs: CustomerJob[];
  /** Null when this user may not see payments. */
  invoices: JobInvoice[] | null;
  unlinkedDueFils: number;
};

const DUE = 'DUE';
const STATUS_OPTIONS = [
  { value: 'ALL', label: 'All jobs' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

function matches(job: CustomerJob, money: JobMoney | null, query: string, status: string) {
  if (status === DUE ? !money || money.dueFils <= 0 : status !== 'ALL' && job.status !== status) return false;
  if (!query) return true;
  return [job.jobNumber, job.projectName, job.description, job.site, job.lpoNumber]
    .some((value) => (value ?? '').toLowerCase().includes(query));
}

/** Parent jobs in their order, each followed by its variations. */
function inFamilies(jobs: CustomerJob[]): Array<{ job: CustomerJob; nested: boolean }> {
  const mainIds = new Set(jobs.filter((job) => !job.parentJobId).map((job) => job.id));
  return jobs
    // A variation whose main job belongs to another customer still needs a row of its own.
    .filter((job) => !job.parentJobId || !mainIds.has(job.parentJobId))
    .flatMap((job) => [
      { job, nested: false },
      ...jobs
        .filter((item) => item.parentJobId === job.id)
        .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber, undefined, { numeric: true }))
        .map((item) => ({ job: item, nested: true })),
    ]);
}

export default function CustomerJobs({
  customerId,
  createHref,
  canReceive,
  jobId,
  jobHref,
  onJobChange,
  onChanged,
}: {
  customerId: string;
  /** Null when this user may not create jobs. */
  createHref: string | null;
  /** Payments can be received here. */
  canReceive: boolean;
  /** The job picked in the list. Empty until one is picked. */
  jobId: string;
  jobHref: (jobId: string) => string;
  onJobChange: (jobId: string) => void;
  onChanged: () => void;
}) {
  const currencyCode = useCompanyCurrency();
  const router = useRouter();
  const { data: session } = useSession();
  const { openMenu } = useGlobalContextMenu();
  const isAdmin = session?.user?.isSuperAdmin ?? false;
  const permissions = (session?.user?.permissions ?? []) as string[];
  const canEditJob = isAdmin || permissions.includes('job.edit');
  const canDeleteJob = isAdmin || permissions.includes('job.delete');
  const [data, setData] = useState<JobsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('ALL');
  const [deleteTarget, setDeleteTarget] = useState<CustomerJob | null>(null);
  const topRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/customers/${customerId}/jobs`, { cache: 'no-store' }).catch(() => null);
    const json = res ? await readApiJson<JobsData>(res) : null;
    if (!res?.ok || !json?.success || !json.data) {
      toast.error(json?.error ?? 'Could not load jobs');
      setFailed(true);
      return;
    }
    setFailed(false);
    setData(json.data);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = useCallback(() => {
    void load();
    onChanged();
  }, [load, onChanged]);

  const closeDelete = useCallback(() => {
    setDeleteTarget(null);
    changed();
  }, [changed]);

  /** Invoices and figures of each job. */
  const byJob = useMemo(() => {
    const invoicesOf = new Map<string, CustomerJobInvoiceRow[]>();
    for (const { shares, ...invoice } of data?.invoices ?? []) {
      for (const share of shares) {
        invoicesOf.set(share.jobId, [...(invoicesOf.get(share.jobId) ?? []), { ...invoice, share }]);
      }
    }
    return new Map((data?.jobs ?? []).map((job) => {
      const invoices = invoicesOf.get(job.id) ?? [];
      const money = data?.invoices
        ? sumJobMoney(job.totalFils, invoices.filter((invoice) => invoice.counted).map((invoice) => invoice.share))
        : null;
      return [job.id, { invoices, money }];
    }));
  }, [data]);

  const jobs = useMemo(() => data?.jobs ?? [], [data]);
  const rows = useMemo(() => inFamilies(jobs), [jobs]);
  const variationIds = useMemo(() => new Set(rows.filter((row) => row.nested).map((row) => row.job.id)), [rows]);
  /** The bill is on the parent job, so a variation has no received or due of its own. */
  const moneyOf = (id: string) => (variationIds.has(id) ? null : byJob.get(id)?.money ?? null);
  const needle = query.trim().toLowerCase();
  const shown = rows.filter(({ job }) => matches(job, moneyOf(job.id), needle, status));
  const picked = jobs.find((job) => job.id === jobId) ?? null;
  // On a wide screen the first job is open until one is picked. On a phone the list comes first.
  const selected = picked ?? shown[0]?.job ?? null;
  const dueFils = [...byJob.values()].reduce((sum, item) => sum + (item.money?.dueFils ?? 0), 0);
  const mainCount = jobs.filter((job) => !job.parentJobId).length;
  const variationCount = jobs.length - mainCount;

  const select = (id: string) => {
    onJobChange(id);
    // On a phone the detail takes the place of the list, so it must start at its top.
    if (window.matchMedia('(max-width: 1023px)').matches) {
      window.requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: 'start' }));
    }
  };

  const openJobMenu = (job: CustomerJob, event: MouseEvent) => {
    event.preventDefault();
    const href = `/customers/jobs/${job.id}`;
    const box = event.currentTarget.getBoundingClientRect();
    const click = event.type === 'click';
    const options: Array<{ label: string; action: () => void; danger?: boolean }> = [
      // The More button sits beside the Job ledger button.
      ...(click ? [] : [{ label: 'Open job ledger', action: () => router.push(href) }]),
      ...(canEditJob ? [{ label: 'Edit job', action: () => router.push(`/customers/jobs/form?mode=edit&id=${job.id}&customerId=${customerId}`) }] : []),
      ...(createHref && !job.parentJobId
        ? [{ label: 'Create variation', action: () => router.push(`/customers/jobs/form?mode=variation&parentJobId=${job.id}&customerId=${customerId}`) }]
        : []),
      ...(canDeleteJob ? [{ label: 'Delete job', action: () => setDeleteTarget(job), danger: true }] : []),
    ];
    openMenu(
      click ? box.left : event.clientX,
      click ? box.bottom + 4 : event.clientY,
      options.flatMap((option, index) => (index < options.length - 1 ? [option, { divider: true }] : [option])),
      click ? undefined : jobHref(job.id),
    );
  };

  const moneyLine = (job: CustomerJob, nested: boolean) => {
    if (nested) return job.cost ? <span className="text-muted-foreground">Cost {formatCurrency(job.cost.costFils / 100, currencyCode)}</span> : null;
    const money = moneyOf(job.id);
    if (!money) return null;
    if (money.dueFils > 0) {
      return <span className="font-medium text-amber-800 dark:text-amber-200">Due {formatCurrency(money.dueFils / 100, currencyCode)}</span>;
    }
    if (money.invoicedFils > 0) return <span className="text-emerald-700 dark:text-emerald-400">No due</span>;
    return <span className="text-muted-foreground">Not invoiced</span>;
  };

  return (
    <section ref={topRef} className="grid scroll-mt-4 items-start gap-4 lg:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)]">
      <div className={cn('flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)]', picked && 'hidden lg:flex')}>
        <div className="flex flex-col gap-3 border-b border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold">Jobs</h2>
              {data ? (
                <p className="text-xs text-muted-foreground">
                  {mainCount} job{mainCount === 1 ? '' : 's'}
                  {variationCount > 0 ? `, ${variationCount} variation${variationCount === 1 ? '' : 's'}` : ''}
                  {data.invoices ? <span className="block">Due {formatCurrency(dueFils / 100, currencyCode)}</span> : null}
                </p>
              ) : null}
            </div>
            {createHref ? (
              <Button type="button" size="sm" className="shrink-0" data-nav-href={createHref} onClick={() => router.push(createHref)}>
                Create job
              </Button>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} className="h-8 min-w-0 flex-1" aria-label="Search jobs" placeholder="Job, project, site, LPO…" />
            <Select value={status} onChange={(event) => setStatus(event.target.value)} className="h-8 w-28 shrink-0 py-0" aria-label="Filter jobs">
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
              {data?.invoices ? <option value={DUE}>With due</option> : null}
            </Select>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {data == null && !failed ? (
            Array.from({ length: 5 }).map((_, index) => (
              <div key={`skeleton-${index}`} className="border-b border-border p-3"><Skeleton className="h-10 w-full" /></div>
            ))
          ) : shown.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {data == null ? 'Could not load jobs.' : jobs.length > 0 ? 'No jobs match.' : 'No jobs for this customer yet.'}
            </p>
          ) : (
            <ul>
              {shown.map(({ job, nested }) => {
                const active = selected?.id === job.id;
                const detail = [job.projectName || job.description, job.site].filter(Boolean).join(' · ');
                return (
                  <li key={job.id} className="border-b border-border last:border-b-0">
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      data-nav-href={jobHref(job.id)}
                      onClick={() => select(job.id)}
                      onContextMenu={(event) => openJobMenu(job, event)}
                      className={cn(
                        'block w-full border-l-2 border-transparent py-2 pr-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/50',
                        nested ? 'pl-7' : 'pl-3',
                        active ? 'lg:border-emerald-600 lg:bg-emerald-500/10' : 'hover:bg-muted/50',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className={cn('min-w-0 truncate text-sm', nested ? 'font-medium' : 'font-semibold')} title={job.jobNumber}>{job.jobNumber}</span>
                        <StatusBadge status={job.status} />
                      </span>
                      <span className="mt-0.5 flex items-baseline justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-muted-foreground" title={detail || undefined}>{detail || 'No project name'}</span>
                        <span className="shrink-0 tabular-nums">{moneyLine(job, nested)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {data && data.unlinkedDueFils > 0 ? (
          <p className="border-t border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            {formatCurrency(data.unlinkedDueFils / 100, currencyCode)} more is due on invoices without a job.
          </p>
        ) : null}
      </div>

      <div className={cn('min-w-0', !picked && 'hidden lg:block')}>
        {selected ? (
          <CustomerJobDetail
            key={selected.id}
            job={selected}
            jobMoney={moneyOf(selected.id)}
            parent={jobs.find((job) => job.id === selected.parentJobId) ?? null}
            variations={rows.filter(({ job }) => job.parentJobId === selected.id).map(({ job }) => job)}
            invoices={byJob.get(selected.id)?.invoices ?? []}
            canViewTotals={data?.canViewTotals ?? false}
            canViewMoney={Boolean(data?.invoices)}
            canReceive={canReceive}
            editHref={canEditJob ? `/customers/jobs/form?mode=edit&id=${selected.id}&customerId=${customerId}` : null}
            onSelect={select}
            onBack={() => onJobChange('')}
            onMenu={canEditJob || canDeleteJob || createHref ? (event) => openJobMenu(selected, event) : null}
            onPaymentsChanged={changed}
          />
        ) : data == null && !failed ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : (
          <div className="rounded-2xl border border-dashed border-border bg-muted/30 p-10 text-center text-sm text-muted-foreground">
            {jobs.length > 0 ? 'Choose a job from the list.' : 'Job details and payments show here.'}
          </div>
        )}
      </div>

      <JobDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={closeDelete}
        job={deleteTarget}
        canEdit={canEditJob}
      />
    </section>
  );
}
