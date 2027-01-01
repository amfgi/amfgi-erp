/**
 * What payroll pays for each worked day of one employee and month.
 *
 * The pay itself always comes from calculatePayLine. This only adds to each day row the part of the
 * amounts payroll keeps on the month: fixed allowances, attendance allowances, and a fixed monthly basic.
 * Leave, holidays and weekly offs that were not worked get nothing, and neither do fines.
 */

import { isPayrollLeaveLine } from '@/lib/hr/attendanceLeavePay';
import { isAnnualLeaveCode } from '@/lib/hr/leaveTypes';
import { daysInMonth, isExcludedWeekdayYmd, roundMoney, sumMoney } from '@/lib/hr/payroll/calendar';
import { isPayrollHolidayLine } from '@/lib/hr/payroll/holidayPayLine';
import { workedHoursFromMinutes } from '@/lib/hr/payroll/payDayBreakdown';
import {
  resolveCalendarDeductDayCount,
  resolveExcludedWeekdays,
  resolvePayPeriodDenomDays,
} from '@/lib/hr/payroll/payTypeConfigHelpers';
import {
  attendanceComponentDayWeight,
  distributeMoneyByContribution,
  fixedSalaryComponentNet,
} from '@/lib/hr/payroll/salaryComponent';
import type {
  LinePayContext,
  PayDayBreakdown,
  PayLineInput,
  PayLineResult,
  PayTypeConfig,
} from '@/lib/hr/payroll/types';

/** One payroll calculation of a month, with what went into it. */
export type PayMonthCalculation = {
  month: string;
  config: PayTypeConfig;
  lines: PayLineInput[];
  lineContext: (line: PayLineInput) => LinePayContext;
  result: PayLineResult;
};

export type WorkedDayPay = {
  amount: number;
  /** True when payroll has only a monthly figure and the day is a share of it. */
  estimated: boolean;
  note: string | null;
};

type WorkedLine = {
  line: PayLineInput;
  row: PayDayBreakdown;
  context: LinePayContext;
  /** Leave pays nothing here. On a paid day off only the work itself counts, when payroll pays it apart. */
  kind: 'day' | 'extra' | 'leave';
};

export function isWorkedStatus(status: string): boolean {
  return status !== 'ABSENT' && status !== 'LEAVE';
}

function countsInDenominator(line: PayLineInput, month: string, config: PayTypeConfig): boolean {
  if (resolvePayPeriodDenomDays(month, config) >= daysInMonth(month)) return true;
  return !isExcludedWeekdayYmd(line.workDate, resolveExcludedWeekdays(config));
}

/** Splits an amount that may be below zero by weight, to the cent. */
function spread(total: number, weights: number[]): number[] {
  const parts = distributeMoneyByContribution(Math.abs(total), weights);
  return total < 0 ? parts.map((part) => (part === 0 ? 0 : -part)) : parts;
}

/** Each day's share of a monthly amount. All days together never get more than `cap` of it. */
function shareOfMonth(amount: number, weights: number[], denominator: number, cap: number): number[] {
  const days = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount === 0 || days <= 0 || denominator <= 0 || cap <= 0) return weights.map(() => 0);
  return spread(roundMoney(amount * Math.min(days / denominator, cap)), weights);
}

function workedKind(line: PayLineInput, row: PayDayBreakdown): WorkedLine['kind'] {
  if (isPayrollLeaveLine(line)) return 'leave';
  const paidDayOff = isPayrollHolidayLine(line) || line.isPaidWeeklyOff === true;
  // Daily wage pays only the hours above basic apart. Its holiday pay then covers the basic hours worked.
  const paysAllHoursApart =
    row.otHourSalary > 0 && row.otHours >= workedHoursFromMinutes(line.workedMinutes) - 0.005;
  return paidDayOff && paysAllHoursApart ? 'extra' : 'day';
}

/** The day amounts of a custom formula, and whether they had to be estimated from its result. */
function customDayAmounts(
  calculation: PayMonthCalculation,
  worked: WorkedLine[],
  formulaResult: number
): { amounts: number[]; estimated: boolean } {
  const { month, config, lines, result } = calculation;
  const traced = new Map(result.days.map((day) => [day.date, day.totalSalary]));
  const tracedTotal = sumMoney([...traced.values()]);
  const own = worked.map(({ line }) => traced.get(line.workDate) ?? 0);
  if (Math.abs(formulaResult - tracedTotal) < 0.015) return { amounts: own, estimated: false };

  if (tracedTotal > 0 && formulaResult < tracedTotal) {
    const all = lines.map((line) => Math.max(0, traced.get(line.workDate) ?? 0));
    const scaled = spread(Math.max(0, formulaResult), all);
    const byDate = new Map(lines.map((line, index) => [line.workDate, scaled[index]]));
    return { amounts: worked.map(({ line }) => byDate.get(line.workDate) ?? 0), estimated: true };
  }

  // What the days do not explain is a monthly amount. Unpaid absences are already out of it.
  const absences = lines.filter(
    (line) =>
      line.status === 'ABSENT' &&
      !isPayrollLeaveLine(line) &&
      !isPayrollHolidayLine(line) &&
      countsInDenominator(line, month, config)
  ).length;
  const weights = worked.map(({ line, kind }) => (kind === 'day' && countsInDenominator(line, month, config) ? 1 : 0));
  const denominator = Math.max(1, resolvePayPeriodDenomDays(month, config) - absences);
  const shares = shareOfMonth(roundMoney(formulaResult - tracedTotal), weights, denominator, 1);
  return { amounts: own.map((amount, index) => roundMoney(amount + shares[index])), estimated: true };
}

/** Pay of every worked day of the month, by date. */
export function workedDayPays(calculation: PayMonthCalculation): Map<string, WorkedDayPay> {
  const { month, config, lines, lineContext, result } = calculation;
  const rowByDate = new Map(result.days.map((day) => [day.date, day]));
  const worked = lines.flatMap((line): WorkedLine[] => {
    const row = rowByDate.get(line.workDate);
    if (!row || !isWorkedStatus(line.status)) return [];
    return [{ line, row, context: lineContext(line), kind: workedKind(line, row) }];
  });
  if (worked.length === 0) return new Map();

  const fixedTotal = result.breakdown.salaryComponentsFixed ?? 0;
  const attendanceTotal = result.breakdown.salaryComponentsAttendance ?? 0;
  const custom =
    config.mode === 'CUSTOM'
      ? customDayAmounts(calculation, worked, roundMoney(result.gross - fixedTotal - attendanceTotal))
      : null;
  const amounts = worked.map(({ row, kind }, index) => {
    if (kind === 'leave') return 0;
    if (kind === 'extra') return row.otHourSalary;
    return custom ? custom.amounts[index] : row.totalSalary;
  });
  const add = (shares: number[], at = worked.map((_, index) => index)) =>
    shares.forEach((share, index) => {
      amounts[at[index]] += share;
    });

  // Fixed monthly pay takes annual leave days out of the month. They can't be shared out again.
  const fixedMonthlyCap = (annualLeaveLines: PayLineInput[], lineConfig: PayTypeConfig) => {
    if (config.mode !== 'MONTHLY_FIXED') return 1;
    const days = resolveCalendarDeductDayCount(month, lineConfig);
    const leave = annualLeaveLines.filter((line) => isAnnualLeaveCode(line.leaveTypeCode)).length;
    return days > 0 ? 1 - Math.min(leave, days) / days : 0;
  };

  if (config.mode === 'MONTHLY_FIXED') {
    const weights = worked.map(({ line, kind }) => (kind === 'day' && countsInDenominator(line, month, config) ? 1 : 0));
    add(
      shareOfMonth(
        result.breakdown.monthlyBasic ?? 0,
        weights,
        resolvePayPeriodDenomDays(month, config),
        fixedMonthlyCap(lines, config)
      )
    );
  }

  if (fixedTotal !== 0) {
    const byPackage = new Map<string, number[]>();
    worked.forEach(({ context }, index) => {
      const key = context.packageId ?? 'default';
      byPackage.set(key, [...(byPackage.get(key) ?? []), index]);
    });
    for (const [key, indexes] of byPackage) {
      const { context } = worked[indexes[0]];
      const components = context.compensation.salaryComponents;
      if (!components) continue;
      const packageLines = lines.filter((line) => (lineContext(line).packageId ?? 'default') === key);
      const weights = indexes.map((index) =>
        worked[index].kind === 'day' && countsInDenominator(worked[index].line, month, context.config) ? 1 : 0
      );
      add(
        shareOfMonth(
          fixedSalaryComponentNet(components),
          weights,
          resolvePayPeriodDenomDays(month, context.config),
          Math.min(context.fixedMonthlyProrationFactor ?? 1, fixedMonthlyCap(packageLines, context.config))
        ),
        indexes
      );
    }
  }

  if (attendanceTotal !== 0) {
    const shares = spread(
      attendanceTotal,
      lines.map((line) => attendanceComponentDayWeight(line, config))
    );
    const byDate = new Map(lines.map((line, index) => [line.workDate, shares[index]]));
    add(worked.map(({ line, kind }) => (kind === 'day' ? byDate.get(line.workDate) ?? 0 : 0)));
  }

  return new Map(
    worked.map(({ line, row, kind }, index) => {
      const amount = roundMoney(amounts[index]);
      const note =
        kind === 'leave'
          ? 'On approved leave'
          : kind === 'extra'
            ? 'Paid day off, only the work is counted'
            : amount === 0
              ? row.detail?.trim() || 'Payroll pays nothing for this day'
              : null;
      return [line.workDate, { amount, estimated: Boolean(custom?.estimated) && kind === 'day', note }];
    })
  );
}

/** Splits one day's pay over the attendance rows of that day, by their minutes. */
export function splitDayPay(amount: number, minutes: number[]): number[] {
  const worked = minutes.some((value) => value > 0);
  return spread(amount, worked ? minutes.map((value) => Math.max(0, value)) : minutes.map(() => 1));
}
