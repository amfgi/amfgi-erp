import { salePriceIn, type UnitMaterial } from '@/lib/materials/materialUnits';
import { isNonStock } from '@/lib/materials/nonStock';
import { documentCode, documentDecimals, priceInDocument, type DocumentCurrency } from '@/lib/money/documentCurrency';

type Sheet = { currency?: DocumentCurrency };

export type MinimumPriceMaterial = UnitMaterial & { name: string; stockType: string; minSalePrice?: number | null };

/** The filled-in sale price would be refused on its own invoice if the minimum were above it. */
export function minimumAboveSalePrice(input: { stockType: string; salePrice: number | null; minSalePrice: number | null }): string | null {
  if (isNonStock(input.stockType) || input.salePrice == null || input.minSalePrice == null) return null;
  return input.minSalePrice > input.salePrice ? 'Minimum sale price cannot be more than the sale price' : null;
}

/**
 * The lowest unit price a material may be sold at, in a unit of it and in the sheet's currency. It is rounded the way
 * the sale price is filled in, so a sale price at its minimum is always allowed. No unit means the base unit, as it
 * does for stock. Null when there is no limit: none is set, the material is Non-Stock, or it is not sold in that unit.
 */
export function minimumPriceIn(material: MinimumPriceMaterial, unit: string | null | undefined, sheet: Sheet): string | null {
  const minimum = Number(material.minSalePrice ?? 0);
  if (!(minimum > 0) || isNonStock(material.stockType)) return null;
  const inUnit = salePriceIn({ ...material, salePrice: minimum }, unit?.trim() || material.unit);
  return (inUnit && priceInDocument(Number(inUnit), sheet)) || null;
}

export function isBelowMinimum(price: number, minimum: string | null, sheet: Sheet): boolean {
  if (minimum === null) return false;
  const factor = 10 ** documentDecimals(sheet);
  return Math.round(price * factor) < Math.round(Number(minimum) * factor);
}

export type PricedLine = { materialId?: string | null; unit?: string | null; unitPrice: number };

/** What is wrong with the first line sold below its material's minimum. Null when every line is fine. */
export function minimumPriceProblem(lines: PricedLine[], materials: Map<string, MinimumPriceMaterial>, sheet: Sheet): string | null {
  for (const line of lines) {
    const material = line.materialId ? materials.get(line.materialId) : undefined;
    if (!material) continue;
    const minimum = minimumPriceIn(material, line.unit, sheet);
    if (minimum !== null && isBelowMinimum(line.unitPrice, minimum, sheet)) {
      return `${material.name}: the unit price cannot be below the minimum sale price, ${documentCode(sheet)} ${minimum} per ${line.unit?.trim() || material.unit}.`;
    }
  }
  return null;
}

const lineKey = (line: PricedLine) => `${line.materialId ?? ''}|${line.unit?.trim().toLowerCase() ?? ''}`;

/** Lines that are new or got cheaper. A posted invoice can be corrected while its other lines keep an older, lower price. */
export function newlyPricedLines<T extends PricedLine>(lines: T[], posted: PricedLine[]): T[] {
  return lines.filter((line) => !posted.some((old) => lineKey(old) === lineKey(line) && line.unitPrice >= old.unitPrice));
}
