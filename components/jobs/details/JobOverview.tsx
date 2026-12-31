'use client';

import { Eye } from 'lucide-react';
import { useRouter } from 'next/navigation';

import {
  UseBar,
  jobNumberCell,
  jobTable,
  jobTableHead,
  jobTableRow,
  signedAmount,
  varianceTone,
} from '@/components/jobs/details/JobDetailsParts';
import JobInfoCard from '@/components/jobs/details/JobInfoCard';
import type { JobCosting } from '@/components/jobs/details/useJobCosting';
import { materialCard, materialHeading, materialLink } from '@/components/materials/materialStyles';
import TransactionLedger from '@/components/transactions/TransactionLedger';
import { StatusBadge } from '@/components/ui/Badge';
import { ListTable } from '@/components/ui/ListTable';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { formatAmount, formatQuantity } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { cn } from '@/lib/utils';
import type { Job } from '@/store/api/endpoints/jobs';

const MATERIAL_ROWS = 10;
const RECENT_ROWS = 5;

function MaterialUse({ costing, nothingPicked, href, onOpen }: { costing: JobCosting; nothingPicked: boolean; href: string; onOpen: () => void }) {
  const { rows, loading, hasBudget, budgetProblem } = costing;
  const showCost = useCanViewMaterialCost();
  // The materials with the most money in them, or the largest quantity where the cost is hidden, in the order of the full table.
  const size = (row: (typeof rows)[number]) => (showCost ? Math.max(row.budgetCost, row.actualCost) : Math.max(row.budgetQty, row.actualQty));
  const biggest = new Set(
    [...rows].sort((a, b) => size(b) - size(a)).slice(0, MATERIAL_ROWS),
  );
  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="flex items-center justify-between gap-3 px-2.5 pb-1">
        <h2 className={materialHeading}>Material: budget and use</h2>
        <button type="button" className={materialLink} data-nav-href={href} onClick={onOpen}>
          {rows.length > MATERIAL_ROWS ? `View all ${rows.length}` : 'Full table'}
        </button>
      </div>
      {nothingPicked ? (
        <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">No jobs picked in Scope.</p>
      ) : loading ? (
        <Skeleton className="m-2.5 h-32" />
      ) : (
        <>
          {budgetProblem ? <p className="px-2.5 py-1 text-xs text-amber-800 dark:text-amber-200/90">{budgetProblem}</p> : null}
          {rows.length === 0 ? (
            <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">No budget or consumption recorded yet.</p>
          ) : (
            <ListTable>
              <table className={jobTable}>
                <thead className={jobTableHead}>
                  <tr>
                    <th>Material</th>
                    {hasBudget ? <th className="w-[26%]">Used</th> : null}
                    <th className="text-right">{hasBudget ? 'Actual / budget qty' : 'Actual qty'}</th>
                    {showCost ? <th className="text-right">{hasBudget ? 'Cost variance' : 'Actual cost'}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.filter((row) => biggest.has(row)).map((row) => {
                    const used = row.budgetQty > 0 ? (row.actualQty / row.budgetQty) * 100 : null;
                    const variance = row.actualCost - row.budgetCost;
                    return (
                      <tr key={row.materialId} className={jobTableRow}>
                        <td className="font-medium text-foreground">{row.materialName}</td>
                        {hasBudget ? (
                          <td>
                            {used == null ? (
                              <span className="text-xs text-muted-foreground">Not in budget</span>
                            ) : (
                              <div className="flex min-w-24 items-center gap-2.5">
                                <UseBar percent={used} className="flex-1" />
                                <span className="w-10 shrink-0 text-right text-xs tabular-nums">{Math.round(used)}%</span>
                              </div>
                            )}
                          </td>
                        ) : null}
                        <td className={jobNumberCell}>
                          {formatQuantity(row.actualQty)}{hasBudget ? ` / ${formatQuantity(row.budgetQty)}` : ''} {row.unit}
                        </td>
                        {showCost ? (
                          <td className={cn(jobNumberCell, hasBudget && varianceTone(variance))}>{hasBudget ? signedAmount(variance) : signedAmount(row.actualCost).replace('+', '')}</td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ListTable>
          )}
        </>
      )}
    </section>
  );
}

/** Material cost of the parent job and each variation, with the same costing method as the figures above. */
function VariationCosts({ job, variations, costing }: { job: Job; variations: Job[]; costing: JobCosting }) {
  const router = useRouter();
  const currencyCode = useCompanyCurrency();
  const showCost = useCanViewMaterialCost();
  const costById = new Map(costing.data?.jobCosts.map((row) => [row.jobId, row.cost]));
  const total = costing.data?.totalCost ?? 0;
  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <h2 className={cn(materialHeading, 'px-2.5 pb-1')}>Parent job and variations</h2>
      <ListTable>
        <table className={jobTable}>
          <thead className={jobTableHead}>
            <tr>
              <th>Job</th>
              {showCost ? (
                <>
                  <th className="text-right">Material cost</th>
                  <th className="text-right">% of cost</th>
                </>
              ) : null}
              <th>Status</th>
              <RowActionsHead />
            </tr>
          </thead>
          <tbody>
            {[job, ...variations].map((item) => {
              const own = item.id === job.id;
              const href = `/customers/jobs/${item.id}`;
              const cost = costById.get(item.id);
              return (
                <tr
                  key={item.id}
                  data-nav-href={own ? undefined : href}
                  {...(own ? undefined : openOnDoubleClick(() => router.push(href)))}
                  className={cn(jobTableRow, 'bg-card transition-colors', !own && 'cursor-pointer hover:bg-muted/40')}
                >
                  <td>
                    <p className="font-medium text-foreground">{item.jobNumber}</p>
                    <p className="line-clamp-1 break-words text-xs text-muted-foreground">{own ? 'Parent job itself' : item.description || 'No description'}</p>
                  </td>
                  {showCost ? (
                    <>
                      <td className={jobNumberCell}>
                        {costing.loading ? '…' : cost == null ? <span className="text-muted-foreground">Not in scope</span> : formatAmount(cost, currencyCode)}
                      </td>
                      <td className={cn(jobNumberCell, 'text-muted-foreground')}>{!costing.loading && cost != null && total > 0 ? `${((cost / total) * 100).toFixed(1)}%` : '—'}</td>
                    </>
                  ) : null}
                  <td><StatusBadge status={item.status} /></td>
                  <RowActionsCell actions={[!own && { label: 'View', icon: Eye, href }]} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </ListTable>
    </section>
  );
}

export default function JobOverview({ job, variations, costing, jobIds, nothingPicked, tabHref, onOpenTab }: {
  job: Job;
  variations: Job[];
  costing: JobCosting;
  jobIds: string[] | undefined;
  nothingPicked: boolean;
  tabHref: (tab: 'costing' | 'transactions') => string;
  onOpenTab: (tab: 'costing' | 'transactions') => void;
}) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <MaterialUse costing={costing} nothingPicked={nothingPicked} href={tabHref('costing')} onOpen={() => onOpenTab('costing')} />
        {variations.length > 0 ? <VariationCosts job={job} variations={variations} costing={costing} /> : null}
        <section className={cn(materialCard, 'p-3.5')}>
          <div className="flex items-center justify-between gap-3 px-2.5 pb-1">
            <h2 className={materialHeading}>Recent transactions</h2>
            <button type="button" className={materialLink} data-nav-href={tabHref('transactions')} onClick={() => onOpenTab('transactions')}>View all</button>
          </div>
          {nothingPicked ? (
            <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">No jobs picked in Scope.</p>
          ) : (
            <TransactionLedger jobId={job.id} jobIds={jobIds} recent={RECENT_ROWS} />
          )}
        </section>
      </div>
      <JobInfoCard job={job} />
    </div>
  );
}
