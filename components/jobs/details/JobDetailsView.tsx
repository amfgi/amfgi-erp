'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, BadgeCheck, MoreHorizontal, Pencil, SquarePen, Trash2 } from 'lucide-react';
import { useSession } from 'next-auth/react';

import {
  JobFigure,
  jobNumberCell,
  jobTable,
  jobTableHead,
  jobTableRow,
  signedAmount,
  varianceTone,
} from '@/components/jobs/details/JobDetailsParts';
import JobOverview from '@/components/jobs/details/JobOverview';
import { JobExportMenu, useJobReportHead } from '@/components/jobs/details/JobExport';
import JobPayments from '@/components/jobs/details/JobPayments';
import JobTransactions from '@/components/jobs/details/JobTransactions';
import JobWorkmanship from '@/components/jobs/details/JobWorkmanship';
import { useJobCosting } from '@/components/jobs/details/useJobCosting';
import JobConsumptionCostingSection from '@/components/jobs/JobConsumptionCostingSection';
import JobDeleteModal from '@/components/jobs/JobDeleteModal';
import JobPromoteModal from '@/components/jobs/JobPromoteModal';
import JobQuickEditModal from '@/components/jobs/JobQuickEditModal';
import JobScopeFilter, { type JobScopeOption } from '@/components/jobs/JobScopeFilter';
import JobSerialModal from '@/components/jobs/JobSerialModal';
import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import { materialCard, materialHeading, materialLink } from '@/components/materials/materialStyles';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { ListTable } from '@/components/ui/ListTable';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import Spinner from '@/components/ui/Spinner';
import { canManageAccounting } from '@/lib/accounting/access';
import { canViewCustomers } from '@/lib/auth/customerAccess';
import { canViewCustomerPayments } from '@/lib/customers/customerHistoryRules';
import { COSTING_METHODS, jobValueShown, movementByUnit } from '@/lib/jobs/jobCosting';
import { materialSummaryReport, totalMaterialValue } from '@/lib/jobs/jobReports';
import { canChangeJobSerial } from '@/lib/jobs/jobSerial';
import { formatAmount, formatQuantity } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { P } from '@/lib/permissions';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { salesAccess } from '@/lib/sales/access';
import { cn } from '@/lib/utils';
import { replaceUrlInPlace } from '@/lib/utils/inPlaceUrl';
import type { Job } from '@/store/api/endpoints/jobs';
import { useGetJobByIdQuery, useGetJobMaterialsQuery, useGetJobsQuery } from '@/store/hooks';

const JobCostEnginePage = dynamic(() => import('@/app/(app)/jobs/[id]/cost-engine/page'), {
  ssr: false,
  loading: () => (
    <div className="flex h-64 items-center justify-center">
      <Spinner size="lg" />
    </div>
  ),
});

const JOBS_URL = '/customers/jobs';

const TABS = [
  { id: 'overview', label: 'Overview', scoped: true },
  { id: 'costing', label: 'Budget vs consumption', scoped: true },
  { id: 'materials', label: 'Material summary', scoped: true },
  { id: 'workmanship', label: 'Workmanship', scoped: true },
  { id: 'transactions', label: 'Transactions', scoped: true },
  { id: 'progress', label: 'Progress', scoped: false },
  { id: 'entries', label: 'Quantity log', scoped: false },
  { id: 'payments', label: 'Payments', scoped: false },
] as const;

type TabId = (typeof TABS)[number]['id'];

function tabHref(jobId: string, tab: TabId) {
  return tab === 'overview' ? `${JOBS_URL}/${jobId}` : `${JOBS_URL}/${jobId}?tab=${tab}`;
}

type MaterialSummary = {
  materialId: string;
  materialName: string;
  unit: string;
  dispatched: number;
  returned: number;
  netConsumed: number;
  netCost: number | null;
};

function MaterialSummaryTable({ job, rows, failed, scopeNote }: { job: Job; rows: MaterialSummary[] | undefined; failed: boolean; scopeNote: string | null }) {
  const head = useJobReportHead(job);
  const currencyCode = useCompanyCurrency();
  const showCost = useCanViewMaterialCost();
  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pb-1">
        <h2 className={materialHeading}>Material summary</h2>
        <JobExportMenu build={() => materialSummaryReport({ ...head, scope: scopeNote }, rows ?? [], showCost)} disabled={failed || !rows?.length} />
      </div>
      {failed ? (
        <p className="px-2.5 py-8 text-center text-sm text-muted-foreground">Could not load the materials.</p>
      ) : !rows ? (
        <Skeleton className="m-2.5 h-32" />
      ) : rows.length === 0 ? (
        <p className="px-2.5 py-8 text-center text-sm text-muted-foreground">No materials dispatched yet.</p>
      ) : (
        <ListTable>
          <table className={jobTable}>
            <thead className={jobTableHead}>
              <tr>
                <th>Material</th>
                <th className="text-right">Dispatched</th>
                <th className="text-right">Returned</th>
                <th className="text-right">Net consumed</th>
                {showCost ? <th className="text-right" title="Cost of the dispatched material, less what was returned">Value</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.materialId} className={jobTableRow}>
                  <td><span className="font-medium text-foreground">{row.materialName}</span> <span className="text-xs text-muted-foreground">{row.unit}</span></td>
                  <td className={jobNumberCell}>{formatQuantity(row.dispatched)}</td>
                  <td className={jobNumberCell}>{formatQuantity(row.returned)}</td>
                  <td className={cn(jobNumberCell, 'font-semibold')}>{formatQuantity(row.netConsumed)}</td>
                  {showCost ? <td className={jobNumberCell}>{row.netCost == null ? '—' : formatAmount(row.netCost, currencyCode)}</td> : null}
                </tr>
              ))}
            </tbody>
            {showCost ? (
              <tfoot className="font-semibold">
                <tr className={cn(jobTableRow, 'bg-muted/60')}>
                  <td colSpan={4}>Total value</td>
                  <td className={jobNumberCell}>{formatAmount(totalMaterialValue(rows), currencyCode)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </ListTable>
      )}
    </section>
  );
}

function DetailsSkeleton() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-8" aria-busy="true" aria-label="Loading job">
      <div className={cn(materialCard, 'p-5 sm:p-6')}>
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="mt-2 h-4 w-48 max-w-full" />
        <div className="mt-5 grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-14" />)}
        </div>
      </div>
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}

export default function JobDetailsView({ jobId }: { jobId: string }) {
  const { data: job, isLoading } = useGetJobByIdQuery(jobId);
  const { data: jobs, isLoading: jobsLoading } = useGetJobsQuery();
  useBreadcrumbLabel(job?.jobNumber);

  if (isLoading || jobsLoading) return <DetailsSkeleton />;
  if (!job) {
    return (
      <div className={cn(materialCard, 'p-8 text-center')}>
        <p className="text-sm text-muted-foreground">Job not found.</p>
        <Link href={JOBS_URL} className={cn(materialLink, 'mt-3 inline-block')}>Back to jobs</Link>
      </div>
    );
  }
  return <JobDetails job={job} jobs={jobs ?? []} />;
}

function JobDetails({ job, jobs }: { job: Job; jobs: Job[] }) {
  const id = job.id;
  const router = useRouter();
  const searchParams = useSearchParams();
  const currencyCode = useCompanyCurrency();
  const { data: session } = useSession();
  const showCost = useCanViewMaterialCost();
  const user = { isSuperAdmin: session?.user?.isSuperAdmin ?? false, permissions: (session?.user?.permissions ?? []) as string[] };
  const can = (permission: string) => user.isSuperAdmin || user.permissions.includes(permission);
  const canEdit = can(P.JOB_EDIT);
  const canDelete = can(P.JOB_DELETE);
  const canOpenCustomer = canViewCustomers(user);
  const sales = salesAccess(user);
  const canSeePayments = canOpenCustomer && canViewCustomerPayments(sales, canManageAccounting(user));

  const [dialog, setDialog] = useState<'serial' | 'quickEdit' | 'promote' | 'delete' | null>(null);
  const closeDialog = useCallback(() => setDialog(null), []);

  const isVariation = Boolean(job.parentJobId);
  const parentJob = isVariation ? jobs.find((entry) => entry.id === job.parentJobId) : undefined;
  const parentJobNumber = parentJob?.jobNumber ?? job.parentJobNumber ?? null;
  const variations = useMemo(
    () =>
      isVariation
        ? []
        : jobs
            .filter((entry) => entry.parentJobId === id)
            .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber, undefined, { numeric: true })),
    [id, isVariation, jobs],
  );

  const scopeOptions = useMemo<JobScopeOption[]>(
    () => [job, ...variations].map((entry) => ({ id: entry.id, jobNumber: entry.jobNumber, description: entry.description, isParent: !entry.parentJobId })),
    [job, variations],
  );
  /** Jobs taken out of the scope, so a new variation counts from the start. */
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const jobIds = useMemo(
    () => (isVariation ? undefined : scopeOptions.map((option) => option.id).filter((optionId) => !leftOut.includes(optionId))),
    [isVariation, leftOut, scopeOptions],
  );
  const nothingPicked = jobIds?.length === 0;
  const filtered = jobIds !== undefined && jobIds.length < scopeOptions.length;

  const { currentData: materials, isError: materialsFailed } = useGetJobMaterialsQuery(jobIds ? { jobId: id, jobIds } : id, {
    skip: nothingPicked,
    refetchOnMountOrArgChange: 30,
  });
  const costing = useJobCosting({ jobId: id, jobIds, ready: true });

  const serialEditable = canChangeJobSerial(job, canEdit);
  const tabs = TABS.filter((item) => item.id !== 'payments' || canSeePayments);
  const tab = tabs.find((item) => item.id === searchParams.get('tab')) ?? tabs[0];
  const openTab = (next: TabId) => replaceUrlInPlace(tabHref(id, next));

  const budgetHref = `/stock/job-budget/${id}`;
  const variationHref = `${JOBS_URL}/form?mode=variation&parentJobId=${id}&customerId=${job.customerId}`;
  const editHref = `${JOBS_URL}/form?mode=edit&id=${id}`;

  const scopeNote = isVariation
    ? 'The budget is for the whole parent job. The consumption is for this variation only.'
    : filtered && !nothingPicked
      ? `Showing ${jobIds.length} of ${scopeOptions.length} jobs. The budget is still for the whole parent job.`
      : null;

  /** The jobs a report counts, when there is more than this one. */
  const jobsNote = scopeOptions.length > 1 && jobIds
    ? `Jobs: ${scopeOptions.filter((option) => jobIds.includes(option.id)).map((option) => option.jobNumber).join(', ')}`
    : null;

  const value = jobValueShown(job);
  const { totals, loading: costingLoading, hasBudget } = costing;
  const wait = (text: string) => (costingLoading ? '…' : nothingPicked ? '—' : text);
  const units = movementByUnit(materials ?? []);
  const itemCount = materials?.length ?? 0;
  const items = `${itemCount} item${itemCount === 1 ? '' : 's'}`;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-8">
      <div className={materialCard}>
        <div className="px-5 pb-4 pt-5 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
            <div className="min-w-0 flex-1 basis-72">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{job.jobNumber}</h1>
                {serialEditable ? (
                  <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="Change job serial" title="Change job serial" onClick={() => setDialog('serial')}>
                    <Pencil className="size-4" />
                  </Button>
                ) : null}
                <StatusBadge status={job.status} />
                {job.isProvisional && !isVariation ? <Badge label="Provisional" variant="yellow" /> : null}
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                  {isVariation ? (
                    <>
                      Variation of{' '}
                      <Link href={`${JOBS_URL}/${job.parentJobId}`} className="text-foreground underline-offset-2 hover:underline">{parentJobNumber ?? 'parent job'}</Link>
                    </>
                  ) : (
                    `Parent job · ${variations.length === 0 ? 'no variations' : `${variations.length} variation${variations.length === 1 ? '' : 's'}`}`
                  )}
                </span>
              </div>
              <p className="mt-1 max-w-4xl break-words text-sm text-(--foreground-soft)">{job.description || 'No work process details added yet.'}</p>
              <p className="mt-0.5 break-words text-sm text-muted-foreground">
                {canOpenCustomer ? (
                  <Link href={`/customers/${job.customerId}`} className={materialLink}>{job.customerName ?? 'Customer'}</Link>
                ) : (
                  <span className="font-medium text-foreground">{job.customerName ?? 'Unknown customer'}</span>
                )}
                {' · '}{job.site || 'Site not set'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" data-nav-href={budgetHref} onClick={() => router.push(budgetHref)}>
                {isVariation ? 'Costing & Budget' : 'Budget'}
              </Button>
              {isVariation ? null : (
                <Button type="button" variant="secondary" size="sm" data-nav-href={variationHref} onClick={() => router.push(variationHref)}>
                  Create variation
                </Button>
              )}
              {canEdit ? (
                <Button type="button" size="sm" data-nav-href={editHref} onClick={() => router.push(editHref)}>
                  <Pencil className="size-4" />
                  Edit
                </Button>
              ) : null}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="secondary" size="sm" aria-label="More actions">
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => router.push(JOBS_URL)}>
                    <ArrowLeft className="size-4" />
                    Back to jobs
                  </DropdownMenuItem>
                  {canEdit && job.isProvisional && !isVariation ? (
                    <DropdownMenuItem onSelect={() => setDialog('promote')}>
                      <BadgeCheck className="size-4" />
                      Confirm provisional job
                    </DropdownMenuItem>
                  ) : null}
                  {canEdit ? (
                    <DropdownMenuItem onSelect={() => setDialog('quickEdit')}>
                      <SquarePen className="size-4" />
                      Quick edit
                    </DropdownMenuItem>
                  ) : null}
                  {canDelete ? (
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog('delete')}>
                      <Trash2 className="size-4" />
                      {isVariation ? 'Delete variation' : 'Delete job'}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 md:grid-cols-3 xl:grid-cols-6">
            <JobFigure
              label="Job value"
              value={value ? formatAmount(value.value, currencyCode) : 'Not set'}
              tone={value ? undefined : 'font-medium text-muted-foreground'}
              hint={value ? (value.source === 'work' ? 'Job work value' : 'LPO value') : 'No work or LPO value'}
            />
            {showCost && (costingLoading || hasBudget) ? (
              <JobFigure
                label="Budget (quoted)"
                value={costingLoading ? '…' : formatAmount(totals.totalBudget, currencyCode)}
                hint={isVariation || filtered ? 'Whole parent job' : 'Material'}
              />
            ) : null}
            {showCost ? (
              <JobFigure
                label="Actual consumption"
                value={wait(formatAmount(totals.totalActual, currencyCode))}
                hint={COSTING_METHODS.find((item) => item.id === costing.method)?.label}
              />
            ) : null}
            {showCost && (costingLoading || hasBudget) ? (
              <>
                <JobFigure
                  label="Variance"
                  value={wait(signedAmount(totals.totalVariance, currencyCode))}
                  tone={costingLoading || nothingPicked ? undefined : varianceTone(totals.totalVariance)}
                  hint={wait(
                    Math.abs(totals.totalVariance) < 0.005
                      ? 'On budget'
                      : `${Math.abs(totals.totalVariancePct).toFixed(1)}% ${totals.totalVariance > 0 ? 'over' : 'under'} budget`,
                  )}
                />
                <JobFigure label="Budget consumed" value={wait(`${totals.consumptionPct.toFixed(1)}%`)} bar={costingLoading || nothingPicked ? 0 : totals.consumptionPct} />
              </>
            ) : null}
            <JobFigure
              label="Material consumed"
              value={nothingPicked || materialsFailed ? '—' : !materials ? '…' : units.length === 0 ? '0' : `${formatQuantity(units[0].net)} ${units[0].unit}`}
              hint={nothingPicked || !materials
                ? undefined
                : units.length === 0
                  ? 'Nothing dispatched yet'
                  : [
                      ...units.slice(1).map((row) => `${formatQuantity(row.net)} ${row.unit}`),
                      `${units.map((row) => (units.length > 1 ? `${formatQuantity(row.dispatched)} ${row.unit}` : formatQuantity(row.dispatched))).join(' + ')} dispatched`,
                      items,
                    ].join(', ')}
            />
          </dl>
        </div>

        <div className="flex flex-col border-t border-(--border-soft) px-5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6">
          <div role="tablist" aria-label="Job sections" className="flex min-w-0 gap-5 overflow-x-auto [scrollbar-width:none]">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab.id === item.id}
                data-nav-href={tabHref(id, item.id)}
                onClick={() => openTab(item.id)}
                className={cn(
                  'shrink-0 whitespace-nowrap border-b-2 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  tab.id === item.id
                    ? 'border-teal-700 text-foreground dark:border-teal-300/80'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          {tab.scoped && variations.length > 0 && jobIds ? (
            <div className="shrink-0 pb-2 pt-1 sm:py-1.5">
              <JobScopeFilter
                options={scopeOptions}
                selectedIds={jobIds}
                onChange={(next) => setLeftOut(scopeOptions.map((option) => option.id).filter((optionId) => !next.includes(optionId)))}
              />
            </div>
          ) : null}
        </div>
      </div>

      {scopeNote && tab.scoped ? <p className="-my-1.5 px-1 text-xs text-amber-800 dark:text-amber-200/90">{scopeNote}</p> : null}

      {nothingPicked && tab.scoped && tab.id !== 'overview' ? (
        <p className={cn(materialCard, 'p-8 text-center text-sm text-muted-foreground')}>No jobs picked. Pick at least one job in Scope.</p>
      ) : (
        <>
          {tab.id === 'overview' ? (
            <JobOverview
              job={job}
              variations={variations}
              costing={costing}
              jobIds={jobIds}
              nothingPicked={nothingPicked}
              tabHref={(next) => tabHref(id, next)}
              onOpenTab={openTab}
            />
          ) : null}
          {tab.id === 'costing' ? <JobConsumptionCostingSection job={job} costing={costing} scopeNote={scopeNote} jobsNote={jobsNote} /> : null}
          {tab.id === 'materials' ? <MaterialSummaryTable job={job} rows={materials} failed={materialsFailed} scopeNote={jobsNote} /> : null}
          {tab.id === 'workmanship' ? <JobWorkmanship job={job} jobIds={jobIds} scopeNote={jobsNote} /> : null}
          {tab.id === 'transactions' ? <JobTransactions job={job} jobIds={jobIds} scopeNote={jobsNote} /> : null}
        </>
      )}
      {tab.id === 'progress' ? <JobCostEnginePage embeddedTab="progress" /> : null}
      {tab.id === 'entries' ? <JobCostEnginePage embeddedTab="entries" /> : null}
      {tab.id === 'payments' ? <JobPayments job={job} parentJobNumber={parentJobNumber} canReceive={sales.purchaseOrdersManage} /> : null}

      {serialEditable ? <JobSerialModal jobId={id} jobNumber={job.jobNumber} isOpen={dialog === 'serial'} onClose={closeDialog} /> : null}
      <JobQuickEditModal isOpen={dialog === 'quickEdit'} onClose={closeDialog} job={job} />
      <JobPromoteModal isOpen={dialog === 'promote'} onClose={closeDialog} job={job} />
      <JobDeleteModal isOpen={dialog === 'delete'} onClose={closeDialog} onDeleted={() => router.replace(JOBS_URL)} job={job} canEdit={canEdit} />
    </div>
  );
}
