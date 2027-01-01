import { prisma } from '@/lib/db/prisma';
import {
  basicHoursForProfileExtension,
  employeeTypeFromProfileExtension,
  readEmployeeTypeSettingsFromCompanyData,
} from '@/lib/hr/employeeTypeSettings';
import { Prisma } from '@prisma/client';
import { isPaidLeaveType } from '@/lib/hr/leaveTypes';
import {
  diffMinutesAllowOvernight,
  resolveDisplayedOvertimeMinutes,
  workedMinutesFromPunches,
} from '@/lib/hr/attendanceDuration';
import { attendanceJob } from '@/lib/hr/jobAttendance';
import { attendanceReportStatusLabel } from '@/lib/hr/attendanceReportFormatting';
import type { AttendanceReportBuilderRow } from '@/lib/hr/attendanceReportBuilder';

export type AttendanceReportRow = AttendanceReportBuilderRow & {
  workLocation: string;
  jobNumber: string;
  groupLabel: string;
  leaveType: string | null;
  workedMinutes: number;
  overtimeMinutes: number;
};

export type AttendanceEmployeeReport = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  attendanceDays: number;
  presentDays: number;
  absentDays: number;
  leaveDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  halfDayDays: number;
  missingPunchDays: number;
  workedMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  entries: AttendanceReportRow[];
};

function monthBounds(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid month, expected YYYY-MM');
  const [year, monthIndex] = month.split('-').map(Number);
  const start = new Date(Date.UTC(year, monthIndex - 1, 1));
  const end = new Date(Date.UTC(year, monthIndex, 1));
  return { start, end };
}

function minutesOfDay(date: Date | null | undefined) {
  if (!date) return null;
  const parts = date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Dubai',
  });
  const [hours, minutes] = parts.split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

function isoDay(date: Date | null | undefined) {
  if (!date) return '';
  return date.toLocaleDateString('en-CA', {
    timeZone: 'Asia/Dubai',
  });
}

export function formatHoursFromMinutes(minutes: number) {
  const hours = minutes / 60;
  return Math.round(hours * 100) / 100;
}

function locationLabel(
  employeeType: string,
  workAssignment:
    | {
        locationType?: string | null;
        factoryCode?: string | null;
        factoryLabel?: string | null;
        siteNameSnapshot?: string | null;
      }
    | null
) {
  if (workAssignment?.locationType === 'FACTORY') {
    return workAssignment.factoryLabel || workAssignment.factoryCode || 'FACTORY';
  }
  if (workAssignment?.locationType === 'SITE_JOB') {
    return workAssignment.siteNameSnapshot || '';
  }
  if (workAssignment?.locationType === 'OTHER') {
    return workAssignment.siteNameSnapshot || 'OTHER';
  }
  if (employeeType === 'OFFICE_STAFF') return 'Office';
  if (employeeType === 'DRIVER') return 'Driver';
  if (employeeType === 'HYBRID_STAFF') return 'Office';
  return '';
}

export function exportStatusLabel(status: string) {
  return attendanceReportStatusLabel(status);
}

function exportWorkLocation(status: string, resolvedLocation: string) {
  const statusLabel = exportStatusLabel(status);
  if (statusLabel && !resolvedLocation) return statusLabel;
  if (status === 'ABSENT') return statusLabel;
  return resolvedLocation;
}

const attendanceReportEmployeeSelect = {
  id: true,
  employeeCode: true,
  fullName: true,
  preferredName: true,
  designation: true,
  department: true,
  employmentType: true,
  profileExtension: true,
} as const;

const attendanceReportWorkAssignmentSelect = {
  label: true,
  jobNumberSnapshot: true,
  locationType: true,
  factoryCode: true,
  factoryLabel: true,
  siteNameSnapshot: true,
  clientNameSnapshot: true,
  projectDetailsSnapshot: true,
  job: {
    select: {
      jobNumber: true,
      site: true,
      projectName: true,
      customer: {
        select: { name: true },
      },
    },
  },
} as const;

async function findMonthlyAttendanceRows(companyId: string, start: Date, end: Date) {
  const baseArgs = {
    where: { companyId, workDate: { gte: start, lt: end } },
    orderBy: [
      { employee: { fullName: 'asc' } },
      { workDate: 'asc' },
    ] as Prisma.AttendanceEntryOrderByWithRelationInput[],
  };

  try {
    return await prisma.attendanceEntry.findMany({
      ...baseArgs,
      select: {
        employeeId: true,
        workDate: true,
        status: true,
        leaveType: true,
        basicHours: true,
        workflowStatus: true,
        checkInAt: true,
        checkOutAt: true,
        breakStartAt: true,
        breakEndAt: true,
        overtimeMinutes: true,
        lateMinutes: true,
        earlyLeaveMinutes: true,
        employee: { select: attendanceReportEmployeeSelect },
        workAssignment: { select: attendanceReportWorkAssignmentSelect },
        job: { select: attendanceReportWorkAssignmentSelect.job.select },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const missingBreakColumns =
      message.includes('attendanceentry.breakstartat') ||
      message.includes('attendanceentry.breakendat') ||
      message.includes('The column `amfgi.attendanceentry.breakstartat` does not exist') ||
      message.includes('The column `amfgi.attendanceentry.breakendat` does not exist');

    if (!missingBreakColumns) throw error;

    const legacyRows = await prisma.attendanceEntry.findMany({
      ...baseArgs,
      select: {
        employeeId: true,
        workDate: true,
        status: true,
        workflowStatus: true,
        checkInAt: true,
        checkOutAt: true,
        overtimeMinutes: true,
        lateMinutes: true,
        earlyLeaveMinutes: true,
        employee: { select: attendanceReportEmployeeSelect },
        workAssignment: { select: attendanceReportWorkAssignmentSelect },
        job: { select: attendanceReportWorkAssignmentSelect.job.select },
      },
    });

    return legacyRows.map((row) => ({
      ...row,
      breakStartAt: null,
      breakEndAt: null,
    }));
  }
}

export async function getMonthlyAttendanceReports(companyId: string, month: string) {
  const { start, end } = monthBounds(month);
  const [company, rawRows] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true, hrEmployeeTypeSettings: true, printTemplates: true } }),
    findMonthlyAttendanceRows(companyId, start, end),
  ]);

  const rows = rawRows as Array<{
    employeeId: string;
    workDate: Date;
    status: string;
    leaveType: string | null;
    basicHours: { toString(): string } | number;
    workflowStatus: string;
    checkInAt: Date | null;
    checkOutAt: Date | null;
    breakStartAt?: Date | null;
    breakEndAt?: Date | null;
    overtimeMinutes: number;
    lateMinutes: number;
    earlyLeaveMinutes: number;
    employee: {
      employeeCode: string;
      fullName: string;
      preferredName: string | null;
      designation?: string | null;
      department?: string | null;
      employmentType?: string | null;
      profileExtension: unknown;
    };
    workAssignment: {
      label: string | null;
      jobNumberSnapshot: string | null;
      locationType?: string | null;
      factoryCode?: string | null;
      factoryLabel?: string | null;
      siteNameSnapshot?: string | null;
      clientNameSnapshot?: string | null;
      projectDetailsSnapshot?: string | null;
      job?: {
        jobNumber?: string | null;
        site?: string | null;
        projectName?: string | null;
        customer?: {
          name?: string | null;
        } | null;
      } | null;
    } | null;
    job: {
      jobNumber: string;
      site: string | null;
      projectName: string | null;
      customer: { name: string } | null;
    } | null;
  }>;

  const typeSettings = readEmployeeTypeSettingsFromCompanyData(company);
  const grouped = new Map<string, AttendanceEmployeeReport>();

  for (const row of rows) {
    const employeeName = row.employee.preferredName || row.employee.fullName;
    const employeeType = employeeTypeFromProfileExtension(row.employee.profileExtension);
    const snapBasic = Number(row.basicHours);
    const basicHours = Number.isFinite(snapBasic) && snapBasic > 0
      ? snapBasic
      : basicHoursForProfileExtension(row.employee.profileExtension, typeSettings);
    const breakMinutes = diffMinutesAllowOvernight(row.breakStartAt, row.breakEndAt);
    const workedMinutes = workedMinutesFromPunches({
      checkInAt: row.checkInAt,
      checkOutAt: row.checkOutAt,
      breakStartAt: row.breakStartAt,
      breakEndAt: row.breakEndAt,
    });
    const overtimeMinutes = resolveDisplayedOvertimeMinutes({
      workedMinutes,
      basicHours,
      storedOvertimeMinutes: row.overtimeMinutes,
    });
    const job = attendanceJob(row);
    const resolvedLocation =
      (row.workAssignment ? '' : job?.site) || locationLabel(employeeType, row.workAssignment);
    const siteName = row.workAssignment?.siteNameSnapshot || job?.site || '';
    const clientName = row.workAssignment?.clientNameSnapshot || job?.customer?.name || '';
    const jobNumber = row.workAssignment?.jobNumberSnapshot || job?.jobNumber || '';

    const reportRow: AttendanceReportRow = {
      workDate: isoDay(row.workDate),
      workLocation: exportWorkLocation(row.status, resolvedLocation),
      status: row.status,
      leaveType: row.leaveType ?? null,
      workflowStatus: row.workflowStatus,
      jobNumber,
      groupLabel: row.workAssignment?.label || '',
      checkInMinutes: minutesOfDay(row.checkInAt),
      checkOutMinutes: minutesOfDay(row.checkOutAt),
      breakHours: formatHoursFromMinutes(breakMinutes),
      basicHours,
      totalHours: formatHoursFromMinutes(workedMinutes),
      workedMinutes,
      overtimeHours: formatHoursFromMinutes(overtimeMinutes),
      overtimeMinutes,
      lateMinutes: row.lateMinutes,
      earlyLeaveMinutes: row.earlyLeaveMinutes,
      employeeCode: row.employee.employeeCode,
      employeeFullName: row.employee.fullName,
      employeePreferredName: row.employee.preferredName || '',
      employeeDisplayName: row.employee.preferredName || row.employee.fullName,
      employeeDesignation: row.employee.designation || '',
      employeeDepartment: row.employee.department || '',
      employeeEmploymentType: row.employee.employmentType || '',
      assignmentGroupLabel: row.workAssignment?.label || '',
      assignmentLocationType: row.workAssignment?.locationType || '',
      assignmentFactoryLabel: row.workAssignment?.factoryLabel || row.workAssignment?.factoryCode || '',
      assignmentSiteName: siteName,
      assignmentClientName: clientName,
      assignmentProjectDetails: row.workAssignment?.projectDetailsSnapshot || '',
      jobSiteName: job?.site || '',
      jobProjectName: job?.projectName || '',
      customerName: job?.customer?.name || clientName,
    };

    const current = grouped.get(row.employeeId) ?? {
      employeeId: row.employeeId,
      employeeCode: row.employee.employeeCode,
      employeeName,
      attendanceDays: 0,
      presentDays: 0,
      absentDays: 0,
      leaveDays: 0,
      paidLeaveDays: 0,
      unpaidLeaveDays: 0,
      halfDayDays: 0,
      missingPunchDays: 0,
      workedMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      entries: [],
    };

    current.attendanceDays += 1;
    if (row.status === 'PRESENT') current.presentDays += 1;
    if (row.status === 'ABSENT') current.absentDays += 1;
    if (row.status === 'LEAVE') {
      current.leaveDays += 1;
      if (isPaidLeaveType(row.leaveType as 'ANNUAL' | 'SICK' | 'EMERGENCY' | 'ONE_DAY')) {
        current.paidLeaveDays += 1;
      } else {
        current.unpaidLeaveDays += 1;
      }
    }
    if (row.status === 'HALF_DAY') current.halfDayDays += 1;
    if (row.status === 'MISSING_PUNCH') current.missingPunchDays += 1;
    current.workedMinutes += workedMinutes;
    current.overtimeMinutes += overtimeMinutes;
    current.lateMinutes += row.lateMinutes;
    current.earlyLeaveMinutes += row.earlyLeaveMinutes;
    current.entries.push(reportRow);
    grouped.set(row.employeeId, current);
  }

  return {
    companyName: company?.name || 'Company',
    month,
    employees: [...grouped.values()],
  };
}
