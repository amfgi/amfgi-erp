/** Which attendance belongs to a job, and how long it was. Every job figure built on attendance uses this. */

import type { Prisma } from '@prisma/client';

import { basicHoursToMinutes } from '@/lib/hr/attendanceBasicHours';
import {
  resolveWorkedMinutesFromAttendance,
  type AttendanceWorkedMinutesInput,
} from '@/lib/hr/payroll/resolveWorkedMinutes';

/**
 * Attendance of these jobs: through the schedule team, or through the row's own job when it has no team.
 * A row is never read both ways, so a day cannot count for two jobs.
 */
export function onJobsWhere(companyId: string, jobIds: string[]): Prisma.AttendanceEntryWhereInput {
  return {
    companyId,
    OR: [
      { workAssignment: { is: { companyId, jobId: { in: jobIds } } } },
      { workAssignmentId: null, jobId: { in: jobIds } },
    ],
  };
}

/** Attendance of these jobs where the person was at work. */
export function workedOnJobsWhere(companyId: string, jobIds: string[]): Prisma.AttendanceEntryWhereInput {
  return { ...onJobsWhere(companyId, jobIds), status: { notIn: ['ABSENT', 'LEAVE'] } };
}

/** The job of an attendance row. The schedule team decides when there is one. */
export function attendanceJob<TeamJob, OwnJob>(row: {
  workAssignment?: { job?: TeamJob | null } | null;
  job?: OwnJob | null;
}): TeamJob | OwnJob | null {
  return (row.workAssignment ? row.workAssignment.job : row.job) ?? null;
}

/** What goes in the row's own job when attendance is saved. */
export function ownJobIdToSave(row: {
  status: string;
  workAssignmentId: string | null | undefined;
  /** Undefined when the sender says nothing about it. What is stored then stays. */
  requestedJobId: string | null | undefined;
  storedJobId: string | null | undefined;
}): string | null {
  if (row.status === 'ABSENT' || row.status === 'LEAVE' || row.workAssignmentId) return null;
  return (row.requestedJobId === undefined ? row.storedJobId : row.requestedJobId) || null;
}

/** What `workedTime` reads from an attendance row. */
export const workedTimeSelect = {
  status: true,
  basicHours: true,
  checkInAt: true,
  checkOutAt: true,
  breakStartAt: true,
  breakEndAt: true,
  overtimeMinutes: true,
} as const;

/** Worked minutes as payroll counts them, and the part above the basic hours of the day. */
export function workedTime(row: AttendanceWorkedMinutesInput): { minutes: number; overtimeMinutes: number } {
  const minutes = resolveWorkedMinutesFromAttendance(row);
  const basic = basicHoursToMinutes(row.basicHours);
  return { minutes, overtimeMinutes: basic > 0 ? Math.max(0, minutes - basic) : 0 };
}
