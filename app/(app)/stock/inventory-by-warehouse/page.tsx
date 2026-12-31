'use client';

import Link from 'next/link';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import toast from 'react-hot-toast';
import { BatchStocklistTable } from '@/components/stock/BatchStocklistTable';
import DirectoryListPagination from '@/components/ui/DirectoryListPagination';
import ResponsiveDialog from '@/components/ui/ResponsiveDialog';
import { Button } from '@/components/ui/shadcn/button';
import { DEFAULT_LIST_PAGE_SIZE, LIST_PAGE_SIZE_OPTIONS } from '@/lib/pagination/serverList';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { dubaiToday, endOfDubaiDay, lastCalendarDay, pastStockOnDate } from '@/lib/stock/asOfStock';
import { formatDate } from '@/lib/utils/formatters';
import {
  downloadItemwiseStocklistExcel,
  downloadItemwiseStocklistPdf,
  type ItemwiseStocklistRow,
  type ItemwiseStocklistWarehouse,
} from '@/lib/stock/itemwiseStocklistExport';
import { useGetBatchStocklistQuery, useGetInventoryByWarehousePageQuery, useLazyGetBatchStocklistQuery } from '@/store/hooks';

import { DateField } from '@/components/ui/DateField';
function roundQty(value: number) {
  return Number(value.toFixed(3));
}

function roundMoney(value: number) {
  return Number(value.toFixed(2));
}

function formatQty(value: number) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(value);
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function systemDateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function InventoryByWarehousePage() {
  const { data: session, status } = useSession();
  const perms = (session?.user?.permissions ?? []) as string[];
  const isSA = session?.user?.isSuperAdmin ?? false;
  const canView =
    isSA ||
    perms.includes('material.view') ||
    perms.includes('transaction.stock_in') ||
    perms.includes('transaction.stock_out');

  const showCost = useCanViewMaterialCost();

  const [view, setView] = useState<'item' | 'batch'>('item');
  const byBatch = view === 'batch';
  const [search, setSearch] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('all');
  const [stockOnMode, setStockOnMode] = useState<'date' | 'month'>('date');
  const [stockOnDate, setStockOnDate] = useState('');
  const [stockOnMonth, setStockOnMonth] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_LIST_PAGE_SIZE);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);
  const exportLock = useRef(false);
  const deferredSearch = useDeferredValue(search);

  const today = dubaiToday();
  const asOf = pastStockOnDate({
    mode: stockOnMode,
    date: stockOnDate,
    month: stockOnMonth,
    from: '',
    to: '',
    today,
  });
  const chosenDay =
    stockOnMode === 'date'
      ? endOfDubaiDay(stockOnDate) ? stockOnDate : null
      : lastCalendarDay(stockOnMonth);
  const periodLabel = asOf
    ? formatDate(asOf)
    : chosenDay && chosenDay >= today
      ? formatDate(today)
      : null;

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, warehouseFilter, pageSize, asOf]);

  const { data, isFetching, isLoading, isUninitialized, isError, refetch } = useGetInventoryByWarehousePageQuery(
    {
      limit: pageSize,
      offset: (page - 1) * pageSize,
      search: deferredSearch,
      warehouseId: warehouseFilter,
      asOf: asOf ?? undefined,
    },
    { skip: !canView },
  );

  const batchQuery = useGetBatchStocklistQuery(
    { search: deferredSearch, warehouseId: warehouseFilter },
    { skip: !canView || !byBatch, refetchOnMountOrArgChange: true },
  );
  const [loadBatchStocklist] = useLazyGetBatchStocklistQuery();

  const stocklistAwaiting = isAwaitingFirstResult({
    data,
    isFetching,
    isLoading,
    isUninitialized,
    isError,
    sessionLoading: status === 'loading',
  });
  const warehouseColumns = data?.warehouseColumns ?? [];
  const rows = data?.rows ?? [];
  const totalRows = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const pageStart = totalRows === 0 ? 0 : (page - 1) * pageSize;
  const pageEnd = Math.min(page * pageSize, totalRows);

  async function downloadStocklist(format: 'excel' | 'pdf') {
    if (exportLock.current) return;
    exportLock.current = true;
    setExporting(format);
    try {
      const params = new URLSearchParams();
      if (deferredSearch.trim()) params.set('search', deferredSearch.trim());
      if (warehouseFilter !== 'all') params.set('warehouseId', warehouseFilter);
      if (asOf) params.set('asOf', asOf);
      const query = params.toString();
      const res = await fetch(`/api/reports/inventory-by-warehouse${query ? `?${query}` : ''}`);
      const json = (await res.json().catch(() => null)) as {
        data?: {
          currencyCode?: string;
          warehouseColumns?: ItemwiseStocklistWarehouse[];
          rows?: ItemwiseStocklistRow[];
        };
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(json?.error || 'Could not build the stocklist');
        return;
      }
      const warehouses = (json?.data?.warehouseColumns ?? []).filter(
        (warehouse) => warehouseFilter === 'all' || warehouse.id === warehouseFilter,
      );
      const rows = json?.data?.rows ?? [];
      const fileName = `itemwise-stocklist-${asOf ?? systemDateStamp()}.${format === 'excel' ? 'xlsx' : 'pdf'}`;
      const payload = {
        currencyCode: json?.data?.currencyCode || 'AED',
        warehouses,
        rows,
        fileName,
        periodLabel: periodLabel ?? undefined,
        showCost,
      };
      if (format === 'excel') downloadItemwiseStocklistExcel(payload);
      else await downloadItemwiseStocklistPdf(payload);
      toast.success(format === 'excel' ? 'Excel downloaded' : 'PDF downloaded');
      setExportOpen(false);
    } catch {
      toast.error('Could not build the stocklist');
    } finally {
      exportLock.current = false;
      setExporting(null);
    }
  }

  async function downloadBatchStocklist(format: 'excel' | 'pdf') {
    if (exportLock.current) return;
    exportLock.current = true;
    setExporting(format);
    try {
      const [stock, { buildBatchStocklistExcel, buildBatchStocklistPdf }, { downloadLedgerBlob }] = await Promise.all([
        loadBatchStocklist({ search, warehouseId: warehouseFilter }).unwrap(),
        import('@/lib/stock/batchStocklistExport'),
        import('@/lib/accounting/ledgerExport'),
      ]);
      const input = {
        companyName: session?.user?.activeCompanyName ?? '',
        currencyCode: stock.currencyCode,
        warehouseFilter:
          warehouseFilter === 'all' ? 'All' : warehouseColumns.find((row) => row.id === warehouseFilter)?.name ?? '',
        search: search.trim(),
        date: today,
        stock,
        showCost,
      };
      const blob = format === 'excel' ? buildBatchStocklistExcel(input) : await buildBatchStocklistPdf(input);
      downloadLedgerBlob(blob, `batchwise-stocklist-${today}.${format === 'excel' ? 'xlsx' : 'pdf'}`);
      toast.success(format === 'excel' ? 'Excel downloaded' : 'PDF downloaded');
      setExportOpen(false);
    } catch {
      toast.error('Could not build the stocklist');
    } finally {
      exportLock.current = false;
      setExporting(null);
    }
  }

  const download = byBatch ? downloadBatchStocklist : downloadStocklist;

  const visibleWarehouses = useMemo(() => {
    if (warehouseFilter === 'all') return warehouseColumns;
    return warehouseColumns.filter((w) => w.id === warehouseFilter);
  }, [warehouseColumns, warehouseFilter]);

  const currencyCode = data?.currencyCode || 'AED';
  const tableLines = useMemo(
    () =>
      rows.map((row) => {
        const qtys = visibleWarehouses.map((warehouse) => roundQty(row.qtyByWarehouseId[warehouse.id] ?? 0));
        const total = roundQty(qtys.reduce((sum, qty) => sum + qty, 0));
        return {
          ...row,
          qtys,
          total,
          value: roundMoney(total * row.unitCost),
        };
      }),
    [rows, visibleWarehouses],
  );
  const pageValue = roundMoney(tableLines.reduce((sum, line) => sum + line.value, 0));
  const columnCount = (showCost ? 5 : 3) + visibleWarehouses.length;

  if (status !== 'loading' && !canView) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Inventory by warehouse</h1>
        <div className="py-12 text-center">
          <p className="text-slate-500 dark:text-slate-400">You do not have permission to view this report.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950/70">
        <div className="border-b border-slate-200 px-5 py-5 dark:border-slate-800">
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-emerald-700 dark:text-emerald-300/80">
            Stock report
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-[2rem]">
            Inventory by warehouse
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-400">
            {byBatch
              ? !showCost
                ? 'Every batch that still has stock, by warehouse and item. The oldest batch is on top and goes out first.'
                : 'Every batch that still has stock, by warehouse and item. The oldest batch is on top and goes out first. Value is at the price of each batch, and Avg. Value is the total value of the item in that warehouse divided by its stock there.'
              : `Each item is one row. Warehouse columns show quantity, including zero. Total is the quantity on this sheet${showCost ? ', and value is that total times the unit cost' : ''}.`}
          </p>
          <div role="group" aria-label="View" className="mt-3 inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-600">
            {([['item', 'Item wise'], ['batch', 'Batch wise']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  view === value
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {byBatch ? (
            <p className="mt-2 text-sm font-medium text-emerald-800 dark:text-emerald-200">Stock on {formatDate(today)}</p>
          ) : periodLabel ? (
            <p className="mt-2 text-sm font-medium text-emerald-800 dark:text-emerald-200">Stock on {periodLabel}</p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Search material</label>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by name…"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-emerald-500 focus:ring-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="min-w-[200px]">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Warehouse focus</label>
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-emerald-500 focus:ring-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
              >
                <option value="all">All warehouses</option>
                {warehouseColumns.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            {byBatch ? null : <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Stock on</label>
              <select
                value={stockOnMode}
                onChange={(e) => setStockOnMode(e.target.value as 'date' | 'month')}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-emerald-500 focus:ring-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
              >
                <option value="date">Date</option>
                <option value="month">Month</option>
              </select>
            </div>}
            {!byBatch && stockOnMode === 'date' ? (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Date</label>
                <DateField
                  value={stockOnDate}
                  onChange={(e) => setStockOnDate(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-emerald-500 focus:ring-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />
              </div>
            ) : null}
            {!byBatch && stockOnMode === 'month' ? (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Month</label>
                <input
                  type="month"
                  value={stockOnMonth}
                  onChange={(e) => setStockOnMonth(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-emerald-500 focus:ring-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void (byBatch ? batchQuery.refetch() : refetch())}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500"
            >
              Export Stocklist
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {byBatch ? (
            batchQuery.isError ? (
              <p className="text-sm text-red-600 dark:text-red-400">Could not load data. Try refresh.</p>
            ) : !batchQuery.currentData ? (
              <p className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">Loading…</p>
            ) : batchQuery.currentData.warehouses.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">No stock matches your filters.</p>
            ) : (
              <BatchStocklistTable stock={batchQuery.currentData} currencyCode={batchQuery.currentData.currencyCode} />
            )
          ) : isError ? (
            <p className="text-sm text-red-600 dark:text-red-400">Could not load data. Try refresh.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="min-w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
                    <th className="sticky left-0 z-20 min-w-[220px] border-r border-slate-200 bg-slate-50 px-3 py-3 dark:border-slate-800 dark:bg-slate-900/95">
                      Item
                    </th>
                    <th className="min-w-[72px] border-r border-slate-200 px-3 py-3 dark:border-slate-800">Unit</th>
                    {visibleWarehouses.map((w) => (
                      <th key={w.id} className="min-w-[110px] border-r border-slate-200 px-3 py-3 text-right dark:border-slate-800">
                        {w.name}
                      </th>
                    ))}
                    <th className="min-w-[88px] border-r border-slate-200 px-3 py-3 text-right dark:border-slate-800">
                      Total
                    </th>
                    {showCost ? (
                      <>
                        <th className="min-w-[120px] border-r border-slate-200 px-3 py-3 text-right dark:border-slate-800">
                          Last purchase price
                        </th>
                        <th className="min-w-[110px] px-3 py-3 text-right">Value ({currencyCode})</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {stocklistAwaiting ? (
                    <tr>
                      <td
                        colSpan={columnCount}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        Loading…
                      </td>
                    </tr>
                  ) : tableLines.length === 0 ? (
                    <tr>
                      <td
                        colSpan={columnCount}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        {periodLabel
                          ? 'No rows match your filters, or there was no stock on this day.'
                          : 'No rows match your filters, or there is no on-hand stock in any warehouse yet.'}
                      </td>
                    </tr>
                  ) : (
                    tableLines.map((row) => (
                      <tr
                        key={row.materialId}
                        className="border-b border-slate-100 odd:bg-white even:bg-slate-50/60 dark:border-slate-800/80 dark:odd:bg-slate-950 dark:even:bg-slate-900/40"
                      >
                        <td className="sticky left-0 z-10 border-r border-slate-200 bg-inherit px-3 py-2.5 font-medium dark:border-slate-800">
                          <Link
                            href={`/stock/materials/${row.materialId}`}
                            className="text-emerald-700 hover:underline dark:text-emerald-300"
                          >
                            {row.materialName}
                          </Link>
                        </td>
                        <td className="border-r border-slate-200 px-3 py-2.5 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                          {row.unit}
                        </td>
                        {row.qtys.map((qty, index) => (
                          <td
                            key={visibleWarehouses[index]?.id ?? index}
                            className="border-r border-slate-200 px-3 py-2.5 text-right tabular-nums text-slate-900 dark:border-slate-800 dark:text-white"
                          >
                            {formatQty(qty)}
                          </td>
                        ))}
                        <td className="border-r border-slate-200 px-3 py-2.5 text-right tabular-nums font-medium text-slate-900 dark:border-slate-800 dark:text-white">
                          {formatQty(row.total)}
                        </td>
                        {showCost ? (
                          <>
                            <td className="border-r border-slate-200 px-3 py-2.5 text-right tabular-nums text-slate-900 dark:border-slate-800 dark:text-white">
                              {row.lastPurchasePrice == null ? '' : formatMoney(row.lastPurchasePrice)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 dark:text-white">
                              {formatMoney(row.value)}
                            </td>
                          </>
                        ) : null}
                      </tr>
                    ))
                  )}
                </tbody>
                {showCost && tableLines.length > 0 ? (
                  <tfoot>
                    <tr className="border-t border-slate-200 bg-slate-50 text-sm font-semibold dark:border-slate-800 dark:bg-slate-900/80">
                      <td className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900/95">
                        {totalPages > 1 ? 'Total value (this page)' : 'Total value'}
                      </td>
                      <td className="border-r border-slate-200 dark:border-slate-800" />
                      {visibleWarehouses.map((warehouse) => (
                        <td key={warehouse.id} className="border-r border-slate-200 dark:border-slate-800" />
                      ))}
                      <td className="border-r border-slate-200 dark:border-slate-800" />
                      <td className="border-r border-slate-200 dark:border-slate-800" />
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 dark:text-white">
                        {formatMoney(pageValue)}
                      </td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          )}
        </div>
        {!byBatch && totalRows > 0 ? (
          <DirectoryListPagination
            className="border-t border-slate-200 px-4 py-3 dark:border-slate-800"
            page={page}
            pageSize={pageSize}
            totalPages={totalPages}
            total={totalRows}
            pageStart={pageStart}
            pageEnd={pageEnd}
            pageSizeOptions={LIST_PAGE_SIZE_OPTIONS}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        ) : null}
      </section>

      {byBatch ? null : <p className="text-xs text-slate-500 dark:text-slate-500">
        For FIFO layers and receipt-level detail, open{' '}
        <Link href="/stock/stock-batches" className="text-emerald-700 underline dark:text-emerald-300">
          Stock batches
        </Link>
        . Showing {totalRows} material{totalRows === 1 ? '' : 's'} matching filters.
      </p>}

      <ResponsiveDialog open={exportOpen} onClose={() => { if (!exporting) setExportOpen(false); }} size="sm">
        <div className="px-5 py-5">
          <h2 className="text-lg font-semibold text-foreground">{byBatch ? 'Batchwise stocklist' : 'Itemwise stocklist'}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {byBatch
              ? 'Each batch with stock is one row, by warehouse and item' + (showCost ? ', with its price and value' : '') + '. The search and warehouse you chose are used.'
              : 'Each item is one row. Every warehouse has a quantity column, and zero is shown as 0, followed by the total quantity' + (showCost ? ', last purchase price, and value.' : '.')}
            {!byBatch && periodLabel ? ` Quantities are the stock on ${periodLabel}.` : ''}
          </p>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" loading={exporting === 'excel'} disabled={exporting !== null} onClick={() => void download('excel')}>
              Excel
            </Button>
            <Button type="button" loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void download('pdf')}>
              PDF
            </Button>
          </div>
        </div>
      </ResponsiveDialog>
    </div>
  );
}
