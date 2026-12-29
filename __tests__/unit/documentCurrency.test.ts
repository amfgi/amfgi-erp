import {
  cleanDocumentCurrency,
  defaultDocumentCurrency,
  documentInBase,
  priceInDocument,
  readRate,
  receiptInBase,
  toBaseFils,
} from '@/lib/money/documentCurrency';
import { documentCurrencyProblem } from '@/lib/money/companyCurrency';
import { CURRENCIES, DEFAULT_CURRENCY_CHOICES } from '@/lib/money/currencies';
import {
  emptyProformaDocument,
  emptyProformaRow,
  filsInWords,
  linesFromDocument,
  proformaTotals,
  readProformaDocument,
  syncJobPayments,
  syncProformaWords,
  withCurrency,
} from '@/lib/sales/proformaDocument';
import { amountInWords } from '@/lib/sales/quotationDocument';
import { emptyLpoDocument, emptyLpoRow, linkLpoMaterial, lpoTotals, readLpoDocument, syncLpoWords, withLpoCurrency } from '@/lib/stock/lpoDocument';

const USD = { code: 'USD', rate: '0.2723', base: 'AED' };

describe('currency list', () => {
  it('has each code once, known to the browser, and offers only 2 decimal ones as a default', () => {
    expect(new Set(CURRENCIES.map((row) => row.code)).size).toBe(CURRENCIES.length);
    for (const row of CURRENCIES) {
      expect(row.code).toMatch(/^[A-Z]{3}$/);
      expect(row.units).toBeTruthy();
      expect(row.decimals === 0 || Boolean(row.subunits)).toBe(true);
    }
    const codes = DEFAULT_CURRENCY_CHOICES.map((row) => row.code);
    expect(codes).toContain('AED');
    expect(codes).not.toContain('KWD');
    expect(codes).not.toContain('JPY');
  });
});

describe('exchange rate: 1 default currency = rate of the document currency', () => {
  it('reads only a positive rate', () => {
    expect(readRate('0.2723')).toBe(0.2723);
    expect(readRate('1,250.5')).toBe(1250.5);
    for (const bad of ['', '0', '-1', 'abc', '1e5', '0.12345678901']) expect(readRate(bad)).toBeNull();
  });

  it('divides into the default currency', () => {
    expect(toBaseFils(100_000, 2, 0.2723)).toBe(367_242);
    expect(toBaseFils(100_000, 2, 0.2722940776)).toBe(367_250);
    expect(toBaseFils(1_000_000, 3, 0.0837)).toBe(1_194_743);
    expect(toBaseFils(50_000, 0, 42.5)).toBe(117_647);
    expect(priceInDocument(100, { currency: USD })).toBe('27.23');
  });

  it('keeps lines, VAT and total adding up for any amounts', () => {
    let seed = 7;
    const next = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    for (let round = 0; round < 3000; round += 1) {
      const decimals = [0, 2, 3][next(3)];
      const rate = (next(9_999_999) + 1) / 10 ** (next(6) + 1);
      const lineMinor = Array.from({ length: next(12) + 1 }, () => next(5_000_000));
      const subtotal = lineMinor.reduce((sum, value) => sum + value, 0);
      const vatMinor = Math.round(subtotal * 0.05);
      const base = documentInBase({ lineMinor, vatMinor, decimals, rate });
      expect(base.lineFils.reduce((sum, value) => sum + value, 0)).toBe(base.subtotalFils);
      expect(base.subtotalFils + base.vatFils).toBe(toBaseFils(subtotal + vatMinor, decimals, rate));
      expect(Math.min(...base.lineFils)).toBeGreaterThanOrEqual(0);
    }
  });

  it('puts a supplier bill in the default currency so its lines add up to the converted bill', () => {
    const lines = [{ billQuantity: 3, unitCost: 33.333 }, { billQuantity: 7.5, unitCost: 1.2 }, { billQuantity: 0, unitCost: 5 }];
    const result = receiptInBase({ lines, vat: (minor) => Math.round(minor * 0.05), decimals: 2, rate: 0.2723 });
    const sum = lines.reduce((total, line, index) => total + line.billQuantity * result.unitCosts[index], 0);
    const total = toBaseFils(10_900 + 545, 2, 0.2723);
    expect(Math.round(sum * 100) + result.taxFils).toBe(total);
    expect(result.unitCosts[2]).toBeCloseTo(5 / 0.2723, 2);
  });
});

describe('saved currency', () => {
  it('leaves AED documents as they were', () => {
    expect(defaultDocumentCurrency('AED')).toBeUndefined();
    expect(cleanDocumentCurrency({ code: 'AED', base: 'AED', rate: '5' })).toBeUndefined();
    expect(cleanDocumentCurrency({ code: 'BDT', base: 'BDT', rate: '5' })).toEqual({ code: 'BDT', base: 'BDT', rate: '1' });
    expect(cleanDocumentCurrency({ code: 'ZZZ', base: 'AED', rate: '5' })).toBeUndefined();
  });

  it('says when a document cannot be saved', () => {
    expect(documentCurrencyProblem(USD, 'AED')).toBeNull();
    expect(documentCurrencyProblem(undefined, 'AED')).toBeNull();
    expect(documentCurrencyProblem({ ...USD, rate: '' }, 'AED')).toContain('exchange rate');
    expect(documentCurrencyProblem(USD, 'SAR')).toContain('SAR');
    expect(documentCurrencyProblem({ code: 'AED', rate: '1', base: 'AED' }, 'SAR')).toContain('SAR');
  });
});

describe('proforma and invoice sheet', () => {
  const sheet = () => ({
    ...emptyProformaDocument({ date: '2026-12-29' }),
    rows: [
      { ...emptyProformaRow(), description: 'Filled', quantity: '2', unitPrice: '100.00', pricedFrom: 100 },
      { ...emptyProformaRow(), description: 'Typed', quantity: '1', unitPrice: '50.00' },
    ],
  });

  it('converts filled prices, keeps typed ones, and renames its own headings', () => {
    const usd = withCurrency(sheet(), USD);
    expect(usd.rows.map((row) => row.unitPrice)).toEqual(['27.23', '50.00']);
    expect(usd.columns.map((column) => column.name)).toEqual(expect.arrayContaining(['UNIT PRICE (USD)', 'TOTAL VALUE (USD)']));
    expect(proformaTotals(usd, 500).grandFils).toBe(10_968);
    const back = withCurrency(usd, undefined);
    expect(back.rows.map((row) => row.unitPrice)).toEqual(['100.00', '50.00']);
    expect(back.columns).toEqual(sheet().columns);
    expect(back.currency).toBeUndefined();
  });

  it('keeps the currency when saved, and writes it in words', () => {
    const saved = readProformaDocument(JSON.parse(JSON.stringify(syncProformaWords(withCurrency(sheet(), USD), 500))));
    expect(saved?.currency).toEqual(USD);
    expect(saved?.amountWords).toBe('ONE HUNDRED NINE US DOLLARS AND SIXTY EIGHT CENTS ONLY');
    expect(saved?.note).toContain('USD109.68');
    expect(readProformaDocument(sheet())?.currency).toBeUndefined();
  });

  it('uses 3 decimals for KWD and none for JPY', () => {
    const kwd = withCurrency({ ...sheet(), rows: [{ ...emptyProformaRow(), description: 'A', quantity: '1', unitPrice: '1.234' }] }, { code: 'KWD', rate: '0.0837', base: 'AED' });
    expect(linesFromDocument(kwd)[0].unitPrice).toBe(1.234);
    expect(proformaTotals(kwd, 0).grandFils).toBe(1234);
    expect(withCurrency(sheet(), { code: 'JPY', rate: '42.5', base: 'AED' }).rows[0].unitPrice).toBe('4250');
  });

  it('shows a recorded payment in the sheet currency', () => {
    const payments = [{ key: 'p1', date: '2026-12-01', amountFils: 10_000 }];
    expect(syncJobPayments(withCurrency(sheet(), USD), payments).deductions[0].amount).toBe('27.23');
    expect(syncJobPayments(sheet(), payments).deductions[0].amount).toBe('100.00');
  });

  it('keeps the AED words as before', () => {
    expect(filsInWords(651_001)).toBe('SIX THOUSAND FIVE HUNDRED TEN AND ONE FILS ONLY');
    expect(amountInWords(1500)).toBe('One Thousand Five Hundred Dirhams Only.');
    expect(amountInWords(1500, 'BDT')).toBe('One Thousand Five Hundred Taka Only.');
  });
});

describe('LPO sheet', () => {
  it('fills a rate in the sheet currency and follows a change of rate', () => {
    const start = withLpoCurrency({ ...emptyLpoDocument(), rows: [{ ...emptyLpoRow(), id: 'r1', quantity: '10' }] }, USD);
    const linked = linkLpoMaterial(start, 'r1', { id: 'm1', name: 'Resin', unit: 'kg', unitPrice: '5.25' });
    expect(linked.rows[0].unitPrice).toBe('1.4296');
    expect(lpoTotals(linked, 500)).toEqual({ subtotalFils: 1430, vatFils: 72, totalFils: 1502 });
    expect(syncLpoWords(linked, 500).amountWords).toBe('Fifteen US Dollars and Two Cents Only');
    const saved = readLpoDocument(JSON.parse(JSON.stringify(linked)));
    expect(saved?.currency).toEqual(USD);
    expect(withLpoCurrency(saved!, undefined).rows[0].unitPrice).toBe('5.25');
  });
});
