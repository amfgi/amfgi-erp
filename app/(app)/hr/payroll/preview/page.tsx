'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Eye } from 'lucide-react';
import toast from 'react-hot-toast';

import HrPageChrome from '@/components/hr/HrPageChrome';
import SearchSelect from '@/components/ui/SearchSelect';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { cn } from '@/lib/utils';
import { daysInMonth, sumMoney } from '@/lib/hr/payroll/calendar';
import { payrollFineLineLabel, sumPayrollFineAmount } from '@/lib/hr/payroll/payrollFineDeduction';
import PayPreviewExportModal from '@/components/hr/PayPreviewExportModal';
import { ListTable } from '@/components/ui/ListTable';
import { isPayPreviewPendingCompensationRow } from '@/lib/hr/payroll/payPreviewRowStatus';
import { readApiJson } from '@/lib/utils/readApiResponse';

type PreviewDayDetail = {
  date: string;
  status: string;
  totalHours: number;
  basicHours: number;
  otHours: number;
  basicHourRate: number;
  basicHourSalary: number;
  otHourRate: number;
  otHourSalary: number;
  allowance: number;
  componentEarning?: number;
  componentDeduction?: number;
  totalSalary: number;
  amount: number;
  detail?: string;
};

type PreviewEmployee = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeFullName?: string;
  employeePreferredName?: string | null;
  employeeStatus?: string;
  companyId?: string;
  companyName?: string;
  payTypeName: string | null;
  payTypeCode: string | null;
  workforceRoleTypeShort?: string;
  visaHoldingLabel?: string;
  wpsTransferAmount?: number | null;
  visaSponsorName?: string | null;
  gross: number;
  breakdown: Record<string, number>;
  salaryComponentEarnings?: number;
  salaryComponentDeductions?: number;
  rejectedSickLeaveFine?: { days: number; amount: number } | null;
  payrollFines?: { id: string; description: string; amount: number }[];
  dayDetails?: PreviewDayDetail[];
  healthCheck?: {
    ok: boolean;
    issues: string[];
    basicPaid: number;
    basicCap: number;
    allowancePaid: number;
    allowanceCap: number;
    componentEarningsPaid: number;
    componentEarningsCap: number;
    componentDeductionsPaid: number;
    componentDeductionsCap: number;
  } | null;
  approvedAttendanceRows: number;
  draftAttendanceRows: number;
  skipped: boolean;
  skipReason: string | null;
};

type PreviewPayload = {
  month: string;
  totalGross: number;
  employees: PreviewEmployee[];
};

type EmployeeOption = {
  id: string;
  employeeCode: string;
  fullName: string;
  preferredName: string | null;
};

type EmployeeSummary = {
  totalHours: number;
  totalOt: number;
  basicSalary: number;
  otSalary: number;
  allowance: number;
  deduction: number;
  activeDays: number;
};

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function formatMoney(n: number | null | undefined) {
  const value = Number(n);
  return (Number.isFinite(value) ? value : 0).toLocaleString('en-AE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatHours(n: number | null | undefined) {
  const value = Number(n);
  return (Number.isFinite(value) ? value : 0).toLocaleString('en-AE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function resolveDisplayFullName(row: PreviewEmployee): string {
  return row.employeeFullName?.trim() || row.employeeName;
}

function resolveAllowanceTotal(row: PreviewEmployee): number {
  if (row.salaryComponentEarnings != null) return row.salaryComponentEarnings;
  if (row.healthCheck?.componentEarningsPaid != null) return row.healthCheck.componentEarningsPaid;
  if (row.healthCheck?.allowancePaid != null) return row.healthCheck.allowancePaid;
  const days = row.dayDetails ?? [];
  return (
    days.reduce((sum, day) => sum + (day.componentEarning ?? Math.max(0, day.allowance ?? 0)), 0) +
    (row.breakdown.salaryComponentsFixed ?? 0) +
    (row.breakdown.salaryComponentsAttendance ?? 0)
  );
}

function resolveDeductionTotal(row: PreviewEmployee): number {
  if (row.salaryComponentDeductions != null) return row.salaryComponentDeductions;
  if (row.healthCheck?.componentDeductionsPaid != null) return row.healthCheck.componentDeductionsPaid;
  const days = row.dayDetails ?? [];
  return days.reduce((sum, day) => sum + (day.componentDeduction ?? 0), 0);
}

function summarizeEmployeeRow(row: PreviewEmployee): EmployeeSummary {
  const days = row.dayDetails ?? [];
  const activeDays = days.filter((day) => (day.totalHours ?? 0) > 0 || (day.totalSalary ?? 0) > 0).length;
  return {
    totalHours: days.reduce((sum, day) => sum + (day.totalHours ?? 0), 0),
    totalOt: days.reduce((sum, day) => sum + (day.otHours ?? 0), 0),
    basicSalary: sumMoney(days.map((day) => day.basicHourSalary ?? 0)),
    otSalary: sumMoney(days.map((day) => day.otHourSalary ?? 0)),
    allowance: resolveAllowanceTotal(row),
    deduction: resolveDeductionTotal(row),
    activeDays,
  };
}

function attendanceOutOfLabel(row: PreviewEmployee, month: string): string {
  const monthDays = daysInMonth(month);
  const saved = row.approvedAttendanceRows;
  if (saved > 0) {
    const summary = summarizeEmployeeRow(row);
    return `${summary.activeDays} / ${saved}`;
  }
  return `0 / ${monthDays}`;
}

function breakdownLabel(key: string) {
  const labels: Record<string, string> = {
    monthlyBasic: 'Monthly basic',
    deductions: 'Absence deductions',
    deductDays: 'Absent days deducted',
    deductDaysInMonth: 'Deduct days in month',
    earnedDays: 'Earned days',
    unpaidAbsentDays: 'Unpaid absent days',
    dailyRate: 'Daily rate',
    dailyWageTotal: 'Daily wage total',
    hourlyTotal: 'Hourly total',
    outsideCapOt: 'Outside-cap OT',
    holidayWorkedOt: 'Holiday worked OT',
    excludedWeekdayOt: 'Weekly off OT',
    annualLeaveNotAdded: 'Annual leave not added',
  };
  return labels[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
}

const HIDDEN_BREAKDOWN_KEYS = new Set(['salaryComponentsFixed', 'salaryComponentsAttendance']);

function visibleBreakdownEntries(breakdown: Record<string, number>) {
  return Object.entries(breakdown).filter(([key]) => !HIDDEN_BREAKDOWN_KEYS.has(key));
}

function summarizeDayComponentTotals(rows: PreviewDayDetail[]) {
  return rows.reduce(
    (acc, day) => {
      acc.earnings += day.componentEarning ?? Math.max(0, day.allowance ?? 0);
      acc.deductions += day.componentDeduction ?? 0;
      acc.basicSalary += day.basicHourSalary ?? 0;
      acc.otSalary += day.otHourSalary ?? 0;
      acc.totalSalary += day.totalSalary ?? 0;
      return acc;
    },
    { earnings: 0, deductions: 0, basicSalary: 0, otSalary: 0, totalSalary: 0 }
  );
}

function healthCheckShowsOk(health: NonNullable<PreviewEmployee['healthCheck']>): boolean {
  if (!health.ok) return false;
  if (health.basicCap > 0 && health.basicPaid > health.basicCap + 0.05) return false;
  return true;
}

function HealthBadge({ health }: { health: PreviewEmployee['healthCheck'] }) {
  if (!health) {
    return <span className="text-muted-foreground">—</span>;
  }
  const passed = healthCheckShowsOk(health);
  const titleIssues = [
    ...health.issues,
    ...(health.basicCap > 0 && health.basicPaid > health.basicCap + 0.05
      ? [`Basic pay ${health.basicPaid.toFixed(2)} exceeds cap ${health.basicCap.toFixed(2)}`]
      : []),
  ];
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
        passed
          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
          : 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
      )}
      title={passed ? 'Payroll health check passed' : titleIssues.join('; ')}
    >
      {passed ? 'OK' : 'Check'}
    </span>
  );
}

function PayHealthCheckPanel({
  health,
}: {
  health: NonNullable<PreviewEmployee['healthCheck']>;
}) {
  const passed = healthCheckShowsOk(health);
  const displayIssues = [
    ...health.issues,
    ...(health.basicCap > 0 && health.basicPaid > health.basicCap + 0.05
      ? [`Basic pay ${formatMoney(health.basicPaid)} exceeds cap ${formatMoney(health.basicCap)}`]
      : []),
  ];

  return (
    <div
      className={cn(
        'rounded-md border px-3 py-2.5 text-sm',
        passed
          ? 'border-emerald-200/80 bg-emerald-50/70 dark:border-emerald-900/50 dark:bg-emerald-950/30'
          : 'border-amber-200/80 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/30'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <HealthBadge health={health} />
        <span className="text-xs text-muted-foreground">
          Basic, earnings, and deductions should not exceed assigned monthly values.
        </span>
      </div>
      <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Basic paid / cap</dt>
          <dd className="font-medium tabular-nums">
            {formatMoney(health.basicPaid)} / {formatMoney(health.basicCap)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Allowance paid / cap</dt>
          <dd className="font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
            {formatMoney(health.allowancePaid)} / {formatMoney(health.allowanceCap)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Deduction paid / cap</dt>
          <dd className="font-medium tabular-nums text-rose-700 dark:text-rose-300">
            {formatMoney(health.componentDeductionsPaid)} / {formatMoney(health.componentDeductionsCap)}
          </dd>
        </div>
      </dl>
      {!passed ? (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-900 dark:text-amber-200">
          {[...new Set(displayIssues)].map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function DayBreakdownTable({
  rows,
  summary,
  sickLeaveFine,
  payrollFines,
  finalGross,
}: {
  rows: PreviewDayDetail[];
  summary: EmployeeSummary;
  sickLeaveFine?: { days: number; amount: number } | null;
  payrollFines?: { id: string; description: string; amount: number }[];
  finalGross?: number;
}) {
  const sickAmount = sickLeaveFine && sickLeaveFine.amount > 0 ? sickLeaveFine.amount : 0;
  const fineRows = (payrollFines ?? []).filter((fine) => fine.amount > 0);
  const extraAmount = sumMoney([sickAmount, sumPayrollFineAmount(fineRows)]);
  if (rows.length === 0 && extraAmount <= 0) {
    return <p className="text-xs text-muted-foreground">No saved attendance rows for this month.</p>;
  }

  const dayTotals = summarizeDayComponentTotals(rows);
  const footerDeductions = dayTotals.deductions + extraAmount;
  const dayTotalAfterFine = dayTotals.totalSalary - extraAmount;
  const footerTotal =
    finalGross != null && Math.abs(dayTotalAfterFine - finalGross) < 1 ? finalGross : dayTotalAfterFine;

  return (
    <ListTable className="rounded-md border border-border">
      <table className="w-full min-w-[1120px] text-xs">
        <thead>
          <tr className="border-b bg-muted/30 text-left text-muted-foreground">
            <th className="px-2 py-1.5">Date</th>
            <th className="px-2 py-1.5 text-right">Total h</th>
            <th className="px-2 py-1.5 text-right">Basic h</th>
            <th className="px-2 py-1.5 text-right">OT h</th>
            <th className="px-2 py-1.5 text-right">Basic salary</th>
            <th className="px-2 py-1.5 text-right">OT rate</th>
            <th className="px-2 py-1.5 text-right">OT salary</th>
            <th className="px-2 py-1.5 text-right">Allowance</th>
            <th className="px-2 py-1.5 text-right">Deduction</th>
            <th className="px-2 py-1.5 text-right">Total</th>
            <th className="px-2 py-1.5">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((day) => (
            <tr key={day.date} className="border-b border-border/50">
              <td className="px-2 py-1.5 whitespace-nowrap">{day.date}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatHours(day.totalHours)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatHours(day.basicHours)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatHours(day.otHours)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(day.basicHourSalary)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(day.otHourRate)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(day.otHourSalary)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-emerald-700 dark:text-emerald-300">
                {formatMoney(day.componentEarning ?? Math.max(0, day.allowance))}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums text-rose-700 dark:text-rose-300">
                {formatMoney(day.componentDeduction ?? 0)}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums font-medium">{formatMoney(day.totalSalary)}</td>
              <td className="px-2 py-1.5 text-muted-foreground">{day.status}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {sickAmount > 0 && sickLeaveFine ? (
            <tr className="border-t bg-rose-50/60 text-rose-800 dark:bg-rose-950/20 dark:text-rose-200">
              <td className="px-2 py-2" colSpan={8}>
                Sick leave fine ({sickLeaveFine.days} {sickLeaveFine.days === 1 ? 'day' : 'days'})
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{formatMoney(sickAmount)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{formatMoney(-sickAmount)}</td>
              <td className="px-2 py-2">Deduction</td>
            </tr>
          ) : null}
          {fineRows.map((fine) => (
            <tr key={fine.id} className="border-t bg-rose-50/60 text-rose-800 dark:bg-rose-950/20 dark:text-rose-200">
              <td className="px-2 py-2" colSpan={8} title={fine.description}>
                {payrollFineLineLabel(fine.description)}
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{formatMoney(fine.amount)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{formatMoney(-fine.amount)}</td>
              <td className="px-2 py-2">Deduction</td>
            </tr>
          ))}
          <tr className="border-t bg-muted/20 font-medium">
            <td className="px-2 py-2">Day totals</td>
            <td className="px-2 py-2" colSpan={3} />
            <td className="px-2 py-2 text-right tabular-nums">{formatMoney(dayTotals.basicSalary)}</td>
            <td className="px-2 py-2" />
            <td className="px-2 py-2 text-right tabular-nums">{formatMoney(dayTotals.otSalary)}</td>
            <td className="px-2 py-2 text-right tabular-nums text-emerald-700 dark:text-emerald-300">
              {formatMoney(dayTotals.earnings)}
            </td>
            <td className="px-2 py-2 text-right tabular-nums text-rose-700 dark:text-rose-300">
              {formatMoney(footerDeductions)}
            </td>
            <td className="px-2 py-2 text-right tabular-nums">{formatMoney(footerTotal)}</td>
            <td className="px-2 py-2" />
          </tr>
          {(summary.allowance > dayTotals.earnings || summary.deduction > footerDeductions + 0.001) && (
            <tr className="border-t bg-muted/10 text-muted-foreground">
              <td className="px-2 py-2" colSpan={11}>
                Month allowance ({formatMoney(summary.allowance)}) and deduction ({formatMoney(summary.deduction)})
                include fixed monthly salary components not listed per day.
              </td>
            </tr>
          )}
        </tfoot>
      </table>
    </ListTable>
  );
}

function EmployeeBreakdownModal({
  row,
  month,
  onClose,
}: {
  row: PreviewEmployee;
  month: string;
  onClose: () => void;
}) {
  const currencyCode = useCompanyCurrency();
  const summary = summarizeEmployeeRow(row);
  const preferred = row.employeePreferredName?.trim();
  const dayRows = row.dayDetails ?? [];
  const breakdownEntries = visibleBreakdownEntries(row.breakdown);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={resolveDisplayFullName(row)}
      description={
        preferred
          ? `${preferred} · ${row.employeeCode}`
          : row.employeeCode
      }
      size="2xl"
    >
      <div className="space-y-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Full name</dt>
            <dd className="font-medium">{resolveDisplayFullName(row)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Preferred name</dt>
            <dd className="font-medium">{preferred || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Employee code</dt>
            <dd className="font-medium">{row.employeeCode}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Pay type</dt>
            <dd className="font-medium">{row.payTypeName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Workforce role</dt>
            <dd className="font-medium">{row.workforceRoleTypeShort ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Visa holding</dt>
            <dd className="font-medium">{row.visaHoldingLabel ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Visa sponsor</dt>
            <dd className="font-medium">{row.visaSponsorName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">WPS transfer</dt>
            <dd className="font-medium tabular-nums">
              {row.wpsTransferAmount != null ? `${formatMoney(row.wpsTransferAmount)} ${currencyCode}` : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Month</dt>
            <dd className="font-medium">{month}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Attendance (active / saved)</dt>
            <dd className="font-medium">{attendanceOutOfLabel(row, month)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Gross</dt>
            <dd className="font-medium tabular-nums">{formatMoney(row.gross)} {currencyCode}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Profile</dt>
            <dd>
              <Link href={`/hr/employees/${row.employeeId}`} className="font-medium text-primary hover:underline">
                Open employee
              </Link>
            </dd>
          </div>
        </dl>

        <dl className="grid gap-2 rounded-md border border-border bg-muted/20 p-3 sm:grid-cols-3 lg:grid-cols-7">
          <div>
            <dt className="text-xs text-muted-foreground">Total hours</dt>
            <dd className="font-medium tabular-nums">{formatHours(summary.totalHours)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Total OT</dt>
            <dd className="font-medium tabular-nums">{formatHours(summary.totalOt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Basic salary</dt>
            <dd className="font-medium tabular-nums">{formatMoney(summary.basicSalary)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">OT salary</dt>
            <dd className="font-medium tabular-nums">{formatMoney(summary.otSalary)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Allowance</dt>
            <dd className="font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
              {formatMoney(summary.allowance)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Deduction</dt>
            <dd className="font-medium tabular-nums text-rose-700 dark:text-rose-300">
              {formatMoney(summary.deduction)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Gross</dt>
            <dd className="font-medium tabular-nums">{formatMoney(row.gross)}</dd>
          </div>
        </dl>

        {breakdownEntries.length > 0 ? (
          <dl className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
            {breakdownEntries.map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{breakdownLabel(key)}</dt>
                <dd className="font-medium tabular-nums">
                  {typeof value === 'number' && key !== 'deductDays' && key !== 'earnedDays'
                    ? formatMoney(value)
                    : String(value)}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {row.healthCheck ? <PayHealthCheckPanel health={row.healthCheck} /> : null}

        <div>
          <h3 className="mb-2 text-sm font-medium">Daily breakdown</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            Allowance shows earning-type components. Deduction shows deduction-type components.
            Fixed monthly components are included in month totals when not listed per day.
          </p>
          <DayBreakdownTable
            rows={dayRows}
            summary={summary}
            sickLeaveFine={row.rejectedSickLeaveFine}
            payrollFines={row.payrollFines}
            finalGross={row.gross}
          />
        </div>
      </div>
    </Modal>
  );
}

export default function PayrollPreviewPage() {
  const currencyCode = useCompanyCurrency();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const perms = (session?.user?.permissions ?? []) as string[];
  const canView = session?.user?.isSuperAdmin || perms.includes('hr.payroll.compensation');

  const [month, setMonth] = useState(() => searchParams.get('month') || currentMonth());
  const companyId = session?.user?.activeCompanyId ?? '';
  const [filterEmployeeId, setFilterEmployeeId] = useState(() => searchParams.get('employeeId') ?? '');
  const [employeeOptions, setEmployeeOptions] = useState<EmployeeOption[]>([]);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailEmployee, setDetailEmployee] = useState<PreviewEmployee | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    if (!canView) return;
    const q = new URLSearchParams({ limit: '500' });
    if (companyId) q.set('companyId', companyId);
    void fetch(`/api/hr/employees?${q}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        if (json?.success && Array.isArray(json.data?.items)) {
          setEmployeeOptions(json.data.items as EmployeeOption[]);
        }
      })
      .catch(() => {});
  }, [canView, companyId]);

  const loadPreview = useCallback(async () => {
    if (!month) return;
    setLoading(true);
    try {
      const q = new URLSearchParams({ month });
      if (companyId) q.set('companyId', companyId);
      if (filterEmployeeId) q.set('employeeId', filterEmployeeId);
      const previewRes = await fetch(`/api/hr/payroll/preview?${q}`, { cache: 'no-store' });
      const json = await readApiJson<PreviewPayload>(previewRes);
      if (!json || !previewRes.ok || !json.success) {
        toast.error(json?.error ?? 'Failed to load preview');
        setPreview(null);
      } else {
        setPreview(json.data as PreviewPayload);
      }
    } finally {
      setLoading(false);
    }
  }, [month, companyId, filterEmployeeId]);

  useEffect(() => {
    if (!canView) return;
    void loadPreview();
  }, [canView, loadPreview]);

  useEffect(() => {
    const q = new URLSearchParams();
    if (month) q.set('month', month);
    if (filterEmployeeId) q.set('employeeId', filterEmployeeId);
    const next = q.toString();
    const current =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).toString() : '';
    if (next !== current) {
      router.replace(next ? `/hr/payroll/preview?${next}` : '/hr/payroll/preview', { scroll: false });
    }
  }, [month, filterEmployeeId, router]);

  const searchItems = useMemo(
    () =>
      employeeOptions.map((e) => ({
        id: e.id,
        label: `${e.preferredName || e.fullName} (${e.employeeCode})`,
        searchText: `${e.employeeCode} ${e.fullName} ${e.preferredName ?? ''}`,
      })),
    [employeeOptions]
  );

  const included = preview?.employees.filter((e) => !e.skipped) ?? [];
  const tableRows =
    preview?.employees.filter((e) => !e.skipped || isPayPreviewPendingCompensationRow(e)) ?? [];
  const pendingCompensation =
    preview?.employees.filter((e) => isPayPreviewPendingCompensationRow(e)) ?? [];
  const skipped =
    preview?.employees.filter((e) => e.skipped && !isPayPreviewPendingCompensationRow(e)) ?? [];

  if (!canView) {
    return (
      <HrPageChrome>
        <p className="text-sm text-muted-foreground">You need hr.payroll.compensation permission.</p>
      </HrPageChrome>
    );
  }

  return (
    <HrPageChrome>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Payroll preview</h1>
          <p className="text-sm text-muted-foreground">
            Estimate monthly gross from saved attendance and active compensation. Double-click a row for the daily
            breakdown.
          </p>
        </div>
        <Link
          href="/hr/settings/salary-structure"
          className="inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent"
        >
          Salary structure
        </Link>
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4">
        <div>
          <label className="text-xs text-muted-foreground">Month</label>
          <Input type="month" className="w-40" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <div className="min-w-[220px] flex-1 max-w-md">
          <label className="text-xs text-muted-foreground">Employee (optional)</label>
          <SearchSelect
            items={searchItems}
            value={filterEmployeeId}
            onChange={setFilterEmployeeId}
            placeholder="All with compensation…"
            minCharactersToSearch={0}
            openOnFocus
            dropdownInPortal
          />
        </div>
        <Button size="sm" onClick={() => void loadPreview()} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!preview || preview.employees.filter((e) => !e.skipped).length === 0}
          onClick={() => setExportOpen(true)}
        >
          Export Excel
        </Button>
      </div>

      <PayPreviewExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        payload={preview ? { ...preview, currencyCode } : preview}
      />

      {detailEmployee && preview ? (
        <EmployeeBreakdownModal
          row={detailEmployee}
          month={preview.month}
          onClose={() => setDetailEmployee(null)}
        />
      ) : null}

      {preview ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-card p-4">
              <p className="text-xs uppercase text-muted-foreground">Month</p>
              <p className="mt-1 text-xl font-semibold">{preview.month}</p>
            </div>
            <div className="rounded-lg border border-border bg-card p-4">
              <p className="text-xs uppercase text-muted-foreground">Employees included</p>
              <p className="mt-1 text-xl font-semibold text-emerald-700">{included.length}</p>
              {pendingCompensation.length > 0 ? (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                  + {pendingCompensation.length} with attendance, no compensation
                </p>
              ) : null}
            </div>
            <div className="rounded-lg border border-border bg-card p-4">
              <p className="text-xs uppercase text-muted-foreground">Total gross (preview)</p>
              <p className="mt-1 text-xl font-semibold">{formatMoney(preview.totalGross)} {currencyCode}</p>
            </div>
          </div>

          {tableRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No calculable rows for this month. Assign compensation on employee profiles first.
            </p>
          ) : (
            <ListTable className="rounded-lg border border-border bg-popover">
              <table className="w-full min-w-[1680px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                    <th className="px-3 py-2">Employee</th>
                    <th className="px-3 py-2">Company</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Visa holding</th>
                    <th className="px-3 py-2">Visa sponsor</th>
                    <th className="px-3 py-2">Pay type</th>
                    <th className="px-3 py-2 text-right">Attendance out of</th>
                    <th className="px-3 py-2 text-center">Health</th>
                    <th className="px-3 py-2 text-right">Total hour</th>
                    <th className="px-3 py-2 text-right">Total OT</th>
                    <th className="px-3 py-2 text-right">Basic salary</th>
                    <th className="px-3 py-2 text-right">OT salary</th>
                    <th className="px-3 py-2 text-right">Allowance</th>
                    <th className="px-3 py-2 text-right">Deduction</th>
                    <th className="px-3 py-2 text-right">WPS</th>
                    <th className="px-3 py-2 text-right">Gross</th>
                    <RowActionsHead />
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((row) => {
                    const pendingCompensation = isPayPreviewPendingCompensationRow(row);
                    const summary = summarizeEmployeeRow(row);
                    return (
                      <tr
                        key={`${row.companyId ?? ''}:${row.employeeId}`}
                        className={cn(
                          'border-b border-border transition-colors',
                          pendingCompensation
                            ? 'bg-amber-50/60 dark:bg-amber-950/20'
                            : 'cursor-pointer hover:bg-muted/30'
                        )}
                        {...(
                          pendingCompensation ? undefined : openOnDoubleClick(() => setDetailEmployee(row))
                        )}
                        title={
                          pendingCompensation
                            ? row.skipReason ?? undefined
                            : 'Double-click for breakdown'
                        }
                      >
                        <td className="px-3 py-2 font-medium text-foreground">
                          {resolveDisplayFullName(row)}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {row.companyName ?? '—'}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {row.workforceRoleTypeShort ?? '—'}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {row.visaHoldingLabel ?? '—'}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {row.visaSponsorName ?? '—'}
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2',
                            pendingCompensation
                              ? 'text-amber-800 dark:text-amber-200'
                              : 'text-muted-foreground'
                          )}
                        >
                          {pendingCompensation ? row.skipReason : (row.payTypeName ?? '—')}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {attendanceOutOfLabel(row, preview.month)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {pendingCompensation ? (
                            <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                              Pending
                            </span>
                          ) : (
                            <HealthBadge health={row.healthCheck} />
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation ? '—' : formatHours(summary.totalHours)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation ? '—' : formatHours(summary.totalOt)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation ? '—' : formatMoney(summary.basicSalary)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation ? '—' : formatMoney(summary.otSalary)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation ? '—' : formatMoney(summary.allowance)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation
                            ? '—'
                            : summary.deduction
                              ? formatMoney(summary.deduction)
                              : formatMoney(0)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {pendingCompensation
                            ? '—'
                            : row.wpsTransferAmount != null
                              ? formatMoney(row.wpsTransferAmount)
                              : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          {pendingCompensation ? '—' : formatMoney(row.gross)}
                        </td>
                        <RowActionsCell
                          actions={[
                            !pendingCompensation && { label: 'View', icon: Eye, onClick: () => setDetailEmployee(row) },
                          ]}
                        />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ListTable>
          )}

          {skipped.length > 0 ? (
            <div className="rounded-lg border border-amber-200/60 bg-amber-50/50 p-4 dark:bg-amber-950/20">
              <p className="text-sm font-medium text-amber-900 dark:text-amber-200">Skipped ({skipped.length})</p>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                {skipped.map((row) => (
                  <li key={row.employeeId}>
                    {resolveDisplayFullName(row)} ({row.employeeCode}) — {row.skipReason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="text-xs text-muted-foreground">
            Payroll combines saved attendance with approved leave from Leave management for the month.
          </div>
        </div>
      ) : null}
    </HrPageChrome>
  );
}
