import { effectiveVatHundredths, epsilonToFils, parseVatPercent, pricedSubtotalFils, vatFils } from '@/lib/accounting/vatRate';
import { filsToDecimalString } from '@/lib/accounting/rules';

describe('company VAT rate', () => {
  it('treats a missing rate as 5 percent', () => {
    expect(effectiveVatHundredths(null)).toBe(500);
    expect(effectiveVatHundredths(undefined)).toBe(500);
    expect(effectiveVatHundredths('   ')).toBe(500);
  });

  it('parses 5.25 as exactly 525 hundredths and rejects a rate outside 0 to 100', () => {
    expect(parseVatPercent('5.25')).toEqual({ ok: true, hundredths: 525 });
    expect(parseVatPercent('0')).toEqual({ ok: true, hundredths: 0 });
    expect(parseVatPercent('100')).toEqual({ ok: true, hundredths: 10000 });
    expect(parseVatPercent('100.01').ok).toBe(false);
    expect(parseVatPercent('5.255').ok).toBe(false);
    expect(parseVatPercent('-1').ok).toBe(false);
    expect(parseVatPercent('').ok).toBe(false);
  });

  it('adds 5.00 on 100.00 at 5 percent and 5.25 at 5.25 percent', () => {
    expect(vatFils(10000, 500)).toBe(500);
    expect(vatFils(10000, 525)).toBe(525);
    expect(vatFils(10000, 0)).toBe(0);
  });

  it('rounds the receipt subtotal once, then applies VAT, so the bill fils match', () => {
    const subtotalFils = pricedSubtotalFils([60.1, 40.005]);
    const taxFils = vatFils(subtotalFils, 500);
    const billFils = subtotalFils + taxFils;
    expect(epsilonToFils(Number(filsToDecimalString(subtotalFils)))).toBe(subtotalFils);
    expect(epsilonToFils(Number(filsToDecimalString(taxFils))) + subtotalFils).toBe(billFils);
    expect(epsilonToFils(Number(filsToDecimalString(billFils)))).toBe(billFils);
  });
});
