import { workedOnJobsWhere, workedTime } from '@/lib/hr/jobAttendance';
import { workmanshipReport } from '@/lib/jobs/jobReports';
import { attendanceNotEntered, buildJobWorkmanship, workmanshipJobIds, type RowPay, type WorkmanshipRow } from '@/lib/jobs/jobWorkmanship';

const row = (id: string, employeeId: string, workDate: string, patch: Partial<WorkmanshipRow> = {}): WorkmanshipRow => ({
  id, employeeId, name: 'Same Name', code: `E-${employeeId}`, workDate, jobId: 'p', jobNumber: 'J26/1', minutes: 480, overtimeMinutes: 0, ...patch,
});
const paid = (amount: number): RowPay => ({ amount, estimated: false, note: null });
const range = { from: '', to: '' };
const head = { companyName: 'Company', jobNumber: 'J26/1', currencyCode: 'USD' };

describe('job workmanship', () => {
  const rows = [row('1', 'a', '2026-06-02', { overtimeMinutes: 60, minutes: 540 }), row('2', 'a', '2026-06-01'), row('3', 'b', '2026-06-01')];

  it('groups by employee id, not by name', () => {
    const data = buildJobWorkmanship(rows, null);
    expect(data.employees.map((item) => [item.employeeId, item.dayCount, item.firstDay, item.lastDay, item.minutes, item.overtimeMinutes])).toEqual([
      ['a', 2, '2026-06-01', '2026-06-02', 1020, 60],
      ['b', 1, '2026-06-01', '2026-06-01', 480, 0],
    ]);
    expect(data.totals).toEqual({ employees: 2, minutes: 1500, overtimeMinutes: 60 });
  });

  it('has nothing about salary without the permission, on screen or in the file', () => {
    const data = buildJobWorkmanship(rows, null);
    expect(JSON.stringify({ ...data, showSalary: null })).not.toMatch(/salary":[^n]|estimated|without/i);
    expect(JSON.stringify(workmanshipReport(head, data, range))).not.toMatch(/salary|USD/i);
    for (const table of workmanshipReport(head, data, range).tables) {
      for (const cells of [...table.rows, ...(table.footer ?? [])]) expect(cells).toHaveLength(table.columns.length);
    }
  });

  it('shows an unknown salary as unknown, not as zero, and says how many are left out', () => {
    const data = buildJobWorkmanship(rows, new Map<string, RowPay>([['1', paid(50)], ['2', { problem: 'error' }], ['3', { problem: 'not_set' }]]));
    expect(data.employees[0]).toMatchObject({ salary: 50, entriesWithoutSalary: 1, salaryProblem: 'error' });
    expect(data.employees[1]).toMatchObject({ salary: null, salaryProblem: 'not_set' });
    expect(data.totals).toMatchObject({ salary: 50, employeesWithoutSalary: 2 });
    const report = workmanshipReport(head, data, range);
    expect(report.tables[0].rows[1].at(-1)).toBe('Salary not set');
    expect(report.tables[0].footer?.[0].at(-1)).toBe(50);
    expect(report.tables[0].note).toMatch('2 employees have days without a known salary');
    for (const table of report.tables) for (const cells of [...table.rows, ...(table.footer ?? [])]) expect(cells).toHaveLength(table.columns.length);
  });

  it('counts a day with two jobs as one day', () => {
    const data = buildJobWorkmanship([row('1', 'a', '2026-06-01', { minutes: 300 }), row('2', 'a', '2026-06-01', { minutes: 180, jobNumber: 'J26/1-V1' })], null);
    expect(data.employees[0]).toMatchObject({ dayCount: 1, minutes: 480 });
    expect(data.employees[0].days).toHaveLength(2);
  });

  it('lists scheduled people only for the days without any attendance', () => {
    const person = { employeeId: 'a', name: 'A', code: '1' };
    const scheduled = ['2026-06-03', '2026-06-01', '2026-06-01', '2026-06-02'].map((workDate) => ({ ...person, workDate }));
    expect(attendanceNotEntered(scheduled, [{ employeeId: 'a', workDate: '2026-06-02' }, { employeeId: 'b', workDate: '2026-06-01' }])).toEqual([
      { ...person, dates: ['2026-06-01', '2026-06-03'] },
    ]);
  });

  it('counts a parent with its variations, and refuses a job outside the family', () => {
    expect(workmanshipJobIds(['p', 'v1', 'v2'], [])).toEqual(['p', 'v1', 'v2']);
    expect(workmanshipJobIds(['p', 'v1', 'v2'], ['v1'])).toEqual(['v1']);
    expect(workmanshipJobIds(['p', 'v1'], ['v1', 'other'])).toBeNull();
    expect(workmanshipJobIds(['v1'], ['p'])).toBeNull();
  });

  it('counts hours as payroll does, overtime above the basic hours', () => {
    const empty = { checkInAt: null, checkOutAt: null, breakStartAt: null, breakEndAt: null, overtimeMinutes: 0 };
    expect(workedTime({ ...empty, status: 'PRESENT', basicHours: 8 })).toEqual({ minutes: 480, overtimeMinutes: 0 });
    expect(workedTime({ ...empty, status: 'PRESENT', basicHours: 8, checkInAt: new Date('2026-06-01T04:00:00Z'), checkOutAt: new Date('2026-06-01T13:30:00Z') }))
      .toEqual({ minutes: 570, overtimeMinutes: 90 });
    expect(workedTime({ ...empty, status: 'ABSENT', basicHours: 8 })).toEqual({ minutes: 0, overtimeMinutes: 0 });
  });

  it('asks only for attendance at work in the company', () => {
    expect(workedOnJobsWhere('c', ['p'])).toMatchObject({ companyId: 'c', status: { notIn: ['ABSENT', 'LEAVE'] } });
  });
});
