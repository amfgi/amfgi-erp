'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Eye } from 'lucide-react';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import toast from 'react-hot-toast';
import { formatDate as formatCalendarDate } from '@/lib/utils/formatters';

import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Select } from '@/components/ui/shadcn/select';
import DirectoryListPagination from '@/components/ui/DirectoryListPagination';
import { TableSkeleton } from '@/components/ui/skeleton/TableSkeleton';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import SupplierDeleteModal from '@/components/suppliers/SupplierDeleteModal';
import SupplierImportModal from '@/components/suppliers/SupplierImportModal';
import { ListTable } from '@/components/ui/ListTable';
import { rememberSuppliersDirectoryUrl } from '@/lib/suppliers/suppliersDirectoryUrl';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { cn } from '@/lib/utils';
import {
  canCreateSuppliers,
  canDeleteSuppliers,
  canEditSuppliers,
  canImportSuppliers,
} from '@/lib/auth/supplierAccess';
import { exportSuppliersToXlsx } from '@/lib/import-export/exportSuppliers';
import { useGlobalContextMenu } from '@/providers/ContextMenuProvider';
import {
  useGetSuppliersPageQuery,
  useLazyGetSuppliersForExportQuery,
  SUPPLIER_PAGE_SIZE_OPTIONS,
  type Supplier,
  type SupplierSourceFilter,
} from '@/store/hooks';

function parsePage(value: string | null) {
  const page = Number(value);
  return Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
}

function parsePageSize(value: string | null) {
  const size = Number(value);
  return (SUPPLIER_PAGE_SIZE_OPTIONS as readonly number[]).includes(size) ? size : SUPPLIER_PAGE_SIZE_OPTIONS[0];
}

function parseSource(value: string | null): SupplierSourceFilter {
  return value === 'local' || value === 'synced' ? value : 'all';
}

function formatDate(value?: string | Date | null) {
  if (!value) return 'Not set';
  return formatCalendarDate(value) || 'Not set';
}

function compactNumber(value: number) {
  return new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(value);
}

export default function SuppliersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const { openMenu: openContextMenu } = useGlobalContextMenu();
  const user = session?.user;
  const canCreate = user ? canCreateSuppliers(user) : false;
  const canEdit = user ? canEditSuppliers(user) : false;
  const canDelete = user ? canDeleteSuppliers(user) : false;
  const canImport = user ? canImportSuppliers(user) : false;

  const [pageSize, setPageSize] = useState(() => parsePageSize(searchParams.get('pageSize')));
  const [page, setPage] = useState(() => parsePage(searchParams.get('page')));
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('q') ?? '');
  const [sourceFilter, setSourceFilter] = useState<SupplierSourceFilter>(() => parseSource(searchParams.get('source')));

  const deferredQuery = useDeferredValue(searchQuery.trim());

  const listOffset = (page - 1) * pageSize;
  const {
    data: suppliersPage,
    isFetching,
    isLoading,
    isUninitialized,
    isError,
    error,
  } = useGetSuppliersPageQuery(
    {
      limit: pageSize,
      offset: listOffset,
      search: deferredQuery || undefined,
      source: sourceFilter,
    },
    { refetchOnMountOrArgChange: 30 },
  );
  const suppliersAwaiting = isAwaitingFirstResult({
    data: suppliersPage,
    isFetching,
    isLoading,
    isUninitialized,
    isError,
    sessionLoading: status === 'loading',
  });
  const suppliers = suppliersPage?.items ?? [];
  const totalSuppliers = suppliersPage?.total ?? 0;

  const [supplierSourceMode, setSupplierSourceMode] = useState<'HYBRID' | 'EXTERNAL_ONLY' | 'INTERNAL_ONLY'>('HYBRID');

  useEffect(() => {
    if (!session?.user?.activeCompanyId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/companies/${session.user.activeCompanyId}`, { cache: 'no-store' });
        const json = await res.json();
        if (!cancelled && res.ok && json?.success) {
          const m = json.data?.supplierSourceMode;
          setSupplierSourceMode(
            m === 'EXTERNAL_ONLY' || m === 'INTERNAL_ONLY' || m === 'HYBRID' ? m : 'HYBRID',
          );
        }
      } catch {
        if (!cancelled) setSupplierSourceMode('HYBRID');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.activeCompanyId]);

  const canCreateLocalSupplier = canCreate && supplierSourceMode !== 'EXTERNAL_ONLY';

  const [importModalOpen, setImportModalOpen] = useState(false);
  const supplierExport = useSingleFlight();
  const [fetchSuppliersForExport] = useLazyGetSuppliersForExportQuery();
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  const totalPages = Math.max(1, Math.ceil(totalSuppliers / pageSize));
  const safePage = suppliersPage ? Math.min(page, totalPages) : page;

  const filterKey = `${deferredQuery}\u0000${sourceFilter}\u0000${pageSize}`;
  const appliedFilters = useRef<string | null>(null);

  useEffect(() => {
    if (appliedFilters.current === null || appliedFilters.current === filterKey) {
      appliedFilters.current = filterKey;
      return;
    }
    appliedFilters.current = filterKey;
    setPage(1);
  }, [filterKey]);

  useEffect(() => {
    if (suppliersPage && page !== safePage) setPage(safePage);
  }, [page, safePage, suppliersPage]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (deferredQuery) params.set('q', deferredQuery);
    if (sourceFilter !== 'all') params.set('source', sourceFilter);
    if (page > 1) params.set('page', String(page));
    if (pageSize !== SUPPLIER_PAGE_SIZE_OPTIONS[0]) params.set('pageSize', String(pageSize));
    const query = params.toString();
    const href = query ? `/suppliers?${query}` : '/suppliers';
    rememberSuppliersDirectoryUrl(href);
    if (typeof window !== 'undefined' && window.location.pathname === '/suppliers') {
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== href) router.replace(href, { scroll: false });
    }
  }, [deferredQuery, sourceFilter, page, pageSize, router]);

  const openDeleteModal = (supplier: Supplier) => {
    if (supplier.source === 'PARTY_API_SYNC') {
      toast.error('Synced suppliers cannot be deleted here. Edit the record to deactivate it if needed.');
      return;
    }
    setDeleteTarget({ id: supplier.id, name: supplier.name });
  };

  const handleExport = async () => {
    try {
      const all = await fetchSuppliersForExport().unwrap();
      if (all.length === 0) {
        toast.error('No suppliers to export');
        return;
      }
      exportSuppliersToXlsx(all);
      toast.success(`Exported ${all.length} supplier(s)`);
    } catch {
      toast.error('Failed to export suppliers');
    }
  };

  const openSupplierDetails = (supplierId: string) => {
    router.push(`/suppliers/${supplierId}`);
  };

  const openSupplierContextMenu = (supplier: Supplier, event: React.MouseEvent) => {
    event.preventDefault();

    const options = [
      {
        label: 'Open details',
        action: () => openSupplierDetails(supplier.id),
      },
      canEdit
        ? {
            label: 'Edit supplier',
            action: () => router.push(`/suppliers/${supplier.id}/edit`),
          }
        : null,
      canDelete
        ? {
            label:
              supplier.source === 'PARTY_API_SYNC'
                ? 'Deletion disabled for synced supplier'
                : 'Delete supplier',
            action: () => openDeleteModal(supplier),
            danger: supplier.source !== 'PARTY_API_SYNC',
          }
        : null,
    ].filter(Boolean) as Array<{ label: string; action: () => void; danger?: boolean }>;

    openContextMenu(
      event.clientX,
      event.clientY,
      options.flatMap((option, index) => {
        const item: Array<{ label?: string; action?: () => void; danger?: boolean; divider?: boolean }> = [option];
        if (index < options.length - 1) item.push({ divider: true });
        return item;
      }),
      `/suppliers/${supplier.id}`,
    );
  };

  const tableHeaders = ['Supplier', 'Source', 'External ID', 'Primary contact', 'Compliance', 'Location'];

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-1 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Master data</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Supplier directory</h1>
          <p className="text-sm text-muted-foreground">
            Manage suppliers and open dedicated create and edit pages for full compliance field entry.
          </p>
        </div>
        <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {suppliersAwaiting ? '…' : `${compactNumber(totalSuppliers)} supplier${totalSuppliers === 1 ? '' : 's'}`}
        </p>
      </header>

      {supplierSourceMode === 'EXTERNAL_ONLY' ? (
        <Alert>
          <AlertDescription>
            Manual supplier creation is disabled: this company uses external-only suppliers. Add suppliers via the
            integration API or party lists sync from company settings.
          </AlertDescription>
        </Alert>
      ) : null}

      <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="grid min-w-0 flex-1 gap-4 md:grid-cols-[minmax(0,1.6fr)_12rem]">
            <div className="space-y-2">
              <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Search</span>
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search by name, email, contact, phone, or external ID"
              />
            </div>
            <div className="space-y-2">
              <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Source</span>
              <Select
                value={sourceFilter}
                onChange={(event) => setSourceFilter(event.target.value as SupplierSourceFilter)}
              >
                <option value="all">All sources</option>
                <option value="local">Local only</option>
                <option value="synced">Synced only</option>
              </Select>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={supplierExport.pending}
              onClick={() => void supplierExport.run(handleExport)}
            >
              Export
            </Button>
            {canImport ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setImportModalOpen(true)}>
                Import
              </Button>
            ) : null}
            {canCreateLocalSupplier ? (
              <Link href="/suppliers/new" className={buttonVariants({ size: 'sm' })}>
                New supplier
              </Link>
            ) : canCreate && supplierSourceMode === 'EXTERNAL_ONLY' ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled
                title="This company uses external-only suppliers. Use the integration API or party lists sync from company settings."
              >
                New supplier
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      <SupplierImportModal isOpen={importModalOpen} onClose={() => setImportModalOpen(false)} />

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>Failed to load suppliers. Please try again.</AlertDescription>
        </Alert>
      ) : suppliersAwaiting ? (
        <section className="overflow-clip rounded-lg border border-border bg-card shadow-sm">
          <ListTable>
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {tableHeaders.map((header) => (
                    <th
                      key={header}
                      className="px-4 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                    >
                      {header}
                    </th>
                  ))}
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                <TableSkeleton rows={6} columns={tableHeaders.length + 1} />
              </tbody>
            </table>
          </ListTable>
        </section>
      ) : totalSuppliers === 0 ? (
        <section className="rounded-lg border border-border bg-card p-10 text-center shadow-sm">
          <p className="text-sm font-medium uppercase tracking-wide text-muted-foreground">Suppliers</p>
          <h2 className="mt-3 text-lg font-semibold text-foreground">
            {!deferredQuery && sourceFilter === 'all'
              ? 'No suppliers yet'
              : 'No suppliers match these filters'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {!deferredQuery && sourceFilter === 'all'
              ? 'Create a supplier to start building your supplier master.'
              : 'Adjust the filters or search query to widen the results.'}
          </p>
          {!deferredQuery && sourceFilter === 'all' && canCreateLocalSupplier ? (
            <div className="mt-5 flex justify-center gap-3">
              <Link href="/suppliers/new" className={buttonVariants({ size: 'sm' })}>
                Create supplier
              </Link>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="overflow-clip rounded-lg border border-border bg-card shadow-sm">
          <ListTable>
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {tableHeaders.map((header) => (
                    <th
                      key={header}
                      className="px-4 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                    >
                      {header}
                    </th>
                  ))}
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {suppliers.map((supplier) => (
                  <tr
                    key={supplier.id}
                    className="cursor-pointer border-t border-border align-top transition-colors hover:bg-muted/40"
                    data-nav-href={`/suppliers/${supplier.id}`}
                    {...openOnDoubleClick(() => openSupplierDetails(supplier.id))}
                    onContextMenu={(event) => openSupplierContextMenu(supplier, event)}
                  >
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="font-semibold text-foreground">{supplier.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {supplier.email || supplier.phone || 'No email or phone'}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex flex-wrap gap-2">
                        {supplier.source === 'PARTY_API_SYNC' ? (
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[10px] uppercase tracking-wide',
                              'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-200',
                            )}
                          >
                            Synced
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[10px] uppercase tracking-wide',
                              'border-border bg-muted/40 text-muted-foreground',
                            )}
                          >
                            Local
                          </Badge>
                        )}
                        {!supplier.isActive ? (
                          <Badge variant="secondary" className="text-[10px] uppercase tracking-wide">
                            Inactive
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <p className="font-mono text-xs text-foreground">{supplier.externalPartyId ?? 'Not linked'}</p>
                    </td>
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="text-sm text-foreground">{supplier.contactPerson || 'Not set'}</p>
                        <p className="text-xs text-muted-foreground">
                          {supplier.phone || supplier.email || 'No direct contact'}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="text-sm text-foreground">{supplier.tradeLicenseNumber || 'No trade license'}</p>
                        <p className="text-xs text-muted-foreground">TRN: {supplier.trnNumber || 'Not set'}</p>
                        <p className="text-xs text-muted-foreground">
                          License expiry: {formatDate(supplier.tradeLicenseExpiry)}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="text-sm text-foreground">{supplier.city || 'No city'}</p>
                        <p className="text-xs text-muted-foreground">{supplier.address || 'No address'}</p>
                      </div>
                    </td>
                    <RowActionsCell actions={[{ label: 'View', icon: Eye, href: `/suppliers/${supplier.id}` }]} />
                  </tr>
                ))}
              </tbody>
            </table>
          </ListTable>
          <DirectoryListPagination
            page={safePage}
            pageSize={pageSize}
            totalPages={totalPages}
            total={totalSuppliers}
            pageStart={listOffset}
            pageEnd={listOffset + suppliers.length}
            pageSizeOptions={SUPPLIER_PAGE_SIZE_OPTIONS}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </section>
      )}

      <SupplierDeleteModal
        supplier={deleteTarget}
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onFinished={() => setDeleteTarget(null)}
      />
    </div>
  );
}

