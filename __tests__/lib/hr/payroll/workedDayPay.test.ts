import { calculatePayLine } from '@/lib/hr/payroll/calculatePayLine';
import { daysInMonth, isSundayYmd, roundMoney, sumMoney } from '@/lib/hr/payroll/calendar';
import type { CompensationInput, LinePayContext, PayLineInput, PayTypeConfig } from '@/lib/hr/payroll/types';
import { annotateLinesForWeeklyOffPay } from '@/lib/hr/payroll/weeklyOffPay';
import { splitDayPay, workedDayPays } from '@/lib/hr/payroll/workedDayPay';

// June 2026: 30 days, 26 without Sundays. The 7th is a Sunday.
const MONTH = '2026-06';
const day = (date: number) => `${MONTH}-${String(date).padStart(2, '0')}`;

function line(date: number, patch: Partial<PayLineInput> = {}): PayLineInput {
  return { workDate: day(date), status: 'PRESENT', leaveType: null, basicHours: 8, workedMinutes: 480, isSunday: isSundayYmd(day(date)), ...patch };
}
const absent = { status: 'ABSENT', workedMinutes: 0 };
const leave = { leaveRequestId: 'r', leaveTypeId: 't', leaveType: 'SICK', leaveTypeCode: 'SICK', leavePayPercent: 100 };

/** Every day but Sunday worked. */
function workingMonth(patch: Record<number, Partial<PayLineInput>> = {}) {
  return Array.from({ length: daysInMonth(MONTH) }, (_, index) => index + 1)
    .filter((date) => patch[date] || !isSundayYmd(day(date)))
    .map((date) => line(date, patch[date]));
}

const components = (patch: Partial<NonNullable<CompensationInput['salaryComponents']>>) => ({
  fixedEarnings: 0, fixedDeductions: 0, attendanceEarningPerDay: 0, attendanceDeductionPerDay: 0, attendanceEarningsMonthly: 0, attendanceDeductionsMonthly: 0, ...patch,
});
const pay = (patch: Partial<CompensationInput>): CompensationInput => ({ monthlyBasic: 0, monthlyAllowance: 0, dailyRate: 0, ...patch });

function run(config: PayTypeConfig, compensation: CompensationInput, rawLines: PayLineInput[], resolveLineContext?: (line: PayLineInput) => LinePayContext) {
  const lines = annotateLinesForWeeklyOffPay(rawLines, config, resolveLineContext);
  const result = calculatePayLine({ month: MONTH, config, compensation, lines, resolveLineContext });
  const pays = workedDayPays({ month: MONTH, config, lines, lineContext: resolveLineContext ?? (() => ({ compensation, config })), result });
  return { gross: result.gross, pays, total: sumMoney([...pays.values()].map((item) => item.amount)), at: (date: number) => pays.get(day(date)) };
}

const allowances = components({ fixedEarnings: 311, attendanceEarningPerDay: 197 / 26, attendanceEarningsMonthly: 197 });
const MODES: Array<[string, PayTypeConfig, CompensationInput]> = [
  ['calendar deduct', { mode: 'MONTHLY_CALENDAR_DEDUCT', excludedWeekdays: [0], deductDenominator: 'WORKING_DAYS' }, pay({ monthlyBasic: 2500, salaryComponents: allowances })],
  ['daily wage', { mode: 'DAILY_WAGE', excludedWeekdays: [0], otPercent: 90 }, pay({ dailyRate: 83.33, salaryComponents: allowances })],
  ['hourly split', { mode: 'HOURLY_SPLIT', excludedWeekdays: [0] }, pay({ monthlyBasic: 1500, salaryComponents: allowances })],
  ['fixed monthly', { mode: 'MONTHLY_FIXED', excludedWeekdays: [0] }, pay({ monthlyBasic: 3000, salaryComponents: allowances })],
  ['custom by day', { mode: 'CUSTOM', excludedWeekdays: [0], formulaScript: 'gross = sum_days(daily_rate * is_present)' }, pay({ dailyRate: 71.17, salaryComponents: allowances })],
  ['custom by month', { mode: 'CUSTOM', excludedWeekdays: [0], formulaScript: 'gross = monthly_basic' }, pay({ monthlyBasic: 2000, salaryComponents: allowances })],
];

describe('worked day pay', () => {
  it.each(MODES)('%s: a full working month adds up to the payroll gross', (_name, config, compensation) => {
    const { gross, total } = run(config, compensation, workingMonth());
    expect(total).toBeCloseTo(gross, 2);
  });

  it.each(MODES)('%s: an unfinished month is not inflated', (_name, config, compensation) => {
    const full = run(config, compensation, workingMonth());
    const part = run(config, compensation, workingMonth().slice(0, 5));
    expect(Math.abs(part.total - (full.total * 5) / 26)).toBeLessThan(0.1);
    expect(part.total).toBeLessThanOrEqual(part.gross + 0.01);
  });

  it.each(MODES)('%s: an absent day and a leave day get nothing', (_name, config, compensation) => {
    const { gross, total, at } = run(config, compensation, workingMonth({ 2: absent, 3: leave }));
    expect(at(2)).toBeUndefined();
    expect(at(3)).toEqual({ amount: 0, estimated: false, note: 'On approved leave' });
    expect(total).toBeLessThanOrEqual(gross + 0.01);
  });

  it.each(MODES)('%s: a month on annual leave can not share out more than payroll pays', (_name, config, compensation) => {
    const annual = { ...absent, leaveRequestId: 'r', leaveTypeCode: 'ANNUAL', leaveType: 'ANNUAL', leavePayPercent: 0 };
    const dates = Object.fromEntries(Array.from({ length: 21 }, (_, index) => [index + 1, annual]));
    const { gross, total } = run(config, compensation, workingMonth(dates));
    expect(total).toBeLessThanOrEqual(gross + 0.01);
  });

  it('the difference to gross with a paid leave day is that day', () => {
    const [, config, compensation] = MODES[0];
    const { gross, total } = run(config, compensation, workingMonth({ 3: leave }));
    // Basic and attendance allowance of the leave day, and its share of the fixed allowance.
    expect(roundMoney(gross - total)).toBeCloseTo((2500 + 197 + 311) / 26, 1);
  });

  it('pays overtime of a daily wage on its own day', () => {
    const { at, gross, total } = run({ mode: 'DAILY_WAGE', otPercent: 90 }, pay({ dailyRate: 90 }), [line(1, { basicHours: 9, workedMinutes: 540 }), line(2, { basicHours: 9, workedMinutes: 660 })]);
    expect(at(1)?.amount).toBe(90);
    expect(at(2)?.amount).toBe(108);
    expect(total).toBe(gross);
  });

  it('pays half hours of an hourly split by the hour', () => {
    const { at } = run(MODES[2][1], pay({ monthlyBasic: 2600 }), [line(1), line(2, { workedMinutes: 240 })]);
    expect(at(1)?.amount).toBe(100);
    expect(at(2)?.amount).toBe(50);
  });

  describe('worked paid holiday', () => {
    const holiday = { isHoliday: true, holidayPaid: true, holidayName: 'Eid' };

    it('counts only the work when payroll pays it on top of the holiday', () => {
      const [, config, compensation] = MODES[0];
      const { at } = run({ ...config, otPercent: 125 }, compensation, workingMonth({ 1: holiday }));
      expect(at(1)?.amount).toBeCloseTo((2500 / 26) * 1.25, 1);
      expect(at(1)?.note).toMatch('only the work');
    });

    it('counts the day pay when the work is not paid on top', () => {
      const { at } = run(MODES[0][1], pay({ monthlyBasic: 2600 }), workingMonth({ 1: { ...holiday, holidayPayWorkedHoursAtOt: false } }));
      expect(at(1)?.amount).toBe(100);
    });

    it('keeps the whole day of a daily wage, where only the hours above basic are paid on top', () => {
      const { at } = run({ mode: 'DAILY_WAGE', otPercent: 100 }, pay({ dailyRate: 80 }), [line(1, { ...holiday, workedMinutes: 540 })]);
      expect(at(1)?.amount).toBe(90);
    });

    it('gives nothing for a holiday that was not worked', () => {
      const { pays } = run(MODES[0][1], pay({ monthlyBasic: 2600 }), [line(1, { ...holiday, ...absent })]);
      expect(pays.size).toBe(0);
    });
  });

  describe('weekly off', () => {
    it('pays worked Sundays at overtime, without a share of the monthly amounts', () => {
      const config: PayTypeConfig = { ...MODES[3][1], payExcludedWeekdayWorkAtOt: true, otPercent: 100 };
      const { at, gross, total } = run(config, pay({ monthlyBasic: 2600, salaryComponents: components({ fixedEarnings: 260 }) }), workingMonth({ 7: {} }));
      expect(at(7)?.amount).toBeCloseTo(2600 / 30, 1);
      expect(total).toBeCloseTo(gross, 2);
    });

    it('says so when payroll pays nothing for it', () => {
      const { at } = run(MODES[0][1], pay({ monthlyBasic: 2600 }), workingMonth({ 7: {} }));
      expect(at(7)?.amount).toBe(0);
      expect(at(7)?.note).toMatch('Sunday');
    });

    it('leaves paid rest days out', () => {
      const config: PayTypeConfig = { ...MODES[0][1], weeklyOffPayRule: 'SANDWICHED' };
      const sundays = Object.fromEntries([7, 14, 21, 28].map((date) => [date, absent]));
      const { gross, total } = run(config, pay({ monthlyBasic: 3000 }), workingMonth(sundays));
      expect(gross).toBe(3000);
      expect(total).toBeCloseTo(2600, 1);
    });
  });

  it('uses the salary of its own package when it changes in the month', () => {
    const config = MODES[0][1];
    const packageOf = (id: string, basic: number, fixed: number, factor: number): LinePayContext => ({
      packageId: id, config, compensation: pay({ monthlyBasic: basic, salaryComponents: components({ fixedEarnings: fixed }) }), fixedMonthlyProrationFactor: factor,
    });
    // 1 to 14 June is 12 working days, the rest 14.
    const before = packageOf('a', 2600, 260, 12 / 26);
    const after = packageOf('b', 5200, 520, 14 / 26);
    const { at, gross, total } = run(config, after.compensation, workingMonth(), (item) => (item.workDate <= day(14) ? before : after));
    expect(at(1)?.amount).toBeCloseTo(110, 1);
    expect(at(30)?.amount).toBeCloseTo(220, 1);
    expect(total).toBeCloseTo(gross, 1);
  });

  it('marks a custom formula that is not by day as estimated', () => {
    expect(run(MODES[4][1], MODES[4][2], workingMonth()).at(1)?.estimated).toBe(false);
    expect(run(MODES[5][1], MODES[5][2], workingMonth()).at(1)?.estimated).toBe(true);
    const capped = run({ mode: 'CUSTOM', formulaScript: 'gross = min(1000, sum_days(daily_rate * is_present))' }, pay({ dailyRate: 100 }), workingMonth());
    expect(capped.total).toBe(1000);
    expect(capped.at(1)?.estimated).toBe(true);
  });

  it('takes monthly deductions by day too', () => {
    const { at } = run(MODES[0][1], pay({ monthlyBasic: 2600, salaryComponents: components({ fixedDeductions: 260 }) }), workingMonth());
    expect(at(1)?.amount).toBe(90);
  });

  it('splits a day over its rows by hours and never counts it twice', () => {
    expect(splitDayPay(100, [360, 120])).toEqual([75, 25]);
    expect(sumMoney(splitDayPay(100, [1, 1, 1]))).toBe(100);
    expect(splitDayPay(100, [0, 0])).toEqual([50, 50]);
    expect(splitDayPay(0, [60, 60])).toEqual([0, 0]);
  });
});
