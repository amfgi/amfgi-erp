'use client';

import { useMemo, useState } from 'react';

import { materialCard, materialHeading, materialLink, materialRow } from '@/components/materials/materialStyles';
import { materialChangeLabel, materialChangeValue } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/formatters';
import { useGetMaterialLogsQuery } from '@/store/hooks';

const PAGE_ROWS = 20;

export default function MaterialChangeLog({ materialId }: { materialId: string }) {
  const { data: logs = [], isLoading, isError } = useGetMaterialLogsQuery(materialId, { refetchOnMountOrArgChange: true });
  const [visible, setVisible] = useState(PAGE_ROWS);
  const newest = useMemo(
    () => [...logs].sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime() || right.id.localeCompare(left.id)),
    [logs],
  );

  return (
    <section className={cn(materialCard, 'p-5 sm:p-6')}>
      <h2 className={materialHeading}>Change log</h2>
      {isLoading ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading changes…</p>
      ) : isError ? (
        <p className="mt-3 text-sm text-muted-foreground">Could not load the change log.</p>
      ) : newest.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No changes yet.</p>
      ) : (
        <ul className="mt-2 text-sm">
          {newest.slice(0, visible).map((log) => {
            const created = log.action === 'created';
            const changes = Object.entries((log.changes ?? {}) as Record<string, { from?: unknown; to?: unknown } | null>).filter(
              ([, change]) => !created || (change?.to != null && change.to !== ''),
            );
            return (
              <li key={log.id} className={cn(materialRow, 'grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]')}>
                <div className="text-muted-foreground">
                  <p>{formatDateTime(log.timestamp)}</p>
                  <p className="text-xs">{log.changedBy || 'System'}</p>
                </div>
                <div className="min-w-0">
                  {created ? <p className="font-medium text-foreground">Created</p> : null}
                  {changes.map(([key, change]) => (
                    <p key={key} className="break-words text-muted-foreground">
                      <span className="text-foreground">{materialChangeLabel(key)}:</span>{' '}
                      {created ? null : <>{materialChangeValue(key, change?.from)} → </>}
                      <span className="text-foreground">{materialChangeValue(key, change?.to)}</span>
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {newest.length > visible ? (
        <button type="button" className={cn(materialLink, 'mt-3')} onClick={() => setVisible((count) => count + PAGE_ROWS)}>
          Show more
        </button>
      ) : null}
    </section>
  );
}
