/** A material bought as an expense, such as screws. Its quantity is tracked like any other, but it has no value once received. */
export const NON_STOCK_TYPE = 'Non-Stock';

export function isNonStock(stockType: string | null | undefined): boolean {
  return stockType?.trim().toLowerCase() === 'non-stock';
}

/**
 * The cost was already expensed at stock in, so every movement of a Non-Stock material keeps its quantity at a cost
 * of zero. Its batches keep the purchase price.
 */
export function movementCost(stockType: string | null | undefined, cost: number): number {
  return isNonStock(stockType) ? 0 : cost;
}

export function movementLinks<T extends { unitCost: number; costAmount: number }>(
  stockType: string | null | undefined,
  links: T[],
): T[] {
  return isNonStock(stockType) ? links.map((link) => ({ ...link, unitCost: 0, costAmount: 0 })) : links;
}
