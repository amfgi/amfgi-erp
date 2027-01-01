import { prisma } from '@/lib/db/prisma';
import { attendanceJob, workedOnJobsWhere, workedTime, workedTimeSelect } from '@/lib/hr/jobAttendance';
import { buildEmployeePayPreview } from '@/lib/hr/payroll/buildPayPreview';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { splitDayPay, workedDayPays, type PayMonthCalculation, type WorkedDayPay } from '@/lib/hr/payroll/workedDayPay';
import { dateFromYmd } from '@/lib/hr/workDate';
import {
  attendanceNotEntered,
  buildJobWorkmanship,
  type JobWorkmanship,
  type RowPay,
  type SalaryProblem,
  type WorkmanshipRow,
} from '@/lib/jobs/jobWorkmanship';

/** Employee months worked out at the same time. Each one asks the database several things. */
const MONTHS_AT_ONCE = 4;

const personSelect = { id: true, fullName: true, preferredName: true, employeeCode: true } as const;

const ymd = (date: Date) => date.toISOString().slice(0, 10);

function person(employee: { id: string; fullName: string; preferredName: string | null; employeeCode: string }) {
  return { employeeId: employee.id, name: employee.preferredName || employee.fullName, code: employee.employeeCode };
}

async function eachWithLimit<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    })
  );
}

type MonthPay = Map<string, WorkedDayPay> | { problem: SalaryProblem };

async function employeeMonthPay(companyId: string, employeeId: string, month: string): Promise<MonthPay> {
  try {
    const calculations: PayMonthCalculation[] = [];
    const row = await buildEmployeePayPreview(companyId, employeeId, month, (calculation) => calculations.push(calculation));
    if (calculations.length > 0) return workedDayPays(calculations[0]);
    return { problem: row?.skipped && row.payTypeId === null ? 'not_set' : 'error' };
  } catch (error) {
    console.error(`[job workmanship] Pay of ${month} could not be worked out for employee ${employeeId}:`, error instanceof Error ? error.message : error);
    return { problem: 'error' };
  }
}

async function paysOfRows(companyId: string, rows: WorkmanshipRow[]): Promise<Map<string, RowPay>> {
  const pays = new Map<string, RowPay>();
  if (rows.length === 0) return pays;

  const months = [...new Set(rows.map((row) => `${row.employeeId}|${row.workDate.slice(0, 7)}`))];
  const payByMonth = new Map<string, MonthPay>();
  const [sameDays] = await Promise.all([
    // Payroll pays a day once. Another row on that day, of any job, takes its part of it.
    prisma.attendanceEntry.findMany({
      where: {
        companyId,
        employeeId: { in: [...new Set(rows.map((row) => row.employeeId))] },
        workDate: { in: [...new Set(rows.map((row) => row.workDate))].map(dateFromYmd) },
        status: { notIn: ['ABSENT', 'LEAVE'] },
      },
      orderBy: { id: 'asc' },
      select: { id: true, employeeId: true, workDate: true, ...workedTimeSelect },
    }),
    eachWithLimit(months, MONTHS_AT_ONCE, async (key) => {
      const [employeeId, month] = key.split('|');
      payByMonth.set(key, await employeeMonthPay(companyId, employeeId, month));
    }),
  ]);

  const rowsOfDay = new Map<string, Array<{ id: string; minutes: number }>>();
  for (const row of sameDays) {
    const key = `${row.employeeId}|${ymd(row.workDate)}`;
    rowsOfDay.set(key, [...(rowsOfDay.get(key) ?? []), { id: row.id, minutes: workedTime(row).minutes }]);
  }

  for (const row of rows) {
    const month = payByMonth.get(`${row.employeeId}|${row.workDate.slice(0, 7)}`);
    if (!(month instanceof Map)) {
      pays.set(row.id, month ?? { problem: 'error' });
      continue;
    }
    const day = month.get(row.workDate) ?? { amount: 0, estimated: false, note: 'Payroll counts this day as absent' };
    const shared = rowsOfDay.get(`${row.employeeId}|${row.workDate}`) ?? [];
    const at = shared.findIndex((item) => item.id === row.id);
    pays.set(row.id, at < 0 || shared.length === 1 ? day : { ...day, amount: splitDayPay(day.amount, shared.map((item) => item.minutes))[at] });
  }
  return pays;
}

async function loadNotEntered(companyId: string, jobIds: string[], range: { gte?: Date; lte?: Date }): Promise<JobWorkmanship['notEntered']> {
  const today = dateFromYmd(dubaiTodayYmd());
  const assignments = await prisma.workAssignment.findMany({
    where: {
      companyId,
      jobId: { in: jobIds },
      workSchedule: {
        status: { in: ['PUBLISHED', 'LOCKED'] },
        workDate: { ...range, lte: range.lte && range.lte < today ? range.lte : today },
      },
    },
    select: {
      workSchedule: { select: { workDate: true } },
      members: { select: { employee: { select: personSelect } } },
      teamLeader: { select: personSelect },
      driver1: { select: personSelect },
      driver2: { select: personSelect },
    },
  });
  const scheduled = assignments.flatMap((assignment) =>
    [...assignment.members.map((member) => member.employee), assignment.teamLeader, assignment.driver1, assignment.driver2]
      .filter((employee) => employee !== null)
      .map((employee) => ({ ...person(employee), workDate: ymd(assignment.workSchedule.workDate) }))
  );
  if (scheduled.length === 0) return [];
  const attendance = await prisma.attendanceEntry.findMany({
    where: {
      companyId,
      employeeId: { in: [...new Set(scheduled.map((row) => row.employeeId))] },
      workDate: { in: [...new Set(scheduled.map((row) => row.workDate))].map(dateFromYmd) },
    },
    select: { employeeId: true, workDate: true },
  });
  return attendanceNotEntered(scheduled, attendance.map((row) => ({ employeeId: row.employeeId, workDate: ymd(row.workDate) })));
}

export async function loadJobWorkmanship(params: {
  companyId: string;
  jobIds: string[];
  /** YYYY-MM-DD, empty for no limit. */
  from?: string;
  to?: string;
  /** False for a user who may not see compensation. The salary is then not worked out at all. */
  showSalary: boolean;
}): Promise<JobWorkmanship> {
  const { companyId, jobIds, from, to, showSalary } = params;
  const range = { ...(from ? { gte: dateFromYmd(from) } : {}), ...(to ? { lte: dateFromYmd(to) } : {}) };

  const [attendance, notEntered] = await Promise.all([
    prisma.attendanceEntry.findMany({
      where: { ...workedOnJobsWhere(companyId, jobIds), ...(from || to ? { workDate: range } : {}) },
      orderBy: [{ workDate: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        workDate: true,
        ...workedTimeSelect,
        employee: { select: personSelect },
        workAssignment: { select: { job: { select: { id: true, jobNumber: true } } } },
        job: { select: { id: true, jobNumber: true } },
      },
    }),
    loadNotEntered(companyId, jobIds, range),
  ]);

  const rows = attendance.flatMap((entry): WorkmanshipRow[] => {
    const job = attendanceJob(entry);
    if (!job) return [];
    return [{ id: entry.id, ...person(entry.employee), workDate: ymd(entry.workDate), jobId: job.id, jobNumber: job.jobNumber, ...workedTime(entry) }];
  });
  return buildJobWorkmanship(rows, showSalary ? await paysOfRows(companyId, rows) : null, notEntered);
}
