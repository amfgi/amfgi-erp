'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { BadgeCheck, BookOpen, Calculator, ChevronDown, Copy, ExternalLink, Pencil, SquarePen, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import JobDeleteModal from '@/components/jobs/JobDeleteModal';
import JobPromoteModal from '@/components/jobs/JobPromoteModal';
import JobQuickEditModal from '@/components/jobs/JobQuickEditModal';
import JobVariationImportModal from '@/components/jobs/JobVariationImportModal';
import ParentJobImportModal from '@/components/jobs/ParentJobImportModal';
import JobListRow, { jobListColumns } from '@/components/jobs/list/JobListRow';
import { materialCard } from '@/components/materials/materialStyles';
import type { ContextMenuOption } from '@/components/ui/ContextMenu';
import DirectoryListPagination from '@/components/ui/DirectoryListPagination';
import type { RowAction } from '@/components/ui/RowActions';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Input } from '@/components/ui/shadcn/input';
import { Select } from '@/components/ui/shadcn/select';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { exportJobVariationsToXlsx } from '@/lib/import-export/exportJobVariations';
import { exportParentJobsToXlsx } from '@/lib/import-export/exportParentJobs';
import {
  DEFAULT_CUSTOMER_JOBS_LIST_PREFS,
  readCustomerJobsListPrefs,
  writeCustomerJobsListPrefs,
  type JobStatusFilter,
} from '@/lib/jobs/customerJobsListPrefs';
import { invalidateJobCaches } from '@/lib/jobs/jobCacheInvalidation';
import { JOB_LIST_SORTS, parseJobListSort } from '@/lib/jobs/jobListSort';
import { useJobLiveUpdate } from '@/lib/jobs/jobLiveUpdate';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import { cn } from '@/lib/utils';
import { useGlobalContextMenu } from '@/providers/ContextMenuProvider';
import type { Job } from '@/store/api/endpoints/jobs';
import {
  useAppDispatch,
  useGetJobsPageQuery,
  useLazyGetJobsForExportQuery,
  JOB_PAGE_SIZE_OPTIONS,
} from '@/store/hooks';

const STATUS_TABS: Array<{ id: JobStatusFilter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'ACTIVE', label: 'Active' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'ON_HOLD', label: 'On hold' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

/** An action of the three-dot menu and the right-click menu. A new group starts after a line. */
type JobMenuItem = RowAction & { group: number; onlyInRowMenu?: boolean };

/** A second click within this time is a double click, so the variations stay open for it. */
const DOUBLE_CLICK_MS = 250;

function compactNumber(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
}

function plural(count: number, one: string) {
  return `${compactNumber(count)} ${one}${count === 1 ? '' : 's'}`;
}

export default function CustomerJobsPage() {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const currencyCode = useCompanyCurrency();
  const { data: session, status } = useSession();
  const companyId = session?.user?.activeCompanyId;
  const [statusFilter, setStatusFilter] = useState<JobStatusFilter>(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.statusFilter);
  const [searchQuery, setSearchQuery] = useState(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.searchQuery);
  const [sort, setSort] = useState(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.sort);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.pageSize);
  const [listPrefsHydrated, setListPrefsHydrated] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  /** Parent jobs the user opened or closed. The others follow the filter. */
  const [openByJobId, setOpenByJobId] = useState<Record<string, boolean>>({});
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const deferredSearch = useDeferredValue(searchQuery);

  const {
    data: jobsPage,
    currentData: currentJobsPage,
    isFetching: jobsLoading,
    isLoading: jobsInitialLoading,
    isUninitialized: jobsUninitialized,
    isError: jobsError,
    refetch: refetchJobsPage,
  } = useGetJobsPageQuery(
    {
      limit: pageSize,
      offset: (page - 1) * pageSize,
      search: deferredSearch,
      status: statusFilter,
      scope: 'PARENT_WITH_VARIATIONS',
      sort,
    },
    // The amount due changes on the invoice pages, so it is read again on every visit.
    { refetchOnMountOrArgChange: true },
  );

  useJobLiveUpdate(
    useCallback(() => {
      invalidateJobCaches(dispatch);
      void refetchJobsPage();
    }, [dispatch, refetchJobsPage]),
  );
  const jobsAwaiting = isAwaitingFirstResult({
    data: jobsPage,
    isFetching: jobsLoading,
    isLoading: jobsInitialLoading,
    isUninitialized: jobsUninitialized,
    isError: jobsError,
    sessionLoading: status === 'loading',
  });
  const jobs = jobsPage?.items ?? [];
  const totalJobs = jobsPage?.total ?? 0;
  const statusCounts = jobsPage?.statusCounts;
  const loadFailed = jobsError && !currentJobsPage;
  const showMoney = jobs.some((job) => job.money);
  const showDue = jobs.some((job) => job.money?.dueFils != null);

  const [fetchJobsForExport] = useLazyGetJobsForExportQuery();
  const { openMenu: openContextMenu } = useGlobalContextMenu();

  const isSA = session?.user?.isSuperAdmin ?? false;
  const perms = (session?.user?.permissions ?? []) as string[];
  const canCreate = isSA || perms.includes('job.create');
  const canEdit = isSA || perms.includes('job.edit');
  const canDelete = isSA || perms.includes('job.delete');
  const canView = isSA || perms.includes('job.view');
  const canImport = canCreate || canEdit;

  type JobSourceModeUi = 'HYBRID' | 'EXTERNAL_ONLY' | 'INTERNAL_ONLY';
  const [jobSourceMode, setJobSourceMode] = useState<JobSourceModeUi>('HYBRID');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const parentExport = useSingleFlight();
  const variationExport = useSingleFlight();
  const [variationImportModalOpen, setVariationImportModalOpen] = useState(false);
  const [quickEditJob, setQuickEditJob] = useState<Job | null>(null);
  const [promoteJob, setPromoteJob] = useState<Job | null>(null);
  const [deleteJobTarget, setDeleteJobTarget] = useState<Job | null>(null);

  useEffect(() => {
    if (!companyId) {
      setListPrefsHydrated(false);
      return;
    }

    const stored = readCustomerJobsListPrefs(companyId);
    if (stored) {
      if (stored.searchQuery !== undefined) setSearchQuery(stored.searchQuery);
      if (stored.statusFilter !== undefined) setStatusFilter(stored.statusFilter);
      if (stored.pageSize !== undefined) setPageSize(stored.pageSize);
      if (stored.sort !== undefined) setSort(stored.sort);
    } else {
      setSearchQuery(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.searchQuery);
      setStatusFilter(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.statusFilter);
      setPageSize(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.pageSize);
      setSort(DEFAULT_CUSTOMER_JOBS_LIST_PREFS.sort);
    }
    setPage(1);
    setListPrefsHydrated(true);
  }, [companyId]);

  useEffect(() => {
    if (!companyId || !listPrefsHydrated) return;
    writeCustomerJobsListPrefs(companyId, {
      searchQuery,
      statusFilter,
      pageSize,
      sort,
    });
  }, [companyId, listPrefsHydrated, searchQuery, statusFilter, pageSize, sort]);

  useEffect(() => {
    if (!session?.user?.activeCompanyId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/companies/${session.user.activeCompanyId}`, { cache: 'no-store' });
        const json = await res.json();
        if (!cancelled && res.ok && json?.success) {
          const m = json.data?.jobSourceMode;
          setJobSourceMode(m === 'EXTERNAL_ONLY' || m === 'INTERNAL_ONLY' || m === 'HYBRID' ? m : 'HYBRID');
        }
      } catch {
        if (!cancelled) setJobSourceMode('HYBRID');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.activeCompanyId]);

  useEffect(() => {
    setPage(1);
    setSelectedJobId(null);
  }, [deferredSearch, statusFilter, pageSize, sort]);

  useEffect(() => {
    setOpenByJobId({});
  }, [deferredSearch, statusFilter]);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (selectedJobId && !jobs.some((job) => job.id === selectedJobId || job.variations?.some((item) => item.id === selectedJobId))) {
      setSelectedJobId(null);
    }
  }, [jobs, selectedJobId]);

  const hasVariations = (job: Job) => Boolean(job.variations?.length);
  /** Open from the start when only a variation matches the search or status. */
  const isOpen = (job: Job) => hasVariations(job) && (openByJobId[job.id] ?? job.matchesFilter === false);
  const setOpen = (job: Job, open: boolean) => setOpenByJobId((current) => ({ ...current, [job.id]: open }));

  /** Opens at once, but closes a moment later: a double click opens the job instead. */
  const toggleFromRow = (job: Job) => {
    clearTimeout(closeTimer.current);
    if (isOpen(job)) closeTimer.current = setTimeout(() => setOpen(job, false), DOUBLE_CLICK_MS);
    else setOpen(job, true);
  };

  const totalVariationsOnPage = jobs.reduce((sum, job) => sum + (job.variations?.length ?? 0), 0);
  const apiJobsOnPage = jobs.filter((job) => job.source === 'EXTERNAL_API').length;

  const totalPages = Math.max(1, Math.ceil(totalJobs / pageSize));

  // The last page can become empty, for example after its only job is deleted.
  if (currentJobsPage && page > totalPages) setPage(totalPages);

  const pageStart = totalJobs === 0 ? 0 : (page - 1) * pageSize;

  const handleCreateJob = () => {
    router.push('/customers/jobs/form?mode=create');
  };

  const jobMenu = (job: Job): JobMenuItem[] => {
    const href = `/customers/jobs/${job.id}`;
    const items: Array<JobMenuItem | false> = [
      { group: 1, label: 'Open Job Ledger', icon: BookOpen, href },
      // The right-click menu adds this one by itself.
      { group: 1, label: 'Open in new tab', icon: ExternalLink, onlyInRowMenu: true, onClick: () => window.open(href, '_blank', 'noopener,noreferrer') },
      Boolean(job.parentJobId) && { group: 1, label: 'Budget', icon: Calculator, href: `/stock/job-budget/${job.id}` },
      canEdit && Boolean(job.isProvisional) && !job.parentJobId && {
        group: 2,
        label: 'Confirm provisional job',
        icon: BadgeCheck,
        onClick: () => setPromoteJob(job),
      },
      canEdit && { group: 2, label: 'Quick edit', icon: SquarePen, onClick: () => setQuickEditJob(job) },
      canEdit && { group: 2, label: 'Edit Job', icon: Pencil, href: `/customers/jobs/form?mode=edit&id=${job.id}` },
      canCreate && !job.parentJobId && {
        group: 3,
        label: 'Create Variation',
        icon: Copy,
        href: `/customers/jobs/form?mode=variation&parentJobId=${job.id}&customerId=${job.customerId}`,
      },
      canDelete && {
        group: 4,
        label: job.parentJobId ? 'Delete Variation' : 'Delete Job',
        icon: Trash2,
        tone: 'danger',
        onClick: () => setDeleteJobTarget(job),
      },
    ];
    return items.filter((item): item is JobMenuItem => Boolean(item));
  };

  const handleJobContextMenu = (job: Job, e: React.MouseEvent) => {
    e.preventDefault();
    const options: ContextMenuOption[] = [];
    let group = 1;
    for (const item of jobMenu(job)) {
      if (item.onlyInRowMenu) continue;
      if (item.group !== group) options.push({ divider: true });
      group = item.group;
      const { href } = item;
      options.push({ label: item.label, danger: item.tone === 'danger', action: href ? () => router.push(href) : item.onClick });
    }
    openContextMenu(e.clientX, e.clientY, options, `/customers/jobs/${job.id}`);
  };

  const exportParents = () =>
    void parentExport.run(async () => {
      const allJobs = await fetchJobsForExport().unwrap();
      const count = exportParentJobsToXlsx(allJobs);
      if (count === 0) {
        toast.error('No parent jobs to export');
        return;
      }
      toast.success(`Exported ${count} parent job(s)`);
    });

  const exportVariations = () =>
    void variationExport.run(async () => {
      const allJobs = await fetchJobsForExport().unwrap();
      const count = exportJobVariationsToXlsx(allJobs);
      if (count === 0) {
        toast.error('No job variations to export');
        return;
      }
      toast.success(`Exported ${count} variation(s)`);
    });

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
  };

  const renderRow = (job: Job, parent?: Job) => {
    const canExpand = hasVariations(job);
    const open = isOpen(job);
    return (
      <JobListRow
        key={job.id}
        job={job}
        parent={parent}
        open={open}
        selected={selectedJobId === job.id}
        showMoney={showMoney}
        currencyCode={currencyCode}
        menu={jobMenu(job)}
        onRowClick={(clicks) => {
          setSelectedJobId(job.id);
          if (!canExpand) return;
          // The second click of a double click only stops the row from closing.
          if (clicks > 1) clearTimeout(closeTimer.current);
          else toggleFromRow(job);
        }}
        onToggle={() => {
          clearTimeout(closeTimer.current);
          setOpen(job, !open);
        }}
        onKeyToggle={() => {
          setSelectedJobId(job.id);
          if (canExpand) setOpen(job, !open);
        }}
        onContextMenu={(event) => handleJobContextMenu(job, event)}
      />
    );
  };

  const sourceNotice =
    jobSourceMode === 'EXTERNAL_ONLY'
      ? { title: 'External API parents.', text: 'Parent jobs come from the external API, so Add job is off. You can still add local variations to them.' }
      : jobSourceMode === 'INTERNAL_ONLY'
        ? { title: 'Internal-only jobs.', text: 'Job sync from the Project Management API is off. Use local parent jobs and variations only.' }
        : null;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-8">
      <ParentJobImportModal isOpen={importModalOpen} onClose={() => setImportModalOpen(false)} />
      <JobVariationImportModal
        isOpen={variationImportModalOpen}
        onClose={() => setVariationImportModalOpen(false)}
      />
      <JobQuickEditModal
        isOpen={Boolean(quickEditJob)}
        onClose={() => setQuickEditJob(null)}
        job={quickEditJob}
      />
      <JobPromoteModal isOpen={Boolean(promoteJob)} onClose={() => setPromoteJob(null)} job={promoteJob} />
      <JobDeleteModal
        isOpen={Boolean(deleteJobTarget)}
        onClose={() => setDeleteJobTarget(null)}
        job={deleteJobTarget}
        canEdit={canEdit}
      />

      <header className={materialCard}>
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">Jobs</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {loadFailed ? 'Not loaded' : jobsAwaiting ? 'Loading jobs…' : plural(totalJobs, 'parent job')}
              {loadFailed ? null : <span className="hidden md:inline"> · click to see variations, double-click to open</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-10" data-nav-href="/customers" onClick={() => router.push('/customers')}>
              Customers
            </Button>
            {canView || canImport ? (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-10" loading={parentExport.pending || variationExport.pending}>
                    Import / Export
                    <ChevronDown className="size-3.5" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56 pointer-coarse:[&_[role=menuitem]]:py-2.5">
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Parent jobs</DropdownMenuLabel>
                  {canView ? <DropdownMenuItem onSelect={exportParents}>Export parents to Excel</DropdownMenuItem> : null}
                  {canImport ? <DropdownMenuItem onSelect={() => setImportModalOpen(true)}>Import parents</DropdownMenuItem> : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Variations</DropdownMenuLabel>
                  {canView ? <DropdownMenuItem onSelect={exportVariations}>Export variations to Excel</DropdownMenuItem> : null}
                  {canImport ? <DropdownMenuItem onSelect={() => setVariationImportModalOpen(true)}>Import variations</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {canCreate && jobSourceMode !== 'EXTERNAL_ONLY' ? (
              <Button type="button" size="sm" className="pointer-coarse:h-10" data-nav-href="/customers/jobs/form?mode=create" onClick={handleCreateJob}>
                Add job
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-x-6 border-t border-(--border-soft) px-5 sm:px-6 xl:flex-row xl:items-center xl:justify-between">
          <div role="group" aria-label="Filter by status" className="flex min-w-0 gap-5 overflow-x-auto [scrollbar-width:none]">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'shrink-0 whitespace-nowrap border-b-2 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  statusFilter === tab.id
                    ? 'border-teal-700 text-foreground dark:border-teal-300/80'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
                {statusCounts && !loadFailed ? (
                  <span className="ml-1.5 text-xs font-normal tabular-nums text-muted-foreground">{compactNumber(statusCounts[tab.id])}</span>
                ) : null}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 pb-3 pt-2 sm:flex-row xl:w-[34rem] xl:py-1.5">
            <Input
              type="search"
              aria-label="Search jobs"
              className="min-w-0 pointer-coarse:h-11 sm:flex-1"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Job no, customer, site, project, LPO, quotation…"
            />
            <Select
              aria-label="Sort jobs"
              className="w-40 shrink-0 pointer-coarse:h-11"
              value={sort}
              onChange={(e) => setSort(parseJobListSort(e.target.value))}
            >
              {JOB_LIST_SORTS.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </Select>
          </div>
        </div>
      </header>

      {sourceNotice ? (
        <p className="rounded-xl border border-(--border-soft) bg-card px-4 py-2.5 text-sm text-muted-foreground shadow-sm">
          <span className="font-semibold text-foreground">{sourceNotice.title}</span> {sourceNotice.text}
        </p>
      ) : null}

      <section className={cn(materialCard, '@container min-w-0 overflow-hidden')}>
        {loadFailed ? (
          <div className="px-5 py-12 text-center">
            <h2 className="text-sm font-semibold text-foreground">Could not load the jobs</h2>
            <p className="mb-4 mt-1 text-sm text-muted-foreground">Check the connection and try again.</p>
            <Button type="button" variant="outline" size="sm" loading={jobsLoading} onClick={() => void refetchJobsPage()}>
              Try again
            </Button>
          </div>
        ) : jobsAwaiting ? (
          <div aria-busy="true" aria-label="Loading jobs">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="flex items-center gap-4 border-t border-(--border-soft) px-5 py-3 first:border-t-0">
                <Skeleton className="h-8 w-28 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-48 max-w-full" />
                  <Skeleton className="h-3 w-full max-w-md" />
                </div>
                <Skeleton className="h-6 w-16 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className="px-5 py-12 text-center">
            {searchQuery || statusFilter !== 'ALL' ? (
              <>
                <h2 className="text-sm font-semibold text-foreground">No jobs match the current filters</h2>
                <p className="mb-4 mt-1 text-sm text-muted-foreground">Try another word or status.</p>
                <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                  Clear search and status
                </Button>
              </>
            ) : (
              <h2 className="text-sm font-semibold text-foreground">No jobs yet</h2>
            )}
          </div>
        ) : (
          <>
            <div role="treegrid" aria-label="Jobs">
              <div
                role="row"
                className={cn('hidden px-3 py-2.5 text-xs font-medium text-muted-foreground', jobListColumns(showMoney))}
              >
                <span role="columnheader" className="pl-7.5 pointer-coarse:pl-10.5">Parent job</span>
                <span role="columnheader">Customer and details</span>
                <span role="columnheader">Site</span>
                <span role="columnheader">Start and end</span>
                <span role="columnheader">LPO, quotation</span>
                {showMoney ? <span role="columnheader" className="text-right">{showDue ? 'Value, due' : 'Value'}</span> : null}
                <span role="columnheader">Status</span>
                <span role="columnheader"><span className="sr-only">Actions</span></span>
              </div>
              {jobs.flatMap((job) => [
                renderRow(job),
                ...(isOpen(job) ? (job.variations ?? []).map((variation) => renderRow(variation, job)) : []),
              ])}
            </div>
            <DirectoryListPagination
              inline
              className="border-(--border-soft) bg-transparent sm:px-5"
              note={`${plural(totalVariationsOnPage, 'variation')} and ${plural(apiJobsOnPage, 'API job')} on this page`}
              page={page}
              pageSize={pageSize}
              totalPages={totalPages}
              total={totalJobs}
              pageStart={pageStart}
              pageEnd={pageStart + jobs.length}
              pageSizeOptions={JOB_PAGE_SIZE_OPTIONS}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </>
        )}
      </section>
    </div>
  );
}
