'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Download, Eye } from 'lucide-react';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import { IconButton } from '@/components/stock/LpoRowActions';
import { useWarehouseTransferPdf } from '@/components/stock/useWarehouseTransferPdf';
import { TooltipProvider } from '@/components/ui/shadcn/tooltip';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import SearchSelect from '@/components/ui/SearchSelect';
import { DateField } from '@/components/ui/DateField';
import { canTransferWarehouse } from '@/lib/permissions/stockModuleAccess';
import { DEFAULT_LIST_PAGE_SIZE } from '@/lib/pagination/serverList';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import {
  useGetWarehousesQuery,
  useGetWarehouseTransferLedgerPageQuery,
  WAREHOUSE_TRANSFER_PAGE_SIZE_OPTIONS,
} from '@/store/hooks';
import type { WarehouseTransferLedgerItem } from '@/store/api/endpoints/transactions';

const DATE_INPUT =
  'w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring';

function formatQty(value: number) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(value);
}

export default function WarehouseTransfersPage() {
  const { data: session, status } = useSession();
  const perms = (session?.user?.permissions ?? []) as string[];
  const isSA = session?.user?.isSuperAdmin ?? false;
  const canView = isSA || perms.includes('stock.warehouse_transfer.view');
  const canTransfer = canTransferWarehouse(perms, isSA);
  const router = useRouter();
  const { downloadPdf, downloadingId, pdfHost } = useWarehouseTransferPdf();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_LIST_PAGE_SIZE);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [sourceWarehouseId, setSourceWarehouseId] = useState('');
  const [destinationWarehouseId, setDestinationWarehouseId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const hasFilters = Boolean(searchQuery || sourceWarehouseId || destinationWarehouseId || from || to);

  const activeCompanyId = session?.user?.activeCompanyId ?? '';
  const { data: warehouses = [] } = useGetWarehousesQuery(activeCompanyId || undefined, {
    skip: !canView || !activeCompanyId,
  });
  const warehouseItems = warehouses.map((warehouse) => ({ id: warehouse.id, label: warehouse.name }));

  const { data: transfersPage, isFetching, isLoading, isUninitialized, isError } = useGetWarehouseTransferLedgerPageQuery(
    {
      limit: pageSize,
      offset: (page - 1) * pageSize,
      search: deferredSearch,
      sourceWarehouseId,
      destinationWarehouseId,
      from,
      to,
    },
    {
      skip: !canView,
      refetchOnMountOrArgChange: 30,
    },
  );
  const transfersAwaiting = isAwaitingFirstResult({
    data: transfersPage,
    isFetching,
    isLoading,
    isUninitialized,
    isError,
    sessionLoading: status === 'loading',
  });
  const transfers = transfersPage?.items ?? [];
  const totalTransfers = transfersPage?.total ?? 0;

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, sourceWarehouseId, destinationWarehouseId, from, to, pageSize]);

  const columns: Column<WarehouseTransferLedgerItem>[] = [
    {
      key: 'transferNumber',
      header: 'Transfer',
      render: (row) => (
        <Link
          href={`/stock/warehouse-transfers/${row.id}`}
          className="whitespace-nowrap font-mono text-sm font-semibold text-foreground hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.transferNumber}
        </Link>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      render: (row) => <span className="whitespace-nowrap text-sm text-foreground">{formatDate(row.date)}</span>,
    },
    {
      key: 'sourceWarehouseName',
      header: 'From',
      render: (row) => <span className="text-sm text-foreground">{row.sourceWarehouseName}</span>,
    },
    {
      key: 'destinationWarehouseName',
      header: 'To',
      render: (row) => <span className="text-sm text-foreground">{row.destinationWarehouseName}</span>,
    },
    {
      key: 'materials',
      header: 'Materials',
      render: (row) => (
        <div className="min-w-[220px] space-y-0.5 text-sm">
          {row.materials.map((material, index) => (
            <div key={index} className="flex justify-between gap-4">
              <span className="text-foreground">{material.name}</span>
              <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                {formatQty(material.quantity)} {material.unit}
              </span>
            </div>
          ))}
          {row.itemsCount > row.materials.length ? (
            <div className="text-xs text-muted-foreground">+{row.itemsCount - row.materials.length} more</div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'createdByName',
      header: 'Done by',
      render: (row) => <span className="text-sm text-foreground">{row.createdByName ?? '—'}</span>,
    },
    {
      key: 'notes',
      header: 'Notes',
      render: (row) => (
        <div className="max-w-[120px] 2xl:max-w-[240px] truncate text-sm text-muted-foreground" title={row.notes ?? undefined}>
          {row.notes || '—'}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'sticky right-0 bg-white dark:bg-slate-900',
      render: (row) => (
        <div className="flex">
          <IconButton label="View" onClick={() => router.push(`/stock/warehouse-transfers/${row.id}`)}>
            <Eye className="size-4" />
          </IconButton>
          <IconButton label="Download PDF" disabled={downloadingId !== null} onClick={() => void downloadPdf(row.id)}>
            <Download className={cn('size-4', downloadingId === row.id && 'animate-pulse')} />
          </IconButton>
        </div>
      ),
    },
  ];

  if (status !== 'loading' && !canView) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <header className="border-b border-border pb-4">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Warehouse transfers</h1>
        </header>
        <Alert>
          <AlertDescription>You do not have permission to view warehouse transfers.</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Transfer ledger</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Warehouse transfers</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Move stock between warehouses within the active company. Company total quantity stays the same; FIFO
            layers move from source to destination.
          </p>
        </div>
        {canTransfer ? (
          <Link
            href="/stock/warehouse-transfers/new"
            className={cn(buttonVariants({ size: 'sm' }), 'shrink-0')}
          >
            New warehouse transfer
          </Link>
        ) : null}
      </header>

      <Card>
        <CardContent className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Transfers logged</p>
          <p className="mt-2 text-xl font-semibold text-foreground">{totalTransfers}</p>
        </CardContent>
      </Card>

      <section className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5">
        <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <div>
            <label htmlFor="wh-transfer-search" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Search
            </label>
            <Input
              id="wh-transfer-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Number, material, warehouse, notes…"
            />
          </div>
          <SearchSelect
            label="From warehouse"
            value={sourceWarehouseId}
            onChange={setSourceWarehouseId}
            placeholder="All warehouses"
            items={warehouseItems}
            openOnFocus
            browseAllOnOpen
          />
          <SearchSelect
            label="To warehouse"
            value={destinationWarehouseId}
            onChange={setDestinationWarehouseId}
            placeholder="All warehouses"
            items={warehouseItems}
            openOnFocus
            browseAllOnOpen
          />
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">From date</span>
            <DateField value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={DATE_INPUT} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">To date</span>
            <DateField value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={DATE_INPUT} />
          </label>
        </div>
        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mb-3"
            onClick={() => {
              setSearchQuery('');
              setSourceWarehouseId('');
              setDestinationWarehouseId('');
              setFrom('');
              setTo('');
            }}
          >
            Clear filters
          </Button>
        ) : null}

        <TooltipProvider delayDuration={300}>
          <DataTable
            columns={columns}
            data={transfers}
            loading={transfersAwaiting}
            onRowClick={(row) => router.push(`/stock/warehouse-transfers/${row.id}`)}
            emptyText="No warehouse transfers found."
            serverPagination={{
              page,
              pageSize,
              total: totalTransfers,
              pageSizeOptions: WAREHOUSE_TRANSFER_PAGE_SIZE_OPTIONS,
              onPageChange: setPage,
              onPageSizeChange: (size) => {
                setPageSize(size);
                setPage(1);
              },
            }}
          />
        </TooltipProvider>
        {pdfHost}
      </section>
    </div>
  );
}
