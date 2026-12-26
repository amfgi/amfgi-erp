type WarehouseRef = { id: string; name: string } | null;

export type WarehouseValueRow = {
  warehouseId: string;
  warehouseName: string;
  materialCount: number;
  stockValue: number;
};

/**
 * Stock value per warehouse at batch cost, so the warehouses add up to the total stock value.
 * A material without any batch is valued at its unit cost, the same as in the total.
 */
export function warehouseStockValues(input: {
  materials: Array<{ id: string; unitCost: number }>;
  batches: Array<{ materialId: string; warehouse: WarehouseRef; quantityAvailable: number; unitCost: number }>;
  stocks: Array<{ materialId: string; warehouse: { id: string; name: string }; currentStock: number }>;
}): WarehouseValueRow[] {
  const unitCosts = new Map(input.materials.map((material) => [material.id, material.unitCost]));
  const withBatches = new Set(input.batches.map((batch) => batch.materialId));
  const rows = new Map<string, WarehouseValueRow & { materialIds: Set<string> }>();
  const add = (warehouse: WarehouseRef, materialId: string, value: number) => {
    const id = warehouse?.id ?? 'none';
    const row = rows.get(id) ?? {
      warehouseId: id,
      warehouseName: warehouse?.name ?? 'No warehouse',
      materialCount: 0,
      stockValue: 0,
      materialIds: new Set<string>(),
    };
    row.materialIds.add(materialId);
    row.stockValue += value;
    rows.set(id, row);
  };

  for (const stock of input.stocks) {
    const unitCost = unitCosts.get(stock.materialId);
    if (unitCost === undefined) continue;
    add(stock.warehouse, stock.materialId, withBatches.has(stock.materialId) ? 0 : stock.currentStock * unitCost);
  }
  for (const batch of input.batches) {
    if (!unitCosts.has(batch.materialId) || batch.quantityAvailable === 0) continue;
    add(batch.warehouse, batch.materialId, batch.quantityAvailable * batch.unitCost);
  }

  return [...rows.values()]
    .map(({ materialIds, ...row }) => ({ ...row, materialCount: materialIds.size }))
    .sort((left, right) => right.stockValue - left.stockValue);
}
