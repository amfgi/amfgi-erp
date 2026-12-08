import { addCalendarDays, documentDateProblem, dubaiTomorrowYmd } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';

const EARLIER = 'Choose today or an earlier date.';
const THROUGH_TOMORROW = 'Choose today, an earlier date, or tomorrow.';

describe('document date limits', () => {
  const today = '2026-12-07';
  const tomorrow = addCalendarDays(today, 1);
  const dayAfter = addCalendarDays(tomorrow, 1);

  it('adds one calendar day across a month boundary', () => {
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('lets an invoice or goods receipt use today or an earlier day, and rejects tomorrow', () => {
    expect(documentDateProblem('2026-01-02', today, EARLIER)).toBeNull();
    expect(documentDateProblem(today, today, EARLIER)).toBeNull();
    expect(documentDateProblem(tomorrow, today, EARLIER)).toBe(EARLIER);
    expect(documentDateProblem(undefined, today, EARLIER)).toBeNull();
    expect(documentDateProblem('', today, EARLIER)).toBeNull();
  });

  it('lets a dispatch use tomorrow, and rejects the day after', () => {
    expect(documentDateProblem(today, tomorrow, THROUGH_TOMORROW)).toBeNull();
    expect(documentDateProblem(tomorrow, tomorrow, THROUGH_TOMORROW)).toBeNull();
    expect(documentDateProblem(dayAfter, tomorrow, THROUGH_TOMORROW)).toBe(THROUGH_TOMORROW);
  });

  it('counts tomorrow as the next Dubai calendar day', () => {
    const justAfterDubaiMidnight = new Date('2026-12-07T20:30:00.000Z');
    expect(dubaiTodayYmd(justAfterDubaiMidnight)).toBe('2026-12-08');
    expect(dubaiTomorrowYmd(justAfterDubaiMidnight)).toBe('2026-12-09');
  });
});
