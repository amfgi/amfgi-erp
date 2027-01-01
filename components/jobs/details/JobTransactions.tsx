'use client';

import { useMemo, useState } from 'react';

import { JobDateRange, JobExportMenu, useJobReportHead } from '@/components/jobs/details/JobExport';
import { materialCard, materialHeading } from '@/components/materials/materialStyles';
import TransactionLedger, { takesStockOut } from '@/components/transactions/TransactionLedger';
import { dayRangeMoments, transactionsReport, type DayRange } from '@/lib/jobs/jobReports';
import { cn } from '@/lib/utils';
import type { Job } from '@/store/api/endpoints/jobs';
import { useGetTransactionsByJobQuery, useLazyGetTransactionsByJobQuery } from '@/store/hooks';

/** The most the server gives at once. */
const EXPORT_PAGE = 200;

/** Transactions tab: the ledger, its dates, and an export of every entry in them. */
export default function JobTransactions({ job, jobIds, scopeNote }: { job: Job; jobIds: string[] | undefined; scopeNote: string | null }) {
  const [range, setRange] = useState<DayRange>({ from: '', to: '' });
  const moments = useMemo(() => dayRangeMoments(range), [range]);
  const head = useJobReportHead(job);
  const scope = { jobId: job.id, jobIds, ...moments };
  // The same request as the ledger's first page, so it is not sent twice.
  const { currentData } = useGetTransactionsByJobQuery({ ...scope, limit: 100, offset: 0 });
  const [loadPage] = useLazyGetTransactionsByJobQuery();

  const build = async () => {
    // The screen shows the entries page by page, the file holds all of them.
    const rows = new Map<string, NonNullable<typeof currentData>['items'][number]>();
    for (let offset = 0, total = 1; offset < total; offset += EXPORT_PAGE) {
      const page = await loadPage({ ...scope, limit: EXPORT_PAGE, offset }).unwrap();
      page.items.forEach((row) => rows.set(row.id, row));
      total = page.total;
    }
    return transactionsReport({ ...head, scope: scopeNote }, [...rows.values()], range, takesStockOut);
  };

  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2.5 pb-1">
        <h2 className={materialHeading}>Transactions</h2>
        <div className="flex flex-wrap items-center gap-3">
          <JobDateRange value={range} onChange={setRange} />
          <JobExportMenu build={build} disabled={!currentData || currentData.total === 0} />
        </div>
      </div>
      <TransactionLedger {...scope} />
    </section>
  );
}
