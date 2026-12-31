'use client';

import { Fragment } from 'react';
import Link from 'next/link';

import { ListTable } from '@/components/ui/ListTable';
import { formatAmount, formatQuantity, formatUnitPrice } from '@/lib/materials/materialProfile';
import type { BatchStocklist } from '@/lib/stock/batchStocklist';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';

const link =
  'text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-emerald-300';
const number = 'whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums';

/** Warehouse, then item, then the batches that still hold stock, oldest first. */
export function BatchStocklistTable({ stock, currencyCode }: { stock: BatchStocklist; currencyCode: string }) {
  const showCost = useCanViewMaterialCost();
  return (
    <ListTable>
      <table className="w-full border-collapse text-left text-sm text-slate-900 dark:text-white">
        <thead className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/80">
            <th className="px-3 py-3">Item</th>
            <th className="px-3 py-3">Batch</th>
            <th className="px-3 py-3">Received</th>
            <th className="px-3 py-3 text-right">In stock</th>
            {showCost ? (
              <>
                <th className="px-3 py-3 text-right">Price</th>
                <th className="px-3 py-3 text-right">Value</th>
                <th className="px-3 py-3 text-right">Avg. Value</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {stock.warehouses.map((warehouse) => (
            <Fragment key={warehouse.id}>
              <tr className="border-b border-slate-200 bg-emerald-50 dark:border-slate-800 dark:bg-emerald-950/40">
                <th colSpan={showCost ? 7 : 4} scope="colgroup" className="px-3 py-2.5 text-left font-semibold">
                  {warehouse.name}
                </th>
              </tr>
              {warehouse.items.map((item) =>
                item.rows.map((row, index) => (
                  <tr
                    key={row.id}
                    className={cn('border-slate-200 dark:border-slate-800', index === item.rows.length - 1 && 'border-b')}
                  >
                    <td className="px-3 py-2.5 align-top font-medium">
                      <Link
                        href={`/stock/materials/${item.materialId}`}
                        className={cn(link, index > 0 && '@min-[32rem]:sr-only')}
                      >
                        {item.materialName}
                      </Link>
                      {index === 0 && item.rows.length > 1 ? (
                        <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">
                          Total {formatQuantity(item.quantity)} {item.unit}{showCost ? `, ${formatAmount(item.value, currencyCode)}` : ''}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      {row.href ? <Link href={row.href} className={link}>{row.source}</Link> : row.source}
                      {row.supplierName ? (
                        <span className="block text-xs text-slate-500 dark:text-slate-400">{row.supplierName}</span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 align-top text-slate-600 dark:text-slate-400">
                      {row.receivedDate ? formatDate(row.receivedDate) : '—'}
                    </td>
                    <td className={number}>{formatQuantity(row.quantity)} {item.unit}</td>
                    {showCost ? (
                      <>
                        <td className={number}>{formatUnitPrice(row.unitCost, currencyCode)}</td>
                        <td className={number}>{formatAmount(row.value, currencyCode)}</td>
                        <td className={cn(number, 'font-medium')}>
                          {index === 0 ? (item.averageCost == null ? '—' : `${formatUnitPrice(item.averageCost, currencyCode)} / ${item.unit}`) : null}
                        </td>
                      </>
                    ) : null}
                  </tr>
                )),
              )}
              {showCost ? (
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold dark:border-slate-800 dark:bg-slate-900/60">
                  <td colSpan={5} className="px-3 py-2.5">{warehouse.name} total</td>
                  <td className={number}>{formatAmount(warehouse.value, currencyCode)}</td>
                  <td />
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
        {showCost ? (
          <tfoot>
            <tr className="bg-slate-100 font-semibold dark:bg-slate-900">
              <td colSpan={5} className="px-3 py-3">Grand total</td>
              <td className={number}>{formatAmount(stock.value, currencyCode)}</td>
              <td />
            </tr>
          </tfoot>
        ) : null}
      </table>
    </ListTable>
  );
}
