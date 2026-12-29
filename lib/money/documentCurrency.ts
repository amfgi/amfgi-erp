import { FALLBACK_CURRENCY, currencyDecimals, findCurrency } from '@/lib/money/currencies';

/**
 * The currency a proforma, invoice, LPO or goods receipt is written in, and the rate its user typed:
 * 1 `base` = `rate` `code`, such as 1 AED = 0.2723 USD. `base` is the company's default currency, the one stock and accounts are kept in.
 * A document without one is in the default currency.
 */
export type DocumentCurrency = { code: string; rate: string; base: string };

/** What a document without a currency is in. */
export const AED_DOCUMENT: DocumentCurrency = { code: FALLBACK_CURRENCY, rate: '1', base: FALLBACK_CURRENCY };

export const RATE_DECIMALS = 10;

/** The rate as a number, or null when it is not one a document can use. */
export function readRate(value: string | number | null | undefined): number | null {
  const text = String(value ?? '').replace(/,/g, '').trim();
  if (!new RegExp(`^\\d{1,9}(\\.\\d{1,${RATE_DECIMALS}})?$`).test(text)) return null;
  const rate = Number(text);
  return rate > 0 ? rate : null;
}

/** Checks a saved or sent currency. Undefined for a document in AED with no other default, as documents were before. */
export function cleanDocumentCurrency(value: unknown): DocumentCurrency | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const code = findCurrency(typeof record.code === 'string' ? record.code : '')?.code;
  const base = findCurrency(typeof record.base === 'string' ? record.base : '')?.code;
  if (!code || !base) return undefined;
  if (code === base) return code === FALLBACK_CURRENCY ? undefined : { code, rate: '1', base };
  return { code, rate: String(record.rate ?? '').trim().slice(0, 24), base };
}

/** What a new document in the default currency carries. */
export function defaultDocumentCurrency(base: string): DocumentCurrency | undefined {
  return cleanDocumentCurrency({ code: base, rate: '1', base });
}

type WithCurrency = { currency?: DocumentCurrency };

export function documentCode(document: WithCurrency): string {
  return document.currency?.code ?? FALLBACK_CURRENCY;
}

export function documentDecimals(document: WithCurrency): number {
  return currencyDecimals(documentCode(document));
}

export function isForeign(currency: DocumentCurrency | undefined): currency is DocumentCurrency {
  return Boolean(currency && currency.code !== currency.base);
}

/** The rate amounts are worked out with: 1 in the default currency, null while a foreign one has no rate yet. */
export function documentRate(document: WithCurrency): number | null {
  return isForeign(document.currency) ? readRate(document.currency.rate) : 1;
}

/** 100.49999999999999 is a rounding slip of 100.5, so it goes up as 100.5 does. */
function roundHalfUp(value: number): number {
  return Math.round(Number(value.toPrecision(15)));
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return roundHalfUp(value * factor) / factor;
}

/** A default currency price in the document's currency, as text for its price box. Blank while there is no rate. */
export function priceInDocument(price: number, document: WithCurrency, maxDecimals?: number): string {
  const rate = documentRate(document);
  const decimals = documentDecimals(document);
  if (rate == null) return '';
  const places = Math.max(decimals, maxDecimals ?? decimals);
  const converted = round(price * rate, places);
  // A price too small for the currency is left for the user, rather than filled in as 0.00.
  if (converted <= 0) return '';
  const text = converted.toFixed(places);
  return places > decimals ? text.replace(new RegExp(`0{1,${places - decimals}}$`), '').replace(/\.$/, '') : text;
}

/** "1 AED = 0.2723 USD" */
export function rateText(currency: DocumentCurrency): string {
  return `1 ${currency.base} = ${currency.rate} ${currency.code}`;
}

/** Whole minor units (fils, cents) of a document amount in the default currency's hundredths. */
export function toBaseFils(minor: number, decimals: number, rate: number): number {
  return roundHalfUp((minor * 100) / 10 ** decimals / rate);
}

/**
 * A document's amounts in the default currency. The total is converted, so it is what the bank receives,
 * and VAT is converted too; what is left is the net amount, shared over the lines so they add up to it.
 */
export function documentInBase(input: {
  lineMinor: number[];
  vatMinor: number;
  decimals: number;
  rate: number;
}): { lineFils: number[]; subtotalFils: number; vatFils: number } {
  const subtotalMinor = input.lineMinor.reduce((sum, value) => sum + value, 0);
  const vatFils = toBaseFils(input.vatMinor, input.decimals, input.rate);
  const subtotalFils = toBaseFils(subtotalMinor + input.vatMinor, input.decimals, input.rate) - vatFils;
  // Running totals, so each line is within one fils of its own amount and the lines add up exactly.
  let soFar = 0;
  let given = 0;
  const lineFils = input.lineMinor.map((value) => {
    soFar += value;
    const upTo = subtotalMinor > 0 ? Math.round((subtotalFils * soFar) / subtotalMinor) : 0;
    const part = upTo - given;
    given = upTo;
    return part;
  });
  return { lineFils, subtotalFils, vatFils };
}

/**
 * A supplier bill in another currency, put in the default currency. Unit costs carry the small difference
 * of rounding, so quantity x unit cost adds up to exactly the converted bill.
 */
export function receiptInBase(input: {
  lines: Array<{ billQuantity: number; unitCost: number }>;
  vat: (subtotalMinor: number) => number;
  decimals: number;
  rate: number;
}): { unitCosts: number[]; taxFils: number } {
  const factor = 10 ** input.decimals;
  const subtotal = input.lines.reduce((sum, line) => sum + line.billQuantity * line.unitCost, 0);
  const subtotalMinor = roundHalfUp(subtotal * factor);
  const { subtotalFils, vatFils } = documentInBase({ lineMinor: [subtotalMinor], vatMinor: input.vat(subtotalMinor), decimals: input.decimals, rate: input.rate });
  const perUnit = subtotalFils > 0 && subtotal > 0 ? subtotalFils / 100 / subtotal : 1 / input.rate;
  return { unitCosts: input.lines.map((line) => line.unitCost * perUnit), taxFils: vatFils };
}
