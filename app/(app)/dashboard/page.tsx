'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { redirect } from 'next/navigation';
import Link from 'next/link';

import {
  BarChartBars,
  DashboardFeed,
  DashboardFigures,
  DashboardLowStock,
  DashboardSection,
  DashboardStatRow,
  DashboardTasks,
  DashboardTip,
  DashboardTipLink,
  DayColumns,
  type BarChartItem,
  type DashboardFeedItem,
  type DashboardStat,
  type DashboardTask,
} from '@/components/dashboard';
import { materialCard, materialLink } from '@/components/materials/materialStyles';
import ResponsiveDialog from '@/components/ui/ResponsiveDialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { TooltipProvider } from '@/components/ui/shadcn/tooltip';
import { canManageAccounting } from '@/lib/accounting/access';
import { EMPLOYEE_PORTAL_HOME, isEmployeeSelfServiceUser } from '@/lib/auth/selfService';
import {
  balanceHint,
  chequesDueText,
  dashboardAccess,
  pendingLeaveText,
  pickDashboardFigures,
  shortDay,
} from '@/lib/dashboard/dashboardRules';
import { canViewMaterialCost } from '@/lib/permissions/materialCost';
import { formatAmount } from '@/lib/materials/materialProfile';
import { P } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import {
  useGetDashboardOverviewQuery,
  useGetHrAttendanceOverviewQuery,
  useGetHrEmployeesPageQuery,
  useGetHrLeaveStatsQuery,
  useGetHrPendingCompensationQuery,
  useGetStockDashboardStatsQuery,
  useGetStockExceptionApprovalsQuery,
  useGetStockIntegrityQuery,
  useGetStockValuationQuery,
} from '@/store/hooks';

const PREVIEW_ROWS = 6;
const FEED_ROWS = 8;
const CORRECTIONS_URL = '/reports/stock-exceptions';

const TIPS = {
  stock: { action: 'Click to open the Stock page', detail: 'See the total value and how much sits in each warehouse.' },
  receivable: { action: 'Click to open the Customers page', detail: 'See how much each customer still owes you.' },
  payable: { action: 'Click to open the Pay bill page', detail: 'See unpaid supplier bills and pay them.' },
  jobs: { action: 'Click to open the Jobs page', detail: 'See the jobs and their status.' },
  materials: { action: 'Click to open the Materials page', detail: 'See every material with its stock and unit cost.' },
  batches: { action: 'Click to open the Stock batches page', detail: 'See what is left in each batch and what it cost.' },
  lowStock: { action: 'Click to open the low stock list', detail: 'See what has reached its reorder level, so you can order it.' },
  integrity: {
    action: 'Click to open the Stock integrity page',
    detail: 'See materials where stock, warehouse and batch quantities do not match.',
  },
  corrections: { action: 'Click to open the receipt corrections list', detail: 'See all requests, waiting and approved.' },
  employees: { action: 'Click to open the Employees page', detail: 'See the active employees and open a profile.' },
  leave: { action: 'Click to open the Leave management page', detail: 'See who asked for leave, then approve or reject.' },
  onLeave: { action: 'Click to open the Leave management page', detail: 'See who is on leave and when they return.' },
  attendance: { action: 'Click to open the Attendance page', detail: 'See the attendance saved this month, day by day.' },
  attendanceMissing: {
    action: 'Click to open the Attendance page',
    detail: 'See the scheduled days with no attendance and fill them in.',
  },
  payPackage: { action: 'Click to open the Payroll preview page', detail: 'See the payroll of this month before it is run.' },
  cheques: { action: 'Click to open the Cheques page', detail: 'See the cheque and mark it cleared or bounced.' },
  schedule: { action: 'Click to open the Schedule page', detail: 'See the work schedules and their attendance.' },
  retry: { action: 'Click to load again', detail: 'Tries once more. You stay on this page.' },
} as const;

function currentMonthYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatCount(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
}

function formatMoney(value: number, currencyCode: string) {
  return `${currencyCode} ${formatCount(value)}`;
}

function formatMonthLabel(monthYmd: string) {
  const [year, month] = monthYmd.split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function todayLabel() {
  return new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Dubai',
  });
}

/** A figure is null while it loads, and failed when it could not be loaded. It is never shown as 0 instead. */
function figure<T>(query: { data?: T; isError: boolean }, read: (data: T) => string | number) {
  if (query.data === undefined) return { value: null, failed: query.isError };
  const value = read(query.data);
  return { value: typeof value === 'number' ? formatCount(value) : value };
}

function DashboardSkeleton() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-5 pb-8" aria-busy="true" aria-label="Loading dashboard">
      <div className={cn(materialCard, 'p-5 sm:p-6')}>
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="mt-2 h-4 w-48 max-w-full" />
        <div className="mt-6 grid grid-cols-2 gap-6 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16" />
          ))}
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Skeleton className="h-56 rounded-2xl" />
        <Skeleton className="h-56 rounded-2xl" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { data: session, status } = useSession();

  if (status === 'loading') {
    return <DashboardSkeleton />;
  }

  if (!session?.user) {
    redirect('/login');
  }

  if (isEmployeeSelfServiceUser(session.user)) {
    redirect(EMPLOYEE_PORTAL_HOME);
  }

  if (!session.user.activeCompanyId) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-4">
        <div className="rounded-lg border border-border bg-card px-5 py-6">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Workspace</p>
          <h1 className="mt-1 text-lg font-semibold tracking-tight">Select a company</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Choose an active company from the header to load modules for that workspace.
          </p>
          <Link href="/select-company" className={cn(buttonVariants({ variant: 'default' }), 'mt-4 inline-flex')}>
            Company selection
          </Link>
        </div>
        <Alert>
          <AlertTitle>No active company</AlertTitle>
          <AlertDescription>Use the company switcher in the top bar.</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <DashboardContent
      companyId={session.user.activeCompanyId}
      companyName={session.user.activeCompanyName || 'Company workspace'}
      isSuperAdmin={session.user.isSuperAdmin ?? false}
      permissions={(session.user.permissions ?? []) as string[]}
    />
  );
}

function DashboardContent({
  companyId,
  companyName,
  isSuperAdmin,
  permissions,
}: {
  companyId: string;
  companyName: string;
  isSuperAdmin: boolean;
  permissions: string[];
}) {
  const month = currentMonthYmd();
  const monthLabel = formatMonthLabel(month);
  const can = (permission: string) => isSuperAdmin || permissions.includes(permission);
  const access = dashboardAccess(
    can,
    canManageAccounting({ isSuperAdmin, permissions }),
    canViewMaterialCost(permissions, isSuperAdmin),
  );

  const stats = useGetStockDashboardStatsQuery(undefined, { skip: !access.batches });
  const valuation = useGetStockValuationQuery(undefined, { skip: !access.valuation });
  const integrity = useGetStockIntegrityQuery(undefined, { skip: !access.integrity });
  const approvals = useGetStockExceptionApprovalsQuery(undefined, { skip: !access.corrections });
  const overview = useGetDashboardOverviewQuery(undefined, {
    skip: !access.accounting && !access.jobs,
    refetchOnMountOrArgChange: true,
  });
  const attendance = useGetHrAttendanceOverviewQuery({ month }, { skip: !access.attendance });
  const leave = useGetHrLeaveStatsQuery(undefined, { skip: !access.leave });
  const payPackages = useGetHrPendingCompensationQuery({ month }, { skip: !access.payPackages });
  // Without a company the employees API answers for every company the user can open.
  const oneEmployee = { limit: 1, offset: 0, companyId };
  const skipEmployees = { skip: !access.employees };
  const activeEmployees = useGetHrEmployeesPageQuery({ ...oneEmployee, status: 'ACTIVE' }, skipEmployees);
  const onLeaveEmployees = useGetHrEmployeesPageQuery({ ...oneEmployee, status: 'ON_LEAVE' }, skipEmployees);
  const suspendedEmployees = useGetHrEmployeesPageQuery({ ...oneEmployee, status: 'SUSPENDED' }, skipEmployees);
  const exitedEmployees = useGetHrEmployeesPageQuery({ ...oneEmployee, status: 'EXITED' }, skipEmployees);

  const [allValues, setAllValues] = useState<'warehouses' | 'materials' | null>(null);

  if (!access.any) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <div className={cn(materialCard, 'p-5 sm:p-6')}>
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{companyName}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{todayLabel()}</p>
        </div>
        <Alert>
          <AlertTitle>Limited access</AlertTitle>
          <AlertDescription>
            Ask an administrator for stock, HR, job or accounting permissions to see figures here.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const queries = [
    stats, valuation, approvals, overview, attendance, leave, payPackages,
    activeEmployees, onLeaveEmployees, suspendedEmployees, exitedEmployees,
  ];
  const failedQueries = queries.filter((query) => query.isError && query.data === undefined);
  const integrityFailed = integrity.isError && integrity.data === undefined;
  const awaiting = [...queries, integrity].some((query) => query.isLoading);
  const refreshing = [...queries, integrity].some((query) => query.isFetching);

  const currencyCode = valuation.data?.summary.currencyCode ?? 'AED';
  const receivable = overview.data?.receivable;
  const payable = overview.data?.payable;
  const waitingCorrections = approvals.data?.summary.receiptLineCorrectionPendingCount ?? 0;
  const lowStockCount = stats.data?.lowStockCount ?? 0;
  const integrityIssues = integrity.data?.summary.materialsWithExceptions ?? 0;
  const pendingLeave = leave.data?.pendingCount ?? 0;
  const missingAttendance = attendance.data?.monthStats.pendingScheduleDays ?? 0;
  const needPackage = payPackages.data?.employees ?? [];

  const mainStats: Array<DashboardStat | false> = [
    access.stock && {
      key: 'stock-value',
      label: 'Stock value',
      ...figure(valuation, (data) => formatMoney(data.summary.totalStockValue, currencyCode)),
      hint: 'At batch cost (FIFO)',
      href: '/stock',
      tip: TIPS.stock,
    },
    access.accounting && {
      key: 'receivable',
      label: 'To receive',
      ...figure(overview, (data) => formatAmount(data.receivable?.total ?? 0, currencyCode)),
      hint: receivable ? balanceHint(receivable, 'invoice') : undefined,
      ...(can(P.CUSTOMER_VIEW) ? { href: '/customers', tip: TIPS.receivable } : {}),
    },
    access.accounting && {
      key: 'payable',
      label: 'To pay',
      ...figure(overview, (data) => formatAmount(data.payable?.total ?? 0, currencyCode)),
      hint: payable ? balanceHint(payable, 'bill') : undefined,
      href: '/accounting/pay-bill',
      tip: TIPS.payable,
    },
    access.jobs && {
      key: 'jobs',
      label: 'Active jobs',
      ...figure(overview, (data) => data.jobs?.active ?? 0),
      hint: overview.data?.jobs
        ? `For ${overview.data.jobs.customers} customer${overview.data.jobs.customers === 1 ? '' : 's'}`
        : undefined,
      href: '/customers/jobs',
      tip: TIPS.jobs,
    },
  ];
  const stockStats: Array<DashboardStat | false> = [
    access.materials && {
      key: 'materials',
      label: 'Active materials',
      ...figure(stats, (data) => data.activeMaterials),
      href: '/stock/materials',
      tip: TIPS.materials,
    },
    access.batches && {
      key: 'batches',
      label: 'Open batches',
      ...figure(stats, (data) => `${formatCount(data.openBatches)} of ${formatCount(data.totalBatches)}`),
      href: '/stock/stock-batches',
      tip: TIPS.batches,
    },
    access.materials && {
      key: 'low-stock',
      label: 'Low stock',
      ...figure(stats, (data) => data.lowStockCount),
      warn: lowStockCount > 0,
      href: '/stock/materials?stock=low',
      tip: TIPS.lowStock,
    },
    access.integrity && {
      key: 'integrity',
      label: 'Integrity issues',
      ...figure(integrity, (data) => data.summary.materialsWithExceptions),
      warn: integrityIssues > 0,
      href: '/stock/integrity',
      tip: TIPS.integrity,
    },
    access.corrections && {
      key: 'corrections-waiting',
      label: 'Corrections waiting',
      ...figure(approvals, (data) => data.summary.receiptLineCorrectionPendingCount ?? 0),
      warn: waitingCorrections > 0,
      href: CORRECTIONS_URL,
      tip: TIPS.corrections,
    },
    access.corrections && {
      key: 'corrections-approved',
      label: 'Corrections approved',
      ...figure(approvals, (data) => data.summary.receiptLineCorrectionApprovedCount ?? 0),
      href: CORRECTIONS_URL,
      tip: TIPS.corrections,
    },
  ];
  const peopleStats: Array<DashboardStat | false> = [
    access.employees && {
      key: 'employees',
      label: 'Active employees',
      ...figure(activeEmployees, (data) => data.total),
      href: `/hr/employees?status=ACTIVE&companyId=${encodeURIComponent(companyId)}`,
      tip: TIPS.employees,
    },
    access.leave && {
      key: 'leave',
      label: 'Leave requests',
      ...figure(leave, (data) => data.pendingCount),
      warn: pendingLeave > 0,
      href: '/hr/leave',
      tip: TIPS.leave,
    },
    access.leave && {
      key: 'on-leave',
      label: 'On leave today',
      ...figure(leave, (data) => data.onLeaveToday),
      href: '/hr/leave',
      tip: TIPS.onLeave,
    },
    access.attendance && {
      key: 'attendance',
      label: 'Attendance entries',
      ...figure(attendance, (data) => data.monthStats.attendanceRowCount),
      href: '/hr/attendance',
      tip: TIPS.attendance,
    },
    access.attendance && {
      key: 'attendance-missing',
      label: 'Attendance missing',
      ...figure(attendance, (data) => data.monthStats.pendingScheduleDays),
      warn: missingAttendance > 0,
      href: '/hr/attendance',
      tip: TIPS.attendanceMissing,
    },
    access.payPackages && {
      key: 'pay-package',
      label: 'Need pay package',
      ...figure(payPackages, (data) => data.employees.length),
      warn: needPackage.length > 0,
      href: '/hr/payroll/preview',
      tip: TIPS.payPackage,
    },
  ];
  const figures = pickDashboardFigures(mainStats, stockStats, peopleStats);

  const tasks: Array<DashboardTask | false> = [
    integrityFailed && {
      key: 'integrity-failed',
      title: 'Stock balances could not be checked',
      detail: 'The report did not load. This is not the same as 0 issues.',
      action: { label: 'Try again', tip: TIPS.retry, onClick: () => void integrity.refetch() },
    },
    failedQueries.length > 0 && {
      key: 'load-failed',
      title: 'Some figures did not load',
      detail: 'They show as "Not loaded" on this page.',
      action: { label: 'Try again', tip: TIPS.retry, onClick: () => failedQueries.forEach((query) => void query.refetch()) },
    },
    Boolean(overview.data?.chequesDue?.length) && {
      key: 'cheques',
      ...chequesDueText(overview.data?.chequesDue ?? [], (amount) => formatAmount(amount, currencyCode)),
      action: { label: 'Open cheques', href: '/accounting/cheques', tip: TIPS.cheques },
    },
    waitingCorrections > 0 && {
      key: 'corrections',
      title: `${waitingCorrections} receipt correction${waitingCorrections === 1 ? '' : 's'} waiting`,
      detail: 'Stock changes only after approval.',
      action: { label: 'Review', href: CORRECTIONS_URL, tip: TIPS.corrections },
    },
    integrityIssues > 0 && {
      key: 'integrity',
      title: `${integrityIssues} material${integrityIssues === 1 ? ' does' : 's do'} not match`,
      detail: 'Stock, warehouse and batch quantities are different.',
      action: { label: 'Check', href: '/stock/integrity', tip: TIPS.integrity },
    },
    pendingLeave > 0 && {
      key: 'leave',
      title: `${pendingLeave} leave request${pendingLeave === 1 ? '' : 's'} waiting`,
      detail: pendingLeaveText(leave.data?.pendingRequests ?? [], pendingLeave),
      action: { label: 'Review', href: '/hr/leave', tip: TIPS.leave },
    },
    missingAttendance > 0 && {
      key: 'attendance',
      title: `${missingAttendance} schedule${missingAttendance === 1 ? '' : 's'} without attendance`,
      detail: `Published for ${(attendance.data?.days ?? [])
        .filter((day) => day.kind === 'pending')
        .map((day) => shortDay(day.workDate))
        .reverse()
        .slice(0, 5)
        .join(', ')}${missingAttendance > 5 ? ` and ${missingAttendance - 5} more` : ''}`,
      action: { label: 'Add attendance', href: '/hr/attendance', tip: TIPS.attendanceMissing },
    },
    needPackage.length > 0 && {
      key: 'pay-package',
      title: `${needPackage.length} employee${needPackage.length === 1 ? ' needs' : 's need'} a pay package`,
      detail: (
        <>
          {needPackage.slice(0, FEED_ROWS).map((employee, index) => {
            const name = employee.preferredName?.trim() || employee.fullName;
            return (
              <span key={employee.id}>
                {index > 0 ? ', ' : ''}
                <DashboardTipLink
                  href={`/hr/employees/${employee.id}`}
                  tip={{
                    action: `Click to open ${name}`,
                    detail: `${[employee.employeeCode, employee.designation].filter(Boolean).join(', ')}. ${employee.attendanceRows} attendance ${employee.attendanceRows === 1 ? 'entry' : 'entries'}, last on ${formatDate(employee.lastAttendanceDate)}. Set the pay package in the profile.`,
                  }}
                  className={cn(materialLink, 'text-xs')}
                >
                  {name}
                </DashboardTipLink>
              </span>
            );
          })}
          {needPackage.length > FEED_ROWS ? ` and ${needPackage.length - FEED_ROWS} more` : ''}
        </>
      ),
      action: { label: 'Payroll preview', href: '/hr/payroll/preview', tip: TIPS.payPackage },
    },
  ];

  const correctionRows = (approvals.data?.rows ?? []).filter(
    (row) =>
      row.exceptionType === 'RECEIPT_LINE_CORRECTION' ||
      (row.exceptionType === 'RECEIPT_ADJUSTMENT' && row.referenceId.includes('line-correction')),
  );
  const waitingItems: DashboardFeedItem[] = correctionRows
    .filter((row) => row.status === 'PENDING')
    .slice(0, FEED_ROWS)
    .map((row) => ({
      key: row.id,
      primary: row.referenceNumber || row.referenceId,
      secondary: row.reason,
      meta: `By ${row.createdByName || 'Unknown'}`,
      href: CORRECTIONS_URL,
      tip: { action: 'Click to open the receipt corrections list', detail: 'See this request and approve or reject it.' },
    }));
  const approvedItems: DashboardFeedItem[] = correctionRows
    .filter((row) => row.status === 'APPROVED')
    .slice(0, FEED_ROWS)
    .map((row) => ({
      key: row.id,
      primary: row.referenceNumber || row.referenceId,
      secondary: row.reason,
      meta: `${row.decidedAt ? `${formatDate(row.decidedAt)}, ` : ''}${row.decidedByName || 'Unknown'}`,
      href: row.referenceNumber
        ? `/stock/goods-receipt/receive?edit=${encodeURIComponent(row.referenceNumber)}`
        : CORRECTIONS_URL,
      tip: row.referenceNumber
        ? { action: `Click to open ${row.referenceNumber}`, detail: 'See the goods receipt with the corrected lines.' }
        : { action: 'Click to open the receipt corrections list', detail: 'See what was corrected and why.' },
    }));

  const warehouseItems: BarChartItem[] = (valuation.data?.warehouseBreakdown ?? [])
    .filter((row) => row.stockValue > 0)
    .map((row) => ({
      id: row.warehouseId,
      label: row.warehouseName,
      value: row.stockValue,
      displayValue: formatMoney(row.stockValue, currencyCode),
    }));
  const materialItems: BarChartItem[] = (valuation.data?.topMaterialsByValue ?? []).map((row) => ({
    id: row.id,
    label: row.name,
    value: row.totalValue,
    displayValue: formatMoney(row.totalValue, currencyCode),
  }));

  const employeeQueries = [activeEmployees, onLeaveEmployees, suspendedEmployees, exitedEmployees];
  const statusItems: BarChartItem[] = ['Active', 'On leave', 'Suspended', 'Exited']
    .map((label, index) => ({ id: label, label, value: employeeQueries[index].data?.total ?? 0 }))
    .filter((row) => row.value > 0)
    .map((row) => ({ ...row, displayValue: formatCount(row.value) }));
  const monthStats = attendance.data?.monthStats;
  const dayItems: BarChartItem[] = (attendance.data?.days ?? [])
    .filter((day) => day.kind === 'saved' && day.attendanceRows > 0)
    .map((day) => ({ ymd: String(day.workDate).slice(0, 10), rows: day.attendanceRows }))
    .sort((left, right) => left.ymd.localeCompare(right.ymd))
    .slice(-12)
    .map((day) => ({ id: day.ymd, label: String(Number(day.ymd.slice(8))), value: day.rows, displayValue: formatCount(day.rows) }));

  const tasksCard = (
    <DashboardSection key="tasks" title="Needs attention">
      <DashboardTasks tasks={tasks.filter((task): task is DashboardTask => Boolean(task))} loading={awaiting} />
    </DashboardSection>
  );
  const correctionsCard = access.corrections ? (
    <DashboardSection
      key="corrections"
      title="Receipt corrections"
      link={{ href: CORRECTIONS_URL, label: 'Open list', tip: TIPS.corrections }}
    >
      <DashboardFeed
        title="Waiting for approval"
        items={waitingItems}
        emptyText="None"
        loading={approvals.isLoading}
        failed={approvals.isError && !approvals.data}
      />
      <DashboardFeed
        title="Recently approved"
        items={approvedItems}
        emptyText="None yet"
        loading={approvals.isLoading}
        failed={approvals.isError && !approvals.data}
      />
    </DashboardSection>
  ) : null;
  const lowStockCard = access.materials ? (
    <DashboardSection
      key="low-stock"
      title="Low stock"
      note={lowStockCount > 0 ? `${formatCount(lowStockCount)} material${lowStockCount === 1 ? '' : 's'}` : undefined}
      link={{ href: '/stock/materials?stock=low', label: 'View all', tip: TIPS.lowStock }}
    >
      {stats.data ? (
        stats.data.lowStockItems.length > 0 ? (
          <DashboardLowStock items={stats.data.lowStockItems} />
        ) : (
          <p className="text-sm text-muted-foreground">No material is at or below its reorder level.</p>
        )
      ) : (
        <CardFallback failed={stats.isError} />
      )}
    </DashboardSection>
  ) : null;
  const valueCard = access.stock ? (
    <DashboardSection key="value" title="Stock value">
      {valuation.data ? (
        <div className="grid gap-x-7 gap-y-5 sm:grid-cols-2">
          <ValueColumn
            title="By warehouse"
            items={warehouseItems}
            emptyText="No stock in any warehouse yet."
            noun="warehouses"
            detail="Opens a list here with the value in each one."
            onShowAll={() => setAllValues('warehouses')}
          />
          <ValueColumn
            title="Top materials"
            items={materialItems}
            emptyText="No material has a stock value yet."
            noun="materials"
            detail="Opens a list here, highest value first."
            onShowAll={() => setAllValues('materials')}
          />
        </div>
      ) : (
        <CardFallback failed={valuation.isError} />
      )}
    </DashboardSection>
  ) : null;
  const peopleCard = access.employees || access.attendance ? (
    <DashboardSection
      key="people"
      title="People"
      link={can(P.HR_SCHEDULE_VIEW) ? { href: '/hr/schedule', label: 'Open HR', tip: TIPS.schedule } : undefined}
    >
      {access.employees ? (
        <div>
          <h3 className="mb-2 text-[13px] text-muted-foreground">Employees by status</h3>
          {employeeQueries.every((query) => query.data) ? (
            statusItems.length > 0 ? (
              <BarChartBars items={statusItems} max={statusItems.reduce((sum, row) => sum + row.value, 0)} />
            ) : (
              <p className="text-sm text-muted-foreground">No employees yet.</p>
            )
          ) : (
            <CardFallback failed={employeeQueries.some((query) => query.isError)} />
          )}
        </div>
      ) : null}
      {access.attendance ? (
        <div className={cn(access.employees && 'mt-4 border-t border-(--border-soft) pt-4')}>
          <h3 className="mb-2 text-[13px] text-muted-foreground">Attendance, {monthLabel}</h3>
          {!monthStats ? (
            <CardFallback failed={attendance.isError} />
          ) : monthStats.publishedScheduleDays === 0 && dayItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">No schedule or attendance saved this month yet.</p>
          ) : (
            <div className="flex flex-col gap-4">
              {monthStats.publishedScheduleDays > 0 ? (
                <BarChartBars
                  max={monthStats.publishedScheduleDays}
                  items={[{
                    id: 'schedules',
                    label: 'Published schedules with attendance',
                    value: monthStats.fulfilledScheduleDays,
                    displayValue: `${monthStats.fulfilledScheduleDays} of ${monthStats.publishedScheduleDays}`,
                  }]}
                />
              ) : null}
              {dayItems.length > 0 ? (
                <div>
                  <h4 className="mb-1.5 text-[13px] text-muted-foreground">Entries per day</h4>
                  <DayColumns items={dayItems} />
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </DashboardSection>
  ) : null;

  // With stock on the right, people go on the left. Without them, low stock evens out the two sides.
  const hasStockCards = Boolean(lowStockCard || valueCard);
  const left = hasStockCards
    ? [tasksCard, correctionsCard, peopleCard ?? lowStockCard]
    : [tasksCard, correctionsCard];
  const right = (hasStockCards ? [peopleCard ? lowStockCard : null, valueCard] : [peopleCard]).filter(Boolean);

  const allItems = allValues === 'warehouses' ? warehouseItems : materialItems;

  return (
    <TooltipProvider delayDuration={200} disableHoverableContent>
      <div className="flex w-full min-w-0 flex-col gap-5 pb-8">
        <section className={materialCard}>
          <div className="px-5 pb-5 pt-5 sm:px-6">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="break-words text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{companyName}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{todayLabel()}</p>
              </div>
              {refreshing ? <p className="shrink-0 text-xs text-muted-foreground" role="status">Refreshing…</p> : null}
            </div>
            <DashboardFigures stats={figures.main} />
          </div>
          {figures.stock.length > 0 || figures.people.length > 0 ? (
            <div className="border-t border-(--border-soft) px-5 py-2.5 sm:px-6">
              <DashboardStatRow title="Stock" stats={figures.stock} />
              <DashboardStatRow title="People" stats={figures.people} />
            </div>
          ) : null}
        </section>

        <div className={cn('grid items-start gap-5', right.length > 0 && 'lg:grid-cols-2')}>
          <div className="flex min-w-0 flex-col gap-5">{left}</div>
          {right.length > 0 ? <div className="flex min-w-0 flex-col gap-5">{right}</div> : null}
        </div>

        <ResponsiveDialog open={allValues !== null} onClose={() => setAllValues(null)} size="lg">
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
            <div>
              <h2 className="text-lg font-semibold text-foreground">
                {allValues === 'warehouses' ? 'Stock value by warehouse' : 'Materials by value'}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Highest value first.</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setAllValues(null)}>
              Close
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
            <BarChartBars items={allItems} />
          </div>
        </ResponsiveDialog>
      </div>
    </TooltipProvider>
  );
}

function CardFallback({ failed }: { failed: boolean }) {
  return failed ? <p className="text-sm text-muted-foreground">Not loaded.</p> : <Skeleton className="h-24 w-full" />;
}

function ValueColumn({
  title,
  items,
  emptyText,
  noun,
  detail,
  onShowAll,
}: {
  title: string;
  items: BarChartItem[];
  emptyText: string;
  noun: string;
  detail: string;
  onShowAll: () => void;
}) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-[13px] text-muted-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <BarChartBars items={items.slice(0, PREVIEW_ROWS)} />
      )}
      {items.length > PREVIEW_ROWS ? (
        <DashboardTip tip={{ action: `Click to show all ${items.length} ${noun}`, detail }}>
          <button type="button" className={cn(materialLink, 'mt-3 cursor-pointer')} onClick={onShowAll}>
            See all {items.length}
          </button>
        </DashboardTip>
      ) : null}
    </div>
  );
}
