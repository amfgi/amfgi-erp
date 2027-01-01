import { prisma } from '@/lib/db/prisma';
import {
  attendanceLinesForPayroll,
  calculatePayLine,
} from '@/lib/hr/payroll/calculatePayLine';
import {
  fetchApprovedLeaveDaysForPayroll,
  mergeApprovedLeaveIntoPayLines,
} from '@/lib/hr/payroll/approvedLeaveForPayroll';
import {
  fetchCompanyHolidaysForPayroll,
  mergeCompanyHolidaysIntoPayLines,
} from '@/lib/hr/payroll/companyHolidaysForPayroll';
import {
  employeeHolidayProfileFromEmployee,
  filterCompanyHolidaysForEmployee,
  type EmployeeHolidayProfile,
} from '@/lib/hr/payroll/holidayEmployeeEligibility';
import {
  employeeReceivesCompanyHoliday,
  resolveHolidayOtSettingsForEmployee,
} from '@/lib/hr/payroll/holidayPayTypeLinks';
import { resolveHolidayPayTypeConfigForEmployee } from '@/lib/hr/payroll/resolveHolidayPayStructure';
import { isAnnualLeaveCode } from '@/lib/hr/leaveTypes';
import { resolveLeavePayPercentForDay } from '@/lib/hr/payroll/resolveLeavePayForDay';
import { monthBounds, monthEndDate, roundMoney } from '@/lib/hr/payroll/calendar';
import { payrollInstallmentDescription } from '@/lib/hr/payroll/fineInstallments';
import { parsePayTypeConfig } from '@/lib/hr/payroll/parsePayTypeConfig';
import { resolveExcludedWeekdays } from '@/lib/hr/payroll/payTypeConfigHelpers';
import {
  compensationOverlapsMonth,
  fixedMonthlyProrationFactor,
  hasMultipleCompensationPackagesInMonth,
  listCompensationPackagesOverlappingMonth,
  resolveCompensationPackageForDate,
} from '@/lib/hr/payroll/resolveCompensationForPayroll';
import {
  buildCompensationInputFromAllowances,
  compensationWithProratedFixedMonthly,
  resolveSalaryComponentDisplayTotals,
} from '@/lib/hr/payroll/salaryComponent';
import { evaluatePayHealthCheck, evaluateTimelinePayHealthCheck, type PayHealthCheck } from '@/lib/hr/payroll/payHealthCheck';
import {
  rejectedSickLeaveFineForPackage,
  type RejectedSickLeaveFine,
} from '@/lib/hr/payroll/rejectedSickLeaveFine';
import {
  applyExtraPayrollDeductions,
  sumPayrollFineAmount,
  type PayrollFineDeduction,
} from '@/lib/hr/payroll/payrollFineDeduction';
import {
  resolveNoActiveCompensationSkipReason,
} from '@/lib/hr/payroll/payPreviewRowStatus';
import {
  fetchAllowancesForCompensationPackageIds,
  type EmployeeAllowanceItem,
} from '@/lib/hr/payroll/resolveEmployeeAllowances';
import {
  resolveVisaSponsorForPayroll,
  type VisaPeriodSponsorSource,
} from '@/lib/hr/payroll/resolveVisaSponsorForPayroll';
import { annotateLinesForWeeklyOffPay } from '@/lib/hr/payroll/weeklyOffPay';
import type { PayMonthCalculation } from '@/lib/hr/payroll/workedDayPay';
import type { CompensationInput, LinePayContext, PayLineInput, PayLineResult, PayTypeConfig } from '@/lib/hr/payroll/types';
import { parseWorkforceProfile, workforceEmployeeTypeShortNameFromProfile, workforceVisaHoldingLabelFromProfile } from '@/lib/hr/workforceProfile';

export type EmployeePayPreviewRow = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeFullName: string;
  employeePreferredName: string | null;
  employeeStatus: string;
  payTypeId: string | null;
  payTypeName: string | null;
  payTypeCode: string | null;
  compensationEffectiveFrom: string | null;
  workforceRoleTypeShort: string;
  visaHoldingLabel: string;
  wpsTransferAmount: number | null;
  visaSponsorName: string | null;
  gross: number;
  breakdown: Record<string, number>;
  salaryComponentEarnings: number;
  salaryComponentDeductions: number;
  /** Fine for sick leave rejected in this payroll month. Null when there is nothing to cut. */
  rejectedSickLeaveFine: RejectedSickLeaveFine | null;
  /** Approved HR fines whose date falls in this payroll month. */
  payrollFines: PayrollFineDeduction[];
  /** The pay that fines can be cut from. Left out when the employee is skipped. */
  payBeforeFines?: number;
  dayDetails: PayLineResult['days'];
  healthCheck: PayHealthCheck | null;
  approvedAttendanceRows: number;
  draftAttendanceRows: number;
  skipped: boolean;
  skipReason: string | null;
};

const attendanceSelect = {
  workDate: true,
  status: true,
  basicHours: true,
  workflowStatus: true,
  checkInAt: true,
  checkOutAt: true,
  breakStartAt: true,
  breakEndAt: true,
  overtimeMinutes: true,
} as const;

type AttendanceRow = {
  workDate: Date;
  status: string;
  basicHours: { toString(): string } | number;
  workflowStatus: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  breakStartAt: Date | null;
  breakEndAt: Date | null;
  overtimeMinutes: number;
};

type CompensationWithPayType = {
  id: string;
  payTypeId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  createdAt: Date;
  monthlyBasic: { toString(): string } | number | null;
  monthlyAllowance: { toString(): string } | number | null;
  dailyRate: { toString(): string } | number | null;
  wpsTransferAmount: { toString(): string } | number | null;
  visaPeriod: { sponsorType: string | null } | null;
  payType: {
    id: string;
    name: string;
    code: string;
    config: unknown;
    isActive: boolean;
  };
};

const compensationInclude = {
  payType: { select: { id: true, name: true, code: true, config: true, isActive: true } },
  visaPeriod: { select: { sponsorType: true } },
} as const;

const visaPeriodSponsorSelect = {
  employeeId: true,
  sponsorType: true,
  startDate: true,
  endDate: true,
  status: true,
} as const;

type PayPreviewEmployeeSource = {
  id: string;
  employeeCode: string;
  fullName: string;
  preferredName: string | null;
  employmentType: string | null;
  status: string;
  profileExtension: unknown;
};

function resolvePayPreviewCompensationMeta(
  employee: PayPreviewEmployeeSource,
  primaryPackage: CompensationWithPayType | null,
  visaPeriods: VisaPeriodSponsorSource[],
  month: string
): Pick<EmployeePayPreviewRow, 'workforceRoleTypeShort' | 'visaHoldingLabel' | 'wpsTransferAmount' | 'visaSponsorName'> {
  const workforce = parseWorkforceProfile(employee.profileExtension);
  const resolvedVisaSponsor =
    primaryPackage?.visaPeriod?.sponsorType?.trim() ||
    resolveVisaSponsorForPayroll(visaPeriods, month) ||
    null;

  return {
    workforceRoleTypeShort: workforceEmployeeTypeShortNameFromProfile(employee.profileExtension),
    visaHoldingLabel: workforceVisaHoldingLabelFromProfile(employee.profileExtension),
    wpsTransferAmount:
      primaryPackage?.wpsTransferAmount != null ? Number(primaryPackage.wpsTransferAmount) : null,
    visaSponsorName: workforce.visaHolding === 'COMPANY_PROVIDED' ? resolvedVisaSponsor : null,
  };
}

function ymdFromMonthEnd(month: string): string {
  const end = monthEndDate(month);
  return end.toISOString().slice(0, 10);
}

function buildLinePayContextResolver(params: {
  packages: CompensationWithPayType[];
  allowancesByPackageId: Map<string, EmployeeAllowanceItem[]>;
  month: string;
}): (line: PayLineInput) => LinePayContext {
  const configByPackageId = new Map<string, PayTypeConfig>();
  const compensationByPackageId = new Map<string, CompensationInput>();
  const prorationByPackageId = new Map<string, number>();
  const usesProration = params.packages.length > 1;

  for (const pkg of params.packages) {
    const config = parsePayTypeConfig(pkg.payType.config);
    const excludedWeekdays = resolveExcludedWeekdays(config);
    configByPackageId.set(pkg.id, config);
    compensationByPackageId.set(
      pkg.id,
      buildCompensationInputFromAllowances(
        pkg,
        params.allowancesByPackageId.get(pkg.id) ?? [],
        params.month,
        excludedWeekdays
      )
    );
    if (usesProration) {
      prorationByPackageId.set(
        pkg.id,
        fixedMonthlyProrationFactor(params.packages, pkg.id, params.month, excludedWeekdays)
      );
    }
  }

  return (line: PayLineInput) => {
    const pkg = resolveCompensationPackageForDate(params.packages, line.workDate);
    if (!pkg) {
      throw new Error(`No compensation package applies on ${line.workDate}`);
    }
    return {
      packageId: pkg.id,
      config: configByPackageId.get(pkg.id)!,
      compensation: compensationByPackageId.get(pkg.id)!,
      fixedMonthlyProrationFactor: prorationByPackageId.get(pkg.id),
    };
  };
}

function formatCompensationEffectiveLabel(packages: CompensationWithPayType[], month: string): string {
  const active = listCompensationPackagesOverlappingMonth(packages, month);
  if (active.length === 0) return '—';
  if (active.length === 1) return active[0].effectiveFrom.toISOString().slice(0, 10);
  const dates = active.map((pkg) => pkg.effectiveFrom.toISOString().slice(0, 10));
  return `Multiple (${dates.join(', ')})`;
}

function stripLeaveFromAttendanceRows(rows: AttendanceRow[]): AttendanceRow[] {
  return rows.map((row) => ({
    ...row,
    status: row.status === 'LEAVE' ? 'ABSENT' : row.status,
  }));
}

async function buildMergedPayLinesForEmployee(
  companyId: string,
  employeeId: string,
  month: string,
  attendanceRows: AttendanceRow[],
  employeePayTypeId: string | null,
  employeeHolidayProfile: EmployeeHolidayProfile,
  employeePayMode?: string | null
): Promise<PayLineInput[]> {
  const attendanceOnly = stripLeaveFromAttendanceRows(attendanceRows);
  const defaultBasicHours =
    attendanceOnly.length > 0 ? Number(attendanceOnly[0].basicHours) || 8 : 8;

  let lines = attendanceLinesForPayroll(attendanceOnly, month);
  const approvedLeaveDays = await fetchApprovedLeaveDaysForPayroll(prisma, companyId, month, [
    employeeId,
  ]);
  lines = mergeApprovedLeaveIntoPayLines(lines, approvedLeaveDays, defaultBasicHours);

  const companyHolidays = await fetchCompanyHolidaysForPayroll(prisma, companyId, month);
  const eligibleHolidays = filterCompanyHolidaysForEmployee(
    companyHolidays,
    employeeHolidayProfile
  ).filter((holiday) => employeeReceivesCompanyHoliday(holiday.payTypeIds, employeePayTypeId));
  lines = mergeCompanyHolidaysIntoPayLines(lines, eligibleHolidays, defaultBasicHours);

  const holidayPayTypeIds = [
    ...new Set(eligibleHolidays.flatMap((holiday) => holiday.payTypeIds).filter(Boolean)),
  ];
  const holidayPayConfigById = new Map<string, PayTypeConfig>();
  if (holidayPayTypeIds.length > 0) {
    const payTypes = await prisma.payType.findMany({
      where: { companyId, id: { in: holidayPayTypeIds }, isActive: true },
      select: { id: true, config: true },
    });
    for (const payType of payTypes) {
      try {
        holidayPayConfigById.set(payType.id, parsePayTypeConfig(payType.config));
      } catch {
        // skip invalid configs
      }
    }
  }

  const leaveByDate = new Map(approvedLeaveDays.map((day) => [day.workDateYmd, day]));
  const holidayByDate = new Map(eligibleHolidays.map((holiday) => [holiday.workDateYmd, holiday]));
  const enriched: PayLineInput[] = [];

  for (const line of lines) {
    let next = line;
    if (line.isHoliday && line.holidayPaid !== false) {
      const holiday = holidayByDate.get(line.workDate);
      const configuredIds = holiday?.payTypeIds ?? line.holidayPayTypeIds ?? [];
      const resolved = resolveHolidayPayTypeConfigForEmployee({
        holidayPayTypeIds: configuredIds,
        employeePayTypeId,
        configById: holidayPayConfigById,
      });
      const otSettings = resolveHolidayOtSettingsForEmployee({
        payTypeLinks: holiday?.payTypeLinks ?? line.holidayPayTypeLinks ?? [],
        resolvedPayTypeId: resolved.payTypeId,
        employeePayTypeId,
        employeePayMode: employeePayMode ?? undefined,
      });
      next = {
        ...line,
        holidayPayTypeIds: configuredIds,
        holidayPayTypeId: resolved.payTypeId,
        holidayPayTypeConfig: resolved.config,
        holidayPayWorkedHoursAtOt: holiday?.isPaid ? otSettings.payWorkedHoursAtOt : false,
        holidayOtPercent: otSettings.holidayOtPercent,
      };
    }
    if (!next.leaveRequestId || !next.leaveTypeId) {
      enriched.push(next);
      continue;
    }
    const leaveDay = leaveByDate.get(line.workDate);
    const leaveTypeCode = next.leaveTypeCode ?? leaveDay?.leaveTypeCode ?? null;
    const resolvedPercent = leaveDay
      ? await resolveLeavePayPercentForDay(prisma, {
          companyId,
          employeeId,
          workDateYmd: next.workDate,
          leaveTypeId: next.leaveTypeId,
          rules: leaveDay.rules,
        })
      : 100;
    const leavePayPercent = isAnnualLeaveCode(leaveTypeCode) ? 0 : resolvedPercent;
    enriched.push({ ...next, leaveTypeCode, leavePayPercent });
  }

  return enriched;
}

type RejectedSickLeaveCut = {
  days: number;
  startDateYmd: string;
};

function sumRejectedSickLeaveFine(params: {
  month: string;
  cuts: RejectedSickLeaveCut[];
  monthPackages: CompensationWithPayType[];
  allowancesByPackageId: Map<string, EmployeeAllowanceItem[]>;
}): RejectedSickLeaveFine | null {
  let days = 0;
  let amount = 0;
  for (const cut of params.cuts) {
    if (cut.days <= 0) continue;
    const pkg = resolveCompensationPackageForDate(params.monthPackages, cut.startDateYmd);
    if (!pkg) continue;
    let pkgConfig: PayTypeConfig;
    try {
      pkgConfig = parsePayTypeConfig(pkg.payType.config);
    } catch {
      continue;
    }
    const excludedWeekdays = resolveExcludedWeekdays(pkgConfig);
    const compensation = buildCompensationInputFromAllowances(
      pkg,
      params.allowancesByPackageId.get(pkg.id) ?? [],
      params.month,
      excludedWeekdays
    );
    days += cut.days;
    amount += rejectedSickLeaveFineForPackage({
      days: cut.days,
      compensation,
      month: params.month,
      excludedWeekdays,
    });
  }
  amount = roundMoney(amount);
  if (days <= 0 || amount <= 0) return null;
  return { days, amount };
}

function computeEmployeePayPreviewRow(
  employee: PayPreviewEmployeeSource,
  month: string,
  packages: CompensationWithPayType[],
  attendanceRowCount: number,
  lines: PayLineInput[],
  allowancesByPackageId: Map<string, EmployeeAllowanceItem[]>,
  visaPeriods: VisaPeriodSponsorSource[] = [],
  sickLeaveCuts: RejectedSickLeaveCut[] = [],
  payrollFines: PayrollFineDeduction[] = [],
  onCalculated?: (calculation: PayMonthCalculation) => void
): EmployeePayPreviewRow {
  const name = employee.preferredName || employee.fullName;
  const draftCount = 0;
  const activePackages = packages.filter((pkg) => pkg.payType.isActive);
  const monthPackages = listCompensationPackagesOverlappingMonth(activePackages, month);
  const primaryPackage =
    resolveCompensationPackageForDate(monthPackages, ymdFromMonthEnd(month)) ??
    monthPackages[monthPackages.length - 1] ??
    null;
  const compensationMeta = resolvePayPreviewCompensationMeta(employee, primaryPackage, visaPeriods, month);

  if (activePackages.length === 0) {
    return {
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: name,
      employeeFullName: employee.fullName,
      employeePreferredName: employee.preferredName,
      employeeStatus: employee.status,
      payTypeId: null,
      payTypeName: null,
      payTypeCode: null,
      compensationEffectiveFrom: null,
      ...compensationMeta,
      gross: 0,
      breakdown: {},
      salaryComponentEarnings: 0,
      salaryComponentDeductions: 0,
      rejectedSickLeaveFine: null,
      payrollFines: [],
      dayDetails: [],
      healthCheck: null,
      approvedAttendanceRows: attendanceRowCount,
      draftAttendanceRows: draftCount,
      skipped: true,
      skipReason: resolveNoActiveCompensationSkipReason(attendanceRowCount),
    };
  }

  if (monthPackages.length === 0) {
    return {
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: name,
      employeeFullName: employee.fullName,
      employeePreferredName: employee.preferredName,
      employeeStatus: employee.status,
      payTypeId: null,
      payTypeName: null,
      payTypeCode: null,
      compensationEffectiveFrom: null,
      ...compensationMeta,
      gross: 0,
      breakdown: {},
      salaryComponentEarnings: 0,
      salaryComponentDeductions: 0,
      rejectedSickLeaveFine: null,
      payrollFines: [],
      dayDetails: [],
      healthCheck: null,
      approvedAttendanceRows: attendanceRowCount,
      draftAttendanceRows: draftCount,
      skipped: true,
      skipReason: resolveNoActiveCompensationSkipReason(attendanceRowCount),
    };
  }

  let config: PayTypeConfig;
  try {
    config = parsePayTypeConfig(primaryPackage.payType.config);
  } catch {
    return {
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: name,
      employeeFullName: employee.fullName,
      employeePreferredName: employee.preferredName,
      employeeStatus: employee.status,
      payTypeId: primaryPackage.payTypeId,
      payTypeName: primaryPackage.payType.name,
      payTypeCode: primaryPackage.payType.code,
      compensationEffectiveFrom: formatCompensationEffectiveLabel(monthPackages, month),
      ...compensationMeta,
      gross: 0,
      breakdown: {},
      salaryComponentEarnings: 0,
      salaryComponentDeductions: 0,
      rejectedSickLeaveFine: null,
      payrollFines: [],
      dayDetails: [],
      healthCheck: null,
      approvedAttendanceRows: attendanceRowCount,
      draftAttendanceRows: draftCount,
      skipped: true,
      skipReason: 'Invalid pay type configuration',
    };
  }

  const usesDateWiseCompensation = hasMultipleCompensationPackagesInMonth(monthPackages, month);
  const resolveLineContext = usesDateWiseCompensation
    ? buildLinePayContextResolver({
        packages: monthPackages,
        allowancesByPackageId,
        month,
      })
    : undefined;

  const primaryAllowances = allowancesByPackageId.get(primaryPackage.id) ?? [];
  const compensationInput = buildCompensationInputFromAllowances(
    primaryPackage,
    primaryAllowances,
    month,
    resolveExcludedWeekdays(config)
  );

  const annotatedLines = annotateLinesForWeeklyOffPay(lines, config, resolveLineContext);

  const result = calculatePayLine({
    month,
    config,
    compensation: compensationInput,
    lines: annotatedLines,
    resolveLineContext,
  });
  onCalculated?.({
    month,
    config,
    lines: annotatedLines,
    lineContext: resolveLineContext ?? (() => ({ compensation: compensationInput, config })),
    result,
  });

  const healthCheck = usesDateWiseCompensation
    ? evaluateTimelinePayHealthCheck({
        month,
        primaryConfig: config,
        packages: monthPackages.map((pkg) => {
          const pkgConfig = parsePayTypeConfig(pkg.payType.config);
          return {
            packageId: pkg.id,
            config: pkgConfig,
            compensation: buildCompensationInputFromAllowances(
              pkg,
              allowancesByPackageId.get(pkg.id) ?? [],
              month,
              resolveExcludedWeekdays(pkgConfig)
            ),
            fixedMonthlyProrationFactor: fixedMonthlyProrationFactor(
              monthPackages,
              pkg.id,
              month,
              resolveExcludedWeekdays(pkgConfig)
            ),
          };
        }),
        result,
        lines: annotatedLines,
        resolvePackageId: (line) =>
          resolveCompensationPackageForDate(monthPackages, line.workDate)?.id ?? '',
      })
    : evaluatePayHealthCheck({
        month,
        config,
        compensation: compensationInput,
        result,
        lines: annotatedLines,
      });

  let salaryComponentEarnings = 0;
  let salaryComponentDeductions = 0;
  if (usesDateWiseCompensation) {
    for (const pkg of monthPackages) {
      const pkgConfig = parsePayTypeConfig(pkg.payType.config);
      const excludedWeekdays = resolveExcludedWeekdays(pkgConfig);
      const prorationFactor = fixedMonthlyProrationFactor(
        monthPackages,
        pkg.id,
        month,
        excludedWeekdays
      );
      const pkgCompensation = compensationWithProratedFixedMonthly(
        buildCompensationInputFromAllowances(
          pkg,
          allowancesByPackageId.get(pkg.id) ?? [],
          month,
          excludedWeekdays
        ),
        prorationFactor
      );
      const pkgLines = annotatedLines.filter(
        (line) => resolveCompensationPackageForDate(monthPackages, line.workDate)?.id === pkg.id
      );
      const pkgDayRows = result.days.filter((day) =>
        pkgLines.some((line) => line.workDate === day.date)
      );
      const totals = resolveSalaryComponentDisplayTotals({
        compensation: pkgCompensation,
        lines: pkgLines,
        month,
        excludedWeekdays,
        dayRows: pkgDayRows,
        config: pkgConfig,
      });
      salaryComponentEarnings += totals.earnings;
      salaryComponentDeductions += totals.deductions;
    }
    salaryComponentEarnings = roundMoney(salaryComponentEarnings);
    salaryComponentDeductions = roundMoney(salaryComponentDeductions);
  } else {
    const totals = resolveSalaryComponentDisplayTotals({
      compensation: compensationInput,
      lines: annotatedLines,
      month,
      excludedWeekdays: resolveExcludedWeekdays(config),
      dayRows: result.days,
      config,
    });
    salaryComponentEarnings = totals.earnings;
    salaryComponentDeductions = totals.deductions;
  }

  const rejectedSickLeaveFine = sumRejectedSickLeaveFine({
    month,
    cuts: sickLeaveCuts,
    monthPackages,
    allowancesByPackageId,
  });
  const payableFines = payrollFines.filter((fine) => fine.amount > 0);
  const applied = applyExtraPayrollDeductions({
    gross: result.gross,
    salaryComponentDeductions,
    sickFineAmount: rejectedSickLeaveFine?.amount ?? 0,
    payrollFineAmount: sumPayrollFineAmount(payableFines),
  });

  return {
    employeeId: employee.id,
    employeeCode: employee.employeeCode,
    employeeName: name,
    employeeFullName: employee.fullName,
    employeePreferredName: employee.preferredName,
    employeeStatus: employee.status,
    payTypeId: primaryPackage.payTypeId,
    payTypeName: primaryPackage.payType.name,
    payTypeCode: primaryPackage.payType.code,
    compensationEffectiveFrom: formatCompensationEffectiveLabel(monthPackages, month),
    ...compensationMeta,
    gross: applied.gross,
    breakdown: result.breakdown,
    salaryComponentEarnings,
    salaryComponentDeductions: applied.salaryComponentDeductions,
    rejectedSickLeaveFine,
    payrollFines: payableFines,
    payBeforeFines: roundMoney(result.gross - (rejectedSickLeaveFine?.amount ?? 0)),
    dayDetails: result.days,
    healthCheck,
    approvedAttendanceRows: attendanceRowCount,
    draftAttendanceRows: draftCount,
    skipped: false,
    skipReason: null,
  };
}

async function fetchCompensationPackagesForEmployee(
  companyId: string,
  employeeId: string,
  month: string
): Promise<CompensationWithPayType[]> {
  const { start: monthStart } = monthBounds(month);
  const monthEnd = monthEndDate(month);

  const rows = await prisma.employeeCompensation.findMany({
    where: { companyId, employeeId },
    include: compensationInclude,
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
  });

  return rows.filter((row) =>
    compensationOverlapsMonth(row.effectiveFrom, row.effectiveTo, monthStart, monthEnd)
  );
}

async function fetchRejectedSickLeaveCuts(
  companyId: string,
  month: string,
  employeeIds?: string[]
): Promise<Map<string, RejectedSickLeaveCut[]>> {
  const { start } = monthBounds(month);
  const monthEnd = monthEndDate(month);
  const requests = await prisma.leaveRequest.findMany({
    where: {
      companyId,
      status: 'REJECTED',
      rejectedSalaryDeductionDays: { gt: 0 },
      startDate: { gte: start, lte: monthEnd },
      ...(employeeIds?.length ? { employeeId: { in: employeeIds } } : {}),
      OR: [
        { leaveTypeRef: { code: { equals: 'SICK', mode: 'insensitive' } } },
        { leaveTypeId: null, leaveType: 'SICK' },
      ],
    },
    select: {
      employeeId: true,
      startDate: true,
      rejectedSalaryDeductionDays: true,
    },
  });

  const byEmployee = new Map<string, RejectedSickLeaveCut[]>();
  for (const request of requests) {
    const days = request.rejectedSalaryDeductionDays ?? 0;
    if (days <= 0) continue;
    const list = byEmployee.get(request.employeeId) ?? [];
    list.push({ days, startDateYmd: request.startDate.toISOString().slice(0, 10) });
    byEmployee.set(request.employeeId, list);
  }
  return byEmployee;
}

async function fetchApprovedPayrollFines(
  companyId: string,
  month: string,
  employeeIds?: string[]
): Promise<Map<string, PayrollFineDeduction[]>> {
  const { start } = monthBounds(month);
  const monthEnd = monthEndDate(month);
  const employeeFilter = employeeIds ? { employeeId: { in: employeeIds } } : {};
  const [installments, legacyRows] = await Promise.all([
    prisma.employeeFineInstallment.findMany({
      where: {
        companyId,
        payrollMonth: month,
        fine: { status: 'APPROVED', ...employeeFilter },
      },
      select: {
        fineId: true,
        amount: true,
        sequence: true,
        fine: {
          select: {
            employeeId: true,
            description: true,
            _count: { select: { installments: true } },
          },
        },
      },
      orderBy: [{ sequence: 'asc' }, { fineId: 'asc' }],
    }),
    prisma.employeeFine.findMany({
      where: {
        companyId,
        status: 'APPROVED',
        fineDate: { gte: start, lte: monthEnd },
        installments: { none: {} },
        ...employeeFilter,
      },
      select: { id: true, employeeId: true, description: true, amount: true },
      orderBy: [{ fineDate: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);
  const byEmployee = new Map<string, PayrollFineDeduction[]>();
  for (const row of installments) {
    const amount = roundMoney(Number(row.amount));
    if (amount <= 0) continue;
    const list = byEmployee.get(row.fine.employeeId) ?? [];
    list.push({
      id: row.fineId,
      description: payrollInstallmentDescription(row.fine.description, row.sequence, row.fine._count.installments),
      amount,
    });
    byEmployee.set(row.fine.employeeId, list);
  }
  for (const row of legacyRows) {
    const amount = roundMoney(Number(row.amount));
    if (amount <= 0) continue;
    const list = byEmployee.get(row.employeeId) ?? [];
    list.push({ id: row.id, description: row.description, amount });
    byEmployee.set(row.employeeId, list);
  }
  return byEmployee;
}

export async function buildEmployeePayPreview(
  companyId: string,
  employeeId: string,
  month: string,
  /** Gets the calculation behind the row, before fines. Not called when the employee is skipped. */
  onCalculated?: (calculation: PayMonthCalculation) => void
): Promise<EmployeePayPreviewRow | null> {
  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, companyId },
    select: {
      id: true,
      employeeCode: true,
      fullName: true,
      preferredName: true,
      employmentType: true,
      status: true,
      profileExtension: true,
    },
  });
  if (!employee) return null;

  const { start, end } = monthBounds(month);

  const packages = await fetchCompensationPackagesForEmployee(companyId, employeeId, month);
  const packageIds = packages.map((pkg) => pkg.id);
  const [attendance, allowancesByPackageId, visaPeriodRows, sickLeaveCuts, payrollFines] = await Promise.all([
    prisma.attendanceEntry.findMany({
      where: { companyId, employeeId, workDate: { gte: start, lt: end } },
      select: attendanceSelect,
    }),
    fetchAllowancesForCompensationPackageIds(companyId, packageIds, month),
    prisma.visaPeriod.findMany({
      where: { companyId, employeeId },
      select: visaPeriodSponsorSelect,
    }),
    fetchRejectedSickLeaveCuts(companyId, month, [employeeId]),
    fetchApprovedPayrollFines(companyId, month, [employeeId]),
  ]);
  const visaPeriods = visaPeriodRows.map(({ employeeId: _employeeId, ...period }) => period);

  const monthPackages = listCompensationPackagesOverlappingMonth(
    packages.filter((pkg) => pkg.payType.isActive),
    month
  );
  const primaryPackage =
    resolveCompensationPackageForDate(monthPackages, ymdFromMonthEnd(month)) ??
    monthPackages[monthPackages.length - 1];

  const lines = await buildMergedPayLinesForEmployee(
    companyId,
    employeeId,
    month,
    attendance,
    primaryPackage?.payTypeId ?? null,
    employeeHolidayProfileFromEmployee(employee),
    primaryPackage ? parsePayTypeConfig(primaryPackage.payType.config).mode : null
  );

  return computeEmployeePayPreviewRow(
    employee,
    month,
    packages,
    attendance.length,
    lines,
    allowancesByPackageId,
    visaPeriods,
    sickLeaveCuts.get(employeeId) ?? [],
    payrollFines.get(employeeId) ?? [],
    onCalculated
  );
}

export async function buildPayrollPreview(
  companyId: string,
  month: string,
  employeeId?: string | null
) {
  if (employeeId) {
    const row = await buildEmployeePayPreview(companyId, employeeId, month);
    if (!row) throw new Error('Employee not found');
    return { month, employees: [row] };
  }

  const { start, end } = monthBounds(month);
  const monthEnd = monthEndDate(month);

  const [compensationRows, attendanceRows] = await Promise.all([
    prisma.employeeCompensation.findMany({
      where: {
        companyId,
        effectiveFrom: { lte: monthEnd },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }],
      },
      include: {
        payType: { select: { id: true, name: true, code: true, config: true, isActive: true } },
        visaPeriod: { select: { sponsorType: true } },
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            preferredName: true,
            employmentType: true,
            status: true,
            profileExtension: true,
          },
        },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.attendanceEntry.findMany({
      where: {
        companyId,
        workDate: { gte: start, lt: end },
      },
      select: { ...attendanceSelect, employeeId: true },
    }),
  ]);

  const compensationByEmployee = new Map<string, (typeof compensationRows)[number][]>();
  for (const row of compensationRows) {
    const list = compensationByEmployee.get(row.employeeId) ?? [];
    list.push(row);
    compensationByEmployee.set(row.employeeId, list);
  }

  const attendanceByEmployee = new Map<string, AttendanceRow[]>();
  for (const row of attendanceRows) {
    const { employeeId: attendanceEmployeeId, ...attendance } = row;
    const list = attendanceByEmployee.get(attendanceEmployeeId) ?? [];
    list.push(attendance);
    attendanceByEmployee.set(attendanceEmployeeId, list);
  }

  const previewEmployeeIds = new Set<string>(compensationByEmployee.keys());
  for (const [employeeId, rows] of attendanceByEmployee) {
    if (rows.length > 0) previewEmployeeIds.add(employeeId);
  }

  if (previewEmployeeIds.size === 0) {
    return { month, employees: [] };
  }

  const employeeById = new Map<string, PayPreviewEmployeeSource>();
  for (const [employeeId, employeePackages] of compensationByEmployee) {
    employeeById.set(employeeId, employeePackages[0].employee);
  }

  const missingEmployeeIds = [...previewEmployeeIds].filter((id) => !employeeById.has(id));
  if (missingEmployeeIds.length > 0) {
    const extraEmployees = await prisma.employee.findMany({
      where: { companyId, id: { in: missingEmployeeIds } },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        preferredName: true,
        employmentType: true,
        status: true,
        profileExtension: true,
      },
    });
    for (const employee of extraEmployees) {
      employeeById.set(employee.id, employee);
    }
  }

  const allPackageIds = compensationRows.map((row) => row.id);
  const [allowancesByPackageId, visaPeriodRows, sickLeaveCuts, payrollFines] = await Promise.all([
    fetchAllowancesForCompensationPackageIds(companyId, allPackageIds, month),
    prisma.visaPeriod.findMany({
      where: { companyId, employeeId: { in: [...previewEmployeeIds] } },
      select: visaPeriodSponsorSelect,
    }),
    fetchRejectedSickLeaveCuts(companyId, month, [...previewEmployeeIds]),
    fetchApprovedPayrollFines(companyId, month, [...previewEmployeeIds]),
  ]);

  const visaPeriodsByEmployee = new Map<string, VisaPeriodSponsorSource[]>();
  for (const row of visaPeriodRows) {
    const { employeeId: visaEmployeeId, ...period } = row;
    const list = visaPeriodsByEmployee.get(visaEmployeeId) ?? [];
    list.push(period);
    visaPeriodsByEmployee.set(visaEmployeeId, list);
  }

  const rows: EmployeePayPreviewRow[] = [];
  for (const employeeId of previewEmployeeIds) {
    const employee = employeeById.get(employeeId);
    if (!employee) continue;

    const employeePackages = compensationByEmployee.get(employeeId) ?? [];
    const monthPackages = listCompensationPackagesOverlappingMonth(
      employeePackages.filter((pkg) => pkg.payType.isActive),
      month
    );
    const primaryPackage =
      resolveCompensationPackageForDate(monthPackages, ymdFromMonthEnd(month)) ??
      monthPackages[monthPackages.length - 1];
    const rawAttendance = attendanceByEmployee.get(employeeId) ?? [];
    const lines = await buildMergedPayLinesForEmployee(
      companyId,
      employeeId,
      month,
      rawAttendance,
      primaryPackage?.payTypeId ?? null,
      employeeHolidayProfileFromEmployee(employee),
      primaryPackage ? parsePayTypeConfig(primaryPackage.payType.config).mode : null
    );
    rows.push(
      computeEmployeePayPreviewRow(
        employee,
        month,
        employeePackages,
        rawAttendance.length,
        lines,
        allowancesByPackageId,
        visaPeriodsByEmployee.get(employeeId) ?? [],
        sickLeaveCuts.get(employeeId) ?? [],
        payrollFines.get(employeeId) ?? []
      )
    );
  }

  rows.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  return { month, employees: rows };
}
