import { pickedUnitPrice } from '@/lib/sales/proformaDocument';

describe('pickedUnitPrice', () => {
  it('fills an empty price from the sale price', () => {
    expect(pickedUnitPrice('', undefined, 12.5)).toBe('12.50');
  });

  it('keeps a price the user typed', () => {
    expect(pickedUnitPrice('99', undefined, 12.5)).toBe('99');
    expect(pickedUnitPrice('99', '12.50', 20)).toBe('99');
  });

  it('follows the new material when an earlier pick filled the price', () => {
    expect(pickedUnitPrice('12.50', '12.50', 20)).toBe('20.00');
    expect(pickedUnitPrice('12.50', '12.50', null)).toBe('');
  });

  it('stays blank when the material has no sale price', () => {
    expect(pickedUnitPrice('', undefined, null)).toBe('');
    expect(pickedUnitPrice('', undefined, 0)).toBe('');
  });
});
