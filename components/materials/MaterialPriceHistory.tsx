'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';

import { materialCard, materialHeading, materialLink, materialRow } from '@/components/materials/materialStyles';
import { ListTable } from '@/components/ui/ListTable';
import { formatUnitPrice } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/formatters';
import { receiptNumberFromPriceLogNote } from '@/lib/utils/priceLogNotes';
import { useGetPriceLogsQuery } from '@/store/hooks';

const PAGE_ROWS = 20;

export default function MaterialPriceHistory({ materialId, currencyCode }: { materialId: string; currencyCode: string }) {
  const { data: logs = [], isLoading, isError } = useGetPriceLogsQuery(materialId, { refetchOnMountOrArgChange: true });
  const [visible, setVisible] = useState(PAGE_ROWS);
  const newest = useMemo(
    () => [...logs].sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime() || right.id.localeCompare(left.id)),
    [logs],
  );

  return (
    <section className={cn(materialCard, 'p-5 sm:p-6')}>
      <h2 className={materialHeading}>Unit cost changes</h2>
      {isLoading ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading price changes…</p>
      ) : isError ? (
        <p className="mt-3 text-sm text-muted-foreground">Could not load price changes.</p>
      ) : newest.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">The unit cost has not changed yet.</p>
      ) : (
        <ListTable className="mt-2">
          <table className="w-full text-left text-sm">
            <thead className="sr-only">
              <tr>
                <th>Date</th>
                <th>Source</th>
                <th>Changed by</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {newest.slice(0, visible).map((log) => {
                const receiptNumber = receiptNumberFromPriceLogNote(log.notes);
                return (
                  <tr key={log.id} className={materialRow}>
                    <td className="w-40 whitespace-nowrap py-2.5 pr-4 text-muted-foreground">{formatDateTime(log.timestamp)}</td>
                    <td className="py-2.5 pr-4 text-foreground">
                      {receiptNumber ? (
                        <Link href={`/stock/goods-receipt/receive?view=${encodeURIComponent(receiptNumber)}`} className={materialLink}>
                          Receipt {receiptNumber}
                        </Link>
                      ) : (
                        log.notes || (log.source === 'manual' ? 'Changed by hand' : 'From a bill')
                      )}
                      {log.enteredPrice != null && log.enteredPrice !== '' ? (
                        <span className="block text-xs text-muted-foreground">
                          Entered {formatUnitPrice(Number(log.enteredPrice), currencyCode)}
                          {log.enteredUnit ? ` per ${log.enteredUnit}` : ''}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-4 text-muted-foreground">{log.changedBy || 'System'}</td>
                    <td className="whitespace-nowrap py-2.5 text-right tabular-nums text-muted-foreground">
                      {formatUnitPrice(Number(log.previousPrice), currencyCode)} →{' '}
                      <span className="font-medium text-foreground">{formatUnitPrice(Number(log.currentPrice), currencyCode)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ListTable>
      )}
      {newest.length > visible ? (
        <button type="button" className={cn(materialLink, 'mt-3')} onClick={() => setVisible((count) => count + PAGE_ROWS)}>
          Show more
        </button>
      ) : null}
    </section>
  );
}
