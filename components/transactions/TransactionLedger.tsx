'use client';

import { useState } from 'react';

import { jobNumberCell, jobTable, jobTableHead, jobTableRow } from '@/components/jobs/details/JobDetailsParts';
import { StatusBadge } from '@/components/ui/Badge';
import { ListTable } from '@/components/ui/ListTable';
import { Button } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { formatQuantity } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import { useGetTransactionsByJobQuery } from '@/store/hooks';

const PAGE_SIZE = 100;
/** Entries that take stock out. The others bring it back. */
const OUT_TYPES = ['STOCK_OUT', 'TRANSFER_OUT'];

export function takesStockOut(type: string) {
  return OUT_TYPES.includes(type);
}

/** `since` and `before` are moments. Without them every date is shown. */
type Scope = { jobId: string; jobIds?: string[]; since?: string; before?: string };

function LedgerRows({ scope, offset, limit, short }: { scope: Scope; offset: number; limit: number; short: boolean }) {
  const { data, isError } = useGetTransactionsByJobQuery({ ...scope, limit, offset }, { refetchOnMountOrArgChange: 30 });
  if (!data) {
    return (
      <tr className={jobTableRow}>
        <td colSpan={short ? 5 : 8}>
          {isError ? <span className="text-muted-foreground">Could not load these transactions.</span> : <Skeleton className="h-5" />}
        </td>
      </tr>
    );
  }
  return data.items.map((row) => {
    const out = takesStockOut(row.type);
    return (
      <tr key={row.id} className={jobTableRow}>
        <td className="whitespace-nowrap">{formatDate(row.date)}</td>
        <td><StatusBadge status={row.type} /></td>
        <td className="font-medium text-foreground">{row.material?.name ?? '—'}</td>
        <td className={jobNumberCell}>{out ? '−' : '+'}{formatQuantity(Math.abs(row.quantity))} {row.material?.unit}</td>
        <td className="whitespace-nowrap text-muted-foreground">{row.job?.jobNumber ?? '—'}</td>
        {short ? null : (
          <>
            <td>{row.warehouse?.name ?? '—'}</td>
            <td className="text-muted-foreground">
              <span className="line-clamp-2 break-words" title={row.notes}>{row.notes || '—'}</span>
            </td>
            <td className="text-muted-foreground">{row.performedByName ?? '—'}</td>
          </>
        )}
      </tr>
    );
  });
}

/** Stock movements of a job, newest first. With `recent` only that many, without the less used columns. */
export default function TransactionLedger({ jobId, jobIds, since, before, recent }: Scope & { recent?: number }) {
  const scope = { jobId, jobIds, since, before };
  const scopeKey = [jobIds?.join() ?? jobId, since, before].join('|');
  const [shown, setShown] = useState({ scopeKey, pages: 1 });
  const pages = shown.scopeKey === scopeKey ? shown.pages : 1;
  const limit = recent ?? PAGE_SIZE;
  const { currentData: data, error } = useGetTransactionsByJobQuery({ ...scope, limit, offset: 0 }, { refetchOnMountOrArgChange: 30 });

  if (error) {
    return (
      <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">
        {'status' in error && error.status === 403 ? 'You do not have permission to see stock transactions.' : 'Could not load the transactions.'}
      </p>
    );
  }
  if (!data) return <Skeleton className="m-2.5 h-24" />;
  if (data.total === 0) return <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">{since || before ? 'No transactions in these dates.' : 'No transactions recorded yet.'}</p>;

  const loaded = Math.min(data.total, pages * limit);
  return (
    <>
      <ListTable>
        <table className={jobTable}>
          <thead className={jobTableHead}>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th data-list-title="">Material</th>
              <th className="text-right">Qty</th>
              <th>Job</th>
              {recent ? null : (
                <>
                  <th>Warehouse</th>
                  <th>Notes</th>
                  <th>By</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: pages }, (_, page) => (
              <LedgerRows key={`${scopeKey}-${page}`} scope={scope} offset={page * limit} limit={limit} short={Boolean(recent)} />
            ))}
          </tbody>
        </table>
      </ListTable>
      {recent ? null : (
        <div className={cn('flex flex-wrap items-center gap-3 px-2.5 pt-3 text-xs text-muted-foreground', loaded < data.total && 'justify-between')}>
          <span>{loaded < data.total ? `Showing the last ${loaded} of ${data.total}` : `${data.total} transaction${data.total === 1 ? '' : 's'}`}</span>
          {loaded < data.total ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => setShown({ scopeKey, pages: pages + 1 })}>Load more</Button>
          ) : null}
        </div>
      )}
    </>
  );
}
