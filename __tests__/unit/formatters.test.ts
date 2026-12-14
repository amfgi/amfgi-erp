import { formatDate, formatDateTime, formatWeekdayDate, parseDmyToYmd } from '@/lib/utils/formatters';

describe('formatters', () => {
  it('formats a date-only string without shifting the day', () => {
    expect(formatDate('2026-12-08')).toBe('08-12-2026');
    expect(formatDateTime('2026-12-08')).toBe('08-12-2026 00:00');
  });

  it('formats a local date and time', () => {
    const value = new Date(2026, 11, 8, 14, 35, 8);
    expect(formatDate(value)).toBe('08-12-2026');
    expect(formatDateTime(value)).toBe('08-12-2026 14:35');
  });

  it('keeps a weekday word beside the numeric date', () => {
    expect(formatWeekdayDate('2026-12-08', 'short')).toBe('Tue 08-12-2026');
  });

  it('parses a day-month-year or an iso day into YYYY-MM-DD', () => {
    expect(parseDmyToYmd('08-12-2026')).toBe('2026-12-08');
    expect(parseDmyToYmd('8-12-2026')).toBe('2026-12-08');
    expect(parseDmyToYmd('2026-12-08')).toBe('2026-12-08');
    expect(parseDmyToYmd('31-02-2026')).toBeNull();
    expect(parseDmyToYmd('')).toBeNull();
    expect(parseDmyToYmd('not-a-date')).toBeNull();
  });

  it('leaves empty and invalid values blank', () => {
    expect(formatDate('')).toBe('');
    expect(formatDate(null)).toBe('');
    expect(formatDate('not-a-date')).toBe('');
    expect(formatDateTime(undefined)).toBe('');
  });
});
