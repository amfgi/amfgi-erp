function pad2(value: number) {
  return String(value).padStart(2, '0');
}

function calendarParts(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

function partsFromDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return calendarParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

function asLocalDate(value: Date | string): Date | null {
  if (typeof value === 'string') {
    const only = partsFromDateOnly(value);
    if (only) return new Date(only.year, only.month - 1, only.day);
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function formatParts(year: number, month: number, day: number) {
  return `${pad2(day)}-${pad2(month)}-${year}`;
}

function ymdFromParts(year: number, month: number, day: number): string | null {
  const parts = calendarParts(year, month, day);
  if (!parts) return null;
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** `DD-MM-YYYY` or `YYYY-MM-DD` to `YYYY-MM-DD`. Invalid dates return null. */
export function parseDmyToYmd(value: string | null | undefined): string | null {
  if (value == null) return null;
  const text = value.trim();
  if (!text) return null;
  const iso = partsFromDateOnly(text);
  if (iso) return ymdFromParts(iso.year, iso.month, iso.day);
  const dmy = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text);
  if (!dmy) return null;
  return ymdFromParts(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
}

export function formatDate(date: Date | string | null | undefined): string {
  if (date == null || date === '') return '';
  if (typeof date === 'string') {
    const only = partsFromDateOnly(date);
    if (only) return formatParts(only.year, only.month, only.day);
  }
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return formatParts(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (date == null || date === '') return '';
  if (typeof date === 'string') {
    const only = partsFromDateOnly(date);
    if (only) return `${formatParts(only.year, only.month, only.day)} 00:00`;
  }
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return `${formatParts(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate())} ${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
}

export function formatWeekdayDate(
  date: Date | string | null | undefined,
  weekday: 'short' | 'long' = 'short'
): string {
  const formatted = formatDate(date);
  if (!formatted || date == null || date === '') return '';
  const parsed = asLocalDate(date);
  if (!parsed) return '';
  const label = parsed.toLocaleDateString('en-GB', { weekday });
  return `${label} ${formatted}`;
}

export function formatNumber(n: number, decimals = 2): string {
  return n.toFixed(decimals);
}

export function formatCurrency(amount: number, currency = 'AED'): string {
  return new Intl.NumberFormat('en-AE', { style: 'currency', currency }).format(amount);
}
