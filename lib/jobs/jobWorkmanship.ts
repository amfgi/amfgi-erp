/** Who worked on a job, on which days, for how long and at what salary. Pure rules, see loadJobWorkmanship for the data. */

import type { WorkedDayPay } from '@/lib/hr/payroll/workedDayPay';
import { roundMoney } from '@/lib/hr/payroll/calendar';

export type WorkmanshipPerson = { employeeId: string; name: string; code: string };

/** One attendance row on the job. */
export type WorkmanshipRow = WorkmanshipPerson & {
  id: string;
  /** YYYY-MM-DD */
  workDate: string;
  jobId: string;
  jobNumber: string;
  minutes: number;
  overtimeMinutes: number;
};

/** Why a salary is not known. */
export type SalaryProblem = 'not_set' | 'error';
export type RowPay = WorkedDayPay | { problem: SalaryProblem };

/** The salary fields are not there at all for a user who may not see compensation. */
export type WorkmanshipDay = {
  date: string;
  jobNumber: string;
  minutes: number;
  overtimeMinutes: number;
  salary?: number | null;
  salaryProblem?: SalaryProblem;
  estimated?: boolean;
  note?: string;
};

export type WorkmanshipEmployee = WorkmanshipPerson & {
  firstDay: string;
  lastDay: string;
  dayCount: number;
  minutes: number;
  overtimeMinutes: number;
  /** Null when no day has a known salary. */
  salary?: number | null;
  salaryProblem?: SalaryProblem;
  estimated?: boolean;
  /** Entries whose salary is not known and not in `salary`. */
  entriesWithoutSalary?: number;
  days: WorkmanshipDay[];
};

export type JobWorkmanship = {
  showSalary: boolean;
  employees: WorkmanshipEmployee[];
  totals: {
    employees: number;
    minutes: number;
    overtimeMinutes: number;
    salary?: number;
    /** Employees with at least one day left out of the salary. */
    employeesWithoutSalary?: number;
  };
  /** In the schedule of the job, without any attendance that day. Not counted above. */
  notEntered: Array<WorkmanshipPerson & { dates: string[] }>;
};

const byName = (a: WorkmanshipPerson, b: WorkmanshipPerson) =>
  a.name.localeCompare(b.name) || a.code.localeCompare(b.code, undefined, { numeric: true }) || a.employeeId.localeCompare(b.employeeId);

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** `pays` holds the pay of each row by its id. Without it nothing about salary is in the result. */
export function buildJobWorkmanship(
  rows: WorkmanshipRow[],
  pays: Map<string, RowPay> | null,
  notEntered: JobWorkmanship['notEntered'] = []
): JobWorkmanship {
  const byEmployee = new Map<string, WorkmanshipRow[]>();
  for (const row of rows) byEmployee.set(row.employeeId, [...(byEmployee.get(row.employeeId) ?? []), row]);

  const employees = [...byEmployee.values()].map((entries): WorkmanshipEmployee => {
    const sorted = [...entries].sort(
      (a, b) => a.workDate.localeCompare(b.workDate) || a.jobNumber.localeCompare(b.jobNumber, undefined, { numeric: true })
    );
    const days = sorted.map((row): WorkmanshipDay => {
      const day = { date: row.workDate, jobNumber: row.jobNumber, minutes: row.minutes, overtimeMinutes: row.overtimeMinutes };
      if (!pays) return day;
      const pay = pays.get(row.id) ?? { problem: 'error' as const };
      if ('problem' in pay) return { ...day, salary: null, salaryProblem: pay.problem };
      return {
        ...day,
        salary: pay.amount,
        ...(pay.estimated ? { estimated: true } : {}),
        ...(pay.note ? { note: pay.note } : {}),
      };
    });
    const unknown = days.filter((day) => day.salary === null);
    const { employeeId, name, code } = sorted[0];
    return {
      employeeId,
      name,
      code,
      firstDay: days[0].date,
      lastDay: days[days.length - 1].date,
      dayCount: new Set(days.map((day) => day.date)).size,
      minutes: sum(days.map((day) => day.minutes)),
      overtimeMinutes: sum(days.map((day) => day.overtimeMinutes)),
      ...(pays
        ? {
            salary: unknown.length === days.length ? null : roundMoney(sum(days.map((day) => day.salary ?? 0))),
            entriesWithoutSalary: unknown.length,
            ...(unknown.length > 0
              ? { salaryProblem: unknown.some((day) => day.salaryProblem === 'error') ? ('error' as const) : ('not_set' as const) }
              : {}),
            ...(days.some((day) => day.estimated) ? { estimated: true } : {}),
          }
        : {}),
      days,
    };
  });
  employees.sort(byName);

  return {
    showSalary: pays !== null,
    employees,
    totals: {
      employees: employees.length,
      minutes: sum(employees.map((employee) => employee.minutes)),
      overtimeMinutes: sum(employees.map((employee) => employee.overtimeMinutes)),
      ...(pays
        ? {
            salary: roundMoney(sum(employees.map((employee) => employee.salary ?? 0))),
            employeesWithoutSalary: employees.filter((employee) => employee.entriesWithoutSalary).length,
          }
        : {}),
    },
    notEntered: [...notEntered].sort(byName),
  };
}

/** Scheduled people without any attendance row on that day, with their dates. */
export function attendanceNotEntered(
  scheduled: Array<WorkmanshipPerson & { workDate: string }>,
  attendance: Array<{ employeeId: string; workDate: string }>
): JobWorkmanship['notEntered'] {
  const entered = new Set(attendance.map((row) => `${row.employeeId}|${row.workDate}`));
  const people = new Map<string, WorkmanshipPerson & { dates: string[] }>();
  for (const { workDate, ...person } of scheduled) {
    if (entered.has(`${person.employeeId}|${workDate}`)) continue;
    const found = people.get(person.employeeId) ?? { ...person, dates: [] };
    if (!found.dates.includes(workDate)) found.dates.push(workDate);
    people.set(person.employeeId, found);
  }
  return [...people.values()].map((person) => ({ ...person, dates: [...person.dates].sort() }));
}

/** The jobs to count: a parent job with its variations, a variation only itself. Null when a picked job is not one of them. */
export function workmanshipJobIds(familyIds: string[], requested: string[]): string[] | null {
  if (requested.length === 0) return familyIds;
  const family = new Set(familyIds);
  return requested.every((id) => family.has(id)) ? [...new Set(requested)] : null;
}

const PROBLEM_TEXT: Record<SalaryProblem, string> = { not_set: 'Salary not set', error: 'Not available' };

export function salaryProblemText(problem: SalaryProblem | undefined) {
  return PROBLEM_TEXT[problem ?? 'error'];
}

/** "2 employees have days without a salary. They are left out of the total." */
export function salaryLeftOutText(count: number | undefined) {
  if (!count) return null;
  return `${count} employee${count === 1 ? ' has' : 's have'} days without a known salary. Those days are not in the total.`;
}

export function workedHours(minutes: number) {
  return Math.round((minutes / 60) * 100) / 100;
}
