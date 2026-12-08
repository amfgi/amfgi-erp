import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';

export const EARLIER_OR_TODAY_MESSAGE = 'Choose today or an earlier date.';
export const THROUGH_TOMORROW_MESSAGE = 'Choose today, an earlier date, or tomorrow.';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** First ten characters when they are a calendar day. Other strings are left for the caller. */
export function calendarDay(value: string): string | null {
  const day = value.trim().slice(0, 10);
  return DAY.test(day) ? day : null;
}

export function addCalendarDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function dubaiTomorrowYmd(now = new Date()): string {
  return addCalendarDays(dubaiTodayYmd(now), 1);
}

/** A message when the calendar day is after latestDay. Missing or non-day values are not this rule's problem. */
export function documentDateProblem(value: string | null | undefined, latestDay: string, message: string): string | null {
  if (!value) return null;
  const day = calendarDay(value);
  if (!day || day <= latestDay) return null;
  return message;
}
