import type { AttendanceGridDraftRow } from '@/components/hr/AttendanceEntryGrid';
import { getMonthlyAttendanceReports } from '@/lib/hr/attendanceReports';
import {
  buildDraftFromExistingAttendanceRow,
  draftJobLink,
  sanitizeAbsentDraft,
  type AttendanceSheetEmployee,
} from '@/lib/hr/attendanceSheetModel';
import { attendanceJob, onJobsWhere, ownJobIdToSave, workedOnJobsWhere } from '@/lib/hr/jobAttendance';
import { buildEmployeePayPreview } from '@/lib/hr/payroll/buildPayPreview';
import { checkJobDeleteEligibility } from '@/lib/jobs/checkJobDeleteEligibility';
import { loadJobWorkmanship } from '@/lib/jobs/loadJobWorkmanship';
import { discoverJobsInRange } from '@/lib/reports/monthlyJobSummary';
import { PATCH } from '@/app/api/hr/attendance/[id]/route';
import { POST } from '@/app/api/hr/attendance/bulk-upsert/route';
import { prisma } from '@/lib/db/prisma';

jest.mock('@/lib/db/prisma', () => {
  const model = () => ({
    findMany: jest.fn(async () => []),
    findFirst: jest.fn(async () => null),
    findUnique: jest.fn(async () => null),
    count: jest.fn(async () => 0),
    create: jest.fn((args: unknown) => args),
    update: jest.fn((args: unknown) => args),
  });
  return {
    prisma: {
      attendanceEntry: model(), workAssignment: model(), employee: model(), company: model(), leaveType: model(),
      job: model(), transaction: model(), $transaction: jest.fn(async () => []),
    },
  };
});
jest.mock('@/lib/live-updates/server', () => ({ publishLiveUpdate: jest.fn() }));
jest.mock('@/lib/hr/seedLeaveTypes', () => ({ ensureLeaveTypesReady: jest.fn() }));
jest.mock('@/lib/hr/requireHrSession', () => ({
  requireHrSession: jest.fn(async () => ({ ok: true, companyIds: ['co'], session: { user: { id: 'u', activeCompanyId: 'co' } } })),
  resolveHrWriteCompanyId: () => 'co',
  companyIdWhere: () => ({ companyId: 'co' }),
  requirePerm: () => true,
}));
jest.mock('@/lib/hr/payroll/buildPayPreview', () => ({ buildEmployeePayPreview: jest.fn() }));

type Mocked = Record<string, Record<'findMany' | 'findFirst' | 'findUnique' | 'count' | 'create' | 'update', jest.Mock>>;
const db = prisma as unknown as Mocked;

afterEach(() => jest.clearAllMocks());

const punches = { checkInAt: '2026-06-01T04:00:00.000Z', checkOutAt: '2026-06-01T12:00:00.000Z' };

describe('saving attendance on a job outside the schedule', () => {
  const save = async (row: Record<string, unknown>, stored?: string | null) => {
    db.employee.findMany.mockResolvedValueOnce([{ id: 'e', profileExtension: null }]);
    db.attendanceEntry.findMany.mockResolvedValueOnce(
      stored === undefined ? [] : [{ id: 'row', employeeId: 'e', workflowStatus: 'APPROVED', basicHours: 8, source: 'MANUAL', jobId: stored }]
    );
    const response = await POST(
      new Request('http://localhost/api', {
        method: 'POST',
        body: JSON.stringify({ workDate: '2026-06-01', rows: [{ employeeId: 'e', status: 'PRESENT', ...punches, ...row }] }),
      })
    );
    const written = db.attendanceEntry.create.mock.calls[0]?.[0].data ?? db.attendanceEntry.update.mock.calls[0]?.[0].data;
    return { status: response.status, written };
  };

  it('keeps the job when no team has it', async () => {
    db.job.count.mockResolvedValueOnce(1);
    expect((await save({ workAssignmentId: null, jobId: 'x' })).written).toMatchObject({ workAssignmentId: null, jobId: 'x' });
    expect(db.job.count).toHaveBeenCalledWith({ where: { companyId: 'co', id: { in: ['x'] } } });
  });

  it('lets the team decide, so the row is never on two jobs', async () => {
    db.job.count.mockResolvedValueOnce(1);
    expect((await save({ workAssignmentId: 'team', jobId: 'x' }, 'y')).written).toMatchObject({ workAssignmentId: 'team', jobId: null });
  });

  it('has no job on an absent row', async () => {
    expect((await save({ status: 'ABSENT' }, 'x')).written).toMatchObject({ status: 'ABSENT', jobId: null });
  });

  it('leaves the stored job alone when the sender does not mention it, and clears it when told to', async () => {
    expect((await save({ workAssignmentId: null }, 'x')).written.jobId).toBe('x');
    jest.clearAllMocks();
    expect((await save({ workAssignmentId: null, jobId: null }, 'x')).written.jobId).toBeNull();
  });

  it('refuses a job of another company and writes nothing', async () => {
    db.job.count.mockResolvedValueOnce(0);
    expect(await save({ jobId: 'foreign' })).toEqual({ status: 422, written: undefined });
  });

  it('drops the job when one row is changed to absent or leave, and keeps it otherwise', async () => {
    const patch = async (body: Record<string, unknown>) => {
      db.attendanceEntry.update.mockClear();
      db.attendanceEntry.findFirst.mockResolvedValueOnce({
        id: 'row', companyId: 'co', workDate: new Date('2026-06-01'), status: 'PRESENT', basicHours: 8, workAssignmentId: null, jobId: 'x',
        checkInAt: null, checkOutAt: null, breakStartAt: null, breakEndAt: null, employee: { profileExtension: null }, workAssignment: null,
      });
      await PATCH(new Request('http://localhost/api', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'row' }) });
      return db.attendanceEntry.update.mock.calls[0][0].data;
    };
    expect((await patch({ status: 'ABSENT' })).jobId).toBeNull();
    expect((await patch({ status: 'LEAVE' })).jobId).toBeNull();
    expect((await patch({ status: 'PRESENT' })).jobId).toBe('x');
    expect(await patch({ remarks: 'note' })).not.toHaveProperty('jobId');
  });

  it('has one rule for every writer', () => {
    const base = { status: 'PRESENT', workAssignmentId: null, requestedJobId: undefined, storedJobId: 'x' };
    expect(ownJobIdToSave(base)).toBe('x');
    expect(ownJobIdToSave({ ...base, requestedJobId: '' })).toBeNull();
    expect(ownJobIdToSave({ ...base, requestedJobId: 'z', status: 'LEAVE' })).toBeNull();
  });
});

describe('the attendance sheet', () => {
  const employee = { id: 'e', fullName: 'E', preferredName: null, employeeCode: '1', employeeType: 'LABOUR_WORKER' } as AttendanceSheetEmployee;
  const saved = { id: 'row', workDate: '2026-06-01', status: 'PRESENT', basicHours: 8, ...punches, workAssignment: null, job: { id: 'x', jobNumber: 'J26/9', customer: { name: 'C' } } };

  it('shows the saved job again and saves it again unchanged', () => {
    const draft = buildDraftFromExistingAttendanceRow(employee, saved, []);
    expect(draft).toMatchObject({ externalJobId: 'x', jobNumber: 'J26/9', workAssignmentId: '' });
    expect(draftJobLink(draft, [{ id: 'other', jobId: 'y' }])).toEqual({ workAssignmentId: null, jobId: 'x' });
  });

  it('goes through the team when the schedule of the day has the job', () => {
    const draft = buildDraftFromExistingAttendanceRow(employee, saved, []);
    expect(draftJobLink(draft, [{ id: 'team', jobId: 'x' }])).toEqual({ workAssignmentId: 'team', jobId: null });
    expect(draftJobLink({ ...draft, workAssignmentId: 'chosen' }, [])).toEqual({ workAssignmentId: 'chosen', jobId: null });
  });

  it('has no job on an absent row', () => {
    const draft = sanitizeAbsentDraft({ ...buildDraftFromExistingAttendanceRow(employee, saved, []), status: 'ABSENT' } as AttendanceGridDraftRow);
    expect(draftJobLink(draft, [{ id: 'team', jobId: 'x' }])).toEqual({ workAssignmentId: null, jobId: null });
  });
});

describe('reading the job of attendance', () => {
  it('takes the team of a row with a team, even one without a job, and never both', () => {
    expect(attendanceJob({ workAssignment: { job: { id: 'a' } }, job: { id: 'b' } })).toEqual({ id: 'a' });
    expect(attendanceJob({ workAssignment: { job: null }, job: { id: 'b' } })).toBeNull();
    expect(attendanceJob({ workAssignment: null, job: { id: 'b' } })).toEqual({ id: 'b' });
    expect(onJobsWhere('co', ['x'])).toEqual({
      companyId: 'co',
      OR: [{ workAssignment: { is: { companyId: 'co', jobId: { in: ['x'] } } } }, { workAssignmentId: null, jobId: { in: ['x'] } }],
    });
    expect(workedOnJobsWhere('co', ['x'])).toMatchObject({ ...onJobsWhere('co', ['x']), status: { notIn: ['ABSENT', 'LEAVE'] } });
  });

  it('blocks deleting a job with such attendance', async () => {
    const none = { count: jest.fn(async () => 0) };
    const attendance = { count: jest.fn(async () => 2) };
    const fake = {
      job: { ...none, findFirst: async () => ({ id: 'x', parentJobId: null, source: 'LOCAL', jobNumber: 'J', status: 'ACTIVE' }) },
      transaction: none, dispatchEntryRevision: none, deliveryNote: none, workAssignment: none, attendanceEntry: attendance,
      quantityLogAdhocJob: none, jobCostingSnapshot: none, jobItemProgressEntry: none,
    };
    const result = await checkJobDeleteEligibility(fake as never, 'co', 'x');
    expect(attendance.count).toHaveBeenCalledWith({ where: onJobsWhere('co', ['x']) });
    expect(result).toMatchObject({ canDelete: false, links: [{ category: 'attendance', count: 2 }] });
  });

  it('finds the job for the monthly summary without a schedule', async () => {
    db.attendanceEntry.findMany.mockResolvedValueOnce([{ jobId: 'x' }]);
    expect(await discoverJobsInRange(prisma, 'co', null, null)).toEqual([{ jobId: 'x', hasStockTransactions: false, hasWorkAssignment: true }]);
  });

  it('prints the job in the attendance report', async () => {
    const job = { jobNumber: 'J26/9', site: 'Yard', projectName: 'Tank', customer: { name: 'C' } };
    db.attendanceEntry.findMany.mockResolvedValueOnce([{
      employeeId: 'e', workDate: new Date('2026-06-01'), status: 'PRESENT', leaveType: null, basicHours: 8, workflowStatus: 'APPROVED',
      checkInAt: new Date(punches.checkInAt), checkOutAt: new Date(punches.checkOutAt), breakStartAt: null, breakEndAt: null,
      overtimeMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, employee: { employeeCode: '1', fullName: 'E', preferredName: null, profileExtension: null },
      workAssignment: null, job,
    }]);
    const report = await getMonthlyAttendanceReports('co', '2026-06');
    expect(report.employees[0].entries[0]).toMatchObject({ jobNumber: 'J26/9', workLocation: 'Yard', customerName: 'C', jobProjectName: 'Tank' });
  });
});

describe('loading the workmanship of a job', () => {
  const entry = (id: string, patch: Record<string, unknown>) => ({
    id, workDate: new Date('2026-06-01'), status: 'PRESENT', basicHours: 8, breakStartAt: null, breakEndAt: null, overtimeMinutes: 0,
    checkInAt: new Date(punches.checkInAt), checkOutAt: new Date(punches.checkOutAt),
    employee: { id, fullName: id, preferredName: null, employeeCode: id }, workAssignment: null, job: null, ...patch,
  });
  const load = (showSalary: boolean) => {
    db.attendanceEntry.findMany.mockResolvedValueOnce([
      entry('own', { job: { id: 'x', jobNumber: 'J26/9' } }),
      entry('team', { workAssignment: { job: { id: 'v', jobNumber: 'J26/9-V1' } } }),
    ]);
    return loadJobWorkmanship({ companyId: 'co', jobIds: ['x', 'v'], showSalary });
  };

  it('counts both kinds of rows, and never asks payroll without the permission', async () => {
    const data = await load(false);
    expect(data.employees.map((item) => [item.employeeId, item.minutes, item.days[0].jobNumber])).toEqual([['own', 480, 'J26/9'], ['team', 480, 'J26/9-V1']]);
    expect(buildEmployeePayPreview).not.toHaveBeenCalled();
    expect(data.showSalary).toBe(false);
  });

  it('still opens when the pay of one employee fails', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    (buildEmployeePayPreview as jest.Mock).mockRejectedValueOnce(new Error('gap')).mockResolvedValueOnce({ skipped: true, payTypeId: null });
    const data = await load(true);
    expect(data.employees.map((item) => 'salaryProblem' in item && item.salaryProblem)).toEqual(['error', 'not_set']);
    expect(data.totals).toMatchObject({ minutes: 960, employeesWithoutSalary: 2 });
    log.mockRestore();
  });
});
