'use client';

import { useState } from 'react';
import Link from 'next/link';

import { materialCard, materialHeading, materialLink, materialRow } from '@/components/materials/materialStyles';
import { ListTable } from '@/components/ui/ListTable';
import { formatAmount, formatQuantity, formatUnitPrice } from '@/lib/materials/materialProfile';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import type { Material } from '@/store/hooks';

const VISIBLE_ROWS = 10;
const number = 'whitespace-nowrap py-2.5 pl-3 text-right align-top tabular-nums';

export default function MaterialBatchStock({ material, currencyCode }: { material: Material; currencyCode: string }) {
  const [showAll, setShowAll] = useState(false);
  const showCost = useCanViewMaterialCost();
  const stock = material.batchStock;
  if (!stock || (stock.rows.length === 0 && !stock.unbatched)) return null;

  const { rows, unbatched } = stock;
  const showWarehouse = new Set(rows.map((row) => row.warehouseName)).size > 1;
  const visible = showAll ? rows : rows.slice(0, VISIBLE_ROWS);

  return (
    <section className={cn(materialCard, 'p-5 sm:p-6')}>
      <h2 className={materialHeading}>{showCost ? 'Stock by batch price' : 'Stock by batch'}</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {showWarehouse ? 'In each warehouse the oldest batch goes out first (FIFO).' : 'The oldest batch goes out first (FIFO).'}
      </p>
      <ListTable className="mt-2">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-(--border-soft)">
              <th className="py-2 pr-4 font-normal">Received</th>
              <th className="py-2 pr-4 font-normal">From</th>
              {showWarehouse ? <th className="py-2 pr-4 font-normal">Warehouse</th> : null}
              <th className="whitespace-nowrap py-2 pl-3 text-right font-normal">In stock ({material.unit})</th>
              {showCost ? (
                <>
                  <th className="whitespace-nowrap py-2 pl-3 text-right font-normal">Price per {material.unit}</th>
                  <th className="whitespace-nowrap py-2 pl-3 text-right font-normal">Value</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className={materialRow}>
                <td className="whitespace-nowrap py-2.5 pr-4 align-top text-muted-foreground">
                  {row.receivedDate ? formatDate(row.receivedDate) : '—'}
                </td>
                <td className="py-2.5 pr-4 align-top text-foreground">
                  {row.href ? <Link href={row.href} className={cn(materialLink, 'whitespace-nowrap')}>{row.source}</Link> : row.source}
                  {row.supplierName ? <span className="block text-xs text-muted-foreground">{row.supplierName}</span> : null}
                </td>
                {showWarehouse ? <td className="py-2.5 pr-4 align-top text-muted-foreground">{row.warehouseName ?? '—'}</td> : null}
                <td className={cn(number, 'text-foreground')}>{formatQuantity(row.quantity)}</td>
                {showCost ? (
                  <>
                    <td className={cn(number, 'text-foreground')}>{formatUnitPrice(row.unitCost, currencyCode)}</td>
                    <td className={cn(number, 'text-foreground')}>{formatAmount(row.value, currencyCode)}</td>
                  </>
                ) : null}
              </tr>
            ))}
            {unbatched && visible.length === rows.length ? (
              <tr className={materialRow}>
                <td className="py-2.5 pr-4 align-top text-muted-foreground">—</td>
                <td className="py-2.5 pr-4 align-top text-foreground">
                  {unbatched.quantity > 0 ? 'Not in a batch' : 'Went out without a batch'}
                  {showCost ? <span className="block text-xs text-muted-foreground">At the unit cost</span> : null}
                </td>
                {showWarehouse ? <td className="py-2.5 pr-4 align-top text-muted-foreground">—</td> : null}
                <td className={cn(number, 'text-foreground')}>{formatQuantity(unbatched.quantity)}</td>
                {showCost ? (
                  <>
                    <td className={cn(number, 'text-foreground')}>{formatUnitPrice(unbatched.unitCost, currencyCode)}</td>
                    <td className={cn(number, 'text-foreground')}>{formatAmount(unbatched.value, currencyCode)}</td>
                  </>
                ) : null}
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr className="border-t border-(--border-soft) font-semibold text-foreground">
              <td className="py-2.5 pr-4" colSpan={showWarehouse ? 3 : 2}>Total</td>
              <td className={number}>{formatQuantity(stock.quantity)}</td>
              {showCost ? (
                <>
                  <td className={number} />
                  <td className={number}>{formatAmount(stock.value, currencyCode)}</td>
                </>
              ) : null}
            </tr>
          </tfoot>
        </table>
      </ListTable>
      {rows.length > VISIBLE_ROWS ? (
        <button type="button" className={cn(materialLink, 'mt-3')} onClick={() => setShowAll((current) => !current)}>
          {showAll ? 'Show less' : `Show all ${rows.length} batches`}
        </button>
      ) : null}
    </section>
  );
}
