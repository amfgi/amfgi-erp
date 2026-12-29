'use client';

import { useEffect, useMemo, useState } from 'react';

import { hasColumn, richLines, rowMaterialId, rowMoney, type ProformaDocument } from '@/lib/sales/proformaDocument';
import { documentDecimals } from '@/lib/money/documentCurrency';
import type { InvoiceMaterialStock } from '@/lib/sales/invoiceStock';
import { lineTakesStock, takesStockByRule } from '@/lib/sales/invoiceStockRules';

/** The priced rows that posting would take out of stock. */
export function rowsTakingStock(document: ProformaDocument, hasJob: boolean) {
  return stockRows(document, hasJob).filter((row) => row.takes);
}

function stockRows(document: ProformaDocument, hasJob: boolean) {
  const usePercent = hasColumn(document, 'percent');
  return document.rows.flatMap((row) => {
    const materialId = rowMaterialId(row);
    const money = rowMoney(row, usePercent, documentDecimals(document));
    if (!materialId || !money) return [];
    const takeStock = row.stock ? row.stock === 'take' : null;
    return [{
      id: row.id,
      materialId,
      name: richLines(row.description)[0] || row.product || '',
      quantity: money.quantity,
      percent: money.percent,
      unit: hasColumn(document, 'unit') ? row.unit : '',
      takes: lineTakesStock({ materialId, takeStock, hasJob, percent: money.percent }),
    }];
  });
}

/** Per material line: whether posting this invoice takes it out of stock, and what already went out for the job. */
export function InvoiceStockPanel({ document, jobIds, invoiceId, onChange }: {
  document: ProformaDocument;
  jobIds: string[];
  invoiceId?: string;
  onChange: (document: ProformaDocument) => void;
}) {
  const hasJob = jobIds.length > 0;
  const rows = useMemo(() => stockRows(document, hasJob), [document, hasJob]);
  const query = useMemo(() => {
    const params = new URLSearchParams();
    [...new Set(rows.map((row) => row.materialId))].sort().forEach((id) => params.append('materialId', id));
    jobIds.forEach((id) => params.append('jobId', id));
    if (invoiceId) params.set('exclude', invoiceId);
    return params.has('materialId') ? params.toString() : '';
  }, [invoiceId, jobIds, rows]);
  const [stock, setStock] = useState<Record<string, InvoiceMaterialStock>>({});

  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    fetch(`/api/sales/invoices/stock?${query}`)
      .then((response) => response.json())
      .then((body: { success?: boolean; data?: InvoiceMaterialStock[] }) => {
        if (cancelled || !body.success || !body.data) return;
        setStock(Object.fromEntries(body.data.map((row) => [row.materialId, row])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [query]);

  function choose(rowId: string, take: boolean, percent: number) {
    onChange({
      ...document,
      rows: document.rows.map((row) => {
        if (row.id !== rowId) return row;
        const next = { ...row };
        // Back on the usual rule, the row follows it again when the job or percent changes.
        if (take === takesStockByRule({ hasJob, percent })) delete next.stock;
        else next.stock = take ? 'take' : 'keep';
        return next;
      }),
    });
  }

  return (
    <div className="rounded-lg border border-border bg-background p-3" data-invoice-stock>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Stock</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Pick items from the material list to take them out of stock with this invoice.</p>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-muted-foreground">Ticked items leave stock when the invoice is posted. Leave dispatched items unticked.</p>
          <div className="mt-2 flex flex-col gap-2">
            {rows.map((row) => {
              const info = stock[row.materialId];
              const already = info ? info.dispatched + info.invoiced : 0;
              return (
                <label key={row.id} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-sm hover:bg-muted/40">
                  <input type="checkbox" checked={row.takes} onChange={(event) => choose(row.id, event.target.checked, row.percent)} className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0">
                    <span className="block break-words">{row.name}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {row.quantity} {row.unit}{info ? `, in stock ${info.onHand} ${info.unit}` : ''}
                    </span>
                    {info && info.dispatched > 0 ? <span className="block text-[11px] text-muted-foreground">Dispatched to the job: {info.dispatched} {info.unit}</span> : null}
                    {info && info.invoiced > 0 ? <span className="block text-[11px] text-muted-foreground">Taken by other invoices: {info.invoiced} {info.unit}</span> : null}
                    {row.takes && already > 0 ? <span className="block text-[11px] font-medium text-amber-700 dark:text-amber-300">Already out for this job. Ticked, it leaves stock again.</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
