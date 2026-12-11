'use client';

import { useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { redirect } from 'next/navigation';
import Link from 'next/link';

import {
  BarChartBars,
  BarChartPanel,
  DashboardFeedPanel,
  DashboardSection,
  DashboardStatCard,
  type BarChartItem,
  type DashboardFeedItem,
} from '@/components/dashboard';
import { Button } from '@/components/ui/shadcn/button';
import ResponsiveDialog from '@/components/ui/ResponsiveDialog';
import { WorkspaceHubHeader } from '@/components/workspace';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { buttonVariants } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { StatCardSkeleton } from '@/components/ui/skeleton/StatCardSkeleton';
import { EMPLOYEE_PORTAL_HOME, isEmployeeSelfServiceUser } from '@/lib/auth/selfService';
import { cn } from '@/lib/utils';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import {
  useGetHrAttendanceOverviewQuery,
  useGetHrEmployeesPageQuery,
  useGetHrLeaveStatsQuery,
  useGetHrPendingCompensationQuery,
  useGetStockDashboardStatsQuery,
  useGetStockExceptionApprovalsQuery,
  useGetStockIntegrityQuery,
  useGetStockValuationQuery,
} from '@/store/hooks';

function currentMonthYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const CHART_PREVIEW_LIMIT = 6;
const MATERIAL_VALUE_TONES = ['sky', 'emerald', 'amber', 'violet', 'rose', 'muted'] as const;
const WAREHOUSE_VALUE_TONES = ['emerald', 'sky', 'amber', 'violet', 'rose', 'muted'] as const;

function formatCount(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
}

function formatStockQty(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value);
}

function formatMoney(value: number, currencyCode: string) {
  return `${currencyCode} ${value.toLocaleString('en-AE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatMonthLabel(monthYmd: string) {
  try {
    const [year, month] = monthYmd.split('-');
    return new Date(Number(year), Number(month) - 1, 1).toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return monthYmd;
  }
}

function toDateYmd(value: string | Date) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function formatShortDay(value: string | Date) {
  const ymd = toDateYmd(value);
  try {
    return new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return ymd;
  }
}

function formatDateLabel(ymd: string) {
  try {
    return new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return ymd;
  }
}

function employeeDisplayName(fullName: string, preferredName: string | null) {
  return preferredName?.trim() || fullName;
}

function StatCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, index) => (
        <StatCardSkeleton key={index} />
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const month = currentMonthYmd();

  if (status === 'loading') {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-2 border-b border-border pb-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-64 max-w-full sm:w-96" />
          <Skeleton className="h-4 w-48" />
        </div>
        <StatCardsSkeleton count={8} />
      </div>
    );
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
      companyName={session.user.activeCompanyName || 'Company workspace'}
      isSuperAdmin={session.user.isSuperAdmin ?? false}
      permissions={(session.user.permissions ?? []) as string[]}
      month={month}
    />
  );
}

function DashboardContent({
  companyName,
  isSuperAdmin,
  permissions,
  month,
}: {
  companyName: string;
  isSuperAdmin: boolean;
  permissions: string[];
  month: string;
}) {
  const canSeeMaterials = isSuperAdmin || permissions.includes('material.view');
  const canSeeBatches =
    isSuperAdmin || permissions.includes('material.view') || permissions.includes('transaction.stock_in');
  const canViewReceiptCorrections =
    isSuperAdmin ||
    permissions.includes('transaction.receipt_correction.approve') ||
    permissions.includes('transaction.receipt_correction.request') ||
    permissions.includes('report.view') ||
    permissions.includes('transaction.stock_in');

  const canViewStock =
    canSeeMaterials ||
    canSeeBatches ||
    canViewReceiptCorrections ||
    isSuperAdmin ||
    permissions.includes('transaction.stock_out') ||
    permissions.includes('transaction.reconcile') ||
    permissions.includes('transaction.adjust');

  const canViewHrEmployees = isSuperAdmin || permissions.includes('hr.employee.view');
  const canViewHrAttendance = isSuperAdmin || permissions.includes('hr.attendance.view');
  const canViewHrLeave =
    isSuperAdmin ||
    permissions.includes('hr.leave.view') ||
    permissions.includes('hr.leave.approve') ||
    permissions.includes('hr.leave.edit') ||
    permissions.includes('hr.leave.delete');
  const canViewPendingCompensation =
    (isSuperAdmin ||
      permissions.includes('hr.attendance.view') ||
      permissions.includes('hr.attendance.edit')) &&
    (isSuperAdmin ||
      permissions.includes('hr.compensation.view') ||
      permissions.includes('hr.compensation.create') ||
      permissions.includes('hr.compensation.edit') ||
      permissions.includes('hr.payroll.compensation'));

  const canViewHr = canViewHrEmployees || canViewHrAttendance || canViewHrLeave || canViewPendingCompensation;

  const stockStatsQuery = useGetStockDashboardStatsQuery(undefined, {
    skip: !canViewStock,
  });
  const stockStats = stockStatsQuery.data;
  const stockStatsLoading = stockStatsQuery.isFetching;
  const stockStatsAwaiting = isAwaitingFirstResult({
    data: stockStatsQuery.data,
    isFetching: stockStatsQuery.isFetching,
    isLoading: stockStatsQuery.isLoading,
    isUninitialized: stockStatsQuery.isUninitialized,
    isError: stockStatsQuery.isError,
    skipped: !canViewStock,
  });
  const valuationQuery = useGetStockValuationQuery(undefined, {
    skip: !canViewStock,
  });
  const valuation = valuationQuery.data;
  const valuationLoading = valuationQuery.isFetching;
  const valuationAwaiting = isAwaitingFirstResult({
    data: valuationQuery.data,
    isFetching: valuationQuery.isFetching,
    isLoading: valuationQuery.isLoading,
    isUninitialized: valuationQuery.isUninitialized,
    isError: valuationQuery.isError,
    skipped: !canViewStock,
  });
  const { data: integrity, isFetching: integrityLoading } = useGetStockIntegrityQuery(undefined, {
    skip: !canViewStock,
  });
  const stockApprovalsQuery = useGetStockExceptionApprovalsQuery(
    undefined,
    {
      skip: !canViewReceiptCorrections,
    },
  );
  const stockApprovals = stockApprovalsQuery.data;
  const stockApprovalsLoading = stockApprovalsQuery.isFetching;
  const stockApprovalsAwaiting = isAwaitingFirstResult({
    data: stockApprovalsQuery.data,
    isFetching: stockApprovalsQuery.isFetching,
    isLoading: stockApprovalsQuery.isLoading,
    isUninitialized: stockApprovalsQuery.isUninitialized,
    isError: stockApprovalsQuery.isError,
    skipped: !canViewReceiptCorrections,
  });

  const attendanceQuery = useGetHrAttendanceOverviewQuery(
    { month },
    { skip: !canViewHrAttendance },
  );
  const attendance = attendanceQuery.data;
  const attendanceLoading = attendanceQuery.isFetching;
  const attendanceAwaiting = isAwaitingFirstResult({
    data: attendanceQuery.data,
    isFetching: attendanceQuery.isFetching,
    isLoading: attendanceQuery.isLoading,
    isUninitialized: attendanceQuery.isUninitialized,
    isError: attendanceQuery.isError,
    skipped: !canViewHrAttendance,
  });
  const { data: leaveStats, isFetching: leaveStatsLoading } = useGetHrLeaveStatsQuery(undefined, {
    skip: !canViewHrLeave,
  });
  const pendingCompensationQuery = useGetHrPendingCompensationQuery(
    { month },
    { skip: !canViewPendingCompensation },
  );
  const pendingCompensation = pendingCompensationQuery.data;
  const pendingCompensationLoading = pendingCompensationQuery.isFetching;
  const pendingCompensationAwaiting = isAwaitingFirstResult({
    data: pendingCompensationQuery.data,
    isFetching: pendingCompensationQuery.isFetching,
    isLoading: pendingCompensationQuery.isLoading,
    isUninitialized: pendingCompensationQuery.isUninitialized,
    isError: pendingCompensationQuery.isError,
    skipped: !canViewPendingCompensation,
  });

  const activeEmployeesQuery = useGetHrEmployeesPageQuery(
    { limit: 1, offset: 0, status: 'ACTIVE' },
    { skip: !canViewHrEmployees },
  );
  const activeEmployees = activeEmployeesQuery.data;
  const activeEmployeesLoading = activeEmployeesQuery.isFetching;
  const onLeaveEmployeesQuery = useGetHrEmployeesPageQuery(
    { limit: 1, offset: 0, status: 'ON_LEAVE' },
    { skip: !canViewHrEmployees },
  );
  const onLeaveEmployees = onLeaveEmployeesQuery.data;
  const onLeaveEmployeesLoading = onLeaveEmployeesQuery.isFetching;
  const suspendedEmployeesQuery = useGetHrEmployeesPageQuery(
    { limit: 1, offset: 0, status: 'SUSPENDED' },
    { skip: !canViewHrEmployees },
  );
  const suspendedEmployees = suspendedEmployeesQuery.data;
  const suspendedEmployeesLoading = suspendedEmployeesQuery.isFetching;
  const exitedEmployeesQuery = useGetHrEmployeesPageQuery(
    { limit: 1, offset: 0, status: 'EXITED' },
    { skip: !canViewHrEmployees },
  );
  const exitedEmployees = exitedEmployeesQuery.data;
  const exitedEmployeesLoading = exitedEmployeesQuery.isFetching;
  const hrEmployeesAwaiting = [
    activeEmployeesQuery,
    onLeaveEmployeesQuery,
    suspendedEmployeesQuery,
    exitedEmployeesQuery,
  ].some((query) =>
    isAwaitingFirstResult({
      data: query.data,
      isFetching: query.isFetching,
      isLoading: query.isLoading,
      isUninitialized: query.isUninitialized,
      isError: query.isError,
      skipped: !canViewHrEmployees,
    }),
  );

  const [materialsValueOpen, setMaterialsValueOpen] = useState(false);
  const [warehouseValueOpen, setWarehouseValueOpen] = useState(false);

  const currencyCode = valuation?.summary.currencyCode ?? 'AED';
  const stockValue = valuation?.summary.totalStockValue ?? 0;
  const integrityIssues = integrity?.summary.materialsWithExceptions ?? 0;

  const allWarehouseChartItems: BarChartItem[] = useMemo(
    () =>
      (valuation?.warehouseBreakdown ?? [])
        .filter((row) => row.stockValue > 0)
        .map((row, index) => ({
          id: row.warehouseId,
          label: row.warehouseName,
          value: row.stockValue,
          displayValue: formatMoney(row.stockValue, currencyCode),
          tone: WAREHOUSE_VALUE_TONES[index % WAREHOUSE_VALUE_TONES.length],
        })),
    [currencyCode, valuation?.warehouseBreakdown],
  );
  const warehouseChartItems = allWarehouseChartItems.slice(0, CHART_PREVIEW_LIMIT);

  const allMaterialsChartItems: BarChartItem[] = useMemo(
    () =>
      (valuation?.topMaterialsByValue ?? []).map((row, index) => ({
        id: row.id,
        label: row.name,
        value: row.totalValue,
        displayValue: formatMoney(row.totalValue, currencyCode),
        tone: MATERIAL_VALUE_TONES[index % MATERIAL_VALUE_TONES.length],
      })),
    [currencyCode, valuation?.topMaterialsByValue],
  );
  const topMaterialsChartItems = allMaterialsChartItems.slice(0, CHART_PREVIEW_LIMIT);

  const attendanceDailyItems: BarChartItem[] = useMemo(() => {
    if (!attendance?.days?.length) return [];
    return [...attendance.days]
      .filter((day) => day.kind === 'saved' && day.attendanceRows > 0)
      .sort((a, b) => toDateYmd(a.workDate).localeCompare(toDateYmd(b.workDate)))
      .slice(-12)
      .map((day) => ({
        label: formatShortDay(day.workDate),
        value: day.attendanceRows,
        tone: 'emerald' as const,
      }));
  }, [attendance?.days]);

  const employeeStatusItems: BarChartItem[] = useMemo(
    () =>
      [
        { label: 'Active', value: activeEmployees?.total ?? 0, tone: 'emerald' as const },
        { label: 'On leave', value: onLeaveEmployees?.total ?? 0, tone: 'sky' as const },
        { label: 'Suspended', value: suspendedEmployees?.total ?? 0, tone: 'amber' as const },
        { label: 'Exited', value: exitedEmployees?.total ?? 0, tone: 'muted' as const },
      ].filter((row) => row.value > 0),
    [
      activeEmployees?.total,
      exitedEmployees?.total,
      onLeaveEmployees?.total,
      suspendedEmployees?.total,
    ],
  );

  const attendanceSummaryItems: BarChartItem[] = useMemo(() => {
    const stats = attendance?.monthStats;
    if (!stats) return [];
    return [
      { label: 'Fulfilled days', value: stats.fulfilledScheduleDays, tone: 'emerald' as const },
      { label: 'Pending days', value: stats.pendingScheduleDays, tone: 'amber' as const },
      { label: 'Published schedules', value: stats.publishedScheduleDays, tone: 'sky' as const },
    ].filter((row) => row.value > 0);
  }, [attendance?.monthStats]);

  const pendingCompensationCount = pendingCompensation?.employees.length ?? 0;

  const pendingCompensationFeedItems: DashboardFeedItem[] = useMemo(
    () =>
      (pendingCompensation?.employees ?? []).map((row) => ({
        key: row.id,
        primary: employeeDisplayName(row.fullName, row.preferredName),
        secondary: [row.employeeCode, row.designation].filter(Boolean).join(' · '),
        meta: `Last attendance ${formatDateLabel(row.lastAttendanceDate)}`,
        href: `/hr/employees/${row.id}`,
        badge: {
          label: `${formatCount(row.attendanceRows)} row${row.attendanceRows === 1 ? '' : 's'}`,
          tone: 'amber' as const,
        },
      })),
    [pendingCompensation?.employees],
  );

  const receiptCorrectionRows = useMemo(
    () =>
      (stockApprovals?.rows ?? []).filter(
        (row) =>
          row.exceptionType === 'RECEIPT_LINE_CORRECTION' ||
          (row.exceptionType === 'RECEIPT_ADJUSTMENT' && row.referenceId.includes('line-correction'))
      ),
    [stockApprovals?.rows]
  );

  const pendingReceiptCorrectionFeedItems: DashboardFeedItem[] = useMemo(
    () =>
      receiptCorrectionRows
        .filter((row) => row.status === 'PENDING')
        .slice(0, 8)
        .map((row) => ({
          key: row.id,
          primary: row.referenceNumber || row.referenceId,
          secondary: row.reason,
          meta: `Requested by ${row.createdByName || 'Unknown'}`,
          href: '/reports/stock-exceptions',
          badge: { label: 'Pending', tone: 'amber' as const },
        })),
    [receiptCorrectionRows]
  );

  const approvedReceiptCorrectionFeedItems: DashboardFeedItem[] = useMemo(
    () =>
      receiptCorrectionRows
        .filter((row) => row.status === 'APPROVED')
        .slice(0, 8)
        .map((row) => ({
          key: row.id,
          primary: row.referenceNumber || row.referenceId,
          secondary: row.reason,
          meta: row.decidedAt
            ? `Approved ${new Date(row.decidedAt).toLocaleDateString()} by ${row.decidedByName || 'Unknown'}`
            : `Approved by ${row.decidedByName || 'Unknown'}`,
          href: row.referenceNumber
            ? `/stock/goods-receipt/receive?edit=${encodeURIComponent(row.referenceNumber)}`
            : '/reports/stock-exceptions',
          badge: { label: 'Approved', tone: 'emerald' as const },
        })),
    [receiptCorrectionRows]
  );

  const pendingReceiptCorrectionCount =
    stockApprovals?.summary.receiptLineCorrectionPendingCount ??
    pendingReceiptCorrectionFeedItems.length;
  const approvedReceiptCorrectionCount =
    stockApprovals?.summary.receiptLineCorrectionApprovedCount ??
    receiptCorrectionRows.filter((row) => row.status === 'APPROVED').length;

  const lowStockFeedItems: DashboardFeedItem[] = useMemo(
    () =>
      (stockStats?.lowStockItems ?? []).map((item) => ({
        key: item.id,
        primary: item.name,
        secondary: `${formatStockQty(item.currentStock)} ${item.unit} on hand · reorder ${formatStockQty(item.reorderLevel)}`,
        href: `/stock/materials/${item.id}`,
        badge: { label: 'Low', tone: 'amber' as const },
      })),
    [stockStats?.lowStockItems],
  );

  const stockLoading = stockStatsLoading || valuationLoading || integrityLoading || stockApprovalsLoading;
  const hrEmployeesLoading =
    activeEmployeesLoading || onLeaveEmployeesLoading || suspendedEmployeesLoading || exitedEmployeesLoading;
  const hrLoading = attendanceLoading || leaveStatsLoading || hrEmployeesLoading || pendingCompensationLoading;

  const refreshing = stockLoading || hrLoading;

  if (!canViewStock && !canViewHr) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-4">
        <WorkspaceHubHeader
          eyebrow="Home"
          title={companyName}
          description="Your account does not have stock or HR visibility for this company."
        />
        <Alert>
          <AlertTitle>Limited access</AlertTitle>
          <AlertDescription>
            Ask an administrator to grant stock or HR permissions to see dashboard metrics here.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      <WorkspaceHubHeader
        eyebrow="Home"
        title={companyName}
        description="Live stock and people metrics for your workspace."
        trailing={refreshing ? 'Refreshing…' : formatMonthLabel(month)}
      />

      {canViewStock ? (
        <DashboardSection
          title="Stock"
          description="Inventory value, materials, batches, and integrity from live balances."
          href="/stock"
          linkLabel="Open stock"
        >
          {stockLoading && !stockStats && !valuation ? (
            <StatCardsSkeleton />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              <DashboardStatCard
                label="Stock value"
                value={formatMoney(stockValue, currencyCode)}
                hint={`${valuation?.summary.preferredMethod ?? 'FIFO'} preferred`}
                tone="emerald"
                href="/stock"
              />
              <DashboardStatCard
                label="Active materials"
                value={formatCount(stockStats?.activeMaterials ?? 0)}
                href="/stock/materials"
              />
              {canSeeMaterials ? (
                <DashboardStatCard
                  label="Low stock alerts"
                  value={formatCount(stockStats?.lowStockCount ?? 0)}
                  hint="At or below reorder level"
                  tone={(stockStats?.lowStockCount ?? 0) > 0 ? 'amber' : undefined}
                  href="/stock/materials?stock=low"
                />
              ) : null}
              <DashboardStatCard
                label="Open batches"
                value={formatCount(stockStats?.openBatches ?? 0)}
                hint={`${formatCount(stockStats?.totalBatches ?? 0)} total batches`}
                tone="sky"
                href="/stock/stock-batches"
              />
              <DashboardStatCard
                label="Integrity issues"
                value={formatCount(integrityIssues)}
                hint="Materials with balance exceptions"
                tone={integrityIssues > 0 ? 'rose' : undefined}
                href="/stock/integrity"
              />
              {canViewReceiptCorrections ? (
                <>
                  <DashboardStatCard
                    label="Correction requests"
                    value={formatCount(pendingReceiptCorrectionCount)}
                    hint="Pending receipt line corrections"
                    tone={pendingReceiptCorrectionCount > 0 ? 'amber' : undefined}
                    href="/reports/stock-exceptions"
                  />
                  <DashboardStatCard
                    label="Corrections approved"
                    value={formatCount(approvedReceiptCorrectionCount)}
                    hint="Applied after approval"
                    tone="emerald"
                    href="/reports/stock-exceptions"
                  />
                </>
              ) : null}
            </div>
          )}

          {canSeeMaterials ? (
            <DashboardFeedPanel
              title="Low stock"
              description="Active materials at or below their reorder level."
              emptyMessage="No materials are at or below their reorder level."
              loading={stockStatsAwaiting}
              href="/stock/materials?stock=low"
              linkLabel="View all"
              items={lowStockFeedItems}
            />
          ) : null}

          {canViewReceiptCorrections ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <DashboardFeedPanel
                title="Pending receipt corrections"
                description="Requests waiting for approval before stock is updated."
                emptyMessage="No pending receipt line corrections."
                loading={stockApprovalsAwaiting}
                href="/reports/stock-exceptions"
                linkLabel="Open approval queue"
                items={pendingReceiptCorrectionFeedItems}
              />
              <DashboardFeedPanel
                title="Approved receipt corrections"
                description="Recently applied qty / unit-cost corrections."
                emptyMessage="No approved receipt line corrections yet."
                loading={stockApprovalsAwaiting}
                href="/reports/stock-exceptions"
                linkLabel="View all"
                items={approvedReceiptCorrectionFeedItems}
              />
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            <BarChartPanel
              title="Stock value by warehouse"
              description="Preferred valuation method split across warehouses."
              items={warehouseChartItems}
              loading={valuationAwaiting}
              emptyMessage="No warehouse balances recorded yet."
              valueFormatter={(value) => formatMoney(value, currencyCode)}
              headerAction={
                allWarehouseChartItems.length > CHART_PREVIEW_LIMIT ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-mr-2 -mt-1 shrink-0"
                    onClick={() => setWarehouseValueOpen(true)}
                  >
                    See all
                  </Button>
                ) : null
              }
            />
            <BarChartPanel
              title="Top materials by value"
              description="Highest-value items on hand right now."
              items={topMaterialsChartItems}
              loading={valuationAwaiting}
              emptyMessage="No valued materials yet."
              valueFormatter={(value) => formatMoney(value, currencyCode)}
              headerAction={
                allMaterialsChartItems.length > CHART_PREVIEW_LIMIT ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-mr-2 -mt-1 shrink-0"
                    onClick={() => setMaterialsValueOpen(true)}
                  >
                    See all
                  </Button>
                ) : null
              }
            />
          </div>
        </DashboardSection>
      ) : null}

      {canViewHr ? (
        <DashboardSection
          title="People & HR"
          description={`Attendance, leave, and workforce headcount for ${formatMonthLabel(month)}.`}
          href="/hr/schedule"
          linkLabel="Open HR"
        >
          {hrLoading && !attendance && !leaveStats && !activeEmployees ? (
            <StatCardsSkeleton />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {canViewHrEmployees ? (
                <DashboardStatCard
                  label="Active employees"
                  value={formatCount(activeEmployees?.total ?? 0)}
                  href="/hr/employees"
                />
              ) : null}
              {canViewHrLeave ? (
                <>
                  <DashboardStatCard
                    label="Pending leave"
                    value={formatCount(leaveStats?.pendingCount ?? 0)}
                    hint="Awaiting decision"
                    tone={(leaveStats?.pendingCount ?? 0) > 0 ? 'amber' : undefined}
                    href="/hr/leave"
                  />
                  <DashboardStatCard
                    label="On leave today"
                    value={formatCount(leaveStats?.onLeaveToday ?? 0)}
                    tone="sky"
                    href="/hr/leave"
                  />
                </>
              ) : null}
              {canViewHrAttendance ? (
                <>
                  <DashboardStatCard
                    label="Attendance rows"
                    value={formatCount(attendance?.monthStats.attendanceRowCount ?? 0)}
                    hint="Recorded this month"
                    tone="emerald"
                    href="/hr/attendance"
                  />
                  <DashboardStatCard
                    label="Pending attendance"
                    value={formatCount(attendance?.monthStats.pendingScheduleDays ?? 0)}
                    hint="Published schedules without a sheet"
                    tone={(attendance?.monthStats.pendingScheduleDays ?? 0) > 0 ? 'amber' : undefined}
                    href="/hr/attendance"
                  />
                </>
              ) : null}
              {canViewPendingCompensation ? (
                <DashboardStatCard
                  label="Need compensation"
                  value={formatCount(pendingCompensationCount)}
                  hint={`Attendance in ${formatMonthLabel(month)} without active pay package`}
                  tone={pendingCompensationCount > 0 ? 'amber' : undefined}
                  href="/hr/payroll/preview"
                />
              ) : null}
            </div>
          )}

          {canViewPendingCompensation && pendingCompensationCount > 0 ? (
            <DashboardFeedPanel
              title="Set compensation"
              description="Employees with attendance this month but no active compensation package for payroll."
              emptyMessage="Everyone with attendance has an active compensation package."
              loading={pendingCompensationAwaiting}
              href="/hr/payroll/preview"
              linkLabel="Payroll preview"
              items={pendingCompensationFeedItems}
            />
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            {canViewHrAttendance ? (
              <>
                <BarChartPanel
                  title="Schedule fulfillment"
                  description="Published work schedules versus attendance captured this month."
                  items={attendanceSummaryItems}
                  loading={attendanceAwaiting}
                  emptyMessage="No published schedules this month."
                />
                <BarChartPanel
                  title="Daily attendance volume"
                  description="Attendance rows saved on recent working days."
                  items={attendanceDailyItems}
                  loading={attendanceAwaiting}
                  emptyMessage="No attendance sheets saved this month yet."
                />
              </>
            ) : null}
            {canViewHrEmployees ? (
              <BarChartPanel
                title="Workforce by status"
                description="Headcount grouped by employee profile status."
                items={employeeStatusItems}
                loading={hrEmployeesAwaiting}
                emptyMessage="No employees in the directory."
              />
            ) : null}
          </div>
        </DashboardSection>
      ) : null}

      <ResponsiveDialog open={warehouseValueOpen} onClose={() => setWarehouseValueOpen(false)} size="lg">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Stock value by warehouse</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">All warehouses with stock value, highest first.</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setWarehouseValueOpen(false)}>
            Close
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          <BarChartBars
            items={allWarehouseChartItems}
            emptyMessage="No warehouse balances recorded yet."
            valueFormatter={(value) => formatMoney(value, currencyCode)}
          />
        </div>
      </ResponsiveDialog>

      <ResponsiveDialog open={materialsValueOpen} onClose={() => setMaterialsValueOpen(false)} size="lg">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Materials by value</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">All materials with stock value, highest first.</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setMaterialsValueOpen(false)}>
            Close
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          <BarChartBars
            items={allMaterialsChartItems}
            emptyMessage="No valued materials yet."
            valueFormatter={(value) => formatMoney(value, currencyCode)}
          />
        </div>
      </ResponsiveDialog>
    </div>
  );
}
