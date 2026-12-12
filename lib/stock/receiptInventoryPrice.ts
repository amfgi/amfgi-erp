export type ReceiptInventoryPrice = {
  currentPrice: number;
  enteredPrice: number | null;
  enteredUnit: string | null;
};

export function inventoryPriceFromReceiptLine(input: {
  unitCost: number | null | undefined;
  factorToBase: number;
  purchaseUnitName?: string | null;
}): ReceiptInventoryPrice | null {
  if (input.unitCost == null || !Number.isFinite(input.unitCost) || input.unitCost <= 0) return null;
  const factor = input.factorToBase > 0 ? input.factorToBase : 1;
  const packUnit = Math.abs(factor - 1) > 1e-9;
  const enteredUnit = input.purchaseUnitName?.trim() || null;
  return {
    currentPrice: input.unitCost / factor,
    enteredPrice: packUnit ? input.unitCost : null,
    enteredUnit: packUnit ? enteredUnit : null,
  };
}
