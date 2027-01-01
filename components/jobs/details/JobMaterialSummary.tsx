'use client';

import { jobNumberCell, jobTable, jobTableHead, jobTableRow } from '@/components/jobs/details/JobDetailsParts';
import { JobExportMenu, useJobReportHead } from '@/components/jobs/details/JobExport';
import { WorkmanshipTable } from '@/components/jobs/details/JobWorkmanship';
import { materialCard, materialHeading } from '@/components/materials/materialStyles';
import { ListTable } from '@/components/ui/ListTable';
import { Button } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { jobCostTotals, materialGapText, totalMaterialValue, workmanshipGapTexts } from '@/lib/jobs/jobCostSummary';
import { jobCostReport } from '@/lib/jobs/jobReports';
import { formatAmount, formatQuantity } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { cn } from '@/lib/utils';
import type { Job } from '@/store/api/endpoints/jobs';
import { useGetJobWorkmanshipQuery } from '@/store/hooks';

type MaterialSummary = {
  materialId: string;
  materialName: string;
  unit: string;
  dispatched: number;
  returned: number;
  netConsumed: number;
  netCost: number | null;
};

const message = 'px-2.5 py-8 text-center text-sm text-muted-foreground';
const gapText = 'text-xs text-amber-800 dark:text-amber-200/90';

/** Material summary tab: the materials of the job, the workmanship, and what both cost together. */
export default function JobMaterialSummary({ job, jobIds, rows, failed, scopeNote }: {
  job: Job;
  jobIds: string[] | undefined;
  rows: MaterialSummary[] | undefined;
  failed: boolean;
  scopeNote: string | null;
}) {
  const head = useJobReportHead(job);
  const currencyCode = useCompanyCurrency();
  const showCost = useCanViewMaterialCost();
  // Same request as the Workmanship tab without dates, so both show the same figures.
  const { currentData: workmanship, isError, isFetching, refetch } = useGetJobWorkmanshipQuery(
    { jobId: job.id, jobIds, from: '', to: '' },
    { refetchOnMountOrArgChange: 30 },
  );
  const workmanshipFailed = isError && !isFetching;
  const ready = !failed && !isError && rows !== undefined && workmanship !== undefined;
  const costs = ready ? jobCostTotals(rows, showCost, workmanship) : null;
  const materialGap = rows ? materialGapText(rows, showCost) : null;
  const workmanshipGaps = workmanship ? workmanshipGapTexts(workmanship) : [];
  const empty = ready && rows.length === 0 && workmanship.employees.length === 0;

  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pb-1">
        <h2 className={materialHeading}>Material summary</h2>
        <JobExportMenu build={() => jobCostReport({ ...head, scope: scopeNote }, rows!, showCost, workmanship!)} disabled={!ready || empty} />
      </div>
      {failed ? (
        <p className={message}>Could not load the materials.</p>
      ) : !rows ? (
        <Skeleton className="m-2.5 h-32" />
      ) : rows.length === 0 ? (
        <p className={message}>No materials dispatched yet.</p>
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
      {!costs && materialGap ? <p className={cn(gapText, 'px-2.5 pt-2')}>{materialGap}</p> : null}

      <div className="mt-4 border-t border-(--border-soft) pt-3.5">
        <h2 className={cn(materialHeading, 'px-2.5 pb-1')}>Workmanship</h2>
        {workmanshipFailed ? (
          <div className={message}>
            <p>Could not load the workmanship. There is no total cost or export without it.</p>
            <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : !workmanship ? (
          <Skeleton className="m-2.5 h-32" />
        ) : workmanship.employees.length === 0 ? (
          <p className={message}>No attendance on this job yet.</p>
        ) : (
          <WorkmanshipTable data={workmanship} totalLabel="Total workmanship" />
        )}
        {!costs && !workmanshipFailed ? workmanshipGaps.map((text) => <p key={text} className={cn(gapText, 'px-2.5 pt-2')}>{text}</p>) : null}
      </div>

      {costs ? (
        <div className="mt-4 flex flex-wrap items-start justify-between gap-x-8 gap-y-3 border-t border-(--border-soft) px-2.5 pt-3.5">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className={materialHeading}>Total cost</h2>
            {[materialGap, ...workmanshipGaps].map((text) => (text ? <p key={text} className={cn(gapText, 'mt-1')}>{text}</p> : null))}
          </div>
          <dl className="w-full text-sm tabular-nums sm:w-80">
            {[['Material total', costs.material] as const, ['Workmanship total', costs.workmanship] as const].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 py-1.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="whitespace-nowrap text-foreground">{formatAmount(value, currencyCode)}</dd>
              </div>
            ))}
            <div className="mt-1 flex justify-between gap-4 border-t border-(--border-soft) pt-2.5 text-base font-semibold text-foreground">
              <dt>Total cost</dt>
              <dd className="whitespace-nowrap">{formatAmount(costs.total, currencyCode)}</dd>
            </div>
          </dl>
        </div>
      ) : null}
    </section>
  );
}
