'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Eye } from 'lucide-react';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import toast from 'react-hot-toast';
import { formatCurrency, formatDate as formatCalendarDate } from '@/lib/utils/formatters';

import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Select } from '@/components/ui/shadcn/select';
import DirectoryListPagination from '@/components/ui/DirectoryListPagination';
import { TableSkeleton } from '@/components/ui/skeleton/TableSkeleton';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import CustomerDeleteModal from '@/components/customers/CustomerDeleteModal';
import CustomerImportModal from '@/components/customers/CustomerImportModal';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
import { rememberCustomersDirectoryUrl } from '@/lib/customers/customersDirectoryUrl';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { cn } from '@/lib/utils';
import { P } from '@/lib/permissions';
import { canManageAccounting } from '@/lib/accounting/access';
import { canViewCustomerPayments } from '@/lib/customers/customerHistoryRules';
import { salesAccess } from '@/lib/sales/access';
import {
  canCreateCustomers,
  canDeleteCustomers,
  canEditCustomers,
  canImportCustomers,
} from '@/lib/auth/customerAccess';
import { exportCustomersToXlsx } from '@/lib/import-export/exportCustomers';
import { useGlobalContextMenu } from '@/providers/ContextMenuProvider';
import {
  useGetCustomersPageQuery,
  useLazyGetCustomersForExportQuery,
  CUSTOMER_PAGE_SIZE_OPTIONS,
  type Customer,
  type CustomerFilter,
} from '@/store/hooks';

function parsePage(value: string | null) {
  const page = Number(value);
  return Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
}

function parsePageSize(value: string | null) {
  const size = Number(value);
  return (CUSTOMER_PAGE_SIZE_OPTIONS as readonly number[]).includes(size) ? size : CUSTOMER_PAGE_SIZE_OPTIONS[0];
}

/** The list opens on active customers. */
function parseStatus(value: string | null): CustomerFilter {
  return value === 'all' || value === 'inactive' ? value : 'active';
}

function formatDate(value?: string | Date | null) {
  if (!value) return 'Not set';
  return formatCalendarDate(value) || 'Not set';
}

function compactNumber(value: number) {
  return new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(value);
}

/** Shown under the customer's name when the list has no room for them. */
const TUCKED_HEADERS = ['Source', 'Compliance', 'Address'];

export default function CustomersPage() {
  const currencyCode = useCompanyCurrency();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const { openMenu: openContextMenu } = useGlobalContextMenu();
  const user = session?.user;
  const canCreate = user ? canCreateCustomers(user) : false;
  const canEdit = user ? canEditCustomers(user) : false;
  const canDelete = user ? canDeleteCustomers(user) : false;
  const canImport = user ? canImportCustomers(user) : false;
  const canCreateJob = user ? user.isSuperAdmin || user.permissions.includes(P.JOB_CREATE) : false;

  const [pageSize, setPageSize] = useState(() => parsePageSize(searchParams.get('pageSize')));
  const [page, setPage] = useState(() => parsePage(searchParams.get('page')));
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('q') ?? '');
  const [statusFilter, setStatusFilter] = useState<CustomerFilter>(() => parseStatus(searchParams.get('status')));

  const deferredQuery = useDeferredValue(searchQuery.trim());

  const listOffset = (page - 1) * pageSize;
  const {
    data: customersPage,
    isFetching,
    isLoading,
    isUninitialized,
    isError,
    error,
  } = useGetCustomersPageQuery(
    {
      limit: pageSize,
      offset: listOffset,
      search: deferredQuery || undefined,
      status: statusFilter,
    },
    { refetchOnMountOrArgChange: 30 },
  );
  const customersAwaiting = isAwaitingFirstResult({
    data: customersPage,
    isFetching,
    isLoading,
    isUninitialized,
    isError,
    sessionLoading: status === 'loading',
  });
  const customers = customersPage?.items ?? [];
  const totalCustomers = customersPage?.total ?? 0;

  const [customerSourceMode, setCustomerSourceMode] = useState<'HYBRID' | 'EXTERNAL_ONLY' | 'INTERNAL_ONLY'>('HYBRID');

  useEffect(() => {
    if (!session?.user?.activeCompanyId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/companies/${session.user.activeCompanyId}`, { cache: 'no-store' });
        const json = await res.json();
        if (!cancelled && res.ok && json?.success) {
          const m = json.data?.customerSourceMode;
          setCustomerSourceMode(
            m === 'EXTERNAL_ONLY' || m === 'INTERNAL_ONLY' || m === 'HYBRID' ? m : 'HYBRID',
          );
        }
      } catch {
        if (!cancelled) setCustomerSourceMode('HYBRID');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.activeCompanyId]);

  const canCreateLocalCustomer = canCreate && customerSourceMode !== 'EXTERNAL_ONLY';

  const [importModalOpen, setImportModalOpen] = useState(false);
  const customerExport = useSingleFlight();
  const [fetchCustomersForExport] = useLazyGetCustomersForExportQuery();
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  const totalPages = Math.max(1, Math.ceil(totalCustomers / pageSize));
  const safePage = customersPage ? Math.min(page, totalPages) : page;

  const filterKey = `${deferredQuery}\u0000${statusFilter}\u0000${pageSize}`;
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
    if (customersPage && page !== safePage) setPage(safePage);
  }, [page, safePage, customersPage]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (deferredQuery) params.set('q', deferredQuery);
    if (statusFilter !== 'active') params.set('status', statusFilter);
    if (page > 1) params.set('page', String(page));
    if (pageSize !== CUSTOMER_PAGE_SIZE_OPTIONS[0]) params.set('pageSize', String(pageSize));
    const query = params.toString();
    const href = query ? `/customers?${query}` : '/customers';
    rememberCustomersDirectoryUrl(href);
    if (typeof window !== 'undefined' && window.location.pathname === '/customers') {
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== href) router.replace(href, { scroll: false });
    }
  }, [deferredQuery, statusFilter, page, pageSize, router]);

  const openDeleteModal = (customer: Customer) => {
    if (customer.source === 'PARTY_API_SYNC') {
      toast.error('Synced customers cannot be deleted here. Edit the record to deactivate it if needed.');
      return;
    }
    setDeleteTarget({ id: customer.id, name: customer.name });
  };

  const handleExport = async () => {
    try {
      const all = await fetchCustomersForExport().unwrap();
      if (all.length === 0) {
        toast.error('No customers to export');
        return;
      }
      exportCustomersToXlsx(all);
      toast.success(`Exported ${all.length} customer(s)`);
    } catch {
      toast.error('Failed to export customers');
    }
  };

  const openCustomerDetails = (customerId: string) => {
    router.push(`/customers/${customerId}`);
  };

  const openCustomerContextMenu = (customer: Customer, event: React.MouseEvent) => {
    event.preventDefault();

    const options = [
      {
        label: 'Open details',
        action: () => openCustomerDetails(customer.id),
      },
      canEdit
        ? {
            label: 'Edit customer',
            action: () => router.push(`/customers/${customer.id}/edit`),
          }
        : null,
      canCreateJob
        ? {
            label: 'Create job',
            action: () => router.push(`/customers/jobs/form?mode=create&customerId=${customer.id}`),
          }
        : null,
      canDelete
        ? {
            label:
              customer.source === 'PARTY_API_SYNC'
                ? 'Deletion disabled for synced customer'
                : 'Delete customer',
            action: () => openDeleteModal(customer),
            danger: customer.source !== 'PARTY_API_SYNC',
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
      `/customers/${customer.id}`,
    );
  };

  const showMoney = user ? canViewCustomerPayments(salesAccess(user), canManageAccounting(user)) : false;
  const tableHeaders = ['Customer', 'Source', 'Jobs', ...(showMoney ? ['Open receivable'] : []), 'Primary contact', 'Compliance', 'Address'];

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-1 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Master data</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Customer directory</h1>
          <p className="text-sm text-muted-foreground">
            Manage customers and open one to see its jobs, sales, payments, and documents.
          </p>
        </div>
        <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {customersAwaiting ? '…' : `${compactNumber(totalCustomers)} customer${totalCustomers === 1 ? '' : 's'}`}
        </p>
      </header>

      {customerSourceMode === 'EXTERNAL_ONLY' ? (
        <Alert>
          <AlertDescription>
            Manual customer creation is disabled: this company uses external-only customers. Add customers via the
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
                placeholder="Search by customer, contact, phone, TRN, job number, site, or project"
              />
            </div>
            <div className="space-y-2">
              <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Status</span>
              <Select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as CustomerFilter)}
              >
                <option value="active">Active only</option>
                <option value="inactive">Inactive only</option>
                <option value="all">All customers</option>
              </Select>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={customerExport.pending}
              onClick={() => void customerExport.run(handleExport)}
            >
              Export
            </Button>
            {canImport ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setImportModalOpen(true)}>
                Import
              </Button>
            ) : null}
            {canCreateLocalCustomer ? (
              <Link href="/customers/new" className={buttonVariants({ size: 'sm' })}>
                New customer
              </Link>
            ) : canCreate && customerSourceMode === 'EXTERNAL_ONLY' ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled
                title="This company uses external-only customers. Use the integration API or party lists sync from company settings."
              >
                New customer
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      <CustomerImportModal isOpen={importModalOpen} onClose={() => setImportModalOpen(false)} />

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>Failed to load customers. Please try again.</AlertDescription>
        </Alert>
      ) : customersAwaiting ? (
        <section className="overflow-clip rounded-lg border border-border bg-card shadow-sm">
          <ListTable>
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {tableHeaders.map((header) => (
                    <th
                      key={header}
                      className={cn('px-4 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground', header === 'Open receivable' && 'whitespace-nowrap text-right')}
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
      ) : totalCustomers === 0 ? (
        <section className="rounded-lg border border-border bg-card p-10 text-center shadow-sm">
          <p className="text-sm font-medium uppercase tracking-wide text-muted-foreground">Customers</p>
          <h2 className="mt-3 text-lg font-semibold text-foreground">
            {!deferredQuery && statusFilter !== 'inactive'
              ? 'No customers yet'
              : 'No customers match these filters'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {!deferredQuery && statusFilter !== 'inactive'
              ? 'Create a customer to start building your customer master.'
              : 'Adjust the filters or search query to widen the results.'}
          </p>
          {!deferredQuery && statusFilter !== 'inactive' && canCreateLocalCustomer ? (
            <div className="mt-5 flex justify-center gap-3">
              <Link href="/customers/new" className={buttonVariants({ size: 'sm' })}>
                Create customer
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
                      className={cn('px-4 py-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground', header === 'Open receivable' && 'whitespace-nowrap text-right', TUCKED_HEADERS.includes(header) && 'list-tuck-wide')}
                    >
                      {header}
                    </th>
                  ))}
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => {
                  const jobCount = customer.jobStats?.totalJobs ?? 0;
                  const variationCount = customer.jobStats?.variations ?? 0;
                  const matchedJobs = customer.jobStats?.matchedJobs ?? 0;
                  const sourceBadges = (
                    <div className="flex flex-wrap gap-2">
                      {customer.source === 'PARTY_API_SYNC' ? (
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
                      {!customer.isActive ? (
                        <Badge variant="secondary" className="text-[10px] uppercase tracking-wide">
                          Inactive
                        </Badge>
                      ) : null}
                    </div>
                  );
                  return (
                  <tr
                    key={customer.id}
                    className="cursor-pointer border-t border-border align-top transition-colors hover:bg-muted/40"
                    data-nav-href={`/customers/${customer.id}`}
                    {...openOnDoubleClick(() => openCustomerDetails(customer.id))}
                    onContextMenu={(event) => openCustomerContextMenu(customer, event)}
                  >
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="font-semibold text-foreground">{customer.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {customer.email || customer.phone || 'No email or phone'}
                        </p>
                        <TuckedCells
                          wide
                          items={[
                            { label: 'Source', value: sourceBadges },
                            { label: 'Trade license', value: customer.tradeLicenseNumber },
                            { label: 'TRN', value: customer.trnNumber },
                            { label: 'License expiry', value: customer.tradeLicenseExpiry && formatDate(customer.tradeLicenseExpiry) },
                            { label: 'Address', value: customer.address },
                          ].filter((item) => item.value)}
                        />
                      </div>
                    </td>
                    <td className="list-tuck-wide px-4 py-4">{sourceBadges}</td>
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="whitespace-nowrap text-sm text-foreground">
                          {jobCount} job{jobCount === 1 ? '' : 's'}
                        </p>
                        <p className="whitespace-nowrap text-xs text-muted-foreground">
                          {customer.jobStats?.activeJobs ?? 0} active
                          {variationCount > 0 ? ` · ${variationCount} variation${variationCount === 1 ? '' : 's'}` : ''}
                        </p>
                        {matchedJobs > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-amber-500/40 bg-amber-500/10 text-[10px] uppercase tracking-wide text-amber-800 dark:text-amber-200"
                          >
                            {matchedJobs} job match{matchedJobs === 1 ? '' : 'es'}
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    {showMoney ? (
                      <td className="whitespace-nowrap px-4 py-4 text-right text-sm tabular-nums">
                        {customer.openReceivable ? (
                          <span className={cn('font-medium', customer.openReceivable > 0 ? 'text-amber-800 dark:text-amber-200' : 'text-foreground')}>
                            {formatCurrency(customer.openReceivable, currencyCode)}
                            {customer.openReceivable < 0 ? <span className="block text-xs font-normal text-muted-foreground">Paid ahead</span> : null}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{formatCurrency(0, currencyCode)}</span>
                        )}
                      </td>
                    ) : null}
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <p className="text-sm text-foreground">{customer.contactPerson || 'Not set'}</p>
                        <p className="text-xs text-muted-foreground">
                          {customer.phone || customer.email || 'No direct contact'}
                        </p>
                      </div>
                    </td>
                    <td className="list-tuck-wide px-4 py-4">
                      <div className="space-y-1">
                        <p className="text-sm text-foreground">{customer.tradeLicenseNumber || 'No trade license'}</p>
                        <p className="whitespace-nowrap text-xs text-muted-foreground">TRN: {customer.trnNumber || 'Not set'}</p>
                        <p className="whitespace-nowrap text-xs text-muted-foreground">
                          License expiry: {formatDate(customer.tradeLicenseExpiry)}
                        </p>
                      </div>
                    </td>
                    <td className="list-tuck-wide px-4 py-4">
                      <p className="min-w-40 max-w-xs text-sm text-foreground">{customer.address || 'No address'}</p>
                    </td>
                    <RowActionsCell actions={[{ label: 'View', icon: Eye, href: `/customers/${customer.id}` }]} />
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </ListTable>
          <DirectoryListPagination
            page={safePage}
            pageSize={pageSize}
            totalPages={totalPages}
            total={totalCustomers}
            pageStart={listOffset}
            pageEnd={listOffset + customers.length}
            pageSizeOptions={CUSTOMER_PAGE_SIZE_OPTIONS}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </section>
      )}

      <CustomerDeleteModal
        customer={deleteTarget}
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onFinished={() => setDeleteTarget(null)}
      />
    </div>
  );
}

