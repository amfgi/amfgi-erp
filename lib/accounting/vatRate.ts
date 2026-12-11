import { filsToDecimalString } from '@/lib/accounting/rules';

/** 5% when the company has not saved a rate. */
export const DEFAULT_VAT_HUNDREDTHS = 500;

/** Same rounding the supplier bill uses, including the epsilon. */
export function epsilonToFils(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100);
}

export function parseVatPercent(input: string): { ok: true; hundredths: number } | { ok: false; error: string } {
  const raw = input.trim();
  if (!raw) return { ok: false, error: 'Enter the VAT percent.' };
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    return { ok: false, error: 'Use a percent with up to 2 decimal places.' };
  }
  const [whole, frac = ''] = raw.split('.');
  const hundredths = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(hundredths) || hundredths > 10000) {
    return { ok: false, error: 'VAT cannot be more than 100%.' };
  }
  return { ok: true, hundredths };
}

export function hundredthsFromDecimalString(value: string): number {
  const parsed = parseVatPercent(value);
  return parsed.ok ? parsed.hundredths : DEFAULT_VAT_HUNDREDTHS;
}

export function effectiveVatHundredths(stored: string | null | undefined): number {
  if (stored == null || stored.trim() === '') return DEFAULT_VAT_HUNDREDTHS;
  return hundredthsFromDecimalString(stored);
}

export function formatVatPercent(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const frac = hundredths % 100;
  if (frac === 0) return String(whole);
  if (frac % 10 === 0) return `${whole}.${frac / 10}`;
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

export function hundredthsToDecimalString(hundredths: number): string {
  return filsToDecimalString(hundredths);
}

/** VAT added on top of one already-rounded subtotal. Not calculated per line. */
export function vatFils(subtotalFils: number, hundredths: number): number {
  if (subtotalFils <= 0 || hundredths <= 0) return 0;
  return Math.round((subtotalFils * hundredths) / 10000);
}

export function pricedSubtotalFils(amounts: number[]): number {
  return epsilonToFils(amounts.reduce((sum, amount) => sum + (Number.isFinite(amount) ? amount : 0), 0));
}
